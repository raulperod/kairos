//! Rutas HTTP de la API (solo wasm32): traducen `Resultado` a respuestas JSON.

pub mod auditoria;
pub mod ausencias;
pub mod avisos;
pub mod busqueda;
pub mod calendario;
pub mod catalogos;
pub mod categorias;
pub mod conexiones;
pub mod estadisticas;
pub mod estado_avisos;
pub mod festivos;
pub mod guardia;
pub mod hoy;
pub mod mcp_cumplimiento;
pub mod ocurrencias;
pub mod pausas;
pub mod personas;
pub mod reportes;
pub mod respaldo;
pub mod series;
pub mod sesion;
pub mod subtareas;
pub mod yo;

use crate::actividades::{Alcance, alcance_pedido};
use crate::auth::sesion as reglas;
use crate::auth::{cifrado, mcp};
use crate::datos::mcp::{self as datos_mcp, Acceso};
use crate::datos::{self, equipos};
use crate::entrada;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, Persona};
use guardia::Contexto;
use serde_json::{Value, json};
use std::future::Future;
use worker::{D1Database, Env, Request, Response, RouteContext, Router, console_error};

/// Estado de una respuesta de éxito sin cuerpo.
const SIN_CONTENIDO: u16 = 204;
/// Estado con el que el `Router` responde, en texto plano, a un método no registrado.
const METODO_NO_PERMITIDO: u16 = 405;
/// Única ruta de la API que no exige el token de Access.
const RUTA_PUBLICA: &str = "/api/salud";
/// Pasada del revisor de avisos a pedido: solo existe en modo dev y no exige Access ni sesión.
const RUTA_DEV_AVISOS: &str = "/api/dev/avisos/correr";
/// Cumplimiento del equipo para el MCP: la única ruta interna que acepta `equipo` en la consulta.
const RUTA_MCP_CUMPLIMIENTO: &str = "/api/mcp/cumplimiento";
/// Inicio de sesión: exige Access pero no sesión.
const RUTA_SESION: &str = "/api/sesion";
/// Cabeceras de toda respuesta de la API: nada se guarda en cachés (hay respuestas con
/// secretos de una sola vez) y el navegador no adivina el tipo del contenido.
const CABECERAS: [(&str, &str); 2] = [
    ("Cache-Control", "no-store"),
    ("X-Content-Type-Options", "nosniff"),
];

/// Dato del `Router`: lo que las guardias establecieron antes de enrutar.
pub enum DatosRuta {
    /// `/api/salud`: sin guardias.
    Publica,
    /// `POST /api/sesion`: solo Access; el correo en minúsculas.
    Access(String),
    /// Todas las demás: Access y sesión propia válidas.
    Sesion(Contexto),
}

/// Atiende una petición dirigida al Worker (`/api/*`).
///
/// Antes de enrutar: el origen (si la petición modifica datos), Access (salvo `/api/salud`)
/// y la sesión (salvo `POST /api/sesion`), con el modo restringido. Toda respuesta que no
/// sea de éxito sale con el formato de error único: el 405 en texto plano del `Router` se
/// vuelve `no_encontrado` y un error de `worker`, `interno`. Toda respuesta lleva
/// [`CABECERAS`].
pub async fn atender(req: Request, env: Env) -> worker::Result<Response> {
    con_cabeceras(enrutar(req, env).await?)
}

/// Agrega [`CABECERAS`] a una respuesta.
fn con_cabeceras(mut respuesta: Response) -> worker::Result<Response> {
    let cabeceras = respuesta.headers_mut();
    for (nombre, valor) in CABECERAS {
        cabeceras.set(nombre, valor)?;
    }
    Ok(respuesta)
}

