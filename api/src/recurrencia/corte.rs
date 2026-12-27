//! Corte de una serie: por dónde se parte en dos al cambiarla desde un día.
//!
//! El día que se pide se compara con la fecha que toca, pero una serie solo sabe empezar y terminar
//! en fechas originales. Las pausas no cuentan: no cambian dónde se parte. Una fecha ya resuelta se
//! compara con el día en que tocaba al resolverla (`Serie::resueltas`).

use super::generar::{Recorrida, puede_mover, recorridas, restar, sumar};
use super::habiles::TOPE_DIAS;
use super::regla::ErrorRegla;
use super::serie::Serie;
use chrono::NaiveDate;
use std::sync::Arc;

/// Días de la primera ventana al buscar una fecha hacia atrás o hacia delante; se duplica.
const VENTANA_DIAS: u64 = 2 * TOPE_DIAS;
/// Ventana más larga hacia delante: más de 40 años.
const VENTANA_MAXIMA_DIAS: u64 = 15_000;

/// Por dónde se parte una serie al cortarla desde un día.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LimitesDeCorte {
    /// La última original que conserva la anterior; `None` si no conserva ninguna (el corte es en
    /// sitio).
    pub fin_anterior: Option<NaiveDate>,
    /// Dónde empieza la serie nueva si la regla y `si_no_habil` no cambian, para que siga dando
    /// las fechas que daba la original.
    pub primera_siguiente: NaiveDate,
}

/// Los límites del corte de `serie` en `desde`.
///
/// Una fecha cruza si su original y el día en que toca quedan a lados distintos de `desde`. Si
/// ninguna cruza, la anterior llega a la víspera y la nueva empieza en `desde`. Si alguna cruza,
/// `fin_anterior` es la mayor original que toca antes de `desde`; las anteriores a esa se quedan
/// con ella aunque toquen en `desde` o después. Pasa en las series que caen en sábado o domingo sin
/// moverse (semanal, diaria cada varios días o mensual por posición): con viernes y sábado, si el
/// viernes pasa al lunes; o con lunes y sábado, si el lunes se adelanta al viernes. Con otra regla,
/// la nueva empieza después de ellas ([`inicio_con_otra_regla`]).
///
/// Una que se adelanta y choca no toca, pero una serie que empieza después del día al que iba ya
/// no la ve chocar y puede generarla: por eso también se busca con qué inicio no pasa. Si ninguno lo
/// evita, se acepta que salga de más el día hábil siguiente.
pub fn limites_de_corte(serie: &Serie, desde: NaiveDate) -> LimitesDeCorte {
    let vispera = restar(desde, 1);
    let sin_cruzar = LimitesDeCorte {
        fin_anterior: Some(vispera),
        primera_siguiente: desde,
    };
    if desde <= serie.fecha_inicio || !puede_mover(serie) {
        return sin_cruzar;
    }
    let toca_antes = |r: &Recorrida| r.toca.is_some_and(|toca| toca < desde);
    let choca_antes = |r: &Recorrida| {
        r.toca.is_none() && r.original >= desde && r.destino.is_some_and(|d| d < desde)
    };
    let hasta = sumar(desde, TOPE_DIAS).min(serie.fecha_fin.unwrap_or(NaiveDate::MAX));
    let cercanas = recorridas(serie, restar(desde, TOPE_DIAS), hasta);
    let cruza = cercanas
        .iter()
        .any(|r| r.toca.is_some() && toca_antes(r) != (r.original < desde));
    let choca = cercanas.iter().any(choca_antes);
    // La que se adelantó justo a `desde` no cruza, pero la nueva no siempre puede empezar ahí.
    let se_adelanta_a_desde = cercanas
        .iter()
        .any(|r| r.toca == Some(desde) && r.original != desde);
    if !cruza && !choca && !se_adelanta_a_desde {
        return sin_cruzar;
    }
    let fin_anterior = if cruza {
        buscar_atras(serie, hasta, toca_antes)
    } else {
        Some(vispera)
    };
    LimitesDeCorte {
        fin_anterior,
        primera_siguiente: inicio_de_la_nueva(serie, desde, fin_anterior),
    }
}

