//! Tabla `ocurrencias` (solo wasm32): carga de una ocurrencia con su serie y escritura con
//! control de versión (acciones y marcas de subtareas).

use super::auditoria::{self, Registro};
use super::ausencias::{self, DeSeries};
use super::series;
use super::{
    entero, entero_o_nulo, error_bd, filas_cambiadas, lote, proximo_id, sentencia, texto,
    texto_o_nulo,
};
use crate::actividades::{
    Cambio, Campo, Cargado, FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea,
    desde_ventana, llenar_resueltas,
};
use crate::ausencias::cobertura::Cobertura;
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Estado, Festivos, Serie};
use crate::reloj::instante_iso;
use chrono::NaiveDate;
use std::sync::Arc;
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1Result};

/// Columnas de [`FilaOcurrencia`], con quién la completó (id y nombre). El nombre va en una
/// subconsulta, no en un JOIN, para servir también en los `RETURNING`.
const COLUMNAS: &str = "id, serie_id, fecha_original, estado, fecha_nueva, fecha_tocaba, motivo, \
     comentario, completada_en, version, completada_por, \
     (SELECT nombre FROM usuarios WHERE usuarios.id = ocurrencias.completada_por) \
     AS completada_por_nombre";

/// Una serie (de cualquier responsable, con categoría y nombres) con sus pausas, sus subtareas,
/// la fila de una de sus fechas, las marcas de hechas de esa fila y sus otras filas de la
/// ventana de arrastre, y las ausencias y tramos que deciden quién cubre cada fecha.
pub struct ParaResolver {
    pub serie: FilaSerie,
    pub pausas: Vec<FilaPausa>,
    pub subtareas: Vec<FilaSubtarea>,
    pub ocurrencia: Option<FilaOcurrencia>,
    pub hechas: Vec<FilaHecha>,
    /// Las demás filas con `fecha_original` desde 31 días antes de la ventana de arrastre (una
    /// fecha puede tocar después de su original): con ellas
    /// `actividades::item_de` calcula la racha igual que "Hoy" (todo lo que la corta cae ahí). Si la
    /// serie pasa fechas a otro día, también las resueltas a 62 días o menos de la pedida: las que
    /// pueden competir con ella.
    pub de_la_ventana: Vec<FilaOcurrencia>,
    /// Ausencias aprobadas de los responsables de la serie y de las suplentes de sus tramos.
    pub ausencias: Vec<Ausencia>,
    /// Tramos de la serie, de ausencias aprobadas.
    pub tramos: Vec<Tramo>,
    /// Nombre de cada suplente de esos tramos (id y nombre).
    pub suplentes: Vec<(i64, String)>,
    /// La lista de festivos.
    pub festivos: Arc<Festivos>,
}

impl ParaResolver {
    /// Llena las fechas resueltas de la serie con lo cargado y la fila `actual` de la fecha: la
    /// guardada o, después de escribir, la escrita (al reabrir vuelve a calcularse).
    pub fn llenar_resueltas(&mut self, actual: Option<&FilaOcurrencia>) {
        llenar_resueltas(
            std::slice::from_mut(&mut self.serie),
            self.de_la_ventana.iter().chain(actual),
            &self.festivos,
        );
    }

    /// Lo cargado con `ocurrencia` y `hechas` en lugar de las de la carga (las ya escritas), y
    /// las demás filas de la ventana para la racha, para armar el `Item` con
    /// `actividades::item_de`.
    pub fn cargado<'a>(
        &'a self,
        ocurrencia: &'a FilaOcurrencia,
        hechas: &'a [FilaHecha],
    ) -> Cargado<'a> {
        Cargado {
            series: std::slice::from_ref(&self.serie),
            pausas: &self.pausas,
            ocurrencias: std::slice::from_ref(ocurrencia),
            subtareas: &self.subtareas,
            hechas,
            ventana: &self.de_la_ventana,
            ausencias: &self.ausencias,
            tramos: &self.tramos,
            suplentes: &self.suplentes,
            alcance: None,
            festivos: &self.festivos,
        }
    }

    /// La serie del motor con sus pausas guardadas (sin lo que dejan en pausa las ausencias).
    pub fn motor(&self) -> Resultado<Serie> {
        let pausas: Vec<&FilaPausa> = self.pausas.iter().collect();
        self.serie.serie(&pausas, &self.festivos)
    }

    /// Quién cubre la fecha de la serie que `toca` ese día, si la cubre una suplente: la misma
    /// cobertura que "Hoy" y el detalle.
    pub fn suplente(&self, toca: NaiveDate) -> Option<i64> {
        Cobertura::calcular(
            std::slice::from_ref(&self.serie),
            &self.ausencias,
            &self.tramos,
        )
        .suplente(self.serie.id, toca)
    }
}

