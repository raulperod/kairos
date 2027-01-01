//! Revisor de avisos (solo wasm32): en cada pasada decide quién recibe qué aviso y, por cada
//! canal encendido, lo arma y lo envía: el correo por Resend y la notificación push a todos los
//! equipos suscritos de la persona. Lo dispara el Cron Trigger (`lib.rs`, cada 5 minutos) y,
//! solo en modo dev, `POST /api/dev/avisos/correr` (con `X-Dev-Ahora`).
//!
//! Cada aviso se aparta en `avisos_enviados` antes de enviarlo, por separado en cada canal (la
//! notificación con el tipo `{tipo}_push`): si ya estaba, no se repite. El apartado se confirma
//! tras enviar y, si nadie lo confirma ni lo suelta, vence y se retoma. Un canal no detiene al
//! otro: el tope, la cuota y la pausa de Resend son solo del correo.
//! Los registros (`console_*`) y el `Informe` llevan solo ids y tipos: nunca correos, nombres,
//! `endpoint` ni claves.

use super::guardia::{self, zona_horaria};
use super::series::a_json;
use super::{DatosRuta, contexto, json_ok, leer_cuerpo, sin_contenido};
use crate::actividades::{
    ACargoPedido, Alcance, AvisoActividad, Estadisticas, FilaPausa, FilaSerie, Filtros, Hoy,
    SemanalEquipo, SituacionItem, armar_hoy, ausencias_de_la_semana, desde_ventana, estadisticas,
    personas_del_alcance, repeticion, resumen_dia, semana_de_las_ausencias, semanal_equipo,
};
use crate::ausencias::filas::EstadoAusencia;
use crate::ausencias::filas::Tramo;
use crate::avisos::asignaciones::{Asignacion, Para, VENTANA_ASIGNACION_MINUTOS, asignaciones};
use crate::avisos::ausencias::{
    AvisoAusencia, Cuenta, al_dia, avisos_de_ausencia, destinatarios_de_solicitud,
};
use crate::avisos::calendario::{
    Cupo, ESPERA_PRUEBA_MINUTOS, TipoAviso, avisos_activos, clave_idempotencia, clave_previo, cupo,
    inicio_dia_utc, libre_para_prueba_ms, previo_cruza_medianoche, siguiente_dia_utc_ms,
    toca_previo, toca_resumen, toca_semanal,
};
pub use crate::avisos::envio::Informe;
use crate::avisos::envio::se_suelta;
use crate::avisos::estado::{Problema, Seccion};
use crate::avisos::preferencias::{CAMPOS_PUSH, Preferencias};
use crate::correo::resend::{self, ConfigCorreo, FalloEnvio};
use crate::correo::{self, Correo};
use crate::datos::ausencias::{self as datos_ausencias, AusenciaListada};
use crate::datos::avisos::Reclamados;
use crate::datos::avisos::{self as registro, Destinatario};
use crate::datos::notificaciones::{self as suscripciones, Suscripcion};
use crate::datos::{self, auditoria, equipos, estado_avisos, personas, series, usuarios};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{Actor, Rol};
use crate::push::cifrado as push_cifrado;
use crate::push::endpoints::servicio;
use crate::push::envio::{
    self as push_envio, ConfigPush, ResultadoPush, TTL_ASIGNACION_S, TTL_PRUEBA_S, TTL_RESUMEN_S,
    TTL_SEMANAL_S, ttl_previo,
};
use crate::push::mensajes::{self, Notificacion};
use crate::push::vapid;
use crate::recurrencia::{Serie, proximas};
use crate::reloj;
use chrono::{Days, NaiveDate, NaiveDateTime, NaiveTime};
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};
use std::time::Duration;
use worker::{D1Database, Delay, Env, Request, Response, RouteContext, console_error, console_log};

const MINUTO_MS: i64 = 60_000;
/// Pausa entre dos envíos de una misma pasada: Resend admite por omisión 2 peticiones por
/// segundo por cuenta, y a las 07:30 salen muchos resúmenes juntos.
const PAUSA_ENTRE_ENVIOS_MS: u64 = 600;
/// Cuánto dura un apartado sin confirmar antes de que otra pasada lo retome. Sobra para lo que
/// dura una pasada.
const APARTADO_MS: i64 = 15 * MINUTO_MS;
/// Notificaciones de un tipo a una persona en una pasada. Las que falten salen en la siguiente si
/// sigue abierta su ventana (con el previo de 5 minutos no hay otra): así miles de actividades a la
/// misma hora no frenan los avisos de los demás.
const PUSH_POR_PASADA: u32 = 50;
/// Servicios de push sin respuesta que se le esperan a una persona en una pasada.
const COLGADOS_POR_PERSONA: u32 = 2;
/// Por quien asigna (o pide o decide ausencias) y pasada: cambios por avisar a cada persona (así
/// quien no los puede recibir no frena los de las demás) y, de las series, cuántas se leen para
/// saber si su aviso sigue vigente. Lo demás queda para la pasada siguiente.
const AVISOS_POR_AUTOR: u32 = 25;
const LECTURAS_POR_AUTOR: u32 = 200;
/// Hacia atrás, lo que puede haberse apartado de los previos de hoy y de mañana.
const RECLAMOS_MS: i64 = 48 * 60 * MINUTO_MS;
/// Días entre la semana revisada y la anterior.
const SEMANA: Days = Days::new(7);

/// Quiénes reciben el aviso de una asignación: la persona (si es `PersonaFueraDe`, solo si
/// hoy no es miembro de ese equipo), o cada miembro del equipo que no esté en `excepto`.
fn destinatarios_de<'a>(para: &Para, destinatarios: &'a [Destinatario]) -> Vec<&'a Destinatario> {
    destinatarios
        .iter()
        .filter(|d| para.alcanza(d.id, d.equipo_id))
        .collect()
}

/// Lo que lleva en una sección de la pasada quien hizo los cambios que se avisan.
#[derive(Default)]
struct Autor {
    /// Series leídas, hasta [`LECTURAS_POR_AUTOR`].
    lecturas: u32,
    /// Cambios vigentes por avisar a cada persona, hasta [`AVISOS_POR_AUTOR`].
    avisos: HashMap<i64, u32>,
    /// Ya no tiene parte del tope de correos ([`Cupo::SinParte`]): no se vuelve a consultar.
    sin_correo: bool,
}

impl Autor {
    /// Si todavía le toca avisar a `usuario_id` en esta pasada.
    fn le_toca(&self, usuario_id: i64) -> bool {
        self.avisos
            .get(&usuario_id)
            .is_none_or(|n| *n < AVISOS_POR_AUTOR)
    }

    fn anotar(&mut self, usuario_id: i64) {
        *self.avisos.entry(usuario_id).or_default() += 1;
    }
}

/// Lo leído para avisar de una asignación (ver `Pasada::aviso_de_asignacion`): lo mismo para
/// todos sus destinatarios.
struct AvisoAsignacion {
    aviso: AvisoActividad,
    asignada_por: String,
    /// A cargo de quién está la serie ahora.
    a_cargo: ACargoPedido,
}

impl AvisoAsignacion {
    /// `d` sigue a cargo: está en la lista, o es del equipo de una serie del equipo entero.
    fn sigue_a_cargo(&self, d: &Destinatario) -> bool {
        match &self.a_cargo {
            ACargoPedido::Personas(ids) => ids.contains(&d.id),
            ACargoPedido::Equipo(equipo) => d.equipo_id == Some(*equipo),
        }
    }
}

/// Lo que el semanal lee una sola vez para todas las personas.
#[derive(Default)]
struct CacheSemanal {
    /// Id y nombre de cada equipo.
    nombres: Option<Vec<(i64, String)>>,
    /// Equipos con personas activas.
    con_personas: Option<BTreeSet<i64>>,
    /// Cada equipo ya leído; `None` si la lectura falló (el error ya se anotó).
    calculados: HashMap<i64, Option<SemanalEquipo>>,
}

