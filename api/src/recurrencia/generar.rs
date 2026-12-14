//! Generación de las fechas que produce una serie dentro de un rango.

use super::regla::{DiasSemana, Posicion, Regla};
use super::serie::Serie;
use chrono::{Datelike, Days, Months, NaiveDate, Weekday};

/// Horizonte máximo de búsqueda de `proximas`: 10 años.
const HORIZONTE_MESES: u32 = 120;

/// Fechas que la regla genera dentro de [desde, hasta], ascendentes, sin las de las pausas.
/// Vacío si desde > hasta. Respeta `fecha_inicio` y `fecha_fin` (salvo `Unica`, que ignora el fin).
pub fn fechas(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    // Nada se genera antes de `fecha_inicio` ni después de `fecha_fin`: los recortes viven solo aquí.
    let desde = desde.max(serie.fecha_inicio);
    let hasta = match (&serie.regla, serie.fecha_fin) {
        (Regla::Unica, _) | (_, None) => hasta,
        (_, Some(fin)) => hasta.min(fin),
    };
    if desde > hasta {
        return Vec::new();
    }
    let generadas = match &serie.regla {
        Regla::Unica => unica(serie.fecha_inicio, desde, hasta),
        Regla::Diaria { intervalo } => diaria(serie.fecha_inicio, *intervalo, desde, hasta),
        Regla::Semanal { intervalo, dias } => {
            semanal(serie.fecha_inicio, *intervalo, *dias, desde, hasta)
        }
        Regla::MensualDia { intervalo, dia } => {
            mensual_dia(serie.fecha_inicio, *intervalo, *dia, desde, hasta)
        }
        Regla::MensualPosicion {
            intervalo,
            posicion,
            dias,
        } => mensual_posicion(
            serie.fecha_inicio,
            *intervalo,
            *posicion,
            *dias,
            desde,
            hasta,
        ),
        Regla::Anual { mes, dia } => anual(*mes, *dia, desde, hasta),
    };
    generadas
        .into_iter()
        .filter(|dia| !en_pausa(serie, *dia))
        .collect()
}

/// Si `dia` cae dentro de alguna pausa de la serie (extremos incluidos; `hasta: None` es sin fin).
fn en_pausa(serie: &Serie, dia: NaiveDate) -> bool {
    serie
        .pausas
        .iter()
        .any(|p| dia >= p.desde && p.hasta.is_none_or(|h| dia <= h))
}

/// Las próximas `n` fechas desde `desde` (inclusive). Deja de buscar en `fecha_fin` o a los 10 años.
/// Consulta `fechas` por ventanas que se duplican, sin materializar el horizonte completo.
pub fn proximas(serie: &Serie, desde: NaiveDate, n: usize) -> Vec<NaiveDate> {
    let mut limite = desde
        .checked_add_months(Months::new(HORIZONTE_MESES))
        .unwrap_or(NaiveDate::MAX);
    if let (false, Some(fin)) = (matches!(serie.regla, Regla::Unica), serie.fecha_fin) {
        limite = limite.min(fin);
    }
    let mut resultado = Vec::new();
    let mut inicio_ventana = desde;
    let mut dias_ventana: u64 = 60;
    while resultado.len() < n && inicio_ventana <= limite {
        let fin_ventana = inicio_ventana
            .checked_add_days(Days::new(dias_ventana))
            .map_or(limite, |d| d.min(limite));
        resultado.extend(fechas(serie, inicio_ventana, fin_ventana));
        let Some(siguiente) = fin_ventana.checked_add_days(Days::new(1)) else {
            break;
        };
        inicio_ventana = siguiente;
        dias_ventana = dias_ventana.saturating_mul(2);
    }
    resultado.truncate(n);
    resultado
}

/// Día ordinal (días desde el 1 d.C.) del lunes de la semana de `dia`; en `i64` para no desbordar.
fn lunes_de(dia: NaiveDate) -> i64 {
    i64::from(dia.num_days_from_ce()) - i64::from(dia.weekday().num_days_from_monday())
}

