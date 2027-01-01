//! Guardias de las peticiones (solo wasm32): Cloudflare Access (token, claves públicas en
//! caché, correo), la sesión propia (cookie, vigencia, usuario activo, modo restringido) y el
//! modo interno MCP (conexión, usuario, límites diarios).
//!
//! Falla cerrado: cualquier problema es `NoAutenticado`; el motivo solo va a la bitácora. Si no
//! se pudieron descargar las claves de Access tampoco pasa nadie, pero es `Interno`: no se sabe
//! si la sesión vale, y un 401 mandaría a iniciar sesión a quien la tiene activa.

use crate::auth::access::{
    ClaveAccess, ConfigAccess, FalloAccess, claves_anteriores_utilizables, claves_desde_json,
    debe_descargar, modo_dev, puede_intentar_descarga, verificar,
};
pub use crate::auth::mcp::ContextoMcp;
use crate::auth::mcp::{self, Permiso};
use crate::auth::sesion;
use crate::datos::mcp as conexiones;
use crate::datos::{self, sesiones, usuarios};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{Actor, Rol};
use crate::reloj;
use chrono::NaiveDate;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use worker::{D1Database, Date, Env, Fetch, Request, Url, console_error, console_warn};

/// Encabezado con el JWT que Access agrega a cada petición (no se usa la cookie).
const ENCABEZADO_JWT: &str = "Cf-Access-Jwt-Assertion";
/// Encabezado con el correo en modo desarrollo.
const ENCABEZADO_DEV: &str = "X-Dev-Correo";
/// Ruta de las claves públicas dentro del dominio del equipo.
const RUTA_CLAVES: &str = "/cdn-cgi/access/certs";
/// Vigencia de las claves en caché.
const VIGENCIA_MS: u64 = 60 * 60 * 1000;
/// Encabezado con el instante simulado (milisegundos) en modo desarrollo.
const ENCABEZADO_AHORA: &str = "X-Dev-Ahora";

/// Claves descargadas, de qué dominio y cuándo.
struct ClavesEnCache {
    dominio: String,
    claves: Rc<Vec<ClaveAccess>>,
    descargadas_ms: u64,
}

thread_local! {
    // Un Worker atiende sus peticiones en un solo hilo: `RefCell`/`Cell` bastan.
    static CACHE: RefCell<Option<ClavesEnCache>> = const { RefCell::new(None) };
    static ULTIMA_FORZADA_MS: Cell<Option<u64>> = const { Cell::new(None) };
    static ULTIMO_INTENTO_MS: Cell<Option<u64>> = const { Cell::new(None) };
}

/// Lo que un manejador sabe de quien hace la petición, ya con sesión válida.
#[derive(Debug, Clone)]
pub struct Contexto {
    pub actor: Actor,
    /// Correo de Access (minúsculas), igual al del usuario.
    pub correo: String,
    /// "Hoy" en `ZONA_HORARIA`.
    pub hoy: NaiveDate,
    pub ahora_ms: i64,
    /// `sesiones.id` de esta petición (hash de la cookie, nunca el valor en claro).
    pub sesion_id: String,
    /// `expira_en` de esta sesión si es de confianza; `None` si no lo es.
    pub confiable_expira_en: Option<String>,
    /// Llamada interna MCP (sin sesión: `sesion_id` vacío); `None` en una petición normal.
    pub mcp: Option<ContextoMcp>,
}

/// Llamada interna MCP ya identificada: la conexión vigente de `usuario_id`.
#[derive(Debug, Clone)]
pub struct LlamadaMcp {
    pub usuario_id: i64,
    pub conexion_id: i64,
    pub herramienta: String,
}

/// Método tal como llegó (el `Method` de `worker` convierte los desconocidos en `GET`).
pub fn metodo(req: &Request) -> String {
    req.inner().method()
}

/// `ACCESS_MODO == "dev"` y la petición va a `localhost`/`127.0.0.1`.
pub fn es_modo_dev(req: &Request, env: &Env) -> bool {
    // Sin recortar: el modo dev exige el valor exacto "dev".
    let access_modo = env.var("ACCESS_MODO").ok().map(|v| v.to_string());
    let url = req.url().ok();
    let host = url.as_ref().and_then(|u| u.host_str()).unwrap_or("");
    modo_dev(access_modo.as_deref(), host)
}

