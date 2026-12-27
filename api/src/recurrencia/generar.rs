//! Generación de las fechas que produce una serie dentro de un rango.

use super::habiles::{Destino, Festivos, SiNoHabil, TOPE_DIAS, destino};
use super::regla::{DiasSemana, Posicion, Regla};
use super::serie::Serie;
use chrono::{Datelike, Days, Months, NaiveDate, Weekday};
use std::collections::HashMap;

/// Horizonte máximo de búsqueda de `proximas`: 10 años.
const HORIZONTE_MESES: u32 = 120;

/// Una fecha de la serie: la de la regla y el día en que toca hacerla.
#[derive(Debug, Clone, PartialEq)]
pub struct FechaGenerada {
    pub original: NaiveDate,
    pub toca: NaiveDate,
}

/// Las que tocan en [desde, hasta], por la fecha que toca: sin las saltadas, las que chocan con
/// otra ni las que tocan en una pausa. Vacío si desde > hasta. `fecha_inicio` y `fecha_fin` se
/// comparan con la original (`Unica` ignora el fin), así que la última puede tocar después del fin.
/// Una ya resuelta (`Serie::resueltas`) sale en el día en que tocaba entonces.
pub fn generadas(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<FechaGenerada> {
    if desde > hasta {
        return Vec::new();
    }
    let fin = ultima_original(serie);
    let margen = margen(serie);
    // Las originales que pueden tocar en el rango y las que compiten con ellas por el mismo día.
    let antes = restar(desde, margen);
    let despues = sumar(hasta.min(sumar(fin, margen)), margen);
    let mut resultado: Vec<FechaGenerada> = if nada_que_mover(serie, antes, despues) {
        originales(serie, desde, hasta.min(fin))
            .into_iter()
            .map(|dia| FechaGenerada {
                original: dia,
                toca: dia,
            })
            .collect()
    } else {
        con_destino(serie, &originales(serie, antes, despues))
            .into_iter()
            .filter(|r| r.original <= fin)
            .filter_map(|r| {
                Some(FechaGenerada {
                    original: r.original,
                    toca: r.toca?,
                })
            })
            .filter(|g| (desde..=hasta).contains(&g.toca))
            .collect()
    };
    resultado.retain(|g| !en_pausa(serie, g.toca));
    resultado.sort_by_key(|g| (g.toca, g.original));
    resultado
}

/// El día en que toca la fecha `original` de la regla; `None` si no se genera (no es de la
/// regla, se salta, choca con otra o toca en una pausa).
pub fn fecha_que_toca(serie: &Serie, original: NaiveDate) -> Option<NaiveDate> {
    toca_sin_pausas(serie, original).filter(|toca| !en_pausa(serie, *toca))
}

/// Como [`fecha_que_toca`], pero sin mirar las pausas.
pub fn toca_sin_pausas(serie: &Serie, original: NaiveDate) -> Option<NaiveDate> {
    if original > ultima_original(serie) || originales(serie, original, original).is_empty() {
        return None;
    }
    if nada_que_mover(serie, original, original) {
        return Some(original);
    }
    // Hasta 31 días a su destino y otros 31 a las que compiten por él.
    let cercanas = originales(
        serie,
        restar(original, 2 * TOPE_DIAS),
        sumar(original, 2 * TOPE_DIAS),
    );
    con_destino(serie, &cercanas)
        .into_iter()
        .find(|r| r.original == original)
        .and_then(|r| r.toca)
}

/// Las originales de [desde, hasta] que no salen porque se saltan o porque chocan con otra. Las
/// que no salen por una pausa no van aquí.
pub fn saltadas(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    let hasta = hasta.min(ultima_original(serie));
    if desde > hasta || nada_que_mover(serie, desde, hasta) {
        return Vec::new();
    }
    // Hasta 31 días a su destino y otros 31 a las que compiten por él.
    let margen = 2 * margen(serie);
    let cercanas = originales(serie, restar(desde, margen), sumar(hasta, margen));
    con_destino(serie, &cercanas)
        .into_iter()
        .filter(|r| r.toca.is_none() && (desde..=hasta).contains(&r.original))
        .map(|r| r.original)
        .collect()
}

/// Una original de la serie y a dónde va.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Recorrida {
    pub original: NaiveDate,
    /// El día al que va sin mirar los choques; `None` si se salta. En una ya resuelta, el día en que
    /// tocaba.
    pub destino: Option<NaiveDate>,
    /// El día en que toca; `None` si se salta o choca con otra.
    pub toca: Option<NaiveDate>,
}

