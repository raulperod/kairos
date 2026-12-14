//! Ocurrencias de una serie: combina las fechas generadas con los registros guardados.

use super::generar::fechas;
use super::serie::Serie;
use chrono::NaiveDate;
use std::collections::{BTreeSet, HashMap};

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
}

/// Situación de una ocurrencia respecto a `hoy`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Situacion {
    Pendiente,
    Atrasada,
    Completada { a_tiempo: bool },
    Omitida,
}

/// Una ocurrencia con su fecha efectiva y su situación.
#[derive(Debug, Clone, PartialEq)]
pub struct Ocurrencia {
    pub fecha_original: NaiveDate,
    pub fecha_efectiva: NaiveDate,
    pub situacion: Situacion,
    pub pospuesta: bool,
}

/// Ocurrencias cuya fecha efectiva cae en [desde, hasta], ordenadas por fecha efectiva y luego original.
/// Vacío si desde > hasta. Con dos registros de la misma fecha original, vale el último.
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
    let generadas: BTreeSet<NaiveDate> = fechas(serie, desde, hasta).into_iter().collect();
    let mut candidatas = generadas.clone();
    candidatas.extend(por_fecha.keys().copied());

    let mut resultado = Vec::new();
    for original in candidatas {
        let registro = por_fecha.get(&original).copied();
        let efectiva = registro.and_then(|r| r.fecha_nueva).unwrap_or(original);
        if !(desde..=hasta).contains(&efectiva) {
            continue;
        }
        // Un registro pendiente de una fecha que la regla ya no genera se ignora.
        if let Some(Registro {
            estado: Estado::Pendiente,
            ..
        }) = registro
        {
            let la_genera = generadas.contains(&original)
                || (!(desde..=hasta).contains(&original)
                    && !fechas(serie, original, original).is_empty());
            if !la_genera {
                continue;
            }
        }
        let situacion = match registro.map(|r| (r.estado, r.completada_el)) {
            Some((Estado::Completada, completada_el)) => Situacion::Completada {
                // Sin `completada_el` (dato inconsistente) se cuenta como tarde.
                a_tiempo: completada_el.is_some_and(|dia| dia <= efectiva),
            },
            Some((Estado::Omitida, _)) => Situacion::Omitida,
            _ if efectiva < hoy => Situacion::Atrasada,
            _ => Situacion::Pendiente,
        };
        resultado.push(Ocurrencia {
            fecha_original: original,
            fecha_efectiva: efectiva,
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
}
