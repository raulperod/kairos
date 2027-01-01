//! Tabla `series`, la carga de las vistas ("Hoy", calendario y lista) por alcance, la del
//! detalle de una serie, y su edición, corte y eliminación (solo wasm32).
//!
//! Las lecturas por alcance filtran por responsable (la persona o las cuentas activas del
//! equipo, en `responsables_serie`, más las series del equipo entero) en el propio SQL; el
//! detalle carga la serie de cualquier responsable y la ruta decide con `permisos` antes de
//! revelar nada. Toda lectura de series carga en el mismo lote sus responsables y llena
//! `FilaSerie::a_cargo` con `actividades::llenar_a_cargo`. La que además calcula fechas llena
//! `FilaSerie::resueltas` con `actividades::llenar_resueltas`, con las filas que ya trae y las que
//! pueden competir con una que quedó lejos del rango (hasta 31 días a su destino y otros 31 a las
//! que compiten por él).

use super::auditoria::{self, Registro};
use super::ausencias::{self, DeSeries};
use super::festivos;
use super::{
    entero, entero_o_nulo, error_bd, filas_cambiadas, lote, sentencia, texto, texto_o_nulo,
};
use crate::actividades::{
    ACargoPedido, Alcance, CargaDetalle, Cargado, EdicionSerie, FilaHecha, FilaHistorial,
    FilaOcurrencia, FilaPausa, FilaPertenencia, FilaResponsable, FilaSerie, FilaSubtarea,
    NuevaSerie, SALTOS_MAXIMOS_ORIGEN, SerieCortada, desde_ventana, llenar_a_cargo,
    llenar_resueltas, periodos_de, recortar, solo_equipos_actuales, solo_las_que_ve,
};
use crate::ausencias::cobertura::cubre_alguna;
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Actor;
use crate::recurrencia::Festivos;
use crate::reloj::instante_iso;
use chrono::NaiveDate;
use std::collections::HashSet;
use std::sync::Arc;
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Columnas de [`FilaOcurrencia`], con quién la completó (el nombre por subconsulta, como en
/// `datos::ocurrencias`).
const COLUMNAS_OCURRENCIA: &str = "id, serie_id, fecha_original, estado, fecha_nueva, fecha_tocaba, motivo, \
     comentario, completada_en, version, completada_por, \
     (SELECT nombre FROM usuarios WHERE usuarios.id = ocurrencias.completada_por) \
     AS completada_por_nombre";

/// Columnas de una [`FilaOcurrencia`] (alias `r`) que solo se carga por si ya está resuelta, para
/// [`llenar_resueltas`].
pub(super) const COLUMNAS_RESUELTA: &str = "r.serie_id, r.fecha_original, r.estado, r.fecha_nueva, \
     r.fecha_tocaba, NULL AS comentario, NULL AS completada_en, r.version";

/// La fila `r` ya está resuelta.
pub(super) const ESTA_RESUELTA: &str = "r.estado IN ('completada', 'omitida')";

/// La serie `s` puede pasar fechas a otro día: solo ahí compiten dos por el mismo.
pub(super) const PASA_FECHAS: &str = "s.si_no_habil IN ('siguiente', 'anterior')";

/// Las resueltas que pueden competir con una fecha de las series de `filtro` (alias `s`) pospuesta a
/// [`?2`, `?3`]. Una pospuesta entra al rango por su fecha nueva: su original, que decide el día en
/// que tocaba (y con él, de quién es), puede quedar lejos. El `+` hace que SQLite empiece por ellas
/// (`idx_ocurrencias_fecha_nueva`) y no recorra el historial de cada serie.
fn resueltas_junto_a_pospuestas(filtro: &str) -> String {
    format!(
        "SELECT DISTINCT {COLUMNAS_RESUELTA} FROM series s \
         JOIN ocurrencias p ON +p.serie_id = s.id AND p.estado = 'pospuesta' \
           AND p.fecha_nueva BETWEEN ?2 AND ?3 \
         JOIN ocurrencias r ON r.serie_id = s.id AND {ESTA_RESUELTA} \
           AND r.fecha_original BETWEEN date(p.fecha_original, '-62 days') \
             AND COALESCE(date(p.fecha_original, '+62 days'), '9999-12-31') \
         WHERE {PASA_FECHAS} AND {filtro}"
    )
}

/// `cadena (id, saltos)`: la serie `?1` y sus antecesoras por `serie_origen_id`, hasta `?2`
/// saltos (el contador corta también un ciclo).
macro_rules! cadena {
    () => {
        "WITH RECURSIVE cadena (id, saltos) AS ( \
           SELECT ?1, 0 \
           UNION ALL \
           SELECT s.serie_origen_id, c.saltos + 1 FROM series s JOIN cadena c ON s.id = c.id \
           WHERE s.serie_origen_id IS NOT NULL AND c.saltos < ?2)"
    };
}

/// Historial de la serie `?1` y de sus antecesoras (por `serie_origen_id`, hasta `?2` saltos:
/// el contador corta también un ciclo), con el nombre de quien completó cada ocurrencia.
///
/// Sin `ORDER BY` ni `LIMIT`: `actividades::armar_historial` filtra primero las filas de las
/// series que el actor no puede ver (con los responsables de cada una, que se cargan aparte) y
/// solo después ordena y aplica el tope de 50 (un `LIMIT` aquí descartaría filas visibles
/// detrás de otras que luego se filtran).
const HISTORIAL: &str = concat!(
    cadena!(),
    " SELECT o.serie_id, o.fecha_original, o.estado, o.fecha_nueva, o.fecha_tocaba, o.motivo, \
       o.comentario, o.completada_en, u.nombre AS completada_por_nombre \
     FROM ocurrencias o LEFT JOIN usuarios u ON u.id = o.completada_por \
     WHERE o.serie_id IN (SELECT id FROM cadena)"
);

/// Responsables de las antecesoras de la serie `?1` (la misma cadena que [`HISTORIAL`]).
const RESPONSABLES_ANTECESORAS: &str = concat!(
    cadena!(),
    " SELECT rs.serie_id, u.id, u.nombre, u.equipo_id \
     FROM responsables_serie rs JOIN usuarios u ON u.id = rs.usuario_id \
     WHERE rs.serie_id IN (SELECT id FROM cadena) AND rs.serie_id <> ?1"
);

/// Responsables ([`FilaResponsable`], con su equipo ACTUAL) de las series de la subconsulta que
/// sigue, entre paréntesis.
const RESPONSABLES_DE: &str = "SELECT rs.serie_id, u.id, u.nombre, u.equipo_id \
     FROM responsables_serie rs JOIN usuarios u ON u.id = rs.usuario_id WHERE rs.serie_id IN";

/// Pausas de las antecesoras de la serie `?1` (la misma cadena que [`HISTORIAL`]).
const PAUSAS_ANTECESORAS: &str = concat!(
    cadena!(),
    " SELECT id, serie_id, desde, hasta FROM pausas \
     WHERE serie_id IN (SELECT id FROM cadena) AND serie_id <> ?1"
);

/// Columnas de [`FilaSerie`] sin prefijo (para `RETURNING`).
const COLUMNAS: &str = "id, titulo, descripcion, prioridad, hora, duracion_min, regla_tipo, \
     regla_intervalo, regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes, \
     fecha_inicio, fecha_fin, arrastrar, creador_id, equipo_id, creado_en, para_equipo, plazo_dias, \
     si_no_habil";

/// Columnas de [`FilaSerie`] para las vistas: además, el nombre del equipo de la serie, la
/// categoría, el nombre del creador, la eliminación y el origen (requiere [`DESDE_VISTAS`]).
/// Los responsables se cargan aparte ([`RESPONSABLES_DE`]).
pub(super) const COLUMNAS_VISTAS: &str = "s.id, s.titulo, s.descripcion, s.prioridad, s.hora, \
     s.duracion_min, s.regla_tipo, s.regla_intervalo, s.regla_dias_semana, s.regla_dia_mes, \
     s.regla_posicion, s.regla_mes, s.fecha_inicio, s.fecha_fin, s.arrastrar, s.creador_id, \
     s.equipo_id, s.creado_en, s.para_equipo, s.plazo_dias, s.si_no_habil, eq.nombre AS equipo_nombre, \
     s.categoria_id, c.nombre AS categoria_nombre, c.color AS categoria_color, \
     cr.nombre AS creador_nombre, s.eliminada_en, s.serie_origen_id";

/// Series con su creador, su categoría (si tiene) y su equipo (si tiene).
pub(super) const DESDE_VISTAS: &str = "FROM series s \
     JOIN usuarios cr ON cr.id = s.creador_id LEFT JOIN categorias c ON c.id = s.categoria_id \
     LEFT JOIN equipos eq ON eq.id = s.equipo_id";

/// `$dia` 31 días antes: lo más que puede haberse movido una fecha por un día no hábil
/// (`recurrencia::habiles::TOPE_DIAS`). SQL compara fechas originales con el rango así ampliado; las
/// filas de más las quita el motor, que sabe en qué día toca cada una.
macro_rules! antes {
    ($dia:literal) => {
        concat!("date(", $dia, ", '-31 days')")
    };
}

/// `$dia` 31 días después (ver [`antes`]). Al final del calendario `date` da `NULL`.
macro_rules! despues {
    ($dia:literal) => {
        concat!("COALESCE(date(", $dia, ", '+31 days'), '9999-12-31')")
    };
}

/// Ocurrencias (alias `$o`) que pueden caer en [`?2`, `?3`]: por su fecha original, movida o no,
/// por la nueva o por la que tocaba al resolverla.
macro_rules! en_rango {
    ($o:literal) => {
        concat!(
            "(",
            $o,
            ".fecha_original BETWEEN ",
            antes!("?2"),
            " AND ",
            despues!("?3"),
            " OR ",
            $o,
            ".fecha_nueva BETWEEN ?2 AND ?3 OR ",
            $o,
            ".fecha_tocaba BETWEEN ?2 AND ?3)"
        )
    };
}

/// Series que la persona `?1` cubre como suplente en un tramo de una ausencia aprobada que se
/// cruza con [`$inicio`, `$fin`] (parámetros entre corchetes). El tramo se compara con el día en
/// que toca cada fecha, así que no se amplía.
macro_rules! cubre_en_tramo {
    ($fin:literal, $inicio:literal) => {
        concat!(
            "s.id IN (SELECT su.serie_id FROM suplencias su \
               JOIN ausencias t ON t.id = su.ausencia_id \
               WHERE t.estado = 'aprobada' AND su.suplente_id = ?1 \
                 AND su.desde <= ",
            $fin,
            " AND su.hasta >= ",
            $inicio,
            ")"
        )
    };
}

/// Series con una ocurrencia que `?1` puede cubrir y cuya fecha nueva cae en [`?2`, `?3`]: todo
/// sigue al día en que tocaba, también una cubierta pospuesta mucho después del fin de la ausencia.
/// SQL solo conoce la original, así que la compara con el tramo ampliado: puede traer series de más
/// (quien la use las quita con el motor).
macro_rules! cubre_pospuesta {
    () => {
        concat!(
            "s.id IN (SELECT su.serie_id FROM suplencias su \
               JOIN ausencias t ON t.id = su.ausencia_id \
               JOIN ocurrencias po ON po.serie_id = su.serie_id \
               WHERE t.estado = 'aprobada' AND su.suplente_id = ?1 \
                 AND po.fecha_original BETWEEN ",
            antes!("su.desde"),
            " AND ",
            despues!("su.hasta"),
            " AND po.fecha_nueva BETWEEN ?2 AND ?3)"
        )
    };
}

/// Alcance de una persona (`?1`): las series donde es responsable, más las del equipo entero de
/// un equipo al que pertenece o perteneció (luego se recortan a sus fechas de pertenencia), más
/// las que cubre como suplente en un tramo que se cruza con [`?4`, `?3`] (`?4`: el inicio de la
/// ventana de arrastre, o del rango sin ventana: las cubiertas sin resolver se siguen viendo
/// después del fin de la ausencia) o con una fecha cubierta pospuesta a [`?2`, `?3`].
const DE_PERSONA: &str = concat!(
    "((s.para_equipo = 0 AND s.id IN (SELECT serie_id FROM responsables_serie WHERE usuario_id = ?1)) \
     OR (s.para_equipo = 1 AND s.equipo_id IN (SELECT equipo_id FROM pertenencias WHERE usuario_id = ?1)) \
     OR ",
    cubre_en_tramo!("?3", "?4"),
    " OR ",
    cubre_pospuesta!(),
    ")"
);

/// Como [`DE_PERSONA`], pero las del equipo entero solo del equipo ACTUAL (la pertenencia
/// abierta): la lista de series de una persona no muestra las de equipos anteriores, que
/// `VerSerie` ya no le deja abrir. Las que cubre, con un tramo que se cruza con [`?2`, `?3`]
/// (desde el inicio de la ventana de arrastre hasta hoy). Faltan las de
/// [`cubre_pospuesta`], que [`vigentes_del_alcance`] comprueba con el motor.
const DE_PERSONA_ACTUAL: &str = concat!(
    "((s.para_equipo = 0 AND s.id IN (SELECT serie_id FROM responsables_serie WHERE usuario_id = ?1)) \
     OR (s.para_equipo = 1 AND s.equipo_id IN (SELECT equipo_id FROM pertenencias WHERE usuario_id = ?1 AND hasta IS NULL)) \
     OR ",
    cubre_en_tramo!("?3", "?2"),
    ")"
);

/// Con una fecha que `?1` quizá cubre, pospuesta a [`?2`, `?3`].
const CUBRE_POSPUESTA: &str = cubre_pospuesta!();

/// Alcance de un equipo (`?1`): las series con algún responsable activo cuyo equipo ACTUAL es
/// `?1`, más las del equipo entero de `?1`. El `IN` no repite series.
const DE_EQUIPO: &str = "((s.para_equipo = 0 AND s.id IN (SELECT rs.serie_id FROM responsables_serie rs JOIN usuarios u ON u.id = rs.usuario_id WHERE u.activo = 1 AND u.equipo_id = ?1)) OR (s.para_equipo = 1 AND s.equipo_id = ?1))";

/// Pertenencias ([`FilaPertenencia`]) con los datos de la cuenta; sigue el filtro.
const PERTENENCIAS: &str = "SELECT p.usuario_id, u.nombre, p.equipo_id, p.desde, p.hasta, \
     u.activo, u.equipo_id AS equipo_actual \
     FROM pertenencias p JOIN usuarios u ON u.id = p.usuario_id WHERE";

/// Que pueden tener algo en [`?2`, `?3`]: empezadas antes de que termine el rango y sin terminar
/// más de 31 días antes de que empiece (la última fecha puede tocar después del fin), o con una
/// ocurrencia que puede caer en él: también una serie que empieza después del rango con una fecha
/// adelantada a él. Va entre paréntesis porque se une con `AND` al filtro del alcance.
const VIGENTES: &str = concat!(
    "((s.fecha_inicio <= ?3 AND (s.fecha_fin IS NULL OR s.fecha_fin >= ",
    antes!("?2"),
    ")) OR EXISTS (SELECT 1 FROM ocurrencias v WHERE v.serie_id = s.id AND ",
    en_rango!("v"),
    "))"
);

/// [`en_rango`] con el alias `o`.
const EN_RANGO: &str = en_rango!("o");

/// Lo cargado de D1 para un alcance y un rango (ver [`del_alcance`]).
pub struct CargaAlcance {
    pub series: Vec<FilaSerie>,
    pub pausas: Vec<FilaPausa>,
    pub ocurrencias: Vec<FilaOcurrencia>,
    pub subtareas: Vec<FilaSubtarea>,
    pub hechas: Vec<FilaHecha>,
    /// Filas de las mismas series desde el inicio de la ventana de arrastre (ver
    /// [`del_alcance`]); vacía si no se pidió.
    pub ventana: Vec<FilaOcurrencia>,
    /// Responsables de las series (ya volcados en `FilaSerie::a_cargo`).
    pub responsables: Vec<FilaResponsable>,
    /// Pertenencias: las de la persona, o las filas del equipo.
    pub pertenencias: Vec<FilaPertenencia>,
    /// De quién es la carga: decide qué ve de las series que una ausencia afecta.
    pub alcance: Alcance,
    /// Ausencias aprobadas (sin límite de fechas) de los responsables de las series, de las
    /// suplentes de sus tramos y, en `Alcance::Persona`, de la persona (ver [`del_alcance`]).
    pub ausencias: Vec<Ausencia>,
    /// Tramos de las series, de ausencias aprobadas (sin límite de fechas).
    pub tramos: Vec<Tramo>,
    /// Nombre de cada suplente de esos tramos (id y nombre).
    pub suplentes: Vec<(i64, String)>,
    /// La lista de festivos.
    pub festivos: Arc<Festivos>,
}

impl CargaAlcance {
    /// Lo que `actor` puede ver de esta carga (`actividades::solo_las_que_ve`). Toda ruta que
    /// responde con el alcance de otra persona la usa antes de armar su vista o filtrar.
    pub fn para(mut self, actor: &Actor) -> Self {
        solo_las_que_ve(&mut self.series, actor, self.alcance);
        self
    }

    /// Vista prestada para armar "Hoy" o el calendario.
    pub fn cargado(&self) -> Cargado<'_> {
        Cargado {
            series: &self.series,
            pausas: &self.pausas,
            ocurrencias: &self.ocurrencias,
            subtareas: &self.subtareas,
            hechas: &self.hechas,
            ventana: &self.ventana,
            ausencias: &self.ausencias,
            tramos: &self.tramos,
            suplentes: &self.suplentes,
            alcance: Some(self.alcance),
            festivos: &self.festivos,
        }
    }
}