/// Guardias, `Router` y traducción de los errores (ver [`atender`]). En modo interno MCP, con
/// la conexión ya identificada, registra la llamada con el estado de la respuesta (también si
/// armarla falló: eso es un 500) y, con el contexto listo, responde "hoy" en
/// [`mcp::ENCABEZADO_HOY`].
async fn enrutar(req: Request, env: Env) -> worker::Result<Response> {
    let (datos, registro) = guardias(&req, &env).await;
    let hoy_mcp = match (&datos, &registro) {
        (Ok(DatosRuta::Sesion(contexto)), Some(_)) => Some(contexto.hoy),
        _ => None,
    };
    // La base se toma antes de enrutar: el `Router` se queda con `env`.
    let registro = registro.and_then(|r| match datos::bd(&env) {
        Ok(bd) => Some((r, bd)),
        Err(error) => {
            console_error!("mcp: sin base para registrar el acceso: {error:?}");
            None
        }
    });
    let respuesta = match datos {
        Ok(datos) => rutear(req, env, datos).await,
        Err(error) => respuesta_de_error(&error),
    };
    let mut respuesta = match respuesta {
        Ok(respuesta) => respuesta,
        Err(error) => respuesta_de_error(&ErrorApi::Interno(error.to_string()))?,
    };
    if let Some((registro, bd)) = registro {
        registrar_mcp(&bd, &registro, respuesta.status_code()).await;
    }
    if let Some(hoy) = hoy_mcp {
        respuesta
            .headers_mut()
            .set(mcp::ENCABEZADO_HOY, &hoy.to_string())?;
    }
    Ok(respuesta)
}

/// Anota en `accesos_mcp` una llamada interna (con la serie y la fecha de su ruta) y marca el
/// último uso de la conexión. Si algo falla solo va a la bitácora: la respuesta ya está hecha.
async fn registrar_mcp(bd: &D1Database, registro: &RegistroMcp, estado: u16) {
    let (serie_id, fecha) = mcp::ubicacion_de(&registro.ruta);
    let acceso = Acceso {
        usuario_id: registro.llamada.usuario_id,
        conexion_id: registro.llamada.conexion_id,
        herramienta: &registro.llamada.herramienta,
        serie_id,
        fecha,
        resultado: mcp::resultado_de(estado),
        ahora_ms: registro.ahora_ms,
    };
    datos_mcp::registrar_acceso(bd, &acceso).await;
    if let Err(error) =
        datos_mcp::marcar_uso(bd, registro.llamada.conexion_id, registro.ahora_ms).await
    {
        console_error!("mcp: no se pudo marcar el uso de la conexión: {error:?}");
    }
}