/// Las originales de [desde, hasta], ascendentes, con el día al que van. No mira `fecha_fin` ni
/// las pausas.
pub(super) fn recorridas(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<Recorrida> {
    // Hasta 31 días a su destino y otros 31 a las que compiten por él.
    let margen = 2 * margen(serie);
    let cercanas = originales(serie, restar(desde, margen), sumar(hasta, margen));
    let mut lista = con_destino(serie, &cercanas);
    lista.retain(|r| (desde..=hasta).contains(&r.original));
    lista
}

/// Si la serie puede saltarse o mover alguna fecha, o ya resolvió alguna en otro día que el de la
/// regla (que sigue ahí aunque ya no haya festivos).
pub(super) fn puede_mover(serie: &Serie) -> bool {
    serie.resueltas.hay_movidas()
        || (serie.si_no_habil != SiNoHabil::Igual
            && serie.regla != Regla::Unica
            && (serie.regla.le_afecta_fin_de_semana() || *serie.festivos != Festivos::default()))
}

/// Si ninguna original de [desde, hasta] puede saltarse ni tocar en otro día.
fn nada_que_mover(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> bool {
    !puede_mover(serie)
        || (!serie.regla.le_afecta_fin_de_semana()
            && serie.festivos.entre(desde, hasta).next().is_none()
            && !serie.resueltas.movida_entre(desde, hasta))
}

/// Días que se puede alejar una fecha de su original: 0 si la serie no las mueve.
fn margen(serie: &Serie) -> u64 {
    let solo_salta = serie.si_no_habil == SiNoHabil::Saltar && !serie.resueltas.hay_movidas();
    if puede_mover(serie) && !solo_salta {
        TOPE_DIAS
    } else {
        0
    }
}

/// La última original que admite la serie: su `fecha_fin`, que `Unica` ignora.
fn ultima_original(serie: &Serie) -> NaiveDate {
    match serie.regla {
        Regla::Unica => NaiveDate::MAX,
        _ => serie.fecha_fin.unwrap_or(NaiveDate::MAX),
    }
}

/// `dia` menos `dias`, sin salirse del calendario.
pub(super) fn restar(dia: NaiveDate, dias: u64) -> NaiveDate {
    dia.checked_sub_days(Days::new(dias))
        .unwrap_or(NaiveDate::MIN)
}

/// `dia` más `dias`, sin salirse del calendario.
pub(super) fn sumar(dia: NaiveDate, dias: u64) -> NaiveDate {
    dia.checked_add_days(Days::new(dias))
        .unwrap_or(NaiveDate::MAX)
}

/// Cada una de `originales` (ascendentes) con el día al que va y el día en que toca: una fecha en su
/// propio día le gana a la que llega de otro y, entre dos que llegan al mismo, gana la original más
/// reciente. Solo se ven los choques con las que vienen en `originales`.
///
/// Una ya resuelta toca en el día en que tocaba entonces: no se recalcula, no compite por el día al
/// que iría hoy y ocupa el suyo como si fuera propio.
fn con_destino(serie: &Serie, originales: &[NaiveDate]) -> Vec<Recorrida> {
    // Cada original con el día al que va y si llega ahí desde otro (si no, el día es suyo).
    let destinos: Vec<(NaiveDate, Option<NaiveDate>, bool)> = originales
        .iter()
        .map(|&original| {
            if let Some(dia) = serie.resueltas.dia(original) {
                return (original, Some(dia), false);
            }
            match destino(
                &serie.regla,
                serie.si_no_habil,
                &serie.festivos,
                serie.fecha_inicio,
                original,
            ) {
                Destino::Queda => (original, Some(original), false),
                Destino::Salta => (original, None, false),
                Destino::Pasa(dia) => (original, Some(dia), true),
            }
        })
        .collect();
    // Quién se queda con cada día: de las que llegan de otro, la última (van ascendentes) y, si ya
    // es de alguna, esa.
    let mut gana: HashMap<NaiveDate, NaiveDate> = HashMap::new();
    for de_otro in [true, false] {
        for (original, destino, llega) in &destinos {
            if let Some(dia) = destino.filter(|_| *llega == de_otro) {
                gana.insert(dia, *original);
            }
        }
    }
    destinos
        .into_iter()
        .map(|(original, destino, llega)| Recorrida {
            original,
            destino,
            toca: destino.filter(|dia| !llega || gana.get(dia) == Some(&original)),
        })
        .collect()
}

/// Fechas de la regla dentro de [desde, hasta], ascendentes, desde `fecha_inicio`. No mira
/// `fecha_fin`, las pausas ni los días no hábiles. Vacío si desde > hasta.
fn originales(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    // Nada se genera antes de `fecha_inicio`: el recorte vive solo aquí.
    let desde = desde.max(serie.fecha_inicio);
    if desde > hasta {
        return Vec::new();
    }
    match &serie.regla {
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
    }
}

/// Si `dia` cae dentro de alguna pausa de la serie (extremos incluidos; `hasta: None` es sin fin).
fn en_pausa(serie: &Serie, dia: NaiveDate) -> bool {
    serie
        .pausas
        .iter()
        .any(|p| dia >= p.desde && p.hasta.is_none_or(|h| dia <= h))
}

/// Las próximas `n` que tocan desde `desde` (inclusive). Deja de buscar a los 10 años o en
/// `fecha_fin`, más lo que se pueda mover la última. Consulta `generadas` por ventanas que se
/// duplican, sin materializar el horizonte completo.
pub fn proximas(serie: &Serie, desde: NaiveDate, n: usize) -> Vec<FechaGenerada> {
    let limite = desde
        .checked_add_months(Months::new(HORIZONTE_MESES))
        .unwrap_or(NaiveDate::MAX)
        .min(sumar(ultima_original(serie), margen(serie)));
    let mut resultado = Vec::new();
    let mut inicio_ventana = desde;
    let mut dias_ventana: u64 = 60;
    while resultado.len() < n && inicio_ventana <= limite {
        let fin_ventana = inicio_ventana
            .checked_add_days(Days::new(dias_ventana))
            .map_or(limite, |d| d.min(limite));
        resultado.extend(generadas(serie, inicio_ventana, fin_ventana));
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
    use crate::recurrencia::util_pruebas::{f, fechas, serie};
    use chrono::Weekday;

    /// Las próximas `n` que tocan, sin sus originales.
    fn proximas(serie: &Serie, desde: NaiveDate, n: usize) -> Vec<NaiveDate> {
        super::proximas(serie, desde, n)
            .into_iter()
            .map(|g| g.toca)
            .collect()
    }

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

    // --- Días no hábiles ---

    use crate::recurrencia::habiles::SiNoHabil::{Anterior, Igual, Saltar, Siguiente};
    use crate::recurrencia::util_pruebas::{de_apoyo, festivos};

    fn semanal(dias: &[Weekday]) -> Regla {
        Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(dias),
        }
    }

    fn con(regla: Regla, inicio: &str, si: SiNoHabil) -> Serie {
        serie(regla, inicio).con_habiles(si, de_apoyo())
    }

    /// El día 15 de cada mes desde el 1 de enero de 2027.
    fn dia_15(si: SiNoHabil) -> Serie {
        let regla = Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        };
        con(regla, "2027-01-01", si)
    }

    fn diaria_1(inicio: &str, si: SiNoHabil) -> Serie {
        con(Regla::Diaria { intervalo: 1 }, inicio, si)
    }

    fn g(original: &str, toca: &str) -> FechaGenerada {
        FechaGenerada {
            original: f(original),
            toca: f(toca),
        }
    }

    fn entre(s: &Serie, desde: &str, hasta: &str) -> Vec<FechaGenerada> {
        generadas(s, f(desde), f(hasta))
    }

    #[test]
    fn rango_por_la_fecha_que_toca() {
        let s = dia_15(Siguiente);
        assert_eq!(
            entre(&s, "2027-05-17", "2027-05-17"),
            vec![g("2027-05-15", "2027-05-17")]
        );
        assert!(entre(&s, "2027-05-15", "2027-05-15").is_empty());
        assert!(entre(&s, "2027-05-15", "2027-05-16").is_empty());
        assert!(entre(&s, "2027-05-18", "2027-05-31").is_empty());
        assert_eq!(fecha_que_toca(&s, f("2027-05-15")), Some(f("2027-05-17")));
        // El 17 no es una fecha de la regla: por original no existe.
        assert_eq!(fecha_que_toca(&s, f("2027-05-17")), None);

        let s = dia_15(Anterior);
        assert_eq!(
            entre(&s, "2027-05-14", "2027-05-14"),
            vec![g("2027-05-15", "2027-05-14")]
        );
        assert!(entre(&s, "2027-05-15", "2027-05-31").is_empty());
    }

    #[test]
    fn cruza_el_anio() {
        let anual = |si| {
            serie(Regla::Anual { mes: 1, dia: 1 }, "2026-01-01")
                .con_habiles(si, festivos(&["2027-01-01"]))
        };
        let despues = vec![g("2027-01-01", "2027-01-04")];
        let s = anual(Siguiente);
        assert_eq!(entre(&s, "2027-01-01", "2027-01-31"), despues);
        assert_eq!(entre(&s, "2027-01-04", "2027-01-04"), despues);
        let s = anual(Anterior);
        let antes = vec![g("2027-01-01", "2026-12-31")];
        assert_eq!(entre(&s, "2026-12-01", "2026-12-31"), antes);
        assert!(entre(&s, "2027-01-01", "2027-12-30").is_empty());
        // El 1 de enero de 2028 es sábado: también pasa al año anterior.
        assert_eq!(
            entre(&s, "2027-12-31", "2028-12-31"),
            vec![g("2028-01-01", "2027-12-31")]
        );
    }

    #[test]
    fn saltar_no_genera() {
        let s = diaria_1("2027-01-01", Saltar);
        assert_eq!(
            fechas(&s, f("2027-09-15"), f("2027-09-17")),
            vec![f("2027-09-15"), f("2027-09-17")]
        );
        assert_eq!(fecha_que_toca(&s, f("2027-09-16")), None);
        assert_eq!(
            saltadas(&s, f("2027-09-16"), f("2027-09-16")),
            vec![f("2027-09-16")]
        );
        assert!(saltadas(&s, f("2027-09-17"), f("2027-09-30")).is_empty());
    }

    #[test]
    fn choque_con_fecha_propia() {
        let s = diaria_1("2027-01-01", Siguiente);
        assert_eq!(
            entre(&s, "2027-09-15", "2027-09-17"),
            vec![g("2027-09-15", "2027-09-15"), g("2027-09-17", "2027-09-17")]
        );
        assert_eq!(
            saltadas(&s, f("2027-09-15"), f("2027-09-17")),
            vec![f("2027-09-16")]
        );
    }

    #[test]
    fn dos_al_mismo_destino() {
        let s = serie(semanal(&[Weekday::Sat, Weekday::Sun]), "2027-01-01")
            .con_habiles(Siguiente, festivos(&["2027-05-01", "2027-05-02"]));
        assert_eq!(
            entre(&s, "2027-05-03", "2027-05-03"),
            vec![g("2027-05-02", "2027-05-03")]
        );
        assert_eq!(fecha_que_toca(&s, f("2027-05-01")), None);
        assert_eq!(
            saltadas(&s, f("2027-05-01"), f("2027-05-01")),
            vec![f("2027-05-01")]
        );
    }

    #[test]
    fn la_ultima_puede_pasar_del_fin() {
        let mut s = dia_15(Siguiente);
        s.fecha_fin = Some(f("2027-05-15"));
        let ultima = vec![g("2027-05-15", "2027-05-17")];
        assert_eq!(entre(&s, "2027-05-16", "2027-12-31"), ultima);
        assert_eq!(super::proximas(&s, f("2027-05-16"), 5), ultima);
        assert_eq!(fecha_que_toca(&s, f("2027-06-15")), None);
    }

    #[test]
    fn el_choque_no_mira_el_fin() {
        let mut s = serie(Regla::Diaria { intervalo: 1 }, "2027-05-01")
            .con_habiles(Siguiente, festivos(&["2027-05-14"]));
        s.fecha_fin = Some(f("2027-05-16"));
        assert_eq!(
            fechas(&s, f("2027-05-13"), f("2027-05-31")),
            ["2027-05-13", "2027-05-15", "2027-05-16"].map(f)
        );
        assert_eq!(fecha_que_toca(&s, f("2027-05-14")), None);
        assert_eq!(
            saltadas(&s, f("2027-05-01"), f("2027-05-31")),
            vec![f("2027-05-14")]
        );
    }

    #[test]
    fn pausa_por_la_fecha_que_toca() {
        let en_pausa = |dia| con_pausa(dia_15(Siguiente), dia, Some(dia));
        let s = en_pausa("2027-05-17");
        assert!(entre(&s, "2027-05-01", "2027-05-31").is_empty());
        assert_eq!(fecha_que_toca(&s, f("2027-05-15")), None);
        // En pausa no es lo mismo que saltada.
        assert!(saltadas(&s, f("2027-05-01"), f("2027-05-31")).is_empty());
        let s = en_pausa("2027-05-15");
        assert_eq!(
            entre(&s, "2027-05-01", "2027-05-31"),
            vec![g("2027-05-15", "2027-05-17")]
        );
        assert_eq!(fecha_que_toca(&s, f("2027-05-15")), Some(f("2027-05-17")));
    }

    #[test]
    fn el_choque_va_antes_que_la_pausa() {
        // La propia del viernes 17 está en pausa: la del 16 no ocupa su lugar.
        let s = con_pausa(
            diaria_1("2027-01-01", Siguiente),
            "2027-09-17",
            Some("2027-09-17"),
        );
        assert_eq!(
            fechas(&s, f("2027-09-15"), f("2027-09-18")),
            vec![f("2027-09-15"), f("2027-09-18")]
        );
    }

    #[test]
    fn proximas_cuenta_las_que_tocan() {
        assert_eq!(
            super::proximas(&dia_15(Siguiente), f("2027-05-16"), 1),
            vec![g("2027-05-15", "2027-05-17")]
        );
        assert_eq!(
            proximas(&diaria_1("2027-01-01", Saltar), f("2027-09-15"), 2),
            vec![f("2027-09-15"), f("2027-09-17")]
        );
    }

    #[test]
    fn orden_por_la_que_toca() {
        // El viernes festivo pasa al lunes; el sábado marcado sigue en su día.
        let s = serie(semanal(&[Weekday::Fri, Weekday::Sat]), "2027-01-01")
            .con_habiles(Siguiente, festivos(&["2027-05-14"]));
        assert_eq!(
            entre(&s, "2027-05-10", "2027-05-20"),
            vec![g("2027-05-15", "2027-05-15"), g("2027-05-14", "2027-05-17")]
        );
    }

    #[test]
    fn extremos_del_calendario() {
        for si in [Saltar, Siguiente, Anterior] {
            let s = diaria_1("2027-01-01", si);
            assert_eq!(proximas(&s, NaiveDate::MAX, 5), vec![NaiveDate::MAX]);
            assert!(generadas(&s, NaiveDate::MIN, f("2026-12-31")).is_empty());
            assert!(entre(&s, "2027-05-20", "2027-05-10").is_empty());
        }
    }

    /// Cualquier rango da lo mismo que recortar uno enorme, y cada fecha de la regla sale o
    /// está saltada.
    #[test]
    fn el_rango_pedido_no_cambia_el_resultado() {
        // Un puente de 25 días de festivos, para que se muevan lejos y choquen entre sí.
        let mut dias: Vec<String> = (0..25)
            .map(|n| (f("2027-12-20") + Days::new(n)).to_string())
            .collect();
        dias.extend(["2027-05-14", "2027-09-16", "2027-11-15"].map(String::from));
        let lista = festivos(&dias.iter().map(String::as_str).collect::<Vec<_>>());
        let reglas = [
            Regla::Diaria { intervalo: 1 },
            Regla::Diaria { intervalo: 5 },
            semanal(&[Weekday::Mon]),
            semanal(&[Weekday::Fri, Weekday::Sat, Weekday::Sun]),
            Regla::MensualDia {
                intervalo: 1,
                dia: 31,
            },
            Regla::MensualPosicion {
                intervalo: 1,
                posicion: Posicion::Ultimo,
                dias: DiasSemana::de(&[Weekday::Thu, Weekday::Fri]),
            },
            Regla::Anual { mes: 1, dia: 1 },
        ];
        let (inicio, fin) = (f("2027-04-01"), f("2028-04-30"));
        for regla in reglas {
            for si in [Igual, Saltar, Siguiente, Anterior] {
                let mut s = serie(regla.clone(), "2027-04-01").con_habiles(si, lista.clone());
                for corte in [None, Some("2027-12-31")] {
                    s.fecha_fin = corte.map(f);
                    let caso = format!("{regla:?} {si:?} {corte:?}");
                    let todas = generadas(&s, f("2026-01-01"), f("2029-12-31"));
                    for ancho in [0, 1, 40] {
                        for desde in inicio.iter_days().take_while(|d| *d <= fin) {
                            let hasta = desde + Days::new(ancho);
                            let esperadas: Vec<_> = todas
                                .iter()
                                .filter(|g| (desde..=hasta).contains(&g.toca))
                                .cloned()
                                .collect();
                            assert_eq!(generadas(&s, desde, hasta), esperadas, "{caso} {desde}");
                        }
                    }
                    let mut igual = s.clone();
                    igual.si_no_habil = Igual;
                    for dia in inicio.iter_days().take_while(|d| *d <= fin) {
                        let toca = todas.iter().find(|g| g.original == dia).map(|g| g.toca);
                        assert_eq!(fecha_que_toca(&s, dia), toca, "{caso} {dia}");
                        let de_la_regla = fecha_que_toca(&igual, dia).is_some();
                        assert_eq!(
                            !saltadas(&s, dia, dia).is_empty(),
                            de_la_regla && toca.is_none(),
                            "{caso} {dia}"
                        );
                    }
                    let mut tocan: Vec<_> = todas.iter().map(|g| g.toca).collect();
                    tocan.dedup();
                    assert_eq!(tocan.len(), todas.len(), "{caso}: dos el mismo día");
                }
            }
        }
    }

    #[test]
    fn proximas_en_la_union_de_ventanas() {
        // La primera ventana termina el 16 de mayo: la del 15 toca en la segunda.
        assert_eq!(
            super::proximas(&dia_15(Siguiente), f("2027-03-17"), 3),
            vec![
                g("2027-04-15", "2027-04-15"),
                g("2027-05-15", "2027-05-17"),
                g("2027-06-15", "2027-06-15")
            ]
        );
        // Termina el 14 de mayo: la del 15, original de la segunda, toca en la primera.
        assert_eq!(
            super::proximas(&dia_15(Anterior), f("2027-03-15"), 3),
            vec![
                g("2027-04-15", "2027-04-15"),
                g("2027-05-15", "2027-05-14"),
                g("2027-06-15", "2027-06-15")
            ]
        );
    }

    // --- Fechas ya resueltas ---

    use crate::recurrencia::util_pruebas::resueltas;

    /// Jueves y viernes, al hábil siguiente, con el jueves 16 y el viernes 17 de septiembre de 2027
    /// festivos, y estas ya resueltas.
    fn jueves_y_viernes(ya: &[(&str, &str)]) -> Serie {
        let regla = Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(&[Weekday::Thu, Weekday::Fri]),
        };
        serie(regla, "2027-01-01")
            .con_habiles(Siguiente, festivos(&["2027-09-16", "2027-09-17"]))
            .con_resueltas(resueltas(ya))
    }

    /// (original, toca) del 13 al 22 de septiembre de 2027, y comprueba que `fecha_que_toca` y
    /// `saltadas` dicen lo mismo de cada original.
    fn de_esa_semana(s: &Serie) -> Vec<(String, String)> {
        let (desde, hasta) = (f("2027-09-13"), f("2027-09-22"));
        let lista = generadas(s, desde, hasta);
        for original in originales(s, desde, hasta) {
            let toca = lista
                .iter()
                .find(|g| g.original == original)
                .map(|g| g.toca);
            assert_eq!(fecha_que_toca(s, original), toca, "{original}");
            assert_eq!(saltadas(s, original, original).is_empty(), toca.is_some());
        }
        lista
            .iter()
            .map(|g| (g.original.to_string(), g.toca.to_string()))
            .collect()
    }

    fn pares(esperadas: &[(&str, &str)]) -> Vec<(String, String)> {
        esperadas
            .iter()
            .map(|(o, t)| (o.to_string(), t.to_string()))
            .collect()
    }

    #[test]
    fn una_resuelta_en_su_dia_no_compite_por_el_que_le_tocaria_hoy() {
        // Sin resolver, gana la del viernes y la del jueves no sale.
        assert_eq!(
            de_esa_semana(&jueves_y_viernes(&[])),
            pares(&[("2027-09-17", "2027-09-20")])
        );
        // El viernes ya se hizo en su día: la del jueves toca el lunes.
        assert_eq!(
            de_esa_semana(&jueves_y_viernes(&[("2027-09-17", "2027-09-17")])),
            pares(&[("2027-09-17", "2027-09-17"), ("2027-09-16", "2027-09-20")])
        );
        // Las dos resueltas: cada una en su día.
        assert_eq!(
            de_esa_semana(&jueves_y_viernes(&[
                ("2027-09-16", "2027-09-16"),
                ("2027-09-17", "2027-09-17"),
            ])),
            pares(&[("2027-09-16", "2027-09-16"), ("2027-09-17", "2027-09-17")])
        );
    }

    #[test]
    fn una_resuelta_ocupa_el_dia_en_que_tocaba() {
        // El viernes se resolvió cuando ya tocaba el lunes: la del jueves sigue sin salir.
        assert_eq!(
            de_esa_semana(&jueves_y_viernes(&[("2027-09-17", "2027-09-20")])),
            pares(&[("2027-09-17", "2027-09-20")])
        );
        // También si la resuelta es la más vieja: la del viernes ya no le gana.
        assert_eq!(
            de_esa_semana(&jueves_y_viernes(&[("2027-09-16", "2027-09-20")])),
            pares(&[("2027-09-16", "2027-09-20")])
        );
    }

    #[test]
    fn una_resuelta_que_se_movio_deja_libre_su_original() {
        // El viernes tocaba el lunes 20 y luego dejó de ser festivo: la del jueves pasa al viernes.
        let mut s = jueves_y_viernes(&[("2027-09-17", "2027-09-20")]);
        s.festivos = festivos(&["2027-09-16"]);
        assert_eq!(
            de_esa_semana(&s),
            pares(&[("2027-09-16", "2027-09-17"), ("2027-09-17", "2027-09-20")])
        );
        // Sin ningún festivo sigue en el lunes, y los atajos lo ven.
        s.festivos = Default::default();
        assert_eq!(
            de_esa_semana(&s),
            pares(&[("2027-09-16", "2027-09-16"), ("2027-09-17", "2027-09-20")])
        );
        let lunes = f("2027-09-20");
        assert_eq!(generadas(&s, lunes, lunes).len(), 1);
        assert!(generadas(&s, f("2027-09-17"), f("2027-09-17")).is_empty());
    }

    #[test]
    fn una_resuelta_no_se_salta() {
        let mut s = serie(Regla::Diaria { intervalo: 1 }, "2027-09-15")
            .con_habiles(Saltar, festivos(&["2027-09-16", "2027-09-17"]));
        s.resueltas = resueltas(&[("2027-09-16", "2027-09-16")]);
        assert_eq!(
            fechas(&s, f("2027-09-15"), f("2027-09-18")),
            ["2027-09-15", "2027-09-16", "2027-09-18"].map(f)
        );
        assert_eq!(
            saltadas(&s, f("2027-09-15"), f("2027-09-18")),
            vec![f("2027-09-17")]
        );
    }

    #[test]
    fn varias_resueltas_dejan_el_dia_a_la_pendiente() {
        // Miércoles, jueves y viernes festivos: las tres irían al lunes 20.
        let regla = Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(&[Weekday::Wed, Weekday::Thu, Weekday::Fri]),
        };
        let dias = festivos(&["2027-09-15", "2027-09-16", "2027-09-17"]);
        let s = serie(regla, "2027-01-01").con_habiles(Siguiente, dias);
        assert_eq!(de_esa_semana(&s)[0].0, "2027-09-17");
        let s = s.con_resueltas(resueltas(&[
            ("2027-09-15", "2027-09-15"),
            ("2027-09-17", "2027-09-17"),
        ]));
        assert_eq!(
            de_esa_semana(&s)[..3],
            pares(&[
                ("2027-09-15", "2027-09-15"),
                ("2027-09-17", "2027-09-17"),
                ("2027-09-16", "2027-09-20"),
            ])
        );
    }
}
