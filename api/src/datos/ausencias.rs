//! Tablas `ausencias` y `suplencias` (solo wasm32): lo que se carga con cada alcance y lo que
//! leen y escriben las rutas de ausencias. Cada escritura va en un lote con su auditoría.
//!
//! Lo que entra al cálculo de la cobertura son solo las ausencias `aprobada` y los tramos de
//! ellas: una ausencia solicitada, rechazada o cancelada no pausa ni cubre nada.
//! [`sentencias_de_series`] arma las dos consultas que acompañan cada carga de series (por
//! alcance, del detalle o para resolver una fecha) y [`leer`] las convierte.

use super::auditoria::{self, Registro};
use super::festivos;
use super::series::{COLUMNAS_RESUELTA, COLUMNAS_VISTAS, DESDE_VISTAS, ESTA_RESUELTA};
use super::{
    entero, entero_o_nulo, error_bd, filas_cambiadas, lote, sentencia, texto, texto_o_nulo,
};
use crate::actividades::cuerpo::fecha_estricta;
use crate::actividades::{
    FilaOcurrencia, FilaPausa, FilaResponsable, FilaSerie, llenar_a_cargo, llenar_resueltas,
};
use crate::ausencias::filas::{
    Ausencia, EstadoAusencia, FilaAusencia, FilaSuplencia, Tramo, para_el_calculo,
};
use crate::ausencias::reglas::Candidata;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{Actor, Persona, Rol};
use crate::recurrencia::Festivos;
use chrono::NaiveDate;
use serde_json::json;
use std::sync::Arc;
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
pub(super) const TRAMOS_APROBADOS: &str =
    "FROM suplencias su JOIN ausencias t ON t.id = su.ausencia_id WHERE t.estado = 'aprobada'";

/// Desde qué consulta se piden las ausencias de unas series: el prefijo (`WITH …` o vacío) y la
/// subconsulta de los ids de las series. `persona` es el parámetro de una persona cuyas
/// ausencias se cargan aunque no lleve ninguna de las series (la del alcance, para
/// `ausente_hasta`).
pub(super) struct DeSeries<'a> {
    pub con: &'a str,
    pub ids: &'a str,
    pub persona: Option<&'a str>,
}

/// Las dos sentencias de [`DeSeries`], en este orden y sin límite de fechas (todo sigue al día en
/// que toca, que puede quedar lejos del rango que se muestra si se pospuso):
///
/// 1. Las ausencias `aprobada` de los responsables de las series, de las suplentes de sus
///    tramos y, con `persona`, de esa persona.
/// 2. Los tramos de las series de ausencias `aprobada`.
///
/// `valores` van en las dos y deben ser exactamente los parámetros que usen.
pub(super) fn sentencias_de_series(
    bd: &D1Database,
    de: &DeSeries,
    valores: &[JsValue],
) -> Resultado<[D1PreparedStatement; 2]> {
    let DeSeries { con, ids, persona } = de;
    let tramos = format!("{TRAMOS_APROBADOS} AND su.serie_id IN ({ids})");
    let de_la_persona = persona.map_or(String::new(), |p| format!(" OR a.usuario_id = {p}"));
    let ausencias = format!(
        "{con} SELECT {COLUMNAS} FROM ausencias a \
         WHERE a.estado = 'aprobada' \
           AND (a.usuario_id IN (SELECT rs.usuario_id FROM responsables_serie rs \
                                 WHERE rs.serie_id IN ({ids})) \
                OR a.usuario_id IN (SELECT su.suplente_id {tramos}){de_la_persona})"
    );
    let tramos = format!(
        "{con} SELECT {COLUMNAS_TRAMO}, \
         (SELECT u.nombre FROM usuarios u WHERE u.id = su.suplente_id) AS suplente_nombre {tramos}"
    );
    Ok([
        sentencia(bd, &ausencias, valores)?,
        sentencia(bd, &tramos, valores)?,
    ])
}

/// El nombre de la suplente de un tramo, que acompaña a sus columnas en [`sentencias_de_series`].
#[derive(serde::Deserialize)]
struct NombreSuplente {
    suplente_id: i64,
    suplente_nombre: Option<String>,
}

