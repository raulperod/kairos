//! Suscripciones de Web Push de cada persona (una por equipo) e inicialización de sus
//! interruptores de notificación (solo wasm32).

use super::{entero, error_bd, filas_cambiadas, lote, sentencia, texto};
use crate::avisos::preferencias::Preferencias;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use chrono::Timelike;
use serde::Deserialize;
use worker::{D1Database, D1PreparedStatement};

pub use crate::push::endpoints::endpoint_permitido;
use crate::push::endpoints::normalizar;

/// Un equipo (navegador) suscrito a Web Push.
#[derive(Debug, Clone, Deserialize)]
pub struct Suscripcion {
    pub id: i64,
    pub usuario_id: i64,
    pub endpoint: String,
    pub p256dh: String,
    pub auth: String,
}

#[derive(Deserialize)]
struct FilaRol {
    rol: String,
}

#[derive(Deserialize)]
struct Cuenta {
    n: i64,
}

/// Equipos con notificaciones por cuenta: la pasada les manda uno por uno y la comparten todas las
/// personas.
pub const MAXIMO_EQUIPOS: i64 = 10;

/// Suscribe el equipo `endpoint` a `usuario_id`, en un solo lote:
/// - sin fila en `preferencias_avisos`, la crea con los valores de correo por defecto de su rol;
/// - si los cuatro `*_push` siguen en `NULL` (la primera vez en la vida de la cuenta), los copia
///   de los de correo efectivos (un miembro, sin semanal); después nunca más;
/// - UPSERT por `endpoint` (normalizado, ver `push::endpoints::normalizar`): si ya era de otra
///   persona, pasa a esta (y la otra deja de recibir en ese equipo); si era de esta, solo se
///   renuevan las claves.
///
/// - si la cuenta pasa de [`MAXIMO_EQUIPOS`], se borran los que llevan más tiempo sin recibir nada
///   (nunca el de ahora).
///
/// Todo solo si la sesión `sesion_id` sigue abierta: un alta en camino no sobrevive a cerrar en
/// todos ni a recuperar la cuenta. Si ya no está, no cambia nada y devuelve `false`.
///
/// Quien llama ya comprobó `endpoint_permitido`.
pub async fn suscribir(
    bd: &D1Database,
    usuario_id: i64,
    sesion_id: &str,
    endpoint: &str,
    p256dh: &str,
    auth: &str,
    ahora_iso: &str,
) -> Resultado<bool> {
    let endpoint = normalizar(endpoint)
        .ok_or_else(|| ErrorApi::Interno("endpoint de suscripción sin normalizar".to_string()))?;
    let fila: Option<FilaRol> = sentencia(
        bd,
        "SELECT rol FROM usuarios WHERE id = ?1",
        &[entero(usuario_id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    let rol = fila
        .and_then(|f| Rol::desde_texto(&f.rol))
        .ok_or_else(|| ErrorApi::Interno(format!("rol desconocido del usuario {usuario_id}")))?;
    let defecto = Preferencias::por_defecto(rol);
    let bandera = |b: bool| entero(i64::from(b));
    let hora = format!(
        "{:02}:{:02}",
        defecto.resumen_hora.hour(),
        defecto.resumen_hora.minute()
    );
    let crear_preferencias = sentencia(
        bd,
        "INSERT INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora, \
                previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo) \
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 \
         WHERE EXISTS (SELECT 1 FROM sesiones WHERE id = ?8 AND usuario_id = ?1) \
         ON CONFLICT (usuario_id) DO NOTHING",
        &[
            entero(usuario_id),
            bandera(defecto.resumen_activo),
            texto(&hora),
            bandera(defecto.previo_activo),
            entero(i64::from(defecto.previo_minutos)),
            bandera(defecto.asignacion_activo),
            bandera(defecto.semanal_equipo_activo),
            texto(sesion_id),
        ],
    )?;
    let inicializar = sentencia(
        bd,
        "UPDATE preferencias_avisos SET \
                resumen_push = resumen_activo, \
                asignacion_push = asignacion_activo, \
                previo_push = previo_activo, \
                semanal_push = CASE WHEN ?2 = 1 THEN semanal_equipo_activo ELSE 0 END \
         WHERE usuario_id = ?1 AND resumen_push IS NULL AND asignacion_push IS NULL \
           AND previo_push IS NULL AND semanal_push IS NULL \
           AND EXISTS (SELECT 1 FROM sesiones WHERE id = ?3 AND usuario_id = ?1)",
        &[
            entero(usuario_id),
            bandera(rol != Rol::Miembro),
            texto(sesion_id),
        ],
    )?;
    // En el `SET` de SQLite, `suscripciones_push.usuario_id` es siempre el dueño anterior.
    let guardar = sentencia(
        bd,
        "INSERT INTO suscripciones_push (usuario_id, endpoint, p256dh, auth, creada_en) \
         SELECT ?1, ?2, ?3, ?4, ?5 \
         WHERE EXISTS (SELECT 1 FROM sesiones WHERE id = ?6 AND usuario_id = ?1) \
         ON CONFLICT (endpoint) DO UPDATE SET \
                usuario_id = excluded.usuario_id, \
                p256dh = excluded.p256dh, \
                auth = excluded.auth, \
                creada_en = CASE WHEN suscripciones_push.usuario_id = excluded.usuario_id \
                                 THEN suscripciones_push.creada_en ELSE excluded.creada_en END, \
                ultimo_envio_en = CASE WHEN suscripciones_push.usuario_id = excluded.usuario_id \
                                       THEN suscripciones_push.ultimo_envio_en ELSE NULL END",
        &[
            entero(usuario_id),
            texto(&endpoint),
            texto(p256dh),
            texto(auth),
            texto(ahora_iso),
            texto(sesion_id),
        ],
    )?;
    let recortar = sentencia(
        bd,
        "DELETE FROM suscripciones_push WHERE usuario_id = ?1 \
           AND EXISTS (SELECT 1 FROM sesiones WHERE id = ?3 AND usuario_id = ?1) \
           AND id NOT IN (SELECT id FROM suscripciones_push WHERE usuario_id = ?1 \
                          ORDER BY endpoint = ?2 DESC, \
                                   COALESCE(ultimo_envio_en, creada_en) DESC, id DESC \
                          LIMIT ?4)",
        &[
            entero(usuario_id),
            texto(&endpoint),
            texto(sesion_id),
            entero(MAXIMO_EQUIPOS),
        ],
    )?;
    let resultados = lote(bd, vec![crear_preferencias, inicializar, guardar, recortar]).await?;
    let alta = resultados
        .get(2)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(alta)? > 0)
}

/// Suscripciones de `usuario_id`, por id; a lo más [`MAXIMO_EQUIPOS`], las mismas que conserva [`suscribir`].
pub async fn de_usuario(bd: &D1Database, usuario_id: i64) -> Resultado<Vec<Suscripcion>> {
    sentencia(
        bd,
        "SELECT id, usuario_id, endpoint, p256dh, auth FROM \
           (SELECT * FROM suscripciones_push WHERE usuario_id = ?1 \
            ORDER BY COALESCE(ultimo_envio_en, creada_en) DESC, id DESC LIMIT ?2) \
         ORDER BY id",
        &[entero(usuario_id), entero(MAXIMO_EQUIPOS)],
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)
}

/// Cuántos equipos tiene suscritos `usuario_id`.
pub async fn contar(bd: &D1Database, usuario_id: i64) -> Resultado<u32> {
    let cuenta: Option<Cuenta> = sentencia(
        bd,
        "SELECT count(*) AS n FROM suscripciones_push WHERE usuario_id = ?1",
        &[entero(usuario_id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    let n = cuenta.map_or(0, |c| c.n);
    u32::try_from(n)
        .map_err(|_| ErrorApi::Interno(format!("cuenta de suscripciones inválida: {n}")))
}

/// Borra la suscripción `endpoint` (normalizado como al guardarlo) solo si es de `usuario_id`;
/// si es de otra persona o no existe, no hace nada.
pub async fn borrar_endpoint(bd: &D1Database, usuario_id: i64, endpoint: &str) -> Resultado<()> {
    let endpoint = normalizar(endpoint).unwrap_or_else(|| endpoint.to_string());
    sentencia(
        bd,
        "DELETE FROM suscripciones_push WHERE usuario_id = ?1 AND endpoint = ?2",
        &[entero(usuario_id), texto(&endpoint)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// `true` si `endpoint` (normalizado como al guardarlo) está suscrito y es de `usuario_id`. De
/// otra persona o inexistente, `false`: no revela de quién es. Solo lee.
pub async fn es_de(bd: &D1Database, usuario_id: i64, endpoint: &str) -> Resultado<bool> {
    let endpoint = normalizar(endpoint).unwrap_or_else(|| endpoint.to_string());
    let cuenta: Option<Cuenta> = sentencia(
        bd,
        "SELECT count(*) AS n FROM suscripciones_push WHERE usuario_id = ?1 AND endpoint = ?2",
        &[entero(usuario_id), texto(&endpoint)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(cuenta.is_some_and(|c| c.n > 0))
}

/// Sentencia que borra todas las suscripciones de `usuario_id`, para meterla en un lote.
pub fn borrar_de_usuario(bd: &D1Database, usuario_id: i64) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        "DELETE FROM suscripciones_push WHERE usuario_id = ?1",
        &[entero(usuario_id)],
    )
}

/// Borra la suscripción `id` (el servicio de push respondió que ya no existe).
pub async fn borrar_id(bd: &D1Database, id: i64) -> Resultado<()> {
    sentencia(
        bd,
        "DELETE FROM suscripciones_push WHERE id = ?1",
        &[entero(id)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// Anota en la suscripción `id` el último envío aceptado.
pub async fn marcar_envio(bd: &D1Database, id: i64, ahora_iso: &str) -> Resultado<()> {
    sentencia(
        bd,
        "UPDATE suscripciones_push SET ultimo_envio_en = ?2 WHERE id = ?1",
        &[entero(id), texto(ahora_iso)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}