/// Cómo se guarda un `a_cargo`: `responsable_id` (la columna ya no es la fuente de verdad: el
/// primer id de la lista, o `creador_id` en una serie de equipo), `para_equipo` y las personas
/// que van a `responsables_serie` (ninguna en una de equipo). Una lista vacía es `Interno`.
fn columnas_a_cargo(a_cargo: &ACargoPedido, creador_id: i64) -> Resultado<(i64, i64, &[i64])> {
    match a_cargo {
        ACargoPedido::Personas(ids) => {
            let primero = ids
                .first()
                .ok_or_else(|| ErrorApi::Interno("serie sin responsables".to_string()))?;
            Ok((*primero, 0, ids.as_slice()))
        }
        ACargoPedido::Equipo(_) => Ok((creador_id, 1, &[])),
    }
}

/// Crea la serie (de `creador_id`, con `equipo_id` = el equipo de los responsables), sus
/// responsables y sus subtareas en orden, y la devuelve (sin `a_cargo` cargado); responsables,
/// subtareas y auditoría van en el mismo lote.
pub async fn crear(
    bd: &D1Database,
    nueva: &NuevaSerie,
    creador_id: i64,
    equipo_id: Option<i64>,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<FilaSerie> {
    let campos = nueva.serie.regla.a_campos();
    let (responsable_id, para_equipo, personas) = columnas_a_cargo(&nueva.a_cargo, creador_id)?;
    let sql = format!(
        "INSERT INTO series (equipo_id, creador_id, responsable_id, categoria_id, titulo, \
           descripcion, prioridad, hora, duracion_min, regla_tipo, regla_intervalo, \
           regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes, fecha_inicio, \
           fecha_fin, arrastrar, serie_origen_id, creado_en, para_equipo, plazo_dias, si_no_habil) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?) \
         RETURNING {COLUMNAS}"
    );
    let fecha_fin = nueva.serie.fecha_fin.map(|f| f.to_string());
    let mut sentencias = vec![sentencia(
        bd,
        &sql,
        &[
            entero_o_nulo(equipo_id),
            entero(creador_id),
            entero(responsable_id),
            entero_o_nulo(nueva.categoria_id),
            texto(&nueva.titulo),
            texto_o_nulo(nueva.descripcion.as_deref()),
            texto(&nueva.prioridad),
            texto_o_nulo(nueva.hora.as_deref()),
            entero_o_nulo(nueva.duracion_min),
            texto(&campos.tipo),
            entero_o_nulo(campos.intervalo),
            entero_o_nulo(campos.dias_semana),
            entero_o_nulo(campos.dia_mes),
            entero_o_nulo(campos.posicion),
            entero_o_nulo(campos.mes),
            texto(&nueva.serie.fecha_inicio.to_string()),
            texto_o_nulo(fecha_fin.as_deref()),
            entero(i64::from(nueva.serie.arrastrar)),
            texto(&instante_iso(ahora_ms)),
            entero(para_equipo),
            entero(i64::from(nueva.serie.plazo_dias)),
            texto(nueva.serie.si_no_habil.como_texto()),
        ],
    )?];
    // Dentro del lote (una transacción), la serie recién insertada tiene el id mayor.
    for persona in personas {
        sentencias.push(sentencia(
            bd,
            "INSERT INTO responsables_serie (serie_id, usuario_id) \
             VALUES ((SELECT max(id) FROM series), ?)",
            &[entero(*persona)],
        )?);
    }
    for (orden, titulo) in (1_i64..).zip(&nueva.subtareas) {
        sentencias.push(sentencia(
            bd,
            "INSERT INTO subtareas (serie_id, titulo, orden) \
             VALUES ((SELECT max(id) FROM series), ?, ?)",
            &[texto(titulo), entero(orden)],
        )?);
    }
    sentencias.push(auditoria::sentencia_si(
        bd,
        registro,
        "(SELECT max(id) FROM series)",
        "1",
        &[],
    )?);
    primeras::<FilaSerie>(&lote(bd, sentencias).await?)?
        .into_iter()
        .next()
        .ok_or_else(|| ErrorApi::Interno("INSERT sin RETURNING".to_string()))
}

/// Series del alcance sin las eliminadas, con categoría, nombres y `a_cargo`, de la más nueva
/// a la más vieja; sus responsables van en el mismo lote. Sin recorte por pertenencia: es la
/// lista de series, no de fechas. Para una persona, las del equipo entero solo de su equipo
/// actual ([`DE_PERSONA_ACTUAL`]), más las que cubre como suplente desde el inicio de la
/// ventana de arrastre de `hoy` hasta `hoy`, también por una fecha cubierta pospuesta a ese periodo
/// (si toca en su tramo: `ausencias::cobertura::cubre_alguna`).
pub async fn vigentes_del_alcance(
    bd: &D1Database,
    alcance: Alcance,
    hoy: NaiveDate,
) -> Resultado<Vec<FilaSerie>> {
    let (quien, valores) = match alcance {
        Alcance::Persona(id) => (
            format!("({DE_PERSONA_ACTUAL} OR {CUBRE_POSPUESTA})"),
            vec![
                entero(id),
                texto(&desde_ventana(hoy).to_string()),
                texto(&hoy.to_string()),
            ],
        ),
        Alcance::Equipo(id) => (DE_EQUIPO.to_string(), vec![entero(id)]),
    };
    let filtro = format!("{quien} AND s.eliminada_en IS NULL");
    let mut sentencias = vec![
        sentencia(
            bd,
            &format!(
                "SELECT {COLUMNAS_VISTAS} {DESDE_VISTAS} WHERE {filtro} \
                 ORDER BY s.creado_en DESC, s.id DESC"
            ),
            &valores,
        )?,
        sentencia(
            bd,
            &format!("{RESPONSABLES_DE} (SELECT s.id FROM series s WHERE {filtro})"),
            &valores,
        )?,
    ];
    if let Alcance::Persona(id) = alcance {
        let suyos = ausencias::TRAMOS_APROBADOS;
        sentencias.push(sentencia(
            bd,
            &format!("SELECT s.id FROM series s WHERE {DE_PERSONA_ACTUAL}"),
            &valores,
        )?);
        sentencias.push(sentencia(
            bd,
            &format!(
                "SELECT {COLUMNAS_OCURRENCIA} FROM ocurrencias \
                 WHERE fecha_nueva BETWEEN ?2 AND ?3 \
                   AND serie_id IN (SELECT su.serie_id {suyos} AND su.suplente_id = ?1)"
            ),
            &valores,
        )?);
        sentencias.push(ausencias::sentencia_de_suplente(bd, id)?);
        sentencias.push(festivos::sentencia(bd)?);
        let cubre = format!("s.id IN (SELECT su.serie_id {suyos} AND su.suplente_id = ?1)");
        sentencias.push(sentencia(
            bd,
            &resueltas_junto_a_pospuestas(&cubre),
            &valores,
        )?);
    }
    let resultados = lote(bd, sentencias).await?;
    let [series, responsables, resto @ ..] = resultados.as_slice() else {
        return Err(ErrorApi::Interno(
            "lote de las series incompleto".to_string(),
        ));
    };
    let mut series: Vec<FilaSerie> = series.results().map_err(error_bd)?;
    if let Alcance::Persona(_) = alcance {
        let [directas, pospuestas, tramos, festivos, vecinas] = resto else {
            return Err(ErrorApi::Interno(
                "lote de las series de una persona incompleto".to_string(),
            ));
        };
        let directas: Vec<Id> = directas.results().map_err(error_bd)?;
        let directas: HashSet<i64> = directas.into_iter().map(|d| d.id).collect();
        let pospuestas: Vec<FilaOcurrencia> = pospuestas.results().map_err(error_bd)?;
        let tramos = ausencias::leer_de_suplente(tramos)?;
        let festivos = festivos::leer(festivos)?;
        let vecinas: Vec<FilaOcurrencia> = vecinas.results().map_err(error_bd)?;
        llenar_resueltas(&mut series, &vecinas, &festivos);
        series.retain(|serie| {
            directas.contains(&serie.id) || cubre_alguna(serie, &pospuestas, &tramos, &festivos)
        });
    }
    let responsables: Vec<FilaResponsable> = responsables.results().map_err(error_bd)?;
    llenar_a_cargo(&mut series, &responsables);
    Ok(series)
}

/// Lo cargado de D1 para el detalle de una serie (ver [`detalle`]).
pub struct CargaSerie {
    pub serie: FilaSerie,
    pub pausas: Vec<FilaPausa>,
    pub subtareas: Vec<FilaSubtarea>,
    pub ocurrencias: Vec<FilaOcurrencia>,
    pub hechas: Vec<FilaHecha>,
    pub historial: Vec<FilaHistorial>,
    pub antecesoras: Vec<FilaSerie>,
    pub pausas_antecesoras: Vec<FilaPausa>,
    /// Personas activas hoy en el equipo de una serie del equipo entero ([`PERSONAS_DEL_EQUIPO`]).
    pub personas_del_equipo: Option<i64>,
    /// Ausencias aprobadas de los responsables de la serie y de sus antecesoras, y de las
    /// suplentes de sus tramos.
    pub ausencias: Vec<Ausencia>,
    /// Tramos de la serie y de sus antecesoras, de ausencias aprobadas.
    pub tramos: Vec<Tramo>,
    /// Nombre de cada suplente de esos tramos (id y nombre).
    pub suplentes: Vec<(i64, String)>,
    /// La lista de festivos.
    pub festivos: Arc<Festivos>,
}

impl CargaSerie {
    /// Vista prestada para armar el detalle.
    pub fn carga(&self) -> CargaDetalle<'_> {
        CargaDetalle {
            serie: &self.serie,
            pausas: &self.pausas,
            subtareas: &self.subtareas,
            ocurrencias: &self.ocurrencias,
            hechas: &self.hechas,
            historial: &self.historial,
            antecesoras: &self.antecesoras,
            pausas_antecesoras: &self.pausas_antecesoras,
            personas_del_equipo: self.personas_del_equipo,
            ausencias: &self.ausencias,
            tramos: &self.tramos,
            suplentes: &self.suplentes,
            festivos: &self.festivos,
        }
    }
}