/// `Router` con las rutas de la API; el 405 en texto plano se vuelve `no_encontrado` y un
/// error de `worker`, `interno`.
async fn rutear(req: Request, env: Env, datos: DatosRuta) -> worker::Result<Response> {
    let resultado = Router::with_data(datos)
        .get_async(RUTA_PUBLICA, |_, _| async {
            responder(Ok(json!({ "ok": true })))
        })
        .post_async(RUTA_DEV_AVISOS, |req, ctx| {
            manejar(avisos::correr_dev(req, ctx))
        })
        .post_async(RUTA_SESION, |req, ctx| manejar(sesion::iniciar(req, ctx)))
        .delete_async(RUTA_SESION, |req, ctx| manejar(sesion::cerrar(req, ctx)))
        .delete_async("/api/sesiones", |req, ctx| {
            manejar(sesion::cerrar_todas(req, ctx))
        })
        .get_async("/api/yo", |req, ctx| manejar(yo::ver(req, ctx)))
        .post_async("/api/yo/contrasena", |req, ctx| {
            manejar(yo::cambiar_contrasena(req, ctx))
        })
        .post_async("/api/yo/totp", |req, ctx| {
            manejar(yo::activar_totp(req, ctx))
        })
        .delete_async("/api/yo/totp", |req, ctx| {
            manejar(yo::desactivar_totp(req, ctx))
        })
        .get_async("/api/yo/avisos", |req, ctx| {
            manejar(avisos::ver_preferencias(req, ctx))
        })
        .put_async("/api/yo/avisos", |req, ctx| {
            manejar(avisos::guardar_preferencias(req, ctx))
        })
        .post_async("/api/yo/avisos/prueba", |req, ctx| {
            manejar(avisos::enviar_prueba(req, ctx))
        })
        .post_async("/api/yo/notificaciones/suscripcion", |req, ctx| {
            manejar(avisos::suscribir(req, ctx))
        })
        .delete_async("/api/yo/notificaciones/suscripcion", |req, ctx| {
            manejar(avisos::desuscribir(req, ctx))
        })
        .post_async("/api/yo/notificaciones/estado", |req, ctx| {
            manejar(avisos::estado_equipo(req, ctx))
        })
        .post_async("/api/yo/notificaciones/prueba", |req, ctx| {
            manejar(avisos::enviar_prueba_push(req, ctx))
        })
        .get_async("/api/conexiones", |req, ctx| {
            manejar(conexiones::listar(req, ctx))
        })
        .post_async("/api/conexiones/:id/revocar", |req, ctx| {
            manejar(conexiones::revocar(req, ctx))
        })
        .get_async("/api/conexiones/solicitudes/:id", |req, ctx| {
            manejar(conexiones::ver_solicitud(req, ctx))
        })
        .post_async("/api/conexiones/solicitudes/:id", |req, ctx| {
            manejar(conexiones::decidir(req, ctx))
        })
        .get_async("/api/equipos", |req, ctx| {
            manejar(catalogos::listar_equipos(req, ctx))
        })
        .post_async("/api/equipos", |req, ctx| {
            manejar(catalogos::crear_equipo(req, ctx))
        })
        .patch_async("/api/equipos/:id", |req, ctx| {
            manejar(catalogos::editar_equipo(req, ctx))
        })
        .get_async("/api/usuarios", |req, ctx| {
            manejar(catalogos::listar_usuarios(req, ctx))
        })
        .post_async("/api/usuarios", |req, ctx| {
            manejar(catalogos::crear_usuario(req, ctx))
        })
        .patch_async("/api/usuarios/:id", |req, ctx| {
            manejar(catalogos::editar_usuario(req, ctx))
        })
        .post_async("/api/usuarios/:id/restablecer", |req, ctx| {
            manejar(catalogos::restablecer(req, ctx))
        })
        .get_async("/api/personas", |req, ctx| {
            manejar(personas::listar(req, ctx))
        })
        .get_async("/api/categorias", |req, ctx| {
            manejar(categorias::listar(req, ctx))
        })
        .post_async("/api/categorias", |req, ctx| {
            manejar(categorias::crear(req, ctx))
        })
        .patch_async("/api/categorias/:id", |req, ctx| {
            manejar(categorias::editar(req, ctx))
        })
        .delete_async("/api/categorias/:id", |req, ctx| {
            manejar(categorias::eliminar(req, ctx))
        })
        .get_async("/api/ausencias", |req, ctx| {
            manejar(ausencias::listar(req, ctx))
        })
        .post_async("/api/ausencias", |req, ctx| {
            manejar(ausencias::crear(req, ctx))
        })
        .get_async("/api/ausencias/:id/actividades", |req, ctx| {
            manejar(ausencias::actividades(req, ctx))
        })
        .put_async("/api/ausencias/:id", |req, ctx| {
            manejar(ausencias::guardar(req, ctx))
        })
        .post_async("/api/ausencias/:id/rechazar", |req, ctx| {
            manejar(ausencias::rechazar(req, ctx))
        })
        .post_async("/api/ausencias/:id/cancelar", |req, ctx| {
            manejar(ausencias::cancelar(req, ctx))
        })
        .get_async("/api/hoy", |req, ctx| manejar(hoy::ver(req, ctx)))
        .get_async("/api/calendario", |req, ctx| {
            manejar(calendario::ver(req, ctx))
        })
        .get_async("/api/busqueda", |req, ctx| manejar(busqueda::ver(req, ctx)))
        .get_async("/api/estadisticas", |req, ctx| {
            manejar(estadisticas::ver(req, ctx))
        })
        .get_async("/api/mcp/cumplimiento", |req, ctx| {
            manejar(mcp_cumplimiento::ver(req, ctx))
        })
        .get_async("/api/reporte", |req, ctx| manejar(reportes::ver(req, ctx)))
        .get_async("/api/reportes/xlsx", |req, ctx| {
            manejar(reportes::xlsx(req, ctx))
        })
        .get_async("/api/auditoria", |req, ctx| {
            manejar(auditoria::ver(req, ctx))
        })
        .get_async("/api/respaldo", |req, ctx| manejar(respaldo::ver(req, ctx)))
        .post_async("/api/respaldo", |req, ctx| {
            manejar(respaldo::bajar(req, ctx))
        })
        .get_async("/api/festivos", |req, ctx| manejar(festivos::ver(req, ctx)))
        .get_async("/api/administracion/festivos", |req, ctx| {
            manejar(festivos::listar(req, ctx))
        })
        .post_async("/api/administracion/festivos", |req, ctx| {
            manejar(festivos::agregar(req, ctx))
        })
        .patch_async("/api/administracion/festivos/:fecha", |req, ctx| {
            manejar(festivos::renombrar(req, ctx))
        })
        .delete_async("/api/administracion/festivos/:fecha", |req, ctx| {
            manejar(festivos::quitar(req, ctx))
        })
        .get_async("/api/administracion/avisos/estado", |req, ctx| {
            manejar(estado_avisos::ver(req, ctx))
        })
        .post_async("/api/series/vista-previa", |req, ctx| {
            manejar(series::vista_previa(req, ctx))
        })
        .get_async("/api/series", |req, ctx| manejar(series::listar(req, ctx)))
        .post_async("/api/series", |req, ctx| manejar(series::crear(req, ctx)))
        .get_async("/api/series/:id", |req, ctx| manejar(series::ver(req, ctx)))
        .patch_async("/api/series/:id", |req, ctx| {
            manejar(series::editar(req, ctx))
        })
        .delete_async("/api/series/:id", |req, ctx| {
            manejar(series::eliminar(req, ctx))
        })
        .post_async("/api/series/:id/cortar", |req, ctx| {
            manejar(series::cortar(req, ctx))
        })
        .post_async("/api/series/:id/pausas", |req, ctx| {
            manejar(pausas::crear(req, ctx))
        })
        .patch_async("/api/series/:id/pausas/:pausa_id", |req, ctx| {
            manejar(pausas::cerrar(req, ctx))
        })
        .delete_async("/api/series/:id/pausas/:pausa_id", |req, ctx| {
            manejar(pausas::quitar(req, ctx))
        })
        .put_async("/api/series/:id/ocurrencias/:fecha", |req, ctx| {
            manejar(ocurrencias::resolver(req, ctx))
        })
        .put_async(
            "/api/series/:id/ocurrencias/:fecha/subtareas/:subtarea_id",
            |req, ctx| manejar(ocurrencias::marcar_subtarea(req, ctx)),
        )
        .put_async("/api/subtareas/:id/ocurrencias/:fecha", |req, ctx| {
            manejar(ocurrencias::marcar_por_subtarea(req, ctx))
        })
        .post_async("/api/series/:id/subtareas", |req, ctx| {
            manejar(subtareas::agregar(req, ctx))
        })
        .put_async("/api/series/:id/subtareas/orden", |req, ctx| {
            manejar(subtareas::reordenar(req, ctx))
        })
        .patch_async("/api/subtareas/:id", |req, ctx| {
            manejar(subtareas::renombrar(req, ctx))
        })
        .delete_async("/api/subtareas/:id", |req, ctx| {
            manejar(subtareas::quitar(req, ctx))
        })
        .or_else_any_method_async("/*resto", |_, _| async {
            responder(Err(ErrorApi::NoEncontrado))
        })
        .run(req, env)
        .await;
    match resultado {
        Ok(respuesta) if respuesta.status_code() == METODO_NO_PERMITIDO => {
            respuesta_de_error(&ErrorApi::NoEncontrado)
        }
        Ok(respuesta) => Ok(respuesta),
        Err(error) => respuesta_de_error(&ErrorApi::Interno(error.to_string())),
    }
}

