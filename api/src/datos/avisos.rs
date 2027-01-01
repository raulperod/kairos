//! Preferencias de avisos, destinatarios y registro de avisos enviados (solo wasm32).

use super::{entero, entero_o_nulo, error_bd, filas_cambiadas, sentencia, texto};
use crate::avisos::asignaciones::EntradaBitacoraSerie;
use crate::avisos::calendario::{
    Consumo, PRUEBAS_ENTRE_TODAS, PRUEBAS_POR_PERSONA, TIPOS_DEL_TOPE, TipoAviso,
};
use crate::avisos::preferencias::{HORA_RESUMEN, MINUTOS_PREVIO, Notificaciones, Preferencias};
use crate::datos::usuarios::Usuario;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use chrono::{NaiveTime, Timelike};
use serde::Deserialize;
use std::collections::HashSet;
use worker::{D1Database, console_error};

/// Minutos del previo cuando la fila no los trae (los mismos de `Preferencias::por_defecto`).
const MINUTOS_PREVIO_POR_DEFECTO: u32 = 15;

/// Una persona que puede recibir avisos, con sus preferencias ya resueltas.
#[derive(Debug, Clone)]
pub struct Destinatario {
    pub id: i64,
    pub nombre: String,
    pub correo: String,
    pub rol: Rol,
    pub equipo_id: Option<i64>,
    pub preferencias: Preferencias,
}

/// Columnas de `preferencias_avisos` (booleanos como 0/1, igual que en D1). Los booleanos
/// admiten `NULL` (→ apagado) porque la misma fila se lee también del `LEFT JOIN` de
/// `destinatarios`, donde quien no tiene preferencias las trae todas en `NULL`.
#[derive(Deserialize)]
struct FilaPreferencias {
    resumen_activo: Option<i64>,
    resumen_hora: Option<String>,
    previo_activo: Option<i64>,
    previo_minutos: Option<i64>,
    asignacion_activo: Option<i64>,
    semanal_equipo_activo: Option<i64>,
    resumen_push: Option<i64>,
    asignacion_push: Option<i64>,
    previo_push: Option<i64>,
    semanal_push: Option<i64>,
}

/// Columnas de `FilaPreferencias` para un `SELECT` sobre `preferencias_avisos` con alias `p`.
const COLUMNAS_PREFERENCIAS: &str = "p.resumen_activo, p.resumen_hora, p.previo_activo, \
     p.previo_minutos, p.asignacion_activo, p.semanal_equipo_activo, p.resumen_push, \
     p.asignacion_push, p.previo_push, p.semanal_push";

/// Un interruptor de notificación: `NULL` → sin inicializar; 0/1 → apagado/encendido; otro
/// valor da el motivo para la bitácora.
fn interruptor(valor: Option<i64>, campo: &str) -> Result<Option<bool>, String> {
    match valor {
        None => Ok(None),
        Some(0) => Ok(Some(false)),
        Some(1) => Ok(Some(true)),
        Some(otro) => Err(format!("{campo} inválido: {otro}")),
    }
}

impl FilaPreferencias {
    /// Las preferencias guardadas (`NULL` → valor por defecto; en los `*_push`, sin
    /// inicializar); una hora, unos minutos o un `*_push` fuera de lo válido dan el motivo para
    /// la bitácora (solo `guardar_preferencias` y `notificaciones::suscribir` escriben la tabla,
    /// con valores ya validados).
    fn preferencias(self) -> Result<Preferencias, String> {
        let resumen_hora = match self.resumen_hora.as_deref() {
            None => HORA_RESUMEN,
            Some(h) => NaiveTime::parse_from_str(h, "%H:%M")
                .map_err(|_| format!("resumen_hora inválida: {h:?}"))?,
        };
        let previo_minutos = match self.previo_minutos {
            None => MINUTOS_PREVIO_POR_DEFECTO,
            Some(m) => u32::try_from(m)
                .ok()
                .filter(|m| MINUTOS_PREVIO.contains(m))
                .ok_or_else(|| format!("previo_minutos inválido: {m}"))?,
        };
        let notificaciones = Notificaciones {
            resumen: interruptor(self.resumen_push, "resumen_push")?,
            asignacion: interruptor(self.asignacion_push, "asignacion_push")?,
            previo: interruptor(self.previo_push, "previo_push")?,
            semanal: interruptor(self.semanal_push, "semanal_push")?,
        };
        let activo = |b: Option<i64>| b == Some(1);
        Ok(Preferencias {
            resumen_activo: activo(self.resumen_activo),
            resumen_hora,
            previo_activo: activo(self.previo_activo),
            previo_minutos,
            asignacion_activo: activo(self.asignacion_activo),
            semanal_equipo_activo: activo(self.semanal_equipo_activo),
            notificaciones,
        })
    }
}