/// Instante actual en milisegundos Unix. Solo en modo dev, `X-Dev-Ahora` lo sustituye.
pub fn ahora_ms(req: &Request, env: &Env) -> i64 {
    if es_modo_dev(req, env)
        && let Some(simulado) = encabezado(req, ENCABEZADO_AHORA)
            .and_then(|t| t.trim().parse::<i64>().ok())
            .filter(|ms| *ms >= 0)
    {
        return simulado;
    }
    i64::try_from(Date::now().as_millis()).unwrap_or(i64::MAX)
}

/// Sesión propia de la petición, ya resuelto el correo de Access.
///
/// Cookie → fila vigente (si venció, se borra) → usuario activo con ese mismo correo →
/// registra el uso. En modo restringido solo pasan las rutas de
/// `sesion::permitida_en_restringido`; las demás, `SinPermiso`.
pub async fn exigir_sesion(req: &Request, env: &Env, correo_access: &str) -> Resultado<Contexto> {
    let ahora_ms = ahora_ms(req, env);
    let cookie = encabezado(req, "Cookie");
    let valor = sesion::valor_de_cookie(cookie.as_deref()).ok_or(ErrorApi::NoAutenticado)?;
    let sesion_id = sesion::id_desde_cookie(valor);
    let bd = datos::bd(env)?;
    let fila = sesiones::por_id(&bd, &sesion_id)
        .await?
        .ok_or(ErrorApi::NoAutenticado)?;
    if !sesion::vigente(
        &fila.ultimo_uso_en,
        &fila.expira_en,
        fila.confiable == 1,
        ahora_ms,
    ) {
        if let Err(error) = sesiones::borrar(&bd, &sesion_id).await {
            console_error!("sesión vencida sin borrar: {error:?}");
        }
        return Err(ErrorApi::NoAutenticado);
    }
    let usuario = usuarios::por_id(&bd, fila.usuario_id)
        .await?
        .filter(|u| u.activo == 1 && u.correo.to_lowercase() == correo_access)
        .ok_or(ErrorApi::NoAutenticado)?;
    let (actor, restringido) = actor_y_restriccion(env, &usuario)?;
    if sesion::debe_registrar_uso(&fila.ultimo_uso_en, ahora_ms) {
        sesiones::registrar_uso(&bd, &sesion_id, ahora_ms).await?;
    }
    if restringido && !sesion::permitida_en_restringido(&metodo(req), &req.path()) {
        return Err(ErrorApi::SinPermiso);
    }
    Ok(Contexto {
        actor,
        correo: correo_access.to_string(),
        hoy: hoy(env, ahora_ms)?,
        ahora_ms,
        sesion_id,
        confiable_expira_en: (fila.confiable == 1).then_some(fila.expira_en),
        mcp: None,
    })
}

/// `MCP_INTERNO`, el secreto compartido con el Worker `kairos-mcp`; vacío si no está
/// configurado (y entonces ninguna llamada interna vale).
pub fn secreto_interno(env: &Env) -> String {
    env.secret("MCP_INTERNO")
        .map(|s| s.to_string())
        .unwrap_or_default()
}

/// Llamada interna MCP: lee `X-Mcp-Usuario`, `X-Mcp-Conexion` y `X-Mcp-Herramienta` y exige
/// que la conexión exista, sea de ese usuario, siga vigente y tenga el scope de `permiso`. Si
/// viene `X-Mcp-Autorizada`, debe ser la fecha de esa conexión ([`mcp::misma_autorizacion`]).
/// Cualquier falla es `NoAutenticado`.
pub async fn conexion_mcp(
    req: &Request,
    bd: &D1Database,
    permiso: Permiso,
) -> Resultado<LlamadaMcp> {
    let id = |nombre: &str| {
        encabezado(req, nombre)
            .and_then(|valor| valor.trim().parse::<i64>().ok())
            .filter(|id| *id > 0)
    };
    let (Some(usuario_id), Some(conexion_id)) =
        (id(mcp::ENCABEZADO_USUARIO), id(mcp::ENCABEZADO_CONEXION))
    else {
        return Err(ErrorApi::NoAutenticado);
    };
    let herramienta = encabezado(req, mcp::ENCABEZADO_HERRAMIENTA)
        .filter(|h| mcp::herramienta_valida(h))
        .ok_or(ErrorApi::NoAutenticado)?;
    let autorizada = encabezado(req, mcp::ENCABEZADO_AUTORIZADA);
    conexiones::conexion_por_id(bd, conexion_id)
        .await?
        .filter(|c| {
            c.usuario_id == usuario_id
                && c.revocada_en.is_none()
                && mcp::misma_autorizacion(autorizada.as_deref(), &c.autorizada_en)
                && mcp::concede(&c.scopes, permiso)
        })
        .ok_or(ErrorApi::NoAutenticado)?;
    Ok(LlamadaMcp {
        usuario_id,
        conexion_id,
        herramienta,
    })
}