/// Lo que una llamada interna MCP con conexión válida deja para registrar después de enrutar.
struct RegistroMcp {
    llamada: guardia::LlamadaMcp,
    ruta: String,
    ahora_ms: i64,
}

/// Con `X-Kairos-Interno`, las guardias del modo interno MCP ([`guardias_mcp`]); sin él, las
/// de siempre ([`guardias_sesion`]). El registro solo existe si la conexión resultó válida.
async fn guardias(req: &Request, env: &Env) -> (Resultado<DatosRuta>, Option<RegistroMcp>) {
    match guardia::encabezado(req, mcp::ENCABEZADO_INTERNO) {
        Some(secreto) => guardias_mcp(req, env, &secreto).await,
        None => (guardias_sesion(req, env).await, None),
    }
}

/// Modo interno MCP, en orden: secreto (si no, 404) → ruta de la lista cerrada (si no, 404) →
/// conexión vigente del usuario con el scope (si no, 401) → la consulta solo pide lo del dueño,
/// sin `equipo` ni otro `usuario` (si no, 404; [`RUTA_MCP_CUMPLIMIENTO`] admite `equipo`, que
/// autoriza ella misma y solo devuelve cifras, pero no otro `usuario`) → usuario activo y no restringido (si no, 401)
/// → límites diarios (si no, 429). Sin Access, cookie ni comprobación de `Origin`.
async fn guardias_mcp(
    req: &Request,
    env: &Env,
    secreto: &str,
) -> (Resultado<DatosRuta>, Option<RegistroMcp>) {
    if !mcp::secreto_valido(Some(secreto), &guardia::secreto_interno(env)) {
        return (Err(ErrorApi::NoEncontrado), None);
    }
    let ruta = req.path();
    let Some(permiso) = mcp::permiso_de(&guardia::metodo(req), &ruta) else {
        return (Err(ErrorApi::NoEncontrado), None);
    };
    let bd = match datos::bd(env) {
        Ok(bd) => bd,
        Err(error) => return (Err(error), None),
    };
    let llamada = match guardia::conexion_mcp(req, &bd, permiso).await {
        Ok(llamada) => llamada,
        Err(error) => return (Err(error), None),
    };
    let ahora_ms = guardia::ahora_ms(req, env);
    let datos = if consulta_propia(req, &ruta, llamada.usuario_id) {
        guardia::contexto_mcp(env, &bd, &llamada, permiso, ahora_ms)
            .await
            .map(DatosRuta::Sesion)
    } else {
        Err(ErrorApi::NoEncontrado)
    };
    let registro = RegistroMcp {
        llamada,
        ruta,
        ahora_ms,
    };
    (datos, Some(registro))
}

