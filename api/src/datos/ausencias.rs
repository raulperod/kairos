//! Tablas `ausencias` y `suplencias`: lecturas (solo wasm32). Las escrituras llegan con las
//! rutas de ausencias.
//!
//! Lo que entra al cálculo de la cobertura son solo las ausencias `aprobada` y los tramos de
//! ellas: una ausencia solicitada, rechazada o cancelada no pausa ni cubre nada.
//! [`sentencias_de_series`] arma las dos consultas que acompañan cada carga de series (por
//! alcance, del detalle o para resolver una fecha) y [`leer`] las convierte.

use super::{entero, error_bd, sentencia};
use crate::ausencias::filas::{Ausencia, FilaAusencia, FilaSuplencia, Tramo, para_el_calculo};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{Actor, Rol};
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Columnas de [`FilaAusencia`] (alias `a`).
const COLUMNAS: &str = "a.id, a.usuario_id, a.desde, a.hasta, a.estado, a.nota, \
     a.motivo_rechazo, a.creada_por, a.creada_en, a.decidida_por, a.decidida_en, a.version, \
     a.actualizada_en";

/// Columnas de [`FilaSuplencia`] (alias `su`).
const COLUMNAS_TRAMO: &str =
    "su.id, su.ausencia_id, su.serie_id, su.suplente_id, su.desde, su.hasta";

/// Tramos (alias `su`) de una ausencia aprobada (alias `t`); siguen más condiciones con `AND`.
const TRAMOS_APROBADOS: &str =
    "FROM suplencias su JOIN ausencias t ON t.id = su.ausencia_id WHERE t.estado = 'aprobada'";

/// Desde qué consulta se piden las ausencias de unas series: el prefijo (`WITH …` o vacío), la
/// subconsulta de los ids de las series y, si se limita a un rango, los parámetros de su fin y
/// de su inicio (`"?3"`, `"?4"`). `persona` es el parámetro de una persona cuyas ausencias se
/// cargan aunque no lleve ninguna de las series (la del alcance, para `ausente_hasta`).
pub(super) struct DeSeries<'a> {
    pub con: &'a str,
    pub ids: &'a str,
    pub rango: Option<(&'a str, &'a str)>,
    pub persona: Option<&'a str>,
}

/// Las dos sentencias de [`DeSeries`], en este orden:
///
/// 1. Las ausencias `aprobada` (que se cruzan con el rango, si lo hay) de los responsables de
///    las series, de las suplentes de sus tramos y, con `persona`, de esa persona.
/// 2. Los tramos de las series (que se cruzan con el rango, si lo hay) de ausencias `aprobada`.
///
/// `valores` van en las dos y deben cubrir todos los parámetros que usen.
pub(super) fn sentencias_de_series(
    bd: &D1Database,
    de: &DeSeries,
    valores: &[JsValue],
) -> Resultado<[D1PreparedStatement; 2]> {
    let DeSeries {
        con,
        ids,
        rango,
        persona,
    } = de;
    let (en_rango_a, en_rango_su) = match rango {
        Some((fin, inicio)) => (
            format!(" AND a.desde <= {fin} AND a.hasta >= {inicio}"),
            format!(" AND su.desde <= {fin} AND su.hasta >= {inicio}"),
        ),
        None => (String::new(), String::new()),
    };
    let tramos = format!("{TRAMOS_APROBADOS} AND su.serie_id IN ({ids}){en_rango_su}");
    let de_la_persona = persona.map_or(String::new(), |p| format!(" OR a.usuario_id = {p}"));
    let ausencias = format!(
        "{con} SELECT {COLUMNAS} FROM ausencias a \
         WHERE a.estado = 'aprobada'{en_rango_a} \
           AND (a.usuario_id IN (SELECT rs.usuario_id FROM responsables_serie rs \
                                 WHERE rs.serie_id IN ({ids})) \
                OR a.usuario_id IN (SELECT su.suplente_id {tramos}){de_la_persona})"
    );
    let tramos = format!("{con} SELECT {COLUMNAS_TRAMO} {tramos}");
    Ok([
        sentencia(bd, &ausencias, valores)?,
        sentencia(bd, &tramos, valores)?,
    ])
}

/// Lee los resultados de [`sentencias_de_series`] para el cálculo
/// (`ausencias::filas::para_el_calculo`).
pub(super) fn leer(
    ausencias: &D1Result,
    tramos: &D1Result,
) -> Resultado<(Vec<Ausencia>, Vec<Tramo>)> {
    let ausencias: Vec<FilaAusencia> = ausencias.results().map_err(error_bd)?;
    let tramos: Vec<FilaSuplencia> = tramos.results().map_err(error_bd)?;
    para_el_calculo(&ausencias, &tramos)
}

