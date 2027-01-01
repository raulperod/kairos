//! Cuentas vistas por el administrador (tabla `usuarios`, solo wasm32): alta, edición,
//! listado y restablecimiento de accesos. Nunca se leen aquí el hash ni el secreto TOTP.

use super::auditoria::{self, Registro};
use super::usuarios::reiniciar_intentos;
use super::{
    entero, entero_o_nulo, error_bd, filas_cambiadas, lote, sentencia, texto, texto_o_nulo,
};
use super::{notificaciones, sesiones};
use crate::cuentas::{CambiosUsuario, Cuenta, NuevoUsuario};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use chrono::NaiveDate;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Columnas de [`Cuenta`].
const COLUMNAS: &str = "id, equipo_id, nombre, correo, rol, debe_cambiar_contrasena, \
     totp_activo, bloqueado_hasta, activo, creado_en";

/// Todas las cuentas, por nombre (sin distinguir mayúsculas) y luego por id.
pub async fn listar(bd: &D1Database) -> Resultado<Vec<Cuenta>> {
    let sql = format!("SELECT {COLUMNAS} FROM usuarios ORDER BY nombre COLLATE NOCASE, id");
    sentencia(bd, &sql, &[])?
        .all()
        .await
        .map_err(error_bd)?
        .results()
        .map_err(error_bd)
}

/// Cuenta por id.
pub async fn por_id(bd: &D1Database, id: i64) -> Resultado<Option<Cuenta>> {
    let sql = format!("SELECT {COLUMNAS} FROM usuarios WHERE id = ?");
    sentencia(bd, &sql, &[entero(id)])?
        .first(None)
        .await
        .map_err(error_bd)
}

