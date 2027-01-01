//! Apps de IA conectadas por el MCP: el consentimiento (`GET`/`POST
//! /api/conexiones/solicitudes/:id`), la lista (`GET /api/conexiones`) y la revocación (`POST
//! /api/conexiones/:id/revocar`). Todas con Access y sesión, como el resto de la API.
//!
//! La solicitud la crea `kairos-mcp`; aquí solo se decide. Al decidir se genera un ticket de un
//! solo uso (se guarda su hash) que la web lleva a `<URL_MCP>/autorizar/fin`.

use super::guardia::{self, Contexto};
use super::sesion::usar_codigo_totp;
use super::{DatosRuta, clave_totp, contexto, json_ok, leer_cuerpo, sin_contenido, yo};
use crate::auth::{cifrado, mcp};
use crate::correo::resend::con_limite;
use crate::datos::mcp::{self as conexiones, Conexion, Solicitud};
use crate::datos::usuarios::{self, Usuario};
use crate::datos::{self, auditoria};
use crate::entrada::{
    booleano_opcional, id_de_ruta, objeto, solo_campos, texto_opcional, texto_requerido, validacion,
};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::instante_iso;
use serde_json::json;
use worker::wasm_bindgen::JsValue;
use worker::{
    D1Database, Env, Headers, Method, Request, RequestInit, Response, RouteContext, console_error,
    console_log,
};

/// Campos que admite la decisión.
const CAMPOS_DECISION: [&str; 3] = ["decision", "solo_lectura", "codigo"];
/// URL del servicio `MCP` (Service Binding a `kairos-mcp`) para borrar un grant: el host no
/// importa, la petición nunca sale a internet.
const URL_REVOCAR_GRANT: &str = "https://mcp.interno/interno/revocar";
/// Tiempo máximo del aviso a `kairos-mcp`: si no responde, la revocación sigue valiendo.
const LIMITE_AVISO_MS: u64 = 5_000;

/// `GET /api/conexiones/solicitudes/:id`: lo que muestra la pantalla de consentimiento.
/// Vencida, ya decidida o inexistente → 404.
pub async fn ver_solicitud(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let solicitud = solicitud_pendiente(&bd, &ctx, contexto.ahora_ms).await?;
    json_ok(&json!({
        "cliente_nombre": solicitud.cliente_nombre,
        "redirect_uri": solicitud.redirect_uri,
        "scopes_pedidos": mcp::lista_de_scopes(&solicitud.scopes_pedidos),
        "expira_en": solicitud.expira_en,
    }))
}

/// `POST /api/conexiones/solicitudes/:id` `{decision, solo_lectura?, codigo?}` → `{redirigir_a}`.
///
/// Aceptar exige TOTP activo y un `codigo` válido, comprobado antes de escribir nada (con el
/// mismo conteo de intentos que el inicio de sesión); si falla, la solicitud sigue pendiente.
pub async fn decidir(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    solo_campos(objeto(&cuerpo)?, &CAMPOS_DECISION)?;
    let aceptar = match texto_requerido(&cuerpo, "decision")? {
        "aceptar" => true,
        "rechazar" => false,
        _ => return Err(validacion("La decisión no es válida", "decision")),
    };
    let solo_lectura = booleano_opcional(&cuerpo, "solo_lectura")?.unwrap_or(false);
    let codigo = texto_opcional(&cuerpo, "codigo")?;
    let base = url_mcp(&ctx.env)?;
    let bd = datos::bd(&ctx.env)?;
    let solicitud = solicitud_pendiente(&bd, &ctx, contexto.ahora_ms).await?;

    let ticket = mcp::ticket_desde_bytes(&datos::aleatorio::<32>()?);
    let ticket_hash = mcp::hash_de_ticket(&ticket);
    if aceptar {
        let usuario = usuarios::por_id(&bd, contexto.actor.id)
            .await?
            .ok_or(ErrorApi::NoAutenticado)?;
        comprobar_codigo(&bd, &ctx.env, &usuario, contexto, codigo).await?;
        aprobar(
            &bd,
            &ctx.env,
            contexto,
            &solicitud,
            solo_lectura,
            &ticket_hash,
        )
        .await?;
    } else {
        let id = &solicitud.id;
        let usuario_id = contexto.actor.id;
        if !conexiones::rechazar_solicitud(&bd, id, usuario_id, &ticket_hash, contexto.ahora_ms)
            .await?
        {
            return Err(ErrorApi::NoEncontrado);
        }
    }
    json_ok(&json!({ "redirigir_a": mcp::url_de_fin(&base, &solicitud.id, &ticket) }))
}

/// `GET /api/conexiones`: las conexiones vigentes del usuario.
pub async fn listar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let lista: Vec<_> = conexiones::conexiones_vigentes(&bd, contexto.actor.id)
        .await?
        .iter()
        .map(|c| {
            json!({
                "id": c.id,
                "cliente_nombre": c.cliente_nombre,
                "scopes": mcp::lista_de_scopes(&c.scopes),
                "autorizada_en": c.autorizada_en,
                "ultimo_uso_en": c.ultimo_uso_en,
            })
        })
        .collect();
    json_ok(&json!(lista))
}