/// Fila de `destinatarios`: la cuenta y si tiene preferencias guardadas. Las columnas de
/// preferencias de la misma fila se leen aparte, como `FilaPreferencias`.
#[derive(Deserialize)]
struct FilaDestinatario {
    id: i64,
    nombre: String,
    correo: String,
    rol: String,
    equipo_id: Option<i64>,
    tiene_preferencias: i64,
}

fn rol_de(rol: &str, usuario_id: i64) -> Resultado<Rol> {
    Rol::desde_texto(rol)
        .ok_or_else(|| ErrorApi::Interno(format!("rol desconocido del usuario {usuario_id}")))
}

/// Cuentas activas y no bloqueadas en `ahora_iso` (mismo criterio que el inicio de sesión:
/// `bloqueado_hasta <= ahora` ya no bloquea), por id; sin fila de preferencias →
/// `Preferencias::por_defecto(rol)`. Una fila de preferencias inválida no detiene a los demás:
/// esa persona se omite en esta pasada y el motivo va a la bitácora con `console_error!`.
pub async fn destinatarios(bd: &D1Database, ahora_iso: &str) -> Resultado<Vec<Destinatario>> {
    let resultado = sentencia(
        bd,
        &format!(
            "SELECT u.id, u.nombre, u.correo, u.rol, u.equipo_id, \
                    (p.usuario_id IS NOT NULL) AS tiene_preferencias, {COLUMNAS_PREFERENCIAS} \
             FROM usuarios u LEFT JOIN preferencias_avisos p ON p.usuario_id = u.id \
             WHERE u.activo = 1 AND (u.bloqueado_hasta IS NULL OR u.bloqueado_hasta <= ?1) \
             ORDER BY u.id"
        ),
        &[texto(ahora_iso)],
    )?
    .all()
    .await
    .map_err(error_bd)?;
    // Las mismas filas, leídas dos veces: la cuenta y sus preferencias (en el mismo orden).
    let filas: Vec<FilaDestinatario> = resultado.results().map_err(error_bd)?;
    let guardadas: Vec<FilaPreferencias> = resultado.results().map_err(error_bd)?;
    let mut destinatarios = Vec::with_capacity(filas.len());
    for (f, guardada) in filas.into_iter().zip(guardadas) {
        let rol = rol_de(&f.rol, f.id)?;
        let preferencias = if f.tiene_preferencias == 1 {
            match guardada.preferencias() {
                Ok(p) => p,
                Err(motivo) => {
                    console_error!("avisos: se omitió al usuario {}: {motivo}", f.id);
                    continue;
                }
            }
        } else {
            Preferencias::por_defecto(rol)
        };
        destinatarios.push(Destinatario {
            id: f.id,
            nombre: f.nombre,
            correo: f.correo,
            rol,
            equipo_id: f.equipo_id,
            preferencias,
        });
    }
    Ok(destinatarios)
}

