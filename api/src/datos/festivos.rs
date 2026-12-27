//! Tabla `festivos` (solo wasm32): la lista completa, para el motor de recurrencia.
//!
//! Va siempre en el mismo lote que carga las series: ninguna ruta la pide por serie. Sola solo la
//! pide la vista previa ([`todos`]), que no carga ninguna.

use super::{error_bd, sentencia as preparar};
use crate::actividades::cuerpo::fecha_estricta;
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Festivo, Festivos};
use std::sync::Arc;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Fila de `festivos` (lo que usa el motor).
#[derive(serde::Deserialize)]
struct Fila {
    fecha: String,
    nombre: String,
    agregado_el: String,
}

/// La consulta de todos los festivos, para meterla en un lote y leerla con [`leer`].
pub(super) fn sentencia(bd: &D1Database) -> Resultado<D1PreparedStatement> {
    preparar(bd, "SELECT fecha, nombre, agregado_el FROM festivos", &[])
}

/// Todos los festivos, con una sola consulta.
pub async fn todos(bd: &D1Database) -> Resultado<Arc<Festivos>> {
    leer(&sentencia(bd)?.all().await.map_err(error_bd)?)
}

/// La lista que da [`sentencia`]; una fecha ilegible es `Interno`.
pub(super) fn leer(resultado: &D1Result) -> Resultado<Arc<Festivos>> {
    let filas: Vec<Fila> = resultado.results().map_err(error_bd)?;
    let lista = filas
        .into_iter()
        .map(|fila| {
            let ilegible = || ErrorApi::Interno(format!("festivo {}: fecha ilegible", fila.fecha));
            Ok(Festivo {
                fecha: fecha_estricta(&fila.fecha).ok_or_else(ilegible)?,
                agregado_el: fecha_estricta(&fila.agregado_el).ok_or_else(ilegible)?,
                nombre: fila.nombre,
            })
        })
        .collect::<Resultado<Vec<_>>>()?;
    Ok(Arc::new(Festivos::de(lista)))
}