/// Lo que comparte una pasada: configuración, el "ahora" y el informe que se va llenando.
struct Pasada {
    bd: D1Database,
    correo: ConfigCorreo,
    /// `URL_PUBLICA`, base de los enlaces de los correos.
    base: String,
    zona: String,
    tope: u32,
    ahora_ms: i64,
    ahora_iso: String,
    /// Fecha y hora local (`ZONA_HORARIA`).
    ahora: NaiveDateTime,
    informe: Informe,
    /// La sección que se está revisando: a ella se le anotan los errores de la base.
    seccion: Seccion,
    /// El correo ya no envía más en esta pasada (tope, cuota, sin respuesta de Resend o el
    /// fusible de la base). Las notificaciones siguen, salvo que sea el fusible de la base
    /// (`Informe::fusible_bd`).
    detenida: bool,
    /// A quién ya no le salen previos por correo en esta pasada (ver [`Cupo::SinParte`]): no se
    /// vuelve a consultar por cada actividad que le quede.
    sin_previos: BTreeSet<i64>,
    /// Correos intentados en esta pasada (para la pausa entre uno y otro).
    intentos: u32,
    /// VAPID; `None` si falta la configuración: la pasada envía solo correos.
    push: Option<ConfigPush>,
    /// El fusible: los servicios de push que no respondieron (ver `push::envio::activa_el_fusible`).
    /// A sus equipos ya no se les intenta en esta pasada, para que lo demás no espere; los equipos
    /// de otros servicios y los correos siguen.
    sin_respuesta: BTreeSet<String>,
    /// Notificaciones por persona y tipo en esta pasada, hasta [`PUSH_POR_PASADA`].
    push_por_persona: HashMap<(i64, &'static str), u32>,
    /// Servicios que no respondieron, por persona, hasta [`COLGADOS_POR_PERSONA`].
    colgados: HashMap<i64, u32>,
    /// Los equipos de cada persona, leídos una vez por pasada (otra si alguno ya no existía).
    equipos: HashMap<i64, Vec<Suscripcion>>,
}

/// Una pasada completa: asignaciones, ausencias, previos, resúmenes y semanal, en ese orden. Un
/// error de la base no corta las demás secciones ni a las demás personas; al tercero, la pasada
/// se detiene. Solo es fatal no poder leer los destinatarios.
pub async fn correr(env: &Env, ahora_ms: i64) -> Resultado<Informe> {
    let mut pasada = Pasada::nueva(env, ahora_ms)?;
    let destinatarios = registro::destinatarios(&pasada.bd, &pasada.ahora_iso).await?;
    for seccion in Seccion::TODAS {
        if pasada.informe.fusible_bd() {
            break;
        }
        pasada.seccion = seccion;
        let resultado = match seccion {
            Seccion::Asignaciones => pasada.asignaciones(&destinatarios).await,
            Seccion::Ausencias => pasada.ausencias(&destinatarios).await,
            Seccion::Previos => pasada.previos(&destinatarios).await,
            Seccion::Resumenes => pasada.resumenes(&destinatarios).await,
            Seccion::Semanales => pasada.semanales(&destinatarios).await,
        };
        if let Err(error) = resultado {
            pasada.error_bd(&error);
        }
    }
    Ok(pasada.informe)
}

/// Días que se conservan las filas de `estado_avisos`.
const DIAS_DE_ESTADO: u64 = 30;

/// [`correr`] y suma su resultado a la fila del día en `estado_avisos`; una pasada que no pudo
/// empezar también se anota. Si anotar falla, solo se registra. Devuelve lo de [`correr`].
pub async fn correr_y_anotar(env: &Env, ahora_ms: i64) -> Resultado<Informe> {
    let resultado = correr(env, ahora_ms).await;
    let anotado = match &resultado {
        Ok(informe) => anotar_pasada(env, ahora_ms, informe).await,
        Err(_) => {
            let mut informe = Informe::default();
            informe.anotar_problema(Problema::NoEmpezo);
            anotar_pasada(env, ahora_ms, &informe).await
        }
    };
    if let Err(error) = anotado {
        console_error!("avisos: no se pudo anotar la pasada: {error:?}");
    }
    resultado
}

async fn anotar_pasada(env: &Env, ahora_ms: i64, informe: &Informe) -> Resultado<()> {
    let hoy = reloj::hoy_en_zona(ahora_ms, &zona_horaria(env)?)?;
    let borrar_antes = hoy
        .checked_sub_days(Days::new(DIAS_DE_ESTADO))
        .ok_or_else(|| ErrorApi::Interno("fecha fuera de rango".to_string()))?;
    estado_avisos::anotar(
        &datos::bd(env)?,
        hoy,
        &reloj::instante_iso(ahora_ms),
        informe,
        borrar_antes,
    )
    .await
}

/// Solo con ACCESS_MODO=dev (si no, 404): POST /api/dev/avisos/correr, usa X-Dev-Ahora; responde el Informe.
pub async fn correr_dev(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    if !guardia::es_modo_dev(&req, &ctx.env) {
        return Err(ErrorApi::NoEncontrado);
    }
    let informe = correr_y_anotar(&ctx.env, guardia::ahora_ms(&req, &ctx.env)).await?;
    json_ok(&a_json(&informe)?)
}

/// Manejo del Cron Trigger: no hace nada si `AVISOS_ACTIVOS` no es `"si"`. El resultado (o el
/// fallo) va a la bitácora.
pub async fn programado(env: &Env, instante_ms: f64) {
    let activos = env.var("AVISOS_ACTIVOS").map(|v| v.to_string()).ok();
    if !avisos_activos(activos.as_deref()) {
        return;
    }
    // `scheduledTime` son milisegundos Unix enteros: el `as` no pierde nada.
    let ahora_ms = instante_ms as i64;
    match correr_y_anotar(env, ahora_ms).await {
        Ok(informe) => console_log!("avisos: pasada terminada: {informe:?}"),
        Err(error) => console_error!("avisos: la pasada falló: {error:?}"),
    }
}

/// Variable obligatoria (recortada); si falta o queda vacía, `Interno`.
fn variable(env: &Env, nombre: &str) -> Resultado<String> {
    env.var(nombre)
        .map(|v| v.to_string().trim().to_string())
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| ErrorApi::Interno(format!("falta {nombre}")))
}

/// Cliente de Resend: `RESEND_URL`, `AVISOS_REMITENTE` y la clave secreta `RESEND_API_KEY`.
///
/// El Worker no distingue un secreto de una variable de `[vars]` (los dos llegan como texto y
/// `Env::secret` lee también las variables): que la clave nunca esté en `wrangler.toml` lo
/// comprueba `pruebas_configuracion`. Las pruebas la pasan con `--var`.
fn config_correo(env: &Env) -> Resultado<ConfigCorreo> {
    let clave = env
        .secret("RESEND_API_KEY")
        .map_err(|_| ErrorApi::Interno("falta RESEND_API_KEY".to_string()))?
        .to_string();
    Ok(ConfigCorreo {
        url: variable(env, "RESEND_URL")?,
        clave,
        remitente: variable(env, "AVISOS_REMITENTE")?,
    })
}

/// Lo que hay para enviar notificaciones.
enum EstadoPush {
    Listo(ConfigPush),
    /// Falta alguna variable (el error la nombra): así queda mientras no se configuren.
    SinClaves(ErrorApi),
    /// `VAPID_PUBLICA` y `VAPID_PRIVADA` no son un par válido: cada envío se perdería.
    NoCorresponden(ErrorApi),
}

/// [`config_push`] y, si no falta nada, la revisión de que las claves sean del mismo par.
fn estado_push(env: &Env) -> EstadoPush {
    match config_push(env) {
        Err(error) => EstadoPush::SinClaves(error),
        Ok(config) => match vapid::par_valido(&config.privada, &config.publica) {
            Ok(()) => EstadoPush::Listo(config),
            Err(error) => EstadoPush::NoCorresponden(error),
        },
    }
}

/// VAPID: la clave secreta `VAPID_PRIVADA`, `VAPID_PUBLICA` y, como asunto, `URL_PUBLICA`. Como
/// con `RESEND_API_KEY`, que la privada no esté en `wrangler.toml` lo comprueba
/// `pruebas_configuracion`. El error solo nombra lo que falta, nunca un valor.
fn config_push(env: &Env) -> Resultado<ConfigPush> {
    let privada = env
        .secret("VAPID_PRIVADA")
        .map(|v| v.to_string().trim().to_string())
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| ErrorApi::Interno("falta VAPID_PRIVADA".to_string()))?;
    Ok(ConfigPush {
        sub: variable(env, "URL_PUBLICA")?,
        privada,
        publica: variable(env, "VAPID_PUBLICA")?,
    })
}

impl Pasada {
    fn nueva(env: &Env, ahora_ms: i64) -> Resultado<Pasada> {
        let zona = zona_horaria(env)?;
        let tope = variable(env, "AVISOS_TOPE_DIARIO")?
            .parse::<u32>()
            .map_err(|_| ErrorApi::Interno("AVISOS_TOPE_DIARIO inválido".to_string()))?;
        let mut informe = Informe::default();
        // Sin VAPID no hay notificaciones, pero el correo sale igual. Es un aviso, no un error:
        // así queda mientras Raul no guarde las claves.
        let push = match estado_push(env) {
            EstadoPush::Listo(config) => Some(config),
            EstadoPush::SinClaves(error) => {
                console_log!("avisos: esta pasada no envía notificaciones: {error:?}");
                None
            }
            EstadoPush::NoCorresponden(error) => {
                informe.anotar_problema(Problema::ClavesVapid);
                console_error!(
                    "avisos: las claves VAPID no corresponden; esta pasada no envía notificaciones: {error:?}"
                );
                None
            }
        };
        Ok(Pasada {
            bd: datos::bd(env)?,
            correo: config_correo(env)?,
            base: variable(env, "URL_PUBLICA")?,
            ahora: reloj::fecha_hora_en_zona(ahora_ms, &zona)?,
            zona,
            tope,
            ahora_ms,
            ahora_iso: reloj::instante_iso(ahora_ms),
            informe,
            seccion: Seccion::Asignaciones,
            detenida: false,
            sin_previos: BTreeSet::new(),
            intentos: 0,
            push,
            sin_respuesta: BTreeSet::new(),
            push_por_persona: HashMap::new(),
            colgados: HashMap::new(),
            equipos: HashMap::new(),
        })
    }

    /// Anota un error de la base en la sección que se está revisando; al tercero de la pasada,
    /// la detiene.
    fn error_bd(&mut self, error: &ErrorApi) {
        console_error!(
            "avisos: falló la sección {}: {error:?}",
            self.seccion.codigo()
        );
        if self.informe.anotar_error_bd(self.seccion) {
            self.detenida = true;
        }
    }

    /// Actividades que alguien dejó a cargo de otras personas o de un equipo en los últimos
    /// 60 minutos. Una asignación al equipo va a cada miembro que no esté en `excepto`. Se
    /// salta (sin error) si la serie ya no existe, la persona ya no está a cargo (o ya no es
    /// del equipo) o no recibe avisos. La serie y quien asignó se leen una sola vez por
    /// asignación, y solo si algún destinatario tiene un canal que mandar.
    async fn asignaciones(&mut self, destinatarios: &[Destinatario]) -> Resultado<()> {
        let desde = reloj::instante_iso(self.ahora_ms - VENTANA_ASIGNACION_MINUTOS * MINUTO_MS);
        let entradas = registro::entradas_de_series(&self.bd, &desde).await?;
        if entradas.is_empty() {
            return Ok(());
        }
        let hechos = self.asignaciones_hechas(&desde).await?;
        let mut autores: HashMap<i64, Autor> = HashMap::new();
        for a in asignaciones(&entradas) {
            let autor = autores.entry(a.asignada_por).or_default();
            if autor.lecturas >= LECTURAS_POR_AUTOR {
                continue;
            }
            let mut leida = None;
            for d in destinatarios_de(&a.para, destinatarios) {
                if self.informe.fusible_bd() {
                    return Ok(());
                }
                if let Err(error) = self.asignacion(&a, d, &hechos, autor, &mut leida).await {
                    self.error_bd(&error);
                }
            }
            autor.lecturas += u32::from(leida.is_some());
        }
        Ok(())
    }

    /// Los avisos de asignaciones y ausencias ya reclamados desde `desde`, de todas las personas:
    /// una consulta por pasada, y no una por persona y cambio.
    async fn asignaciones_hechas(&self, desde: &str) -> Resultado<Reclamados> {
        let tipos = [TipoAviso::Asignacion, TipoAviso::AsignacionPush];
        registro::reclamados(&self.bd, None, tipos, desde, &self.ahora_iso).await
    }

