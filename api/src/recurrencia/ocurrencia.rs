//! Ocurrencias de una serie: combina las fechas generadas con los registros guardados.

use super::generar::{fecha_que_toca, generadas, puede_mover, toca_sin_pausas};
use super::serie::Serie;
use chrono::NaiveDate;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Estado guardado de una ocurrencia (en la base, texto en minúsculas).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Estado {
    Pendiente,
    Completada,
    Pospuesta,
    Omitida,
}

impl Estado {
    /// Estado a partir del texto de la base; `None` si no es uno de los cuatro válidos.
    pub fn desde_texto(texto: &str) -> Option<Estado> {
        match texto {
            "pendiente" => Some(Estado::Pendiente),
            "completada" => Some(Estado::Completada),
            "pospuesta" => Some(Estado::Pospuesta),
            "omitida" => Some(Estado::Omitida),
            _ => None,
        }
    }

    /// Si es de una fecha ya resuelta: completada u omitida.
    pub fn resuelta(self) -> bool {
        matches!(self, Estado::Completada | Estado::Omitida)
    }

    /// Texto que se guarda en la base.
    pub fn como_texto(&self) -> &'static str {
        match self {
            Estado::Pendiente => "pendiente",
            Estado::Completada => "completada",
            Estado::Pospuesta => "pospuesta",
            Estado::Omitida => "omitida",
        }
    }
}

/// Una fila de `ocurrencias`, ya con `completada_en` convertida a fecha local.
#[derive(Debug, Clone, PartialEq)]
pub struct Registro {
    pub fecha_original: NaiveDate,
    pub estado: Estado,
    pub fecha_nueva: Option<NaiveDate>,
    pub completada_el: Option<NaiveDate>,
    /// La fecha que tocaba al completarla u omitirla; `None`, la original.
    pub tocaba: Option<NaiveDate>,
}

/// Situación de una ocurrencia respecto a `hoy`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Situacion {
    Pendiente,
    Atrasada,
    Completada { a_tiempo: bool },
    Omitida,
}

/// Una ocurrencia con su fecha efectiva, su vencimiento y su situación.
#[derive(Debug, Clone, PartialEq)]
pub struct Ocurrencia {
    pub fecha_original: NaiveDate,
    pub fecha_efectiva: NaiveDate,
    /// El día en que toca según la regla y los días hábiles, sin contar si alguien la pospuso.
    pub toca: NaiveDate,
    /// Último día del plazo: `fecha_efectiva + plazo_dias − 1`.
    pub vence: NaiveDate,
    pub situacion: Situacion,
    pub pospuesta: bool,
}

/// El día en que toca la fecha de un registro, sin mirar las pausas; la original, si se salta,
/// choca o no es de la serie. Una ya resuelta no se recalcula: es la que tocaba entonces y, sin
/// ese dato, la original.
pub fn la_que_toca(serie: &Serie, registro: &Registro) -> NaiveDate {
    let original = registro.fecha_original;
    if registro.estado.resuelta() {
        return registro.tocaba.unwrap_or(original);
    }
    // Sin nada que mover toca en la original, se genere o no: se ahorra el cálculo.
    if !puede_mover(serie) {
        return original;
    }
    toca_sin_pausas(serie, original).unwrap_or(original)
}