/// Una serie (de cualquier responsable, con categoría y nombres) con sus pausas, sus
/// subtareas, la fila de una de sus fechas (si se pide y la tiene) y sus marcas de hechas: la
/// carga que comparten el detalle y la escritura de una ocurrencia.
pub struct CargaFecha {
    pub serie: FilaSerie,
    pub pausas: Vec<FilaPausa>,
    pub subtareas: Vec<FilaSubtarea>,
    /// La fila de la fecha (ninguna o una).
    pub ocurrencias: Vec<FilaOcurrencia>,
    pub hechas: Vec<FilaHecha>,
    /// La lista de festivos.
    pub festivos: Arc<Festivos>,
}

/// Cuántas sentencias tiene la carga de [`sentencias_de_la_fecha`].
pub(super) const SENTENCIAS_DE_LA_FECHA: usize = 7;

/// Las [`SENTENCIAS_DE_LA_FECHA`] sentencias de una [`CargaFecha`] de la serie `id`, para
/// meterlas al principio de un lote y leerlas con [`leer_de_la_fecha`]. Sin `fecha`,
/// `fecha_original = NULL` no coincide con ninguna fila.
pub(super) fn sentencias_de_la_fecha(
    bd: &D1Database,
    id: i64,
    fecha: Option<NaiveDate>,
) -> Resultado<Vec<D1PreparedStatement>> {
    let fecha = fecha.map(|f| f.to_string());
    let de_la_serie = [entero(id)];
    let de_la_fecha = [entero(id), texto_o_nulo(fecha.as_deref())];
    let la_fecha = "FROM ocurrencias WHERE serie_id = ?1 AND fecha_original = ?2";
    let consultas: [(String, &[JsValue]); SENTENCIAS_DE_LA_FECHA - 1] = [
        (
            format!("SELECT {COLUMNAS_VISTAS} {DESDE_VISTAS} WHERE s.id = ?1"),
            &de_la_serie,
        ),
        (
            "SELECT id, serie_id, desde, hasta FROM pausas WHERE serie_id = ?1".to_string(),
            &de_la_serie,
        ),
        (
            "SELECT id, serie_id, titulo, orden FROM subtareas WHERE serie_id = ?1".to_string(),
            &de_la_serie,
        ),
        (
            format!("SELECT {COLUMNAS_OCURRENCIA} {la_fecha}"),
            &de_la_fecha,
        ),
        (
            format!(
                "SELECT ocurrencia_id, subtarea_id FROM subtareas_hechas \
                 WHERE ocurrencia_id IN (SELECT id {la_fecha})"
            ),
            &de_la_fecha,
        ),
        (format!("{RESPONSABLES_DE} (?1)"), &de_la_serie),
    ];
    consultas
        .iter()
        .map(|(sql, valores)| sentencia(bd, sql, valores))
        .chain([festivos::sentencia(bd)])
        .collect()
}