/// Lo que dan [`sentencias_de_series`]: las ausencias y los tramos para el cálculo
/// (`ausencias::filas::para_el_calculo`) y el nombre de cada suplente de esos tramos (id y
/// nombre, sin repetir; sin las cuentas que ya no existen).
pub(super) type ParaElCalculo = (Vec<Ausencia>, Vec<Tramo>, Vec<(i64, String)>);

/// Lee los resultados de [`sentencias_de_series`].
pub(super) fn leer(ausencias: &D1Result, tramos: &D1Result) -> Resultado<ParaElCalculo> {
    let filas_ausencias: Vec<FilaAusencia> = ausencias.results().map_err(error_bd)?;
    let filas_tramos: Vec<FilaSuplencia> = tramos.results().map_err(error_bd)?;
    let nombres: Vec<NombreSuplente> = tramos.results().map_err(error_bd)?;
    let (ausencias, tramos) = para_el_calculo(&filas_ausencias, &filas_tramos)?;
    let mut suplentes: Vec<(i64, String)> = Vec::new();
    for fila in nombres {
        if let Some(nombre) = fila.suplente_nombre
            && !suplentes.iter().any(|(id, _)| *id == fila.suplente_id)
        {
            suplentes.push((fila.suplente_id, nombre));
        }
    }
    Ok((ausencias, tramos, suplentes))
}

/// Los tramos de ausencias `aprobada` que cubre `suplente_id`, para leerlos con
/// [`leer_de_suplente`].
pub(super) fn sentencia_de_suplente(
    bd: &D1Database,
    suplente_id: i64,
) -> Resultado<D1PreparedStatement> {
    sentencia(
        bd,
        &format!("SELECT {COLUMNAS_TRAMO} {TRAMOS_APROBADOS} AND su.suplente_id = ?1"),
        &[entero(suplente_id)],
    )
}

