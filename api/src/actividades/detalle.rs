//! Detalle de una serie (`GET /api/series/:id[?fecha=]`): la serie con sus subtareas y pausas,
//! las próximas fechas, el `Item` de una fecha, el historial y lo que el actor puede hacer.
//!
//! La autorización para VER la decide la ruta antes de llamar a esto (404 si no alcanza).

use super::cuerpo::fechas_vista_previa;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea};
use super::vista::{Atencion, Cargado, Item, SituacionItem, item_de, situacion_item};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, DatosSerie};
use crate::recurrencia::{Registro, Regla, Serie, Situacion, fechas, ocurrencias};
use crate::reloj;
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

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
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    pub completada_en: Option<String>,
    pub completada_por_nombre: Option<String>,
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
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    /// Hora local `HH:MM` en que se completó (solo si está completada).
    pub completada_hora: Option<String>,
    /// Fecha local en que se completó (solo si está completada).
    pub completada_el: Option<NaiveDate>,
    pub completada_por_nombre: Option<String>,
}

/// Subtarea de la serie en el detalle.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SubtareaDetalle {
    pub id: i64,
    pub titulo: String,
    pub orden: i64,
}

/// Pausa de la serie en el detalle.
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
    pub proximas: Vec<NaiveDate>,
    /// El `Item` de `?fecha=`; `null` sin ella o si esa fecha no tiene nada (ver
    /// [`armar_detalle`]).
    pub ocurrencia: Option<Item>,
    pub historial: Vec<EntradaHistorial>,
    pub permisos: PermisosDetalle,
    /// En una serie del equipo entero, cuántas personas activas tiene hoy su equipo ("hoy son 5
    /// personas"); `null` en una de personas o si no se cargó.
    pub personas_del_equipo: Option<i64>,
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
}