/// La serie `serie_id` con lo de `fecha_original` (la misma carga que el detalle,
/// `series::sentencias_de_la_fecha`), sus demás filas de la ventana de arrastre y sus
/// ausencias y tramos (`datos::ausencias::sentencias_de_series`, sin límite de fechas), en un
/// solo lote. `None` si la serie no existe. No filtra por responsable: quien llama decide con
/// `permisos` antes de revelar nada.
pub async fn cargar(
    bd: &D1Database,
    serie_id: i64,
    fecha_original: NaiveDate,
    hoy: NaiveDate,
) -> Resultado<Option<ParaResolver>> {
    let mut sentencias = series::sentencias_de_la_fecha(bd, serie_id, Some(fecha_original))?;
    let fecha = fecha_original.to_string();
    let desde = desde_ventana(hoy).to_string();
    sentencias.push(sentencia(
        bd,
        &format!(
            "SELECT {COLUMNAS} FROM ocurrencias \
             WHERE serie_id = ?1 AND fecha_original >= date(?2, '-31 days') \
               AND fecha_original <> ?3 \
             UNION ALL \
             SELECT {COLUMNAS} FROM ocurrencias \
             WHERE serie_id = ?1 AND fecha_original >= date(?3, '-62 days') \
               AND fecha_original <= date(?3, '+62 days') \
               AND fecha_original < date(?2, '-31 days') AND fecha_original <> ?3 \
               AND estado IN ('completada', 'omitida') \
               AND EXISTS (SELECT 1 FROM series s WHERE s.id = ?1 AND {})",
            series::PASA_FECHAS
        ),
        &[entero(serie_id), texto(&desde), texto(&fecha)],
    )?);
    let de_la_serie = DeSeries {
        con: "",
        ids: "?1",
        persona: None,
    };
    sentencias.extend(ausencias::sentencias_de_series(
        bd,
        &de_la_serie,
        &[entero(serie_id)],
    )?);
    let resultados = lote(bd, sentencias).await?;
    let Some(carga) = series::leer_de_la_fecha(&resultados)? else {
        return Ok(None);
    };
    let [de_la_ventana, filas_ausencias, filas_tramos] =
        &resultados[series::SENTENCIAS_DE_LA_FECHA..]
    else {
        return Err(ErrorApi::Interno(
            "lote de la ocurrencia incompleto".to_string(),
        ));
    };
    let de_la_ventana = de_la_ventana.results().map_err(error_bd)?;
    let (ausencias, tramos, suplentes) = ausencias::leer(filas_ausencias, filas_tramos)?;
    let mut cargada = ParaResolver {
        serie: carga.serie,
        pausas: carga.pausas,
        subtareas: carga.subtareas,
        ocurrencia: carga.ocurrencias.into_iter().next(),
        hechas: carga.hechas,
        de_la_ventana,
        ausencias,
        tramos,
        suplentes,
        festivos: carga.festivos,
    };
    let guardada = cargada.ocurrencia.clone();
    cargada.llenar_resueltas(guardada.as_ref());
    Ok(Some(cargada))
}

/// Qué ocurrencia se escribe, con qué versión la tiene el cliente y cómo estaba la serie al
/// cargarla.
#[derive(Debug, Clone, Copy)]
pub struct Destino<'a> {
    pub serie_id: i64,
    pub fecha_original: NaiveDate,
    /// Versión que el cliente tiene (0 = sin fila).
    pub version: i64,
    /// `fecha_fin` de la serie tal como se leyó al cargar (`None` = NULL).
    pub fin_leido: Option<&'a str>,
}