    /// El aviso de una asignación a una persona, por cada canal encendido. `leida` guarda
    /// [`aviso_de_asignacion`](Self::aviso_de_asignacion) entre los destinatarios de `a`: se
    /// llena con el primero que lo necesita. Si la lectura falla queda en `Some(None)`: el error se devuelve una sola vez y los demás destinatarios se saltan.
    async fn asignacion(
        &mut self,
        a: &Asignacion,
        d: &Destinatario,
        hechos: &Reclamados,
        autor: &mut Autor,
        leida: &mut Option<Option<AvisoAsignacion>>,
    ) -> Resultado<()> {
        // Ya se leyó y no hay nada que avisar (o falló), o ya van muchos para esta persona.
        if matches!(leida, Some(None)) || !autor.le_toca(d.id) {
            return Ok(());
        }
        let clave = a.auditoria_id.to_string();
        let por_correo = self.asignacion_por_correo(d, &clave, hechos, autor);
        let equipos = self.equipos_de_asignacion(d, &clave, hechos).await;
        if !por_correo && equipos.is_empty() {
            return Ok(());
        }
        if leida.is_none() {
            match self.aviso_de_asignacion(a).await {
                Ok(aviso) => *leida = Some(aviso),
                Err(error) => {
                    *leida = Some(None);
                    return Err(error);
                }
            }
        }
        let Some(Some(leida)) = leida.as_ref() else {
            return Ok(());
        };
        if !leida.sigue_a_cargo(d) {
            return Ok(());
        }
        autor.anotar(d.id);
        let (aviso, asignada_por) = (&leida.aviso, &leida.asignada_por);
        if por_correo {
            let correo = correo::asignacion(aviso, asignada_por, &self.base);
            autor.sin_correo = self
                .enviar(d, TipoAviso::Asignacion, &clave, &correo)
                .await?
                == Cupo::SinParte;
        }
        let notificacion = mensajes::asignacion(aviso, asignada_por, &self.base);
        let envio = EnvioPush {
            tipo: TipoAviso::Asignacion,
            clave: &clave,
            notificacion: &notificacion,
            ttl_s: TTL_ASIGNACION_S,
            urgente: false,
        };
        self.enviar_push(d, &envio, &equipos).await;
        Ok(())
    }

    /// Si a `d` le falta el correo de la asignación o ausencia `clave`, y su autor todavía tiene
    /// parte del tope.
    fn asignacion_por_correo(
        &self,
        d: &Destinatario,
        clave: &str,
        hechos: &Reclamados,
        autor: &Autor,
    ) -> bool {
        !self.detenida
            && !autor.sin_correo
            && d.preferencias.asignacion_activo
            && !hechos.contiene(d.id, TipoAviso::Asignacion, clave)
    }

    /// Los equipos de `d` a los que les falta la notificación de la asignación o ausencia `clave`.
    async fn equipos_de_asignacion(
        &mut self,
        d: &Destinatario,
        clave: &str,
        hechos: &Reclamados,
    ) -> Vec<Suscripcion> {
        let tipo = TipoAviso::AsignacionPush;
        if !d.preferencias.por_notificacion().asignacion_activo
            || !self.salen_notificaciones(d.id, tipo)
            || hechos.contiene(d.id, tipo, clave)
        {
            return Vec::new();
        }
        self.equipos_de(d, tipo).await
    }

    /// El aviso de una asignación, quien la hizo y a cargo de quién está hoy la serie; `None`
    /// si ya no aplica a nadie: la serie no existe o está eliminada, no tiene `a_cargo` (datos
    /// inconsistentes: se anota y la pasada sigue), no se puede describir su repetición o
    /// quien asignó ya no existe.
    async fn aviso_de_asignacion(&self, a: &Asignacion) -> Resultado<Option<AvisoAsignacion>> {
        let Some(cargada) = series::para_editar(&self.bd, a.serie_id).await? else {
            return Ok(None);
        };
        let fila = &cargada.serie;
        // Una serie sin `a_cargo` (datos inconsistentes) no corta la pasada: se omite.
        let Some(a_cargo) = fila.a_cargo.as_ref() else {
            console_log!(
                "avisos: se omitió la asignación de la serie {} (sin a cargo)",
                fila.id
            );
            return Ok(None);
        };
        if fila.eliminada() {
            return Ok(None);
        }
        let pausas: Vec<&FilaPausa> = cargada.pausas.iter().collect();
        let motor = match fila.serie(&pausas, &cargada.festivos) {
            Ok(motor) => motor,
            Err(error) => {
                console_error!("avisos: se omitió la serie {}: {error:?}", fila.id);
                return Ok(None);
            }
        };
        let Some(quien) = usuarios::por_id(&self.bd, a.asignada_por).await? else {
            return Ok(None);
        };
        // La primera que toca desde `desde`: puede no ser ese día (no es fecha de la regla, se
        // movió o está en pausa). Sin ninguna, se queda `desde`.
        let (original, toca) = proximas(&motor, a.desde, 1)
            .first()
            .map_or((a.desde, a.desde), |g| (g.original, g.toca));
        let aviso = AvisoActividad {
            serie_id: fila.id,
            titulo: fila.titulo.clone(),
            fecha: toca,
            original,
            hora: fila.hora.clone(),
            repeticion: repeticion(&motor.regla),
        };
        Ok(Some(AvisoAsignacion {
            aviso,
            asignada_por: quien.nombre,
            a_cargo: a_cargo.pedido(),
        }))
    }

    /// Solicitudes, decisiones y suplencias de ausencias de los últimos 60 minutos, con el
    /// interruptor de asignaciones (correo y push). Las ausencias se leen juntas; un aviso se
    /// salta si ya no existe o si ya no aplica como está ahora (`al_dia`): la solicitud ya se
    /// decidió o retiró, la decisión ya no es la de la ausencia (aprobada y luego cancelada), o
    /// la suplente ya no cubre nada de hoy en adelante (la suplencia sale con lo que cubre
    /// ahora).
    async fn ausencias(&mut self, destinatarios: &[Destinatario]) -> Resultado<()> {
        let desde = reloj::instante_iso(self.ahora_ms - VENTANA_ASIGNACION_MINUTOS * MINUTO_MS);
        let entradas = registro::entradas_de_ausencias(&self.bd, &desde).await?;
        let avisos = avisos_de_ausencia(&entradas);
        if avisos.is_empty() {
            return Ok(());
        }
        let cuentas: Vec<Cuenta> = destinatarios
            .iter()
            .map(|d| Cuenta {
                id: d.id,
                rol: d.rol,
                equipo_id: d.equipo_id,
            })
            .collect();
        let hechos = self.asignaciones_hechas(&desde).await?;
        let ids: BTreeSet<i64> = avisos.iter().map(AvisoAusencia::ausencia_id).collect();
        let ids: Vec<i64> = ids.into_iter().collect();
        let listadas = self.ausencias_listadas(&ids).await;
        // Los tramos solo hacen falta para saber qué cubre ahora cada suplente.
        let con_tramos: BTreeSet<i64> = avisos
            .iter()
            .filter(|a| matches!(a, AvisoAusencia::Suplencia { .. }))
            .map(AvisoAusencia::ausencia_id)
            .filter(|id| listadas.contains_key(id))
            .collect();
        let con_tramos: Vec<i64> = con_tramos.into_iter().collect();
        let tramos = self.tramos_de_ausencias(&con_tramos).await;
        // Quién hizo cada cambio, para que nadie ocupe la pasada de los demás.
        let quienes: HashMap<i64, i64> = entradas
            .iter()
            .filter_map(|e| Some((e.id, e.usuario_id?)))
            .collect();
        let mut autores: HashMap<Option<i64>, Autor> = HashMap::new();
        for aviso in &avisos {
            let autor = autores
                .entry(quienes.get(&aviso.auditoria_id()).copied())
                .or_default();
            let Some(ausencia) = listadas.get(&aviso.ausencia_id()) else {
                continue;
            };
            let estado = EstadoAusencia::desde_texto(&ausencia.estado);
            let suyos = tramos.get(&ausencia.id).map_or(&[][..], Vec::as_slice);
            let Some(aviso) = al_dia(aviso, estado, suyos, self.ahora.date()) else {
                continue;
            };
            let Some(armado) = armar_aviso_de_ausencia(&aviso, ausencia, &cuentas, &self.base)
            else {
                continue;
            };
            let clave = aviso.clave();
            for d in destinatarios.iter().filter(|d| armado.para.contains(&d.id)) {
                if self.informe.fusible_bd() {
                    return Ok(());
                }
                if let Err(error) = self
                    .aviso_de_ausencia(d, &clave, &armado, &hechos, autor)
                    .await
                {
                    self.error_bd(&error);
                }
            }
        }
        Ok(())
    }

    /// Las ausencias `ids`, en una consulta. Si alguna no se puede leer, se leen una por una: esa
    /// cuenta un error y las demás siguen.
    async fn ausencias_listadas(&mut self, ids: &[i64]) -> HashMap<i64, AusenciaListada> {
        if let Ok(juntas) = datos_ausencias::listadas_por_id(&self.bd, ids).await {
            return juntas.into_iter().map(|a| (a.id, a)).collect();
        }
        let mut listadas = HashMap::new();
        for id in ids {
            if self.informe.fusible_bd() {
                break;
            }
            match datos_ausencias::listada(&self.bd, *id).await {
                Ok(Some(ausencia)) => {
                    listadas.insert(*id, ausencia);
                }
                Ok(None) => {}
                Err(error) => self.error_bd(&error),
            }
        }
        listadas
    }

    /// Los tramos de las ausencias `ids`, por ausencia, leídos como en
    /// [`ausencias_listadas`](Self::ausencias_listadas). Sin los suyos, una suplencia no se avisa.
    async fn tramos_de_ausencias(&mut self, ids: &[i64]) -> HashMap<i64, Vec<Tramo>> {
        let mut tramos: HashMap<i64, Vec<Tramo>> = HashMap::new();
        if let Ok(juntos) = datos_ausencias::tramos_de_varias(&self.bd, ids).await {
            for t in juntos {
                tramos.entry(t.ausencia_id).or_default().push(t);
            }
            return tramos;
        }
        for id in ids {
            if self.informe.fusible_bd() {
                break;
            }
            match datos_ausencias::tramos_de_varias(&self.bd, &[*id]).await {
                Ok(suyos) => {
                    tramos.insert(*id, suyos);
                }
                Err(error) => self.error_bd(&error),
            }
        }
        tramos
    }

    /// Un aviso de ausencia a una persona, por cada canal encendido de asignaciones (se
    /// reclama con el tipo de las asignaciones y la clave de la entrada de la bitácora).
    async fn aviso_de_ausencia(
        &mut self,
        d: &Destinatario,
        clave: &str,
        armado: &AvisoAusenciaArmado,
        hechos: &Reclamados,
        autor: &mut Autor,
    ) -> Resultado<()> {
        if !autor.le_toca(d.id) {
            return Ok(());
        }
        let por_correo = self.asignacion_por_correo(d, clave, hechos, autor);
        let equipos = self.equipos_de_asignacion(d, clave, hechos).await;
        if !por_correo && equipos.is_empty() {
            return Ok(());
        }
        autor.anotar(d.id);
        if por_correo {
            autor.sin_correo = self
                .enviar(d, TipoAviso::Asignacion, clave, &armado.correo)
                .await?
                == Cupo::SinParte;
        }
        let envio = EnvioPush {
            tipo: TipoAviso::Asignacion,
            clave,
            notificacion: &armado.notificacion,
            ttl_s: TTL_ASIGNACION_S,
            urgente: false,
        };
        self.enviar_push(d, &envio, &equipos).await;
        Ok(())
    }

