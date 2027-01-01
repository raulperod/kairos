//! `POST /api/sesion` (inicio de sesión), `DELETE /api/sesion` (cierre) y
//! `DELETE /api/sesiones` (cierre en todos los dispositivos).

use super::{
    DatosRuta, clave_totp, con_cookie, contexto, correo_autenticado, guardia, json_ok, leer_cuerpo,
    sin_contenido, yo,
};
use crate::auth::bloqueo::vence_bloqueo;
use crate::auth::sesion::{self as reglas, Intento, SegundoFactor};
use crate::auth::{cifrado, contrasena, recuperacion, totp};
use crate::datos::usuarios::{self, Reserva, Usuario};
use crate::datos::{self, auditoria, notificaciones, sesiones};
use crate::entrada::{booleano_opcional, texto_opcional, texto_requerido};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use serde_json::{Value, json};
use worker::{D1Database, Env, Request, Response, RouteContext, console_error, console_log};

/// Mensaje cuando la cuenta tiene TOTP activo y no llegó el código.
const MENSAJE_FALTA_CODIGO: &str = "Ingresa tu código de verificación";

/// `POST /api/sesion` `{correo, contrasena, codigo?, confiar?}`. Con `confiar: true` la sesión
/// es de confianza: no vence por inactividad.
///
/// El 401 es idéntico si el correo no es el de Access, si la cuenta no existe o está
/// desactivada, y si la contraseña o el código son incorrectos.
pub async fn iniciar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let correo_access = correo_autenticado(&ctx)?.to_string();
    let ahora_ms = guardia::ahora_ms(&req, &ctx.env);
    let cuerpo = leer_cuerpo(&mut req).await?;
    let correo = texto_requerido(&cuerpo, "correo")?.trim().to_lowercase();
    let contrasena_recibida = texto_requerido(&cuerpo, "contrasena")?;
    let codigo = texto_opcional(&cuerpo, "codigo")?;
    // Antes de reservar el intento: un `confiar` mal formado no cuenta como fallo.
    let confiar = booleano_opcional(&cuerpo, "confiar")?.unwrap_or(false);
    let bd = datos::bd(&ctx.env)?;
    if correo != correo_access {
        anotar_fallo_anonimo(
            &bd,
            None,
            "correo_distinto_de_access",
            &correo_access,
            ahora_ms,
        )
        .await;
        return Err(ErrorApi::CredencialesIncorrectas);
    }

    let usuario = usuarios::por_correo(&bd, &correo).await?;
    let usuario = match usuario {
        Some(usuario) if usuario.activo == 1 => usuario,
        otro => {
            // Sin cuenta que contar: nada se reserva.
            reglas::verificar_senuelo(contrasena_recibida, contrasena::verificar);
            let id = otro.as_ref().map(|u| u.id);
            let motivo = if id.is_some() {
                "cuenta_inactiva"
            } else {
                "cuenta_inexistente"
            };
            anotar_fallo_anonimo(&bd, id, motivo, &correo_access, ahora_ms).await;
            return Err(ErrorApi::CredencialesIncorrectas);
        }
    };

    // El intento se cuenta ANTES de verificar; solo el éxito completo reinicia el contador.
    let reserva = usuarios::reservar_intento(&bd, usuario.id, ahora_ms).await?;
    let intento = reglas::intentar(
        reserva.is_some(),
        &usuario.hash_contrasena,
        usuario.totp_activo == 1,
        contrasena_recibida,
        codigo,
        contrasena::verificar,
    );
    let segundo_factor = match (intento, reserva) {
        (Intento::Bloqueada, _) | (_, None) => return Err(ErrorApi::Bloqueado),
        (Intento::Fallo, Some(reserva)) => {
            anotar_fallo(&bd, usuario.id, "contrasena", reserva, ahora_ms).await;
            return Err(ErrorApi::CredencialesIncorrectas);
        }
        (Intento::FaltaCodigo, Some(reserva)) => {
            // Contraseña correcta: el intento reservado se devuelve (si nadie más tocó el
            // contador entre medias). Si no se pudo, queda contado, como cualquier fallo.
            let devuelto = match usuarios::devolver_intento(&bd, usuario.id, &reserva).await {
                Ok(devuelto) => devuelto,
                Err(error) => {
                    console_error!("sesion: no se pudo devolver el intento: {error:?}");
                    false
                }
            };
            let reserva = if devuelto {
                Reserva {
                    bloquea: false,
                    ..reserva
                }
            } else {
                reserva
            };
            anotar_fallo(&bd, usuario.id, "falta_codigo", reserva, ahora_ms).await;
            return Err(ErrorApi::Validacion {
                mensaje: MENSAJE_FALTA_CODIGO.to_string(),
                campo: Some("codigo".to_string()),
            });
        }
        (Intento::Codigo(factor), Some(reserva)) => {
            if !factor_correcto(&bd, &ctx.env, &usuario, factor, ahora_ms).await? {
                anotar_fallo(&bd, usuario.id, "codigo", reserva, ahora_ms).await;
                return Err(ErrorApi::CredencialesIncorrectas);
            }
            match factor {
                SegundoFactor::Recuperacion(_) => "recuperacion",
                SegundoFactor::Totp(_) => "totp",
            }
        }
        (Intento::Exito, Some(_)) => "ninguno",
    };

    // Éxito: intentos a cero, fuera las sesiones vencidas y una nueva, todo junto. El
    // reinicio y la sesión nueva solo se aplican si la cuenta sigue activa y con el hash que
    // se acaba de verificar: un restablecimiento o una desactivación que llegó mientras tanto
    // gana, y este inicio responde el mismo 401 sin `Set-Cookie`.
    let valor = reglas::valor_nuevo(&datos::aleatorio::<{ reglas::BYTES_VALOR }>()?);
    let sesion_id = reglas::id_desde_cookie(&valor);
    let hash = usuario.hash_contrasena.as_str();
    let resultados = datos::lote(
        &bd,
        vec![
            usuarios::reiniciar_intentos_si_hash(&bd, usuario.id, hash)?,
            sesiones::borrar_vencidas(&bd, usuario.id, ahora_ms)?,
            sesiones::crear(
                &bd,
                &sesion_id,
                usuario.id,
                hash,
                usuario.totp_activo,
                confiar,
                ahora_ms,
            )?,
        ],
    )
    .await?;
    let creada = match resultados.get(2) {
        Some(resultado) => datos::filas_cambiadas(resultado)? == 1,
        None => return Err(ErrorApi::Interno("lote sin resultados".to_string())),
    };
    if !creada {
        anotar_fallo_anonimo(
            &bd,
            Some(usuario.id),
            "cuenta_cambiada",
            &correo_access,
            ahora_ms,
        )
        .await;
        return Err(ErrorApi::CredencialesIncorrectas);
    }
    let mut detalle = json!({ "segundo_factor": segundo_factor });
    if confiar {
        detalle["confiable"] = json!(true);
    }
    auditoria::anotar_usuario(
        &bd,
        usuario.id,
        "sesion.inicio",
        &detalle.to_string(),
        ahora_ms,
    )
    .await;
    // El mismo `expira_en` que guardó `sesiones::crear` con este `ahora_ms`.
    let confiable_expira_en = confiar.then(|| reglas::expira_en(ahora_ms));
    let cuerpo = yo::cuerpo(&bd, &usuario, &ctx.env, confiable_expira_en.as_deref()).await?;
    con_cookie(json_ok(&cuerpo)?, &reglas::cookie(&valor))
}