/// Lee el resultado de [`sentencia_de_suplente`].
pub(super) fn leer_de_suplente(resultado: &D1Result) -> Resultado<Vec<Tramo>> {
    let filas: Vec<FilaSuplencia> = resultado.results().map_err(error_bd)?;
    filas.iter().map(Tramo::try_from).collect()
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
/// actual; un miembro, ninguna. Las de cuentas desactivadas no cuentan (tampoco salen en
/// [`listar`]), ni las que ya terminaron sin revisarse (`hasta` antes de `hoy`): ya no se
/// pueden aprobar.
pub async fn por_revisar(bd: &D1Database, actor: &Actor, hoy: NaiveDate) -> Resultado<u32> {
    let base = "SELECT count(*) AS n FROM ausencias a JOIN usuarios u ON u.id = a.usuario_id \
         WHERE a.estado = 'solicitada' AND a.usuario_id <> ?1 AND u.activo = 1 \
           AND a.hasta >= ?2";
    let hoy = texto(&hoy.to_string());
    let cuantas: Vec<Cuantas> = match (actor.rol, actor.equipo_id) {
        (Rol::Admin, _) => filas(bd, base, &[entero(actor.id), hoy]).await?,
        (Rol::Jefe, Some(equipo)) => {
            filas(
                bd,
                &format!("{base} AND u.rol = 'miembro' AND u.equipo_id = ?3"),
                &[entero(actor.id), hoy, entero(equipo)],
            )
            .await?
        }
        (Rol::Jefe, None) | (Rol::Miembro, _) => return Ok(0),
    };
    let n = cuantas.first().map_or(0, |c| c.n);
    u32::try_from(n).map_err(|_| ErrorApi::Interno(format!("ausencias por revisar: {n}")))
}

// ---------- Rutas de ausencias ----------

/// Una ausencia con los nombres y lo que importa de la persona para decidir (su equipo y rol
/// ACTUALES y si su cuenta sigue activa).
#[derive(Debug, Clone, serde::Deserialize)]
pub struct AusenciaListada {
    pub id: i64,
    pub usuario_id: i64,
    pub nombre: String,
    pub equipo_id: Option<i64>,
    pub rol: String,
    pub activo: i64,
    pub desde: String,
    pub hasta: String,
    pub estado: String,
    pub nota: Option<String>,
    pub motivo_rechazo: Option<String>,
    pub creada_por: i64,
    pub creada_por_nombre: String,
    pub creada_en: String,
    pub decidida_por: Option<i64>,
    pub decidida_por_nombre: Option<String>,
    pub decidida_en: Option<String>,
    pub version: i64,
}

impl AusenciaListada {
    /// Para las reglas y el cálculo; una fecha ilegible es `Interno`.
    pub fn ausencia(&self) -> Resultado<Ausencia> {
        let corrupta = || ErrorApi::Interno(format!("ausencia {}: fecha ilegible", self.id));
        Ok(Ausencia {
            id: self.id,
            usuario_id: self.usuario_id,
            desde: fecha_estricta(&self.desde).ok_or_else(corrupta)?,
            hasta: fecha_estricta(&self.hasta).ok_or_else(corrupta)?,
        })
    }

    /// La persona ausente, para `permisos`.
    pub fn persona(&self) -> Persona {
        Persona {
            id: self.usuario_id,
            equipo_id: self.equipo_id,
        }
    }

    /// Su rol; un texto desconocido es `Interno`.
    pub fn rol(&self) -> Resultado<Rol> {
        Rol::desde_texto(&self.rol).ok_or_else(|| {
            ErrorApi::Interno(format!("usuario {}: rol {}", self.usuario_id, self.rol))
        })
    }
}

/// Columnas de [`AusenciaListada`]; requiere [`DESDE_LISTADA`].
const COLUMNAS_LISTADA: &str = "a.id, a.usuario_id, u.nombre, u.equipo_id, u.rol, u.activo, \
     a.desde, a.hasta, a.estado, a.nota, a.motivo_rechazo, a.creada_por, \
     cp.nombre AS creada_por_nombre, a.creada_en, a.decidida_por, \
     dp.nombre AS decidida_por_nombre, a.decidida_en, a.version";

const DESDE_LISTADA: &str = "FROM ausencias a JOIN usuarios u ON u.id = a.usuario_id \
     JOIN usuarios cp ON cp.id = a.creada_por LEFT JOIN usuarios dp ON dp.id = a.decidida_por";

/// Las ausencias, en cualquier estado, de la persona (`Some`) o de las personas ACTIVAS cuyo
/// equipo actual es `equipo` (con `persona` en `None`), de la más nueva a la más vieja.
pub async fn listar(
    bd: &D1Database,
    persona: Option<i64>,
    equipo: Option<i64>,
) -> Resultado<Vec<AusenciaListada>> {
    let (filtro, id) = match (persona, equipo) {
        (Some(id), _) => ("a.usuario_id = ?1", id),
        (None, Some(id)) => ("u.equipo_id = ?1 AND u.activo = 1", id),
        (None, None) => return Ok(Vec::new()),
    };
    filas(
        bd,
        &format!(
            "SELECT {COLUMNAS_LISTADA} {DESDE_LISTADA} WHERE {filtro} \
             ORDER BY a.desde DESC, a.id DESC"
        ),
        &[entero(id)],
    )
    .await
}

/// La ausencia `id` con los datos de la persona, en cualquier estado.
pub async fn listada(bd: &D1Database, id: i64) -> Resultado<Option<AusenciaListada>> {
    Ok(filas(
        bd,
        &format!("SELECT {COLUMNAS_LISTADA} {DESDE_LISTADA} WHERE a.id = ?1"),
        &[entero(id)],
    )
    .await?
    .into_iter()
    .next())
}

/// Las ausencias `ids` como [`listada`], en una sola consulta.
pub async fn listadas_por_id(bd: &D1Database, ids: &[i64]) -> Resultado<Vec<AusenciaListada>> {
    let lista = serde_json::to_string(ids).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
    filas(
        bd,
        &format!(
            "SELECT {COLUMNAS_LISTADA} {DESDE_LISTADA} \
             WHERE a.id IN (SELECT value FROM json_each(?1))"
        ),
        &[texto(&lista)],
    )
    .await
}

/// Datos de una cuenta para registrar o pedir su ausencia.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct PersonaAusente {
    pub id: i64,
    pub equipo_id: Option<i64>,
    pub rol: String,
    pub activo: i64,
}