    /// El aviso antes de cada actividad con hora de hoy (y de mañana, si el previo más largo
    /// ya cruza la medianoche).
    async fn previos(&mut self, destinatarios: &[Destinatario]) -> Resultado<()> {
        let hoy = self.ahora.date();
        let manana = previo_cruza_medianoche(self.ahora)
            .then(|| hoy.succ_opt())
            .flatten();
        for d in destinatarios {
            if self.informe.fusible_bd() {
                break;
            }
            let por_push = self.push.is_some() && d.preferencias.por_notificacion().previo_activo;
            for (fecha, es_manana) in std::iter::once((hoy, false)).chain(manana.map(|m| (m, true)))
            {
                let por_correo = self.salen_previos(d) && d.preferencias.previo_activo;
                if !por_correo && !por_push {
                    break;
                }
                if let Err(error) = self.previos_del_dia(d, fecha, es_manana).await {
                    self.error_bd(&error);
                    break;
                }
            }
        }
        Ok(())
    }

    /// Si en esta pasada todavía pueden salir notificaciones `tipo` (de push) a `usuario_id`.
    fn salen_notificaciones(&self, usuario_id: i64, tipo: TipoAviso) -> bool {
        self.push.is_some()
            && self
                .colgados
                .get(&usuario_id)
                .is_none_or(|n| *n < COLGADOS_POR_PERSONA)
            && self
                .push_por_persona
                .get(&(usuario_id, tipo.como_texto()))
                .is_none_or(|n| *n < PUSH_POR_PASADA)
    }

    /// Si a `d` todavía le pueden salir previos por correo en esta pasada.
    fn salen_previos(&self, d: &Destinatario) -> bool {
        !self.detenida && !self.sin_previos.contains(&d.id)
    }

    async fn previos_del_dia(
        &mut self,
        d: &Destinatario,
        fecha: NaiveDate,
        es_manana: bool,
    ) -> Resultado<()> {
        let carga =
            series::del_alcance_presente(&self.bd, Alcance::Persona(d.id), fecha, fecha, None)
                .await?;
        let vista = self.vista(&carga.cargado(), d, fecha);
        // A quien está ausente ese día no se le avisa.
        if vista.ausente_hasta.is_some() {
            return Ok(());
        }
        let p = &d.preferencias;
        let p_push = p.por_notificacion();
        // Lo ya reclamado se lee una vez, con la primera actividad que toca: no una por actividad,
        // que gastaría las consultas de la pasada de todos.
        let mut reclamados: Option<Reclamados> = None;
        for item in &vista.del_dia {
            if item.situacion != SituacionItem::Pendiente || item.fecha_efectiva != fecha {
                continue;
            }
            let Some(hora) = item
                .hora
                .as_deref()
                .and_then(|h| NaiveTime::parse_from_str(h, "%H:%M").ok())
            else {
                continue;
            };
            let momento = item.fecha_efectiva.and_time(hora);
            // La fecha original identifica la ocurrencia (una pospuesta a hoy es otra); si toca
            // otro día, la clave lo lleva para que ese día tenga su aviso.
            let clave = clave_previo(item.serie_id, item.fecha_original, item.fecha_efectiva);
            let toca_correo = self.salen_previos(d) && toca_previo(p, momento, self.ahora);
            let toca_push = self.salen_notificaciones(d.id, TipoAviso::PrevioPush)
                && toca_previo(&p_push, momento, self.ahora);
            if !toca_correo && !toca_push {
                continue;
            }
            if reclamados.is_none() {
                let desde = reloj::instante_iso(self.ahora_ms - RECLAMOS_MS);
                let tipos = [TipoAviso::Previo, TipoAviso::PrevioPush];
                reclamados = Some(
                    registro::reclamados(&self.bd, Some(d.id), tipos, &desde, &self.ahora_iso)
                        .await?,
                );
            }
            let falta = |tipo: TipoAviso| {
                reclamados
                    .as_ref()
                    .is_some_and(|r| !r.contiene(d.id, tipo, &clave))
            };
            let por_correo = toca_correo && falta(TipoAviso::Previo);
            let equipos = if toca_push && falta(TipoAviso::PrevioPush) {
                self.equipos_de(d, TipoAviso::PrevioPush).await
            } else {
                Vec::new()
            };
            if !por_correo && equipos.is_empty() {
                continue;
            }
            let Some(repeticion) = carga
                .series
                .iter()
                .find(|s| s.id == item.serie_id)
                .and_then(repeticion_de)
            else {
                continue;
            };
            let aviso = AvisoActividad {
                serie_id: item.serie_id,
                titulo: item.titulo.clone(),
                fecha: item.fecha_efectiva,
                original: item.fecha_original,
                hora: item.hora.clone(),
                repeticion,
            };
            if por_correo {
                let correo = correo::previo(&aviso, p.previo_minutos, es_manana, &self.base);
                self.enviar(d, TipoAviso::Previo, &clave, &correo).await?;
            }
            let notificacion = mensajes::previo(
                &aviso,
                item.fecha_original,
                p.previo_minutos,
                es_manana,
                &self.base,
            );
            let envio = EnvioPush {
                tipo: TipoAviso::Previo,
                clave: &clave,
                notificacion: &notificacion,
                ttl_s: ttl_previo(momento, self.ahora),
                urgente: true,
            };
            self.enviar_push(d, &envio, &equipos).await;
            // El correo se detuvo y no hay notificación que mandar: lo que queda no envía nada.
            if self.informe.fusible_bd()
                || (!self.salen_previos(d)
                    && (!self.salen_notificaciones(d.id, TipoAviso::PrevioPush)
                        || !p_push.previo_activo))
            {
                break;
            }
        }
        Ok(())
    }

    /// El resumen del día, dentro de su ventana; si no hay nada que contar, no se envía.
    async fn resumenes(&mut self, destinatarios: &[Destinatario]) -> Resultado<()> {
        for d in destinatarios {
            if self.informe.fusible_bd() {
                break;
            }
            if let Err(error) = self.resumen_a(d).await {
                self.error_bd(&error);
            }
        }
        Ok(())
    }

    /// El resumen del día a una persona, por cada canal al que le toca.
    async fn resumen_a(&mut self, d: &Destinatario) -> Resultado<()> {
        let hoy = self.ahora.date();
        let clave_correo = toca_resumen(&d.preferencias, self.ahora).filter(|_| !self.detenida);
        let clave_push = toca_resumen(&d.preferencias.por_notificacion(), self.ahora);
        // Los dos canales comparten la hora del resumen, y con ella la clave (la fecha).
        let Some(clave) = clave_correo.clone().or_else(|| clave_push.clone()) else {
            return Ok(());
        };
        let por_correo = clave_correo.is_some()
            && !registro::ya_reclamado(&self.bd, d.id, TipoAviso::Resumen, &clave, &self.ahora_iso)
                .await?;
        let equipos = if clave_push.is_some() {
            self.equipos_por_notificar(d, TipoAviso::Resumen, &clave)
                .await
        } else {
            Vec::new()
        };
        if !por_correo && equipos.is_empty() {
            return Ok(());
        }
        let carga = series::del_alcance_presente(
            &self.bd,
            Alcance::Persona(d.id),
            desde_ventana(hoy),
            hoy,
            None,
        )
        .await?;
        let vista = self.vista(&carga.cargado(), d, hoy);
        // A quien está ausente hoy no se le manda: lo atrasado de antes lo verá al volver.
        if vista.ausente_hasta.is_some() {
            return Ok(());
        }
        let Some(resumen) = resumen_dia(&vista) else {
            return Ok(());
        };
        if por_correo {
            let correo = correo::resumen(&resumen, d.preferencias.resumen_hora, &self.base);
            self.enviar(d, TipoAviso::Resumen, &clave, &correo).await?;
        }
        let notificacion = mensajes::resumen(&resumen, &self.base);
        let envio = EnvioPush {
            tipo: TipoAviso::Resumen,
            clave: &clave,
            notificacion: &notificacion,
            ttl_s: TTL_RESUMEN_S,
            urgente: false,
        };
        self.enviar_push(d, &envio, &equipos).await;
        Ok(())
    }

    /// El semanal de los lunes: un jefe, el de su equipo actual; la administración, uno solo
    /// con todos los equipos que tengan personas activas. Un miembro, o quien no tiene equipos,
    /// no recibe nada. Los equipos sin nada que contar no van; si no queda ninguno, el aviso se
    /// reclama sin enviarse, para no calcularlo otra vez en cada pasada del lunes.
    async fn semanales(&mut self, destinatarios: &[Destinatario]) -> Resultado<()> {
        let mut cache = CacheSemanal::default();
        for d in destinatarios {
            if self.informe.fusible_bd() {
                break;
            }
            if let Err(error) = self.semanal_a(d, &mut cache).await {
                self.error_bd(&error);
            }
        }
        Ok(())
    }