/// Contexto de una llamada interna MCP, equivalente al de una sesión del dueño de la conexión.
///
/// El usuario debe estar activo y no restringido (si no, `NoAutenticado`: en modo interno no hay
/// rutas del modo restringido). Luego suma la llamada a los contadores del día UTC; si la app o
/// el usuario pasaron su límite, `LimiteMcp` con los segundos hasta la medianoche UTC.
pub async fn contexto_mcp(
    env: &Env,
    bd: &D1Database,
    llamada: &LlamadaMcp,
    permiso: Permiso,
    ahora_ms: i64,
) -> Resultado<Contexto> {
    let usuario = usuarios::por_id(bd, llamada.usuario_id)
        .await?
        .filter(|u| u.activo == 1)
        .ok_or(ErrorApi::NoAutenticado)?;
    let (actor, restringido) = actor_y_restriccion(env, &usuario)?;
    if restringido {
        return Err(ErrorApi::NoAutenticado);
    }
    let (cuenta_app, cuenta_usuario) = conexiones::sumar_uso(
        bd,
        llamada.usuario_id,
        llamada.conexion_id,
        mcp::tipo_de(permiso),
        &mcp::dia_utc(ahora_ms),
    )
    .await?;
    if mcp::excede_limite_diario(permiso, cuenta_app, cuenta_usuario) {
        return Err(ErrorApi::LimiteMcp {
            reintentar_en_seg: mcp::segundos_hasta_medianoche_utc(ahora_ms),
        });
    }
    Ok(Contexto {
        actor,
        correo: usuario.correo.to_lowercase(),
        hoy: hoy(env, ahora_ms)?,
        ahora_ms,
        sesion_id: String::new(),
        confiable_expira_en: None,
        mcp: Some(ContextoMcp {
            conexion_id: llamada.conexion_id,
            herramienta: llamada.herramienta.clone(),
        }),
    })
}

/// Actor de un usuario (con su rol) y si está en modo restringido: debe cambiar la contraseña,
/// o su rol exige TOTP y no lo tiene activo.
fn actor_y_restriccion(env: &Env, usuario: &usuarios::Usuario) -> Resultado<(Actor, bool)> {
    let rol = Rol::desde_texto(&usuario.rol)
        .ok_or_else(|| ErrorApi::Interno(format!("rol desconocido del usuario {}", usuario.id)))?;
    let restringido = sesion::restringido(
        usuario.debe_cambiar_contrasena != 0,
        sesion::totp_requerido(rol, &roles_totp_obligatorio(env)),
        usuario.totp_activo == 1,
    );
    let actor = Actor {
        id: usuario.id,
        rol,
        equipo_id: usuario.equipo_id,
    };
    Ok((actor, restringido))
}

/// "Hoy" en `ZONA_HORARIA` a `ahora_ms`.
fn hoy(env: &Env, ahora_ms: i64) -> Resultado<NaiveDate> {
    reloj::hoy_en_zona(ahora_ms, &zona_horaria(env)?)
}

/// Solo la administración: a los demás, 403 antes de leer nada.
pub fn exigir_admin(contexto: &Contexto) -> Resultado<()> {
    if matches!(contexto.actor.rol, Rol::Admin) {
        Ok(())
    } else {
        Err(ErrorApi::SinPermiso)
    }
}