/// La cuenta `id`, activa o no.
pub async fn persona(bd: &D1Database, id: i64) -> Resultado<Option<PersonaAusente>> {
    Ok(filas(
        bd,
        "SELECT id, equipo_id, rol, activo FROM usuarios WHERE id = ?1",
        &[entero(id)],
    )
    .await?
    .into_iter()
    .next())
}

/// Las series (con su `a_cargo`) que llevan solas las personas de las `ausencias`: no eliminadas, sin
/// `para_equipo` y con un solo responsable, sus pausas reales y la lista de festivos. El cálculo (`ausencias::
/// resumen`) decide cuáles son de cada ausencia. De lo ya resuelto traen lo que puede tocar en
/// alguna de esas ausencias o competir ahí: hasta 31 días por lado.
pub async fn series_solas(
    bd: &D1Database,
    ausencias: &[Ausencia],
) -> Resultado<(Vec<FilaSerie>, Vec<FilaPausa>, Arc<Festivos>)> {
    if ausencias.is_empty() {
        return Ok((Vec::new(), Vec::new(), Arc::default()));
    }
    let en_json = |valor: &serde_json::Value| valor.to_string();
    let lista = en_json(&ausencias.iter().map(|a| a.usuario_id).collect());
    let periodos = en_json(
        &ausencias
            .iter()
            .map(|a| json!([a.usuario_id, a.desde.to_string(), a.hasta.to_string()]))
            .collect(),
    );
    let de = "SELECT s.id FROM series s WHERE s.para_equipo = 0 AND s.eliminada_en IS NULL \
         AND (SELECT count(*) FROM responsables_serie r WHERE r.serie_id = s.id) = 1 \
         AND EXISTS (SELECT 1 FROM responsables_serie r WHERE r.serie_id = s.id \
           AND r.usuario_id IN (SELECT value FROM json_each(?1)))";
    let valores = [texto(&lista)];
    let sentencias = vec![
        sentencia(
            bd,
            &format!("SELECT {COLUMNAS_VISTAS} {DESDE_VISTAS} WHERE s.id IN ({de})"),
            &valores,
        )?,
        sentencia(
            bd,
            &format!("SELECT id, serie_id, desde, hasta FROM pausas WHERE serie_id IN ({de})"),
            &valores,
        )?,
        sentencia(
            bd,
            &format!(
                "SELECT rs.serie_id, u.id, u.nombre, u.equipo_id FROM responsables_serie rs \
                 JOIN usuarios u ON u.id = rs.usuario_id WHERE rs.serie_id IN ({de})"
            ),
            &valores,
        )?,
        festivos::sentencia(bd)?,
        sentencia(
            bd,
            &format!(
                "SELECT DISTINCT {COLUMNAS_RESUELTA} FROM json_each(?2) a \
                 JOIN responsables_serie rs ON rs.usuario_id = json_extract(a.value, '$[0]') \
                 JOIN series s ON s.id = rs.serie_id \
                 JOIN ocurrencias r ON r.serie_id = s.id AND {ESTA_RESUELTA} \
                   AND r.fecha_original BETWEEN date(json_extract(a.value, '$[1]'), '-31 days') \
                     AND COALESCE(date(json_extract(a.value, '$[2]'), '+31 days'), '9999-12-31') \
                 WHERE s.id IN ({de}) AND s.si_no_habil <> 'igual' \
                   AND (s.si_no_habil <> 'saltar' OR EXISTS (SELECT 1 FROM festivos))"
            ),
            &[texto(&lista), texto(&periodos)],
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let [series, pausas, responsables, filas_festivos, resueltas] = resultados.as_slice() else {
        return Err(ErrorApi::Interno(
            "lote de series solas incompleto".to_string(),
        ));
    };
    let mut series: Vec<FilaSerie> = series.results().map_err(error_bd)?;
    let responsables: Vec<FilaResponsable> = responsables.results().map_err(error_bd)?;
    llenar_a_cargo(&mut series, &responsables);
    let festivos = festivos::leer(filas_festivos)?;
    let resueltas: Vec<FilaOcurrencia> = resueltas.results().map_err(error_bd)?;
    llenar_resueltas(&mut series, &resueltas, &festivos);
    Ok((series, pausas.results().map_err(error_bd)?, festivos))
}

/// Los tramos de las ausencias `ids` (en cualquier estado de ellas).
pub async fn tramos_de_varias(bd: &D1Database, ids: &[i64]) -> Resultado<Vec<Tramo>> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let lista = serde_json::to_string(ids).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
    let filas: Vec<FilaSuplencia> = filas(
        bd,
        &format!(
            "SELECT {COLUMNAS_TRAMO} FROM suplencias su \
             WHERE su.ausencia_id IN (SELECT value FROM json_each(?1)) \
             ORDER BY su.serie_id, su.desde"
        ),
        &[texto(&lista)],
    )
    .await?;
    filas.iter().map(Tramo::try_from).collect()
}

/// Las ausencias `solicitada` o `aprobada` de la persona que se cruzan con [`desde`, `hasta`],
/// salvo `salvo` (la que se edita), como periodos para `reglas::sin_encimarse`.
pub async fn encimadas(
    bd: &D1Database,
    usuario_id: i64,
    desde: NaiveDate,
    hasta: NaiveDate,
    salvo: Option<i64>,
) -> Resultado<Vec<(NaiveDate, NaiveDate)>> {
    let otras: Vec<FilaAusencia> = filas(
        bd,
        &format!(
            "SELECT {COLUMNAS} FROM ausencias a WHERE a.usuario_id = ?1 \
               AND a.estado IN ('solicitada', 'aprobada') AND a.desde <= ?3 AND ?2 <= a.hasta \
               AND (?4 IS NULL OR a.id <> ?4)"
        ),
        &[
            entero(usuario_id),
            texto(&desde.to_string()),
            texto(&hasta.to_string()),
            entero_o_nulo(salvo),
        ],
    )
    .await?;
    otras
        .iter()
        .map(|f| Ausencia::try_from(f).map(|a| (a.desde, a.hasta)))
        .collect()
}

/// Las suplentes `ids` como candidatas (las que no existen no vienen) y sus ausencias
/// `aprobada`, para `reglas::validar_suplencias`.
pub async fn candidatas(
    bd: &D1Database,
    ids: &[i64],
) -> Resultado<(Vec<Candidata>, Vec<Ausencia>)> {
    if ids.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    #[derive(serde::Deserialize)]
    struct Fila {
        id: i64,
        equipo_id: Option<i64>,
        activo: i64,
    }
    let lista = serde_json::to_string(ids).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
    let valores = [texto(&lista)];
    let resultados = lote(
        bd,
        vec![
            sentencia(
                bd,
                "SELECT id, equipo_id, activo FROM usuarios \
                 WHERE id IN (SELECT value FROM json_each(?1))",
                &valores,
            )?,
            sentencia(
                bd,
                &format!(
                    "SELECT {COLUMNAS} FROM ausencias a WHERE a.estado = 'aprobada' \
                     AND a.usuario_id IN (SELECT value FROM json_each(?1))"
                ),
                &valores,
            )?,
        ],
    )
    .await?;
    let [personas, ausencias] = resultados.as_slice() else {
        return Err(ErrorApi::Interno(
            "lote de suplentes incompleto".to_string(),
        ));
    };
    let personas: Vec<Fila> = personas.results().map_err(error_bd)?;
    let ausencias: Vec<FilaAusencia> = ausencias.results().map_err(error_bd)?;
    Ok((
        personas
            .into_iter()
            .map(|f| Candidata {
                id: f.id,
                equipo_id: f.equipo_id,
                activa: f.activo == 1,
            })
            .collect(),
        ausencias
            .iter()
            .map(Ausencia::try_from)
            .collect::<Resultado<Vec<_>>>()?,
    ))
}

/// Cómo queda la fila de una ausencia tras escribirla.
#[derive(Debug, Clone)]
pub struct Escritura<'a> {
    pub estado: EstadoAusencia,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub nota: Option<&'a str>,
    pub motivo_rechazo: Option<&'a str>,
    pub decidida_por: Option<i64>,
    /// Instante ISO de la decisión.
    pub decidida_en: Option<&'a str>,
}

