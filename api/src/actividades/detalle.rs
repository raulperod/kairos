//! Detalle de una serie (`GET /api/series/:id[?fecha=]`): la serie con sus subtareas y pausas,
//! las próximas fechas, el `Item` de una fecha, el historial y lo que el actor puede hacer.
//!
//! La autorización para VER la decide la ruta antes de llamar a esto (404 si no alcanza).

use super::cuerpo::{FechaMovible, proximas_movibles};
use super::filas::{
    FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea, Resuelta, toca_de,
};
use super::vista::{
    Atencion, Cargado, Item, Parte, SituacionItem, item_de, movida_por, nombre_de_la_titular,
    nombre_de_suplente, situacion_item, suelta,
};
use crate::ausencias::cobertura::Cobertura;
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::auth::mcp::esta_a_cargo;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, DatosSerie};
use crate::recurrencia::{Festivos, Registro, Serie, Situacion, fecha_que_toca, la_que_toca};
use crate::reloj;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Registros del historial del detalle, como máximo.
pub const HISTORIAL_MAXIMO: usize = 50;
/// Saltos por `serie_origen_id` hacia las series antecesoras, como máximo.
pub const SALTOS_MAXIMOS_ORIGEN: i64 = 20;

/// Fila de `ocurrencias` del historial, con el nombre de quien la completó (JOIN).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaHistorial {
    pub serie_id: i64,
    pub fecha_original: String,
    pub estado: String,
    pub fecha_nueva: Option<String>,
    pub fecha_tocaba: Option<String>,
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    pub completada_en: Option<String>,
    pub completada_por_nombre: Option<String>,
}

impl<'a> From<&'a FilaHistorial> for Resuelta<'a> {
    fn from(fila: &'a FilaHistorial) -> Resuelta<'a> {
        Resuelta {
            serie_id: fila.serie_id,
            fecha_original: &fila.fecha_original,
            estado: &fila.estado,
            fecha_tocaba: fila.fecha_tocaba.as_deref(),
        }
    }
}

/// Una ocurrencia con fila, tal como sale en el historial.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EntradaHistorial {
    pub fecha_original: NaiveDate,
    pub fecha_efectiva: NaiveDate,
    /// Último día para terminarla, con el plazo de su serie.
    pub vence: NaiveDate,
    pub plazo_dias: u32,
    pub situacion: SituacionItem,
    /// Solo si está completada.
    pub a_tiempo: Option<bool>,
    pub pospuesta: bool,
    /// Como la del [`Item`].
    pub movida_por: Option<String>,
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    /// Hora local `HH:MM` en que se completó (solo si está completada).
    pub completada_hora: Option<String>,
    /// Fecha local en que se completó (solo si está completada).
    pub completada_el: Option<NaiveDate>,
    pub completada_por_nombre: Option<String>,
    /// Si una suplente cubrió esta fecha, el nombre de la titular; `null` si no.
    pub cubre_a: Option<String>,
    /// Si una suplente cubrió esta fecha, su nombre; `null` si no.
    pub cubierta_por_nombre: Option<String>,
    /// La cubrió el actor como suplente.
    pub cubierta_por_mi: bool,
}

/// Subtarea de la serie en el detalle.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SubtareaDetalle {
    pub id: i64,
    pub titulo: String,
    pub orden: i64,
}

/// Pausa de la serie en el detalle (solo las guardadas: lo que una ausencia deja en pausa no
/// sale aquí).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PausaDetalle {
    pub id: i64,
    pub desde: String,
    pub hasta: Option<String>,
}

/// Lo que el actor puede hacer con la serie.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PermisosDetalle {
    pub editar: bool,
    pub resolver: bool,
    pub borrar_definitivo: bool,
}

