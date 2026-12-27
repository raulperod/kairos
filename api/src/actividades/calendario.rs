//! Calendario: las ocurrencias de un rango de fechas, con la misma forma (`Item`) que "Hoy".

use super::alcance::Alcance;
use super::filas::FilaSerie;
use super::vista::{Cargado, Indice, Item, Parte, Preparada, orden_del_dia};
use crate::error::Resultado;
use crate::festivos::FestivoVisto;
use crate::permisos::Actor;
use crate::recurrencia::ocurrencias;
use chrono::NaiveDate;
use serde::Serialize;
use std::collections::HashSet;

/// Respuesta del calendario.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Calendario {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub hoy: NaiveDate,
    pub items: Vec<Item>,
    /// Los festivos de [desde, hasta], ascendentes.
    pub festivos: Vec<FestivoVisto>,
    /// Series omitidas por datos que no se pudieron convertir (id y motivo): van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Ocurrencias con fecha efectiva en [desde, hasta], por fecha efectiva y luego con el orden del día.
///
/// Lo no resuelto antes de `hoy` sale `atrasada` si "Hoy" lo muestra (la racha de una serie que
/// arrastra o una pospuesta vencida) y `sin_resolver` si no. Una serie con datos que no se
/// pueden convertir se descarta y queda en `descartadas`.
///
/// De una serie que una ausencia afecta, cada quien ve lo suyo, como en "Hoy" (ver
/// [`Cargado::alcance`]). Una serie que llega dos veces cuenta una.
pub fn armar_calendario(
    cargado: &Cargado,
    actor: &Actor,
    desde: NaiveDate,
    hasta: NaiveDate,
    hoy: NaiveDate,
    zona: &str,
) -> Calendario {
    let indice = Indice::de(cargado);
    let mut calendario = Calendario {
        desde,
        hasta,
        hoy,
        items: Vec::new(),
        festivos: cargado
            .festivos
            .entre(desde, hasta)
            .map(FestivoVisto::from)
            .collect(),
        descartadas: Vec::new(),
    };
    let mut vistas = HashSet::new();
    for fila in cargado.series {
        if !vistas.insert(fila.id) {
            continue;
        }
        let rango = (desde, hasta);
        match de_una_serie(fila, &indice, cargado.alcance, actor, rango, hoy, zona) {
            Ok(items) => calendario.items.extend(items),
            Err(error) => calendario.descartadas.push((fila.id, format!("{error:?}"))),
        }
    }
    calendario.items.sort_by(|a, b| {
        a.fecha_efectiva
            .cmp(&b.fecha_efectiva)
            .then_with(|| orden_del_dia(a, b))
    });
    calendario
}

/// Items de una serie en el rango (`desde`, `hasta`), de las partes que ve `alcance`;
/// cualquier dato inválido es `Interno`.
fn de_una_serie(
    fila: &FilaSerie,
    indice: &Indice,
    alcance: Option<Alcance>,
    actor: &Actor,
    (desde, hasta): (NaiveDate, NaiveDate),
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Vec<Item>> {
    let mut items = Vec::new();
    for parte in Parte::todas(&indice.cobertura, fila.id) {
        if !parte.la_ve(alcance, fila) {
            continue;
        }
        let preparada = Preparada::nueva(fila, indice, parte, actor, hoy, zona)?;
        let lista = ocurrencias(&preparada.serie, &preparada.registros, desde, hasta, hoy);
        items.extend(preparada.items(lista, zona)?);
    }
    Ok(items)
}