/// Dónde empieza la serie nueva si cambia la regla o `si_no_habil`: en `desde` o, si la anterior
/// (que termina en `fin_anterior`) retiene fechas que tocan en `desde` o después, el día siguiente a
/// la última de ellas, para que ningún día salga en las dos.
pub fn inicio_con_otra_regla(
    serie: &Serie,
    desde: NaiveDate,
    fin_anterior: Option<NaiveDate>,
) -> NaiveDate {
    let Some(fin) = fin_anterior else {
        return desde;
    };
    recorridas(serie, restar(desde, TOPE_DIAS), fin)
        .iter()
        .filter_map(|r| r.toca)
        .filter(|toca| *toca >= desde)
        .max()
        .map_or(desde, |ultima| sumar(ultima, 1))
}

/// Un inicio con el que la serie da las mismas fechas que daba después de `fin_anterior`.
///
/// `fecha_inicio` hace dos cosas: marca desde dónde se cuenta el intervalo y no deja que nada se
/// adelante a antes de ella. Por eso se prueban varios: `desde`; la primera original que sigue; el
/// día en que toca, si se adelantó; y el siguiente a la última original conservada, que cuenta el
/// intervalo desde el periodo anterior. Si ninguno sirve, se empieza en la primera original, que
/// conserva el ritmo. Pasa en dos casos: si revive una que chocaba ([`limites_de_corte`]) y, con un
/// intervalo mayor que 1 (cada varios días o cada varias semanas), si la primera se adelantó: esa
/// pasa al día hábil siguiente en vez de al anterior.
fn inicio_de_la_nueva(
    serie: &Serie,
    desde: NaiveDate,
    fin_anterior: Option<NaiveDate>,
) -> NaiveDate {
    let resto = fin_anterior.map_or(serie.fecha_inicio, |fin| sumar(fin, 1));
    let Some(primera) = buscar_adelante(serie, resto, |r| r.toca.is_some_and(|t| t >= desde))
    else {
        return desde.max(resto);
    };
    let hasta = sumar(primera.max(desde), VENTANA_DIAS);
    let que_tocan = |serie: &Serie, desde: NaiveDate| -> Vec<(NaiveDate, NaiveDate)> {
        recorridas(serie, desde, hasta)
            .into_iter()
            .filter_map(|r| Some((r.original, r.toca?)))
            .collect()
    };
    let esperadas = que_tocan(serie, resto);
    let adelantada = esperadas.iter().map(|(_, toca)| *toca).min();
    let conservada = fin_anterior.and_then(|fin| buscar_atras(serie, fin, |_| true));
    [
        Some(desde),
        Some(primera),
        adelantada,
        Some(conservada.map_or(serie.fecha_inicio, |dia| sumar(dia, 1))),
    ]
    .into_iter()
    .flatten()
    .find(|inicio| {
        let nueva = Serie {
            fecha_inicio: *inicio,
            // Lo ya resuelto es de la anterior: la nueva no lo ve.
            resueltas: Arc::default(),
            ..serie.clone()
        };
        que_tocan(&nueva, *inicio) == esperadas
    })
    .unwrap_or(primera)
}

/// La última original hasta `hasta` que cumple `cumple`.
fn buscar_atras(
    serie: &Serie,
    hasta: NaiveDate,
    cumple: impl Fn(&Recorrida) -> bool,
) -> Option<NaiveDate> {
    let mut dias = VENTANA_DIAS;
    loop {
        let desde = restar(hasta, dias).max(serie.fecha_inicio);
        let hallada = recorridas(serie, desde, hasta)
            .into_iter()
            .rev()
            .find(|r| cumple(r));
        if hallada.is_some() || desde == serie.fecha_inicio {
            return hallada.map(|r| r.original);
        }
        dias *= 2;
    }
}

