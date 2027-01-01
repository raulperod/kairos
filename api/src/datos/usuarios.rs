//! Tabla `usuarios` y sus `codigos_recuperacion` (solo wasm32).

use super::{entero, error_bd, filas_cambiadas, lote, sentencia, texto, texto_o_nulo};
use crate::auth::bloqueo::{MAX_INTENTOS, antes_de_la_reserva, vence_bloqueo};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use serde::Deserialize;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Columnas que se leen de `usuarios`.
const COLUMNAS: &str = "id, equipo_id, nombre, correo, rol, hash_contrasena, \
     debe_cambiar_contrasena, totp_secreto_cifrado, totp_activo, intentos_fallidos, \
     bloqueado_hasta, activo";

/// Fila de `usuarios` (booleanos como 0/1, igual que en D1).
#[derive(Debug, Clone, Deserialize)]
pub struct Usuario {
    pub id: i64,
    pub equipo_id: Option<i64>,
    pub nombre: String,
    pub correo: String,
    pub rol: String,
    pub hash_contrasena: String,
    pub debe_cambiar_contrasena: i64,
    pub totp_secreto_cifrado: Option<String>,
    pub totp_activo: i64,
    pub intentos_fallidos: i64,
    pub bloqueado_hasta: Option<String>,
    pub activo: i64,
}

/// Usuario por correo exacto (los correos se guardan en minúsculas).
pub async fn por_correo(bd: &D1Database, correo: &str) -> Resultado<Option<Usuario>> {
    let sql = format!("SELECT {COLUMNAS} FROM usuarios WHERE correo = ?");
    sentencia(bd, &sql, &[texto(correo)])?
        .first(None)
        .await
        .map_err(error_bd)
}

/// Usuario por id.
pub async fn por_id(bd: &D1Database, id: i64) -> Resultado<Option<Usuario>> {
    let sql = format!("SELECT {COLUMNAS} FROM usuarios WHERE id = ?");
    sentencia(bd, &sql, &[entero(id)])?
        .first(None)
        .await
        .map_err(error_bd)
}

/// Un intento de inicio de sesión (o de comprobación de contraseña o código) ya contado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reserva {
    /// Este intento llegó a `MAX_INTENTOS` y dejó la cuenta bloqueada 15 minutos.
    pub bloquea: bool,
    /// `intentos_fallidos` y `bloqueado_hasta` tal como los dejó esta reserva (su `RETURNING`).
    pub intentos_fallidos: i64,
    pub bloqueado_hasta: Option<String>,
}

#[derive(Deserialize)]
struct IntentosFila {
    intentos_fallidos: i64,
    bloqueado_hasta: Option<String>,
}

