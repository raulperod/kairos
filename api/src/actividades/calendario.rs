//! Calendario: las ocurrencias de un rango de fechas, con la misma forma (`Item`) que "Hoy".

use super::filas::FilaSerie;
use super::vista::{Cargado, Indice, Item, Preparada, orden_del_dia};
use crate::error::Resultado;
use crate::permisos::Actor;
use crate::recurrencia::ocurrencias;
use chrono::NaiveDate;
use serde::Serialize;

/// Respuesta del calendario.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Calendario {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub hoy: NaiveDate,
    pub items: Vec<Item>,
    /// Series omitidas por datos que no se pudieron convertir (id y motivo): van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Ocurrencias con fecha efectiva en [desde, hasta], por fecha efectiva y luego con el orden del día.
///
/// Lo no resuelto antes de `hoy` sale `atrasada` si "Hoy" lo muestra (la racha de una serie que
/// arrastra o una pospuesta vencida) y `sin_resolver` si no. Una serie con datos que no se
/// pueden convertir se descarta y queda en `descartadas`.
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
        descartadas: Vec::new(),
    };
    for fila in cargado.series {
        match de_una_serie(fila, &indice, actor, desde, hasta, hoy, zona) {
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

/// Items de una serie en el rango; cualquier dato inválido es `Interno`.
fn de_una_serie(
    fila: &FilaSerie,
    indice: &Indice,
    actor: &Actor,
    desde: NaiveDate,
    hasta: NaiveDate,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Vec<Item>> {
    let preparada = Preparada::nueva(fila, indice, actor, hoy, zona)?;
    let lista = ocurrencias(&preparada.serie, &preparada.registros, desde, hasta, hoy);
    preparada.items(lista, zona)
}