/// Respuesta de `GET /api/series/:id`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Detalle {
    /// [`FilaSerie::json_detalle`].
    pub serie: Value,
    pub subtareas: Vec<SubtareaDetalle>,
    pub pausas: Vec<PausaDetalle>,
    /// Los días en que tocan las próximas fechas.
    pub proximas: Vec<NaiveDate>,
    /// Las de `proximas`, en el mismo orden, con su fecha original: la que se pide en `?fecha=`.
    pub proximas_detalle: Vec<FechaMovible>,
    /// Las de `proximas` que cubre una suplente, en el mismo orden ("La cubre Ana").
    pub proximas_cubiertas: Vec<ProximaCubierta>,
    /// El `Item` de `?fecha=`; `null` sin ella o si esa fecha no tiene nada (ver
    /// [`armar_detalle`]).
    pub ocurrencia: Option<Item>,
    pub historial: Vec<EntradaHistorial>,
    pub permisos: PermisosDetalle,
    /// En una serie del equipo entero, cuántas personas activas tiene hoy su equipo ("hoy son 5
    /// personas"); `null` en una de personas o si no se cargó.
    pub personas_del_equipo: Option<i64>,
}

/// Una fecha de `proximas` que cubre una suplente.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProximaCubierta {
    /// La fecha, su original y por qué se movió.
    #[serde(flatten)]
    pub proxima: FechaMovible,
    /// La titular (la persona ausente); `null` si la serie no la lleva una sola persona.
    pub cubre_a: Option<String>,
    /// La suplente; `null` si su cuenta ya no existe.
    pub cubierta_por_nombre: Option<String>,
    /// Quien mira es la suplente (por identidad, no por permiso).
    pub cubierta_por_mi: bool,
}

/// Lo cargado de D1 para el detalle de una serie.
#[derive(Debug, Clone, Copy)]
pub struct CargaDetalle<'a> {
    pub serie: &'a FilaSerie,
    pub pausas: &'a [FilaPausa],
    pub subtareas: &'a [FilaSubtarea],
    /// La fila de `?fecha=` (a lo sumo una).
    pub ocurrencias: &'a [FilaOcurrencia],
    /// Las subtareas hechas en esa fila.
    pub hechas: &'a [FilaHecha],
    /// Las filas de la serie y de sus antecesoras.
    pub historial: &'a [FilaHistorial],
    /// Las antecesoras (por `serie_origen_id`, como el historial), para la racha de cada una.
    pub antecesoras: &'a [FilaSerie],
    /// Las pausas de las antecesoras.
    pub pausas_antecesoras: &'a [FilaPausa],
    /// Personas activas hoy en el equipo de la serie (solo se usa si es del equipo entero).
    pub personas_del_equipo: Option<i64>,
    /// Ausencias aprobadas de los responsables de la serie y de sus antecesoras.
    pub ausencias: &'a [Ausencia],
    /// Tramos de suplencia de esas series.
    pub tramos: &'a [Tramo],
    /// Nombre de cada suplente de esos tramos (id y nombre).
    pub suplentes: &'a [(i64, String)],
    /// La lista de festivos.
    pub festivos: &'a Arc<Festivos>,
}

/// Las fechas cubiertas de la serie y de sus antecesoras, para el detalle y su historial.
pub(super) struct Cubiertas {
    cobertura: Cobertura,
    /// Nombre de la titular de cada serie de la cadena (si la lleva una sola persona).
    titulares: HashMap<i64, String>,
    /// Series en que el actor tiene una suplencia de hoy en adelante: ve todo su historial.
    vigentes: HashSet<i64>,
    /// Nombre de cada suplente de los tramos.
    suplentes: Vec<(i64, String)>,
}

impl Cubiertas {
    /// Las de `cadena` (la serie y sus antecesoras) para `actor`.
    pub(super) fn de(
        cadena: &[FilaSerie],
        ausencias: &[Ausencia],
        tramos: &[Tramo],
        suplentes: &[(i64, String)],
        actor: &Actor,
        hoy: NaiveDate,
    ) -> Cubiertas {
        Cubiertas {
            cobertura: Cobertura::calcular(cadena, ausencias, tramos),
            titulares: cadena
                .iter()
                .filter_map(|s| Some((s.id, nombre_de_la_titular(s)?)))
                .collect(),
            vigentes: tramos
                .iter()
                .filter(|t| t.suplente_id == actor.id && t.hasta >= hoy)
                .map(|t| t.serie_id)
                .collect(),
            suplentes: suplentes.to_vec(),
        }
    }

