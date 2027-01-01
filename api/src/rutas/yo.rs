//! `GET /api/yo`, `POST /api/yo/contrasena`, `POST /api/yo/totp` y `DELETE /api/yo/totp`.

use super::conexiones;
use super::guardia::{Contexto, roles_totp_obligatorio, zona_horaria};
use super::sesion::{anotar_fallo, factor_correcto, usar_codigo_totp};
use super::{DatosRuta, clave_totp, contexto, json_ok, leer_cuerpo};
use crate::auth::sesion as reglas;
use crate::auth::{cifrado, contrasena, recuperacion, totp};
use crate::datos::usuarios::{self, Reserva, Usuario};
use crate::datos::{self, auditoria, equipos};
use crate::entrada::{texto_opcional, texto_requerido};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use crate::reloj;
use serde_json::{Value, json};
use worker::{D1Database, Env, Request, Response, RouteContext, console_error};

/// Emisor que muestra la aplicación autenticadora.
const EMISOR_TOTP: &str = "Kairos";
/// Bytes aleatorios para los 10 códigos de recuperación (8 por código).
const BYTES_RECUPERACION: usize = 80;

/// Cuerpo de `GET /api/yo` (también lo devuelven el inicio de sesión y los cambios de cuenta).
/// El nombre del equipo se consulta solo aquí, al armar este cuerpo: no en cada petición.
/// `confiable_expira_en` es el `expira_en` de la sesión de la petición si es de confianza:
/// `sesion_confiable_hasta` es su fecha local (`AAAA-MM-DD`), o `null`. `url_mcp` es la dirección
/// del servidor MCP de esta instalación (`<URL_MCP>/mcp`), o `null` si no tiene.
pub async fn cuerpo(
    bd: &D1Database,
    usuario: &Usuario,
    env: &Env,
    confiable_expira_en: Option<&str>,
) -> Resultado<Value> {
    let rol = rol_de(usuario)?;
    let sesion_confiable_hasta = match confiable_expira_en {
        Some(expira_en) => Some(reloj::fecha_local(expira_en, &zona_horaria(env)?)?.to_string()),
        None => None,
    };
    let equipo_nombre = match usuario.equipo_id {
        Some(id) => equipos::nombre(bd, id).await?,
        None => None,
    };
    Ok(json!({
        "id": usuario.id,
        "nombre": usuario.nombre,
        "correo": usuario.correo,
        "rol": rol.como_texto(),
        "equipo_id": usuario.equipo_id,
        "equipo_nombre": equipo_nombre,
        "debe_cambiar_contrasena": usuario.debe_cambiar_contrasena != 0,
        "totp_activo": usuario.totp_activo == 1,
        "totp_requerido": reglas::totp_requerido(rol, &roles_totp_obligatorio(env)),
        "sesion_confiable_hasta": sesion_confiable_hasta,
        "url_mcp": conexiones::direccion_del_servidor(env),
    }))
}

/// `GET /api/yo`.
pub async fn ver(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuario_actual(&bd, contexto).await?;
    json_ok(
        &cuerpo(
            &bd,
            &usuario,
            &ctx.env,
            contexto.confiable_expira_en.as_deref(),
        )
        .await?,
    )
}

