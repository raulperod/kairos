//! Tabla `sesiones` (solo wasm32). El `id` es el SHA-256 del valor de la cookie.

use super::{entero, error_bd, sentencia, texto};
use crate::auth::sesion::{INACTIVIDAD_HORAS, expira_en};
use crate::error::Resultado;
use crate::reloj::instante_iso;
use serde::Deserialize;
use worker::{D1Database, D1PreparedStatement};

/// Fila de `sesiones`.
#[derive(Debug, Clone, Deserialize)]
pub struct Sesion {
    pub id: String,
    pub usuario_id: i64,
    pub ultimo_uso_en: String,
    pub expira_en: String,
    /// 1 si el navegador es de confianza (no vence por inactividad); 0 si no.
    pub confiable: i64,
}

/// Sesión por id.
pub async fn por_id(bd: &D1Database, id: &str) -> Resultado<Option<Sesion>> {
    sentencia(
        bd,
        "SELECT id, usuario_id, ultimo_uso_en, expira_en, confiable FROM sesiones WHERE id = ?",
        &[texto(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}

/// Sentencia que crea una sesión en `ahora_ms` (vence a los 7 días como máximo), solo si la
/// cuenta sigue activa y con el mismo `hash_verificado` y `totp_activo` que esta petición leyó.
///
/// Si entre la lectura y la inserción cambió la contraseña, se activó TOTP (esta petición entró
/// sin código) o se desactivó la cuenta,
/// no inserta nada (0 filas): quien llama debe comprobarlo y responder 401.
#[allow(clippy::too_many_arguments)]
pub fn crear(
    bd: &D1Database,
    id: &str,
    usuario_id: i64,
    hash_verificado: &str,
    totp_activo: i64,
    confiable: bool,
    ahora_ms: i64,
) -> Resultado<D1PreparedStatement> {
    let ahora = instante_iso(ahora_ms);
    sentencia(
        bd,
        "INSERT INTO sesiones (id, usuario_id, creada_en, ultimo_uso_en, expira_en, confiable) \
         SELECT ?1, ?2, ?3, ?3, ?4, ?6 WHERE EXISTS (SELECT 1 FROM usuarios \
           WHERE id = ?2 AND activo = 1 AND hash_contrasena = ?5 AND totp_activo = ?7)",
        &[
            texto(id),
            entero(usuario_id),
            texto(&ahora),
            texto(&expira_en(ahora_ms)),
            texto(hash_verificado),
            entero(i64::from(confiable)),
            entero(totp_activo),
        ],
    )
}

/// Sentencia que borra las sesiones vencidas del usuario: por máximo, todas; por inactividad,
/// solo las no confiables.
pub fn borrar_vencidas(
    bd: &D1Database,
    usuario_id: i64,
    ahora_ms: i64,
) -> Resultado<D1PreparedStatement> {
    // Los instantes tienen formato fijo: compararlos como texto es compararlos en el tiempo.
    let limite_uso = instante_iso(ahora_ms.saturating_sub(INACTIVIDAD_HORAS * 60 * 60 * 1000));
    sentencia(
        bd,
        "DELETE FROM sesiones WHERE usuario_id = ? AND (expira_en <= ? OR (confiable = 0 AND ultimo_uso_en < ?))",
        &[
            entero(usuario_id),
            texto(&instante_iso(ahora_ms)),
            texto(&limite_uso),
        ],
    )
}

/// Registra el uso de la sesión.
pub async fn registrar_uso(bd: &D1Database, id: &str, ahora_ms: i64) -> Resultado<()> {
    sentencia(
        bd,
        "UPDATE sesiones SET ultimo_uso_en = ? WHERE id = ?",
        &[texto(&instante_iso(ahora_ms)), texto(id)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// Borra una sesión.
pub async fn borrar(bd: &D1Database, id: &str) -> Resultado<()> {
    sentencia(bd, "DELETE FROM sesiones WHERE id = ?", &[texto(id)])?
        .run()
        .await
        .map_err(error_bd)?;
    Ok(())
}

/// Sentencia que borra todas las sesiones del usuario, también las confiables.
pub fn borrar_todas(bd: &D1Database, usuario_id: i64) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        "DELETE FROM sesiones WHERE usuario_id = ?",
        &[entero(usuario_id)],
    )
}
