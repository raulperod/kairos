//! Reglas de una ausencia: qué periodo vale, cómo se edita y cancela, y cómo quedan los tramos
//! de sus suplencias. Funciones puras; los periodos incluyen ambos extremos.

use super::filas::{Ausencia, Tramo};
use crate::entrada::validacion;
use crate::error::Resultado;
use chrono::{Days, NaiveDate};

const DIAS_MAXIMOS: i64 = 90;
const MENSAJE_DURACION: &str = "La ausencia debe durar de 1 a 90 días";

fn vispera(fecha: NaiveDate) -> NaiveDate {
    // Solo la primera fecha representable no tiene víspera.
    fecha.checked_sub_days(Days::new(1)).unwrap_or(fecha)
}

fn validar_duracion(desde: NaiveDate, hasta: NaiveDate) -> Resultado<()> {
    let dias = (hasta - desde).num_days() + 1;
    if (1..=DIAS_MAXIMOS).contains(&dias) {
        Ok(())
    } else {
        Err(validacion(MENSAJE_DURACION, "hasta"))
    }
}

/// El periodo de una ausencia nueva: no empieza antes de hoy y dura de 1 a 90 días.
pub fn validar_periodo(desde: NaiveDate, hasta: NaiveDate, hoy: NaiveDate) -> Resultado<()> {
    if desde < hoy {
        return Err(validacion(
            "La ausencia no puede empezar antes de hoy",
            "desde",
        ));
    }
    validar_duracion(desde, hasta)
}

/// `otras` son las ausencias `solicitada` y `aprobada` de la persona, sin la que se edita.
pub fn sin_encimarse(
    desde: NaiveDate,
    hasta: NaiveDate,
    otras: &[(NaiveDate, NaiveDate)],
) -> Resultado<()> {
    let se_cruza = otras
        .iter()
        .any(|&(otra_desde, otra_hasta)| desde <= otra_hasta && otra_desde <= hasta);
    if se_cruza {
        Err(validacion("Ya hay una ausencia en esas fechas", "desde"))
    } else {
        Ok(())
    }
}

/// El periodo nuevo de una ausencia que ya existe. Si ya empezó, solo se puede acortar.
pub fn validar_edicion(
    actual: &Ausencia,
    desde: NaiveDate,
    hasta: NaiveDate,
    hoy: NaiveDate,
) -> Resultado<()> {
    if actual.desde > hoy {
        return validar_periodo(desde, hasta, hoy);
    }
    if desde != actual.desde {
        return Err(validacion(
            "Una ausencia que ya empezó no puede cambiar su inicio",
            "desde",
        ));
    }
    if hasta > actual.hasta || hasta < vispera(hoy) {
        return Err(validacion(
            "Una ausencia que ya empezó solo se puede acortar",
            "hasta",
        ));
    }
    // Una que empezó hoy no puede acortarse a ayer: quedaría sin días.
    validar_duracion(desde, hasta)
}

/// La solicitud tal como se aprueba. Una que pidió días ya pasados empieza hoy: lo pasado no
/// cambia (sus atrasos y su seguimiento quedan como estaban). Así movida, se valida como una
/// que empieza hoy (`validar_edicion`): solo se puede acortar.
pub fn al_aprobar(solicitud: &Ausencia, hoy: NaiveDate) -> Ausencia {
    Ausencia {
        desde: solicitud.desde.max(hoy),
        ..*solicitud
    }
}

/// Qué hacer al cancelar una ausencia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cancelacion {
    /// Todavía no hay días pasados: queda `cancelada`.
    Cancelar,
    /// Ya empezó: se conserva lo pasado, hasta esta fecha.
    AcortarA(NaiveDate),
}

pub fn cancelar(actual: &Ausencia, hoy: NaiveDate) -> Cancelacion {
    if actual.desde >= hoy {
        Cancelacion::Cancelar
    } else {
        Cancelacion::AcortarA(vispera(hoy))
    }
}

/// Los tramos de una ausencia tras cambiar sus suplencias. `pedido` son los pares
/// `(serie_id, suplente_id)` de cómo queda de hoy en adelante, sin series repetidas, y
/// `ausencia` lleva el periodo ya editado (los `actuales`, ya ajustados a él con
/// [`ajustar_al_periodo`]). Lo anterior a hoy no cambia.
///
/// Un tramo de hoy en adelante cuyo par sigue en el pedido queda igual, aunque empiece después
/// de hoy o termine antes que la ausencia: eso lo dejó un corte de la serie (la serie nueva
/// empieza ese día; la anterior se cerró en la víspera). Así, guardar sin cambiar suplencias no
/// cambia ningún tramo. Los pares nuevos cubren desde `max(desde, hoy)` hasta el fin.
pub fn rearmar_tramos(
    actuales: &[Tramo],
    pedido: &[(i64, i64)],
    ausencia: &Ausencia,
    hoy: NaiveDate,
) -> Vec<Tramo> {
    let inicio = ausencia.desde.max(hoy);
    let mut tramos = Vec::new();
    let mut siguen = Vec::new();

    for &tramo in actuales {
        if tramo.hasta < hoy {
            tramos.push(tramo);
            continue;
        }
        let par = (tramo.serie_id, tramo.suplente_id);
        if pedido.contains(&par) {
            siguen.push(par);
            // Sin alargarlo: un tramo cerrado antes (un corte de la serie) sigue cerrado.
            tramos.push(Tramo {
                hasta: tramo.hasta.min(ausencia.hasta),
                ..tramo
            });
        } else if tramo.desde < hoy {
            tramos.push(Tramo {
                hasta: vispera(hoy).min(ausencia.hasta),
                ..tramo
            });
        }
    }

    for &(serie_id, suplente_id) in pedido {
        if !siguen.contains(&(serie_id, suplente_id)) {
            tramos.push(Tramo {
                ausencia_id: ausencia.id,
                serie_id,
                suplente_id,
                desde: inicio,
                hasta: ausencia.hasta,
            });
        }
    }

    // Una ausencia acortada a ayer deja sin días lo que empezaría hoy.
    tramos.retain(|t| t.desde <= t.hasta);
    tramos.sort_by_key(|t| (t.serie_id, t.desde));
    tramos
}