/// `POST /api/yo/contrasena` `{actual, nueva}`: cierra las demás sesiones del usuario y
/// desconecta sus apps de IA. 401 si la contraseña cambió mientras se comprobaba.
pub async fn cambiar_contrasena(
    mut req: Request,
    ctx: RouteContext<DatosRuta>,
) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let datos_json = leer_cuerpo(&mut req).await?;
    let actual = texto_requerido(&datos_json, "actual")?;
    let nueva = texto_requerido(&datos_json, "nueva")?;
    contrasena::validar_nueva(nueva).map_err(|error| en_campo(error, "nueva"))?;
    if nueva == actual {
        return Err(validacion(
            "La nueva contraseña debe ser distinta de la actual",
            "nueva",
        ));
    }
    let bd = datos::bd(&ctx.env)?;
    let mut usuario = usuario_actual(&bd, contexto).await?;
    // Más de 256 caracteres cuenta como incorrecta sin llegar a Argon2.
    let comprobar = async || {
        let correcta = reglas::contrasena_admisible(actual)
            && contrasena::verificar(actual, &usuario.hash_contrasena);
        Ok(correcta.then_some(()).ok_or_else(|| {
            let error = validacion("La contraseña actual no es correcta", "actual");
            ("contrasena_actual", error)
        }))
    };
    let reserva = comprobar_o_fallar(&bd, &usuario, contexto, comprobar).await?;

    let hash = contrasena::hashear(nueva, &datos::aleatorio::<16>()?)?;
    let conectadas = conexiones::vigentes(&bd, usuario.id).await?;
    let cambiada = usuarios::cambiar_contrasena(
        &bd,
        usuario.id,
        &usuario.hash_contrasena,
        &hash,
        &contexto.sesion_id,
        contexto.ahora_ms,
    )
    .await?;
    if !cambiada {
        return Err(ErrorApi::NoAutenticado);
    }
    if usuario.totp_activo == 1 {
        // Solo este intento: los códigos fallidos de antes siguen contando.
        // La contraseña ya cambió: si esto falla, se anota y el cambio sigue.
        if let Err(error) = usuarios::devolver_intento(&bd, usuario.id, &reserva).await {
            console_error!("contraseña: no se pudo devolver el intento: {error:?}");
        }
    }
    conexiones::borrar_grants(&ctx.env, &conectadas).await;
    auditoria::anotar_usuario(
        &bd,
        usuario.id,
        "contrasena.cambio",
        "{}",
        contexto.ahora_ms,
    )
    .await;
    usuario.debe_cambiar_contrasena = 0;
    json_ok(
        &cuerpo(
            &bd,
            &usuario,
            &ctx.env,
            contexto.confiable_expira_en.as_deref(),
        )
        .await?,
    )
}

/// `POST /api/yo/totp`: sin código genera un secreto pendiente y devuelve `{uri}`; con
/// `{codigo, contrasena}` lo confirma, activa TOTP y devuelve una sola vez los códigos de
/// recuperación. La contraseña impide que quien robe una sesión abierta active su propio
/// TOTP y deje fuera al dueño de la cuenta. Al activarlo se cierran las demás sesiones.
pub async fn activar_totp(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let datos_json = leer_cuerpo(&mut req).await?;
    let codigo = texto_opcional(&datos_json, "codigo")?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuario_actual(&bd, contexto).await?;
    if usuario.totp_activo == 1 {
        return Err(ErrorApi::Conflicto);
    }
    let clave = clave_totp(&ctx.env)?;

    let Some(codigo) = codigo else {
        let secreto = datos::aleatorio::<{ totp::LONGITUD_SECRETO }>()?;
        let nonce = datos::aleatorio::<{ cifrado::LONGITUD_NONCE }>()?;
        let cifrado_nuevo = cifrado::cifrar(&clave, &nonce, &secreto)?;
        if !usuarios::guardar_totp_pendiente(&bd, usuario.id, &cifrado_nuevo).await? {
            return Err(ErrorApi::Conflicto); // Se activó mientras tanto.
        }
        return json_ok(&json!({ "uri": totp::uri(&secreto, &usuario.correo, EMISOR_TOTP) }));
    };

    let codigo = codigo.trim();
    if codigo.is_empty() {
        return Err(validacion("Ingresa tu código de verificación", "codigo"));
    }
    let recibida = texto_requerido(&datos_json, "contrasena")?;
    let Some(pendiente) = usuario.totp_secreto_cifrado.as_deref() else {
        return Err(validacion("Primero genera el código QR", "codigo"));
    };
    let secreto = cifrado::descifrar(&clave, pendiente)?;
    // Un solo intento reservado cubre las dos comprobaciones; la contraseña va primero. El
    // código, si vale, queda usado: no sirve otra vez (ni para entrar).
    let comprobar = async || {
        if !(reglas::contrasena_admisible(recibida)
            && contrasena::verificar(recibida, &usuario.hash_contrasena))
        {
            let error = validacion("La contraseña no es correcta", "contrasena");
            return Ok(Err(("contrasena", error)));
        }
        if !usar_codigo_totp(&bd, usuario.id, &secreto, codigo, contexto.ahora_ms).await? {
            return Ok(Err((
                "codigo_totp",
                validacion("El código no es correcto", "codigo"),
            )));
        }
        Ok(Ok(()))
    };
    comprobar_o_fallar(&bd, &usuario, contexto, comprobar).await?;

    // Se activa solo si el secreto guardado sigue siendo el que se verificó; los códigos
    // se devuelven solo si esta petición fue la que lo activó.
    let marca = cifrado::cifrar(
        &clave,
        &datos::aleatorio::<{ cifrado::LONGITUD_NONCE }>()?,
        &secreto,
    )?;
    let codigos = recuperacion::generar(&datos::aleatorio::<BYTES_RECUPERACION>()?);
    let hashes: Vec<String> = codigos.iter().map(|c| recuperacion::hash(c)).collect();
    let activado = usuarios::activar_totp(
        &bd,
        usuario.id,
        &usuario.hash_contrasena,
        pendiente,
        &marca,
        &hashes,
        &contexto.sesion_id,
    )
    .await?;
    if !activado {
        return Err(ErrorApi::Conflicto);
    }
    auditoria::anotar_usuario(&bd, usuario.id, "totp.activar", "{}", contexto.ahora_ms).await;
    json_ok(&json!({ "codigos_recuperacion": codigos }))
}

