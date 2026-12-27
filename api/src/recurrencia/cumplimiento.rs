//! Cumplimiento de un periodo y racha de ocurrencias completadas a tiempo.

use super::ocurrencia::{Ocurrencia, Registro, Situacion, ocurrencias};
use super::serie::Serie;
use chrono::{Days, NaiveDate};

/// Conteos y porcentaje de cumplimiento de un periodo.
#[derive(Debug, Clone, PartialEq)]
pub struct Cumplimiento {
    pub esperadas: u32,
    pub completadas: u32,
    pub omitidas: u32,
    pub a_tiempo: u32,
    pub tarde: u32,
    pub porcentaje: Option<f64>,
}

/// Cumplimiento de `ocurrencias` (ya filtradas al periodo): cuenta solo las esperadas,
/// es decir, las que vencen hasta `hoy`; porcentaje = completadas / (esperadas - omitidas).
pub fn cumplimiento(ocurrencias: &[Ocurrencia], hoy: NaiveDate) -> Cumplimiento {
    let mut c = Cumplimiento {
        esperadas: 0,
        completadas: 0,
        omitidas: 0,
        a_tiempo: 0,
        tarde: 0,
        porcentaje: None,
    };
    // Lo que aún no vence (incluso si ya se completó) todavía no es esperado.
    for o in ocurrencias.iter().filter(|o| o.vence <= hoy) {
        c.esperadas += 1;
        match o.situacion {
            Situacion::Completada { a_tiempo } => {
                c.completadas += 1;
                if a_tiempo {
                    c.a_tiempo += 1;
                } else {
                    c.tarde += 1;
                }
            }
            Situacion::Omitida => c.omitidas += 1,
            Situacion::Pendiente | Situacion::Atrasada => {}
        }
    }
    c.porcentaje = porcentaje(c.esperadas, c.completadas, c.omitidas);
    c
}

/// completadas / (esperadas − omitidas); `None` si el divisor es 0.
pub fn porcentaje(esperadas: u32, completadas: u32, omitidas: u32) -> Option<f64> {
    let divisor = esperadas.saturating_sub(omitidas);
    (divisor > 0).then(|| f64::from(completadas) / f64::from(divisor))
}

/// Tamaño de cada consulta hacia atrás de `racha`, en días.
const TRAMO_RACHA_DIAS: u64 = 90;

/// Ocurrencias consecutivas completadas a tiempo hacia atrás desde `hoy` (por fecha efectiva).
/// Las omitidas no la rompen; la de hoy, si sigue pendiente, tampoco. Una atrasada o una
/// completada tarde la corta. Consulta por tramos y se detiene al cortarse o al llegar al inicio.
pub fn racha(serie: &Serie, registros: &[Registro], hoy: NaiveDate) -> u32 {
    racha_hasta(serie, registros, hoy, serie.fecha_inicio).0
}