/// `ZONA_HORARIA` (en la que se calcula "hoy"); si falta, `Interno`.
pub fn zona_horaria(env: &Env) -> Resultado<String> {
    variable(env, "ZONA_HORARIA").ok_or_else(|| ErrorApi::Interno("falta ZONA_HORARIA".to_string()))
}

/// `TOTP_OBLIGATORIO_ROLES` (vacía si no está definida: nadie).
pub fn roles_totp_obligatorio(env: &Env) -> String {
    env.var("TOTP_OBLIGATORIO_ROLES")
        .map(|v| v.to_string())
        .unwrap_or_default()
}

/// Correo del usuario autenticado por Cloudflare Access (en minúsculas).
///
/// En modo desarrollo (`ACCESS_MODO=dev` y host `localhost`/`127.0.0.1`) lo toma de `X-Dev-Correo`.
pub async fn correo_de_access(req: &Request, env: &Env) -> Resultado<String> {
    if es_modo_dev(req, env) {
        return correo_dev(req);
    }

    let (Some(dominio), Some(audiencia)) = (
        variable(env, "ACCESS_EQUIPO_DOMINIO"),
        variable(env, "ACCESS_AUD"),
    ) else {
        console_error!("access: faltan ACCESS_EQUIPO_DOMINIO o ACCESS_AUD");
        return Err(ErrorApi::NoAutenticado);
    };
    let dominio = dominio.trim_end_matches('/');
    if !dominio.starts_with("https://") {
        console_error!("access: ACCESS_EQUIPO_DOMINIO debe empezar con https://");
        return Err(ErrorApi::NoAutenticado);
    }
    let Some(token) = encabezado(req, ENCABEZADO_JWT) else {
        console_warn!("access: falta el encabezado {ENCABEZADO_JWT}");
        return Err(ErrorApi::NoAutenticado);
    };

    let cfg = ConfigAccess {
        emisor: dominio,
        audiencia: &audiencia,
    };
    let ahora_ms = Date::now().as_millis();
    let ahora_seg = ahora_ms / 1000;
    let (claves, recien_descargadas) = claves_vigentes(dominio, ahora_ms).await?;
    let resultado = match verificar(&token, &claves, &cfg, ahora_seg) {
        // Quizá rotaron las claves: se descargan de nuevo una sola vez y se reintenta.
        Err(FalloAccess::KidDesconocido) if !recien_descargadas => {
            match redescarga_forzada(dominio, ahora_ms).await? {
                Some(nuevas) => verificar(&token, &nuevas, &cfg, ahora_seg),
                None => Err(FalloAccess::KidDesconocido),
            }
        }
        otro => otro,
    };
    resultado.map_err(|fallo| {
        console_warn!("access: token rechazado: {fallo:?}");
        ErrorApi::from(fallo)
    })
}

/// Modo desarrollo: `X-Dev-Correo` recortado y en minúsculas; vacío o ausente es `NoAutenticado`.
fn correo_dev(req: &Request) -> Resultado<String> {
    encabezado(req, ENCABEZADO_DEV)
        .map(|correo| correo.trim().to_lowercase())
        .filter(|correo| !correo.is_empty())
        .ok_or(ErrorApi::NoAutenticado)
}

/// Valor de un encabezado; `None` si falta o no se puede leer.
pub fn encabezado(req: &Request, nombre: &str) -> Option<String> {
    req.headers().get(nombre).ok().flatten()
}

/// Variable de entorno recortada; `None` si falta o queda vacía.
fn variable(env: &Env, nombre: &str) -> Option<String> {
    let valor = env.var(nombre).ok()?.to_string();
    let valor = valor.trim();
    (!valor.is_empty()).then(|| valor.to_string())
}