/// Condición SQL de toda escritura de una ocurrencia (la auditoría y cada escritura del lote):
/// la serie `?s` sigue existiendo, no está eliminada y conserva la `fecha_fin` `?f` que se leyó
/// al cargar (`IS` iguala también NULL). Si un corte, una terminación o un borrado llegó entre
/// la carga y la escritura, no se escribe nada y la ruta responde 409.
fn serie_como_se_leyo(s: u8, f: u8) -> String {
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{s} AND eliminada_en IS NULL \
         AND fecha_fin IS ?{f})"
    )
}

/// `1` si la columna se conserva al actualizar; si no, `0` (para los `CASE` de la escritura).
fn conserva<T>(campo: &Campo<T>) -> JsValue {
    entero(i64::from(campo.conserva()))
}

/// Aplica `cambio` a la ocurrencia si su versión guardada es `version` (0 = sin fila) y la
/// serie sigue como se leyó ([`serie_como_se_leyo`]), y la devuelve ya escrita; `None` si no
/// (conflicto).
///
/// Una sola sentencia `INSERT … ON CONFLICT DO UPDATE … WHERE version = ?`: la fila nueva solo
/// se crea si `version` es 0 y el cambio lo permite; si ya existe, se actualiza solo con la
/// versión correcta. Cada columna sigue su [`Campo`]: al insertar, `Conservar` es `NULL` (y un
/// estado `None`, `pendiente`); al actualizar, `Conservar` la deja como está (un `CASE` por
/// columna), `Poner` la reemplaza y `Borrar` la deja en `NULL`. Si la fila ya estaba completada y
/// sigue completada, `completada_en` y `completada_por` no cambian. La auditoría va ANTES en el
/// mismo lote, con la condición exacta en que la escritura ocurrirá (el lote es una
/// transacción: ambas ven el mismo estado).
pub async fn escribir(
    bd: &D1Database,
    destino: &Destino<'_>,
    cambio: &Cambio<'_>,
    actor_id: i64,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<Option<FilaOcurrencia>> {
    let Destino {
        serie_id,
        fecha_original,
        version,
        fin_leido,
    } = *destino;
    let fecha = fecha_original.to_string();
    let ahora = instante_iso(ahora_ms);
    let permite_insertar = entero(i64::from(cambio.permite_insertar));
    let fecha_nueva = cambio.fecha_nueva.valor().map(|f| f.to_string());
    let fecha_tocaba = cambio.fecha_tocaba.valor().map(|f| f.to_string());
    let completada = cambio.completada.valor().is_some();
    // Completar lo ya completado (guardar el comentario) conserva cuándo y quién la completó.
    const SIGUE_COMPLETADA: &str =
        "ocurrencias.estado = 'completada' AND excluded.estado = 'completada'";
    // ?6 serie_id, ?7 fecha_original, ?8 versión del cliente, ?9 ¿se puede insertar?,
    // ?10 `fecha_fin` leída.
    const ESTA: &str = "FROM ocurrencias WHERE serie_id = ?6 AND fecha_original = ?7";
    let auditoria = auditoria::sentencia_si(
        bd,
        registro,
        // Si la fila aún no existe, el id que le dará el `INSERT` (`AUTOINCREMENT`).
        &format!(
            "COALESCE((SELECT id {ESTA}), {})",
            proximo_id("ocurrencias")
        ),
        &format!(
            "((NOT EXISTS (SELECT 1 {ESTA}) AND ?8 = 0 AND ?9 = 1) \
              OR EXISTS (SELECT 1 {ESTA} AND version = ?8)) \
             AND {}",
            serie_como_se_leyo(6, 10)
        ),
        &[
            entero(serie_id),
            texto(&fecha),
            entero(version),
            permite_insertar.clone(),
            texto_o_nulo(fin_leido),
        ],
    )?;
    // ?17 `fecha_fin` leída: la condición de la serie va al insertar y al actualizar.
    let serie_igual = serie_como_se_leyo(1, 17);
    // `excluded` trae lo que se insertaría; `?N = 1` dice que la columna se conserva.
    let escritura = sentencia(
        bd,
        &format!(
            "INSERT INTO ocurrencias (serie_id, fecha_original, estado, comentario, fecha_nueva, \
               motivo, completada_en, completada_por, version, actualizado_en, fecha_tocaba) \
             SELECT ?1, ?2, ?3, ?5, ?7, ?9, ?11, ?12, 1, ?14, ?18 \
             WHERE ((?15 = 0 AND ?16 = 1) \
                OR EXISTS (SELECT 1 FROM ocurrencias WHERE serie_id = ?1 AND fecha_original = ?2)) \
               AND {serie_igual} \
             ON CONFLICT (serie_id, fecha_original) DO UPDATE SET \
               estado = CASE WHEN ?4 = 1 THEN ocurrencias.estado ELSE excluded.estado END, \
               comentario = CASE WHEN ?6 = 1 \
                 THEN ocurrencias.comentario ELSE excluded.comentario END, \
               fecha_nueva = CASE WHEN ?8 = 1 \
                 THEN ocurrencias.fecha_nueva ELSE excluded.fecha_nueva END, \
               fecha_tocaba = CASE WHEN ?19 = 1 \
                 THEN ocurrencias.fecha_tocaba ELSE excluded.fecha_tocaba END, \
               motivo = CASE WHEN ?10 = 1 THEN ocurrencias.motivo ELSE excluded.motivo END, \
               completada_en = CASE WHEN ?13 = 1 OR ({SIGUE_COMPLETADA}) \
                 THEN ocurrencias.completada_en ELSE excluded.completada_en END, \
               completada_por = CASE WHEN ?13 = 1 OR ({SIGUE_COMPLETADA}) \
                 THEN ocurrencias.completada_por ELSE excluded.completada_por END, \
               version = ocurrencias.version + 1, actualizado_en = excluded.actualizado_en \
             WHERE ocurrencias.version = ?15 AND {serie_igual} \
             RETURNING {COLUMNAS}"
        ),
        &[
            entero(serie_id),
            texto(&fecha),
            texto(cambio.estado.unwrap_or(Estado::Pendiente.como_texto())),
            entero(i64::from(cambio.estado.is_none())),
            texto_o_nulo(cambio.comentario.valor()),
            conserva(&cambio.comentario),
            texto_o_nulo(fecha_nueva.as_deref()),
            conserva(&cambio.fecha_nueva),
            texto_o_nulo(cambio.motivo.valor()),
            conserva(&cambio.motivo),
            texto_o_nulo(completada.then_some(ahora.as_str())),
            entero_o_nulo(completada.then_some(actor_id)),
            conserva(&cambio.completada),
            texto(&ahora),
            entero(version),
            permite_insertar,
            texto_o_nulo(fin_leido),
            texto_o_nulo(fecha_tocaba.as_deref()),
            conserva(&cambio.fecha_tocaba),
        ],
    )?;
    let resultados = lote(bd, vec![auditoria, escritura]).await?;
    escrita(resultados.get(1))
}

/// Marca (`hecha`) o desmarca la subtarea `subtarea_id` en la ocurrencia si su versión guardada
/// es `version` (0 = sin fila) y la serie sigue como se leyó ([`serie_como_se_leyo`]), y la
/// devuelve con la versión subida; `None` si no. `NoEncontrado` si la subtarea no es (o ya no
/// es) de la serie.
///
/// Un lote (una transacción), en este orden: crea la fila como `pendiente` con versión 0 si no
/// existe y `version` es 0; audita, marca o desmarca y sube la versión, cada una solo si la fila
/// tiene `version` (así las tres ven la misma condición, antes de que la última la cambie); y
/// al final comprueba la subtarea. Las cuatro escrituras exigen además que la subtarea siga
/// siendo de la serie (si una edición la borró después de la carga, no se escribe nada y no
/// hay violación de la clave foránea) y que la serie siga como se leyó. Marcar lo ya marcado o
/// desmarcar lo no marcado no cambia las marcas pero sube la versión.
pub async fn marcar_subtarea(
    bd: &D1Database,
    destino: &Destino<'_>,
    subtarea_id: i64,
    hecha: bool,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<Option<FilaOcurrencia>> {
    let Destino {
        serie_id,
        fecha_original,
        version,
        fin_leido,
    } = *destino;
    let fecha = fecha_original.to_string();
    let ahora = instante_iso(ahora_ms);
    // La fila con la versión del cliente: serie, fecha y versión en ?a, ?b y ?c.
    let esta = |a: u8, b: u8, c: u8| {
        format!(
            "FROM ocurrencias WHERE serie_id = ?{a} AND fecha_original = ?{b} AND version = ?{c}"
        )
    };
    // La subtarea ?s sigue siendo de la serie ?a.
    let de_la_serie = |s: u8, a: u8| {
        format!("EXISTS (SELECT 1 FROM subtareas WHERE id = ?{s} AND serie_id = ?{a})")
    };
    // ?1 serie_id, ?2 fecha_original, ?3 versión del cliente, ?4 subtarea, ?5 `fecha_fin`
    // leída, ?6 ahora. `marca` no usa ?6: recibe solo ?1–?5.
    let valores = [
        entero(serie_id),
        texto(&fecha),
        entero(version),
        entero(subtarea_id),
        texto_o_nulo(fin_leido),
        texto(&ahora),
    ];
    let serie_igual = serie_como_se_leyo(1, 5);
    let crear = sentencia(
        bd,
        &format!(
            "INSERT INTO ocurrencias (serie_id, fecha_original, estado, version, actualizado_en) \
             SELECT ?1, ?2, 'pendiente', 0, ?6 WHERE ?3 = 0 AND {} AND {serie_igual} \
               AND NOT EXISTS \
               (SELECT 1 FROM ocurrencias WHERE serie_id = ?1 AND fecha_original = ?2)",
            de_la_serie(4, 1)
        ),
        &valores,
    )?;
    // En la auditoría ?1–?5 son del registro: lo demás va en ?6–?10 (?10, `fecha_fin` leída).
    let auditoria = auditoria::sentencia_si(
        bd,
        registro,
        &format!("(SELECT id {})", esta(6, 7, 8)),
        &format!(
            "EXISTS (SELECT 1 {}) AND {} AND {}",
            esta(6, 7, 8),
            de_la_serie(9, 6),
            serie_como_se_leyo(6, 10)
        ),
        &[
            entero(serie_id),
            texto(&fecha),
            entero(version),
            entero(subtarea_id),
            texto_o_nulo(fin_leido),
        ],
    )?;
    let marca = if hecha {
        format!(
            "INSERT INTO subtareas_hechas (ocurrencia_id, subtarea_id) \
             SELECT id, ?4 {} AND {} AND {serie_igual} ON CONFLICT DO NOTHING",
            esta(1, 2, 3),
            de_la_serie(4, 1)
        )
    } else {
        format!(
            "DELETE FROM subtareas_hechas WHERE subtarea_id = ?4 \
             AND ocurrencia_id IN (SELECT id {}) AND {serie_igual}",
            esta(1, 2, 3)
        )
    };
    let marca = sentencia(bd, &marca, &valores[..5])?;
    let subir = sentencia(
        bd,
        &format!(
            "UPDATE ocurrencias SET version = version + 1, actualizado_en = ?6 \
             WHERE serie_id = ?1 AND fecha_original = ?2 AND version = ?3 AND {} \
               AND {serie_igual} \
             RETURNING {COLUMNAS}",
            de_la_serie(4, 1)
        ),
        &valores,
    )?;
    let comprobar = sentencia(
        bd,
        &format!("SELECT {} AS existe", de_la_serie(2, 1)),
        &[entero(serie_id), entero(subtarea_id)],
    )?;
    let resultados = lote(bd, vec![crear, auditoria, marca, subir, comprobar]).await?;
    let existe: Vec<Existe> = resultados
        .get(4)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?
        .results()
        .map_err(error_bd)?;
    if !existe.first().is_some_and(|e| e.existe == 1) {
        return Err(ErrorApi::NoEncontrado);
    }
    escrita(resultados.get(3))
}

/// Resultado de un `SELECT EXISTS (…) AS existe`.
#[derive(serde::Deserialize)]
struct Existe {
    existe: i64,
}

/// La fila que devolvió (`RETURNING`) la sentencia que escribe; `None` si no cambió ninguna.
fn escrita(resultado: Option<&D1Result>) -> Resultado<Option<FilaOcurrencia>> {
    let resultado =
        resultado.ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    if filas_cambiadas(resultado)? == 0 {
        return Ok(None);
    }
    let filas: Vec<FilaOcurrencia> = resultado.results().map_err(error_bd)?;
    filas
        .into_iter()
        .next()
        .map(Some)
        .ok_or_else(|| ErrorApi::Interno("escritura de ocurrencia sin RETURNING".to_string()))
}