/// Los tramos como un arreglo JSON `[[serie_id, suplente_id, desde, hasta], …]`, para
/// insertarlos todos en una sola sentencia con `json_each`.
fn tramos_json(tramos: &[Tramo]) -> Resultado<String> {
    let filas: Vec<serde_json::Value> = tramos
        .iter()
        .map(|t| {
            serde_json::json!([
                t.serie_id,
                t.suplente_id,
                t.desde.to_string(),
                t.hasta.to_string()
            ])
        })
        .collect();
    serde_json::to_string(&filas).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))
}

/// `INSERT` de los tramos de `?{n}` (JSON de [`tramos_json`]) en la ausencia `{ausencia}`, si se
/// cumple `condicion`.
fn insertar_tramos(ausencia: &str, n: u8, condicion: &str) -> String {
    format!(
        "INSERT INTO suplencias (ausencia_id, serie_id, suplente_id, desde, hasta) \
         SELECT {ausencia}, json_extract(value, '$[0]'), json_extract(value, '$[1]'), \
           json_extract(value, '$[2]'), json_extract(value, '$[3]') \
         FROM json_each(?{n}) WHERE {condicion}"
    )
}

/// El id que tendrá la próxima ausencia (`ausencias.id` no es `AUTOINCREMENT`: el mayor más
/// uno). Si otra alta lo toma antes, [`crear`] no escribe nada y responde [`Alta::IdTomado`].
pub async fn proxima(bd: &D1Database) -> Resultado<i64> {
    #[derive(serde::Deserialize)]
    struct Siguiente {
        id: i64,
    }
    let siguiente: Vec<Siguiente> = filas(
        bd,
        "SELECT COALESCE(max(id), 0) + 1 AS id FROM ausencias",
        &[],
    )
    .await?;
    siguiente
        .first()
        .map(|s| s.id)
        .ok_or_else(|| ErrorApi::Interno("sin próximo id de ausencia".to_string()))
}