/// Lee una [`CargaFecha`] de los primeros resultados de un lote que empezó con
/// [`sentencias_de_la_fecha`], con `a_cargo` lleno. `None` si la serie no existe.
pub(super) fn leer_de_la_fecha(resultados: &[D1Result]) -> Resultado<Option<CargaFecha>> {
    let [
        series,
        pausas,
        subtareas,
        ocurrencias,
        hechas,
        responsables,
        festivos,
        ..,
    ] = resultados
    else {
        return Err(ErrorApi::Interno("lote de la serie incompleto".to_string()));
    };
    let mut series: Vec<FilaSerie> = series.results().map_err(error_bd)?;
    let responsables: Vec<FilaResponsable> = responsables.results().map_err(error_bd)?;
    llenar_a_cargo(&mut series, &responsables);
    let Some(serie) = series.into_iter().next() else {
        return Ok(None);
    };
    Ok(Some(CargaFecha {
        serie,
        pausas: pausas.results().map_err(error_bd)?,
        subtareas: subtareas.results().map_err(error_bd)?,
        ocurrencias: ocurrencias.results().map_err(error_bd)?,
        hechas: hechas.results().map_err(error_bd)?,
        festivos: festivos::leer(festivos)?,
    }))
}

/// La serie `id` (de cualquier responsable) con lo de `fecha` ([`CargaFecha`]), el historial
/// sin filtrar ([`HISTORIAL`]) y sus antecesoras con sus pausas (para la racha de cada una), en
/// un lote. `None` si no existe. No filtra por responsable:
/// quien llama decide con `permisos` antes de revelar nada.
pub async fn detalle(
    bd: &D1Database,
    id: i64,
    fecha: Option<NaiveDate>,
) -> Resultado<Option<CargaSerie>> {
    let mut sentencias = sentencias_de_la_fecha(bd, id, fecha)?;
    let cadena = [entero(id), entero(SALTOS_MAXIMOS_ORIGEN)];
    let antecesoras = format!(
        "{} SELECT {COLUMNAS_VISTAS} {DESDE_VISTAS} \
         WHERE s.id IN (SELECT id FROM cadena) AND s.id <> ?1",
        cadena!()
    );
    sentencias.push(sentencia(bd, HISTORIAL, &cadena)?);
    sentencias.push(sentencia(bd, &antecesoras, &cadena)?);
    sentencias.push(sentencia(bd, PAUSAS_ANTECESORAS, &cadena)?);
    sentencias.push(sentencia(bd, RESPONSABLES_ANTECESORAS, &cadena)?);
    sentencias.push(sentencia(bd, PERSONAS_DEL_EQUIPO, &[entero(id)])?);
    let de_la_cadena = DeSeries {
        con: cadena!(),
        ids: "SELECT id FROM cadena",
        persona: None,
    };
    sentencias.extend(ausencias::sentencias_de_series(bd, &de_la_cadena, &cadena)?);
    let resultados = lote(bd, sentencias).await?;
    let Some(carga) = leer_de_la_fecha(&resultados)? else {
        return Ok(None);
    };
    let [
        historial,
        antecesoras,
        pausas_antecesoras,
        responsables,
        personas,
        filas_ausencias,
        filas_tramos,
    ] = &resultados[SENTENCIAS_DE_LA_FECHA..]
    else {
        return Err(ErrorApi::Interno("lote del detalle incompleto".to_string()));
    };
    let mut antecesoras: Vec<FilaSerie> = antecesoras.results().map_err(error_bd)?;
    let responsables: Vec<FilaResponsable> = responsables.results().map_err(error_bd)?;
    llenar_a_cargo(&mut antecesoras, &responsables);
    // El historial trae todas las filas de la cadena.
    let historial: Vec<FilaHistorial> = historial.results().map_err(error_bd)?;
    let mut serie = carga.serie;
    llenar_resueltas(
        std::slice::from_mut(&mut serie),
        &historial,
        &carga.festivos,
    );
    llenar_resueltas(&mut antecesoras, &historial, &carga.festivos);
    let (ausencias, tramos, suplentes) = ausencias::leer(filas_ausencias, filas_tramos)?;
    Ok(Some(CargaSerie {
        serie,
        pausas: carga.pausas,
        subtareas: carga.subtareas,
        ocurrencias: carga.ocurrencias,
        hechas: carga.hechas,
        historial,
        antecesoras,
        pausas_antecesoras: pausas_antecesoras.results().map_err(error_bd)?,
        personas_del_equipo: personas
            .results::<Cuantas>()
            .map_err(error_bd)?
            .first()
            .map(|c| c.personas),
        ausencias,
        tramos,
        suplentes,
        festivos: carga.festivos,
    }))
}