    /// El semanal a una persona, por cada canal al que le toca.
    async fn semanal_a(&mut self, d: &Destinatario, cache: &mut CacheSemanal) -> Resultado<()> {
        let toca_correo = toca_semanal(&d.preferencias, self.ahora).filter(|_| !self.detenida);
        let toca_push = toca_semanal(&d.preferencias.por_notificacion(), self.ahora);
        // Los dos canales revisan la misma semana: la clave y el rango son los mismos.
        let Some((clave, lunes, domingo)) = toca_correo.clone().or_else(|| toca_push.clone())
        else {
            return Ok(());
        };
        let por_correo = toca_correo.is_some()
            && !registro::ya_reclamado(&self.bd, d.id, TipoAviso::Semanal, &clave, &self.ahora_iso)
                .await?;
        let equipos_push = if toca_push.is_some() {
            self.equipos_por_notificar(d, TipoAviso::Semanal, &clave)
                .await
        } else {
            Vec::new()
        };
        if !por_correo && equipos_push.is_empty() {
            return Ok(());
        }
        if cache.nombres.is_none() {
            let todos = equipos::listar(&self.bd).await?;
            cache.nombres = Some(todos.into_iter().map(|e| (e.id, e.nombre)).collect());
        }
        let ids: Vec<i64> = match d.rol {
            Rol::Jefe => d.equipo_id.into_iter().collect(),
            Rol::Admin => {
                if cache.con_personas.is_none() {
                    let activas = personas::activas(&self.bd, None).await?;
                    cache.con_personas = Some(activas.iter().filter_map(|p| p.equipo_id).collect());
                }
                let con = cache.con_personas.as_ref();
                cache
                    .nombres
                    .iter()
                    .flatten()
                    .map(|(id, _)| *id)
                    .filter(|id| con.is_some_and(|c| c.contains(id)))
                    .collect()
            }
            Rol::Miembro => Vec::new(),
        };
        let mut lista = Vec::with_capacity(ids.len());
        // Equipos calculados, con o sin algo que contar.
        let mut revisados = 0_usize;
        for id in ids {
            let Some(nombre) = cache
                .nombres
                .iter()
                .flatten()
                .find(|(e, _)| *e == id)
                .map(|(_, n)| n.clone())
            else {
                continue;
            };
            // El jefe y la administración comparten el cálculo de cada equipo.
            let semanal = match cache.calculados.get(&id) {
                Some(Some(hecho)) => hecho.clone(),
                // Ese equipo ya falló: nada a medias para esta persona; otra pasada lo intenta.
                Some(None) => return Ok(()),
                None => match self.semanal_de(id, &nombre, lunes, domingo).await {
                    Ok(nuevo) => {
                        cache.calculados.insert(id, Some(nuevo.clone()));
                        nuevo
                    }
                    Err(error) => {
                        cache.calculados.insert(id, None);
                        return Err(error);
                    }
                },
            };
            if !semanal.sin_nada_que_contar() {
                lista.push(semanal);
            }
            revisados += 1;
        }
        if revisados == 0 {
            return Ok(());
        }
        if lista.is_empty() {
            if por_correo {
                registro::reclamar(&self.bd, d.id, TipoAviso::Semanal, &clave, &self.ahora_iso)
                    .await?;
            }
            if !equipos_push.is_empty() {
                self.reclamar_sin_enviar(d.id, TipoAviso::Semanal.en_push(), &clave)
                    .await;
            }
            return Ok(());
        }
        if por_correo {
            let correo = correo::semanal(&lista, &self.base);
            self.enviar(d, TipoAviso::Semanal, &clave, &correo).await?;
        }
        // UNA notificación con los mismos equipos que el correo.
        let notificacion = mensajes::semanal(&lista, &self.base);
        let envio = EnvioPush {
            tipo: TipoAviso::Semanal,
            clave: &clave,
            notificacion: &notificacion,
            ttl_s: TTL_SEMANAL_S,
            urgente: false,
        };
        self.enviar_push(d, &envio, &equipos_push).await;
        Ok(())
    }

    /// El semanal de un equipo: la semana revisada y la anterior, cada una con su propia carga
    /// y las dos con el mismo `hoy` (el lunes de la pasada). Las rachas no se usan: el periodo
    /// mismo va como `para_rachas` (el total y las cifras por persona no dependen de ellas,
    /// así que cuadran con Estadísticas) y no se cargan 365 días por equipo. Las ausencias, en
    /// cambio, son las de la semana que empieza ese lunes.
    async fn semanal_de(
        &self,
        equipo_id: i64,
        nombre: &str,
        lunes: NaiveDate,
        domingo: NaiveDate,
    ) -> Resultado<SemanalEquipo> {
        let hoy = self.ahora.date();
        let previa = |f: NaiveDate| {
            f.checked_sub_days(SEMANA)
                .ok_or_else(|| ErrorApi::Interno(format!("semana anterior a {f}")))
        };
        let semana_f = Filtros::rango(lunes, domingo);
        let anterior_f = Filtros::rango(previa(lunes)?, previa(domingo)?);
        let alcance = Alcance::Equipo(equipo_id);
        let periodo = series::del_alcance(&self.bd, alcance, lunes, domingo, None).await?;
        let semana = self.estadisticas_de(alcance, &periodo, &semana_f, hoy);
        let periodo_ant =
            series::del_alcance(&self.bd, alcance, anterior_f.desde, anterior_f.hasta, None)
                .await?;
        let anterior = self.estadisticas_de(alcance, &periodo_ant, &anterior_f, hoy);
        let mut semanal = semanal_equipo(
            equipo_id,
            nombre,
            &semana,
            &anterior,
            &periodo.cargado(),
            hoy,
            &self.zona,
        );
        // Las ausencias son de la semana que empieza, no de la revisada.
        let (desde, hasta) = semana_de_las_ausencias(domingo);
        semanal.ausencias = self.ausencias_del_equipo(equipo_id, desde, hasta).await?;
        Ok(semanal)
    }

    /// Las ausencias aprobadas de las personas activas del equipo que tocan `[lunes, domingo]`;
    /// una con fechas ilegibles se anota y se omite.
    async fn ausencias_del_equipo(
        &self,
        equipo_id: i64,
        lunes: NaiveDate,
        domingo: NaiveDate,
    ) -> Resultado<Vec<crate::actividades::AusenciaSemana>> {
        let lista = datos_ausencias::listar(&self.bd, None, Some(equipo_id)).await?;
        let aprobadas: Vec<(String, NaiveDate, NaiveDate)> = lista
            .iter()
            .filter(|a| a.estado == EstadoAusencia::Aprobada.como_texto())
            .filter_map(|a| match a.ausencia() {
                Ok(ausencia) => Some((a.nombre.clone(), ausencia.desde, ausencia.hasta)),
                Err(error) => {
                    console_error!("avisos: se omitió la ausencia {}: {error:?}", a.id);
                    None
                }
            })
            .collect();
        Ok(ausencias_de_la_semana(&aprobadas, lunes, domingo))
    }

    fn estadisticas_de(
        &self,
        alcance: Alcance,
        periodo: &series::CargaAlcance,
        filtros: &Filtros,
        hoy: NaiveDate,
    ) -> Estadisticas {
        let personas = personas_del_alcance(alcance, &periodo.pertenencias, &periodo.responsables);
        let resultado = estadisticas(
            &periodo.cargado(),
            &periodo.cargado(),
            &personas,
            filtros,
            hoy,
            &self.zona,
        );
        for (serie_id, motivo) in &resultado.descartadas {
            console_error!("avisos: se omitió la serie {serie_id}: {motivo}");
        }
        resultado
    }

    /// "Hoy" de la persona en `fecha`, con su propio actor; las series descartadas van a la bitácora.
    fn vista(
        &self,
        cargado: &crate::actividades::Cargado,
        d: &Destinatario,
        fecha: NaiveDate,
    ) -> Hoy {
        let actor = Actor {
            id: d.id,
            rol: d.rol,
            equipo_id: d.equipo_id,
        };
        let vista = armar_hoy(cargado, &actor, fecha, &self.zona);
        for (serie_id, motivo) in &vista.descartadas {
            console_error!("avisos: se omitió la serie {serie_id}: {motivo}");
        }
        vista
    }

    /// Envía un aviso si el reparto del tope lo permite ([`cupo`]) y nadie lo apartó antes.
    /// Entregado o con fallo permanente: confirma el apartado. Por cuota o sin respuesta a tiempo: lo suelta y
    /// detiene la pasada; reintentable: lo suelta y sigue. Si no se puede soltar, vence solo
    /// (ver `Pasada::soltar`). Devuelve el cupo que encontró.
    async fn enviar(
        &mut self,
        d: &Destinatario,
        tipo: TipoAviso,
        clave: &str,
        correo: &Correo,
    ) -> Resultado<Cupo> {
        if self.detenida {
            return Ok(Cupo::Agotado);
        }
        let desde = inicio_dia_utc(self.ahora_ms);
        let consumo = registro::consumo_desde(&self.bd, &desde, d.id, tipo, clave).await?;
        match cupo(self.tope, tipo, &consumo) {
            Cupo::Hay => {}
            Cupo::SinParte => {
                console_error!(
                    "avisos: un correo ({}) no salió: su parte del tope diario se acabó ({} de {})",
                    tipo.como_texto(),
                    consumo.a_pedido,
                    self.tope
                );
                self.informe.anotar_problema(Problema::TopeDiario);
                if tipo == TipoAviso::Previo {
                    self.sin_previos.insert(d.id);
                }
                return Ok(Cupo::SinParte);
            }
            Cupo::Agotado => {
                console_error!(
                    "avisos: se alcanzó el tope diario ({} de {}); la pasada se detiene",
                    consumo.total,
                    self.tope
                );
                self.informe.por_tope = true;
                self.informe.anotar_problema(Problema::TopeDiario);
                self.detenida = true;
                return Ok(Cupo::Agotado);
            }
        }
        if !self.apartar(d.id, tipo, clave).await? {
            return Ok(Cupo::Hay);
        }
        if self.intentos > 0 {
            // `Delay` es un temporizador del runtime: la espera no consume CPU.
            Delay::from(Duration::from_millis(PAUSA_ENTRE_ENVIOS_MS)).await;
        }
        self.intentos += 1;
        let idempotencia = clave_idempotencia(d.id, tipo, clave);
        let Err(fallo) = resend::enviar(&self.correo, &d.correo, correo, &idempotencia).await
        else {
            self.informe.enviados += 1;
            self.confirmar(d.id, tipo, clave).await;
            return Ok(Cupo::Hay);
        };
        let tipo_texto = tipo.como_texto();
        // El detalle viene de Resend: se le quita el correo de la persona por si lo repite.
        let sin_correo = |detalle: &str| detalle.replace(&d.correo, "[destinatario]");
        let sin_soltar = if se_suelta(&fallo) {
            !self.soltar(d.id, tipo, clave).await
        } else {
            self.confirmar(d.id, tipo, clave).await;
            false
        };
        match &fallo {
            FalloEnvio::Cuota(detalle) => console_error!(
                "avisos: Resend agotó su cuota ({tipo_texto} del usuario {}): {}; la pasada se detiene",
                d.id,
                sin_correo(detalle)
            ),
            FalloEnvio::Reintentable(detalle) => console_error!(
                "avisos: fallo pasajero ({tipo_texto} del usuario {}), se reintenta: {}",
                d.id,
                sin_correo(detalle)
            ),
            FalloEnvio::Vencido(detalle) => console_error!(
                "avisos: Resend no respondió ({tipo_texto} del usuario {}): {}; la pasada se detiene",
                d.id,
                sin_correo(detalle)
            ),
            FalloEnvio::Permanente(detalle) => console_error!(
                "avisos: fallo permanente ({tipo_texto} del usuario {}), no se reintenta: {}",
                d.id,
                sin_correo(detalle)
            ),
        }
        if self.informe.anotar_fallo(&fallo, sin_soltar) {
            self.detenida = true;
        }
        Ok(Cupo::Hay)
    }

