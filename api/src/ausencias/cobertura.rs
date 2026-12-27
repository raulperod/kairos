//! Qué pasa con las fechas de cada serie durante las ausencias aprobadas: quedan en pausa o las
//! cubre una suplente. Nada se guarda: se calcula al cargar.
//!
//! Solo se afecta una serie vigente, que no sea de equipo y que lleve una sola persona, la
//! titular. El equipo de la titular no interviene: se validó al aprobar.

use super::filas::{Ausencia, Tramo};
use crate::actividades::a_cargo::ACargo;
use crate::actividades::filas::{FilaOcurrencia, FilaPausa, FilaSerie};
use crate::recurrencia::Festivos;
use chrono::NaiveDate;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

/// Las fechas de una serie afectada que caen en ausencias de su titular.
#[derive(Debug)]
struct SerieAfectada {
    titular: i64,
    pausados: BTreeSet<NaiveDate>,
    cubiertos: BTreeMap<NaiveDate, i64>,
}

/// La cobertura de las series cargadas.
#[derive(Debug)]
pub struct Cobertura {
    series: HashMap<i64, SerieAfectada>,
    ausencias: Vec<Ausencia>,
}

impl Cobertura {
    /// `ausencias` son todas las aprobadas cargadas, de titulares y de suplentes. Una serie sin
    /// `a_cargo` cargado no se afecta.
    pub fn calcular(series: &[FilaSerie], ausencias: &[Ausencia], tramos: &[Tramo]) -> Cobertura {
        let series = series
            .iter()
            .filter_map(|serie| {
                let titular = titular_de(serie)?;
                let de_la_serie: Vec<&Tramo> =
                    tramos.iter().filter(|t| t.serie_id == serie.id).collect();
                let afectada = afectada(titular, ausencias, &de_la_serie)?;
                Some((serie.id, afectada))
            })
            .collect();
        Cobertura {
            series,
            ausencias: ausencias.to_vec(),
        }
    }

    /// Los días sin suplente como pausas que solo existen en memoria (`id` 0), una por cada
    /// racha de días seguidos, en orden.
    pub fn pausas_virtuales(&self, serie_id: i64) -> Vec<FilaPausa> {
        let Some(serie) = self.series.get(&serie_id) else {
            return Vec::new();
        };
        let mut rachas: Vec<(NaiveDate, NaiveDate)> = Vec::new();
        for &dia in &serie.pausados {
            match rachas.last_mut() {
                Some((_, hasta)) if hasta.succ_opt() == Some(dia) => *hasta = dia,
                _ => rachas.push((dia, dia)),
            }
        }
        rachas
            .into_iter()
            .map(|(desde, hasta)| FilaPausa {
                id: 0,
                serie_id,
                desde: desde.to_string(),
                hasta: Some(hasta.to_string()),
            })
            .collect()
    }

    /// Quién cubre la ocurrencia que `toca` ese día (sin mirar las pausas).
    pub fn suplente(&self, serie_id: i64, toca: NaiveDate) -> Option<i64> {
        self.series.get(&serie_id)?.cubiertos.get(&toca).copied()
    }

    /// Las fechas cubiertas de la serie, en orden, con su suplente.
    pub fn cubiertas(&self, serie_id: i64) -> impl Iterator<Item = (NaiveDate, i64)> + '_ {
        self.series
            .get(&serie_id)
            .into_iter()
            .flat_map(|s| s.cubiertos.iter().map(|(dia, suplente)| (*dia, *suplente)))
    }

    /// La única responsable de una serie afectada.
    pub fn titular(&self, serie_id: i64) -> Option<i64> {
        self.series.get(&serie_id).map(|s| s.titular)
    }

    /// Hasta cuándo está ausente esa persona, si hoy lo está.
    pub fn ausente_hasta(&self, usuario_id: i64, hoy: NaiveDate) -> Option<NaiveDate> {
        ausencia_en(&self.ausencias, usuario_id, hoy).map(|a| a.hasta)
    }
}

/// Si alguna de `filas` de la serie toca en uno de los `tramos` (los de una suplente). Con un dato
/// que no se puede convertir, no.
pub fn cubre_alguna(
    serie: &FilaSerie,
    filas: &[FilaOcurrencia],
    tramos: &[Tramo],
    festivos: &Arc<Festivos>,
) -> bool {
    let Ok(motor) = serie.serie(&[], festivos) else {
        return false;
    };
    filas
        .iter()
        .filter(|fila| fila.serie_id == serie.id)
        .filter_map(|fila| fila.toca(&motor).ok())
        .any(|toca| {
            tramos
                .iter()
                .any(|t| t.serie_id == serie.id && t.desde <= toca && toca <= t.hasta)
        })
}

/// La persona que lleva sola una serie vigente y que no es de equipo.
pub(crate) fn titular_de(serie: &FilaSerie) -> Option<i64> {
    if serie.eliminada() || serie.para_equipo != 0 {
        return None;
    }
    match &serie.a_cargo {
        Some(ACargo::Personas(personas)) => match personas.as_slice() {
            [unica] => Some(unica.id),
            _ => None,
        },
        _ => None,
    }
}

/// La ausencia aprobada de la persona que contiene ese día (las suyas no se enciman).
fn ausencia_en(ausencias: &[Ausencia], usuario_id: i64, dia: NaiveDate) -> Option<&Ausencia> {
    ausencias
        .iter()
        .find(|a| a.usuario_id == usuario_id && a.desde <= dia && dia <= a.hasta)
}

/// Reparte los días de las ausencias de la titular entre pausados y cubiertos; `None` si no
/// tiene ausencias. `tramos` son los de la serie.
fn afectada(titular: i64, ausencias: &[Ausencia], tramos: &[&Tramo]) -> Option<SerieAfectada> {
    let mut propias = ausencias
        .iter()
        .filter(|a| a.usuario_id == titular)
        .peekable();
    propias.peek()?;
    let mut serie = SerieAfectada {
        titular,
        pausados: BTreeSet::new(),
        cubiertos: BTreeMap::new(),
    };
    for ausencia in propias {
        for dia in ausencia
            .desde
            .iter_days()
            .take_while(|d| *d <= ausencia.hasta)
        {
            // Solo valen los tramos de esta ausencia: uno de una titular anterior de la serie no
            // aplica. Una suplente que ese día también está ausente no cubre.
            let suplente = tramos
                .iter()
                .find(|t| t.ausencia_id == ausencia.id && t.desde <= dia && dia <= t.hasta)
                .map(|t| t.suplente_id)
                .filter(|&s| ausencia_en(ausencias, s, dia).is_none());
            match suplente {
                Some(suplente) => {
                    serie.cubiertos.insert(dia, suplente);
                }
                None => {
                    serie.pausados.insert(dia);
                }
            }
        }
    }
    Some(serie)
}