/// Cómo terminó [`crear`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Alta {
    Creada,
    /// No escribió nada porque otra alta tomó el id a la vez: se puede intentar con otro.
    IdTomado,
    /// No escribió nada porque entre la validación y el lote apareció una ausencia `solicitada`
    /// o `aprobada` de la misma persona que se encima: es un conflicto de verdad.
    Encimada,
}

/// Crea la ausencia `id` (de [`proxima`]) de `usuario_id`, con sus tramos y su auditoría, en un
/// lote. Si no escribió nada, distingue el id tomado por otra alta (se puede reintentar) de una
/// ausencia que se encima y apareció entre la validación y el lote.
///
/// La auditoría va primero, con la misma condición que el alta; los tramos, al final, solo si
/// la fila `id` es la recién creada (de esta persona, de quien la crea, de este instante y con
/// estas fechas).
#[allow(clippy::too_many_arguments)]
pub async fn crear(
    bd: &D1Database,
    id: i64,
    usuario_id: i64,
    fila: &Escritura<'_>,
    creada_por: i64,
    ahora: &str,
    tramos: &[Tramo],
    registro: &Registro<'_>,
) -> Resultado<Alta> {
    let desde = fila.desde.to_string();
    let hasta = fila.hasta.to_string();
    // ?1 id, ?2 persona, ?3 desde, ?4 hasta, ?5 estado, ?6 nota, ?7 quien la crea, ?8 instante,
    // ?9 decidida_por, ?10 decidida_en.
    let valores = [
        entero(id),
        entero(usuario_id),
        texto(&desde),
        texto(&hasta),
        texto(fila.estado.como_texto()),
        texto_o_nulo(fila.nota),
        entero(creada_por),
        texto(ahora),
        entero_o_nulo(fila.decidida_por),
        texto_o_nulo(fila.decidida_en),
    ];
    let libre = |n: u8| {
        let (persona, desde, hasta) = (n + 1, n + 2, n + 3);
        format!(
            "NOT EXISTS (SELECT 1 FROM ausencias WHERE id = ?{n}) \
             AND NOT EXISTS (SELECT 1 FROM ausencias o WHERE o.usuario_id = ?{persona} \
               AND o.estado IN ('solicitada', 'aprobada') AND o.desde <= ?{hasta} \
               AND ?{desde} <= o.hasta)"
        )
    };
    let mut sentencias = vec![
        auditoria::sentencia_si(bd, registro, "?6", &libre(6), &valores[..4])?,
        sentencia(
            bd,
            &format!(
                "INSERT INTO ausencias (id, usuario_id, desde, hasta, estado, nota, creada_por, \
                   creada_en, decidida_por, decidida_en, version, actualizada_en) \
                 SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?8 WHERE {}",
                libre(1)
            ),
            &valores,
        )?,
    ];
    if !tramos.is_empty() {
        // Con sus fechas: otra alta de la misma persona en el mismo milisegundo (sin encimarse)
        // no se queda con estos tramos.
        let suya = "EXISTS (SELECT 1 FROM ausencias WHERE id = ?1 AND usuario_id = ?2 \
             AND creada_por = ?3 AND creada_en = ?4 AND desde = ?6 AND hasta = ?7)";
        sentencias.push(sentencia(
            bd,
            &insertar_tramos("?1", 5, suya),
            &[
                entero(id),
                entero(usuario_id),
                entero(creada_por),
                texto(ahora),
                texto(&tramos_json(tramos)?),
                texto(&desde),
                texto(&hasta),
            ],
        )?);
    }
    let resultados = lote(bd, sentencias).await?;
    let alta = resultados
        .get(1)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    if filas_cambiadas(alta)? > 0 {
        return Ok(Alta::Creada);
    }
    // No escribió nada: o se encima con otra que ya está, o el id ya lo tenía otra alta.
    let otras = encimadas(bd, usuario_id, fila.desde, fila.hasta, None).await?;
    Ok(if otras.is_empty() {
        Alta::IdTomado
    } else {
        Alta::Encimada
    })
}