/// `POST /api/conexiones/:id/revocar` → 204. Ajena, inexistente o ya revocada → 404. Desde que
/// se marca, toda llamada de esa conexión falla; borrar su grant en `kairos-mcp` es un extra.
pub async fn revocar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(ctx.param("id").map(String::as_str).unwrap_or(""))?;
    let bd = datos::bd(&ctx.env)?;
    let conexion = conexiones::revocar(&bd, id, contexto.actor.id, contexto.ahora_ms)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let detalle = json!({ "conexion_id": conexion.id, "cliente_nombre": conexion.cliente_nombre });
    anotar(
        &bd,
        contexto,
        "mcp.revocar",
        conexion.id,
        &detalle.to_string(),
    )
    .await;
    borrar_grant(&ctx.env, &conexion).await;
    sin_contenido()
}

/// La solicitud `:id` si sigue pendiente y sin vencer; si no, 404.
async fn solicitud_pendiente(
    bd: &D1Database,
    ctx: &RouteContext<DatosRuta>,
    ahora_ms: i64,
) -> Resultado<Solicitud> {
    let id = ctx.param("id").map(String::as_str).unwrap_or("");
    conexiones::solicitud(bd, id)
        .await?
        .filter(|s| s.estado == "pendiente" && s.expira_en > instante_iso(ahora_ms))
        .ok_or(ErrorApi::NoEncontrado)
}

/// Exige TOTP activo y que `codigo` sea el actual; 422 en `codigo` si no. El código vacío no
/// cuenta como intento; uno incorrecto sí (y puede bloquear la cuenta, como al iniciar sesión).
async fn comprobar_codigo(
    bd: &D1Database,
    env: &Env,
    usuario: &Usuario,
    contexto: &Contexto,
    codigo: Option<&str>,
) -> Resultado<()> {
    let Some(cifrado_guardado) = usuario
        .totp_secreto_cifrado
        .as_deref()
        .filter(|_| usuario.totp_activo == 1)
    else {
        return Err(validacion(
            "Activa la verificación en dos pasos en Mi cuenta para conectar apps",
            "codigo",
        ));
    };
    let codigo = codigo.map(str::trim).unwrap_or("");
    if codigo.is_empty() {
        return Err(validacion("Ingresa tu código de verificación", "codigo"));
    }
    let secreto = cifrado::descifrar(&clave_totp(env)?, cifrado_guardado)?;
    // El código, si vale, queda usado: el mismo con el que se entró no sirve aquí.
    let comprobar = async || {
        if usar_codigo_totp(bd, usuario.id, &secreto, codigo, contexto.ahora_ms).await? {
            Ok(Ok(()))
        } else {
            let error = validacion("El código no es correcto", "codigo");
            Ok(Err(("codigo_mcp", error)))
        }
    };
    yo::comprobar_o_fallar(bd, usuario, contexto, comprobar).await?;
    usuarios::reiniciar_intentos(bd, usuario.id)?
        .run()
        .await
        .map_err(datos::error_bd)?;
    Ok(())
}

/// Aprueba la solicitud y crea la conexión (revocando la anterior de la misma app) en un solo
/// lote, y lo anota. Si otra petición decidió la solicitud entre medias, el lote no cambia nada
/// (tampoco la conexión vigente) y responde 404.
async fn aprobar(
    bd: &D1Database,
    env: &Env,
    contexto: &Contexto,
    solicitud: &Solicitud,
    solo_lectura: bool,
    ticket_hash: &str,
) -> Resultado<()> {
    let scopes = mcp::scopes_concedidos(&solicitud.scopes_pedidos, solo_lectura);
    let aprobacion = conexiones::aprobar_solicitud(
        bd,
        &solicitud.id,
        contexto.actor.id,
        &contexto.sesion_id,
        &scopes,
        ticket_hash,
        contexto.ahora_ms,
    )
    .await?
    .ok_or(ErrorApi::NoEncontrado)?;
    let conexion_id = aprobacion.conexion_id;
    let detalle = json!({
        "conexion_id": conexion_id,
        "cliente_nombre": solicitud.cliente_nombre,
        "scopes": mcp::lista_de_scopes(&scopes),
    });
    anotar(
        bd,
        contexto,
        "mcp.autorizar",
        conexion_id,
        &detalle.to_string(),
    )
    .await;
    if let Some(anterior) = aprobacion.anterior {
        borrar_grant(env, &anterior).await;
    }
    Ok(())
}

/// Entrada de la bitácora sobre la conexión `conexion_id`.
async fn anotar(
    bd: &D1Database,
    contexto: &Contexto,
    accion: &str,
    conexion_id: i64,
    detalle: &str,
) {
    auditoria::anotar(
        bd,
        Some(contexto.actor.id),
        accion,
        "conexion",
        Some(conexion_id),
        detalle,
        contexto.ahora_ms,
    )
    .await;
}