/// Días elegidos de las semanas 0, N, 2N… (semanas desde el lunes; la 0 contiene a `inicio`).
/// La primera semana candidata sale por aritmética. Precondición: `inicio <= desde <= hasta`.
fn semanal(
    inicio: NaiveDate,
    intervalo: u32,
    dias: DiasSemana,
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Vec<NaiveDate> {
    let paso = i64::from(intervalo.max(1));
    let lunes_inicio = lunes_de(inicio);
    let semanas_hasta_desde = (lunes_de(desde) - lunes_inicio) / 7;
    let mut semana = (semanas_hasta_desde + paso - 1) / paso * paso;
    let limite = lunes_de(hasta);
    let mut resultado = Vec::new();
    // Dentro de una semana los días van de lunes a domingo, así que el resultado sale ascendente.
    while lunes_inicio + semana * 7 <= limite {
        let lunes = lunes_inicio + semana * 7;
        for (indice, dia) in
            (0u8..7).filter_map(|i| Weekday::try_from(i).ok().map(|d| (i64::from(i), d)))
        {
            if !dias.contiene(dia) {
                continue;
            }
            let fecha = i32::try_from(lunes + indice)
                .ok()
                .and_then(NaiveDate::from_num_days_from_ce_opt);
            if let Some(fecha) = fecha.filter(|d| (desde..=hasta).contains(d)) {
                resultado.push(fecha);
            }
        }
        semana += paso;
    }
    resultado
}

/// Fecha `dia` del mes, o el último día del mes si no lo tiene; `None` si el año no es representable.
fn dia_ajustado(anio: i32, mes: u32, dia: u32) -> Option<NaiveDate> {
    (1..=dia)
        .rev()
        .find_map(|d| NaiveDate::from_ymd_opt(anio, mes, d))
}

/// Número de mes absoluto (año * 12 + mes base 0), en `i64` para no desbordar.
fn mes_absoluto(dia: NaiveDate) -> i64 {
    i64::from(dia.year()) * 12 + i64::from(dia.month0())
}

/// Primer mes absoluto en 0, N, 2N… (el 0 es el de `inicio`) que no queda antes del mes de `desde`.
/// Precondición: `inicio <= desde`.
fn primer_mes_candidato(inicio: NaiveDate, intervalo: u32, desde: NaiveDate) -> i64 {
    let paso = i64::from(intervalo.max(1));
    let mes_inicio = mes_absoluto(inicio);
    mes_inicio + (mes_absoluto(desde) - mes_inicio + paso - 1) / paso * paso
}

/// Año y mes (1 a 12) de un mes absoluto; `None` si el año no es representable.
fn anio_y_mes(mes: i64) -> Option<(i32, u32)> {
    let anio = i32::try_from(mes.div_euclid(12)).ok()?;
    Some((anio, mes.rem_euclid(12) as u32 + 1)) // el resto está en 0..12: cabe en u32
}

/// El `dia` de los meses 0, N, 2N… (el 0 es el de `inicio`); el primer mes candidato sale por aritmética.
/// Precondición: `inicio <= desde <= hasta`.
fn mensual_dia(
    inicio: NaiveDate,
    intervalo: u32,
    dia: u32,
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Vec<NaiveDate> {
    let paso = i64::from(intervalo.max(1));
    let mut mes = primer_mes_candidato(inicio, intervalo, desde);
    let mut resultado = Vec::new();
    while let Some(fecha) = anio_y_mes(mes).and_then(|(anio, m)| dia_ajustado(anio, m, dia)) {
        if fecha > hasta {
            break;
        }
        if fecha >= desde {
            resultado.push(fecha);
        }
        mes += paso;
    }
    resultado
}

/// Fecha de la `posicion` del día de la semana `dia` en el mes; `None` si no es representable.
fn dia_por_posicion(anio: i32, mes: u32, posicion: Posicion, dia: Weekday) -> Option<NaiveDate> {
    let semana = |p: Weekday| i64::from(p.num_days_from_monday());
    if posicion == Posicion::Ultimo {
        let ultimo = dia_ajustado(anio, mes, 31)?;
        let atras = (semana(ultimo.weekday()) - semana(dia)).rem_euclid(7);
        return ultimo.checked_sub_days(Days::new(atras as u64)); // atras está en 0..7
    }
    let numero = match posicion {
        Posicion::Primero => 0,
        Posicion::Segundo => 1,
        Posicion::Tercero => 2,
        _ => 3,
    };
    let primero = NaiveDate::from_ymd_opt(anio, mes, 1)?;
    let adelante = (semana(dia) - semana(primero.weekday())).rem_euclid(7) + 7 * numero;
    primero.checked_add_days(Days::new(adelante as u64)) // adelante está en 0..28
}

/// Por cada día elegido, su `posicion` en los meses 0, N, 2N…; cada mes sale ordenado por fecha.
/// Precondición: `inicio <= desde <= hasta`.
fn mensual_posicion(
    inicio: NaiveDate,
    intervalo: u32,
    posicion: Posicion,
    dias: DiasSemana,
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Vec<NaiveDate> {
    let paso = i64::from(intervalo.max(1));
    let mut mes = primer_mes_candidato(inicio, intervalo, desde);
    let mut resultado = Vec::new();
    while let Some((anio, m)) = anio_y_mes(mes) {
        let Some(primero) = NaiveDate::from_ymd_opt(anio, m, 1) else {
            break;
        };
        if primero > hasta {
            break;
        }
        let mut del_mes: Vec<NaiveDate> = (0u8..7)
            .filter_map(|i| Weekday::try_from(i).ok())
            .filter(|d| dias.contiene(*d))
            .filter_map(|d| dia_por_posicion(anio, m, posicion, d))
            .filter(|fecha| (desde..=hasta).contains(fecha))
            .collect();
        del_mes.sort();
        resultado.extend(del_mes);
        mes += paso;
    }
    resultado
}

/// Cada año, el `dia` de `mes` (29 de febrero cae en 28 en años no bisiestos).
fn anual(mes: u32, dia: u32, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    (desde.year()..=hasta.year())
        .filter_map(|anio| dia_ajustado(anio, mes, dia))
        .filter(|fecha| (desde..=hasta).contains(fecha))
        .collect()
}

/// La única fecha de la serie, si cae en el rango.
fn unica(inicio: NaiveDate, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    if (desde..=hasta).contains(&inicio) {
        vec![inicio]
    } else {
        Vec::new()
    }
}

/// Cada `intervalo` días desde `inicio`; la primera fecha sale del residuo, sin recorrer desde el inicio.
/// Precondición: `inicio <= desde <= hasta`.
fn diaria(inicio: NaiveDate, intervalo: u32, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    let paso = u64::from(intervalo.max(1));
    let transcurridos = (desde - inicio).num_days().unsigned_abs();
    let resto = transcurridos % paso;
    let primera = if resto == 0 {
        Some(desde)
    } else {
        desde.checked_add_days(Days::new(paso - resto))
    };
    let mut resultado = Vec::new();
    let mut actual = primera;
    while let Some(dia) = actual {
        if dia > hasta {
            break;
        }
        resultado.push(dia);
        actual = dia.checked_add_days(Days::new(paso));
    }
    resultado
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::regla::{DiasSemana, ErrorRegla, Posicion};
    use crate::recurrencia::serie::{Pausa, Serie};
    use crate::recurrencia::util_pruebas::{f, serie};
    use chrono::Weekday;

    #[test]
    fn unica_dentro_y_fuera() {
        let s = serie(Regla::Unica, "2026-11-10");
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-30")),
            vec![f("2026-11-10")]
        );
        assert!(fechas(&s, f("2026-11-11"), f("2026-11-30")).is_empty());
    }

    #[test]
    fn diaria_cada_3() {
        let s = serie(Regla::Diaria { intervalo: 3 }, "2026-11-10");
        assert_eq!(
            fechas(&s, f("2026-11-14"), f("2026-11-20")),
            vec![f("2026-11-16"), f("2026-11-19")]
        );
    }

    #[test]
    fn nada_antes_del_inicio() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-10");
        assert_eq!(
            fechas(&s, f("2026-11-08"), f("2026-11-11")),
            vec![f("2026-11-10"), f("2026-11-11")]
        );
    }

    #[test]
    fn rango_invertido_es_vacio() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-10");
        assert_eq!(
            fechas(&s, f("2026-11-20"), f("2026-11-15")),
            Vec::<NaiveDate>::new()
        );
    }

    #[test]
    fn serie_antigua_responde_por_aritmetica() {
        let s = serie(Regla::Diaria { intervalo: 7 }, "1990-01-01");
        assert_eq!(
            fechas(&s, f("2026-11-09"), f("2026-11-15")),
            vec![f("2026-11-09")]
        );
    }

    #[test]
    fn fin_antes_del_inicio_es_invalido() {
        assert_eq!(
            Serie::nueva(
                Regla::Unica,
                f("2026-11-10"),
                Some(f("2026-11-09")),
                vec![],
                true
            )
            .err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn rangos_extremos_no_desbordan() {
        let s = serie(Regla::Diaria { intervalo: 1000 }, "2026-11-10");
        let r = fechas(&s, f("2026-11-10"), NaiveDate::MAX);
        assert!(r.len() > 1);
        assert_eq!(
            fechas(&s, NaiveDate::MIN, f("2026-11-10")),
            vec![f("2026-11-10")]
        );
        let u = serie(Regla::Unica, "2026-11-10");
        assert_eq!(
            fechas(&u, NaiveDate::MIN, NaiveDate::MAX),
            vec![f("2026-11-10")]
        );
    }

    #[test]
    fn semanal_cada_2_lunes_y_jueves() {
        // Inicio en martes: el lunes de esa semana queda fuera.
        let s = serie(
            Regla::Semanal {
                intervalo: 2,
                dias: DiasSemana::de(&[Weekday::Mon, Weekday::Thu]),
            },
            "2026-11-10",
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-12-10")),
            vec![
                f("2026-11-12"),
                f("2026-11-23"),
                f("2026-11-26"),
                f("2026-12-07"),
                f("2026-12-10")
            ]
        );
    }

    #[test]
    fn semanal_cada_semana_un_dia() {
        let s = serie(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            "2026-10-05",
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-30")),
            vec![
                f("2026-11-02"),
                f("2026-11-09"),
                f("2026-11-16"),
                f("2026-11-23"),
                f("2026-11-30")
            ]
        );
    }

    #[test]
    fn semanal_antigua() {
        let s = serie(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            "1990-01-01",
        );
        assert_eq!(
            fechas(&s, f("2026-11-09"), f("2026-11-15")),
            vec![f("2026-11-09")]
        );
    }

    #[test]
    fn semanal_varios_dias_sale_ordenado() {
        // Días dados en desorden y con la semana del rango empezando a mitad.
        let s = serie(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Sun, Weekday::Wed, Weekday::Mon]),
            },
            "2026-11-02",
        );
        assert_eq!(
            fechas(&s, f("2026-11-04"), f("2026-11-10")),
            vec![f("2026-11-04"), f("2026-11-08"), f("2026-11-09")]
        );
    }

    #[test]
    fn semanal_rangos_extremos_no_desbordan() {
        let s = serie(
            Regla::Semanal {
                intervalo: 1000,
                dias: DiasSemana::de(&[Weekday::Mon, Weekday::Sun]),
            },
            "2026-11-10",
        );
        let r = fechas(&s, f("2026-11-10"), NaiveDate::MAX);
        assert!(r.len() > 1);
        assert!(r.windows(2).all(|w| w[0] < w[1]));
        // Antes del inicio y hasta el martes 10: ningún lunes/domingo cae en [inicio, hasta].
        assert_eq!(
            fechas(&s, NaiveDate::MIN, f("2026-11-10")),
            Vec::<NaiveDate>::new()
        );
        assert!(!fechas(&s, NaiveDate::MIN, NaiveDate::MAX).is_empty());
    }

    #[test]
    fn dia_31_cae_en_fin_de_mes() {
        let s = serie(
            Regla::MensualDia {
                intervalo: 1,
                dia: 31,
            },
            "2026-01-31",
        );
        assert_eq!(
            fechas(&s, f("2026-01-01"), f("2026-04-30")),
            vec![
                f("2026-01-31"),
                f("2026-02-28"),
                f("2026-03-31"),
                f("2026-04-30")
            ]
        );
    }

    #[test]
    fn dia_31_en_febrero_bisiesto() {
        let s = serie(
            Regla::MensualDia {
                intervalo: 1,
                dia: 31,
            },
            "2026-01-31",
        );
        assert_eq!(
            fechas(&s, f("2028-02-01"), f("2028-02-29")),
            vec![f("2028-02-29")]
        );
    }

    #[test]
    fn mensual_cada_2_meses() {
        // El mes 0 es enero (mes de `fecha_inicio`), aunque el día 15 sea anterior al inicio.
        let s = serie(
            Regla::MensualDia {
                intervalo: 2,
                dia: 15,
            },
            "2026-01-31",
        );
        assert_eq!(
            fechas(&s, f("2026-01-01"), f("2026-05-31")),
            vec![f("2026-03-15"), f("2026-05-15")]
        );
    }

    #[test]
    fn mensual_antigua_y_cruce_de_anio() {
        let s = serie(
            Regla::MensualDia {
                intervalo: 5,
                dia: 10,
            },
            "1990-01-20",
        );
        // Meses 0, 5, 10… desde enero de 1990: en 2026 tocan abril (mes 435) y septiembre (mes 440).
        let r = fechas(&s, f("2026-01-01"), f("2026-12-31"));
        assert_eq!(r, vec![f("2026-04-10"), f("2026-09-10")]);
    }

    #[test]
    fn anual_29_de_febrero() {
        let s = serie(Regla::Anual { mes: 2, dia: 29 }, "2024-02-29");
        assert_eq!(
            fechas(&s, f("2024-01-01"), f("2028-12-31")),
            vec![
                f("2024-02-29"),
                f("2025-02-28"),
                f("2026-02-28"),
                f("2027-02-28"),
                f("2028-02-29")
            ]
        );
    }

    #[test]
    fn anual_fecha_fija() {
        // Inicio el 11 de noviembre: el 10 de noviembre de 2026 es anterior, la primera es la de 2027.
        let s = serie(Regla::Anual { mes: 11, dia: 10 }, "2026-11-11");
        assert_eq!(
            fechas(&s, f("2026-01-01"), f("2028-12-31")),
            vec![f("2027-11-10"), f("2028-11-10")]
        );
    }

    #[test]
    fn mensual_y_anual_rangos_extremos_no_desbordan() {
        let m = serie(
            Regla::MensualDia {
                intervalo: 1000,
                dia: 31,
            },
            "2026-11-10",
        );
        let r = fechas(&m, f("2026-11-10"), NaiveDate::MAX);
        assert!(r.len() > 1);
        assert!(r.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(
            fechas(&m, NaiveDate::MIN, f("2026-11-10")),
            Vec::<NaiveDate>::new()
        );
        let a = serie(Regla::Anual { mes: 12, dia: 31 }, "2026-11-10");
        let r = fechas(&a, NaiveDate::MIN, NaiveDate::MAX);
        assert_eq!(r.first(), Some(&f("2026-12-31")));
        assert!(r.len() > 1);
        assert_eq!(
            fechas(&a, NaiveDate::MIN, f("2026-11-10")),
            Vec::<NaiveDate>::new()
        );
    }

    fn viernes() -> DiasSemana {
        DiasSemana::de(&[Weekday::Fri])
    }

    fn posicion(intervalo: u32, posicion: Posicion, dias: DiasSemana) -> Regla {
        Regla::MensualPosicion {
            intervalo,
            posicion,
            dias,
        }
    }

    #[test]
    fn ultimo_viernes() {
        let s = serie(posicion(1, Posicion::Ultimo, viernes()), "2026-10-01");
        assert_eq!(
            fechas(&s, f("2026-10-01"), f("2026-12-31")),
            vec![f("2026-10-30"), f("2026-11-27"), f("2026-12-25")]
        );
    }

    #[test]
    fn cuarto_no_es_ultimo() {
        // Octubre de 2026 tiene cinco viernes: el cuarto es el 23, no el 30.
        let s = serie(posicion(1, Posicion::Cuarto, viernes()), "2026-10-01");
        assert_eq!(
            fechas(&s, f("2026-10-01"), f("2026-10-31")),
            vec![f("2026-10-23")]
        );
    }

    #[test]
    fn primer_lunes() {
        // El primer lunes de noviembre (día 2) es anterior al inicio.
        let s = serie(
            posicion(1, Posicion::Primero, DiasSemana::de(&[Weekday::Mon])),
            "2026-11-10",
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-12-31")),
            vec![f("2026-12-07")]
        );
    }

    #[test]
    fn dos_dias_de_la_semana() {
        let s = serie(
            posicion(
                1,
                Posicion::Primero,
                DiasSemana::de(&[Weekday::Mon, Weekday::Fri]),
            ),
            "2026-11-01",
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-30")),
            vec![f("2026-11-02"), f("2026-11-06")]
        );
    }

    #[test]
    fn dos_dias_salen_ordenados_por_fecha() {
        // Septiembre de 2023: el primer viernes (1) es anterior al primer lunes (4).
        let s = serie(
            posicion(
                1,
                Posicion::Primero,
                DiasSemana::de(&[Weekday::Mon, Weekday::Fri]),
            ),
            "2023-09-01",
        );
        assert_eq!(
            fechas(&s, f("2023-09-01"), f("2023-09-30")),
            vec![f("2023-09-01"), f("2023-09-04")]
        );
    }

    #[test]
    fn posicion_cada_3_meses() {
        let s = serie(posicion(3, Posicion::Ultimo, viernes()), "2026-10-01");
        assert_eq!(
            fechas(&s, f("2026-10-01"), f("2027-01-31")),
            vec![f("2026-10-30"), f("2027-01-29")]
        );
    }

    #[test]
    fn posicion_antigua() {
        let s = serie(
            posicion(1, Posicion::Segundo, DiasSemana::de(&[Weekday::Tue])),
            "1990-01-01",
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-30")),
            vec![f("2026-11-10")]
        );
    }

    #[test]
    fn posicion_rangos_extremos_no_desbordan() {
        let s = serie(
            posicion(
                1000,
                Posicion::Ultimo,
                DiasSemana::de(&[Weekday::Sun, Weekday::Mon]),
            ),
            "2026-11-10",
        );
        let r = fechas(&s, f("2026-11-10"), NaiveDate::MAX);
        assert!(r.len() > 1);
        assert!(r.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(
            fechas(&s, NaiveDate::MIN, f("2026-11-10")),
            Vec::<NaiveDate>::new()
        );
        let c = serie(posicion(1, Posicion::Cuarto, viernes()), "2026-11-10");
        assert!(!fechas(&c, NaiveDate::MIN, NaiveDate::MAX).is_empty());
    }

    fn con_pausa(mut s: Serie, desde: &str, hasta: Option<&str>) -> Serie {
        s.pausas.push(Pausa {
            desde: f(desde),
            hasta: hasta.map(f),
        });
        s
    }

    #[test]
    fn nada_despues_del_fin() {
        let mut s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        s.fecha_fin = Some(f("2026-11-05"));
        let r = fechas(&s, f("2026-11-01"), f("2026-11-30"));
        assert_eq!(r.len(), 5);
        assert_eq!(r.last(), Some(&f("2026-11-05")));
    }

    #[test]
    fn unica_ignora_el_fin_pero_respeta_pausas() {
        let mut s = serie(Regla::Unica, "2026-11-10");
        s.fecha_fin = Some(f("2026-11-10"));
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-30")),
            vec![f("2026-11-10")]
        );
        let p = con_pausa(s, "2026-11-10", Some("2026-11-12"));
        assert!(fechas(&p, f("2026-11-01"), f("2026-11-30")).is_empty());
    }

    #[test]
    fn pausa_con_extremos_incluidos() {
        let s = con_pausa(
            serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"),
            "2026-11-03",
            Some("2026-11-05"),
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-07")),
            vec![
                f("2026-11-01"),
                f("2026-11-02"),
                f("2026-11-06"),
                f("2026-11-07")
            ]
        );
    }

    #[test]
    fn pausa_indefinida() {
        let s = con_pausa(
            serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"),
            "2026-11-03",
            None,
        );
        assert_eq!(
            fechas(&s, f("2026-11-01"), f("2026-11-07")),
            vec![f("2026-11-01"), f("2026-11-02")]
        );
    }

    #[test]
    fn proximas_cinco() {
        let s = serie(posicion(1, Posicion::Ultimo, viernes()), "2026-10-01");
        assert_eq!(
            proximas(&s, f("2026-11-10"), 5),
            vec![
                f("2026-11-27"),
                f("2026-12-25"),
                f("2027-01-29"),
                f("2027-02-26"),
                f("2027-03-26")
            ]
        );
    }

    #[test]
    fn proximas_se_detiene_en_el_fin() {
        let mut s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        s.fecha_fin = Some(f("2026-11-12"));
        assert_eq!(
            proximas(&s, f("2026-11-10"), 5),
            vec![f("2026-11-10"), f("2026-11-11"), f("2026-11-12")]
        );
    }

    #[test]
    fn proximas_de_unica_pasada_es_vacia() {
        let s = serie(Regla::Unica, "2026-11-01");
        assert!(proximas(&s, f("2026-11-10"), 5).is_empty());
    }

    #[test]
    fn proximas_cero_y_fechas_extremas() {
        let s = serie(Regla::Diaria { intervalo: 1 }, "2026-11-01");
        assert!(proximas(&s, f("2026-11-10"), 0).is_empty());
        assert_eq!(proximas(&s, NaiveDate::MAX, 5), vec![NaiveDate::MAX]);
        // Desde MIN el horizonte de 10 años no alcanza el inicio de la serie: vacío, sin pánico.
        assert!(proximas(&s, NaiveDate::MIN, 2).is_empty());
    }

    #[test]
    fn proximas_salta_una_pausa_larga() {
        let s = con_pausa(
            serie(Regla::Diaria { intervalo: 1 }, "2026-11-01"),
            "2026-11-05",
            Some("2027-06-30"),
        );
        assert_eq!(
            proximas(&s, f("2026-11-10"), 2),
            vec![f("2027-07-01"), f("2027-07-02")]
        );
    }
}