/// Los tramos de una ausencia que ahora termina en `hasta`.
pub fn recortar_tramos(tramos: &[Tramo], hasta: NaiveDate) -> Vec<Tramo> {
    tramos
        .iter()
        .filter(|t| t.desde <= hasta)
        .map(|&t| Tramo {
            hasta: t.hasta.min(hasta),
            ..t
        })
        .collect()
}

/// Los tramos de una ausencia cuyo periodo pasa de `anterior` a `nueva`. Un extremo que
/// coincidía con el de la ausencia la sigue (si se adelanta, se atrasa o se alarga); uno propio
/// (un corte de la serie lo movió) se queda, recortado al periodo nuevo. Lo que queda sin días
/// se va. En una ausencia empezada (mismo inicio, solo se acorta) es [`recortar_tramos`].
pub fn ajustar_al_periodo(tramos: &[Tramo], anterior: &Ausencia, nueva: &Ausencia) -> Vec<Tramo> {
    tramos
        .iter()
        .map(|&t| Tramo {
            desde: if t.desde == anterior.desde {
                nueva.desde
            } else {
                t.desde.max(nueva.desde)
            },
            hasta: if t.hasta == anterior.hasta {
                nueva.hasta
            } else {
                t.hasta.min(nueva.hasta)
            },
            ..t
        })
        .filter(|t| t.desde <= t.hasta)
        .collect()
}

/// Las suplencias de la ausencia de `dia` en adelante (de hoy en adelante: `max(desde, hoy)`):
/// por serie, la del primer tramo que llega a `dia`, aunque empiece después (lo dejó un corte).
/// Pares `(serie_id, suplente_id)` ordenados por serie.
pub fn suplencias_desde(tramos: &[Tramo], dia: NaiveDate) -> Vec<(i64, i64)> {
    let mut vigentes: Vec<&Tramo> = tramos.iter().filter(|t| t.hasta >= dia).collect();
    vigentes.sort_by_key(|t| (t.serie_id, t.desde));
    vigentes.dedup_by_key(|t| t.serie_id);
    vigentes
        .iter()
        .map(|t| (t.serie_id, t.suplente_id))
        .collect()
}

/// Quien puede ser suplente, tal como está hoy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidata {
    pub id: i64,
    pub equipo_id: Option<i64>,
    pub activa: bool,
}

const MENSAJE_SUPLENTE: &str = "La suplente no es válida";
const MENSAJE_SERIE: &str = "Esa actividad no se puede cubrir en esta ausencia";

/// Al cambiar las fechas de una ausencia aprobada, las suplencias de `pedido` que siguen tal como
/// estaban guardadas (`guardadas`, de hoy en adelante) pero ya no se pueden cubrir en el periodo
/// nuevo [`desde`, `hasta`]: su serie ya no está afectada (`afectadas`) o su suplente tiene una
/// ausencia aprobada que se cruza con él (`aprobadas`). Esas se pausan solas en lugar de dar 422:
/// quien edita solo movió las fechas y la pantalla reenvía las suplencias sin cambios. Lo que
/// cambió en el pedido no entra aquí: se valida como siempre ([`validar_suplencias`]).
pub fn pausadas_por_fechas(
    pedido: &[(i64, i64)],
    guardadas: &[(i64, i64)],
    afectadas: &[i64],
    aprobadas: &[Ausencia],
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Vec<(i64, i64)> {
    pedido
        .iter()
        .copied()
        .filter(|par| guardadas.contains(par))
        .filter(|&(serie_id, suplente_id)| {
            !afectadas.contains(&serie_id)
                || aprobadas
                    .iter()
                    .any(|a| a.usuario_id == suplente_id && a.desde <= hasta && desde <= a.hasta)
        })
        .collect()
}

/// Las suplencias pedidas para la ausencia de `ausente` (con su equipo) en [`desde`, `hasta`]
/// (de hoy en adelante). Cada serie debe estar afectada por la ausencia (`afectadas`) y cada
/// suplente debe ser del mismo equipo, activa, distinta de la ausente y sin una ausencia
/// aprobada que se cruce con el periodo (`aprobadas`, de las suplentes). `candidatas` son las
/// suplentes pedidas que existen.
pub fn validar_suplencias(
    pedido: &[(i64, i64)],
    afectadas: &[i64],
    ausente: (i64, Option<i64>),
    candidatas: &[Candidata],
    aprobadas: &[Ausencia],
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Resultado<()> {
    let (ausente_id, equipo) = ausente;
    for &(serie_id, suplente_id) in pedido {
        if !afectadas.contains(&serie_id) {
            return Err(validacion(MENSAJE_SERIE, "suplencias"));
        }
        let valida = suplente_id != ausente_id
            && candidatas.iter().any(|c| {
                c.id == suplente_id && c.activa && equipo.is_some() && c.equipo_id == equipo
            })
            && !aprobadas
                .iter()
                .any(|a| a.usuario_id == suplente_id && a.desde <= hasta && desde <= a.hasta);
        if !valida {
            return Err(validacion(MENSAJE_SUPLENTE, "suplencias"));
        }
    }
    Ok(())
}