    /// La titular de la serie, si la fecha que `toca` ese día la cubrió una suplente.
    fn cubre_a(&self, serie_id: i64, toca: NaiveDate) -> Option<String> {
        self.cobertura.suplente(serie_id, toca)?;
        self.titulares.get(&serie_id).cloned()
    }

    /// La suplente que cubrió la fecha de la serie que `toca` ese día, por su nombre.
    fn cubierta_por_nombre(&self, serie_id: i64, toca: NaiveDate) -> Option<String> {
        nombre_de_suplente(&self.suplentes, self.cobertura.suplente(serie_id, toca)?)
    }

    /// Las `proximas` de la serie que cubre una suplente, vistas por `actor`.
    fn proximas(
        &self,
        serie_id: i64,
        proximas: &[FechaMovible],
        actor: &Actor,
    ) -> Vec<ProximaCubierta> {
        proximas
            .iter()
            .filter_map(|proxima| {
                let suplente = self.cobertura.suplente(serie_id, proxima.fecha)?;
                Some(ProximaCubierta {
                    proxima: proxima.clone(),
                    cubre_a: self.titulares.get(&serie_id).cloned(),
                    cubierta_por_nombre: nombre_de_suplente(&self.suplentes, suplente),
                    cubierta_por_mi: suplente == actor.id,
                })
            })
            .collect()
    }

    /// Si `actor` es suplente en la serie de hoy en adelante o cubrió la fecha que `toca`
    /// ese día.
    fn es_o_fue_suplente(&self, actor: &Actor, serie_id: i64, toca: NaiveDate) -> bool {
        self.vigentes.contains(&serie_id)
            || self.cobertura.suplente(serie_id, toca) == Some(actor.id)
    }

    /// Si `actor` puede leer la fecha que `toca` ese día en la serie: quien la cubre o la cubrió
    /// y, si no, según `lector`.
    fn puede_leer(
        &self,
        actor: &Actor,
        lector: Lector,
        serie_id: i64,
        datos: &DatosSerie,
        toca: NaiveDate,
    ) -> bool {
        let suplente = self.es_o_fue_suplente(actor, serie_id, toca);
        match lector {
            Lector::Persona => permisos::puede_ver_serie(actor, datos, suplente),
            Lector::Ia => suplente || esta_a_cargo(&datos.a_cargo, actor.id, actor.equipo_id),
        }
    }
}

/// Quién recibe el detalle: decide qué fechas lleva.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lector {
    /// La persona en la app: lo que le deja `VerSerie`.
    Persona,
    /// Su IA, por el MCP: solo lo que tiene a cargo, aunque sea jefe o admin.
    Ia,
}