/// Reserva un intento de forma atómica, ANTES de verificar nada: en una sola sentencia
/// suma uno al contador y, si llega a `MAX_INTENTOS`, lo pone a 0 y bloquea hasta
/// `ahora + 15 min`. `None` si la cuenta está bloqueada (no se cuenta nada).
///
/// Ninguna escritura de un fallo puede quitar un bloqueo vigente ni bajar el contador:
/// la sentencia no toca una cuenta bloqueada y solo pone `bloqueado_hasta` al bloquear.
/// Los instantes se comparan como texto `YYYY-MM-DDTHH:MM:SSZ` (orden = orden temporal).
pub async fn reservar_intento(
    bd: &D1Database,
    id: i64,
    ahora_ms: i64,
) -> Resultado<Option<Reserva>> {
    let fila: Option<IntentosFila> = sentencia(
        bd,
        "UPDATE usuarios SET \
           intentos_fallidos = CASE WHEN intentos_fallidos + 1 >= ?1 THEN 0 \
                                    ELSE intentos_fallidos + 1 END, \
           bloqueado_hasta = CASE WHEN intentos_fallidos + 1 >= ?1 THEN ?2 \
                                  ELSE bloqueado_hasta END \
         WHERE id = ?3 AND (bloqueado_hasta IS NULL OR bloqueado_hasta <= ?4) \
         RETURNING intentos_fallidos, bloqueado_hasta",
        &[
            entero(MAX_INTENTOS),
            texto(&vence_bloqueo(ahora_ms)),
            entero(id),
            texto(&instante_iso(ahora_ms)),
        ],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    // El contador vuelve a 0 únicamente en el intento que bloquea.
    Ok(fila.map(|f| Reserva {
        bloquea: f.intentos_fallidos == 0,
        intentos_fallidos: f.intentos_fallidos,
        bloqueado_hasta: f.bloqueado_hasta,
    }))
}

/// Deshace `reserva` (solo para "contraseña correcta, falta el código") con un
/// comparar-y-cambiar: vuelve la fila a como estaba antes de esa reserva únicamente si sigue
/// exactamente como la dejó (`intentos_fallidos` y `bloqueado_hasta` iguales a su
/// `RETURNING`). Si otra petición la cambió entre medias no toca nada (el intento queda
/// contado) y devuelve `false`.
pub async fn devolver_intento(bd: &D1Database, id: i64, reserva: &Reserva) -> Resultado<bool> {
    let (intentos, bloqueado_hasta) = antes_de_la_reserva(
        reserva.intentos_fallidos,
        reserva.bloqueado_hasta.as_deref(),
    );
    // `IS` compara también NULL con NULL.
    let resultado = sentencia(
        bd,
        "UPDATE usuarios SET intentos_fallidos = ?1, bloqueado_hasta = ?2          WHERE id = ?3 AND intentos_fallidos = ?4 AND bloqueado_hasta IS ?5",
        &[
            entero(intentos),
            texto_o_nulo(bloqueado_hasta.as_deref()),
            entero(id),
            entero(reserva.intentos_fallidos),
            texto_o_nulo(reserva.bloqueado_hasta.as_deref()),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}

/// Sentencia que pone los intentos fallidos a 0 y quita el bloqueo (solo tras un éxito).
pub fn reiniciar_intentos(bd: &D1Database, id: i64) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        "UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?",
        &[entero(id)],
    )
}

/// Como [`reiniciar_intentos`], pero solo si la cuenta sigue activa y con el hash que se
/// verificó (el inicio de sesión: no se reinicia el contador de una cuenta que cambió).
pub fn reiniciar_intentos_si_hash(
    bd: &D1Database,
    id: i64,
    hash_verificado: &str,
) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        "UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL \
         WHERE id = ? AND activo = 1 AND hash_contrasena = ?",
        &[entero(id), texto(hash_verificado)],
    )
}

/// Hash nuevo, sin cambio obligatorio pendiente, cierre de las demás sesiones y fuera todas sus
/// suscripciones push, la de este equipo incluida, y todas sus conexiones MCP (juntos). Sin TOTP
/// activo reinicia también los intentos; con él no: la contraseña sola no puede perdonar los
/// códigos fallidos (quien llama devuelve el intento de este cambio).
///
/// Solo si la cuenta sigue activa y con el `verificado` que esta petición comprobó: un
/// restablecimiento que llegó mientras tanto gana. Entonces no cambia nada y devuelve `false`.
pub async fn cambiar_contrasena(
    bd: &D1Database,
    id: i64,
    verificado: &str,
    hash: &str,
    sesion_actual: &str,
    ahora_ms: i64,
) -> Resultado<bool> {
    // El hash nuevo lleva una sal al azar: solo lo tiene la fila si fue esta petición.
    const SI_ES_ESTA: &str =
        "EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND hash_contrasena = ?2)";
    let resultados = lote(
        bd,
        vec![
            sentencia(
                bd,
                "UPDATE usuarios SET hash_contrasena = ?1, debe_cambiar_contrasena = 0, \
                   intentos_fallidos = CASE WHEN totp_activo = 1 THEN intentos_fallidos ELSE 0 END, \
                   bloqueado_hasta = CASE WHEN totp_activo = 1 THEN bloqueado_hasta END \
                 WHERE id = ?2 AND activo = 1 AND hash_contrasena = ?3",
                &[texto(hash), entero(id), texto(verificado)],
            )?,
            sentencia(
                bd,
                &format!("DELETE FROM sesiones WHERE usuario_id = ?1 AND id <> ?3 AND {SI_ES_ESTA}"),
                &[entero(id), texto(hash), texto(sesion_actual)],
            )?,
            sentencia(
                bd,
                &format!("DELETE FROM suscripciones_push WHERE usuario_id = ?1 AND {SI_ES_ESTA}"),
                &[entero(id), texto(hash)],
            )?,
            sentencia(
                bd,
                &format!(
                    "UPDATE conexiones_mcp SET revocada_en = ?3 \
                     WHERE usuario_id = ?1 AND revocada_en IS NULL AND {SI_ES_ESTA}"
                ),
                &[entero(id), texto(hash), texto(&instante_iso(ahora_ms))],
            )?,
        ],
    )
    .await?;
    primera_cambio(&resultados)
}