/// Cuántas personas activas tiene hoy el equipo de una serie del equipo entero (`?1`): las que
/// "Hoy" le reparte. En una serie de personas no devuelve fila.
const PERSONAS_DEL_EQUIPO: &str = "SELECT count(*) AS personas FROM usuarios u \
     JOIN series s ON s.id = ?1 AND s.para_equipo = 1 \
     WHERE u.activo = 1 AND u.equipo_id = s.equipo_id GROUP BY s.id";

/// Resultado de [`PERSONAS_DEL_EQUIPO`].
#[derive(serde::Deserialize)]
struct Cuantas {
    personas: i64,
}

/// Una serie (de cualquier responsable, con categoría y nombres) con sus pausas y subtareas, y
/// la mayor `fecha_original` con fila, y los festivos: lo que necesitan la edición y el corte. De lo
/// ya resuelto trae lo de los 186 días anteriores a esa última fecha: antes de ella el corte no se
/// permite, y desde ella mira, hacia atrás, hasta 31 días más la fecha previa y las que compiten.
pub struct ParaEditar {
    pub serie: FilaSerie,
    pub pausas: Vec<FilaPausa>,
    pub subtareas: Vec<FilaSubtarea>,
    pub ultima_registrada: Option<String>,
    /// La lista de festivos.
    pub festivos: Arc<Festivos>,
}

/// Resultado de `SELECT max(fecha_original) AS ultima`.
#[derive(serde::Deserialize)]
struct Ultima {
    ultima: Option<String>,
}

/// La serie `id` para editarla o cortarla ([`ParaEditar`]), en un lote. `None` si no existe.
/// No filtra por responsable: quien llama decide con `permisos` antes de revelar nada.
pub async fn para_editar(bd: &D1Database, id: i64) -> Resultado<Option<ParaEditar>> {
    let mut sentencias = sentencias_de_la_fecha(bd, id, None)?;
    sentencias.push(sentencia(
        bd,
        "SELECT max(fecha_original) AS ultima FROM ocurrencias WHERE serie_id = ?1",
        &[entero(id)],
    )?);
    sentencias.push(sentencia(
        bd,
        &format!(
            "SELECT {COLUMNAS_RESUELTA} FROM series s \
             JOIN ocurrencias r ON r.serie_id = s.id AND {ESTA_RESUELTA} \
               AND r.fecha_original >= (SELECT date(max(fecha_original), '-186 days') \
                 FROM ocurrencias WHERE serie_id = ?1) \
             WHERE s.id = ?1 AND {PASA_FECHAS}"
        ),
        &[entero(id)],
    )?);
    let resultados = lote(bd, sentencias).await?;
    let Some(carga) = leer_de_la_fecha(&resultados)? else {
        return Ok(None);
    };
    let [ultima, resueltas] = &resultados[SENTENCIAS_DE_LA_FECHA..] else {
        return Err(ErrorApi::Interno(
            "lote de la edición incompleto".to_string(),
        ));
    };
    let ultima: Vec<Ultima> = ultima.results().map_err(error_bd)?;
    let resueltas: Vec<FilaOcurrencia> = resueltas.results().map_err(error_bd)?;
    let mut serie = carga.serie;
    llenar_resueltas(
        std::slice::from_mut(&mut serie),
        &resueltas,
        &carga.festivos,
    );
    Ok(Some(ParaEditar {
        serie,
        pausas: carga.pausas,
        subtareas: carga.subtareas,
        ultima_registrada: ultima.into_iter().next().and_then(|u| u.ultima),
        festivos: carga.festivos,
    }))
}

/// La serie `?{n}` existe y no está eliminada.
fn vigente(n: u8) -> String {
    format!("EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL)")
}

/// Los seis campos de la regla de `serie`, en el orden de [`guarda_de_edicion`].
fn valores_de_regla(serie: &FilaSerie) -> Vec<JsValue> {
    vec![
        texto(&serie.regla_tipo),
        entero_o_nulo(serie.regla_intervalo),
        entero_o_nulo(serie.regla_dias_semana),
        entero_o_nulo(serie.regla_dia_mes),
        entero_o_nulo(serie.regla_posicion),
        entero_o_nulo(serie.regla_mes),
    ]
}

/// Como [`vigente`]`(n)`; con `regla = Some(r)`, además la regla debe seguir siendo la leída
/// (`?{r}` a `?{r+5}`, de [`valores_de_regla`]).
fn guarda_de_edicion(n: u8, regla: Option<usize>) -> String {
    match regla {
        None => vigente(n),
        Some(r) => format!(
            "EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL \
               AND regla_tipo IS ?{} AND regla_intervalo IS ?{} AND regla_dias_semana IS ?{} \
               AND regla_dia_mes IS ?{} AND regla_posicion IS ?{} AND regla_mes IS ?{})",
            r,
            r + 1,
            r + 2,
            r + 3,
            r + 4,
            r + 5
        ),
    }
}

/// Aplica la edición de toda la serie `id` en un lote con la auditoría: los campos que vienen
/// y, si vienen las subtareas, la lista completa (las que tienen `id` se renombran y reordenan,
/// las que faltan se borran con sus marcas por `ON DELETE CASCADE` y las nuevas se crean; el
/// orden queda 1..n). Cada sentencia exige que la serie siga sin eliminar y, si viene el plazo,
/// que su regla siga siendo la de `regla_leida` (contra la que se validó: un corte en sitio
/// simultáneo podría dejar un plazo mayor que el máximo de la regla nueva); `false` si no
/// escribió nada (se eliminó o cambió de regla entre la carga y el lote).
pub async fn editar(
    bd: &D1Database,
    id: i64,
    edicion: &EdicionSerie,
    regla_leida: &FilaSerie,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let regla: Vec<JsValue> = if edicion.plazo_dias.is_some() {
        valores_de_regla(regla_leida)
    } else {
        Vec::new()
    };
    // La guarda de una sentencia cuya serie es `?{n}` y que ya usa `usados` parámetros: los de
    // la regla, si van, siguen a continuación.
    let guarda =
        |n: u8, usados: usize| guarda_de_edicion(n, (!regla.is_empty()).then_some(usados + 1));
    let con_regla = |mut valores: Vec<JsValue>| {
        valores.extend(regla.iter().cloned());
        valores
    };
    let mut sentencias = vec![auditoria::sentencia_si(
        bd,
        registro,
        "?6",
        &guarda(6, 6),
        &con_regla(vec![entero(id)]),
    )?];
    // ?1 es la serie; cada campo que viene agrega su valor en el siguiente número.
    let mut valores = vec![entero(id)];
    let mut cambios: Vec<String> = Vec::new();
    let mut poner = |columna: &str, valor: JsValue| {
        valores.push(valor);
        cambios.push(format!("{columna} = ?{}", valores.len()));
    };
    if let Some(titulo) = &edicion.titulo {
        poner("titulo", texto(titulo));
    }
    if let Some(descripcion) = &edicion.descripcion {
        poner("descripcion", texto_o_nulo(descripcion.as_deref()));
    }
    if let Some(prioridad) = &edicion.prioridad {
        poner("prioridad", texto(prioridad));
    }
    if let Some(categoria_id) = edicion.categoria_id {
        poner("categoria_id", entero_o_nulo(categoria_id));
    }
    if let Some(plazo_dias) = edicion.plazo_dias {
        poner("plazo_dias", entero(i64::from(plazo_dias)));
    }
    if !cambios.is_empty() {
        sentencias.push(sentencia(
            bd,
            &format!(
                "UPDATE series SET {} WHERE id = ?1 AND {}",
                cambios.join(", "),
                guarda(1, valores.len())
            ),
            &con_regla(valores),
        )?);
    }
    if let Some(subtareas) = &edicion.subtareas {
        let conservadas: Vec<i64> = subtareas.iter().filter_map(|s| s.id).collect();
        let conservadas = serde_json::to_string(&conservadas)
            .map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
        sentencias.push(sentencia(
            bd,
            &format!(
                "DELETE FROM subtareas WHERE serie_id = ?1 \
                   AND id NOT IN (SELECT value FROM json_each(?2)) AND {}",
                guarda(1, 2)
            ),
            &con_regla(vec![entero(id), texto(&conservadas)]),
        )?);
        for (orden, subtarea) in (1_i64..).zip(subtareas) {
            sentencias.push(match subtarea.id {
                Some(subtarea_id) => sentencia(
                    bd,
                    &format!(
                        "UPDATE subtareas SET titulo = ?3, orden = ?4 \
                         WHERE id = ?2 AND serie_id = ?1 AND {}",
                        guarda(1, 4)
                    ),
                    &con_regla(vec![
                        entero(id),
                        entero(subtarea_id),
                        texto(&subtarea.titulo),
                        entero(orden),
                    ]),
                )?,
                None => sentencia(
                    bd,
                    &format!(
                        "INSERT INTO subtareas (serie_id, titulo, orden) \
                         SELECT ?1, ?2, ?3 WHERE {}",
                        guarda(1, 3)
                    ),
                    &con_regla(vec![entero(id), texto(&subtarea.titulo), entero(orden)]),
                )?,
            });
        }
    }
    let resultados = lote(bd, sentencias).await?;
    let auditada = resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(auditada)? > 0)
}