/// Crea la cuenta con `debe_cambiar_contrasena = 1`. `None` si ya existe una con ese correo:
/// lo decide el `UNIQUE` de la columna en la misma sentencia, así que dos altas simultáneas
/// no pueden crear dos cuentas.
///
/// La fila de auditoría (`registro`) va en el mismo lote y solo se inserta si el alta
/// ocurrió: la condición busca la cuenta con ese correo Y el hash recién calculado (con sal
/// aleatoria, único de esta petición), que es también de donde sale `entidad_id`. Con equipo,
/// en el mismo lote y con la misma condición abre su pertenencia `desde = hoy`.
pub async fn crear(
    bd: &D1Database,
    nuevo: &NuevoUsuario,
    hash: &str,
    hoy: NaiveDate,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<Option<Cuenta>> {
    const ESTA_CUENTA: &str = "FROM usuarios WHERE correo = ?6 AND hash_contrasena = ?7";
    let sql = format!(
        "INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, \
           debe_cambiar_contrasena, activo, creado_en) \
         VALUES (?, ?, ?, ?, ?, 1, 1, ?) \
         ON CONFLICT (correo) DO NOTHING RETURNING {COLUMNAS}"
    );
    let mut sentencias = vec![
        sentencia(
            bd,
            &sql,
            &[
                entero_o_nulo(nuevo.equipo_id),
                texto(&nuevo.nombre),
                texto(&nuevo.correo),
                texto(nuevo.rol.como_texto()),
                texto(hash),
                texto(&instante_iso(ahora_ms)),
            ],
        )?,
        auditoria::sentencia_si(
            bd,
            registro,
            &format!("(SELECT id {ESTA_CUENTA})"),
            &format!("EXISTS (SELECT 1 {ESTA_CUENTA})"),
            &[texto(&nuevo.correo), texto(hash)],
        )?,
    ];
    if let Some(equipo_id) = nuevo.equipo_id {
        sentencias.push(sentencia(
            bd,
            "INSERT INTO pertenencias (usuario_id, equipo_id, desde) \
             SELECT id, ?3, ?4 FROM usuarios WHERE correo = ?1 AND hash_contrasena = ?2",
            &[
                texto(&nuevo.correo),
                texto(hash),
                entero(equipo_id),
                texto(&hoy.to_string()),
            ],
        )?);
    }
    primera_cuenta(&lote(bd, sentencias).await?)
}

/// Aplica solo los campos presentes en `cambios`. `None` si la sentencia no cambió nada:
/// la cuenta no existe, o el resultado dejaría a un `jefe`/`miembro` sin equipo o al sistema
/// sin ningún administrador activo (comprobado en la misma sentencia, contra los valores del
/// momento, para que resista peticiones simultáneas). Al desactivar, en el mismo lote se
/// borran sus sesiones y sus suscripciones push y se revocan sus conexiones MCP: reactivarla no
/// las devuelve.
///
/// La auditoría va en el mismo lote, condicionada a que la cuenta tenga ya los valores
/// pedidos: si el `UPDATE` se rechazó, alguno de los campos pedidos conserva un valor distinto.
///
/// Si viene `equipo_id` y `cambia_equipo` (quien llama lo comparó con el leído antes), el historial de pertenencias cambia en el mismo
/// lote y solo si el `UPDATE` ocurrió: se cierra la abierta con `hasta = hoy − 1` y, si el
/// equipo nuevo no es `NULL`, se abre una con `desde = hoy`.
pub async fn editar(
    bd: &D1Database,
    id: i64,
    cambios: &CambiosUsuario,
    cambia_equipo: bool,
    hoy: NaiveDate,
    registro: &Registro<'_>,
) -> Resultado<Option<Cuenta>> {
    // ?1 nombre, ?2 rol, ?3 ¿viene equipo_id?, ?4 equipo_id, ?5 activo, ?6 id.
    // En el WHERE, `rol` y `activo` son los valores guardados (antes del cambio).
    const ROL_FINAL: &str = "COALESCE(?2, rol)";
    const EQUIPO_FINAL: &str = "(CASE WHEN ?3 = 1 THEN ?4 ELSE equipo_id END)";
    let sql = format!(
        "UPDATE usuarios SET nombre = COALESCE(?1, nombre), rol = {ROL_FINAL}, \
           equipo_id = {EQUIPO_FINAL}, activo = COALESCE(?5, activo) \
         WHERE id = ?6 \
           AND ({ROL_FINAL} = 'admin' OR {EQUIPO_FINAL} IS NOT NULL) \
           AND (({ROL_FINAL} = 'admin' AND COALESCE(?5, activo) = 1) \
                OR NOT (rol = 'admin' AND activo = 1) \
                OR EXISTS (SELECT 1 FROM usuarios AS otro \
                           WHERE otro.rol = 'admin' AND otro.activo = 1 AND otro.id <> ?6)) \
         RETURNING {COLUMNAS}"
    );
    let nombre = texto_o_nulo(cambios.nombre.as_deref());
    let rol = texto_o_nulo(cambios.rol.map(|r| r.como_texto()));
    let viene_equipo = entero(i64::from(cambios.equipo_id.is_some()));
    let equipo = entero_o_nulo(cambios.equipo_id.flatten());
    let activo = entero_o_nulo(cambios.activo.map(i64::from));
    let mut sentencias = Vec::new();
    // Solo si el equipo pedido es otro que el leído antes: enviar el mismo no toca las
    // pertenencias (ni abre una sin auditoría en una cuenta con datos inconsistentes).
    if let Some(equipo_nuevo) = cambios.equipo_id.filter(|_| cambia_equipo) {
        sentencias.extend(cambio_de_equipo(bd, id, equipo_nuevo, hoy)?);
    }
    // La primera sentencia del lote es el `UPDATE`: de ella sale la cuenta.
    sentencias.insert(
        0,
        sentencia(
            bd,
            &sql,
            &[
                nombre.clone(),
                rol.clone(),
                viene_equipo.clone(),
                equipo.clone(),
                activo.clone(),
                entero(id),
            ],
        )?,
    );
    sentencias.insert(
        1,
        // ?6 id, ?7 nombre, ?8 rol, ?9 ¿viene equipo_id?, ?10 equipo_id, ?11 activo.
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM usuarios WHERE id = ?6 \
               AND (?7 IS NULL OR nombre = ?7) AND (?8 IS NULL OR rol = ?8) \
               AND (?9 = 0 OR equipo_id IS ?10) AND (?11 IS NULL OR activo = ?11))",
            &[entero(id), nombre, rol, viene_equipo, equipo, activo],
        )?,
    );
    if cambios.activo == Some(false) {
        sentencias.push(sentencia(
            bd,
            "DELETE FROM sesiones WHERE usuario_id = ?1 \
             AND EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND activo = 0)",
            &[entero(id)],
        )?);
        sentencias.push(sentencia(
            bd,
            "DELETE FROM suscripciones_push WHERE usuario_id = ?1 \
             AND EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND activo = 0)",
            &[entero(id)],
        )?);
        sentencias.push(sentencia(
            bd,
            "UPDATE conexiones_mcp SET revocada_en = ?2 \
             WHERE usuario_id = ?1 AND revocada_en IS NULL \
               AND EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND activo = 0)",
            &[entero(id), texto(&instante_iso(registro.ahora_ms))],
        )?);
    }
    primera_cuenta(&lote(bd, sentencias).await?)
}