/// `DELETE /api/yo/totp` `{contrasena}`: 403 si su rol lo tiene obligatorio.
pub async fn desactivar_totp(
    mut req: Request,
    ctx: RouteContext<DatosRuta>,
) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    if reglas::totp_requerido(contexto.actor.rol, &roles_totp_obligatorio(&ctx.env)) {
        return Err(ErrorApi::SinPermiso);
    }
    let datos_json = leer_cuerpo(&mut req).await?;
    let recibida = texto_requerido(&datos_json, "contrasena")?;
    let bd = datos::bd(&ctx.env)?;
    let mut usuario = usuario_actual(&bd, contexto).await?;
    let comprobar = async || {
        let correcta = reglas::contrasena_admisible(recibida)
            && contrasena::verificar(recibida, &usuario.hash_contrasena);
        Ok(correcta.then_some(()).ok_or_else(|| {
            let error = validacion("La contraseña no es correcta", "contrasena");
            ("contrasena", error)
        }))
    };
    comprobar_o_fallar(&bd, &usuario, contexto, comprobar).await?;

    if !usuarios::desactivar_totp(&bd, usuario.id, &usuario.hash_contrasena).await? {
        return Err(ErrorApi::NoAutenticado);
    }
    auditoria::anotar_usuario(&bd, usuario.id, "totp.desactivar", "{}", contexto.ahora_ms).await;
    usuario.totp_activo = 0;
    usuario.totp_secreto_cifrado = None;
    json_ok(
        &cuerpo(
            &bd,
            &usuario,
            &ctx.env,
            contexto.confiable_expira_en.as_deref(),
        )
        .await?,
    )
}