/// Resultado de un `count(*) AS n`.
#[derive(serde::Deserialize)]
struct Cuantas {
    n: i64,
}

/// Resultado de un `EXISTS (…) AS si`.
#[derive(serde::Deserialize)]
struct Existe {
    si: i64,
}

/// Filas de una sentencia.
async fn filas<T: serde::de::DeserializeOwned>(
    bd: &D1Database,
    sql: &str,
    valores: &[JsValue],
) -> Resultado<Vec<T>> {
    sentencia(bd, sql, valores)?
        .all()
        .await
        .map_err(error_bd)?
        .results()
        .map_err(error_bd)
}

/// Las ausencias de la persona, en cualquier estado, de la más nueva a la más vieja.
pub async fn de_la_persona(bd: &D1Database, usuario_id: i64) -> Resultado<Vec<FilaAusencia>> {
    filas(
        bd,
        &format!(
            "SELECT {COLUMNAS} FROM ausencias a WHERE a.usuario_id = ?1 \
             ORDER BY a.desde DESC, a.id DESC"
        ),
        &[entero(usuario_id)],
    )
    .await
}

/// Las ausencias, en cualquier estado, de las personas cuyo equipo ACTUAL es `equipo_id`, de
/// la más nueva a la más vieja.
pub async fn del_equipo(bd: &D1Database, equipo_id: i64) -> Resultado<Vec<FilaAusencia>> {
    filas(
        bd,
        &format!(
            "SELECT {COLUMNAS} FROM ausencias a JOIN usuarios u ON u.id = a.usuario_id \
             WHERE u.equipo_id = ?1 ORDER BY a.desde DESC, a.id DESC"
        ),
        &[entero(equipo_id)],
    )
    .await
}

/// La ausencia `id`, en cualquier estado.
pub async fn una(bd: &D1Database, id: i64) -> Resultado<Option<FilaAusencia>> {
    Ok(filas(
        bd,
        &format!("SELECT {COLUMNAS} FROM ausencias a WHERE a.id = ?1"),
        &[entero(id)],
    )
    .await?
    .into_iter()
    .next())
}

/// Los tramos de la ausencia `ausencia_id` (en cualquier estado de ella), por serie y fecha.
pub async fn tramos_de(bd: &D1Database, ausencia_id: i64) -> Resultado<Vec<FilaSuplencia>> {
    filas(
        bd,
        &format!(
            "SELECT {COLUMNAS_TRAMO} FROM suplencias su WHERE su.ausencia_id = ?1 \
             ORDER BY su.serie_id, su.desde"
        ),
        &[entero(ausencia_id)],
    )
    .await
}

/// Si la persona tiene o tuvo un tramo en la serie, de una ausencia `aprobada`: con eso puede
/// ver el detalle aunque no la alcance.
pub async fn fue_suplente(bd: &D1Database, usuario_id: i64, serie_id: i64) -> Resultado<bool> {
    let existe: Vec<Existe> = filas(
        bd,
        &format!(
            "SELECT EXISTS (SELECT 1 {TRAMOS_APROBADOS} \
               AND su.suplente_id = ?1 AND su.serie_id = ?2) AS si"
        ),
        &[entero(usuario_id), entero(serie_id)],
    )
    .await?;
    Ok(existe.first().is_some_and(|e| e.si != 0))
}

/// Cuántas ausencias `solicitada` puede decidir el actor (como `Accion::DecidirAusencia`): la
/// administración, las de cualquiera menos las suyas; un jefe, las de los miembros de su equipo
/// actual; un miembro, ninguna.
pub async fn por_revisar(bd: &D1Database, actor: &Actor) -> Resultado<u32> {
    let base = "SELECT count(*) AS n FROM ausencias a JOIN usuarios u ON u.id = a.usuario_id \
         WHERE a.estado = 'solicitada' AND a.usuario_id <> ?1";
    let cuantas: Vec<Cuantas> = match (actor.rol, actor.equipo_id) {
        (Rol::Admin, _) => filas(bd, base, &[entero(actor.id)]).await?,
        (Rol::Jefe, Some(equipo)) => {
            filas(
                bd,
                &format!("{base} AND u.rol = 'miembro' AND u.equipo_id = ?2"),
                &[entero(actor.id), entero(equipo)],
            )
            .await?
        }
        (Rol::Jefe, None) | (Rol::Miembro, _) => return Ok(0),
    };
    let n = cuantas.first().map_or(0, |c| c.n);
    u32::try_from(n).map_err(|_| ErrorApi::Interno(format!("ausencias por revisar: {n}")))
}
