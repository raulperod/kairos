//! `GET /api/respaldo` → `{ultimo: {fecha, por_nombre} | null}` y `POST /api/respaldo`
//! `{contrasena, codigo_totp?}` → el archivo `.sql` con la copia completa de la base. Solo para el
//! rol admin.
//!
//! Bajarlo exige otra vez la contraseña y, si la cuenta tiene la verificación en dos pasos
//! activa, el código; un intento fallido cuenta para el bloqueo, como al iniciar sesión. Nada del
//! contenido va a la bitácora ni a los registros: solo los bytes y las filas.

use super::guardia::{Contexto, zona_horaria};
use super::sesion::usar_codigo_totp;
use super::{DatosRuta, clave_totp, contexto, json_ok, leer_cuerpo, yo};
use crate::auth::sesion as reglas;
use crate::auth::{cifrado, contrasena};
use crate::datos::respaldo::{self as lectura, ACCION_DESCARGAR};
use crate::datos::usuarios::{self, Usuario};
use crate::datos::{self, auditoria};
use crate::entrada::{objeto, solo_campos, texto_opcional, texto_requerido, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use crate::reloj::{fecha_hora_en_zona, fecha_local};
use crate::respaldo::{Codigo, armar, codigo_pedido, nombre_de_archivo, ultima_migracion};
use serde_json::{Value, json};
use worker::{D1Database, Env, Request, Response, RouteContext};

/// Campos que admite la descarga.
const CAMPOS: [&str; 2] = ["contrasena", "codigo_totp"];
/// Tipo del archivo.
const TIPO_SQL: &str = "application/sql; charset=utf-8";

/// Solo la administración: a los demás, 403 antes de leer nada.
fn exigir_admin(contexto: &Contexto) -> Resultado<()> {
    if matches!(contexto.actor.rol, Rol::Admin) {
        Ok(())
    } else {
        Err(ErrorApi::SinPermiso)
    }
}

/// `GET /api/respaldo`: la última descarga, con el día local de Hermosillo y quién la hizo.
pub async fn ver(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let bd = datos::bd(&ctx.env)?;
    let zona = zona_horaria(&ctx.env)?;
    let ultimo = match lectura::ultimo(&bd).await? {
        Some(u) => json!({
            "fecha": fecha_local(&u.creado_en, &zona)?.to_string(),
            "por_nombre": u.por_nombre,
        }),
        None => Value::Null,
    };
    json_ok(&json!({ "ultimo": ultimo }))
}

/// `POST /api/respaldo`: confirma la identidad, lee la base en un solo lote, arma el archivo,
/// lo anota en la bitácora y lo entrega. Si algo falla (también la bitácora), responde el error
/// y ningún archivo.
pub async fn bajar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    solo_campos(objeto(&cuerpo)?, &CAMPOS)?;
    let contrasena = texto_requerido(&cuerpo, "contrasena")?;
    let codigo = texto_opcional(&cuerpo, "codigo_totp")?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuarios::por_id(&bd, contexto.actor.id)
        .await?
        .ok_or(ErrorApi::NoAutenticado)?;
    confirmar_identidad(&bd, &ctx.env, &usuario, contexto, contrasena, codigo).await?;

    let zona = zona_horaria(&ctx.env)?;
    // Cualquier falla al leer (también por tamaño) da un mensaje claro; el detalle, solo al registro.
    let leido = lectura::leer(&bd).await.map_err(|error| match error {
        ErrorApi::Interno(detalle) => ErrorApi::LecturaRespaldo(detalle),
        otro => otro,
    })?;
    let generado = fecha_hora_en_zona(contexto.ahora_ms, &zona)?;
    let respaldo = armar(&leido, generado, ultima_migracion(&leido).as_deref());
    let bytes = respaldo.texto.len();
    let detalle = json!({ "bytes": bytes, "filas": respaldo.filas }).to_string();
    auditoria::registrar(
        &bd,
        Some(contexto.actor.id),
        ACCION_DESCARGAR,
        "respaldo",
        None,
        &detalle,
        contexto.ahora_ms,
    )
    .await?;

    let nombre = nombre_de_archivo(contexto.hoy);
    let filas = respaldo.filas;
    let mut respuesta = Response::from_bytes(respaldo.texto.into_bytes())
        .map_err(|e| ErrorApi::Interno(format!("respuesta del respaldo: {e}")))?;
    let cabeceras = respuesta.headers_mut();
    for (clave, valor) in [
        ("Content-Type", TIPO_SQL.to_string()),
        (
            "Content-Disposition",
            format!("attachment; filename=\"{nombre}\""),
        ),
        ("Cache-Control", "no-store".to_string()),
        ("X-Respaldo-Bytes", bytes.to_string()),
        ("X-Respaldo-Filas", filas.to_string()),
    ] {
        cabeceras
            .set(clave, &valor)
            .map_err(|e| ErrorApi::Interno(format!("{clave}: {e}")))?;
    }
    Ok(respuesta)
}

/// La contraseña y, con la verificación en dos pasos activa, el código. El código vacío es 422
/// sin contar como intento (423 si la cuenta está bloqueada); una contraseña o un código
/// incorrectos cuentan (y pueden bloquear la cuenta). Si pasa, el contador vuelve a cero.
async fn confirmar_identidad(
    bd: &D1Database,
    env: &Env,
    usuario: &Usuario,
    contexto: &Contexto,
    contrasena: &str,
    codigo: Option<&str>,
) -> Resultado<()> {
    let pedido = codigo_pedido(
        usuario.totp_activo == 1,
        usuario.totp_secreto_cifrado.as_deref(),
        codigo,
    );
    let totp = match pedido {
        Codigo::NoSePide => None,
        Codigo::SinSecreto => {
            return Err(ErrorApi::Interno(format!(
                "usuario {} con TOTP activo sin secreto",
                usuario.id
            )));
        }
        Codigo::Falta => {
            // Con la cuenta bloqueada responde el bloqueo, como si se hubiera comprobado.
            yo::exigir_sin_bloqueo(usuario, contexto.ahora_ms)?;
            return Err(validacion(
                "Ingresa tu código de verificación",
                "codigo_totp",
            ));
        }
        Codigo::Comprobar {
            secreto_cifrado,
            codigo,
        } => Some((
            cifrado::descifrar(&clave_totp(env)?, secreto_cifrado)?,
            codigo,
        )),
    };
    // Más de 256 caracteres cuenta como incorrecta sin llegar a Argon2.
    let comprobar = async || {
        let correcta = reglas::contrasena_admisible(contrasena)
            && contrasena::verificar(contrasena, &usuario.hash_contrasena);
        if !correcta {
            let error = validacion("La contraseña no es correcta", "contrasena");
            return Ok(Err(("contrasena_respaldo", error)));
        }
        if let Some((secreto, codigo)) = &totp {
            // El código, si vale, queda usado: no sirve otra vez.
            if !usar_codigo_totp(bd, usuario.id, secreto, codigo, contexto.ahora_ms).await? {
                let error = validacion("El código no es correcto", "codigo_totp");
                return Ok(Err(("codigo_respaldo", error)));
            }
        }
        Ok(Ok(()))
    };
    yo::comprobar_o_fallar(bd, usuario, contexto, comprobar).await?;
    usuarios::reiniciar_intentos(bd, usuario.id)?
        .run()
        .await
        .map_err(datos::error_bd)?;
    Ok(())
}