    /// Aparta el aviso durante [`APARTADO_MS`] (ver `registro::apartar`).
    async fn apartar(&self, usuario_id: i64, tipo: TipoAviso, clave: &str) -> Resultado<bool> {
        let vence = reloj::instante_iso(self.ahora_ms + APARTADO_MS);
        registro::apartar(&self.bd, usuario_id, tipo, clave, &self.ahora_iso, &vence).await
    }

    /// Deja hecho un apartado; si D1 falla, lo intenta una vez más. Si tampoco, va a la bitácora
    /// y queda como problema de la base en el estado, sin contar para el fusible: el aviso ya
    /// salió y se repetirá cuando venza, que es mejor que perderlo.
    async fn confirmar(&mut self, usuario_id: i64, tipo: TipoAviso, clave: &str) {
        if registro::confirmar(&self.bd, usuario_id, tipo, clave)
            .await
            .is_ok()
        {
            return;
        }
        if registro::confirmar(&self.bd, usuario_id, tipo, clave)
            .await
            .is_err()
        {
            console_error!(
                "avisos: el apartado quedó sin confirmar (usuario_id {usuario_id}, tipo {}, clave {clave})",
                tipo.como_texto()
            );
            self.informe
                .anotar_problema(Problema::BaseDeDatos(self.seccion));
        }
    }

    /// Suelta el reclamo de un envío fallido; si D1 falla, lo intenta una vez más. `false` si
    /// tampoco: el aviso queda apartado hasta que venza y el error cuenta para el fusible de la
    /// base, que puede detener el correo.
    async fn soltar(&mut self, usuario_id: i64, tipo: TipoAviso, clave: &str) -> bool {
        let tipo_texto = tipo.como_texto();
        let Err(primero) = registro::soltar(&self.bd, usuario_id, tipo, clave).await else {
            return true;
        };
        console_error!(
            "avisos: no se pudo soltar el reclamo ({tipo_texto} del usuario {usuario_id}), se reintenta: {primero:?}"
        );
        match registro::soltar(&self.bd, usuario_id, tipo, clave).await {
            Ok(()) => true,
            Err(error) => {
                console_error!(
                    "avisos: el reclamo quedó sin soltar (usuario_id {usuario_id}, tipo {tipo_texto}, clave {clave}); el apartado vence solo y se reintenta: {error:?}"
                );
                if self.informe.anotar_error_bd(self.seccion) {
                    self.detenida = true;
                }
                false
            }
        }
    }

    /// Los equipos de `d` a los que toca notificar el aviso `tipo` (de correo) con `clave`:
    /// vacío si no hay VAPID, si saltó el fusible, si `{tipo}_push` ya está reclamado o si no
    /// tiene equipos. Se consulta antes de calcular el aviso, como `ya_reclamado` en el correo.
    /// Un error de D1 va a la bitácora, queda como problema de la sección (sin contar para el
    /// fusible) y cuenta como vacío: la notificación nunca detiene la pasada del correo.
    async fn equipos_por_notificar(
        &mut self,
        d: &Destinatario,
        tipo: TipoAviso,
        clave: &str,
    ) -> Vec<Suscripcion> {
        let tipo = tipo.en_push();
        if !self.salen_notificaciones(d.id, tipo) {
            return Vec::new();
        }
        match registro::ya_reclamado(&self.bd, d.id, tipo, clave, &self.ahora_iso).await {
            Ok(true) => Vec::new(),
            Ok(false) => self.equipos_de(d, tipo).await,
            Err(error) => self.equipos_ilegibles(d, tipo, &error),
        }
    }

    /// Los equipos de `d`, leídos una vez por pasada.
    async fn equipos_de(&mut self, d: &Destinatario, tipo: TipoAviso) -> Vec<Suscripcion> {
        if let Some(lista) = self.equipos.get(&d.id) {
            return lista.clone();
        }
        match suscripciones::de_usuario(&self.bd, d.id).await {
            Ok(lista) => self.equipos.entry(d.id).or_insert(lista).clone(),
            Err(error) => self.equipos_ilegibles(d, tipo, &error),
        }
    }

    /// Anota que no se pudieron leer los equipos de `d`; cuentan como ninguno.
    fn equipos_ilegibles(
        &mut self,
        d: &Destinatario,
        tipo: TipoAviso,
        error: &ErrorApi,
    ) -> Vec<Suscripcion> {
        console_error!(
            "avisos: no se pudieron leer los equipos del usuario {} ({}): {error:?}",
            d.id,
            tipo.como_texto()
        );
        self.informe
            .anotar_problema(Problema::BaseDeDatos(self.seccion));
        Vec::new()
    }

    /// Aparta `{tipo}_push` y manda la notificación a cada equipo de `equipos` (sin la pausa
    /// ni el tope de Resend). Por equipo: 404/410 → se borra la suscripción (no cuenta como
    /// fallo); entregado → `marcar_envio`; otro fallo → a la bitácora. Si ningún equipo la
    /// recibió, ninguno falló de forma permanente y alguno de forma reintentable (también sin
    /// respuesta a tiempo), el apartado se suelta para la siguiente pasada; en cualquier otro
    /// caso (alguno la recibió, falló de forma permanente o ya no queda ningún equipo) se
    /// confirma.
    /// Nunca devuelve error: un fallo de push no detiene la pasada del correo. Los errores de D1
    /// de aquí quedan como problema de la sección sin contar para el fusible (salvo los de
    /// `soltar`).
    async fn enviar_push(
        &mut self,
        d: &Destinatario,
        envio: &EnvioPush<'_>,
        equipos: &[Suscripcion],
    ) {
        let Some(config) = &self.push else {
            return;
        };
        // Con todos sus servicios sin responder no se aparta: sale en la pasada siguiente.
        let responde = |s: &Suscripcion| !self.sin_respuesta.contains(&servicio(&s.endpoint));
        if !equipos.iter().any(responde)
            || !self.salen_notificaciones(d.id, envio.tipo.en_push())
            || self.informe.fusible_bd()
        {
            return;
        }
        let tipo = envio.tipo.en_push();
        let tipo_texto = tipo.como_texto();
        match self.apartar(d.id, tipo, envio.clave).await {
            Ok(true) => {}
            Ok(false) => return,
            Err(error) => {
                console_error!(
                    "avisos: no se pudo reclamar la notificación ({tipo_texto} del usuario {}): {error:?}",
                    d.id
                );
                self.informe
                    .anotar_problema(Problema::BaseDeDatos(self.seccion));
                return;
            }
        }
        let ahora_s = self.ahora_ms.div_euclid(1000);
        let (mut entregadas, mut reintentables, mut permanentes) = (0_u32, 0_u32, 0_u32);
        *self.push_por_persona.entry((d.id, tipo_texto)).or_default() += 1;
        for s in equipos {
            let servicio = servicio(&s.endpoint);
            let colgados = self.colgados.get(&d.id).copied().unwrap_or(0);
            if colgados >= COLGADOS_POR_PERSONA || self.sin_respuesta.contains(&servicio) {
                reintentables += 1;
                continue;
            }
            let resultado = push_envio::enviar(
                config,
                s,
                envio.notificacion,
                envio.ttl_s,
                envio.urgente,
                ahora_s,
            )
            .await;
            let fusible = push_envio::activa_el_fusible(&resultado);
            match resultado {
                ResultadoPush::Entregado => {
                    entregadas += 1;
                    self.informe.push_enviados += 1;
                    if let Err(error) =
                        suscripciones::marcar_envio(&self.bd, s.id, &self.ahora_iso).await
                    {
                        console_error!(
                            "avisos: no se pudo anotar el envío de la suscripción {}: {error:?}",
                            s.id
                        );
                        self.informe
                            .anotar_problema(Problema::BaseDeDatos(self.seccion));
                    }
                }
                ResultadoPush::Muerta => {
                    self.informe.push_borradas += 1;
                    // Se leen otra vez para no insistirle.
                    self.equipos.remove(&d.id);
                    console_log!(
                        "avisos: la suscripción {} del usuario {} ya no existe; se borra",
                        s.id,
                        d.id
                    );
                    if let Err(error) = suscripciones::borrar_id(&self.bd, s.id).await {
                        console_error!(
                            "avisos: no se pudo borrar la suscripción {}: {error:?}",
                            s.id
                        );
                        self.informe
                            .anotar_problema(Problema::BaseDeDatos(self.seccion));
                    }
                }
                ResultadoPush::Fallo(fallo) => {
                    self.informe.push_fallidos += 1;
                    // El texto del fallo es solo el estado o un motivo fijo (ver `clasificar`).
                    if se_suelta(&fallo) {
                        reintentables += 1;
                        console_error!(
                            "avisos: fallo pasajero de la notificación ({tipo_texto} del usuario {}, suscripción {}): {fallo:?}",
                            d.id,
                            s.id
                        );
                    } else {
                        permanentes += 1;
                        console_error!(
                            "avisos: fallo permanente de la notificación ({tipo_texto} del usuario {}, suscripción {}), no se reintenta: {fallo:?}",
                            d.id,
                            s.id
                        );
                    }
                }
            }
            if fusible {
                // Sus equipos que quedan no se intentan: cuentan como reintentables.
                console_log!(
                    "avisos: el servicio de push de la suscripción {} no respondió; esta pasada ya no le envía",
                    s.id
                );
                self.sin_respuesta.insert(servicio);
                *self.colgados.entry(d.id).or_default() += 1;
            }
        }
        if entregadas == 0 && permanentes == 0 && reintentables > 0 {
            // Si no se puede soltar, vence solo (`soltar` ya lo anotó).
            self.soltar(d.id, tipo, envio.clave).await;
        } else {
            self.confirmar(d.id, tipo, envio.clave).await;
        }
    }

    /// Reclama `tipo` sin enviar nada (el semanal sin nada que contar), para no calcularlo otra
    /// vez en cada pasada; un error de D1 va a la bitácora y queda como problema de la sección.
    async fn reclamar_sin_enviar(&mut self, usuario_id: i64, tipo: TipoAviso, clave: &str) {
        if let Err(error) =
            registro::reclamar(&self.bd, usuario_id, tipo, clave, &self.ahora_iso).await
        {
            console_error!(
                "avisos: no se pudo reclamar {} del usuario {usuario_id}: {error:?}",
                tipo.como_texto()
            );
            self.informe
                .anotar_problema(Problema::BaseDeDatos(self.seccion));
        }
    }
}

/// Un aviso de ausencia listo para mandar: a quiénes, el correo y la notificación.
struct AvisoAusenciaArmado {
    para: Vec<i64>,
    correo: Correo,
    notificacion: Notificacion,
}