/// `DELETE /api/sesion` `{endpoint?}`: borra la sesión y la cookie y, si viene el `endpoint`
/// de este equipo, su suscripción push (solo si es de la persona: la de otra no se toca). El
/// cuerpo es opcional; si no se puede leer, la sesión se cierra igual.
pub async fn cerrar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await.unwrap_or(Value::Null);
    let bd = datos::bd(&ctx.env)?;
    // Cerrar la sesión manda: si no se puede borrar la suscripción, se registra (sin el
    // `endpoint` ni datos de la persona) y la sesión se cierra igual.
    if let Some(endpoint) = cuerpo.get("endpoint").and_then(Value::as_str)
        && let Err(error) = notificaciones::borrar_endpoint(&bd, contexto.actor.id, endpoint).await
    {
        console_log!(
            "sesion: no se pudo borrar la suscripción de este equipo al cerrar sesión: {error:?}"
        );
    }
    sesiones::borrar(&bd, &contexto.sesion_id).await?;
    auditoria::anotar_usuario(
        &bd,
        contexto.actor.id,
        "sesion.cierre",
        "{}",
        contexto.ahora_ms,
    )
    .await;
    con_cookie(json_ok(&json!({ "ok": true }))?, &reglas::cookie_borrar())
}

/// `DELETE /api/sesiones`: borra todas las sesiones del usuario, la actual incluida, todas
/// sus suscripciones push (en el mismo lote) y la cookie. Responde 204.
pub async fn cerrar_todas(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let id = contexto.actor.id;
    datos::en_lote(
        &bd,
        vec![
            sesiones::borrar_todas(&bd, id)?,
            notificaciones::borrar_de_usuario(&bd, id)?,
        ],
    )
    .await?;
    auditoria::anotar_usuario(
        &bd,
        contexto.actor.id,
        "sesion.cierre_todas",
        "{}",
        contexto.ahora_ms,
    )
    .await;
    con_cookie(sin_contenido()?, &reglas::cookie_borrar())
}