/// Detalle de la serie para `actor`. Con `fecha`, `ocurrencia` es su `Item`, o `None` si esa
/// fecha no se genera ni tiene fila, o si la serie está eliminada y la fecha no está resuelta
/// (el detalle se responde igual: una pausa o un corte pueden dejar vacío el día abierto).
/// También es `None` si `actor` no puede leer esa fecha: quien fue suplente solo lee las que
/// cubrió, igual que en el historial. Un dato inválido es `Interno`.
pub fn armar_detalle(
    carga: &CargaDetalle,
    actor: &Actor,
    lector: Lector,
    fecha: Option<NaiveDate>,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Detalle> {
    let fila = carga.serie;
    let mut cadena = vec![fila.clone()];
    cadena.extend(
        carga
            .antecesoras
            .iter()
            .filter(|a| a.id != fila.id)
            .cloned(),
    );
    let cubiertas = Cubiertas::de(
        &cadena,
        carga.ausencias,
        carga.tramos,
        carga.suplentes,
        actor,
        hoy,
    );
    let pausas: Vec<&FilaPausa> = carga.pausas.iter().collect();
    // Lo que una ausencia deja en pausa no se genera, pero no es una pausa de la serie.
    let virtuales = cubiertas.cobertura.pausas_virtuales(fila.id);
    let con_virtuales: Vec<&FilaPausa> = pausas.iter().copied().chain(&virtuales).collect();
    let serie = fila.serie(&con_virtuales, carga.festivos)?;
    // La racha sale de todas las filas de la serie, que trae el historial (la carga de `?fecha=`
    // trae solo la de esa fecha).
    let (atenciones, series) = atenciones_de_la_cadena(carga, &serie, &cubiertas, hoy, zona)?;
    let ocurrencia = fecha
        .map(|fecha| {
            ocurrencia_de(
                carga,
                &serie,
                &atenciones,
                &cubiertas,
                actor,
                fecha,
                hoy,
                zona,
            )
        })
        .transpose()?
        .flatten();
    let datos = fila.datos_permiso()?;
    // La fecha pedida se autoriza como cada fila del historial.
    let ocurrencia = match (fecha, ocurrencia) {
        (Some(fecha), Some(item)) => {
            let toca = toca_de(&serie, fecha, carga.ocurrencias.first())?;
            cubiertas
                .puede_leer(actor, lector, fila.id, &datos, toca)
                .then_some(item)
        }
        _ => None,
    };
    let vigente = !fila.eliminada();
    let resuelve_la_fecha = ocurrencia.as_ref().is_some_and(|o| o.puede_resolver);
    // Cada fila del historial se autoriza con su serie: la pedida o la antecesora de la fila.
    let mut por_serie = HashMap::from([(fila.id, datos.clone())]);
    for antecesora in carga.antecesoras {
        por_serie.insert(antecesora.id, antecesora.datos_permiso()?);
    }
    // Lo que deja en pausa una ausencia sin suplente no sale (la serie ya trae esas pausas).
    let proximas_detalle = if vigente {
        proximas_movibles(&serie, hoy)
    } else {
        Vec::new()
    };
    let proximas_cubiertas = cubiertas.proximas(fila.id, &proximas_detalle, actor);
    let mut pausas = pausas;
    pausas.sort_by(|a, b| a.desde.cmp(&b.desde).then(a.id.cmp(&b.id)));
    Ok(Detalle {
        serie: fila.json_detalle()?,
        subtareas: subtareas_del_detalle(carga.subtareas),
        pausas: pausas
            .into_iter()
            .map(|p| PausaDetalle {
                id: p.id,
                desde: p.desde.clone(),
                hasta: p.hasta.clone(),
            })
            .collect(),
        proximas: proximas_detalle.iter().map(|p| p.fecha).collect(),
        proximas_detalle,
        proximas_cubiertas,
        ocurrencia,
        historial: armar_historial(
            carga.historial,
            &por_serie,
            &atenciones,
            &series,
            &cubiertas,
            actor,
            lector,
            hoy,
            zona,
        )?,
        permisos: PermisosDetalle {
            editar: vigente && permisos::puede(actor, &Accion::EditarSerie(&datos)),
            // La suplente resuelve la fecha cubierta que mira (su `puede_resolver`), no la serie.
            resolver: vigente
                && (permisos::puede(actor, &Accion::ResolverOcurrencia(&datos))
                    || resuelve_la_fecha),
            borrar_definitivo: permisos::puede(actor, &Accion::BorrarSerieDefinitivo),
        },
        personas_del_equipo: carga.personas_del_equipo.filter(|_| fila.para_equipo == 1),
    })
}

/// Subtareas de la serie como salen en el detalle, por `orden` (y luego `id`).
pub fn subtareas_del_detalle(subtareas: &[FilaSubtarea]) -> Vec<SubtareaDetalle> {
    let mut ordenadas: Vec<&FilaSubtarea> = subtareas.iter().collect();
    ordenadas.sort_by_key(|s| (s.orden, s.id));
    ordenadas
        .into_iter()
        .map(|s| SubtareaDetalle {
            id: s.id,
            titulo: s.titulo.clone(),
            orden: s.orden,
        })
        .collect()
}

/// `Item` de `fecha`, o `None` si esa fecha no tiene nada que mostrar (ver [`armar_detalle`]).
/// Su racha es la de la parte de la serie a la que pertenece la fecha (ver [`Parte`]).
#[allow(clippy::too_many_arguments)]
fn ocurrencia_de(
    carga: &CargaDetalle,
    serie: &Serie,
    atenciones: &Atenciones,
    cubiertas: &Cubiertas,
    actor: &Actor,
    fecha: NaiveDate,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Option<Item>> {
    let con_fila = carga
        .ocurrencias
        .iter()
        .any(|o| o.fecha_original == fecha.to_string());
    // Sin fila, `item_de` la calcularía como única: hay que comprobar que la regla la genere.
    if !con_fila && fecha_que_toca(serie, fecha).is_none() {
        return Ok(None);
    }
    let cargado = Cargado {
        series: std::slice::from_ref(carga.serie),
        pausas: carga.pausas,
        ocurrencias: carga.ocurrencias,
        subtareas: carga.subtareas,
        hechas: carga.hechas,
        // La racha la corrige después `atencion`, con todas las filas del historial.
        ventana: &[],
        ausencias: carga.ausencias,
        tramos: carga.tramos,
        suplentes: carga.suplentes,
        alcance: None,
        festivos: carga.festivos,
    };
    let mut item = item_de(&cargado, actor, carga.serie.id, fecha, hoy, zona)?;
    let toca = toca_de(serie, fecha, carga.ocurrencias.first())?;
    let parte = Parte::de(&cubiertas.cobertura, carga.serie.id, toca);
    let atencion = atenciones
        .get(&(carga.serie.id, parte))
        .cloned()
        .unwrap_or_default();
    item.situacion = atencion.situacion(
        item.situacion,
        item.fecha_original,
        item.fecha_efectiva,
        item.pospuesta,
    );
    let resuelta = matches!(
        item.situacion,
        SituacionItem::Completada | SituacionItem::Omitida
    );
    if carga.serie.eliminada() && !resuelta {
        return Ok(None);
    }
    Ok(Some(item))
}

/// Registros del motor de la serie `serie_id` en el historial (todas sus filas: la consulta no
/// limita).
fn registros_de_la_serie(
    filas: &[FilaHistorial],
    serie_id: i64,
    zona: &str,
) -> Resultado<Vec<Registro>> {
    filas
        .iter()
        .filter(|fila| fila.serie_id == serie_id)
        .map(|fila| registro_de(fila, zona))
        .collect()
}

/// La racha de cada (serie, parte) de la cadena del detalle (ver [`Parte`]).
type Atenciones = HashMap<(i64, Parte), Atencion>;

/// [`Atencion`] y serie del motor de cada una de la cadena: la pedida y sus antecesoras, cada una con su
/// regla, sus pausas (también las de las ausencias) y sus filas (la misma racha que les calculan
/// "Hoy" y el calendario). La racha va por (serie, parte): lo de la titular y lo de cada
/// suplente no se mezclan. Un dato inválido de la pedida es `Interno`; una antecesora que no se
/// puede convertir se queda sin las dos (el detalle no depende de ella, y sus filas
/// pueden ser de alguien que el actor no ve).
fn atenciones_de_la_cadena(
    carga: &CargaDetalle,
    serie: &Serie,
    cubiertas: &Cubiertas,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<(Atenciones, HashMap<i64, Serie>)> {
    let propia = carga.serie;
    let registros = registros_de_la_serie(carga.historial, propia.id, zona)?;
    let mut atenciones = HashMap::new();
    por_parte(&mut atenciones, propia, serie, &registros, cubiertas, hoy);
    let mut series = HashMap::from([(propia.id, serie.clone())]);
    for antecesora in carga.antecesoras.iter().filter(|a| a.id != propia.id) {
        let virtuales = cubiertas.cobertura.pausas_virtuales(antecesora.id);
        let pausas: Vec<&FilaPausa> = carga
            .pausas_antecesoras
            .iter()
            .filter(|p| p.serie_id == antecesora.id)
            .chain(&virtuales)
            .collect();
        let (Ok(serie), Ok(registros)) = (
            antecesora.serie(&pausas, carga.festivos),
            registros_de_la_serie(carga.historial, antecesora.id, zona),
        ) else {
            continue;
        };
        por_parte(
            &mut atenciones,
            antecesora,
            &serie,
            &registros,
            cubiertas,
            hoy,
        );
        series.insert(antecesora.id, serie);
    }
    Ok((atenciones, series))
}

/// La [`Atencion`] de cada parte de la serie `fila`, en `atenciones`.
fn por_parte(
    atenciones: &mut Atenciones,
    fila: &FilaSerie,
    serie: &Serie,
    registros: &[Registro],
    cubiertas: &Cubiertas,
    hoy: NaiveDate,
) {
    let cobertura = &cubiertas.cobertura;
    for parte in Parte::todas(cobertura, fila.id) {
        let mut de_la_parte = serie.clone();
        parte.recortar(&mut de_la_parte, cobertura, fila.id);
        let suyos = parte.repartir(&de_la_parte, cobertura, fila.id, registros.to_vec());
        atenciones.insert(
            (fila.id, parte),
            Atencion::de(&de_la_parte, &suyos, fila.eliminada(), hoy),
        );
    }
}

/// Historial que ve `actor`: solo las filas de las series que puede ver (`VerSerie` con los
/// `DatosSerie` de la serie de cada fila en `por_serie`: la pedida o una antecesora, con sus
/// responsables y su equipo ACTUAL; o, si es suplente en esa serie de hoy en adelante o cubrió
/// esa fecha, también: ver `permisos::puede_ver_serie`; para su IA, solo las que tiene a cargo o
/// cubre: ver [`Lector`]), por fecha efectiva descendente y luego fecha original
/// descendente, hasta [`HISTORIAL_MAXIMO`]. Una fila de una serie que no está en `por_serie`
/// es `Interno` (la carga trae la serie de cada fila). El orden y el tope se aplican SOLO aquí, después
/// de filtrar (la consulta de `datos::series` no limita). La situación y si fue a tiempo los
/// calcula el motor con cada registro ([`suelta`]: como una serie única en el día en que toca).
///
/// Lo pasado sin resolver sale `atrasada` o `sin_resolver` según la racha de su serie (y de la
/// parte de su fecha) en `atenciones`, como en el resto de las vistas; una serie que no está ahí
/// no tiene racha. El día en que toca y el vencimiento (y si fue a tiempo) salen de su serie en
/// `series` (sin ella, la original y un plazo de 1). Una fecha que cubrió una suplente lleva
/// `cubre_a`.
#[allow(clippy::too_many_arguments)]
pub(super) fn armar_historial(
    filas: &[FilaHistorial],
    por_serie: &HashMap<i64, DatosSerie>,
    atenciones: &Atenciones,
    series: &HashMap<i64, Serie>,
    cubiertas: &Cubiertas,
    actor: &Actor,
    lector: Lector,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Vec<EntradaHistorial>> {
    let sin_racha = Atencion::default();
    let mut historial = Vec::new();
    for fila in filas {
        let datos = por_serie.get(&fila.serie_id).ok_or_else(|| {
            ErrorApi::Interno(format!("historial: serie {} sin cargar", fila.serie_id))
        })?;
        let serie = series.get(&fila.serie_id);
        // Un dato inválido no lo cubrió nadie (si la fila se ve, da `Interno` más abajo): sin su
        // día vale el más lejano, que ningún tramo alcanza.
        let leido = registro_de(fila, zona).map(|registro| {
            let toca = toca_del_registro(serie, &registro);
            (registro, toca)
        });
        let toca = leido.as_ref().map_or(NaiveDate::MAX, |(_, toca)| *toca);
        if !cubiertas.puede_leer(actor, lector, fila.serie_id, datos, toca) {
            continue;
        }
        let (registro, toca) = leido?;
        let parte = Parte::de(&cubiertas.cobertura, fila.serie_id, toca);
        let atencion = atenciones
            .get(&(fila.serie_id, parte))
            .unwrap_or(&sin_racha);
        let mut entrada = entrada(fila, &registro, toca, serie, atencion, hoy, zona)?;
        entrada.cubre_a = cubiertas.cubre_a(fila.serie_id, toca);
        entrada.cubierta_por_nombre = cubiertas.cubierta_por_nombre(fila.serie_id, toca);
        entrada.cubierta_por_mi =
            cubiertas.cobertura.suplente(fila.serie_id, toca) == Some(actor.id);
        historial.push(entrada);
    }
    historial.sort_by(|a, b| {
        b.fecha_efectiva
            .cmp(&a.fecha_efectiva)
            .then(b.fecha_original.cmp(&a.fecha_original))
    });
    historial.truncate(HISTORIAL_MAXIMO);
    Ok(historial)
}

/// El registro del motor de una fila del historial; un dato inválido es `Interno`.
fn registro_de(fila: &FilaHistorial, zona: &str) -> Resultado<Registro> {
    FilaOcurrencia {
        id: 0,
        serie_id: fila.serie_id,
        fecha_original: fila.fecha_original.clone(),
        estado: fila.estado.clone(),
        fecha_nueva: fila.fecha_nueva.clone(),
        fecha_tocaba: fila.fecha_tocaba.clone(),
        motivo: None,
        comentario: None,
        completada_en: fila.completada_en.clone(),
        version: 0,
        completada_por_nombre: None,
        completada_por: None,
    }
    .registro(zona)
}

/// El día en que toca un registro de `serie` ([`la_que_toca`]); sin ella (una antecesora que no se
/// puede convertir), el guardado o el original.
fn toca_del_registro(serie: Option<&Serie>, registro: &Registro) -> NaiveDate {
    serie.map_or_else(
        || registro.tocaba.unwrap_or(registro.fecha_original),
        |serie| la_que_toca(serie, registro),
    )
}

/// Una entrada del historial: la de `registro`, que `toca` ese día en `serie` (ver
/// [`armar_historial`]); un dato inválido es `Interno`.
fn entrada(
    fila: &FilaHistorial,
    registro: &Registro,
    toca: NaiveDate,
    serie: Option<&Serie>,
    atencion: &Atencion,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<EntradaHistorial> {
    let plazo_dias = serie.map_or(1, |s| s.plazo_dias);
    let ocurrencia = suelta(
        registro.fecha_original,
        Some(registro),
        toca,
        plazo_dias,
        hoy,
    )
    .ok_or_else(|| {
        ErrorApi::Interno(format!(
            "historial: ocurrencia {} de la serie {} sin calcular",
            fila.fecha_original, fila.serie_id
        ))
    })?;
    let (situacion, a_tiempo) = situacion_item(&ocurrencia.situacion);
    let situacion = atencion.situacion(
        situacion,
        ocurrencia.fecha_original,
        ocurrencia.fecha_efectiva,
        ocurrencia.pospuesta,
    );
    let completada = matches!(ocurrencia.situacion, Situacion::Completada { .. });
    let completada_hora = match (&fila.completada_en, completada) {
        (Some(instante), true) => Some(reloj::hora_local(instante, zona)?),
        _ => None,
    };
    Ok(EntradaHistorial {
        fecha_original: ocurrencia.fecha_original,
        fecha_efectiva: ocurrencia.fecha_efectiva,
        vence: ocurrencia.vence,
        plazo_dias,
        situacion,
        a_tiempo,
        pospuesta: ocurrencia.pospuesta,
        movida_por: serie.and_then(|s| movida_por(&s.festivos, &ocurrencia)),
        motivo: fila.motivo.clone(),
        comentario: fila.comentario.clone(),
        completada_hora,
        completada_el: registro.completada_el.filter(|_| completada),
        completada_por_nombre: fila.completada_por_nombre.clone().filter(|_| completada),
        cubre_a: None,
        cubierta_por_nombre: None,
        cubierta_por_mi: false,
    })
}
