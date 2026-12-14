//! Tabla `equipos` (solo wasm32).

use super::auditoria::{self, Registro};
use super::{entero, error_bd, lote, sentencia, texto};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use serde::{Deserialize, Serialize};
use worker::{D1Database, D1Result};

/// Fila de `equipos` (también es su JSON).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Equipo {
    pub id: i64,
    pub nombre: String,
    pub creado_en: String,
}

/// Todos los equipos, por nombre (sin distinguir mayúsculas) y luego por id.
pub async fn listar(bd: &D1Database) -> Resultado<Vec<Equipo>> {
    sentencia(
        bd,
        "SELECT id, nombre, creado_en FROM equipos ORDER BY nombre COLLATE NOCASE, id",
        &[],
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)
}

/// `true` si existe el equipo.
pub async fn existe(bd: &D1Database, id: i64) -> Resultado<bool> {
    let fila: Option<Equipo> = sentencia(
        bd,
        "SELECT id, nombre, creado_en FROM equipos WHERE id = ?",
        &[entero(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(fila.is_some())
}

/// Nombre del equipo, o `None` si no existe.
pub async fn nombre(bd: &D1Database, id: i64) -> Resultado<Option<String>> {
    let fila: Option<Equipo> = sentencia(
        bd,
        "SELECT id, nombre, creado_en FROM equipos WHERE id = ?",
        &[entero(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(fila.map(|equipo| equipo.nombre))
}

/// Crea un equipo y lo devuelve; la fila de auditoría (`registro`) va en el mismo lote.
pub async fn crear(
    bd: &D1Database,
    nombre: &str,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<Equipo> {
    let sentencias = vec![
        sentencia(
            bd,
            "INSERT INTO equipos (nombre, creado_en) VALUES (?, ?) RETURNING id, nombre, creado_en",
            &[texto(nombre), texto(&instante_iso(ahora_ms))],
        )?,
        // Dentro del lote (una transacción), el equipo recién insertado tiene el id mayor.
        auditoria::sentencia_si(bd, registro, "(SELECT max(id) FROM equipos)", "1", &[])?,
    ];
    primera_fila(&lote(bd, sentencias).await?)?
        .ok_or_else(|| ErrorApi::Interno("INSERT sin RETURNING".to_string()))
}

/// Cambia el nombre; `None` si el equipo no existe. La auditoría va en el mismo lote y solo
/// se escribe si el equipo existe (es decir, si el `UPDATE` lo cambió).
pub async fn renombrar(
    bd: &D1Database,
    id: i64,
    nombre: &str,
    registro: &Registro<'_>,
) -> Resultado<Option<Equipo>> {
    let sentencias = vec![
        sentencia(
            bd,
            "UPDATE equipos SET nombre = ? WHERE id = ? RETURNING id, nombre, creado_en",
            &[texto(nombre), entero(id)],
        )?,
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM equipos WHERE id = ?6)",
            &[entero(id)],
        )?,
    ];
    primera_fila(&lote(bd, sentencias).await?)
}

/// Primera fila devuelta por la primera sentencia de un lote.
fn primera_fila(resultados: &[D1Result]) -> Resultado<Option<Equipo>> {
    let primero = resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    let filas: Vec<Equipo> = primero.results().map_err(error_bd)?;
    Ok(filas.into_iter().next())
}