/// Ocurrencias cuya fecha efectiva cae en [desde, hasta], ordenadas por fecha efectiva y luego original.
/// Vacío si desde > hasta. Con dos registros de la misma fecha original, vale el último.
///
/// La efectiva es la fecha a la que se pospuso; si no, en una ya resuelta, la que tocaba entonces;
/// si no, la que toca ahora. Para que esa no choque con una ya resuelta en otro día, `serie` debe
/// traer sus fechas resueltas (`Serie::resueltas`).
pub fn ocurrencias(
    serie: &Serie,
    registros: &[Registro],
    desde: NaiveDate,
    hasta: NaiveDate,
    hoy: NaiveDate,
) -> Vec<Ocurrencia> {
    if desde > hasta {
        return Vec::new();
    }
    // Al coleccionar, un registro posterior con la misma fecha original reemplaza al anterior.
    let por_fecha: HashMap<NaiveDate, &Registro> =
        registros.iter().map(|r| (r.fecha_original, r)).collect();
    // Las que tocan en el rango, calculadas una sola vez: original → la que toca.
    let generadas: BTreeMap<NaiveDate, NaiveDate> = generadas(serie, desde, hasta)
        .into_iter()
        .map(|g| (g.original, g.toca))
        .collect();
    let candidatas: BTreeSet<NaiveDate> =
        generadas.keys().chain(por_fecha.keys()).copied().collect();

    let mut resultado = Vec::new();
    for original in candidatas {
        let registro = por_fecha.get(&original).copied();
        let en_rango = generadas.get(&original).copied();
        let efectiva = match registro {
            Some(Registro {
                fecha_nueva: Some(nueva),
                ..
            }) => *nueva,
            // Lo ya resuelto no se mueve.
            Some(r) if r.estado.resuelta() => la_que_toca(serie, r),
            // Pospuesta sin fecha nueva (dato inconsistente): sale aunque no se genere.
            Some(r) if r.estado == Estado::Pospuesta => {
                en_rango.unwrap_or_else(|| la_que_toca(serie, r))
            }
            // Sin resolver: si no toca en el rango, o no se genera, no sale.
            _ => match en_rango {
                Some(toca) => toca,
                None => continue,
            },
        };
        if !(desde..=hasta).contains(&efectiva) {
            continue;
        }
        // Un registro pendiente de una fecha que la serie ya no genera se ignora, aunque traiga
        // fecha nueva.
        if registro.is_some_and(|r| r.estado == Estado::Pendiente)
            && en_rango.is_none()
            && fecha_que_toca(serie, original).is_none()
        {
            continue;
        }
        let toca = match registro {
            None => efectiva,
            Some(r) if r.estado.resuelta() => la_que_toca(serie, r),
            // El conjunto del rango ahorra el cálculo.
            Some(r) => en_rango.unwrap_or_else(|| la_que_toca(serie, r)),
        };
        let vence = serie.vence(efectiva);
        let situacion = match registro.map(|r| (r.estado, r.completada_el)) {
            Some((Estado::Completada, completada_el)) => Situacion::Completada {
                // Sin `completada_el` (dato inconsistente) se cuenta como tarde.
                a_tiempo: completada_el.is_some_and(|dia| dia <= vence),
            },
            Some((Estado::Omitida, _)) => Situacion::Omitida,
            _ if vence < hoy => Situacion::Atrasada,
            _ => Situacion::Pendiente,
        };
        resultado.push(Ocurrencia {
            fecha_original: original,
            fecha_efectiva: efectiva,
            toca,
            vence,
            situacion,
            pospuesta: registro.is_some_and(|r| r.fecha_nueva.is_some()),
        });
    }
    resultado.sort_by_key(|o| (o.fecha_efectiva, o.fecha_original));
    resultado
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::regla::Regla;
    use crate::recurrencia::serie::Pausa;
    use crate::recurrencia::util_pruebas::{f, serie};

    fn diaria() -> Serie {
        serie(Regla::Diaria { intervalo: 1 }, "2026-11-01")
    }

    fn hoy() -> NaiveDate {
        f("2026-11-10")
    }

    fn reg(
        original: &str,
        estado: Estado,
        nueva: Option<&str>,
        completada: Option<&str>,
    ) -> Registro {
        Registro {
            fecha_original: f(original),
            estado,
            fecha_nueva: nueva.map(f),
            completada_el: completada.map(f),
            tocaba: None,
        }
    }

    #[test]
    fn sin_registros() {
        let s = diaria();
        let o = ocurrencias(&s, &[], f("2026-11-08"), f("2026-11-11"), hoy());
        assert_eq!(
            o.iter().map(|x| x.situacion.clone()).collect::<Vec<_>>(),
            vec![
                Situacion::Atrasada,
                Situacion::Atrasada,
                Situacion::Pendiente,
                Situacion::Pendiente
            ]
        );
    }

    #[test]
    fn completada_a_tiempo_y_tarde() {
        let s = diaria();
        let a_tiempo = [reg(
            "2026-11-09",
            Estado::Completada,
            None,
            Some("2026-11-09"),
        )];
        let o = ocurrencias(&s, &a_tiempo, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: true });
        let tarde = [reg(
            "2026-11-09",
            Estado::Completada,
            None,
            Some("2026-11-10"),
        )];
        let o = ocurrencias(&s, &tarde, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: false });
    }

    #[test]
    fn completada_sin_fecha_de_cierre_cuenta_como_tarde() {
        let s = diaria();
        let r = [reg("2026-11-09", Estado::Completada, None, None)];
        let o = ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: false });
    }

    #[test]
    fn pospuesta_sale_de_su_fecha_y_entra_en_la_nueva() {
        let s = diaria();
        let r = [Registro {
            fecha_original: f("2026-11-09"),
            estado: Estado::Pospuesta,
            fecha_nueva: Some(f("2026-11-12")),
            completada_el: None,
            tocaba: None,
        }];
        assert!(ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), hoy()).is_empty());
        let o = ocurrencias(&s, &r, f("2026-11-12"), f("2026-11-12"), hoy());
        assert_eq!(o.len(), 2); // la propia del 12 y la pospuesta
        assert_eq!(o[0].fecha_original, f("2026-11-09"));
        assert!(o[0].pospuesta);
        assert_eq!(o[0].situacion, Situacion::Pendiente);
        assert_eq!(o[1].fecha_original, f("2026-11-12"));
        assert!(!o[1].pospuesta);
    }

    #[test]
    fn pospuesta_a_fecha_ya_pasada_esta_atrasada() {
        let s = diaria();
        let r = [reg(
            "2026-11-03",
            Estado::Pospuesta,
            Some("2026-11-05"),
            None,
        )];
        let o = ocurrencias(&s, &r, f("2026-11-05"), f("2026-11-05"), hoy());
        let pospuesta = &o[0];
        assert_eq!(pospuesta.fecha_original, f("2026-11-03"));
        assert_eq!(pospuesta.fecha_efectiva, f("2026-11-05"));
        assert_eq!(pospuesta.situacion, Situacion::Atrasada);
    }

    #[test]
    fn completada_tras_posponer_cuenta_contra_la_fecha_nueva() {
        let s = diaria();
        let r = [reg(
            "2026-11-09",
            Estado::Completada,
            Some("2026-11-12"),
            Some("2026-11-11"),
        )];
        let o = ocurrencias(&s, &r, f("2026-11-12"), f("2026-11-12"), hoy());
        assert_eq!(o[0].fecha_original, f("2026-11-09"));
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: true });
        assert!(o[0].pospuesta);
    }

    #[test]
    fn omitida() {
        let s = diaria();
        let r = [reg("2026-11-09", Estado::Omitida, None, None)];
        let o = ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o[0].situacion, Situacion::Omitida);
    }

    #[test]
    fn registro_pendiente_solo_con_subtareas() {
        let s = diaria();
        let r = [reg("2026-11-09", Estado::Pendiente, None, None)];
        let o = ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].situacion, Situacion::Atrasada);
    }

    #[test]
    fn el_historial_sobrevive_a_una_pausa() {
        let mut s = diaria();
        s.pausas.push(Pausa {
            desde: f("2026-11-03"),
            hasta: Some(f("2026-11-05")),
        });
        let r = [reg(
            "2026-11-04",
            Estado::Completada,
            None,
            Some("2026-11-04"),
        )];
        let o = ocurrencias(&s, &r, f("2026-11-01"), f("2026-11-07"), hoy());
        let originales: Vec<_> = o.iter().map(|x| x.fecha_original).collect();
        assert_eq!(
            originales,
            vec![
                f("2026-11-01"),
                f("2026-11-02"),
                f("2026-11-04"),
                f("2026-11-06"),
                f("2026-11-07")
            ]
        );
        assert_eq!(o[2].situacion, Situacion::Completada { a_tiempo: true });
    }

    #[test]
    fn pendiente_de_fecha_no_generada_se_ignora() {
        let mut s = diaria();
        s.pausas.push(Pausa {
            desde: f("2026-11-03"),
            hasta: Some(f("2026-11-05")),
        });
        let r = [reg("2026-11-04", Estado::Pendiente, None, None)];
        assert!(ocurrencias(&s, &r, f("2026-11-04"), f("2026-11-04"), hoy()).is_empty());
        // Fecha original fuera del rango, no generada y movida dentro del rango: también se ignora.
        let r = [reg(
            "2026-11-04",
            Estado::Pendiente,
            Some("2026-11-08"),
            None,
        )];
        let o = ocurrencias(&s, &r, f("2026-11-08"), f("2026-11-08"), hoy());
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].fecha_original, f("2026-11-08"));
    }

    #[test]
    fn pospuesta_desde_fecha_original_fuera_del_rango_y_de_la_regla() {
        let mut s = diaria();
        s.fecha_fin = Some(f("2026-11-05"));
        let r = [reg(
            "2026-11-04",
            Estado::Pospuesta,
            Some("2026-11-20"),
            None,
        )];
        let o = ocurrencias(&s, &r, f("2026-11-15"), f("2026-11-25"), hoy());
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].fecha_original, f("2026-11-04"));
        assert_eq!(o[0].fecha_efectiva, f("2026-11-20"));
    }

    #[test]
    fn rango_invertido_es_vacio() {
        let s = diaria();
        assert!(ocurrencias(&s, &[], f("2026-11-10"), f("2026-11-09"), hoy()).is_empty());
    }

    #[test]
    fn registros_duplicados_usan_el_ultimo() {
        let s = diaria();
        let r = [
            reg("2026-11-09", Estado::Omitida, None, None),
            reg("2026-11-09", Estado::Completada, None, Some("2026-11-09")),
        ];
        let o = ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), hoy());
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: true });
    }

    #[test]
    fn orden_por_efectiva_y_luego_original() {
        let s = diaria();
        let r = [
            reg("2026-11-12", Estado::Pospuesta, Some("2026-11-13"), None),
            reg("2026-11-11", Estado::Pospuesta, Some("2026-11-13"), None),
        ];
        let o = ocurrencias(&s, &r, f("2026-11-13"), f("2026-11-13"), hoy());
        let originales: Vec<_> = o.iter().map(|x| x.fecha_original).collect();
        assert_eq!(
            originales,
            vec![f("2026-11-11"), f("2026-11-12"), f("2026-11-13")]
        );
    }

    /// Única del 2026-11-09 con plazo de 3 días (vence el 11).
    fn unica_con_plazo() -> Serie {
        serie(Regla::Unica, "2026-11-09").con_plazo(3).unwrap()
    }

    #[test]
    fn vence_es_inicio_mas_plazo_menos_uno() {
        let o = ocurrencias(
            &unica_con_plazo(),
            &[],
            f("2026-11-09"),
            f("2026-11-09"),
            hoy(),
        );
        assert_eq!(o[0].vence, f("2026-11-11"));
    }

    #[test]
    fn pendiente_hasta_el_vencimiento() {
        let s = unica_con_plazo();
        let el = |dia: &str| {
            ocurrencias(&s, &[], f("2026-11-09"), f("2026-11-09"), f(dia))[0]
                .situacion
                .clone()
        };
        assert_eq!(el("2026-11-11"), Situacion::Pendiente);
        assert_eq!(el("2026-11-12"), Situacion::Atrasada);
    }

    #[test]
    fn a_tiempo_contra_vence() {
        let s = unica_con_plazo();
        let cerrada_el = |dia: &str| {
            let r = [reg("2026-11-09", Estado::Completada, None, Some(dia))];
            ocurrencias(&s, &r, f("2026-11-09"), f("2026-11-09"), f("2026-11-20"))[0]
                .situacion
                .clone()
        };
        assert_eq!(
            cerrada_el("2026-11-11"),
            Situacion::Completada { a_tiempo: true }
        );
        assert_eq!(
            cerrada_el("2026-11-12"),
            Situacion::Completada { a_tiempo: false }
        );
    }

    #[test]
    fn plazo_cruza_fin_de_anio() {
        let s = serie(Regla::Unica, "2026-12-30").con_plazo(4).unwrap();
        let o = ocurrencias(&s, &[], f("2026-12-30"), f("2026-12-30"), hoy());
        assert_eq!(o[0].vence, f("2027-01-02"));
    }

    #[test]
    fn plazo_uno_igual_que_antes() {
        let r = [
            reg("2026-11-03", Estado::Pospuesta, Some("2026-11-05"), None),
            reg("2026-11-07", Estado::Completada, None, Some("2026-11-08")),
            reg("2026-11-08", Estado::Completada, None, Some("2026-11-08")),
            reg("2026-11-09", Estado::Omitida, None, None),
            reg("2026-11-11", Estado::Pospuesta, Some("2026-11-12"), None),
        ];
        let antes = ocurrencias(&diaria(), &r, f("2026-11-01"), f("2026-11-15"), hoy());
        let con_uno = diaria().con_plazo(1).unwrap();
        let ahora = ocurrencias(&con_uno, &r, f("2026-11-01"), f("2026-11-15"), hoy());
        assert_eq!(ahora, antes);
        assert!(ahora.iter().all(|o| o.vence == o.fecha_efectiva));
        use Situacion::*;
        let mut esperadas = vec![Atrasada; 6]; // 1, 2, 3 (en el 5), 4, 5 y 6
        esperadas.extend([
            Completada { a_tiempo: false },
            Completada { a_tiempo: true },
            Omitida,
        ]);
        esperadas.extend(vec![Pendiente; 6]); // 10, 11 y 12 (en el 12), 13, 14 y 15
        assert_eq!(
            ahora
                .iter()
                .map(|o| o.situacion.clone())
                .collect::<Vec<_>>(),
            esperadas
        );
    }

    #[test]
    fn estado_de_y_a_texto() {
        for (texto, estado) in [
            ("pendiente", Estado::Pendiente),
            ("completada", Estado::Completada),
            ("pospuesta", Estado::Pospuesta),
            ("omitida", Estado::Omitida),
        ] {
            assert_eq!(Estado::desde_texto(texto), Some(estado));
            assert_eq!(estado.como_texto(), texto);
        }
        assert_eq!(Estado::desde_texto("Pendiente"), None);
        assert_eq!(Estado::desde_texto(""), None);
    }

    // --- Días no hábiles ---

    use crate::recurrencia::habiles::SiNoHabil;
    use crate::recurrencia::util_pruebas::de_apoyo;

    /// El día 15 de cada mes desde el 1 de enero de 2027, al día hábil siguiente.
    fn dia_15() -> Serie {
        let regla = Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        };
        serie(regla, "2027-01-01").con_habiles(SiNoHabil::Siguiente, de_apoyo())
    }

    fn en_2027(s: &Serie, r: &[Registro], desde: &str, hasta: &str) -> Vec<Ocurrencia> {
        ocurrencias(s, r, f(desde), f(hasta), f("2027-10-01"))
    }

    #[test]
    fn resuelta_no_se_mueve() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2027-01-01")
            .con_habiles(SiNoHabil::Saltar, de_apoyo());
        let r = [Registro {
            tocaba: Some(f("2027-09-16")),
            ..reg("2027-09-16", Estado::Completada, None, Some("2027-09-16"))
        }];
        let o = en_2027(&s, &r, "2027-09-16", "2027-09-16");
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: true });
        assert_eq!(o[0].toca, f("2027-09-16"));
        assert_eq!(en_2027(&s, &r, "2027-09-15", "2027-09-17").len(), 3);

        // Dato viejo, sin `tocaba`: se queda en su fecha original.
        let r = [reg(
            "2027-03-15",
            Estado::Completada,
            None,
            Some("2027-03-15"),
        )];
        let o = en_2027(&dia_15(), &r, "2027-03-15", "2027-03-15");
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].situacion, Situacion::Completada { a_tiempo: true });
        assert!(en_2027(&dia_15(), &r, "2027-03-16", "2027-03-16").is_empty());
        for estado in [Estado::Completada, Estado::Omitida] {
            let r = [reg("2027-05-15", estado, None, Some("2027-05-15"))];
            let o = en_2027(&dia_15(), &r, "2027-05-01", "2027-05-31");
            assert_eq!(o.len(), 1);
            assert_eq!(o[0].fecha_efectiva, f("2027-05-15"));
            assert_eq!(o[0].toca, f("2027-05-15"));
        }
    }

    #[test]
    fn resuelta_tras_posponer_toca_donde_tocaba() {
        let completada = reg(
            "2027-05-15",
            Estado::Completada,
            Some("2027-05-20"),
            Some("2027-05-20"),
        );
        for (tocaba, toca) in [(None, "2027-05-15"), (Some("2027-05-17"), "2027-05-17")] {
            let r = [Registro {
                tocaba: tocaba.map(f),
                ..completada.clone()
            }];
            let o = en_2027(&dia_15(), &r, "2027-05-01", "2027-05-31");
            assert_eq!(o.len(), 1);
            assert_eq!(o[0].fecha_efectiva, f("2027-05-20"));
            assert_eq!(o[0].toca, f(toca));
            assert!(o[0].pospuesta);
        }
    }

    #[test]
    fn la_que_toca_a_una_pospuesta_no_mira_las_pausas() {
        let mut s = dia_15();
        s.pausas.push(Pausa {
            desde: f("2027-05-17"),
            hasta: Some(f("2027-05-17")),
        });
        let r = [reg(
            "2027-05-15",
            Estado::Pospuesta,
            Some("2027-05-20"),
            None,
        )];
        let o = en_2027(&s, &r, "2027-05-01", "2027-05-31");
        assert_eq!(o.len(), 1);
        assert_eq!(o[0].fecha_efectiva, f("2027-05-20"));
        assert_eq!(o[0].toca, f("2027-05-17"));
    }

    #[test]
    fn la_que_toca_a_una_pospuesta_que_choca_es_la_original() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2027-01-01")
            .con_habiles(SiNoHabil::Siguiente, de_apoyo());
        let r = [reg(
            "2027-09-16",
            Estado::Pospuesta,
            Some("2027-09-20"),
            None,
        )];
        let o = en_2027(&s, &r, "2027-09-20", "2027-09-20");
        assert_eq!(o[0].fecha_original, f("2027-09-16"));
        assert_eq!(o[0].toca, f("2027-09-16"));
    }

    #[test]
    fn resuelta_se_queda_en_la_que_tocaba() {
        // Se resolvió cuando tocaba el 17; ya sin festivos ni movimiento, sigue ahí.
        let mut s = dia_15();
        s.si_no_habil = SiNoHabil::Igual;
        for estado in [Estado::Completada, Estado::Omitida] {
            let r = [Registro {
                tocaba: Some(f("2027-05-17")),
                ..reg("2027-05-15", estado, None, Some("2027-05-17"))
            }];
            let o = en_2027(&s, &r, "2027-05-01", "2027-05-31");
            assert_eq!(o.len(), 1);
            assert_eq!(o[0].fecha_efectiva, f("2027-05-17"));
            assert_eq!(o[0].toca, f("2027-05-17"));
            assert!(!o[0].pospuesta);
            assert!(en_2027(&s, &r, "2027-05-15", "2027-05-15").is_empty());
        }
    }

    #[test]
    fn pospuesta_gana() {
        let r = [reg(
            "2027-05-15",
            Estado::Pospuesta,
            Some("2027-05-20"),
            None,
        )];
        let o = en_2027(&dia_15(), &r, "2027-05-20", "2027-05-20");
        assert_eq!(o.len(), 1);
        assert!(o[0].pospuesta);
        assert_eq!(o[0].toca, f("2027-05-17"));
        assert!(en_2027(&dia_15(), &r, "2027-05-01", "2027-05-19").is_empty());
    }

    #[test]
    fn pospuesta_de_una_fecha_que_se_salta_sigue() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2027-01-01")
            .con_habiles(SiNoHabil::Saltar, de_apoyo());
        let r = [reg(
            "2027-09-16",
            Estado::Pospuesta,
            Some("2027-09-20"),
            None,
        )];
        let o = en_2027(&s, &r, "2027-09-20", "2027-09-20");
        assert_eq!(o.len(), 2);
        assert_eq!(o[0].fecha_original, f("2027-09-16"));
        assert_eq!(o[0].toca, f("2027-09-16"));
    }

    #[test]
    fn movida_no_es_pospuesta() {
        let pendiente = [reg("2027-05-15", Estado::Pendiente, None, None)];
        for r in [&[][..], &pendiente[..]] {
            let o = en_2027(&dia_15(), r, "2027-05-17", "2027-05-17");
            assert_eq!(o.len(), 1);
            assert_eq!(o[0].fecha_original, f("2027-05-15"));
            assert_eq!(o[0].fecha_efectiva, f("2027-05-17"));
            assert_eq!(o[0].toca, f("2027-05-17"));
            assert_eq!(o[0].vence, f("2027-05-17"));
            assert!(!o[0].pospuesta);
            assert!(en_2027(&dia_15(), r, "2027-05-15", "2027-05-16").is_empty());
        }
    }

    #[test]
    fn pendiente_guardada_que_se_salta_se_ignora() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2027-01-01")
            .con_habiles(SiNoHabil::Saltar, de_apoyo());
        let r = [reg("2027-09-16", Estado::Pendiente, None, None)];
        assert!(en_2027(&s, &r, "2027-09-16", "2027-09-16").is_empty());
    }
}
