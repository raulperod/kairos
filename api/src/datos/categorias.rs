//! Tabla `categorias` (solo wasm32).

use super::auditoria::{self, Registro};
use super::{entero, error_bd, lote, sentencia, texto, texto_o_nulo};
use crate::error::{ErrorApi, Resultado};
use serde::{Deserialize, Serialize};
use worker::{D1Database, D1Result};

const COLUMNAS: &str = "id, equipo_id, nombre, color";

/// Fila de `categorias` (también es su JSON).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Categoria {
    pub id: i64,
    pub equipo_id: i64,
    pub nombre: String,
    pub color: String,
}

/// Las categorías de un equipo, o todas con `None`, por nombre (sin distinguir mayúsculas).
pub async fn listar(bd: &D1Database, equipo_id: Option<i64>) -> Resultado<Vec<Categoria>> {
    let (sql, valores) = match equipo_id {
        Some(id) => (
            format!(
                "SELECT {COLUMNAS} FROM categorias WHERE equipo_id = ? \
                 ORDER BY nombre COLLATE NOCASE, id"
            ),
            vec![entero(id)],
        ),
        None => (
            format!("SELECT {COLUMNAS} FROM categorias ORDER BY nombre COLLATE NOCASE, id"),
            vec![],
        ),
    };
    sentencia(bd, &sql, &valores)?
        .all()
        .await
        .map_err(error_bd)?
        .results()
        .map_err(error_bd)
}

/// La categoría, o `None` si no existe.
pub async fn por_id(bd: &D1Database, id: i64) -> Resultado<Option<Categoria>> {
    sentencia(
        bd,
        &format!("SELECT {COLUMNAS} FROM categorias WHERE id = ?"),
        &[entero(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}

/// Crea la categoría y la devuelve; la auditoría va en el mismo lote. Si el índice único
/// rechaza el nombre (una carrera con otra alta), `Conflicto`.
pub async fn crear(
    bd: &D1Database,
    equipo_id: i64,
    nombre: &str,
    color: &str,
    registro: &Registro<'_>,
) -> Resultado<Categoria> {
    let sentencias = vec![
        sentencia(
            bd,
            &format!(
                "INSERT INTO categorias (equipo_id, nombre, color) VALUES (?, ?, ?) \
                 RETURNING {COLUMNAS}"
            ),
            &[entero(equipo_id), texto(nombre), texto(color)],
        )?,
        // Dentro del lote (una transacción), la categoría recién insertada tiene el id mayor.
        auditoria::sentencia_si(bd, registro, "(SELECT max(id) FROM categorias)", "1", &[])?,
    ];
    let resultados = match lote(bd, sentencias).await {
        Ok(resultados) => resultados,
        Err(error) => return Err(traducir(bd, error, equipo_id, nombre, 0).await),
    };
    primera_fila(&resultados)?.ok_or_else(|| ErrorApi::Interno("INSERT sin RETURNING".to_string()))
}

/// Cambia nombre y/o color (`None` los deja igual); `None` si la categoría ya no existe. La
/// auditoría va en el mismo lote y solo se escribe si el `UPDATE` encontró la fila.
pub async fn editar(
    bd: &D1Database,
    id: i64,
    equipo_id: i64,
    nombre: Option<&str>,
    color: Option<&str>,
    registro: &Registro<'_>,
) -> Resultado<Option<Categoria>> {
    let sentencias = vec![
        sentencia(
            bd,
            &format!(
                "UPDATE categorias SET nombre = COALESCE(?, nombre), color = COALESCE(?, color) \
                 WHERE id = ? RETURNING {COLUMNAS}"
            ),
            &[texto_o_nulo(nombre), texto_o_nulo(color), entero(id)],
        )?,
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM categorias WHERE id = ?6)",
            &[entero(id)],
        )?,
    ];
    let resultados = match lote(bd, sentencias).await {
        Ok(resultados) => resultados,
        Err(error) => {
            return Err(match nombre {
                Some(nombre) => traducir(bd, error, equipo_id, nombre, id).await,
                None => error,
            });
        }
    };
    primera_fila(&resultados)
}

/// Elimina la categoría y deja sus series sin categoría, todo en un lote con la auditoría.
/// `false` si la categoría ya no existía (entonces tampoco se audita).
pub async fn eliminar(bd: &D1Database, id: i64, registro: &Registro<'_>) -> Resultado<bool> {
    let sentencias = vec![
        // La auditoría va primero: la condición exige que la categoría todavía exista.
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM categorias WHERE id = ?6)",
            &[entero(id)],
        )?,
        sentencia(
            bd,
            "UPDATE series SET categoria_id = NULL WHERE categoria_id = ?",
            &[entero(id)],
        )?,
        sentencia(
            bd,
            "DELETE FROM categorias WHERE id = ? RETURNING id",
            &[entero(id)],
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let borrada = resultados
        .get(2)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    let filas: Vec<serde_json::Value> = borrada.results().map_err(error_bd)?;
    Ok(!filas.is_empty())
}

/// Primera fila devuelta por la primera sentencia de un lote.
fn primera_fila(resultados: &[D1Result]) -> Resultado<Option<Categoria>> {
    let primero = resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    let filas: Vec<Categoria> = primero.results().map_err(error_bd)?;
    Ok(filas.into_iter().next())
}

/// Si el lote falló porque otra categoría del equipo (distinta de `excepto_id`) ya tiene ese
/// nombre, `Conflicto`; si no, el error original.
async fn traducir(
    bd: &D1Database,
    error: ErrorApi,
    equipo_id: i64,
    nombre: &str,
    excepto_id: i64,
) -> ErrorApi {
    let choque = sentencia(
        bd,
        "SELECT id FROM categorias WHERE equipo_id = ? AND nombre = ? COLLATE NOCASE AND id != ?",
        &[entero(equipo_id), texto(nombre), entero(excepto_id)],
    );
    let fila: Resultado<Option<serde_json::Value>> = match choque {
        Ok(consulta) => consulta.first(None).await.map_err(error_bd),
        Err(e) => Err(e),
    };
    match fila {
        Ok(Some(_)) => ErrorApi::Conflicto,
        _ => error,
    }
}