/// Dirección del servidor MCP que una persona pega en su IA: `<URL_MCP>/mcp`. `None` si esta
/// instalación no tiene `URL_MCP` (sin servidor MCP, la web no ofrece conectar una IA).
pub fn direccion_del_servidor(env: &Env) -> Option<String> {
    url_mcp(env)
        .ok()
        .map(|base| format!("{}/mcp", base.trim_end_matches('/')))
}

/// `URL_MCP` sin espacios; si falta, `Interno`.
fn url_mcp(env: &Env) -> Resultado<String> {
    env.var("URL_MCP")
        .map(|v| v.to_string().trim().to_string())
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| ErrorApi::Interno("falta URL_MCP".to_string()))
}

/// Cron Trigger: borra las solicitudes de autorización vencidas hace más de una hora, las llamadas
/// de `accesos_mcp` de hace más de 90 días y los contadores diarios de antes de anteayer (UTC).
/// Corre siempre (no depende de `AVISOS_ACTIVOS`); cada poda es independiente y un fallo solo va
/// a los registros.
pub async fn podar_programado(env: &Env, instante_ms: f64) {
    // `scheduledTime` son milisegundos Unix enteros: el `as` no pierde nada.
    let ahora_ms = instante_ms as i64;
    let bd = match datos::bd(env) {
        Ok(bd) => bd,
        Err(error) => {
            console_error!("mcp: sin base para la poda: {error:?}");
            return;
        }
    };
    let solicitudes = mcp::limite_poda_solicitudes(ahora_ms);
    let accesos = mcp::limite_poda_accesos(ahora_ms);
    let limites = mcp::limite_poda_limites(ahora_ms);
    let podas = [
        (
            "solicitudes vencidas",
            conexiones::borrar_solicitudes_vencidas(&bd, &solicitudes).await,
        ),
        (
            "accesos viejos",
            conexiones::borrar_accesos_viejos(&bd, &accesos).await,
        ),
        (
            "contadores viejos",
            conexiones::borrar_limites_viejos(&bd, &limites).await,
        ),
    ];
    for (que, resultado) in podas {
        match resultado {
            Ok(0) => {}
            Ok(borradas) => console_log!("mcp: {borradas} filas borradas ({que})"),
            Err(error) => console_error!("mcp: no se pudieron borrar las {que}: {error:?}"),
        }
    }
}

/// Las conexiones vigentes de `usuario_id`. Las rutas que recuperan una cuenta las leen antes de
/// su lote, que las revoca, para borrar después sus grants ([`borrar_grants`]).
pub(super) async fn vigentes(bd: &D1Database, usuario_id: i64) -> Resultado<Vec<Conexion>> {
    conexiones::conexiones_vigentes(bd, usuario_id).await
}

/// [`borrar_grant`] de cada conexión, con un solo límite para todas: ya están revocadas en D1 y
/// las que no alcancen caducan solas.
pub(super) async fn borrar_grants(env: &Env, revocadas: &[Conexion]) {
    let todas = async {
        for conexion in revocadas {
            borrar_grant(env, conexion).await;
        }
    };
    if con_limite(todas, LIMITE_AVISO_MS).await.is_none() {
        console_error!("mcp: no alcanzó el tiempo para borrar todos los grants de la cuenta");
    }
}

/// Pide a `kairos-mcp` (servicio `MCP`) que borre el grant de la conexión y sus tokens. Sin
/// `grant_id` no hay nada que borrar. Si falla solo va a los registros: la conexión ya quedó
/// revocada en D1 y la ruta interna rechaza toda llamada suya.
async fn borrar_grant(env: &Env, conexion: &Conexion) {
    let Some(grant_id) = conexion.grant_id.as_deref() else {
        return;
    };
    let aviso = async {
        let servicio = env.service("MCP")?;
        let cabeceras = Headers::new();
        cabeceras.set(mcp::ENCABEZADO_INTERNO, &guardia::secreto_interno(env))?;
        cabeceras.set("Content-Type", "application/json")?;
        let cuerpo = json!({ "grant_id": grant_id, "usuario_id": conexion.usuario_id });
        let mut init = RequestInit::new();
        init.with_method(Method::Post)
            .with_headers(cabeceras)
            .with_body(Some(JsValue::from_str(&cuerpo.to_string())));
        let peticion = Request::new_with_init(URL_REVOCAR_GRANT, &init)?;
        let respuesta = servicio.fetch_request(peticion).await?;
        let estado = respuesta.status_code();
        if (200..300).contains(&estado) {
            Ok(())
        } else {
            Err(worker::Error::RustError(format!("respondió {estado}")))
        }
    };
    let error = match con_limite(aviso, LIMITE_AVISO_MS).await {
        Some(Ok(())) => return,
        Some(Err(error)) => error.to_string(),
        None => format!("sin respuesta en {LIMITE_AVISO_MS} ms"),
    };
    console_error!(
        "mcp: no se pudo borrar el grant de la conexión {}: {error}",
        conexion.id
    );
}
