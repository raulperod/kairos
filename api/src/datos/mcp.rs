//! Conexiones del servidor MCP remoto (solo wasm32): solicitudes de autorización, conexiones
//! de apps de IA, registro de accesos y contadores de uso.
//!
//! Nada de aquí guarda títulos, notas ni comentarios de las actividades.

use super::{
    entero, entero_o_nulo, error_bd, filas_cambiadas, lote, sentencia, texto, texto_o_nulo,
};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use serde::Deserialize;
use worker::{D1Database, D1PreparedStatement, console_error};

/// Fila de `conexiones_mcp`.
#[derive(Debug, Clone, Deserialize)]
pub struct Conexion {
    pub id: i64,
    pub usuario_id: i64,
    pub cliente_id: String,
    pub cliente_nombre: String,
    pub redirect_uri: String,
    /// Scopes concedidos, separados por espacio.
    pub scopes: String,
    pub grant_id: Option<String>,
    pub autorizada_en: String,
    pub ultimo_uso_en: Option<String>,
    pub revocada_en: Option<String>,
}

/// Fila de `solicitudes_mcp`.
#[derive(Debug, Clone, Deserialize)]
pub struct Solicitud {
    pub id: String,
    pub cliente_id: String,
    pub cliente_nombre: String,
    pub redirect_uri: String,
    pub scopes_pedidos: String,
    /// El `AuthRequest` del proveedor OAuth, serializado.
    pub peticion: String,
    pub creada_en: String,
    pub expira_en: String,
    /// `pendiente`, `aprobada` o `rechazada`. Que el ticket ya se usó lo dice `usada_en`.
    pub estado: String,
    pub usuario_id: Option<i64>,
    pub scopes_concedidos: Option<String>,
    pub ticket_hash: Option<String>,
    pub conexion_id: Option<i64>,
    pub usada_en: Option<String>,
}

/// Una llamada de herramienta para la bitácora de accesos.
#[derive(Debug)]
pub struct Acceso<'a> {
    pub usuario_id: i64,
    pub conexion_id: i64,
    pub herramienta: &'a str,
    pub serie_id: Option<i64>,
    /// Fecha local `YYYY-MM-DD` que la llamada consultó o tocó.
    pub fecha: Option<&'a str>,
    /// `ok`, `rechazado`, `limite` o `error`.
    pub resultado: &'a str,
    pub ahora_ms: i64,
}

/// Lo que deja una aprobación que sí se aplicó.
#[derive(Debug)]
pub struct Aprobacion {
    /// Id de la conexión nueva.
    pub conexion_id: i64,
    /// La conexión vigente de la misma app que esta aprobación revocó, si la había.
    pub anterior: Option<Conexion>,
}

const COLUMNAS_CONEXION: &str = "id, usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes, \
                                 grant_id, autorizada_en, ultimo_uso_en, revocada_en";

#[derive(Deserialize)]
struct FilaId {
    id: i64,
}

#[derive(Deserialize)]
struct FilaCuenta {
    cuenta: i64,
}