/// Un corte ya planeado de la serie `anterior`.
pub struct Corte<'a> {
    /// La serie tal como se cargó (su `fecha_fin` es la condición contra carreras).
    pub anterior: &'a FilaSerie,
    /// El día pedido: desde ahí, las pausas y los tramos (que siguen a la fecha que toca) son de la
    /// serie nueva. Las fechas originales se parten en `cortada.limite`.
    pub desde: NaiveDate,
    pub cortada: &'a SerieCortada,
    /// Equipo de los responsables de la serie resultante (el equipo si es de equipo).
    pub equipo_id: Option<i64>,
}

/// La serie `?{a}` sigue sin eliminar y con `fecha_fin IS ?{b}` (la leída), y no tiene
/// ocurrencias con `fecha_original >= ?{c}`.
fn sin_cambios_desde(a: u8, b: u8, c: u8) -> String {
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{a} AND eliminada_en IS NULL \
           AND fecha_fin IS ?{b}) \
         AND NOT EXISTS (SELECT 1 FROM ocurrencias WHERE serie_id = ?{a} \
           AND fecha_original >= ?{c})"
    )
}

/// Categoría de `{tabla}.categoria_id` si es del equipo `?4`; si no, `NULL`.
fn categoria_si_es_del_equipo(tabla: &str) -> String {
    format!(
        "CASE WHEN EXISTS (SELECT 1 FROM categorias c WHERE c.id = {tabla}.categoria_id \
           AND c.equipo_id = ?4) THEN {tabla}.categoria_id END"
    )
}

/// Aplica el corte en un lote (una transacción) y devuelve el id de la serie resultante (la
/// misma si es en sitio); `None` si no escribió nada (otra petición cambió la serie entre la
/// carga y el lote: la eliminó, la cortó o registró una ocurrencia de una fecha original que ya no
/// sería de la anterior, desde `cortada.limite`).
///
/// Todas las sentencias llevan la condición [`sin_cambios_desde`], que nada del lote cambia
/// hasta la última. En sitio: auditoría y un `UPDATE` de la misma serie (sus pausas no
/// cambian). Si no: `INSERT … SELECT` de la nueva (hereda título, descripción, prioridad,
/// creador y la categoría si es del equipo del responsable, con `serie_origen_id`), auditoría
/// (con `registro.detalle` completado con `serie_nueva_id`), copia de subtareas, pausas de la
/// nueva, borrado de las pausas de la anterior que empiezan en o después de `desde`, y al final
/// `fecha_fin` de la anterior. Dentro del lote, la serie recién insertada tiene el id mayor.
///
/// Los tramos de suplencia desde `desde` ([`tramos_al_cortar`]) pasan a la serie nueva si queda
/// a cargo solo de la titular de su ausencia, y se cierran en la víspera si no (en sitio, solo
/// se cierran los que ya no aplican).
pub async fn cortar(
    bd: &D1Database,
    corte: &Corte<'_>,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<Option<i64>> {
    let Corte {
        anterior,
        desde,
        cortada,
        equipo_id,
    } = *corte;
    let id = anterior.id;
    let desde = desde.to_string();
    let fecha_inicio = cortada.serie.fecha_inicio.to_string();
    let campos = cortada.serie.regla.a_campos();
    let (responsable_id, para_equipo, personas) =
        columnas_a_cargo(&cortada.a_cargo, anterior.creador_id)?;
    // La única persona a cargo de la serie resultante, si la lleva sola.
    let unica = match personas {
        [persona] if para_equipo == 0 => Some(*persona),
        _ => None,
    };
    let fecha_fin = cortada.serie.fecha_fin.map(|f| f.to_string());
    let condicion = [
        entero(id),
        texto_o_nulo(anterior.fecha_fin.as_deref()),
        texto(&cortada.limite.to_string()),
    ];
    // ?1–?3: la condición; ?4–?15: lo nuevo. Siguen el alta (solo al partir), `para_equipo`,
    // `plazo_dias`, `fecha_inicio` y `si_no_habil`: ?16–?19 en sitio y ?16–?20 al partir.
    let mut valores = condicion.to_vec();
    valores.extend([
        entero_o_nulo(equipo_id),
        entero(responsable_id),
        texto_o_nulo(cortada.hora.as_deref()),
        entero_o_nulo(cortada.duracion_min),
        texto(&campos.tipo),
        entero_o_nulo(campos.intervalo),
        entero_o_nulo(campos.dias_semana),
        entero_o_nulo(campos.dia_mes),
        entero_o_nulo(campos.posicion),
        entero_o_nulo(campos.mes),
        texto_o_nulo(fecha_fin.as_deref()),
        entero(i64::from(cortada.serie.arrastrar)),
    ]);
    let del_final = [
        entero(para_equipo),
        entero(i64::from(cortada.serie.plazo_dias)),
        texto(&fecha_inicio),
        texto(cortada.serie.si_no_habil.como_texto()),
    ];
    let si = sin_cambios_desde(1, 2, 3);
    // Una sentencia por persona a cargo de `serie` (expresión SQL), con la condición del corte.
    let responsables_de = |serie: &str| -> Resultado<Vec<D1PreparedStatement>> {
        personas
            .iter()
            .map(|persona| {
                let mut de_la_persona = condicion.to_vec();
                de_la_persona.push(entero(*persona));
                sentencia(
                    bd,
                    &format!(
                        "INSERT INTO responsables_serie (serie_id, usuario_id) \
                         SELECT {serie}, ?4 WHERE {si}"
                    ),
                    &de_la_persona,
                )
            })
            .collect()
    };
    if cortada.en_sitio {
        // El `UPDATE` cambia lo que mira la condición: va al final, después de reemplazar los
        // responsables.
        let mut sentencias = vec![
            auditoria::sentencia_si(bd, registro, "?6", &sin_cambios_desde(6, 7, 8), &condicion)?,
            sentencia(
                bd,
                &format!("DELETE FROM responsables_serie WHERE serie_id = ?1 AND {si}"),
                &condicion,
            )?,
        ];
        sentencias.extend(responsables_de("?1")?);
        sentencias.extend(tramos_al_cortar(bd, &condicion, &desde, unica, false)?);
        valores.extend(del_final);
        sentencias.push(sentencia(
            bd,
            &format!(
                "UPDATE series SET equipo_id = ?4, responsable_id = ?5, categoria_id = {}, \
                   hora = ?6, duracion_min = ?7, regla_tipo = ?8, regla_intervalo = ?9, \
                   regla_dias_semana = ?10, regla_dia_mes = ?11, regla_posicion = ?12, \
                   regla_mes = ?13, fecha_fin = ?14, arrastrar = ?15, para_equipo = ?16, \
                   plazo_dias = ?17, fecha_inicio = ?18, si_no_habil = ?19 \
                 WHERE id = ?1 AND {si}",
                categoria_si_es_del_equipo("series")
            ),
            &valores,
        )?);
        let resultados = lote(bd, sentencias).await?;
        let escrita = resultados
            .last()
            .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
        return Ok((filas_cambiadas(escrita)? > 0).then_some(id));
    }
    valores.push(texto(&instante_iso(ahora_ms)));
    valores.extend(del_final);
    let fin_anterior = cortada
        .fin_anterior
        .ok_or_else(|| ErrorApi::Interno("corte sin fin de la anterior".to_string()))?
        .to_string();
    let nueva = "(SELECT max(id) FROM series)";
    let mut sentencias = vec![
        sentencia(
            bd,
            &format!(
                "INSERT INTO series (equipo_id, creador_id, responsable_id, categoria_id, titulo, \
                   descripcion, prioridad, hora, duracion_min, regla_tipo, regla_intervalo, \
                   regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes, fecha_inicio, \
                   fecha_fin, arrastrar, serie_origen_id, creado_en, para_equipo, plazo_dias, \
                   si_no_habil) \
                 SELECT ?4, s.creador_id, ?5, {}, s.titulo, s.descripcion, s.prioridad, ?6, ?7, \
                   ?8, ?9, ?10, ?11, ?12, ?13, ?19, ?14, ?15, s.id, ?16, ?17, ?18, ?20 \
                 FROM series s WHERE s.id = ?1 AND {si} \
                 RETURNING id",
                categoria_si_es_del_equipo("s")
            ),
            &valores,
        )?,
        auditoria::sentencia_si_con(
            bd,
            registro,
            "?6",
            &format!("json_set(?4, '$.serie_nueva_id', {nueva})"),
            &sin_cambios_desde(6, 7, 8),
            &condicion,
        )?,
        sentencia(
            bd,
            &format!(
                "INSERT INTO subtareas (serie_id, titulo, orden) \
                 SELECT {nueva}, titulo, orden FROM subtareas WHERE serie_id = ?1 AND {si} \
                 ORDER BY orden, id"
            ),
            &condicion,
        )?,
    ];
    sentencias.extend(responsables_de(nueva)?);
    for pausa in &cortada.serie.pausas {
        let hasta = pausa.hasta.map(|h| h.to_string());
        let mut de_la_pausa = condicion.to_vec();
        de_la_pausa.extend([
            texto(&pausa.desde.to_string()),
            texto_o_nulo(hasta.as_deref()),
        ]);
        sentencias.push(sentencia(
            bd,
            &format!(
                "INSERT INTO pausas (serie_id, desde, hasta) SELECT {nueva}, ?4, ?5 WHERE {si}"
            ),
            &de_la_pausa,
        )?);
    }
    let mut desde_el_corte = condicion.to_vec();
    desde_el_corte.push(texto(&desde));
    sentencias.push(sentencia(
        bd,
        &format!("DELETE FROM pausas WHERE serie_id = ?1 AND desde >= ?4 AND {si}"),
        &desde_el_corte,
    )?);
    sentencias.extend(tramos_al_cortar(bd, &condicion, &desde, unica, true)?);
    let mut terminar = condicion.to_vec();
    terminar.push(texto(&fin_anterior));
    sentencias.push(sentencia(
        bd,
        &format!("UPDATE series SET fecha_fin = ?4 WHERE id = ?1 AND {si}"),
        &terminar,
    )?);
    let resultados = lote(bd, sentencias).await?;
    let insertada = resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    if filas_cambiadas(insertada)? == 0 {
        return Ok(None);
    }
    let filas: Vec<Id> = insertada.results().map_err(error_bd)?;
    filas
        .into_iter()
        .next()
        .map(|f| Some(f.id))
        .ok_or_else(|| ErrorApi::Interno("INSERT sin RETURNING".to_string()))
}