/// Arma el aviso (ya al día: `avisos::ausencias::al_dia`) con la ausencia como está ahora
/// (nombre y fechas); `None` si sus fechas o su rol no se pueden leer (se anota).
fn armar_aviso_de_ausencia(
    aviso: &AvisoAusencia,
    ausencia: &AusenciaListada,
    cuentas: &[Cuenta],
    base: &str,
) -> Option<AvisoAusenciaArmado> {
    let periodo = match ausencia.ausencia() {
        Ok(a) => a,
        Err(error) => {
            console_error!("avisos: se omitió la ausencia {}: {error:?}", ausencia.id);
            return None;
        }
    };
    let (desde, hasta) = (periodo.desde, periodo.hasta);
    match *aviso {
        AvisoAusencia::Solicitud { usuario_id, .. } => {
            let rol = match ausencia.rol() {
                Ok(rol) => rol,
                Err(error) => {
                    console_error!("avisos: se omitió la ausencia {}: {error:?}", ausencia.id);
                    return None;
                }
            };
            let persona = Cuenta {
                id: usuario_id,
                rol,
                equipo_id: ausencia.equipo_id,
            };
            Some(AvisoAusenciaArmado {
                para: destinatarios_de_solicitud(&persona, cuentas),
                correo: correo::solicitud_ausencia(&ausencia.nombre, desde, hasta, base),
                notificacion: mensajes::solicitud_ausencia(
                    &ausencia.nombre,
                    ausencia.id,
                    desde,
                    hasta,
                    base,
                ),
            })
        }
        AvisoAusencia::Decision {
            usuario_id,
            aprobada,
            ..
        } => Some(AvisoAusenciaArmado {
            para: vec![usuario_id],
            correo: correo::decision_ausencia(desde, hasta, aprobada, base),
            notificacion: mensajes::decision_ausencia(ausencia.id, desde, hasta, aprobada, base),
        }),
        AvisoAusencia::Suplencia {
            suplente_id,
            actividades,
            ..
        } => Some(AvisoAusenciaArmado {
            para: vec![suplente_id],
            correo: correo::suplencia(&ausencia.nombre, actividades, desde, hasta, base),
            notificacion: mensajes::suplencia(
                &ausencia.nombre,
                actividades,
                ausencia.id,
                desde,
                hasta,
                base,
            ),
        }),
    }
}

/// Una notificación lista para mandar a los equipos de una persona.
struct EnvioPush<'a> {
    /// El tipo de correo; se reclama como `{tipo}_push`.
    tipo: TipoAviso,
    /// La misma clave que el correo.
    clave: &'a str,
    notificacion: &'a Notificacion,
    ttl_s: u32,
    /// `Urgency: high` (el previo).
    urgente: bool,
}

/// "Diaria", "Semanal"… de la serie; `None` (y a la bitácora) si su regla no se puede leer.
fn repeticion_de(fila: &FilaSerie) -> Option<&'static str> {
    match Serie::try_from(fila) {
        Ok(serie) => Some(repeticion(&serie.regla)),
        Err(error) => {
            console_error!("avisos: se omitió la serie {}: {error:?}", fila.id);
            None
        }
    }
}

// ---------- Preferencias de la persona de la sesión (`/api/yo/avisos`) ----------

/// Cuerpo de `GET` y `PUT /api/yo/avisos` (y del alta de un equipo): las preferencias con los
/// cuatro `*_push` (`false` mientras estén en `NULL`), si el semanal existe para el rol, el
/// correo al que llegan los avisos, la clave pública VAPID (`null` si las notificaciones no
/// están configuradas) y cuántos equipos de la persona las reciben.
async fn cuerpo_preferencias(
    env: &Env,
    bd: &D1Database,
    p: &Preferencias,
    rol: Rol,
    usuario: &usuarios::Usuario,
) -> Resultado<Value> {
    let p = p.clone().segun_el_rol(rol);
    let mut cuerpo = a_json(&p)?;
    let n = p.notificaciones;
    for (campo, valor) in
        CAMPOS_PUSH
            .into_iter()
            .zip([n.resumen, n.asignacion, n.previo, n.semanal])
    {
        cuerpo[campo] = json!(valor == Some(true));
    }
    cuerpo["semanal_disponible"] = json!(rol != Rol::Miembro);
    cuerpo["correo"] = json!(usuario.correo);
    // Solo la pública, y solo si el envío está configurado del todo.
    let publica = match estado_push(env) {
        EstadoPush::Listo(config) => Some(config.publica),
        EstadoPush::SinClaves(_) | EstadoPush::NoCorresponden(_) => None,
    };
    cuerpo["vapid_publica"] = json!(publica);
    cuerpo["equipos_con_notificaciones"] = json!(suscripciones::contar(bd, usuario.id).await?);
    Ok(cuerpo)
}

/// La cuenta de la sesión (ya se comprobó que existe y está activa).
async fn usuario_de_sesion(bd: &D1Database, id: i64) -> Resultado<usuarios::Usuario> {
    usuarios::por_id(bd, id)
        .await?
        .ok_or(ErrorApi::NoAutenticado)
}

/// `GET /api/yo/avisos`: sin fila guardada, las de por defecto del rol.
pub async fn ver_preferencias(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuario_de_sesion(&bd, sesion.actor.id).await?;
    let p = registro::preferencias(&bd, &usuario).await?;
    json_ok(&cuerpo_preferencias(&ctx.env, &bd, &p, sesion.actor.rol, &usuario).await?)
}

/// `PUT /api/yo/avisos` con las seis claves de correo y, si se quiere, los cuatro `*_push`:
/// guarda y devuelve lo mismo que `GET`. Sin los `*_push`, se conservan (y se muestran) los
/// guardados. La bitácora anota solo los nombres de los campos que cambiaron (y nada si no
/// cambió ninguno).
pub async fn guardar_preferencias(
    mut req: Request,
    ctx: RouteContext<DatosRuta>,
) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let nuevas = Preferencias::validar(&cuerpo, sesion.actor.rol)?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuario_de_sesion(&bd, sesion.actor.id).await?;
    // Como las vio la persona: un miembro con el semanal guardado de cuando era jefe lo ve
    // apagado, y guardarlo así no es un cambio para la bitácora.
    let guardadas = registro::preferencias(&bd, &usuario).await?;
    let anteriores = guardadas.clone().segun_el_rol(sesion.actor.rol);
    registro::guardar_preferencias(&bd, usuario.id, &nuevas).await?;
    // Lo que queda en D1: los `*_push` que no vinieron siguen como estaban.
    let efectivas = nuevas.completar_notificaciones(&guardadas);
    let campos = efectivas
        .clone()
        .segun_el_rol(sesion.actor.rol)
        .campos_cambiados(&anteriores);
    if !campos.is_empty() {
        let detalle = json!({ "campos": campos }).to_string();
        auditoria::anotar_usuario(
            &bd,
            usuario.id,
            "avisos.preferencias",
            &detalle,
            sesion.ahora_ms,
        )
        .await;
    }
    json_ok(&cuerpo_preferencias(&ctx.env, &bd, &efectivas, sesion.actor.rol, &usuario).await?)
}

// ---------- Equipos con notificaciones (`/api/yo/notificaciones/*`) ----------

/// Mensaje del 422 de un `endpoint` que falta o no es de un servicio de push permitido.
const MENSAJE_ENDPOINT: &str = "La dirección de notificaciones del navegador no es válida";
/// Mensaje del 422 de la notificación de prueba sin ningún equipo activado.
const MENSAJE_SIN_EQUIPOS: &str = "Activa las notificaciones en este navegador primero.";

fn error_endpoint() -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: MENSAJE_ENDPOINT.to_string(),
        campo: Some("endpoint".to_string()),
    }
}

fn sin_equipos() -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: MENSAJE_SIN_EQUIPOS.to_string(),
        campo: None,
    }
}

/// `POST /api/yo/notificaciones/suscripcion` `{endpoint, keys: {p256dh, auth}}`: activa este
/// equipo para la persona de la sesión y responde 201 con lo mismo que `GET /api/yo/avisos`
/// (la primera vez en la vida de la cuenta, los `*_push` ya copiados del correo). Un `endpoint`
/// que no es de un servicio permitido → 422 en `endpoint`; claves inválidas → 422 en `p256dh` o
/// `auth`. Nunca hace una petición al `endpoint`.
pub async fn suscribir(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    // Como en la guardia: `ACCESS_MODO=dev` y host local (permite el simulador en 127.0.0.1).
    let modo_dev = guardia::es_modo_dev(&req, &ctx.env);
    let cuerpo = leer_cuerpo(&mut req).await?;
    let endpoint = cuerpo
        .get("endpoint")
        .and_then(Value::as_str)
        .filter(|e| suscripciones::endpoint_permitido(e, modo_dev))
        .ok_or_else(error_endpoint)?;
    let clave = |campo: &str| {
        cuerpo
            .get("keys")
            .and_then(|k| k.get(campo))
            .and_then(Value::as_str)
            .unwrap_or("")
    };
    let (p256dh, auth) = (clave("p256dh"), clave("auth"));
    push_cifrado::leer_claves(p256dh, auth)?;
    let bd = datos::bd(&ctx.env)?;
    let usuario = usuario_de_sesion(&bd, sesion.actor.id).await?;
    let ahora_iso = reloj::instante_iso(sesion.ahora_ms);
    let alta = suscripciones::suscribir(
        &bd,
        usuario.id,
        &sesion.sesion_id,
        endpoint,
        p256dh,
        auth,
        &ahora_iso,
    )
    .await?;
    if !alta {
        return Err(ErrorApi::NoAutenticado);
    }
    let p = registro::preferencias(&bd, &usuario).await?;
    let respuesta = cuerpo_preferencias(&ctx.env, &bd, &p, sesion.actor.rol, &usuario).await?;
    Ok(json_ok(&respuesta)?.with_status(201))
}

/// `DELETE /api/yo/notificaciones/suscripcion` `{endpoint}`: desactiva ese equipo si es de la
/// persona de la sesión (si es de otra, no se toca). Responde 204.
pub async fn desuscribir(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let endpoint = cuerpo
        .get("endpoint")
        .and_then(Value::as_str)
        .ok_or_else(error_endpoint)?;
    let bd = datos::bd(&ctx.env)?;
    suscripciones::borrar_endpoint(&bd, sesion.actor.id, endpoint).await?;
    sin_contenido()
}

