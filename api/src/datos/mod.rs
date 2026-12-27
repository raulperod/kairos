//! Acceso a la base D1 (solo wasm32).

pub mod auditoria;
pub mod ausencias;
pub mod avisos;
pub mod categorias;
pub mod cuentas;
pub mod equipos;
pub mod estado_avisos;
pub mod festivos;
pub mod mcp;
pub mod notificaciones;
pub mod ocurrencias;
pub mod pausas;
pub mod personas;
pub mod respaldo;
pub mod series;
pub mod sesiones;
pub mod subtareas;
pub mod usuarios;

use crate::error::{ErrorApi, Resultado};
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement, D1Result, Env};

/// Nombre del binding de D1 declarado en `wrangler.toml`.
const BINDING_BD: &str = "DB";

/// Base de datos D1 del Worker.
pub fn bd(env: &Env) -> Resultado<D1Database> {
    env.d1(BINDING_BD).map_err(error_bd)
}

/// Convierte un error de D1 en `Interno`: el texto solo va a la bitácora, nunca al cliente.
pub fn error_bd(e: worker::Error) -> ErrorApi {
    ErrorApi::Interno(format!("D1: {e}"))
}

/// Valor de texto para `bind`.
pub fn texto(valor: &str) -> JsValue {
    JsValue::from_str(valor)
}

/// Valor entero para `bind` (D1 recibe números de JS: exactos hasta 2^53).
pub fn entero(valor: i64) -> JsValue {
    JsValue::from_f64(valor as f64)
}

/// Texto opcional para `bind`: `None` es `NULL`.
pub fn texto_o_nulo(valor: Option<&str>) -> JsValue {
    valor.map_or(JsValue::NULL, texto)
}

/// Entero opcional para `bind`: `None` es `NULL`.
pub fn entero_o_nulo(valor: Option<i64>) -> JsValue {
    valor.map_or(JsValue::NULL, entero)
}

/// Expresión SQL del id que recibirá la próxima fila de `tabla` (`id` con `AUTOINCREMENT`):
/// como SQLite, el mayor entre su valor en `sqlite_sequence` (sin fila antes de la primera
/// alta: 0) y `max(id)`, más uno. Sirve para auditar ANTES del `INSERT` dentro del mismo lote.
/// `tabla` es un nombre fijo del código, nunca texto del usuario.
pub fn proximo_id(tabla: &'static str) -> String {
    format!(
        "(SELECT max(COALESCE((SELECT seq FROM sqlite_sequence WHERE name = '{tabla}'), 0), \
                    COALESCE((SELECT max(id) FROM {tabla}), 0)) + 1)"
    )
}

/// Sentencia preparada con sus parámetros (`?`); nunca se concatena texto en el SQL.
pub fn sentencia(
    bd: &D1Database,
    sql: &str,
    valores: &[JsValue],
) -> Resultado<D1PreparedStatement> {
    bd.prepare(sql).bind(valores).map_err(error_bd)
}

/// Ejecuta varias sentencias en una sola transacción de D1.
pub async fn en_lote(bd: &D1Database, sentencias: Vec<D1PreparedStatement>) -> Resultado<()> {
    lote(bd, sentencias).await?;
    Ok(())
}

/// Como [`en_lote`], pero devuelve el resultado de cada sentencia (en el mismo orden).
pub async fn lote(
    bd: &D1Database,
    sentencias: Vec<D1PreparedStatement>,
) -> Resultado<Vec<D1Result>> {
    bd.batch(sentencias).await.map_err(error_bd)
}

/// Filas que cambió una sentencia (`meta.changes`); sin el dato, `Interno` (falla cerrado).
pub fn filas_cambiadas(resultado: &D1Result) -> Resultado<usize> {
    resultado
        .meta()
        .map_err(error_bd)?
        .and_then(|m| m.changes)
        .ok_or_else(|| ErrorApi::Interno("D1 no informó las filas cambiadas".to_string()))
}

/// `N` bytes aleatorios del generador criptográfico del entorno.
pub fn aleatorio<const N: usize>() -> Resultado<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|e| ErrorApi::Interno(format!("getrandom: {e}")))?;
    Ok(bytes)
}
