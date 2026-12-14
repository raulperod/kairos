//! Cuentas activas con su equipo actual, para los alcances "persona" y "equipo" (solo wasm32).

use super::{entero, entero_o_nulo, error_bd, sentencia, texto};
use crate::error::ErrorApi;
use crate::error::Resultado;
use crate::permisos::Persona;
use serde::{Deserialize, Serialize};
use worker::D1Database;

/// Una cuenta activa con su equipo actual (también es su JSON en `GET /api/personas`).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FilaPersona {
    pub id: i64,
    pub nombre: String,
    pub equipo_id: Option<i64>,
    pub equipo_nombre: Option<String>,
}

impl FilaPersona {
    /// La persona para decidir con `permisos`.
    pub fn persona(&self) -> Persona {
        Persona {
            id: self.id,
            equipo_id: self.equipo_id,
        }
    }
}

/// Cuentas activas con el nombre de su equipo (sin equipo: `NULL`).
const ACTIVAS: &str = "SELECT u.id, u.nombre, u.equipo_id, e.nombre AS equipo_nombre \
     FROM usuarios u LEFT JOIN equipos e ON e.id = u.equipo_id WHERE u.activo = 1";

/// Cuentas activas, por nombre (sin distinguir mayúsculas) y luego por id; `equipo`: solo las
/// de ese equipo.
pub async fn activas(bd: &D1Database, equipo: Option<i64>) -> Resultado<Vec<FilaPersona>> {
    let sql = format!(
        "{ACTIVAS} AND (?1 IS NULL OR u.equipo_id = ?1) ORDER BY u.nombre COLLATE NOCASE, u.id"
    );
    sentencia(bd, &sql, &[entero_o_nulo(equipo)])?
        .all()
        .await
        .map_err(error_bd)?
        .results()
        .map_err(error_bd)
}

/// La cuenta `id` si existe y está activa.
pub async fn activa(bd: &D1Database, id: i64) -> Resultado<Option<FilaPersona>> {
    sentencia(bd, &format!("{ACTIVAS} AND u.id = ?1"), &[entero(id)])?
        .first(None)
        .await
        .map_err(error_bd)
}

/// Las cuentas activas de entre `ids` (las que no existen o están inactivas no vienen), en
/// una sola consulta: los ids van como un arreglo JSON en `?1`.
pub async fn activas_de(bd: &D1Database, ids: &[i64]) -> Resultado<Vec<FilaPersona>> {
    let lista = serde_json::to_string(ids).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
    sentencia(
        bd,
        &format!("{ACTIVAS} AND u.id IN (SELECT value FROM json_each(?1)) ORDER BY u.id"),
        &[texto(&lista)],
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)
}