/// Detalle de la serie para `actor`. Con `fecha`, `ocurrencia` es su `Item`, o `None` si esa
/// fecha no se genera ni tiene fila, o si la serie está eliminada y la fecha no está resuelta
/// (el detalle se responde igual: una pausa o un corte pueden dejar vacío el día abierto). Un
/// dato inválido es `Interno`.
pub fn armar_detalle(
    carga: &CargaDetalle,
    actor: &Actor,
    fecha: Option<NaiveDate>,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Detalle> {
    let fila = carga.serie;
    let pausas: Vec<&FilaPausa> = carga.pausas.iter().collect();
    let serie = fila.serie(&pausas)?;
    // La racha sale de todas las filas de la serie, que trae el historial (la carga de `?fecha=`
    // trae solo la de esa fecha).
    let (atenciones, plazos) = atenciones_de_la_cadena(carga, &serie, hoy, zona)?;
    let atencion = atenciones.get(&fila.id).cloned().unwrap_or_default();
    let ocurrencia = fecha
        .map(|fecha| ocurrencia_de(carga, &serie, &atencion, actor, fecha, hoy, zona))
        .transpose()?
        .flatten();
    let vigente = !fila.eliminada();
    let datos = fila.datos_permiso()?;
    // Cada fila del historial se autoriza con su serie: la pedida o la antecesora de la fila.
    let mut por_serie = HashMap::from([(fila.id, datos.clone())]);
    for antecesora in carga.antecesoras {
        por_serie.insert(antecesora.id, antecesora.datos_permiso()?);
    }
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
        proximas: if vigente {
            fechas_vista_previa(&serie, hoy)
        } else {
            Vec::new()
        },
        ocurrencia,
        historial: armar_historial(
            carga.historial,
            &por_serie,
            &atenciones,
            &plazos,
            actor,
            hoy,
            zona,
        )?,
        permisos: PermisosDetalle {
            editar: vigente && permisos::puede(actor, &Accion::EditarSerie(&datos)),
            resolver: vigente && permisos::puede(actor, &Accion::ResolverOcurrencia(&datos)),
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
fn ocurrencia_de(
    carga: &CargaDetalle,
    serie: &Serie,
    atencion: &Atencion,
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
    if !con_fila && fechas(serie, fecha, fecha).is_empty() {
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
    };
    let mut item = item_de(&cargado, actor, carga.serie.id, fecha, hoy, zona)?;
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

/// [`Atencion`] y plazo de cada serie de la cadena, por id: la pedida y sus antecesoras, cada una
/// con su regla, sus pausas y sus filas (la misma racha que les calculan "Hoy" y el calendario).
/// Un dato inválido de la pedida es `Interno`; una antecesora que no se puede convertir se queda
/// sin racha ni plazo (el detalle no depende de ella, y sus filas pueden ser de alguien que el
/// actor no ve).
fn atenciones_de_la_cadena(
    carga: &CargaDetalle,
    serie: &Serie,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<(HashMap<i64, Atencion>, HashMap<i64, u32>)> {
    let propia = carga.serie;
    let registros = registros_de_la_serie(carga.historial, propia.id, zona)?;
    let mut atenciones = HashMap::from([(
        propia.id,
        Atencion::de(serie, &registros, propia.eliminada(), hoy),
    )]);
    let mut plazos = HashMap::from([(propia.id, serie.plazo_dias)]);
    for antecesora in carga.antecesoras.iter().filter(|a| a.id != propia.id) {
        let pausas: Vec<&FilaPausa> = carga
            .pausas_antecesoras
            .iter()
            .filter(|p| p.serie_id == antecesora.id)
            .collect();
        let (Ok(serie), Ok(registros)) = (
            antecesora.serie(&pausas),
            registros_de_la_serie(carga.historial, antecesora.id, zona),
        ) else {
            continue;
        };
        atenciones.insert(
            antecesora.id,
            Atencion::de(&serie, &registros, antecesora.eliminada(), hoy),
        );
        plazos.insert(antecesora.id, serie.plazo_dias);
    }
    Ok((atenciones, plazos))
}

/// Historial que ve `actor`: solo las filas de las series que puede ver (`VerSerie` con los
/// `DatosSerie` de la serie de cada fila en `por_serie`: la pedida o una antecesora, con sus
/// responsables y su equipo ACTUAL), por fecha efectiva descendente y luego fecha original
/// descendente, hasta [`HISTORIAL_MAXIMO`]. Una fila de una serie que no está en `por_serie`
/// es `Interno` (la carga trae la serie de cada fila). El orden y el tope se aplican SOLO aquí, después
/// de filtrar (la consulta de `datos::series` no limita). La situación y si fue a tiempo los
/// calcula el motor con cada registro (como una serie única en su fecha original, para que no
/// dependa de la regla actual).
///
/// Lo pasado sin resolver sale `atrasada` o `sin_resolver` según la racha de su serie en
/// `atenciones`, como en el resto de las vistas; una serie que no está ahí no tiene racha. El
/// vencimiento (y si fue a tiempo) se mide con el plazo de su serie en `plazos` (1 si no está).
pub(super) fn armar_historial(
    filas: &[FilaHistorial],
    por_serie: &HashMap<i64, DatosSerie>,
    atenciones: &HashMap<i64, Atencion>,
    plazos: &HashMap<i64, u32>,
    actor: &Actor,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Vec<EntradaHistorial>> {
    let sin_racha = Atencion::default();
    let mut historial = Vec::new();
    for fila in filas {
        let datos = por_serie.get(&fila.serie_id).ok_or_else(|| {
            ErrorApi::Interno(format!("historial: serie {} sin cargar", fila.serie_id))
        })?;
        if !permisos::puede(actor, &Accion::VerSerie(datos)) {
            continue;
        }
        let atencion = atenciones.get(&fila.serie_id).unwrap_or(&sin_racha);
        let plazo = plazos.get(&fila.serie_id).copied().unwrap_or(1);
        historial.push(entrada(fila, atencion, plazo, hoy, zona)?);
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
        motivo: None,
        comentario: None,
        completada_en: fila.completada_en.clone(),
        version: 0,
        completada_por_nombre: None,
        completada_por: None,
    }
    .registro(zona)
}

/// Una entrada del historial con el plazo de su serie (ya validado: de 1 a 31); un dato inválido
/// es `Interno`.
fn entrada(
    fila: &FilaHistorial,
    atencion: &Atencion,
    plazo_dias: u32,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<EntradaHistorial> {
    let registro = registro_de(fila, zona)?;
    let efectiva = registro.fecha_nueva.unwrap_or(registro.fecha_original);
    let unica = Serie {
        regla: Regla::Unica,
        fecha_inicio: registro.fecha_original,
        fecha_fin: None,
        pausas: Vec::new(),
        arrastrar: false,
        plazo_dias,
    };
    let ocurrencia = ocurrencias(
        &unica,
        std::slice::from_ref(&registro),
        efectiva,
        efectiva,
        hoy,
    )
    .into_iter()
    .find(|o| o.fecha_original == registro.fecha_original)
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
        motivo: fila.motivo.clone(),
        comentario: fila.comentario.clone(),
        completada_hora,
        completada_el: registro.completada_el.filter(|_| completada),
        completada_por_nombre: fila.completada_por_nombre.clone().filter(|_| completada),
    })
}