/// `true` si la consulta de la URL no pide `equipo` ni un `usuario` distinto de `usuario_id`.
/// En [`RUTA_MCP_CUMPLIMIENTO`] se admite `equipo` (lo autoriza la ruta), pero no lo demás.
fn consulta_propia(req: &Request, ruta: &str, usuario_id: i64) -> bool {
    req.url().is_ok_and(|url| {
        let pares = url.query_pairs().collect::<Vec<_>>();
        let pares = pares.iter().map(|(c, v)| (c.as_ref(), v.as_ref()));
        if ruta == RUTA_MCP_CUMPLIMIENTO {
            mcp::consulta_propia_salvo_equipo(pares, usuario_id)
        } else {
            mcp::consulta_propia(pares, usuario_id)
        }
    })
}

/// Guardias en orden: origen → Access → sesión (con modo restringido). La ruta dev de los
/// avisos responde 404 fuera del modo dev, antes que nada.
async fn guardias_sesion(req: &Request, env: &Env) -> Resultado<DatosRuta> {
    let ruta = req.path();
    let ruta_dev = ruta == RUTA_DEV_AVISOS;
    if ruta_dev && !guardia::es_modo_dev(req, env) {
        return Err(ErrorApi::NoEncontrado);
    }
    let metodo = guardia::metodo(req);
    let url = req.url().map_err(|_| ErrorApi::SinPermiso)?;
    let origen = req.headers().get("Origin").ok().flatten();
    if !reglas::origen_valido(&metodo, origen.as_deref(), url.as_str()) {
        return Err(ErrorApi::SinPermiso);
    }
    if ruta == RUTA_PUBLICA || ruta_dev {
        return Ok(DatosRuta::Publica);
    }
    let correo = guardia::correo_de_access(req, env).await?;
    if metodo == "POST" && ruta == RUTA_SESION {
        return Ok(DatosRuta::Access(correo));
    }
    Ok(DatosRuta::Sesion(
        guardia::exigir_sesion(req, env, &correo).await?,
    ))
}

/// Correo de Access del usuario; `NoAutenticado` si la ruta no pasó por Access.
pub fn correo_autenticado(ctx: &RouteContext<DatosRuta>) -> Resultado<&str> {
    match &ctx.data {
        DatosRuta::Access(correo) => Ok(correo),
        DatosRuta::Sesion(contexto) => Ok(&contexto.correo),
        DatosRuta::Publica => Err(ErrorApi::NoAutenticado),
    }
}

/// Contexto de la sesión; `NoAutenticado` si la ruta no exigió sesión.
pub fn contexto(ctx: &RouteContext<DatosRuta>) -> Resultado<&Contexto> {
    match &ctx.data {
        DatosRuta::Sesion(contexto) => Ok(contexto),
        _ => Err(ErrorApi::NoAutenticado),
    }
}

/// Primer valor del parámetro de consulta `nombre` (repetido, vale el primero).
pub fn parametro(req: &Request, nombre: &str) -> Resultado<Option<String>> {
    let url = req
        .url()
        .map_err(|e| ErrorApi::Interno(format!("URL: {e}")))?;
    Ok(url
        .query_pairs()
        .find(|(clave, _)| clave == nombre)
        .map(|(_, valor)| valor.into_owned()))
}