/// La primera original desde `desde` que cumple `cumple`, sin mirar `fecha_fin`.
fn buscar_adelante(
    serie: &Serie,
    desde: NaiveDate,
    cumple: impl Fn(&Recorrida) -> bool,
) -> Option<NaiveDate> {
    let mut dias = VENTANA_DIAS;
    while dias <= VENTANA_MAXIMA_DIAS {
        let hallada = recorridas(serie, desde, sumar(desde, dias))
            .into_iter()
            .find(|r| cumple(r));
        if hallada.is_some() {
            return hallada.map(|r| r.original);
        }
        dias *= 2;
    }
    None
}

/// Copia de `serie` terminada donde dice [`limites_de_corte`]. `RangoInvalido` si no le queda
/// ninguna fecha antes de `desde` (el corte es en sitio) o si ya no toca ninguna desde ese día
/// porque terminó.
pub fn cortar(serie: &Serie, desde: NaiveDate) -> Result<Serie, ErrorRegla> {
    let limites = limites_de_corte(serie, desde);
    let ya_termino = serie
        .fecha_fin
        .is_some_and(|fin| desde > fin && limites.primera_siguiente > fin);
    if desde <= serie.fecha_inicio || ya_termino {
        return Err(ErrorRegla::RangoInvalido);
    }
    let fin = limites.fin_anterior.ok_or(ErrorRegla::RangoInvalido)?;
    // `clone` copia la serie completa (regla, pausas, ...) para no tocar la original.
    let mut copia = serie.clone();
    copia.fecha_fin = Some(fin);
    Ok(copia)
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::regla::{ErrorRegla, Regla};
    use crate::recurrencia::util_pruebas::{de_apoyo, f, fechas, festivos, resueltas, serie};
    use crate::recurrencia::{DiasSemana, Festivos, SiNoHabil};
    use chrono::{Days, Weekday};
    use std::collections::BTreeSet;

    fn mensual(si: SiNoHabil, dia: u32, intervalo: u32) -> Serie {
        serie(Regla::MensualDia { intervalo, dia }, "2027-01-01").con_habiles(si, de_apoyo())
    }

    fn semanal(intervalo: u32, dias: &[Weekday], festivos: Arc<Festivos>) -> Serie {
        let dias = DiasSemana::de(dias);
        serie(Regla::Semanal { intervalo, dias }, "2027-01-01")
            .con_habiles(SiNoHabil::Anterior, festivos)
    }

    fn limites(fin_anterior: &str, primera_siguiente: &str) -> LimitesDeCorte {
        LimitesDeCorte {
            fin_anterior: Some(f(fin_anterior)),
            primera_siguiente: f(primera_siguiente),
        }
    }

    #[test]
    fn sin_movidas_igual_que_antes() {
        let s = mensual(SiNoHabil::Siguiente, 15, 1);
        assert_eq!(
            limites_de_corte(&s, f("2027-04-15")),
            limites("2027-04-14", "2027-04-15")
        );
        // Con `igual`, tampoco importa que el 15 de mayo sea sábado.
        let igual = mensual(SiNoHabil::Igual, 15, 1);
        assert_eq!(
            limites_de_corte(&igual, f("2027-05-17")),
            limites("2027-05-16", "2027-05-17")
        );
    }

    #[test]
    fn la_que_pasa_a_desde_o_despues_es_de_la_nueva() {
        let s = mensual(SiNoHabil::Siguiente, 15, 1);
        for desde in ["2027-05-16", "2027-05-17"] {
            assert_eq!(
                limites_de_corte(&s, f(desde)),
                limites("2027-04-15", "2027-05-15"),
                "{desde}"
            );
        }
        // Al día siguiente de tocar ya no cruza.
        assert_eq!(
            limites_de_corte(&s, f("2027-05-18")),
            limites("2027-05-17", "2027-05-18")
        );
    }

    #[test]
    fn la_que_se_adelanto_es_de_la_anterior() {
        // El lunes 15 de marzo es festivo: toca el viernes 12.
        let s = mensual(SiNoHabil::Anterior, 15, 1);
        assert_eq!(
            limites_de_corte(&s, f("2027-03-15")),
            limites("2027-03-15", "2027-04-15")
        );
    }

    #[test]
    fn sin_ninguna_antes_es_en_sitio() {
        let s = Serie {
            fecha_inicio: f("2027-05-01"),
            ..mensual(SiNoHabil::Siguiente, 15, 1)
        };
        assert_eq!(
            limites_de_corte(&s, f("2027-05-17")),
            LimitesDeCorte {
                fin_anterior: None,
                primera_siguiente: f("2027-05-15"),
            }
        );
        assert_eq!(
            cortar(&s, f("2027-05-17")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn una_pausa_no_cambia_el_limite() {
        let mut s = mensual(SiNoHabil::Siguiente, 15, 1);
        s.pausas = vec![crate::recurrencia::Pausa {
            desde: f("2027-04-01"),
            hasta: Some(f("2027-05-31")),
        }];
        assert_eq!(
            limites_de_corte(&s, f("2027-05-17")),
            limites("2027-04-15", "2027-05-15")
        );
    }

    #[test]
    fn se_puede_cortar_en_la_ultima_aunque_toque_despues_del_fin() {
        let mut s = mensual(SiNoHabil::Siguiente, 15, 1);
        s.fecha_fin = Some(f("2027-05-15"));
        let anterior = cortar(&s, f("2027-05-17")).unwrap();
        assert_eq!(anterior.fecha_fin, Some(f("2027-04-15")));
        assert_eq!(
            cortar(&s, f("2027-05-18")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn la_adelantada_que_choca_no_revive_en_la_nueva() {
        // El lunes 15 de marzo es festivo y su destino, el viernes 12, ya es de la serie. Una nueva
        // que empezara el 15 no podría adelantarlo y lo mandaría al martes 16.
        let s = semanal(1, &[Weekday::Mon, Weekday::Wed, Weekday::Fri], de_apoyo());
        assert_eq!(
            limites_de_corte(&s, f("2027-03-15")),
            limites("2027-03-14", "2027-03-17")
        );
    }

    #[test]
    fn la_que_choca_no_mueve_el_fin_de_la_anterior() {
        // Igual, pero con el sábado 13, que no se mueve y toca desde el día del corte: es de la nueva.
        let s = semanal(1, &[Weekday::Mon, Weekday::Fri, Weekday::Sat], de_apoyo());
        assert_eq!(
            limites_de_corte(&s, f("2027-03-13")),
            limites("2027-03-12", "2027-03-13")
        );
        // La excepción que se acepta: ningún inicio evita que la del lunes 15 reviva el martes 16.
        let nueva = Serie {
            fecha_inicio: f("2027-03-13"),
            ..s
        };
        assert_eq!(
            fechas(&nueva, f("2027-03-01"), f("2027-03-21")),
            ["2027-03-13", "2027-03-16", "2027-03-19", "2027-03-20"].map(f)
        );
        // En una diaria no revive: el martes 16 ya es suyo y el lunes vuelve a chocar.
        let diaria = serie(Regla::Diaria { intervalo: 1 }, "2027-01-01")
            .con_habiles(SiNoHabil::Anterior, de_apoyo());
        assert_eq!(
            limites_de_corte(&diaria, f("2027-03-13")),
            limites("2027-03-12", "2027-03-13")
        );
    }

    #[test]
    fn una_diaria_con_intervalo_conserva_el_ritmo_aunque_no_pueda_adelantar_la_primera() {
        // Cada 5 días: 5, 10, 15 (festivo, toca el viernes 12) y 20 de marzo. Ningún inicio conserva
        // el ritmo y deja adelantar la del 15: pasa al martes 16.
        let s = serie(Regla::Diaria { intervalo: 5 }, "2027-03-05")
            .con_habiles(SiNoHabil::Anterior, de_apoyo());
        let corte = limites_de_corte(&s, f("2027-03-12"));
        assert_eq!(corte, limites("2027-03-11", "2027-03-15"));
        let nueva = Serie {
            fecha_inicio: corte.primera_siguiente,
            ..s
        };
        assert_eq!(
            fechas(&nueva, f("2027-03-01"), f("2027-03-26")),
            ["2027-03-16", "2027-03-20", "2027-03-25"].map(f)
        );
    }

    #[test]
    fn la_nueva_puede_adelantar_su_primera_fecha() {
        // El 15 de mayo, sábado, toca el viernes 14; y la del 15 de abril, festivo, el miércoles 14.
        let s = Serie {
            festivos: festivos(&["2027-04-15"]),
            ..mensual(SiNoHabil::Anterior, 15, 1)
        };
        // Empieza el 14 y no el 15: si no, la de mayo pasaría al lunes 17.
        assert_eq!(
            limites_de_corte(&s, f("2027-04-15")),
            limites("2027-04-15", "2027-05-14")
        );
    }

    #[test]
    fn cortar_en_una_adelantada_conserva_el_ritmo() {
        // Lunes cada dos semanas (…, 1, 15 y 29 de marzo); el 15 toca el viernes 12, que es de una
        // semana sin fechas.
        let s = semanal(2, &[Weekday::Mon], de_apoyo());
        let s = Serie {
            fecha_inicio: f("2027-01-04"),
            ..s
        };
        assert_eq!(
            fechas(&s, f("2027-03-01"), f("2027-03-31")),
            ["2027-03-01", "2027-03-12", "2027-03-29"].map(f)
        );
        let corte = limites_de_corte(&s, f("2027-03-12"));
        assert_eq!(corte, limites("2027-03-11", "2027-03-02"));
        let nueva = Serie {
            fecha_inicio: corte.primera_siguiente,
            ..s
        };
        assert_eq!(
            fechas(&nueva, f("2027-03-01"), f("2027-03-31")),
            ["2027-03-12", "2027-03-29"].map(f)
        );
    }

    /// Semanal en `dias`, al hábil siguiente, con estos festivos de septiembre de 2027.
    fn siguiente(dias: &[Weekday], no_habiles: &[&str]) -> Serie {
        semanal(1, dias, festivos(no_habiles))
            .con_habiles(SiNoHabil::Siguiente, festivos(no_habiles))
    }

    #[test]
    fn una_resuelta_en_su_dia_no_cruza_aunque_hoy_se_moveria() {
        // El viernes 17 se hizo en su día y luego se volvió festivo.
        let s = siguiente(&[Weekday::Fri], &["2027-09-17"]);
        let lunes = f("2027-09-20");
        assert_eq!(
            limites_de_corte(&s, lunes),
            limites("2027-09-10", "2027-09-17")
        );
        let s = s.con_resueltas(resueltas(&[("2027-09-17", "2027-09-17")]));
        assert_eq!(
            limites_de_corte(&s, lunes),
            limites("2027-09-19", "2027-09-20")
        );
    }

    #[test]
    fn una_resuelta_donde_tocaba_cruza_aunque_ya_no_haya_festivo() {
        // Tocaba el lunes 20 al resolverla: es de la nueva, así que el corte la dejaría fuera.
        let s = siguiente(&[Weekday::Fri], &[]);
        let lunes = f("2027-09-20");
        assert_eq!(
            limites_de_corte(&s, lunes),
            limites("2027-09-19", "2027-09-20")
        );
        let s = s.con_resueltas(resueltas(&[("2027-09-17", "2027-09-20")]));
        assert_eq!(
            limites_de_corte(&s, lunes).fin_anterior,
            Some(f("2027-09-10"))
        );
        // Al día siguiente ya no cruza.
        assert_eq!(
            limites_de_corte(&s, f("2027-09-21")),
            limites("2027-09-20", "2027-09-21")
        );
    }

    #[test]
    fn la_retenida_se_cuenta_aunque_la_del_sabado_ya_resuelta_sea_festivo() {
        // El viernes 17 pasa al lunes 20 por encima del sábado 18, que se hizo en su día y luego se
        // volvió festivo: el corte del lunes sigue reteniendo las dos.
        let s = siguiente(&[Weekday::Fri, Weekday::Sat], &["2027-09-17", "2027-09-18"])
            .con_resueltas(resueltas(&[("2027-09-18", "2027-09-18")]));
        let lunes = f("2027-09-20");
        let corte = limites_de_corte(&s, lunes);
        assert_eq!(corte.fin_anterior, Some(f("2027-09-18")));
        assert_eq!(
            inicio_con_otra_regla(&s, lunes, corte.fin_anterior),
            f("2027-09-21")
        );
        assert_eq!(
            fechas(
                &cortar(&s, lunes).unwrap(),
                f("2027-09-13"),
                f("2027-09-30")
            ),
            ["2027-09-18", "2027-09-20"].map(f)
        );
    }

    /// Números repetibles para la prueba de abajo.
    struct Azar(u64);

    impl Azar {
        fn hasta(&mut self, n: u64) -> u64 {
            self.0 = self
                .0
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (self.0 >> 33) % n
        }
    }

    /// Muchos cortes con fechas resueltas antes de que cambiaran los festivos: la anterior conserva
    /// todo lo suyo y la nueva da exactamente lo demás. Con `anterior` se admiten las excepciones de
    /// la especificación.
    #[test]
    fn cortes_con_resueltas_ni_duplican_ni_pierden() {
        let mut azar = Azar(7);
        let (mut hechos, mut bloqueados, mut excepciones) = (0, 0, 0);
        let casos: u64 = 3_000;
        for caso in 0..casos {
            let dia_de = |azar: &mut Azar, n| f("2027-03-01") + Days::new(azar.hasta(n));
            let regla = match azar.hasta(4) {
                0 => Regla::Diaria {
                    intervalo: 1 + azar.hasta(5) as u32,
                },
                1 => Regla::MensualDia {
                    intervalo: 1,
                    dia: 1 + azar.hasta(31) as u32,
                },
                _ => {
                    let dias: Vec<Weekday> = (0..7u8)
                        .filter(|_| azar.hasta(2) == 0)
                        .map(|n| Weekday::try_from(n).unwrap())
                        .collect();
                    Regla::Semanal {
                        intervalo: 1 + azar.hasta(2) as u32,
                        dias: DiasSemana::de(if dias.is_empty() {
                            &[Weekday::Fri]
                        } else {
                            &dias
                        }),
                    }
                }
            };
            let cada_vez = !matches!(
                regla,
                Regla::Diaria { intervalo: 2.. } | Regla::Semanal { intervalo: 2.., .. }
            );
            let si = if azar.hasta(2) == 0 {
                SiNoHabil::Siguiente
            } else {
                SiNoHabil::Anterior
            };
            let lista = |azar: &mut Azar| {
                let dias: BTreeSet<String> = (0..azar.hasta(8))
                    .map(|_| dia_de(azar, 28).to_string())
                    .collect();
                festivos(&dias.iter().map(String::as_str).collect::<Vec<_>>())
            };
            let base = serie(regla, "2027-02-01").con_habiles(si, lista(&mut azar));
            // Se resuelven algunas hasta un día y después cambia la lista.
            let ultimo = dia_de(&mut azar, 28);
            let ya = recorridas(&base, base.fecha_inicio, ultimo)
                .into_iter()
                .filter(|_| azar.hasta(3) == 0)
                .map(|r| (r.original, r.toca.unwrap_or(r.original)))
                .collect::<Vec<_>>();
            let s = base
                .con_habiles(si, lista(&mut azar))
                .con_resueltas(Arc::new(crate::recurrencia::Resueltas::de(ya.clone())));
            let desde = dia_de(&mut azar, 40);
            let que_tocan = |s: &Serie| -> Vec<(NaiveDate, NaiveDate)> {
                crate::recurrencia::generadas(s, f("2027-01-01"), f("2027-07-31"))
                    .into_iter()
                    .map(|g| (g.original, g.toca))
                    .collect()
            };
            let antes = que_tocan(&s);
            // Lo ya resuelto nunca cambia de día.
            assert!(ya.iter().all(|par| antes.contains(par)), "caso {caso}");
            let corte = limites_de_corte(&s, desde);
            let limite = corte
                .fin_anterior
                .map_or(s.fecha_inicio, |fin| sumar(fin, 1));
            if let Some(ultima) = ya.last().map(|(o, _)| *o).filter(|o| *o >= limite) {
                // Solo se bloquea si alguna resuelta tocaba desde ese día.
                let motivo = ya.iter().any(|(_, toca)| *toca >= desde);
                assert!(motivo, "caso {caso}: {ultima} bloquea {desde}");
                bloqueados += 1;
                continue;
            }
            let Ok(anterior) = cortar(&s, desde) else {
                continue;
            };
            hechos += 1;
            let de_la_anterior = que_tocan(&anterior);
            let (suyas, demas): (Vec<_>, Vec<_>) =
                antes.iter().copied().partition(|(o, _)| *o < limite);
            assert_eq!(de_la_anterior, suyas, "caso {caso}");
            let nueva = Serie {
                fecha_inicio: corte.primera_siguiente,
                resueltas: Arc::default(),
                ..s.clone()
            };
            let de_la_nueva = que_tocan(&nueva);
            // Con un intervalo mayor, la nueva cuenta sus semanas o días desde su inicio.
            if cada_vez && de_la_nueva != demas {
                assert_eq!(si, SiNoHabil::Anterior, "caso {caso}: {s:?} {desde}");
                excepciones += 1;
            }
            // Con otra regla, la nueva empieza después de todo lo de la anterior.
            let inicio = inicio_con_otra_regla(&s, desde, corte.fin_anterior);
            assert!(inicio >= desde);
            assert!(
                de_la_anterior.iter().all(|(_, toca)| *toca < inicio),
                "caso {caso}"
            );
        }
        assert!(hechos > casos / 2 && bloqueados > 0);
        // Con `anterior`, alguna que no salía revive o se corre un día hábil: son rarísimas.
        assert!(excepciones * 1_000 < hechos);
    }

    #[test]
    fn cortar_no_duplica_ni_pierde() {
        let vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        let anterior = cortar(&vieja, f("2026-11-10")).unwrap();
        assert_eq!(anterior.fecha_fin, Some(f("2026-11-09")));
        let nueva = serie(Regla::Diaria { intervalo: 1 }, "2026-11-10");
        let mut todas = fechas(&anterior, f("2026-11-01"), f("2026-11-20"));
        todas.extend(fechas(&nueva, f("2026-11-01"), f("2026-11-20")));
        assert_eq!(todas.len(), 20);
        todas.dedup();
        assert_eq!(todas.len(), 20);
    }

    #[test]
    fn cortar_en_el_inicio_es_invalido() {
        let vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        assert_eq!(
            cortar(&vieja, f("2026-11-01")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
        assert_eq!(
            cortar(&vieja, f("2026-10-01")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn cortar_despues_del_fin_es_invalido() {
        let mut vieja = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        vieja.fecha_fin = Some(f("2026-11-20"));
        assert_eq!(
            cortar(&vieja, f("2026-11-21")).err(),
            Some(ErrorRegla::RangoInvalido)
        );
        let ok = cortar(&vieja, f("2026-11-20")).unwrap();
        assert_eq!(ok.fecha_fin, Some(f("2026-11-19")));
        assert_eq!(ok.fecha_inicio, vieja.fecha_inicio);
        assert_eq!(ok.regla, vieja.regla);
        assert_eq!(ok.arrastrar, vieja.arrastrar);
    }
}