/// Sentencias del corte para los tramos de suplencia de la serie `?1` desde el día `desde`, `?4`
/// (con la condición del corte en `?1`–`?3`; `?5` es `unica`, la persona que lleva sola la serie
/// resultante, o `NULL`). Van antes de la última sentencia del corte, que cambia lo que mira su
/// condición.
///
/// Con `nueva` (partición: la serie nueva es la de id mayor), primero se copian a la nueva los
/// tramos cuya ausencia es de `unica`, desde `max(desde, ?4)`; después, en la original, todos
/// los que siguen en `?4` se cierran en la víspera y los que empiezan desde `?4` se borran. En
/// sitio solo se cierran y borran los de ausencias que no son de `unica`: los demás siguen
/// valiendo en la misma serie.
fn tramos_al_cortar(
    bd: &D1Database,
    condicion: &[JsValue; 3],
    desde: &str,
    unica: Option<i64>,
    nueva: bool,
) -> Resultado<Vec<D1PreparedStatement>> {
    let si = sin_cambios_desde(1, 2, 3);
    let mut sin_unica = condicion.to_vec();
    sin_unica.push(texto(desde));
    let mut con_unica = sin_unica.clone();
    con_unica.push(entero_o_nulo(unica));
    // D1 exige tantos valores como parámetros: `?5` solo donde se usa. `IS NOT`: con `?5`
    // NULL, todas las ausencias.
    let (de_otra, valores) = if nueva {
        ("", &sin_unica[..])
    } else {
        (
            " AND ausencia_id IN (SELECT id FROM ausencias WHERE usuario_id IS NOT ?5)",
            &con_unica[..],
        )
    };
    let mut sentencias = Vec::new();
    if nueva {
        sentencias.push(sentencia(
            bd,
            &format!(
                "INSERT INTO suplencias (ausencia_id, serie_id, suplente_id, desde, hasta) \
                 SELECT su.ausencia_id, (SELECT max(id) FROM series), su.suplente_id, \
                   max(su.desde, ?4), su.hasta \
                 FROM suplencias su JOIN ausencias a ON a.id = su.ausencia_id \
                 WHERE su.serie_id = ?1 AND su.hasta >= ?4 AND a.usuario_id = ?5 AND {si}"
            ),
            &con_unica,
        )?);
    }
    sentencias.push(sentencia(
        bd,
        &format!(
            "UPDATE suplencias SET hasta = date(?4, '-1 day') \
             WHERE serie_id = ?1 AND desde < ?4 AND hasta >= ?4{de_otra} AND {si}"
        ),
        valores,
    )?);
    sentencias.push(sentencia(
        bd,
        &format!("DELETE FROM suplencias WHERE serie_id = ?1 AND desde >= ?4{de_otra} AND {si}"),
        valores,
    )?);
    Ok(sentencias)
}

