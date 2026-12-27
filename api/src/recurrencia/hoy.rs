//! Vista "Hoy": lo que toca hoy y lo atrasado que se arrastra.

use super::generar::puede_mover;
use super::ocurrencia::{Ocurrencia, Registro, Situacion, la_que_toca, ocurrencias};
use super::serie::Serie;
use chrono::{Days, NaiveDate};
use std::collections::{BTreeSet, HashMap};

/// Cuántos días hacia atrás se arrastran las ocurrencias atrasadas.
pub const VENTANA_ARRASTRE_DIAS: i64 = 90;

/// Lo que la vista "Hoy" muestra de una serie.
#[derive(Debug, Clone, PartialEq)]
pub struct VistaHoy {
    pub atrasadas: Vec<Ocurrencia>,
    pub del_dia: Vec<Ocurrencia>,
    /// La racha de fechas sin resolver de la serie, colgada de la fila que la lleva.
    pub atraso: Option<Atraso>,
}

/// Racha de fechas seguidas sin resolver de una serie que arrastra.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Atraso {
    /// Fecha original de la fila que lleva el atraso.
    pub de: NaiveDate,
    /// El vencimiento de la fecha más vieja de la racha.
    pub desde: NaiveDate,
    /// Cuántas fechas sin resolver hay en la racha. Si la fila es la de hoy, no se cuenta a sí
    /// misma ni a una movida que siga en plazo; si es una fila atrasada, sí se cuenta.
    pub fechas: u32,
}

/// Ocurrencias de la ventana de arrastre: de `hoy − VENTANA_ARRASTRE_DIAS` a `hoy`.
fn ventana(serie: &Serie, registros: &[Registro], hoy: NaiveDate) -> Vec<Ocurrencia> {
    // Si restar la ventana se sale del calendario, se parte del primer día posible.
    let desde = hoy
        .checked_sub_days(Days::new(VENTANA_ARRASTRE_DIAS as u64))
        .unwrap_or(NaiveDate::MIN);
    ocurrencias(serie, registros, desde, hoy, hoy)
}

/// Las propias de la ventana: no pospuestas, de la más vieja a la más nueva.
fn propias(ventana: &[Ocurrencia]) -> Vec<&Ocurrencia> {
    // `ocurrencias` ya las da por fecha efectiva: una movida cuenta en el día en que toca.
    ventana.iter().filter(|o| !o.pospuesta).collect()
}

fn sin_resolver(o: &Ocurrencia) -> bool {
    matches!(o.situacion, Situacion::Pendiente | Situacion::Atrasada)
}

/// La racha de `propias` (ver [`racha_actual`]), de la más nueva a la más vieja.
fn racha_de<'a>(
    serie: &Serie,
    propias: &[&'a Ocurrencia],
    registros: &[Registro],
    hoy: NaiveDate,
) -> Vec<&'a Ocurrencia> {
    // Una fecha pospuesta (con `fecha_nueva`, aunque luego se completara) corta la racha aunque
    // su fecha nueva caiga fuera de la ventana, en el lugar en que tocaba. Con dos registros de
    // la misma fecha vale el último, igual que en `ocurrencias()`.
    let ultimos: HashMap<NaiveDate, &Registro> =
        registros.iter().map(|r| (r.fecha_original, r)).collect();
    let cortes: Vec<NaiveDate> = ultimos
        .values()
        .filter(|r| r.fecha_nueva.is_some())
        .map(|r| la_que_toca(serie, r))
        .collect();
    let mut racha = Vec::new();
    // Para la última, el tope es mañana: una pospuesta entre ella y hoy (o la de hoy) la corta.
    let mut tope = hoy.succ_opt().unwrap_or(hoy);
    // Hacia atrás desde la última, de la más nueva a la más vieja.
    for o in propias.iter().rev() {
        if !sin_resolver(o) {
            break;
        }
        if cortes.iter().any(|c| *c >= o.fecha_efectiva && *c < tope) {
            break;
        }
        racha.push(*o);
        tope = o.fecha_efectiva;
    }
    racha
}