/// Claves en caché si siguen vigentes; si no, se descargan. El `bool` dice si se acaban de descargar.
///
/// Si la descarga falla se siguen usando las anteriores hasta 24 h después de descargadas;
/// sin ninguna, o pasado ese plazo, `Interno`.
async fn claves_vigentes(dominio: &str, ahora_ms: u64) -> Resultado<(Rc<Vec<ClaveAccess>>, bool)> {
    // El préstamo del `RefCell` termina aquí: no cruza el `.await` de la descarga.
    let anterior = CACHE.with_borrow(|cache| {
        cache
            .as_ref()
            .filter(|c| c.dominio == dominio)
            .map(|c| (Rc::clone(&c.claves), c.descargadas_ms))
    });
    if let Some((claves, descargadas_ms)) = &anterior
        && ahora_ms.saturating_sub(*descargadas_ms) < VIGENCIA_MS
    {
        return Ok((Rc::clone(claves), false));
    }
    let respaldo = anterior
        .filter(|(_, descargadas_ms)| claves_anteriores_utilizables(*descargadas_ms, ahora_ms))
        .map(|(claves, _)| claves);
    // Con respaldo, un intento cada 60 s: se anota antes de descargar y las peticiones
    // concurrentes usan las anteriores. Sin respaldo, cada petición las descarga por su cuenta
    // (un Worker no puede esperar la descarga que empezó otra).
    if debe_descargar(respaldo.is_some(), ULTIMO_INTENTO_MS.get(), ahora_ms) {
        ULTIMO_INTENTO_MS.set(Some(ahora_ms));
        if let Some(claves) = descargar_y_guardar(dominio, ahora_ms).await {
            return Ok((claves, true));
        }
    }
    match respaldo {
        Some(claves) => {
            console_warn!("access: se siguen usando las claves anteriores");
            Ok((claves, false))
        }
        None => Err(sin_claves()),
    }
}

/// No hay claves de Access con qué verificar el token.
fn sin_claves() -> ErrorApi {
    ErrorApi::Interno("access: sin claves públicas para verificar el token".to_string())
}

/// Descarga forzada por `kid` desconocido, limitada a una cada 60 s para que `kid`
/// inventados no conviertan cada petición en una descarga. El límite (`None`) cuenta desde la
/// última que terminó bien: quien llega mientras otra petición descarga las claves nuevas
/// también las descarga, en vez de quedar rechazado. Si no se pueden descargar, `Interno`.
async fn redescarga_forzada(
    dominio: &str,
    ahora_ms: u64,
) -> Resultado<Option<Rc<Vec<ClaveAccess>>>> {
    if !puede_intentar_descarga(ULTIMA_FORZADA_MS.get(), ahora_ms) {
        console_warn!(
            "access: kid desconocido; re-descarga omitida (hubo otra hace menos de 60 s)"
        );
        return Ok(None);
    }
    let claves = descargar_y_guardar(dominio, ahora_ms)
        .await
        .ok_or_else(sin_claves)?;
    ULTIMA_FORZADA_MS.set(Some(ahora_ms));
    Ok(Some(claves))
}

/// Descarga las claves y, si son válidas, las guarda en la caché. El motivo de un fallo va a la bitácora.
async fn descargar_y_guardar(dominio: &str, ahora_ms: u64) -> Option<Rc<Vec<ClaveAccess>>> {
    match descargar(dominio).await {
        Ok(claves) => {
            let claves = Rc::new(claves);
            CACHE.with_borrow_mut(|cache| {
                *cache = Some(ClavesEnCache {
                    dominio: dominio.to_string(),
                    claves: Rc::clone(&claves),
                    descargadas_ms: ahora_ms,
                });
            });
            Some(claves)
        }
        Err(motivo) => {
            console_error!("access: no se pudieron descargar las claves: {motivo}");
            None
        }
    }
}

/// `GET <dominio>/cdn-cgi/access/certs` y lectura de sus claves RSA.
async fn descargar(dominio: &str) -> Result<Vec<ClaveAccess>, String> {
    let url = Url::parse(&format!("{dominio}{RUTA_CLAVES}")).map_err(|e| format!("URL: {e}"))?;
    let mut respuesta = Fetch::Url(url)
        .send()
        .await
        .map_err(|e| format!("red: {e}"))?;
    let estado = respuesta.status_code();
    if estado != 200 {
        return Err(format!("estado {estado}"));
    }
    let cuerpo = respuesta.text().await.map_err(|e| format!("cuerpo: {e}"))?;
    let claves = claves_desde_json(&cuerpo).map_err(|_| "JSON de claves inválido".to_string())?;
    if claves.is_empty() {
        return Err("la respuesta no trae claves RSA aceptables".to_string());
    }
    Ok(claves)
}