/// Comprobación con las mismas reglas de bloqueo que el inicio de sesión: el intento se
/// reserva antes de comprobar (bloqueada → 423 sin comprobar). `comprobar` devuelve, si
/// falla, el motivo que se audita y el error para el cliente; el intento ya quedó contado.
/// Es asíncrona porque aceptar un código TOTP lo registra en la base (anti-replay); un error
/// de la base (el `Resultado` de fuera) sale tal cual, sin contarse como fallo.
/// Si pasa, devuelve la reserva: quien llama reinicia el contador al guardar el éxito, en la
/// misma sentencia que el cambio, o devuelve solo este intento. También la usa el consentimiento del MCP para el código TOTP (`conexiones`).
pub(super) async fn comprobar_o_fallar(
    bd: &D1Database,
    usuario: &Usuario,
    contexto: &Contexto,
    comprobar: impl AsyncFnOnce() -> Resultado<Result<(), (&'static str, ErrorApi)>>,
) -> Resultado<Reserva> {
    let ahora_ms = contexto.ahora_ms;
    let Some(reserva) = usuarios::reservar_intento(bd, usuario.id, ahora_ms).await? else {
        return Err(ErrorApi::Bloqueado);
    };
    match comprobar().await? {
        Ok(()) => Ok(reserva),
        Err((motivo, error)) => {
            anotar_fallo(bd, usuario.id, motivo, reserva, ahora_ms).await;
            Err(error)
        }
    }
}

/// Comprueba que quien pide es el dueño de la cuenta de la sesión: `contrasena` y, con TOTP
/// activo, `codigo` (de la aplicación o de recuperación), con las reglas de
/// [`comprobar_o_fallar`]. Sin código, 422 sin contar como intento.
pub(super) async fn confirmar_identidad(
    bd: &D1Database,
    env: &Env,
    contexto: &Contexto,
    datos_json: &Value,
) -> Resultado<()> {
    let recibida = texto_requerido(datos_json, "contrasena")?;
    let codigo = texto_opcional(datos_json, "codigo")?;
    let usuario = usuario_actual(bd, contexto).await?;
    let factor = match codigo.and_then(reglas::factor_de) {
        Some(factor) => Some(factor),
        None if usuario.totp_activo == 0 => None,
        None => {
            exigir_sin_bloqueo(&usuario, contexto.ahora_ms)?;
            return Err(validacion("Ingresa tu código de verificación", "codigo"));
        }
    }
    .filter(|_| usuario.totp_activo == 1);
    let comprobar = async || {
        if !(reglas::contrasena_admisible(recibida)
            && contrasena::verificar(recibida, &usuario.hash_contrasena))
        {
            let error = validacion("La contraseña no es correcta", "contrasena");
            return Ok(Err(("contrasena", error)));
        }
        if let Some(factor) = factor
            && !factor_correcto(bd, env, &usuario, factor, contexto.ahora_ms).await?
        {
            let error = validacion("El código no es correcto", "codigo");
            return Ok(Err(("codigo", error)));
        }
        Ok(Ok(()))
    };
    comprobar_o_fallar(bd, &usuario, contexto, comprobar).await?;
    Ok(())
}

/// 423 si la cuenta tiene un bloqueo vigente, con el mismo criterio que `comprobar_o_fallar`.
/// Sirve para responder el bloqueo antes de un error de validación que no cuenta como intento
/// (p. ej. el código vacío del respaldo): sin esto, la cuenta bloqueada recibiría un 422.
pub(super) fn exigir_sin_bloqueo(usuario: &Usuario, ahora_ms: i64) -> Resultado<()> {
    if crate::cuentas::bloqueado_ahora(usuario.bloqueado_hasta.as_deref(), ahora_ms) {
        Err(ErrorApi::Bloqueado)
    } else {
        Ok(())
    }
}

/// Fila del usuario de la sesión (ya se comprobó que existe y está activo).
async fn usuario_actual(bd: &D1Database, contexto: &Contexto) -> Resultado<Usuario> {
    usuarios::por_id(bd, contexto.actor.id)
        .await?
        .ok_or(ErrorApi::NoAutenticado)
}

fn rol_de(usuario: &Usuario) -> Resultado<Rol> {
    Rol::desde_texto(&usuario.rol)
        .ok_or_else(|| ErrorApi::Interno(format!("rol desconocido del usuario {}", usuario.id)))
}

fn validacion(mensaje: &str, campo: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some(campo.to_string()),
    }
}

/// Cambia el campo de un error de validación (p. ej. `contrasena` → `nueva`).
fn en_campo(error: ErrorApi, campo: &str) -> ErrorApi {
    match error {
        ErrorApi::Validacion { mensaje, .. } => ErrorApi::Validacion {
            mensaje,
            campo: Some(campo.to_string()),
        },
        otro => otro,
    }
}