/// Lee `usuario` o `equipo` de la consulta, carga lo necesario y autoriza: 404 si no alcanza.
///
/// Sin parámetros es el propio actor. `usuario` debe ser una cuenta activa que el actor
/// alcance (`VerDe`); `equipo`, un equipo que exista y que el actor pueda ver (`VerEquipo`).
pub async fn alcance_autorizado(
    req: &Request,
    bd: &D1Database,
    actor: &Actor,
) -> Resultado<Alcance> {
    let usuario = parametro(req, "usuario")?;
    let equipo = parametro(req, "equipo")?;
    let alcance = alcance_pedido(usuario.as_deref(), equipo.as_deref(), actor.id)?;
    let autorizado = match alcance {
        // El actor tiene sesión válida: su cuenta está activa.
        Alcance::Persona(id) if id == actor.id => {
            permisos::puede(actor, &Accion::VerDe(&Persona::de(actor)))
        }
        Alcance::Persona(id) => match datos::personas::activa(bd, id).await? {
            Some(fila) => permisos::puede(actor, &Accion::VerDe(&fila.persona())),
            None => false,
        },
        Alcance::Equipo(id) => {
            permisos::puede(actor, &Accion::VerEquipo(Some(id))) && equipos::existe(bd, id).await?
        }
    };
    if autorizado {
        Ok(alcance)
    } else {
        Err(ErrorApi::NoEncontrado)
    }
}

/// Cuerpo JSON (objeto) de la petición; vacío equivale a `{}`.
pub async fn leer_cuerpo(req: &mut Request) -> Resultado<Value> {
    let texto = req.text().await.map_err(|_| ErrorApi::Validacion {
        mensaje: entrada::MENSAJE_JSON_INVALIDO.to_string(),
        campo: None,
    })?;
    entrada::cuerpo_desde_texto(&texto)
}

/// Clave AES del secreto TOTP (`CLAVE_TOTP`); si falta o es inválida, `Interno`. Como con
/// `RESEND_API_KEY`, que no esté en `wrangler.toml` lo comprueba `pruebas_configuracion`.
pub fn clave_totp(env: &Env) -> Resultado<[u8; cifrado::LONGITUD_CLAVE]> {
    let secreto = env
        .secret("CLAVE_TOTP")
        .map_err(|_| ErrorApi::Interno("falta CLAVE_TOTP".to_string()))?;
    cifrado::clave_desde_secreto(&secreto.to_string())
}

/// Respuesta 200 con cuerpo JSON.
pub fn json_ok(valor: &Value) -> Resultado<Response> {
    Response::from_json(valor).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))
}

/// Respuesta 204 sin cuerpo.
pub fn sin_contenido() -> Resultado<Response> {
    Response::empty()
        .map(|r| r.with_status(SIN_CONTENIDO))
        .map_err(|e| ErrorApi::Interno(format!("respuesta: {e}")))
}

/// Agrega `Set-Cookie` a una respuesta.
pub fn con_cookie(mut respuesta: Response, cookie: &str) -> Resultado<Response> {
    respuesta
        .headers_mut()
        .set("Set-Cookie", cookie)
        .map_err(|e| ErrorApi::Interno(format!("Set-Cookie: {e}")))?;
    Ok(respuesta)
}

/// Espera a un manejador que devuelve `Resultado<Response>` y traduce su error.
pub async fn manejar(
    manejador: impl Future<Output = Resultado<Response>>,
) -> worker::Result<Response> {
    match manejador.await {
        Ok(respuesta) => Ok(respuesta),
        Err(error) => respuesta_de_error(&error),
    }
}

/// Convierte el resultado de una ruta en respuesta HTTP con cuerpo JSON.
fn responder(resultado: Resultado<Value>) -> worker::Result<Response> {
    match resultado {
        Ok(valor) => Response::from_json(&valor),
        Err(error) => respuesta_de_error(&error),
    }
}

/// Respuesta `{ "error": ... }` con el estado del error (y `Retry-After` si lo lleva); el
/// detalle interno solo va a la bitácora.
fn respuesta_de_error(error: &ErrorApi) -> worker::Result<Response> {
    if let Some(detalle) = error.detalle_interno() {
        console_error!("error interno: {detalle}");
    }
    let mut respuesta = Response::from_json(&error.cuerpo())?.with_status(error.estado());
    if let Some(segundos) = error.reintentar_en() {
        respuesta
            .headers_mut()
            .set("Retry-After", &segundos.to_string())?;
    }
    Ok(respuesta)
}