/// Las `fecha_original` sin resolver de la racha actual de la serie: desde su última ocurrencia
/// no pospuesta anterior o igual a `hoy` (incluida la de hoy si está sin resolver), hacia atrás
/// dentro de la ventana de arrastre, hasta la primera completada u omitida o hasta una fecha
/// pospuesta. Vacía si la serie no arrastra. Es lo que "Hoy" cuenta en su fila con atraso.
pub fn racha_actual(serie: &Serie, registros: &[Registro], hoy: NaiveDate) -> BTreeSet<NaiveDate> {
    if !serie.arrastrar {
        return BTreeSet::new();
    }
    let ventana = ventana(serie, registros, hoy);
    racha_de(serie, &propias(&ventana), registros, hoy)
        .into_iter()
        .map(|o| o.fecha_original)
        .collect()
}

/// Vista de `hoy`: todo lo de hoy y, si la serie arrastra, una sola fila atrasada con su racha
/// (más las pospuestas atrasadas, que siguen siendo filas propias y sin atraso).
pub fn para_hoy(serie: &Serie, registros: &[Registro], hoy: NaiveDate) -> VistaHoy {
    // Del día: las que tienen a `hoy` dentro de su plazo [fecha_efectiva, vence].
    let primera = hoy
        .checked_sub_days(Days::new(u64::from(serie.plazo_dias.saturating_sub(1))))
        .unwrap_or(NaiveDate::MIN);
    let del_dia: Vec<Ocurrencia> = ocurrencias(serie, registros, primera, hoy, hoy)
        .into_iter()
        .filter(|o| o.vence >= hoy)
        .collect();
    if !serie.arrastrar {
        return VistaHoy {
            atrasadas: Vec::new(),
            del_dia,
            atraso: None,
        };
    }
    let ventana = ventana(serie, registros, hoy);

    // Las pospuestas atrasadas siguen sueltas, cada una en su fila.
    let mut atrasadas: Vec<Ocurrencia> = ventana
        .iter()
        .filter(|o| o.pospuesta && o.situacion == Situacion::Atrasada)
        .cloned()
        .collect();

    let propias = propias(&ventana);
    let mut atraso = None;
    if let Some(ultima) = propias.last().copied() {
        let racha = racha_de(serie, &propias, registros, hoy);
        let mas_vieja = racha.last().copied().unwrap_or(ultima).vence;
        if ultima.vence >= hoy {
            // Al moverse, una anterior puede seguir en plazo: tiene su fila del día y no es
            // atraso. Si hay alguna vencida, la más vieja de la racha lo está.
            let anteriores = if puede_mover(serie) {
                racha.iter().filter(|o| o.vence < hoy).count()
            } else {
                racha.len().saturating_sub(1)
            };
            // La fila de hoy (aún dentro de su plazo) lleva el atraso; Atrasadas solo trae pospuestas.
            if sin_resolver(ultima) && anteriores > 0 {
                atraso = Some(Atraso {
                    de: ultima.fecha_original,
                    desde: mas_vieja,
                    fechas: anteriores as u32,
                });
            }
        } else if ultima.situacion == Situacion::Atrasada && !racha.is_empty() {
            atrasadas.push(ultima.clone());
            if racha.len() >= 2 {
                atraso = Some(Atraso {
                    de: ultima.fecha_original,
                    desde: mas_vieja,
                    fechas: racha.len() as u32,
                });
            }
        }
    }
    atrasadas.sort_by_key(|o| (o.fecha_efectiva, o.fecha_original));
    VistaHoy {
        atrasadas,
        del_dia,
        atraso,
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::ocurrencia::Estado;
    use crate::recurrencia::regla::{DiasSemana, Regla};
    use crate::recurrencia::util_pruebas::{f, serie};
    use chrono::Weekday;
    use std::collections::BTreeSet;

    fn hoy() -> NaiveDate {
        f("2026-11-10")
    }

    fn lunes(inicio: &str) -> Serie {
        serie(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            inicio,
        )
    }

    fn reg(original: &str, estado: Estado, completada: Option<&str>) -> Registro {
        Registro {
            fecha_original: f(original),
            estado,
            fecha_nueva: None,
            completada_el: completada.map(f),
            tocaba: None,
        }
    }

    fn con_arrastre(mut s: Serie) -> Serie {
        s.arrastrar = true;
        s
    }

    fn pospuesta(original: &str, nueva: &str) -> Registro {
        Registro {
            fecha_original: f(original),
            estado: Estado::Pospuesta,
            fecha_nueva: Some(f(nueva)),
            completada_el: None,
            tocaba: None,
        }
    }

    #[test]
    fn una_fila_por_serie_con_su_racha() {
        let vista = para_hoy(&lunes("2026-10-05"), &[], hoy());
        let fechas: Vec<_> = vista.atrasadas.iter().map(|o| o.fecha_efectiva).collect();
        assert_eq!(fechas, vec![f("2026-11-09")]);
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-09"),
                desde: f("2026-10-05"),
                fechas: 6
            })
        );
        assert!(vista.del_dia.is_empty());
    }

    #[test]
    fn completar_la_ultima_corta_todo() {
        let r = [reg("2026-11-09", Estado::Completada, Some("2026-11-09"))];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn completar_en_medio_acorta_la_racha() {
        let r = [reg("2026-10-19", Estado::Completada, Some("2026-10-19"))];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(vista.atrasadas.len(), 1);
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-09"),
                desde: f("2026-10-26"),
                fechas: 3
            })
        );
    }

    #[test]
    fn omitir_en_medio_corta_la_racha() {
        let r = [reg("2026-11-02", Estado::Omitida, None)];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(vista.atrasadas.len(), 1);
        assert_eq!(vista.atrasadas[0].fecha_original, f("2026-11-09"));
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn sin_arrastre_no_muestra_atrasadas() {
        let mut s = lunes("2026-10-05");
        s.arrastrar = false;
        let vista = para_hoy(&s, &[], hoy());
        assert!(vista.atrasadas.is_empty());
        assert!(vista.atraso.is_none());
    }

    #[test]
    fn ventana_de_90_dias() {
        let vista = para_hoy(&lunes("2026-01-05"), &[], hoy());
        assert_eq!(vista.atrasadas.len(), 1);
        assert_eq!(vista.atrasadas[0].fecha_efectiva, f("2026-11-09"));
        let atraso = vista.atraso.unwrap();
        assert_eq!(atraso.desde, f("2026-08-17"));
        assert_eq!(atraso.fechas, 13);
    }

    #[test]
    fn diaria_que_toca_hoy_lleva_el_atraso_en_del_dia() {
        let s = con_arrastre(serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"));
        let vista = para_hoy(&s, &[], hoy());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.del_dia[0].fecha_original, f("2026-11-10"));
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-10"),
                desde: f("2026-11-01"),
                fechas: 9
            })
        );
    }

    #[test]
    fn hoy_hecha_no_lleva_atraso() {
        let s = con_arrastre(serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"));
        let r = [reg("2026-11-10", Estado::Completada, Some("2026-11-10"))];
        let vista = para_hoy(&s, &r, hoy());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_atrasada_sigue_suelta() {
        let r = [pospuesta("2026-11-02", "2026-11-05")];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        let fechas: Vec<_> = vista.atrasadas.iter().map(|o| o.fecha_efectiva).collect();
        assert_eq!(fechas, vec![f("2026-11-05"), f("2026-11-09")]);
        // La racha de los lunes arranca después del 2 de noviembre: solo el 9, o sea sin atraso.
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_fuera_de_ventana_corta_la_racha() {
        let r = [pospuesta("2026-11-02", "2026-12-20")];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(vista.atrasadas.len(), 1);
        assert_eq!(vista.atrasadas[0].fecha_original, f("2026-11-09"));
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_fuera_de_ventana_deja_la_racha_posterior() {
        // Con el 26 de octubre pospuesto lejos, la racha va del 2 al 9 de noviembre.
        let r = [pospuesta("2026-10-26", "2026-12-20")];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-09"),
                desde: f("2026-11-02"),
                fechas: 2
            })
        );
    }

    #[test]
    fn pospuesta_y_completada_corta_la_racha() {
        // El 26 de octubre se pospuso al 28 y se completó: el registro queda Completada con fecha nueva.
        let r = [Registro {
            fecha_original: f("2026-10-26"),
            estado: Estado::Completada,
            fecha_nueva: Some(f("2026-10-28")),
            completada_el: Some(f("2026-10-28")),
            tocaba: None,
        }];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-09"),
                desde: f("2026-11-02"),
                fechas: 2
            })
        );
    }

    #[test]
    fn pospuesta_reemplazada_por_otro_registro_ya_no_corta() {
        // El último registro de la fecha gana: ya sin fecha nueva, no corta.
        let r = [
            pospuesta("2026-10-26", "2026-12-20"),
            reg("2026-10-26", Estado::Pendiente, None),
        ];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert_eq!(vista.atraso.unwrap().fechas, 6);
    }

    #[test]
    fn una_sola_fecha_antes_de_hoy_lleva_atraso_de_uno() {
        let s = con_arrastre(serie(Regla::Diaria { intervalo: 1 }, "2026-11-09"));
        let vista = para_hoy(&s, &[], hoy());
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-10"),
                desde: f("2026-11-09"),
                fechas: 1
            })
        );
    }

    #[test]
    fn la_pausa_no_corta_la_racha() {
        let mut s = lunes("2026-10-05");
        s.pausas = vec![crate::recurrencia::serie::Pausa {
            desde: f("2026-10-20"),
            hasta: Some(f("2026-10-31")),
        }];
        let vista = para_hoy(&s, &[], hoy());
        // Sin el 26 de octubre (en pausa): 5, 12 y 19 de octubre, 2 y 9 de noviembre.
        assert_eq!(vista.atraso.unwrap().fechas, 5);
    }

    #[test]
    fn del_dia_incluye_lo_ya_completado() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        let r = [reg("2026-11-10", Estado::Completada, Some("2026-11-10"))];
        let vista = para_hoy(&s, &r, hoy());
        assert_eq!(vista.del_dia.len(), 1);
        assert_eq!(
            vista.del_dia[0].situacion,
            Situacion::Completada { a_tiempo: true }
        );
    }

    #[test]
    fn pospuesta_la_de_hoy_con_racha_previa() {
        // Diaria con nueve días sin hacer; hoy se pospone la de hoy a mañana: la racha se corta.
        let s = con_arrastre(serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"));
        let r = [pospuesta("2026-11-10", "2026-11-11")];
        let vista = para_hoy(&s, &r, hoy());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_la_ultima_anterior_a_hoy_con_racha_previa() {
        // Lunes con racha de octubre; el lunes 9 se pospone al miércoles 11: no queda fila propia.
        let r = [pospuesta("2026-11-09", "2026-11-11")];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_movida_a_hoy() {
        // El lunes 2 se pospone a hoy: aparece en del_dia, no en atrasadas, y corta la racha
        // de los lunes anteriores; la del 9 queda sola (sin atraso).
        let r = [pospuesta("2026-11-02", "2026-11-10")];
        let vista = para_hoy(&lunes("2026-10-05"), &r, hoy());
        assert!(
            vista
                .del_dia
                .iter()
                .any(|o| o.fecha_original == f("2026-11-02"))
        );
        let originales: Vec<_> = vista.atrasadas.iter().map(|o| o.fecha_original).collect();
        assert_eq!(originales, vec![f("2026-11-09")]);
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn racha_actual_coincide_con_para_hoy() {
        let diaria = con_arrastre(serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"));
        let mut sin_arrastre = lunes("2026-10-05");
        sin_arrastre.arrastrar = false;
        let mut con_pausa = lunes("2026-10-05");
        con_pausa.pausas = vec![crate::recurrencia::serie::Pausa {
            desde: f("2026-10-20"),
            hasta: Some(f("2026-10-31")),
        }];
        let fechas =
            |lista: &[&str]| -> BTreeSet<NaiveDate> { lista.iter().map(|d| f(d)).collect() };
        let casos: Vec<(&str, Serie, Vec<Registro>, BTreeSet<NaiveDate>)> = vec![
            (
                "sin registros",
                lunes("2026-10-05"),
                vec![],
                fechas(&[
                    "2026-10-05",
                    "2026-10-12",
                    "2026-10-19",
                    "2026-10-26",
                    "2026-11-02",
                    "2026-11-09",
                ]),
            ),
            (
                "completada en medio",
                lunes("2026-10-05"),
                vec![reg("2026-10-19", Estado::Completada, Some("2026-10-19"))],
                fechas(&["2026-10-26", "2026-11-02", "2026-11-09"]),
            ),
            (
                "completada la última",
                lunes("2026-10-05"),
                vec![reg("2026-11-09", Estado::Completada, Some("2026-11-09"))],
                fechas(&[]),
            ),
            (
                "omitida en medio",
                lunes("2026-10-05"),
                vec![reg("2026-11-02", Estado::Omitida, None)],
                fechas(&["2026-11-09"]),
            ),
            (
                "pospuesta dentro de la ventana corta",
                lunes("2026-10-05"),
                vec![pospuesta("2026-11-02", "2026-11-05")],
                fechas(&["2026-11-09"]),
            ),
            (
                "pospuesta fuera de la ventana corta",
                lunes("2026-10-05"),
                vec![pospuesta("2026-10-26", "2026-12-20")],
                fechas(&["2026-11-02", "2026-11-09"]),
            ),
            (
                "pospuesta la última",
                lunes("2026-10-05"),
                vec![pospuesta("2026-11-09", "2026-11-11")],
                fechas(&[]),
            ),
            (
                "la pausa no corta",
                con_pausa,
                vec![],
                fechas(&[
                    "2026-10-05",
                    "2026-10-12",
                    "2026-10-19",
                    "2026-11-02",
                    "2026-11-09",
                ]),
            ),
            ("sin arrastre, vacía", sin_arrastre, vec![], fechas(&[])),
            (
                "diaria que toca hoy: incluye la de hoy",
                diaria.clone(),
                vec![],
                (1..=10).map(|d| f(&format!("2026-11-{d:02}"))).collect(),
            ),
            (
                "diaria con la de hoy pospuesta",
                diaria.clone(),
                vec![pospuesta("2026-11-10", "2026-11-11")],
                fechas(&[]),
            ),
            (
                "diaria con la de hoy hecha",
                diaria,
                vec![reg("2026-11-10", Estado::Completada, Some("2026-11-10"))],
                fechas(&[]),
            ),
        ];
        for (nombre, s, r, esperada) in casos {
            let racha = racha_actual(&s, &r, hoy());
            assert_eq!(racha, esperada, "{nombre}");
            // Lo que cuenta "Hoy" sale de la misma racha.
            let vista = para_hoy(&s, &r, hoy());
            let pasadas = racha.iter().filter(|d| **d < hoy()).count() as u32;
            match vista.atraso {
                Some(atraso) => {
                    assert_eq!(atraso.fechas, pasadas, "{nombre}");
                    assert_eq!(Some(&atraso.desde), racha.first(), "{nombre}");
                }
                None => assert!(pasadas <= 1, "{nombre}"),
            }
        }
    }

    #[test]
    fn con_plazo_sale_en_del_dia_cada_dia() {
        let s = lunes("2026-11-09").con_plazo(3).unwrap();
        for dia in ["2026-11-09", "2026-11-10", "2026-11-11"] {
            let vista = para_hoy(&s, &[], f(dia));
            assert_eq!(vista.del_dia.len(), 1, "{dia}");
            assert_eq!(vista.del_dia[0].fecha_original, f("2026-11-09"), "{dia}");
            assert_eq!(vista.del_dia[0].situacion, Situacion::Pendiente, "{dia}");
            assert!(vista.atrasadas.is_empty(), "{dia}");
        }
        let vista = para_hoy(&s, &[], f("2026-11-12"));
        assert!(vista.del_dia.is_empty());
        let originales: Vec<_> = vista.atrasadas.iter().map(|o| o.fecha_original).collect();
        assert_eq!(originales, vec![f("2026-11-09")]);
        assert_eq!(vista.atrasadas[0].situacion, Situacion::Atrasada);
    }

    #[test]
    fn racha_desde_el_vencimiento() {
        // Cada 3 días desde el 1: el 1, 4, 7 y 10 sin resolver; la del 10 vence el 12.
        let s = serie(Regla::Diaria { intervalo: 3 }, "2026-11-01")
            .con_plazo(3)
            .unwrap();
        let vista = para_hoy(&s, &[], hoy());
        assert_eq!(vista.del_dia[0].fecha_original, f("2026-11-10"));
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2026-11-10"),
                desde: f("2026-11-03"),
                fechas: 3
            })
        );
    }

    #[test]
    fn sin_arrastre_desaparece_despues_de_vence() {
        let mut s = lunes("2026-11-09").con_plazo(3).unwrap();
        s.arrastrar = false;
        let vista = para_hoy(&s, &[], f("2026-11-11"));
        let originales: Vec<_> = vista.del_dia.iter().map(|o| o.fecha_original).collect();
        assert_eq!(originales, vec![f("2026-11-09")]);
        let vista = para_hoy(&s, &[], f("2026-11-12"));
        assert!(vista.del_dia.is_empty());
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_empalmada_no_truena() {
        // La del 9 (plazo 7) se pospone al domingo 15: su ventana se empalma con la del 16.
        let s = lunes("2026-11-09").con_plazo(7).unwrap();
        let r = [pospuesta("2026-11-09", "2026-11-15")];
        let vista = para_hoy(&s, &r, f("2026-11-16"));
        let fechas: Vec<_> = vista
            .del_dia
            .iter()
            .map(|o| (o.fecha_original, o.fecha_efectiva, o.situacion.clone()))
            .collect();
        assert_eq!(
            fechas,
            vec![
                (f("2026-11-09"), f("2026-11-15"), Situacion::Pendiente),
                (f("2026-11-16"), f("2026-11-16"), Situacion::Pendiente),
            ]
        );
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);
    }

    #[test]
    fn pospuesta_para_hoy_aparece_en_del_dia() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        let r = [Registro {
            fecha_original: f("2026-11-09"),
            estado: Estado::Pospuesta,
            fecha_nueva: Some(f("2026-11-10")),
            completada_el: None,
            tocaba: None,
        }];
        let vista = para_hoy(&s, &r, hoy());
        assert_eq!(vista.del_dia.len(), 2);
    }

    // --- Días no hábiles ---

    use crate::recurrencia::habiles::SiNoHabil;
    use crate::recurrencia::util_pruebas::{de_apoyo, festivos};

    /// El día 15 de cada mes desde `inicio`, al día hábil siguiente.
    fn dia_15(inicio: &str) -> Serie {
        let regla = Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        };
        serie(regla, inicio).con_habiles(SiNoHabil::Siguiente, de_apoyo())
    }

    #[test]
    fn atraso_desde_la_que_toca() {
        let vista = para_hoy(&dia_15("2027-05-01"), &[], f("2027-05-19"));
        assert_eq!(vista.atrasadas.len(), 1);
        assert_eq!(vista.atrasadas[0].vence, f("2027-05-17"));
        assert_eq!(vista.atraso, None);

        // La de mayo tocó el 17; la del 15 de junio es martes.
        let vista = para_hoy(&dia_15("2027-05-01"), &[], f("2027-06-16"));
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2027-06-15"),
                desde: f("2027-05-17"),
                fechas: 2
            })
        );
    }

    #[test]
    fn la_movida_toca_ese_dia_y_no_antes() {
        let s = dia_15("2027-05-01");
        for dia in ["2027-05-15", "2027-05-16"] {
            let vista = para_hoy(&s, &[], f(dia));
            assert!(vista.del_dia.is_empty() && vista.atrasadas.is_empty());
        }
        let vista = para_hoy(&s, &[], f("2027-05-17"));
        assert_eq!(vista.del_dia[0].fecha_original, f("2027-05-15"));
        assert_eq!(vista.del_dia[0].situacion, Situacion::Pendiente);
    }

    #[test]
    fn la_movida_no_corta_la_racha() {
        // El lunes 15 de marzo de 2027 es festivo y pasa al martes 16.
        let s = lunes("2027-03-08").con_habiles(SiNoHabil::Siguiente, de_apoyo());
        let vista = para_hoy(&s, &[], f("2027-03-23"));
        assert!(!vista.atrasadas[0].pospuesta);
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2027-03-22"),
                desde: f("2027-03-08"),
                fechas: 3
            })
        );
        assert_eq!(
            racha_actual(&s, &[], f("2027-03-23")),
            ["2027-03-08", "2027-03-15", "2027-03-22"].map(f).into()
        );
    }

    /// Viernes y sábados desde el 14 de mayo de 2027, festivo que pasa al lunes 17.
    fn viernes_y_sabado() -> Serie {
        let regla = Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(&[Weekday::Fri, Weekday::Sat]),
        };
        serie(regla, "2027-05-14").con_habiles(SiNoHabil::Siguiente, festivos(&["2027-05-14"]))
    }

    #[test]
    fn la_ultima_es_la_que_toco_al_final() {
        // El lunes 17 toca la del viernes 14 y la del sábado 15 sigue sin hacer.
        let vista = para_hoy(&viernes_y_sabado(), &[], f("2027-05-17"));
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.del_dia.len(), 1);
        assert_eq!(
            vista.atraso,
            Some(Atraso {
                de: f("2027-05-14"),
                desde: f("2027-05-15"),
                fechas: 1
            })
        );
        // Hecha la del lunes, la racha se corta ahí.
        let r = [Registro {
            tocaba: Some(f("2027-05-17")),
            ..reg("2027-05-14", Estado::Completada, Some("2027-05-17"))
        }];
        assert!(racha_actual(&viernes_y_sabado(), &r, f("2027-05-18")).is_empty());
    }

    #[test]
    fn la_pospuesta_corta_donde_tocaba() {
        // La del viernes 14 tocaba el lunes 17 y se pospuso: ese lunes corta la del sábado 15,
        // pero el domingo todavía no.
        let r = [pospuesta("2027-05-14", "2027-05-20")];
        let s = viernes_y_sabado();
        assert_eq!(
            racha_actual(&s, &r, f("2027-05-16")),
            [f("2027-05-15")].into()
        );
        assert!(racha_actual(&s, &r, f("2027-05-17")).is_empty());
    }

    #[test]
    fn el_corte_de_una_pospuesta_no_mira_las_pausas() {
        // En pausa el lunes 17, donde tocaba la pospuesta: igual corta ahí la del sábado 15.
        let mut s = viernes_y_sabado();
        s.pausas = vec![crate::recurrencia::serie::Pausa {
            desde: f("2027-05-17"),
            hasta: Some(f("2027-05-17")),
        }];
        let r = [pospuesta("2027-05-14", "2027-05-20")];
        assert!(racha_actual(&s, &r, f("2027-05-17")).is_empty());
    }

    #[test]
    fn la_resuelta_sin_tocaba_corta_en_su_original() {
        // Dato viejo: el viernes 14 queda antes del sábado 15, que sigue sin resolver.
        let r = [Registro {
            estado: Estado::Completada,
            completada_el: Some(f("2027-05-17")),
            ..pospuesta("2027-05-14", "2027-05-17")
        }];
        assert_eq!(
            racha_actual(&viernes_y_sabado(), &r, f("2027-05-17")),
            [f("2027-05-15")].into()
        );
    }

    #[test]
    fn la_movida_en_plazo_no_es_atraso() {
        // La del lunes 15, festivo, pasa al 16 y con plazo de 7 vence el 22.
        let s = |inicio| {
            lunes(inicio)
                .con_plazo(7)
                .unwrap()
                .con_habiles(SiNoHabil::Siguiente, de_apoyo())
        };
        let vista = para_hoy(&s("2027-03-15"), &[], f("2027-03-22"));
        assert_eq!(vista.del_dia.len(), 2);
        assert!(vista.atrasadas.is_empty());
        assert_eq!(vista.atraso, None);

        // Al día siguiente ya venció.
        let atraso = |desde, fechas| {
            Some(Atraso {
                de: f("2027-03-22"),
                desde: f(desde),
                fechas,
            })
        };
        let vista = para_hoy(&s("2027-03-15"), &[], f("2027-03-23"));
        assert_eq!(vista.del_dia.len(), 1);
        assert_eq!(vista.atraso, atraso("2027-03-22", 1));

        // Con otra más vieja: el 22 solo cuenta esa, que venció el 14.
        let vista = para_hoy(&s("2027-03-08"), &[], f("2027-03-22"));
        assert_eq!(vista.atraso, atraso("2027-03-14", 1));
        let vista = para_hoy(&s("2027-03-08"), &[], f("2027-03-23"));
        assert_eq!(vista.atraso, atraso("2027-03-14", 2));
    }

    #[test]
    fn con_igual_el_atraso_cuenta_como_siempre() {
        // Primer martes (1 de junio) y primer lunes (7) con plazo de 10: el 7 siguen vivas las dos.
        let regla = Regla::MensualPosicion {
            intervalo: 1,
            posicion: crate::recurrencia::Posicion::Primero,
            dias: DiasSemana::de(&[Weekday::Mon, Weekday::Tue]),
        };
        let s = serie(regla, "2027-06-01")
            .con_plazo(10)
            .unwrap()
            .con_habiles(SiNoHabil::Igual, de_apoyo());
        assert_eq!(
            para_hoy(&s, &[], f("2027-06-07")).atraso,
            Some(Atraso {
                de: f("2027-06-07"),
                desde: f("2027-06-10"),
                fechas: 1
            })
        );
    }
}