/// Comprueba el segundo factor. Un código de recuperación válido queda marcado como usado.
pub async fn factor_correcto(
    bd: &D1Database,
    env: &Env,
    usuario: &Usuario,
    factor: SegundoFactor<'_>,
    ahora_ms: i64,
) -> Resultado<bool> {
    match factor {
        SegundoFactor::Recuperacion(codigo) => {
            let hash = recuperacion::hash(codigo);
            usuarios::usar_codigo_recuperacion(bd, usuario.id, &hash, &instante_iso(ahora_ms)).await
        }
        SegundoFactor::Totp(codigo) => {
            let cifrado_guardado = usuario.totp_secreto_cifrado.as_deref().ok_or_else(|| {
                ErrorApi::Interno(format!(
                    "usuario {} con TOTP activo sin secreto",
                    usuario.id
                ))
            })?;
            let secreto = cifrado::descifrar(&clave_totp(env)?, cifrado_guardado)?;
            usar_codigo_totp(bd, usuario.id, &secreto, codigo, ahora_ms).await
        }
    }
}

/// `true` si `codigo` es un código TOTP vigente de `secreto` (ver [`totp::verificar`]) que la
/// cuenta no ha usado: su paso queda registrado como el último aceptado, en una sentencia
/// condicionada ([`usuarios::usar_paso_totp`]). Un código repetido, o uno más viejo que el
/// último aceptado, vale lo mismo que uno incorrecto.
pub async fn usar_codigo_totp(
    bd: &D1Database,
    usuario_id: i64,
    secreto: &[u8],
    codigo: &str,
    ahora_ms: i64,
) -> Resultado<bool> {
    match totp::verificar(secreto, codigo, segundos(ahora_ms)) {
        Some(paso) => usuarios::usar_paso_totp(bd, usuario_id, paso).await,
        None => Ok(false),
    }
}

/// Audita un intento fallido ya contado (`sesion.fallo` y, si este bloqueó la cuenta,
/// `sesion.bloqueo`). `motivo` dice qué falló; nunca lleva lo que se escribió.
pub async fn anotar_fallo(
    bd: &D1Database,
    usuario_id: i64,
    motivo: &str,
    reserva: Reserva,
    ahora_ms: i64,
) {
    let detalle = json!({ "motivo": motivo }).to_string();
    auditoria::anotar_usuario(bd, usuario_id, "sesion.fallo", &detalle, ahora_ms).await;
    if reserva.bloquea {
        let detalle = json!({ "hasta": vence_bloqueo(ahora_ms) }).to_string();
        auditoria::anotar_usuario(bd, usuario_id, "sesion.bloqueo", &detalle, ahora_ms).await;
    }
}

/// `sesion.fallo` sin cuenta válida que contar (no existe, desactivada o correo ajeno).
async fn anotar_fallo_anonimo(
    bd: &D1Database,
    usuario_id: Option<i64>,
    motivo: &str,
    correo_access: &str,
    ahora_ms: i64,
) {
    let detalle = json!({ "motivo": motivo, "correo_access": correo_access }).to_string();
    auditoria::anotar(
        bd,
        usuario_id,
        "sesion.fallo",
        "usuario",
        usuario_id,
        &detalle,
        ahora_ms,
    )
    .await;
}

/// Segundos Unix para TOTP (un instante negativo cuenta como 0).
pub fn segundos(ahora_ms: i64) -> u64 {
    u64::try_from(ahora_ms / 1000).unwrap_or(0)
}