/// Conexión por id (vigente o revocada).
pub async fn conexion_por_id(bd: &D1Database, id: i64) -> Resultado<Option<Conexion>> {
    sentencia(
        bd,
        &format!("SELECT {COLUMNAS_CONEXION} FROM conexiones_mcp WHERE id = ?"),
        &[entero(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}

/// Conexiones sin revocar del usuario, de la más reciente a la más antigua.
pub async fn conexiones_vigentes(bd: &D1Database, usuario_id: i64) -> Resultado<Vec<Conexion>> {
    let resultado = sentencia(
        bd,
        &format!(
            "SELECT {COLUMNAS_CONEXION} FROM conexiones_mcp \
             WHERE usuario_id = ? AND revocada_en IS NULL ORDER BY autorizada_en DESC, id DESC"
        ),
        &[entero(usuario_id)],
    )?
    .all()
    .await
    .map_err(error_bd)?;
    resultado.results().map_err(error_bd)
}

/// Suma una llamada de `tipo` (`lectura` o `escritura`) al contador del día UTC `dia`, tanto de
/// la app (`conexion_id`) como del usuario entero (`conexion_id` 0), en un solo lote atómico.
/// Devuelve las cuentas (de la app, del usuario) ya con esta llamada incluida.
pub async fn sumar_uso(
    bd: &D1Database,
    usuario_id: i64,
    conexion_id: i64,
    tipo: &str,
    dia: &str,
) -> Resultado<(i64, i64)> {
    const SUMAR: &str = "INSERT INTO limites_mcp (usuario_id, conexion_id, tipo, dia, cuenta) \
                         VALUES (?, ?, ?, ?, 1) \
                         ON CONFLICT (usuario_id, conexion_id, tipo, dia) \
                         DO UPDATE SET cuenta = cuenta + 1 RETURNING cuenta";
    let por_conexion = |id: i64| {
        sentencia(
            bd,
            SUMAR,
            &[entero(usuario_id), entero(id), texto(tipo), texto(dia)],
        )
    };
    let resultados = lote(bd, vec![por_conexion(conexion_id)?, por_conexion(0)?]).await?;
    let cuenta = |posicion: usize| -> Resultado<i64> {
        let filas: Vec<FilaCuenta> = resultados
            .get(posicion)
            .ok_or_else(|| ErrorApi::Interno("D1 no devolvió los contadores del MCP".to_string()))?
            .results()
            .map_err(error_bd)?;
        filas
            .first()
            .map(|f| f.cuenta)
            .ok_or_else(|| ErrorApi::Interno("D1 no devolvió el contador del MCP".to_string()))
    };
    Ok((cuenta(0)?, cuenta(1)?))
}

/// Anota una llamada de herramienta. Si no se puede escribir solo va a la bitácora del Worker:
/// la petición del usuario no debe fallar por esto.
pub async fn registrar_acceso(bd: &D1Database, acceso: &Acceso<'_>) {
    let escribir = async {
        sentencia(
            bd,
            "INSERT INTO accesos_mcp \
               (usuario_id, conexion_id, herramienta, serie_id, fecha, resultado, creado_en) \
             VALUES (?, ?, ?, ?, ?, ?, ?)",
            &[
                entero(acceso.usuario_id),
                entero(acceso.conexion_id),
                texto(acceso.herramienta),
                entero_o_nulo(acceso.serie_id),
                texto_o_nulo(acceso.fecha),
                texto(acceso.resultado),
                texto(&instante_iso(acceso.ahora_ms)),
            ],
        )?
        .run()
        .await
        .map_err(error_bd)?;
        Ok::<(), ErrorApi>(())
    };
    if let Err(error) = escribir.await {
        console_error!(
            "mcp: no se pudo registrar el acceso {}: {error:?}",
            acceso.herramienta
        );
    }
}

/// Marca el último uso de la conexión, solo si el anterior tiene más de 1 minuto (o no hay).
pub async fn marcar_uso(bd: &D1Database, conexion_id: i64, ahora_ms: i64) -> Resultado<()> {
    sentencia(
        bd,
        "UPDATE conexiones_mcp SET ultimo_uso_en = ?1 \
         WHERE id = ?2 AND (ultimo_uso_en IS NULL OR ultimo_uso_en < ?3)",
        &[
            texto(&instante_iso(ahora_ms)),
            entero(conexion_id),
            texto(&instante_iso(ahora_ms.saturating_sub(60_000))),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// Borra las solicitudes de autorización que vencieron antes de `antes_de` (instante ISO, ver
/// [`crate::auth::mcp::limite_poda_solicitudes`]). Devuelve cuántas borró.
pub async fn borrar_solicitudes_vencidas(bd: &D1Database, antes_de: &str) -> Resultado<usize> {
    let resultado = sentencia(
        bd,
        "DELETE FROM solicitudes_mcp WHERE expira_en < ?",
        &[texto(antes_de)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    filas_cambiadas(&resultado)
}

/// Borra las llamadas de `accesos_mcp` anteriores a `antes_de` (instante ISO, ver
/// [`crate::auth::mcp::limite_poda_accesos`]). Devuelve cuántas borró.
pub async fn borrar_accesos_viejos(bd: &D1Database, antes_de: &str) -> Resultado<usize> {
    let resultado = sentencia(
        bd,
        "DELETE FROM accesos_mcp WHERE creado_en < ?",
        &[texto(antes_de)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    filas_cambiadas(&resultado)
}

/// Borra los contadores de `limites_mcp` de días anteriores a `antes_del_dia` (`YYYY-MM-DD`,
/// ver [`crate::auth::mcp::limite_poda_limites`]). Devuelve cuántos borró.
pub async fn borrar_limites_viejos(bd: &D1Database, antes_del_dia: &str) -> Resultado<usize> {
    let resultado = sentencia(
        bd,
        "DELETE FROM limites_mcp WHERE dia < ?",
        &[texto(antes_del_dia)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    filas_cambiadas(&resultado)
}

/// Solicitud de autorización por id.
pub async fn solicitud(bd: &D1Database, id: &str) -> Resultado<Option<Solicitud>> {
    sentencia(
        bd,
        "SELECT id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, peticion, creada_en, \
                expira_en, estado, usuario_id, scopes_concedidos, ticket_hash, conexion_id, usada_en \
         FROM solicitudes_mcp WHERE id = ?",
        &[texto(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}

/// Condición de las sentencias que siguen a la aprobación en su lote: la solicitud `?1` quedó
/// aprobada por ESTA petición (su ticket `?2` es aleatorio y único) y aún no tiene conexión.
const APROBADA_AQUI: &str = "EXISTS (SELECT 1 FROM solicitudes_mcp \
     WHERE id = ?1 AND estado = 'aprobada' AND ticket_hash = ?2 AND conexion_id IS NULL)";

/// Rechaza la solicitud `id` con el hash del ticket, en una sola sentencia y solo si sigue
/// `pendiente` y no ha vencido (`ahora_ms`). Devuelve si el rechazo se aplicó.
pub async fn rechazar_solicitud(
    bd: &D1Database,
    id: &str,
    usuario_id: i64,
    ticket_hash: &str,
    ahora_ms: i64,
) -> Resultado<bool> {
    let resultado = sentencia(
        bd,
        "UPDATE solicitudes_mcp SET estado = 'rechazada', usuario_id = ?1, ticket_hash = ?2 \
         WHERE id = ?3 AND estado = 'pendiente' AND expira_en > ?4",
        &[
            entero(usuario_id),
            texto(ticket_hash),
            texto(id),
            texto(&instante_iso(ahora_ms)),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? > 0)
}

/// Aprueba la solicitud `id` (si sigue `pendiente` y sin vencer) con `scopes` y el hash del
/// ticket, solo si la sesión que decide sigue abierta (recuperar la cuenta la cierra), y en el
/// MISMO lote revoca la conexión vigente del usuario con esa app, crea la nueva
/// (con el cliente, nombre y redirección de la solicitud) y la enlaza a la solicitud.
///
/// La aprobación va primero y las otras tres solo surten efecto si fue esta petición la que
/// aprobó ([`APROBADA_AQUI`]): una decisión simultánea que pierde no toca nada (ni la conexión
/// vigente) y devuelve `None`. La conexión revocada sale del propio `UPDATE … RETURNING`.
pub async fn aprobar_solicitud(
    bd: &D1Database,
    id: &str,
    usuario_id: i64,
    sesion_id: &str,
    scopes: &str,
    ticket_hash: &str,
    ahora_ms: i64,
) -> Resultado<Option<Aprobacion>> {
    let ahora = instante_iso(ahora_ms);
    let aprobar = sentencia(
        bd,
        "UPDATE solicitudes_mcp SET estado = 'aprobada', usuario_id = ?3, \
           scopes_concedidos = ?4, ticket_hash = ?2 \
         WHERE id = ?1 AND estado = 'pendiente' AND expira_en > ?5 \
           AND EXISTS (SELECT 1 FROM sesiones WHERE id = ?6 AND usuario_id = ?3)",
        &[
            texto(id),
            texto(ticket_hash),
            entero(usuario_id),
            texto(scopes),
            texto(&ahora),
            texto(sesion_id),
        ],
    )?;
    let revocar_anterior = sentencia(
        bd,
        &format!(
            "UPDATE conexiones_mcp SET revocada_en = ?4 \
             WHERE usuario_id = ?3 AND revocada_en IS NULL \
               AND cliente_id = (SELECT cliente_id FROM solicitudes_mcp WHERE id = ?1) \
               AND {APROBADA_AQUI} \
             RETURNING {COLUMNAS_CONEXION}"
        ),
        &[
            texto(id),
            texto(ticket_hash),
            entero(usuario_id),
            texto(&ahora),
        ],
    )?;
    let crear = sentencia(
        bd,
        &format!(
            "INSERT INTO conexiones_mcp \
               (usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes, autorizada_en) \
             SELECT ?3, cliente_id, cliente_nombre, redirect_uri, ?4, ?5 \
             FROM solicitudes_mcp WHERE id = ?1 AND {APROBADA_AQUI} \
             RETURNING id"
        ),
        &[
            texto(id),
            texto(ticket_hash),
            entero(usuario_id),
            texto(scopes),
            texto(&ahora),
        ],
    )?;
    // La única vigente del usuario con esa app es la recién creada (índice único parcial).
    let enlazar = sentencia(
        bd,
        "UPDATE solicitudes_mcp SET conexion_id = \
           (SELECT c.id FROM conexiones_mcp c \
            WHERE c.usuario_id = ?3 AND c.cliente_id = solicitudes_mcp.cliente_id \
              AND c.revocada_en IS NULL) \
         WHERE id = ?1 AND estado = 'aprobada' AND ticket_hash = ?2 AND conexion_id IS NULL",
        &[texto(id), texto(ticket_hash), entero(usuario_id)],
    )?;
    let resultados = lote(bd, vec![aprobar, revocar_anterior, crear, enlazar]).await?;
    let filas = |posicion: usize| {
        resultados
            .get(posicion)
            .ok_or_else(|| ErrorApi::Interno("D1 no devolvió la aprobación completa".to_string()))
    };
    let creadas: Vec<FilaId> = filas(2)?.results().map_err(error_bd)?;
    let Some(nueva) = creadas.first() else {
        return Ok(None);
    };
    let revocadas: Vec<Conexion> = filas(1)?.results().map_err(error_bd)?;
    Ok(Some(Aprobacion {
        conexion_id: nueva.id,
        anterior: revocadas.into_iter().next(),
    }))
}

/// Sentencia que revoca todas las conexiones vigentes del usuario, para meterla en un lote.
pub fn revocar_todas(
    bd: &D1Database,
    usuario_id: i64,
    ahora_ms: i64,
) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        "UPDATE conexiones_mcp SET revocada_en = ? WHERE usuario_id = ? AND revocada_en IS NULL",
        &[texto(&instante_iso(ahora_ms)), entero(usuario_id)],
    )
}

/// Revoca la conexión `id` del usuario. Devuelve la conexión revocada, o `None` si no existe,
/// no es suya o ya estaba revocada.
pub async fn revocar(
    bd: &D1Database,
    id: i64,
    usuario_id: i64,
    ahora_ms: i64,
) -> Resultado<Option<Conexion>> {
    sentencia(
        bd,
        &format!(
            "UPDATE conexiones_mcp SET revocada_en = ? \
             WHERE id = ? AND usuario_id = ? AND revocada_en IS NULL RETURNING {COLUMNAS_CONEXION}"
        ),
        &[
            texto(&instante_iso(ahora_ms)),
            entero(id),
            entero(usuario_id),
        ],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}