/// Igual que `racha`, pero no mira antes de `limite`. El `bool` dice si llegó al límite
/// sin cortarse. `racha(s, r, hoy)` pasa a ser `racha_hasta(s, r, hoy, s.fecha_inicio).0`.
///
/// Con el límite antes del inicio de la serie, termina en el inicio y el `bool` es `false`.
pub fn racha_hasta(
    serie: &Serie,
    registros: &[Registro],
    hoy: NaiveDate,
    limite: NaiveDate,
) -> (u32, bool) {
    let primero = limite.max(serie.fecha_inicio);
    let llega_al_limite = limite >= serie.fecha_inicio;
    let mut total = 0;
    let mut hasta = hoy;
    loop {
        let desde = hasta
            .checked_sub_days(Days::new(TRAMO_RACHA_DIAS - 1))
            .unwrap_or(NaiveDate::MIN)
            .max(primero);
        for o in ocurrencias(serie, registros, desde, hasta, hoy)
            .iter()
            .rev()
        {
            match o.situacion {
                Situacion::Completada { a_tiempo: true } => total += 1,
                Situacion::Omitida | Situacion::Pendiente => {}
                Situacion::Atrasada | Situacion::Completada { a_tiempo: false } => {
                    return (total, false);
                }
            }
        }
        match desde.pred_opt() {
            Some(anterior) if desde > primero => hasta = anterior,
            // Sin cortarse: llegó al primer día que se mira (si `hoy` no es anterior a él).
            _ => return (total, llega_al_limite && hoy >= primero),
        }
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::ocurrencia::Estado;
    use crate::recurrencia::regla::Regla;
    use crate::recurrencia::util_pruebas::{f, serie};

    fn hoy() -> NaiveDate {
        f("2026-11-10")
    }

    fn diaria() -> Serie {
        serie(Regla::Diaria { intervalo: 1 }, "2026-11-01")
    }

    fn completada(original: &str, el: &str) -> Registro {
        Registro {
            fecha_original: f(original),
            estado: Estado::Completada,
            fecha_nueva: None,
            completada_el: Some(f(el)),
            tocaba: None,
        }
    }

    fn omitida(original: &str) -> Registro {
        Registro {
            fecha_original: f(original),
            estado: Estado::Omitida,
            fecha_nueva: None,
            completada_el: None,
            tocaba: None,
        }
    }

    /// 11-01..11-06 a tiempo, 11-07 tarde (cerrada el 11-08), 11-08 y 11-09 omitidas, 11-10 sin resolver.
    fn registros_de_la_formula() -> Vec<Registro> {
        let mut r: Vec<Registro> = (1..=6)
            .map(|d| {
                let dia = format!("2026-11-{d:02}");
                completada(&dia, &dia)
            })
            .collect();
        r.push(completada("2026-11-07", "2026-11-08"));
        r.push(omitida("2026-11-08"));
        r.push(omitida("2026-11-09"));
        r
    }

    fn del_periodo(registros: &[Registro], hasta: &str) -> Vec<Ocurrencia> {
        ocurrencias(&diaria(), registros, f("2026-11-01"), f(hasta), hoy())
    }

    #[test]
    fn formula() {
        let c = cumplimiento(
            &del_periodo(&registros_de_la_formula(), "2026-11-10"),
            hoy(),
        );
        assert_eq!(c.esperadas, 10);
        assert_eq!(c.completadas, 7);
        assert_eq!(c.omitidas, 2);
        assert_eq!(c.a_tiempo, 6);
        assert_eq!(c.tarde, 1);
        assert_eq!(c.porcentaje, Some(0.875));
    }

    #[test]
    fn el_futuro_no_es_esperado() {
        let c = cumplimiento(
            &del_periodo(&registros_de_la_formula(), "2026-11-15"),
            hoy(),
        );
        assert_eq!(c.esperadas, 10);
    }

    #[test]
    fn completada_por_adelantado_no_cuenta_todavia() {
        let r = [completada("2026-11-12", "2026-11-10")];
        let c = cumplimiento(&del_periodo(&r, "2026-11-15"), hoy());
        assert_eq!(c.esperadas, 10);
        assert_eq!(c.completadas, 0);
        assert_eq!(c.a_tiempo, 0);
    }

    #[test]
    fn esperada_hasta_que_vence() {
        // Única del 9 con plazo de 3 días: vence el 11.
        let s = serie(Regla::Unica, "2026-11-09").con_plazo(3).unwrap();
        let esperadas = |dia: &str| {
            let o = ocurrencias(&s, &[], f("2026-11-09"), f("2026-11-09"), f(dia));
            cumplimiento(&o, f(dia)).esperadas
        };
        assert_eq!(esperadas("2026-11-10"), 0);
        assert_eq!(esperadas("2026-11-11"), 1);
    }

    #[test]
    fn todo_omitido_no_divide_entre_cero() {
        let r: Vec<Registro> = (1..=10)
            .map(|d| omitida(&format!("2026-11-{d:02}")))
            .collect();
        let c = cumplimiento(&del_periodo(&r, "2026-11-10"), hoy());
        assert_eq!(c.esperadas, 10);
        assert_eq!(c.omitidas, 10);
        assert_eq!(c.porcentaje, None);
    }

    #[test]
    fn pospuesta_cuenta_en_su_fecha_nueva() {
        let r = [Registro {
            fecha_original: f("2026-11-05"),
            estado: Estado::Pospuesta,
            fecha_nueva: Some(f("2026-11-12")),
            completada_el: None,
            tocaba: None,
        }];
        let c = cumplimiento(&del_periodo(&r, "2026-11-10"), hoy());
        assert_eq!(c.esperadas, 9);
    }

    #[test]
    fn racha_salta_omitidas_y_hoy_pendiente() {
        let r = [
            completada("2026-11-07", "2026-11-07"),
            completada("2026-11-09", "2026-11-09"),
            omitida("2026-11-08"),
        ];
        assert_eq!(racha(&diaria(), &r, hoy()), 2);
    }

    #[test]
    fn racha_cuenta_hoy_si_ya_se_completo() {
        let r = [
            completada("2026-11-07", "2026-11-07"),
            completada("2026-11-09", "2026-11-09"),
            omitida("2026-11-08"),
            completada("2026-11-10", "2026-11-10"),
        ];
        assert_eq!(racha(&diaria(), &r, hoy()), 3);
    }

    #[test]
    fn completar_tarde_rompe_la_racha() {
        let r = [completada("2026-11-09", "2026-11-10")];
        assert_eq!(racha(&diaria(), &r, hoy()), 0);
    }

    #[test]
    fn racha_termina_en_el_inicio_de_la_serie() {
        let r: Vec<Registro> = (1..=10)
            .map(|d| {
                let dia = format!("2026-11-{d:02}");
                completada(&dia, &dia)
            })
            .collect();
        assert_eq!(racha(&diaria(), &r, hoy()), 10);
    }

    #[test]
    fn racha_cruza_varios_tramos_de_consulta() {
        // 163 días seguidos (del 2026-06-01 al 2026-11-10): más de un tramo de 90 días.
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-06-01");
        let mut r = Vec::new();
        let mut dia = f("2026-06-01");
        while dia <= hoy() {
            r.push(completada(&dia.to_string(), &dia.to_string()));
            dia = dia.succ_opt().expect("fecha de prueba válida");
        }
        assert_eq!(racha(&s, &r, hoy()), 163);
    }

    #[test]
    fn racha_con_hoy_antes_del_inicio_es_cero() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-12-01");
        assert_eq!(racha(&s, &[], hoy()), 0);
    }

    /// Del 11-01 al 11-09 a tiempo; con `tarde_el_7`, la del 11-07 se cierra el 11-08.
    fn nueve_dias(tarde_el_7: bool) -> Vec<Registro> {
        (1..=9)
            .map(|d| {
                let dia = format!("2026-11-{d:02}");
                if tarde_el_7 && d == 7 {
                    completada(&dia, "2026-11-08")
                } else {
                    completada(&dia, &dia)
                }
            })
            .collect()
    }

    #[test]
    fn racha_hasta_se_detiene_en_el_limite_y_lo_dice() {
        let s = diaria();
        // Llega al límite sin cortarse: 05..09 (la de hoy sigue pendiente).
        assert_eq!(
            racha_hasta(&s, &nueve_dias(false), hoy(), f("2026-11-05")),
            (5, true)
        );
        // El límite antes del inicio: termina en el inicio, no en el límite.
        assert_eq!(
            racha_hasta(&s, &nueve_dias(false), hoy(), f("2026-10-20")),
            (9, false)
        );
        // Se corta antes de llegar al límite.
        assert_eq!(
            racha_hasta(&s, &nueve_dias(true), hoy(), f("2026-11-05")),
            (2, false)
        );
        // Cruzando tramos de consulta: 163 días seguidos, límite a 100 días.
        let larga = serie(Regla::Diaria { intervalo: 1 }, "2026-06-01");
        let mut r = Vec::new();
        let mut dia = f("2026-06-01");
        while dia <= hoy() {
            r.push(completada(&dia.to_string(), &dia.to_string()));
            dia = dia.succ_opt().expect("fecha de prueba válida");
        }
        assert_eq!(racha_hasta(&larga, &r, hoy(), f("2026-08-03")), (100, true));
    }

    #[test]
    fn racha_igual_que_antes() {
        let casos: Vec<(Serie, Vec<Registro>, u32)> = vec![
            (diaria(), nueve_dias(false), 9),
            (diaria(), nueve_dias(true), 2),
            (diaria(), vec![completada("2026-11-09", "2026-11-10")], 0),
            (
                serie(Regla::Diaria { intervalo: 1 }, "2026-12-01"),
                vec![],
                0,
            ),
            (
                serie(Regla::Diaria { intervalo: 1 }, "2016-01-01"),
                vec![],
                0,
            ),
        ];
        for (s, r, esperada) in casos {
            assert_eq!(racha(&s, &r, hoy()), esperada);
            assert_eq!(racha_hasta(&s, &r, hoy(), s.fecha_inicio).0, esperada);
        }
    }

    #[test]
    fn racha_semanal_con_pospuesta_y_pausa() {
        use crate::recurrencia::regla::DiasSemana;
        use crate::recurrencia::serie::Pausa;
        use chrono::Weekday;
        // Los lunes desde el 09-07, en pausa del 10-05 al 10-18 (no genera el 10-05 ni el 10-12).
        let mut s = serie(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            "2026-09-07",
        );
        s.pausas.push(Pausa {
            desde: f("2026-10-05"),
            hasta: Some(f("2026-10-18")),
        });
        let mut r: Vec<Registro> = ["2026-09-14", "2026-09-21", "2026-09-28", "2026-10-26"]
            .iter()
            .chain(["2026-11-02", "2026-11-09"].iter())
            .map(|d| completada(d, d))
            .collect();
        // La del 09-07 se completó tarde: ahí se corta.
        r.push(completada("2026-09-07", "2026-09-09"));
        // La del 10-19 se pospuso al 10-21 y se completó ese día: a tiempo.
        r.push(Registro {
            fecha_nueva: Some(f("2026-10-21")),
            ..completada("2026-10-19", "2026-10-21")
        });
        assert_eq!(racha(&s, &r, hoy()), 7);
        assert_eq!(racha_hasta(&s, &r, hoy(), f("2026-10-19")), (4, true));
    }

    #[test]
    fn racha_en_historia_larga_se_corta_pronto() {
        // Diez años de historia sin registros: la de ayer está atrasada y corta de inmediato.
        let s = serie(Regla::Diaria { intervalo: 1 }, "2016-01-01");
        assert_eq!(racha(&s, &[], hoy()), 0);
    }

    #[test]
    fn festivo_no_rompe_racha_ni_cuenta() {
        use crate::recurrencia::habiles::SiNoHabil;
        use crate::recurrencia::util_pruebas::de_apoyo;
        let s = serie(Regla::Diaria { intervalo: 1 }, "2027-09-15")
            .con_habiles(SiNoHabil::Saltar, de_apoyo());
        let r = [
            completada("2027-09-15", "2027-09-15"),
            completada("2027-09-17", "2027-09-17"),
        ];
        let hoy = f("2027-09-17");
        assert_eq!(racha(&s, &r, hoy), 2);
        let c = cumplimiento(&ocurrencias(&s, &r, s.fecha_inicio, hoy, hoy), hoy);
        assert_eq!(c.esperadas, 2);
        assert_eq!(c.porcentaje, Some(1.0));
    }

    #[test]
    fn racha_con_una_movida_en_la_union_de_tramos() {
        use crate::recurrencia::habiles::SiNoHabil;
        use crate::recurrencia::util_pruebas::de_apoyo;
        let regla = Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        };
        let s = serie(regla, "2027-04-01").con_habiles(SiNoHabil::Siguiente, de_apoyo());
        let sin_mayo = ["2027-04-15", "2027-06-15", "2027-07-15"].map(|d| completada(d, d));
        let mut todas = sin_mayo.to_vec();
        todas.push(Registro {
            tocaba: Some(f("2027-05-17")),
            ..completada("2027-05-15", "2027-05-17")
        });
        // El 17 de mayo, donde toca la del 15, es el primer día del tramo reciente y luego el
        // último del siguiente.
        for hoy in ["2027-08-14", "2027-08-15"] {
            assert_eq!(racha(&s, &todas, f(hoy)), 4, "{hoy}");
            assert_eq!(racha(&s, &sin_mayo, f(hoy)), 2, "{hoy}");
        }
    }
}