/// `true` si la primera sentencia del lote cambió exactamente una fila.
fn primera_cambio(resultados: &[D1Result]) -> Resultado<bool> {
    match resultados.first() {
        Some(primera) => Ok(filas_cambiadas(primera)? == 1),
        None => Err(ErrorApi::Interno("lote sin resultados".to_string())),
    }
}

/// Guarda un secreto TOTP pendiente de confirmar, solo si TOTP no está activo. El último paso
/// aceptado vuelve a NULL: era del secreto anterior y no debe rechazar el primer código del nuevo.
/// `false` si no cambió nada (otra petición lo activó mientras tanto).
pub async fn guardar_totp_pendiente(bd: &D1Database, id: i64, cifrado: &str) -> Resultado<bool> {
    let resultado = sentencia(
        bd,
        "UPDATE usuarios SET totp_secreto_cifrado = ?, totp_ultimo_paso = NULL \
         WHERE id = ? AND totp_activo = 0",
        &[texto(cifrado), entero(id)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}

/// Activa TOTP solo si sigue pendiente con el mismo secreto que se verificó (`verificado`,
/// el valor cifrado leído) y la contraseña es la que se comprobó (`hash_verificado`). En el mismo
/// lote reemplaza los códigos de recuperación por `hashes`, reinicia los intentos y cierra las
/// demás sesiones: se abrieron solo con la contraseña. `false` si no se activó (otra petición
/// cambió el secreto o la contraseña, o ya lo activó): entonces no se toca nada.
///
/// El secreto se guarda recifrado (`marca`, con un nonce nuevo): ese valor es único de esta
/// petición, y los borrados e inserciones del lote solo se aplican si la fila lo tiene.
pub async fn activar_totp(
    bd: &D1Database,
    id: i64,
    hash_verificado: &str,
    verificado: &str,
    marca: &str,
    hashes: &[String],
    sesion_actual: &str,
) -> Resultado<bool> {
    const SI_ES_ESTA: &str =
        "EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND totp_secreto_cifrado = ?2)";
    let mut sentencias = vec![
        sentencia(
            bd,
            "UPDATE usuarios SET totp_activo = 1, totp_secreto_cifrado = ?1, \
             intentos_fallidos = 0, bloqueado_hasta = NULL \
             WHERE id = ?2 AND activo = 1 AND totp_activo = 0 AND totp_secreto_cifrado = ?3 \
               AND hash_contrasena = ?4",
            &[
                texto(marca),
                entero(id),
                texto(verificado),
                texto(hash_verificado),
            ],
        )?,
        sentencia(
            bd,
            &format!("DELETE FROM sesiones WHERE usuario_id = ?1 AND id <> ?3 AND {SI_ES_ESTA}"),
            &[entero(id), texto(marca), texto(sesion_actual)],
        )?,
        sentencia(
            bd,
            &format!("DELETE FROM codigos_recuperacion WHERE usuario_id = ?1 AND {SI_ES_ESTA}"),
            &[entero(id), texto(marca)],
        )?,
    ];
    for hash in hashes {
        sentencias.push(sentencia(
            bd,
            &format!(
                "INSERT INTO codigos_recuperacion (usuario_id, hash_codigo) \
                 SELECT ?1, ?3 WHERE {SI_ES_ESTA}"
            ),
            &[entero(id), texto(marca), texto(hash)],
        )?);
    }
    primera_cambio(&lote(bd, sentencias).await?)
}

/// Desactiva TOTP, borra el secreto (y su último paso aceptado) y los códigos y reinicia los
/// intentos (juntos), solo si la cuenta sigue activa y con el `hash_verificado` que se comprobó;
/// si no, `false`.
pub async fn desactivar_totp(bd: &D1Database, id: i64, hash_verificado: &str) -> Resultado<bool> {
    let resultados = lote(
        bd,
        vec![
            sentencia(
                bd,
                "UPDATE usuarios SET totp_activo = 0, totp_secreto_cifrado = NULL, \
                 totp_ultimo_paso = NULL, intentos_fallidos = 0, bloqueado_hasta = NULL \
                 WHERE id = ? AND activo = 1 AND hash_contrasena = ?",
                &[entero(id), texto(hash_verificado)],
            )?,
            sentencia(
                bd,
                "DELETE FROM codigos_recuperacion WHERE usuario_id = ?1 \
                 AND EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND totp_activo = 0)",
                &[entero(id)],
            )?,
        ],
    )
    .await?;
    primera_cambio(&resultados)
}

/// Registra `paso` (el que acaba de verificar `auth::totp::verificar`) como el último paso
/// TOTP aceptado de la cuenta, solo si es mayor que el anterior.
///
/// La sentencia está condicionada: un código ya usado (o uno más viejo) no cambia nada, y de
/// dos peticiones simultáneas con el mismo código solo una lo registra. `true` solo si este
/// llamado lo registró, es decir, si el código vale.
pub async fn usar_paso_totp(bd: &D1Database, id: i64, paso: u64) -> Resultado<bool> {
    let paso = i64::try_from(paso)
        .map_err(|_| ErrorApi::Interno(format!("paso TOTP fuera de rango: {paso}")))?;
    let resultado = sentencia(
        bd,
        "UPDATE usuarios SET totp_ultimo_paso = ?1 \
         WHERE id = ?2 AND (totp_ultimo_paso IS NULL OR totp_ultimo_paso < ?1)",
        &[entero(paso), entero(id)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}

#[derive(Deserialize)]
struct IdFila {
    id: i64,
}

/// Marca como usado el código de recuperación con ese hash, si existe y no se usó.
///
/// La sentencia está condicionada (`usado_en IS NULL`): dos peticiones simultáneas con
/// el mismo código no pueden usarlo ambas. `true` solo si este llamado lo marcó.
pub async fn usar_codigo_recuperacion(
    bd: &D1Database,
    usuario_id: i64,
    hash: &str,
    ahora_iso: &str,
) -> Resultado<bool> {
    let fila: Option<IdFila> = sentencia(
        bd,
        "SELECT id FROM codigos_recuperacion \
         WHERE usuario_id = ? AND hash_codigo = ? AND usado_en IS NULL LIMIT 1",
        &[entero(usuario_id), texto(hash)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    let Some(fila) = fila else {
        return Ok(false);
    };
    let resultado = sentencia(
        bd,
        "UPDATE codigos_recuperacion SET usado_en = ? WHERE id = ? AND usado_en IS NULL",
        &[texto(ahora_iso), entero(fila.id)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}