/// Escribe la ausencia `id` si sigue en `version` (y la sube), con su auditoría y, con
/// `tramos`, reemplazando todos sus tramos; `false` si no escribió nada (otra petición la
/// cambió entre la carga y el lote).
///
/// Todo lleva la condición de la versión, que solo el `UPDATE` del final cambia.
pub async fn escribir(
    bd: &D1Database,
    id: i64,
    version: i64,
    fila: &Escritura<'_>,
    ahora: &str,
    tramos: Option<&[Tramo]>,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let como_se_leyo = |n: u8| {
        format!(
            "EXISTS (SELECT 1 FROM ausencias WHERE id = ?{n} AND version = ?{})",
            n + 1
        )
    };
    let llave = [entero(id), entero(version)];
    let mut sentencias = vec![auditoria::sentencia_si(
        bd,
        registro,
        "?6",
        &como_se_leyo(6),
        &llave,
    )?];
    if let Some(tramos) = tramos {
        sentencias.push(sentencia(
            bd,
            &format!(
                "DELETE FROM suplencias WHERE ausencia_id = ?1 AND {}",
                como_se_leyo(1)
            ),
            &llave,
        )?);
        if !tramos.is_empty() {
            sentencias.push(sentencia(
                bd,
                &insertar_tramos("?1", 3, &como_se_leyo(1)),
                &[entero(id), entero(version), texto(&tramos_json(tramos)?)],
            )?);
        }
    }
    sentencias.push(sentencia(
        bd,
        "UPDATE ausencias SET estado = ?3, desde = ?4, hasta = ?5, nota = ?6, \
           motivo_rechazo = ?7, decidida_por = ?8, decidida_en = ?9, actualizada_en = ?10, \
           version = version + 1 \
         WHERE id = ?1 AND version = ?2",
        &[
            entero(id),
            entero(version),
            texto(fila.estado.como_texto()),
            texto(&fila.desde.to_string()),
            texto(&fila.hasta.to_string()),
            texto_o_nulo(fila.nota),
            texto_o_nulo(fila.motivo_rechazo),
            entero_o_nulo(fila.decidida_por),
            texto_o_nulo(fila.decidida_en),
            texto(ahora),
        ],
    )?);
    let resultados = lote(bd, sentencias).await?;
    let escrita = resultados
        .last()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(escrita)? > 0)
}