/// Borra la serie `id` en un lote con la auditoría y devuelve si la borró.
///
/// Orden del lote: la auditoría (su condición se evalúa antes del borrado), `serie_origen_id =
/// NULL` en las series que la tengan como origen (esa clave no tiene `ON DELETE CASCADE`: con
/// las claves foráneas activas, borrar antes fallaría) y al final el `DELETE`, que se lleva sus
/// pausas, subtareas y ocurrencias, y con ellas las marcas de hechas, por `ON DELETE CASCADE`.
/// Con `solo_sin_registros` (eliminación normal) todo exige que la serie siga sin eliminar y sin
/// ocurrencias; si no (definitiva), solo que exista.
pub async fn borrar(
    bd: &D1Database,
    id: i64,
    solo_sin_registros: bool,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let condicion = |n: u8| {
        if solo_sin_registros {
            format!(
                "{} AND NOT EXISTS (SELECT 1 FROM ocurrencias WHERE serie_id = ?{n})",
                vigente(n)
            )
        } else {
            format!("EXISTS (SELECT 1 FROM series WHERE id = ?{n})")
        }
    };
    let valores = [entero(id)];
    let sentencias = vec![
        auditoria::sentencia_si(bd, registro, "?6", &condicion(6), &valores)?,
        sentencia(
            bd,
            &format!(
                "UPDATE series SET serie_origen_id = NULL WHERE serie_origen_id = ?1 AND {}",
                condicion(1)
            ),
            &valores,
        )?,
        sentencia(
            bd,
            &format!("DELETE FROM series WHERE id = ?1 AND {}", condicion(1)),
            &valores,
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let borrada = resultados
        .get(2)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(borrada)? > 0)
}

/// Termina la serie (`fecha_fin = fin`, `eliminada_en = ahora`) en un lote con la auditoría;
/// `false` si no escribió nada (entre la carga y el lote otra petición la eliminó o le cambió
/// `fecha_fin`). No borra nada.
pub async fn terminar(
    bd: &D1Database,
    serie: &FilaSerie,
    fin: NaiveDate,
    ahora_ms: i64,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let condicion = |n: u8| {
        format!(
            "EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL \
               AND fecha_fin IS ?{})",
            n + 1
        )
    };
    let leida = [entero(serie.id), texto_o_nulo(serie.fecha_fin.as_deref())];
    let mut valores = leida.to_vec();
    valores.extend([texto(&fin.to_string()), texto(&instante_iso(ahora_ms))]);
    let sentencias = vec![
        auditoria::sentencia_si(bd, registro, "?6", &condicion(6), &leida)?,
        sentencia(
            bd,
            &format!(
                "UPDATE series SET fecha_fin = ?3, eliminada_en = ?4 WHERE id = ?1 AND {}",
                condicion(1)
            ),
            &valores,
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let escrita = resultados
        .get(1)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(escrita)? > 0)
}

/// Resultado de un `RETURNING id`.
#[derive(serde::Deserialize)]
struct Id {
    id: i64,
}

/// Filtro del alcance (fragmento constante) y el id que va en `?1`.
fn filtro_de(alcance: Alcance) -> (&'static str, i64) {
    match alcance {
        Alcance::Persona(id) => (DE_PERSONA, id),
        Alcance::Equipo(id) => (DE_EQUIPO, id),
    }
}

/// Series del alcance vigentes en [desde, hasta], con todo lo suyo, en un solo lote.
///
/// Incluye las series eliminadas (las vistas ocultan lo pendiente de ellas). Las ocurrencias
/// traen el nombre de quien las completó, si lo hay. Pausas,
/// subtareas, ocurrencias y marcas se filtran con una subconsulta sobre las mismas series:
/// el SQL se arma solo con fragmentos constantes y los valores van en `?1` (persona o
/// equipo), `?2` (desde) y `?3` (hasta). Las fechas originales y el fin de las series se comparan
/// con el rango ampliado 31 días por lado, porque una fecha puede tocar en otro día: vienen filas de
/// más, que las vistas quitan. La lista de festivos va en el mismo lote, y también las resueltas que
/// compiten con las pospuestas al rango ([`resueltas_junto_a_pospuestas`]).
///
/// Con `ventana` (el inicio de la ventana de arrastre), trae además las filas de esas series
/// con `fecha_original` desde 31 días antes (en `ventana`, `?4`): las vistas que muestran un rango las
/// necesitan para la racha, que puede cortarse fuera del rango.
///
/// En el mismo lote van los responsables de esas series (se vuelcan en `a_cargo`) y las
/// pertenencias: las de la persona, o las filas del equipo.
///
/// También van, sin límite de fechas, las ausencias aprobadas de los responsables de esas
/// series, de las suplentes de sus tramos y, en `Alcance::Persona`, de la persona aunque no
/// lleve ninguna serie (para `ausente_hasta`), con todos los tramos de las series de ausencias
/// aprobadas (`datos::ausencias::sentencias_de_series`). Todo sigue al día en que toca: una
/// fecha cubierta atrasada después del fin de la ausencia, o pospuesta mucho después, sigue
/// siendo de la suplente, igual que al resolverla.
///
/// En `Alcance::Persona`, lo de las series del equipo entero se recorta a sus fechas de
/// pertenencia (`actividades::recortar`), también en equipos que ya dejó (ver
/// [`del_alcance_presente`]).
pub async fn del_alcance(
    bd: &D1Database,
    alcance: Alcance,
    desde: NaiveDate,
    hasta: NaiveDate,
    ventana: Option<NaiveDate>,
) -> Resultado<CargaAlcance> {
    cargar_alcance(bd, alcance, desde, hasta, ventana, false).await
}

/// Como [`del_alcance`], para las vistas del presente (Hoy, el resumen y el aviso previo): en
/// `Alcance::Persona`, las series del equipo entero solo de los equipos donde sigue
/// (`actividades::solo_equipos_actuales`), porque las del anterior ya no las puede resolver
/// ni abrir. En `Alcance::Equipo` es igual a [`del_alcance`].
pub async fn del_alcance_presente(
    bd: &D1Database,
    alcance: Alcance,
    desde: NaiveDate,
    hasta: NaiveDate,
    ventana: Option<NaiveDate>,
) -> Resultado<CargaAlcance> {
    cargar_alcance(bd, alcance, desde, hasta, ventana, true).await
}

/// El cuerpo de [`del_alcance`] y [`del_alcance_presente`] (`presente` elige el recorte).
async fn cargar_alcance(
    bd: &D1Database,
    alcance: Alcance,
    desde: NaiveDate,
    hasta: NaiveDate,
    ventana: Option<NaiveDate>,
    presente: bool,
) -> Resultado<CargaAlcance> {
    let (quien, id) = filtro_de(alcance);
    let inicio = ventana.unwrap_or(desde);
    // `?4` (el inicio del periodo de las ausencias, y el de la ventana si se pidió) solo lo usa
    // el filtro de una persona; D1 exige tantos valores como parámetros tenga la sentencia.
    let con_inicio = [
        entero(id),
        texto(&desde.to_string()),
        texto(&hasta.to_string()),
        texto(&inicio.to_string()),
    ];
    let persona = matches!(alcance, Alcance::Persona(_));
    let valores = if persona {
        &con_inicio[..]
    } else {
        &con_inicio[..3]
    };
    let filtro = format!("{quien} AND {VIGENTES}");
    let ids = format!("SELECT s.id FROM series s WHERE {filtro}");
    let ocurrencias = format!("FROM ocurrencias o WHERE o.serie_id IN ({ids}) AND {EN_RANGO}");
    let consultas = [
        format!("SELECT {COLUMNAS_VISTAS} {DESDE_VISTAS} WHERE {filtro}"),
        format!("SELECT id, serie_id, desde, hasta FROM pausas WHERE serie_id IN ({ids})"),
        format!(
            "SELECT o.id, o.serie_id, o.fecha_original, o.estado, o.fecha_nueva, o.fecha_tocaba, \
               o.motivo, o.comentario, o.completada_en, o.version, o.completada_por, \
               cp.nombre AS completada_por_nombre \
             FROM ocurrencias o LEFT JOIN usuarios cp ON cp.id = o.completada_por \
             WHERE o.serie_id IN ({ids}) AND {EN_RANGO}"
        ),
        format!("SELECT id, serie_id, titulo, orden FROM subtareas WHERE serie_id IN ({ids})"),
        format!(
            "SELECT ocurrencia_id, subtarea_id FROM subtareas_hechas \
             WHERE ocurrencia_id IN (SELECT o.id {ocurrencias})"
        ),
    ];
    let mut sentencias = consultas
        .iter()
        .map(|sql| sentencia(bd, sql, valores))
        .collect::<Resultado<Vec<_>>>()?;
    sentencias.push(sentencia(
        bd,
        &format!("{RESPONSABLES_DE} ({ids})"),
        valores,
    )?);
    let de_quien = match alcance {
        Alcance::Persona(_) => "p.usuario_id = ?1",
        Alcance::Equipo(_) => "p.equipo_id = ?1",
    };
    sentencias.push(sentencia(
        bd,
        &format!("{PERTENENCIAS} {de_quien}"),
        &[entero(id)],
    )?);
    let del_periodo = DeSeries {
        con: "",
        ids: &ids,
        persona: persona.then_some("?1"),
    };
    // Sin rango: los mismos parámetros que el filtro.
    sentencias.extend(ausencias::sentencias_de_series(bd, &del_periodo, valores)?);
    sentencias.push(festivos::sentencia(bd)?);
    sentencias.push(sentencia(
        bd,
        &resueltas_junto_a_pospuestas(&filtro),
        valores,
    )?);
    if ventana.is_some() {
        sentencias.push(sentencia(
            bd,
            &format!(
                "SELECT {COLUMNAS_OCURRENCIA} FROM ocurrencias \
                 WHERE serie_id IN ({ids}) AND fecha_original >= {}",
                antes!("?4")
            ),
            &con_inicio,
        )?);
    }
    let resultados = lote(bd, sentencias).await?;
    let [
        series,
        pausas,
        ocurrencias,
        subtareas,
        hechas,
        responsables,
        pertenencias,
        filas_ausencias,
        filas_tramos,
        filas_festivos,
        vecinas,
        resto @ ..,
    ] = resultados.as_slice()
    else {
        return Err(ErrorApi::Interno("lote del alcance incompleto".to_string()));
    };
    let (ausencias, tramos, suplentes) = ausencias::leer(filas_ausencias, filas_tramos)?;
    let mut carga = CargaAlcance {
        series: series.results().map_err(error_bd)?,
        pausas: pausas.results().map_err(error_bd)?,
        ocurrencias: ocurrencias.results().map_err(error_bd)?,
        subtareas: subtareas.results().map_err(error_bd)?,
        hechas: hechas.results().map_err(error_bd)?,
        ventana: match resto {
            [ventana] => ventana.results().map_err(error_bd)?,
            _ => Vec::new(),
        },
        responsables: responsables.results().map_err(error_bd)?,
        pertenencias: pertenencias.results().map_err(error_bd)?,
        alcance,
        ausencias,
        tramos,
        suplentes,
        festivos: festivos::leer(filas_festivos)?,
    };
    llenar_a_cargo(&mut carga.series, &carga.responsables);
    // Antes del recorte: lo que se le quita a una persona ya se resolvió igual.
    let vecinas: Vec<FilaOcurrencia> = vecinas.results().map_err(error_bd)?;
    llenar_resueltas(
        &mut carga.series,
        carga
            .ocurrencias
            .iter()
            .chain(&carga.ventana)
            .chain(&vecinas),
        &carga.festivos,
    );
    if let Alcance::Persona(persona) = alcance {
        let mut periodos = periodos_de(&carga.pertenencias, persona);
        if presente {
            periodos = solo_equipos_actuales(periodos);
        }
        recortar(
            &mut carga.series,
            &mut carga.pausas,
            &mut carga.ocurrencias,
            &mut carga.hechas,
            &mut carga.ventana,
            &periodos,
            &carga.festivos,
        );
    }
    Ok(carga)
}

/// Filas de la primera sentencia de un lote.
fn primeras<T: serde::de::DeserializeOwned>(resultados: &[D1Result]) -> Resultado<Vec<T>> {
    resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?
        .results()
        .map_err(error_bd)
}