/// Sentencias que cambian el historial de pertenencias de `id` al pasar a `equipo_nuevo`;
/// van DESPUÉS del `UPDATE` de la cuenta en el mismo lote.
///
/// "El `UPDATE` ocurrió y cambió el equipo" se reconoce sin leer nada antes: la cuenta ya tiene
/// `equipo_nuevo` y la pertenencia abierta (si hay) es de otro equipo, o no hay abierta y el
/// equipo nuevo no es `NULL`. Si el `UPDATE` se rechazó, la cuenta conserva su equipo y su
/// pertenencia abierta es de ese equipo: nada cambia. Lo mismo si el equipo no cambió.
fn cambio_de_equipo(
    bd: &D1Database,
    id: i64,
    equipo_nuevo: Option<i64>,
    hoy: NaiveDate,
) -> Resultado<Vec<D1PreparedStatement>> {
    let ayer = hoy
        .pred_opt()
        .ok_or_else(|| ErrorApi::Interno("hoy sin día anterior".to_string()))?;
    let cuenta = [entero(id), entero_o_nulo(equipo_nuevo)];
    const YA_CAMBIO: &str = "EXISTS (SELECT 1 FROM usuarios WHERE id = ?1 AND equipo_id IS ?2)";
    let mut cerrar = cuenta.to_vec();
    cerrar.push(texto(&ayer.to_string()));
    let mut abrir = cuenta.to_vec();
    abrir.push(texto(&hoy.to_string()));
    Ok(vec![
        // ?1 id, ?2 equipo nuevo (o NULL), ?3 ayer: cierra la abierta si es de otro equipo.
        sentencia(
            bd,
            &format!(
                "UPDATE pertenencias SET hasta = ?3 \
                 WHERE usuario_id = ?1 AND hasta IS NULL AND equipo_id IS NOT ?2 AND {YA_CAMBIO}"
            ),
            &cerrar,
        )?,
        // ?1 id, ?2 equipo nuevo, ?3 hoy: abre la del equipo nuevo si no queda una abierta (la
        // de antes ya se cerró).
        sentencia(
            bd,
            &format!(
                "INSERT INTO pertenencias (usuario_id, equipo_id, desde) \
                 SELECT ?1, ?2, ?3 WHERE ?2 IS NOT NULL AND {YA_CAMBIO} \
                   AND NOT EXISTS (SELECT 1 FROM pertenencias \
                                   WHERE usuario_id = ?1 AND hasta IS NULL)"
            ),
            &abrir,
        )?,
    ])
}

/// Nueva contraseña temporal (`hash`) con cambio obligatorio; en el mismo lote cierra todas
/// sus sesiones, borra todas sus suscripciones push, revoca sus conexiones MCP, quita el bloqueo y audita (solo si la
/// cuenta quedó con ese hash). `false` si la cuenta no existe.
pub async fn restablecer_contrasena(
    bd: &D1Database,
    id: i64,
    hash: &str,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let cambios = vec![
        sentencia(
            bd,
            "UPDATE usuarios SET hash_contrasena = ?, debe_cambiar_contrasena = 1 WHERE id = ?",
            &[texto(hash), entero(id)],
        )?,
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM usuarios WHERE id = ?6 AND hash_contrasena = ?7)",
            &[entero(id), texto(hash)],
        )?,
        notificaciones::borrar_de_usuario(bd, id)?,
    ];
    restablecer(bd, id, cambios, registro.ahora_ms).await
}

/// Desactiva TOTP, borra el secreto y los códigos de recuperación; en el mismo lote cierra
/// todas sus sesiones, revoca sus conexiones MCP, quita el bloqueo y audita (solo si la cuenta existe: el `UPDATE` no
/// tiene otra condición). `false` si la cuenta no existe.
pub async fn restablecer_totp(
    bd: &D1Database,
    id: i64,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let cambios = vec![
        sentencia(
            bd,
            "UPDATE usuarios SET totp_activo = 0, totp_secreto_cifrado = NULL, \
             totp_ultimo_paso = NULL WHERE id = ?",
            &[entero(id)],
        )?,
        auditoria::sentencia_si(
            bd,
            registro,
            "?6",
            "EXISTS (SELECT 1 FROM usuarios WHERE id = ?6)",
            &[entero(id)],
        )?,
        sentencia(
            bd,
            "DELETE FROM codigos_recuperacion WHERE usuario_id = ?",
            &[entero(id)],
        )?,
    ];
    restablecer(bd, id, cambios, registro.ahora_ms).await
}

/// Ejecuta `cambios` (el primero es el `UPDATE` de la cuenta) junto con el reinicio de
/// intentos, el cierre de todas las sesiones y la revocación de sus apps de IA, en un solo lote.
async fn restablecer(
    bd: &D1Database,
    id: i64,
    mut cambios: Vec<D1PreparedStatement>,
    ahora_ms: i64,
) -> Resultado<bool> {
    cambios.push(reiniciar_intentos(bd, id)?);
    cambios.push(sesiones::borrar_todas(bd, id)?);
    cambios.push(super::mcp::revocar_todas(bd, id, ahora_ms)?);
    let resultados = lote(bd, cambios).await?;
    Ok(filas_cambiadas(primero(&resultados)?)? == 1)
}

/// Primera fila (si la hay) de la primera sentencia del lote.
fn primera_cuenta(resultados: &[D1Result]) -> Resultado<Option<Cuenta>> {
    let filas: Vec<Cuenta> = primero(resultados)?.results().map_err(error_bd)?;
    Ok(filas.into_iter().next())
}

fn primero(resultados: &[D1Result]) -> Resultado<&D1Result> {
    resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))
}