/// Preferencias de `usuario` (la fila de la sesión); sin fila → `Preferencias::por_defecto`.
/// Una fila inválida también da `por_defecto` (y va a la bitácora) para que la persona la vea
/// y la vuelva a guardar.
pub async fn preferencias(bd: &D1Database, usuario: &Usuario) -> Resultado<Preferencias> {
    let fila: Option<FilaPreferencias> = sentencia(
        bd,
        &format!(
            "SELECT {COLUMNAS_PREFERENCIAS} FROM preferencias_avisos p WHERE p.usuario_id = ?1"
        ),
        &[entero(usuario.id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    let por_defecto = || rol_de(&usuario.rol, usuario.id).map(Preferencias::por_defecto);
    match fila.map(FilaPreferencias::preferencias) {
        Some(Ok(p)) => Ok(p),
        Some(Err(motivo)) => {
            console_error!(
                "avisos: preferencias inválidas del usuario {}; se muestran las de por defecto: {motivo}",
                usuario.id
            );
            por_defecto()
        }
        None => por_defecto(),
    }
}

/// Guarda (crea o reemplaza) las preferencias de `usuario_id`. Los interruptores de
/// notificación se guardan si vienen, y desde entonces quedan inicializados aunque nunca haya
/// habido suscripción; los que llegan en `None` conservan lo que ya había.
pub async fn guardar_preferencias(
    bd: &D1Database,
    usuario_id: i64,
    p: &Preferencias,
) -> Resultado<()> {
    let bandera = |b: bool| entero(i64::from(b));
    let push = |b: Option<bool>| entero_o_nulo(b.map(i64::from));
    let n = p.notificaciones;
    let hora = format!(
        "{:02}:{:02}",
        p.resumen_hora.hour(),
        p.resumen_hora.minute()
    );
    sentencia(
        bd,
        "INSERT INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora, \
                previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo, \
                resumen_push, asignacion_push, previo_push, semanal_push) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) \
         ON CONFLICT (usuario_id) DO UPDATE SET \
                resumen_activo = excluded.resumen_activo, \
                resumen_hora = excluded.resumen_hora, \
                previo_activo = excluded.previo_activo, \
                previo_minutos = excluded.previo_minutos, \
                asignacion_activo = excluded.asignacion_activo, \
                semanal_equipo_activo = excluded.semanal_equipo_activo, \
                resumen_push = COALESCE(excluded.resumen_push, resumen_push), \
                asignacion_push = COALESCE(excluded.asignacion_push, asignacion_push), \
                previo_push = COALESCE(excluded.previo_push, previo_push), \
                semanal_push = COALESCE(excluded.semanal_push, semanal_push)",
        &[
            entero(usuario_id),
            bandera(p.resumen_activo),
            texto(&hora),
            bandera(p.previo_activo),
            entero(i64::from(p.previo_minutos)),
            bandera(p.asignacion_activo),
            bandera(p.semanal_equipo_activo),
            push(n.resumen),
            push(n.asignacion),
            push(n.previo),
            push(n.semanal),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// `true` si hoy (desde `desde_iso`) todavía queda un correo de prueba para `usuario_id`:
/// [`PRUEBAS_POR_PERSONA`] y [`PRUEBAS_ENTRE_TODAS`]. Dos personas que pidan el último a la vez
/// pueden pasarse por uno; el margen con la cuota de Resend lo cubre.
pub async fn quedan_pruebas(bd: &D1Database, usuario_id: i64, desde_iso: &str) -> Resultado<bool> {
    #[derive(Deserialize)]
    struct Fila {
        todas: u32,
        suyas: u32,
    }
    let fila: Option<Fila> = sentencia(
        bd,
        "SELECT count(*) AS todas, count(CASE WHEN usuario_id = ?1 THEN 1 END) AS suyas \
         FROM avisos_enviados WHERE tipo = ?2 AND enviado_en >= ?3",
        &[
            entero(usuario_id),
            texto(TipoAviso::Prueba.como_texto()),
            texto(desde_iso),
        ],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(fila.is_none_or(|f| f.suyas < PRUEBAS_POR_PERSONA && f.todas < PRUEBAS_ENTRE_TODAS))
}

/// Avisos hechos, o apartados y vigentes: persona, tipo y clave.
pub struct Reclamados(HashSet<(i64, String, String)>);

impl Reclamados {
    pub fn contiene(&self, usuario_id: i64, tipo: TipoAviso, clave: &str) -> bool {
        self.0
            .contains(&(usuario_id, tipo.como_texto().to_string(), clave.to_string()))
    }
}

/// Los avisos `tipos` de `usuario_id` (o de todas las personas) hechos, o apartados y vigentes en
/// `ahora_iso`, desde `desde_iso`: lo de [`ya_reclamado`] para muchos avisos con una sola consulta.
pub async fn reclamados(
    bd: &D1Database,
    usuario_id: Option<i64>,
    tipos: [TipoAviso; 2],
    desde_iso: &str,
    ahora_iso: &str,
) -> Resultado<Reclamados> {
    #[derive(Deserialize)]
    struct Fila {
        usuario_id: i64,
        tipo: String,
        clave: String,
    }
    let [a, b] = tipos.map(|t| texto(t.como_texto()));
    let mut valores = vec![a, b, texto(desde_iso), texto(ahora_iso)];
    let de_quien = usuario_id.map_or("", |id| {
        valores.push(entero(id));
        "AND usuario_id = ?5"
    });
    let filas: Vec<Fila> = sentencia(
        bd,
        &format!(
            "SELECT usuario_id, tipo, clave FROM avisos_enviados \
             WHERE tipo IN (?1, ?2) AND enviado_en >= ?3 \
               AND (en_curso_hasta IS NULL OR en_curso_hasta >= ?4) {de_quien}"
        ),
        &valores,
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)?;
    Ok(Reclamados(
        filas
            .into_iter()
            .map(|f| (f.usuario_id, f.tipo, f.clave))
            .collect(),
    ))
}

/// Reclama el aviso y lo deja hecho (sin vencimiento): inserta la fila, o toma una cuyo
/// apartado venció. `true` si este proceso se lo quedó; una fila hecha, o apartada y vigente, da
/// `false` y no cambia. Es para la prueba de correo y de push y para lo que no envía nada (el
/// semanal vacío). El revisor, antes de enviar, usa [`apartar`].
///
/// La fila es única por usuario, tipo y clave: si dos procesos compiten, solo uno la inserta.
pub async fn reclamar(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
    ahora_iso: &str,
) -> Resultado<bool> {
    let resultado = sentencia(
        bd,
        "INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) \
         VALUES (?1, ?2, ?3, ?4) \
         ON CONFLICT (usuario_id, tipo, clave) DO UPDATE SET \
                enviado_en = excluded.enviado_en, en_curso_hasta = NULL \
         WHERE avisos_enviados.en_curso_hasta IS NOT NULL \
           AND avisos_enviados.en_curso_hasta < ?4",
        &[
            entero(usuario_id),
            texto(tipo.como_texto()),
            texto(clave),
            texto(ahora_iso),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}

/// Aparta el aviso hasta `vence_iso` ANTES de enviarlo: inserta la fila, o retoma una cuyo
/// apartado venció (nadie la confirmó ni la soltó). `true` si este proceso se lo quedó; una
/// fila hecha, o apartada y vigente, da `false`. Los instantes se comparan como texto: todos
/// salen de `reloj::instante_iso`.
pub async fn apartar(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
    ahora_iso: &str,
    vence_iso: &str,
) -> Resultado<bool> {
    let resultado = sentencia(
        bd,
        "INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta) \
         VALUES (?1, ?2, ?3, ?4, ?5) \
         ON CONFLICT (usuario_id, tipo, clave) DO UPDATE SET \
                enviado_en = excluded.enviado_en, en_curso_hasta = excluded.en_curso_hasta \
         WHERE avisos_enviados.en_curso_hasta IS NOT NULL \
           AND avisos_enviados.en_curso_hasta < ?4",
        &[
            entero(usuario_id),
            texto(tipo.como_texto()),
            texto(clave),
            texto(ahora_iso),
            texto(vence_iso),
        ],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(filas_cambiadas(&resultado)? == 1)
}

/// Deja hecho un aviso apartado cuyo envío ya no se reintenta.
pub async fn confirmar(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
) -> Resultado<()> {
    sentencia(
        bd,
        "UPDATE avisos_enviados SET en_curso_hasta = NULL \
         WHERE usuario_id = ?1 AND tipo = ?2 AND clave = ?3",
        &[entero(usuario_id), texto(tipo.como_texto()), texto(clave)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

/// `true` si el aviso está hecho o apartado y vigente en `ahora_iso` (un apartado vencido no
/// cuenta: hay que retomarlo). Es solo un atajo para no calcular de nuevo lo que ya salió: la
/// garantía contra duplicados sigue siendo [`apartar`].
pub async fn ya_reclamado(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
    ahora_iso: &str,
) -> Resultado<bool> {
    let fila: Option<serde_json::Value> = sentencia(
        bd,
        "SELECT 1 AS n FROM avisos_enviados WHERE usuario_id = ?1 AND tipo = ?2 AND clave = ?3 \
           AND (en_curso_hasta IS NULL OR en_curso_hasta >= ?4)",
        &[
            entero(usuario_id),
            texto(tipo.como_texto()),
            texto(clave),
            texto(ahora_iso),
        ],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(fila.is_some())
}

/// `enviado_en` de la prueba `tipo` (`Prueba`, el correo, o `PruebaPush`) más reciente de
/// `usuario_id`, si hay alguna.
pub async fn ultima_prueba(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
) -> Resultado<Option<String>> {
    let fila: Option<FilaEnviado> = sentencia(
        bd,
        "SELECT enviado_en FROM avisos_enviados WHERE usuario_id = ?1 AND tipo = ?2 \
         ORDER BY enviado_en DESC LIMIT 1",
        &[entero(usuario_id), texto(tipo.como_texto())],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    Ok(fila.map(|f| f.enviado_en))
}

#[derive(Deserialize)]
struct FilaEnviado {
    enviado_en: String,
}

/// Suelta un aviso reclamado cuyo envío falló, para que otro proceso pueda reintentarlo.
pub async fn soltar(
    bd: &D1Database,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
) -> Resultado<()> {
    sentencia(
        bd,
        "DELETE FROM avisos_enviados WHERE usuario_id = ?1 AND tipo = ?2 AND clave = ?3",
        &[entero(usuario_id), texto(tipo.como_texto()), texto(clave)],
    )?
    .run()
    .await
    .map_err(error_bd)?;
    Ok(())
}

#[derive(Deserialize)]
struct FilaConsumo {
    total: i64,
    a_pedido: i64,
    de_la_cuenta: i64,
}

/// Lo que ya se gastó del tope desde `desde_iso` (ver [`cupo`](crate::avisos::calendario::cupo)), antes de
/// enviar el aviso `tipo` con `clave` a `usuario_id`. Un previo lo causa quien lo recibe; una
/// asignación o un aviso de ausencia, quien hizo el cambio: su clave lleva la entrada de la
/// bitácora.
pub async fn consumo_desde(
    bd: &D1Database,
    desde_iso: &str,
    usuario_id: i64,
    tipo: TipoAviso,
    clave: &str,
) -> Resultado<Consumo> {
    let [resumen, previo, asignacion, semanal] = TIPOS_DEL_TOPE.map(|t| texto(t.como_texto()));
    let fila: Option<FilaConsumo> = sentencia(
        bd,
        "WITH enviados AS ( \
           SELECT tipo, clave, CASE tipo \
             WHEN ?3 THEN usuario_id \
             WHEN ?4 THEN (SELECT a.usuario_id FROM auditoria a \
                           WHERE a.id = CAST(replace(clave, 'ausencia-', '') AS INTEGER)) \
           END AS causa \
           FROM avisos_enviados WHERE enviado_en >= ?1 AND tipo IN (?2, ?3, ?4, ?5) \
         ), este AS ( \
           SELECT CASE ?7 \
             WHEN ?4 THEN (SELECT a.usuario_id FROM auditoria a \
                           WHERE a.id = CAST(replace(?8, 'ausencia-', '') AS INTEGER)) \
             ELSE ?6 \
           END AS causa \
         ) \
         SELECT count(*) AS total, \
           count(CASE WHEN tipo IN (?3, ?4) THEN 1 END) AS a_pedido, \
           count(DISTINCT CASE WHEN causa = (SELECT causa FROM este) AND clave <> ?8 THEN clave END) AS de_la_cuenta \
         FROM enviados",
        &[
            texto(desde_iso),
            resumen,
            previo,
            asignacion,
            semanal,
            entero(usuario_id),
            texto(tipo.como_texto()),
            texto(clave),
        ],
    )?
    .first(None)
    .await
    .map_err(error_bd)?;
    let fila = fila.ok_or_else(|| ErrorApi::Interno("consumo de avisos sin fila".to_string()))?;
    let cuenta = |n: i64| {
        u32::try_from(n).map_err(|_| ErrorApi::Interno(format!("cuenta de avisos inválida: {n}")))
    };
    Ok(Consumo {
        total: cuenta(fila.total)?,
        a_pedido: cuenta(fila.a_pedido)?,
        de_la_cuenta: cuenta(fila.de_la_cuenta)?,
    })
}

#[derive(Deserialize)]
struct FilaEntradaSerie {
    id: i64,
    accion: String,
    usuario_id: Option<i64>,
    entidad_id: Option<i64>,
    detalle: Option<String>,
}

/// Entradas `serie.crear` y `serie.cortar` de la bitácora desde `desde_iso` (incluido), por
/// id; un `detalle` nulo llega vacío (y `asignaciones` lo ignora).
pub async fn entradas_de_series(
    bd: &D1Database,
    desde_iso: &str,
) -> Resultado<Vec<EntradaBitacoraSerie>> {
    entradas(bd, &["serie.crear", "serie.cortar"], desde_iso).await
}

/// Las entradas de la bitácora que avisan de una ausencia (`avisos::ausencias`) desde
/// `desde_iso` (incluido), por id.
pub async fn entradas_de_ausencias(
    bd: &D1Database,
    desde_iso: &str,
) -> Resultado<Vec<EntradaBitacoraSerie>> {
    let acciones = [
        "ausencia.solicitar",
        "ausencia.registrar",
        "ausencia.aprobar",
        "ausencia.rechazar",
        "ausencia.editar",
    ];
    entradas(bd, &acciones, desde_iso).await
}

/// Entradas de la bitácora con una de `acciones` desde `desde_iso`; los nombres de las acciones
/// son constantes y van como valores (`?2`, `?3`…).
async fn entradas(
    bd: &D1Database,
    acciones: &[&str],
    desde_iso: &str,
) -> Resultado<Vec<EntradaBitacoraSerie>> {
    let marcas: Vec<String> = (2..acciones.len() + 2).map(|i| format!("?{i}")).collect();
    let mut valores = vec![texto(desde_iso)];
    valores.extend(acciones.iter().map(|a| texto(a)));
    let filas: Vec<FilaEntradaSerie> = sentencia(
        bd,
        &format!(
            "SELECT id, accion, usuario_id, entidad_id, detalle FROM auditoria \
             WHERE accion IN ({}) AND creado_en >= ?1 ORDER BY id",
            marcas.join(", ")
        ),
        &valores,
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)?;
    Ok(filas
        .into_iter()
        .map(|f| EntradaBitacoraSerie {
            id: f.id,
            accion: f.accion,
            usuario_id: f.usuario_id,
            entidad_id: f.entidad_id,
            detalle: f.detalle.unwrap_or_default(),
        })
        .collect())
}