/// `POST /api/yo/notificaciones/estado` `{endpoint}` → `{activo}`: si ese equipo sigue suscrito
/// para la persona de la sesión (el servidor pudo borrar la suscripción al cerrar en todos, al
/// cambiar la contraseña...). De otra cuenta, inexistente o no permitido → `false`. POST para
/// que el `endpoint` no viaje en la URL. No escribe nada ni hace peticiones al `endpoint`.
pub async fn estado_equipo(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let endpoint = cuerpo
        .get("endpoint")
        .and_then(Value::as_str)
        .ok_or_else(error_endpoint)?;
    let bd = datos::bd(&ctx.env)?;
    let activo = suscripciones::es_de(&bd, sesion.actor.id, endpoint).await?;
    json_ok(&json!({ "activo": activo }))
}

/// `POST /api/yo/notificaciones/prueba`: manda `mensajes::prueba` a todos los equipos de la
/// persona de la sesión y responde 202 `{enviado_a_las, otra_desde, equipos}` (los que la
/// recibieron). Como el correo de prueba: funciona con `AVISOS_ACTIVOS = "no"`, una cada 10
/// minutos (`prueba_push`, 429 con las horas) y 409 si otra petición se adelantó. Sin equipos
/// (o si todos resultaron muertos, que se borran) → 422; si ninguno la recibió por otro fallo
/// → 502. En los dos casos el reclamo se suelta para poder reintentar enseguida.
pub async fn enviar_prueba_push(
    _req: Request,
    ctx: RouteContext<DatosRuta>,
) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let zona = zona_horaria(&ctx.env)?;
    let usuario = usuario_de_sesion(&bd, sesion.actor.id).await?;
    let equipos = suscripciones::de_usuario(&bd, usuario.id).await?;
    if equipos.is_empty() {
        return Err(sin_equipos());
    }
    let tipo = TipoAviso::PruebaPush;
    if let Some(ultima) = registro::ultima_prueba(&bd, usuario.id, tipo).await?
        && let Some(error) = demasiadas(&ultima, sesion.ahora_ms, &zona)?
    {
        return Err(error);
    }
    // La configuración se lee ANTES de reclamar, como en el correo de prueba.
    let lista = match estado_push(&ctx.env) {
        EstadoPush::Listo(c) => variable(&ctx.env, "URL_PUBLICA").map(|base| (c, base)),
        EstadoPush::SinClaves(error) => Err(error),
        EstadoPush::NoCorresponden(_) => Err(ErrorApi::Interno(
            "las claves VAPID no corresponden".to_string(),
        )),
    };
    let (config, base) = match lista {
        Ok(lista) => lista,
        Err(error) => {
            console_error!("avisos: la notificación de prueba no pudo prepararse: {error:?}");
            return Err(ErrorApi::ServicioPush);
        }
    };
    let ahora_iso = reloj::instante_iso(sesion.ahora_ms);
    let clave: String = ahora_iso.chars().take(16).collect();
    if !registro::reclamar(&bd, usuario.id, tipo, &clave, &ahora_iso).await? {
        let real = registro::ultima_prueba(&bd, usuario.id, tipo).await?;
        return Err(match real {
            Some(real) => demasiadas_en(&real, &zona)?,
            None => ErrorApi::PruebaPushEnCurso,
        });
    }
    let notificacion = mensajes::prueba(&clave, &base);
    let ahora_s = sesion.ahora_ms.div_euclid(1000);
    let (mut entregadas, mut fallidas) = (0_u32, 0_u32);
    for s in &equipos {
        let resultado =
            push_envio::enviar(&config, s, &notificacion, TTL_PRUEBA_S, false, ahora_s).await;
        match resultado {
            ResultadoPush::Entregado => {
                entregadas += 1;
                if let Err(error) = suscripciones::marcar_envio(&bd, s.id, &ahora_iso).await {
                    console_error!(
                        "avisos: no se pudo anotar el envío de la suscripción {}: {error:?}",
                        s.id
                    );
                }
            }
            ResultadoPush::Muerta => {
                console_log!(
                    "avisos: la suscripción {} del usuario {} ya no existe; se borra",
                    s.id,
                    usuario.id
                );
                if let Err(error) = suscripciones::borrar_id(&bd, s.id).await {
                    console_error!(
                        "avisos: no se pudo borrar la suscripción {}: {error:?}",
                        s.id
                    );
                }
            }
            ResultadoPush::Fallo(fallo) => {
                fallidas += 1;
                // El texto del fallo es solo el estado o un motivo fijo (ver `clasificar`).
                console_error!(
                    "avisos: falló la notificación de prueba (usuario {}, suscripción {}): {fallo:?}",
                    usuario.id,
                    s.id
                );
            }
        }
    }
    if entregadas == 0 {
        // Un fallo al soltar no cambia la respuesta: se registra.
        if let Err(error) = registro::soltar(&bd, usuario.id, tipo, &clave).await {
            console_error!(
                "avisos: no se pudo soltar la notificación de prueba del usuario {}: {error:?}",
                usuario.id
            );
        }
        return Err(if fallidas == 0 {
            sin_equipos()
        } else {
            ErrorApi::ServicioPush
        });
    }
    let cuerpo = json!({
        "enviado_a_las": reloj::hora_local(&ahora_iso, &zona)?,
        "otra_desde": otra_desde(sesion.ahora_ms, &zona)?,
        "equipos": entregadas,
    });
    Ok(json_ok(&cuerpo)?.with_status(202))
}

/// `POST /api/yo/avisos/prueba`: manda `correo::prueba` al correo de la sesión, con las
/// preferencias guardadas. Funciona con `AVISOS_ACTIVOS = "no"` y no cuenta para el tope
/// diario, pero tiene su propio máximo al día (`quedan_pruebas`). Como mucho uno cada 10 minutos
/// (429 con las horas); si Resend falla, 502 y el
/// reclamo se suelta para poder reintentar enseguida. Solo trabaja con la persona de la sesión.
pub async fn enviar_prueba(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let sesion = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let zona = zona_horaria(&ctx.env)?;
    let usuario = usuario_de_sesion(&bd, sesion.actor.id).await?;
    let ahora_iso = reloj::instante_iso(sesion.ahora_ms);
    if let Some(ultima) = registro::ultima_prueba(&bd, usuario.id, TipoAviso::Prueba).await?
        && let Some(error) = demasiadas(&ultima, sesion.ahora_ms, &zona)?
    {
        return Err(error);
    }
    let hoy = inicio_dia_utc(sesion.ahora_ms);
    if !registro::quedan_pruebas(&bd, usuario.id, &hoy).await? {
        let libre = reloj::instante_iso(siguiente_dia_utc_ms(sesion.ahora_ms));
        return Err(ErrorApi::PruebasAgotadas {
            otra_desde: reloj::hora_local(&libre, &zona)?,
        });
    }
    // Toda la configuración se lee ANTES de reclamar: si falta algo (por ejemplo la clave de
    // Resend, aún sin guardar como secreto) no queda ningún reclamo que bloquee a la persona.
    let (config, base) = match configuracion_de_prueba(&ctx.env) {
        Ok(lista) => lista,
        Err(error) => {
            console_error!("avisos: el correo de prueba no pudo prepararse: {error:?}");
            return Err(ErrorApi::ServicioCorreo);
        }
    };
    let preferencias = registro::preferencias(&bd, &usuario).await?;
    let correo = correo::prueba(&preferencias, sesion.actor.rol, &base);
    // La clave es el instante al minuto: si dos peticiones llegan juntas, solo una reclama.
    let clave: String = ahora_iso.chars().take(16).collect();
    if !registro::reclamar(&bd, usuario.id, TipoAviso::Prueba, &clave, &ahora_iso).await? {
        // Otra petición se adelantó: se informa la hora real de su envío; si ya la soltó
        // (su envío falló), no hay hora que dar.
        let real = registro::ultima_prueba(&bd, usuario.id, TipoAviso::Prueba).await?;
        return Err(match real {
            Some(real) => demasiadas_en(&real, &zona)?,
            None => ErrorApi::PruebaEnCurso,
        });
    }
    let idempotencia = clave_idempotencia(usuario.id, TipoAviso::Prueba, &clave);
    if let Err(fallo) = resend::enviar(&config, &usuario.correo, &correo, &idempotencia).await {
        // Un fallo al soltar no cambia la respuesta: se registra y se responde el 502.
        if let Err(error) = registro::soltar(&bd, usuario.id, TipoAviso::Prueba, &clave).await {
            console_error!(
                "avisos: no se pudo soltar la prueba del usuario {}: {error:?}",
                usuario.id
            );
        }
        // El detalle viene de Resend: se le quita el correo por si lo repite.
        let detalle = format!("{fallo:?}").replace(&usuario.correo, "[destinatario]");
        console_error!(
            "avisos: falló el correo de prueba del usuario {}: {detalle}",
            usuario.id
        );
        return Err(ErrorApi::ServicioCorreo);
    }
    let cuerpo = json!({
        "enviado_a_las": reloj::hora_local(&ahora_iso, &zona)?,
        "otra_desde": otra_desde(sesion.ahora_ms, &zona)?,
    });
    Ok(json_ok(&cuerpo)?.with_status(202))
}

/// Cliente de Resend y base de los enlaces, leídos juntos para fallar antes de reclamar.
fn configuracion_de_prueba(env: &Env) -> Resultado<(ConfigCorreo, String)> {
    Ok((config_correo(env)?, variable(env, "URL_PUBLICA")?))
}

/// Hora local `HH:MM` desde la que se puede pedir otra prueba tras una enviada en `enviado_ms`.
fn otra_desde(enviado_ms: i64, zona: &str) -> Resultado<String> {
    reloj::hora_local(&reloj::instante_iso(libre_para_prueba_ms(enviado_ms)), zona)
}

/// El 429 de la prueba enviada en `enviado_iso`, o `None` si ya pasaron los 10 minutos.
fn demasiadas(enviado_iso: &str, ahora_ms: i64, zona: &str) -> Resultado<Option<ErrorApi>> {
    let enviado_ms = reloj::ms_desde_iso(enviado_iso)
        .ok_or_else(|| ErrorApi::Interno(format!("enviado_en inválido: {enviado_iso}")))?;
    if ahora_ms >= enviado_ms + ESPERA_PRUEBA_MINUTOS * MINUTO_MS {
        return Ok(None);
    }
    demasiadas_en(enviado_iso, zona).map(Some)
}

/// El 429 con las horas locales de una prueba enviada en `enviado_iso`.
fn demasiadas_en(enviado_iso: &str, zona: &str) -> Resultado<ErrorApi> {
    let enviado_ms = reloj::ms_desde_iso(enviado_iso)
        .ok_or_else(|| ErrorApi::Interno(format!("enviado_en inválido: {enviado_iso}")))?;
    Ok(ErrorApi::Demasiadas {
        enviado_a_las: reloj::hora_local(enviado_iso, zona)?,
        otra_desde: otra_desde(enviado_ms, zona)?,
    })
}
