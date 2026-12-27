//! Contenido de los avisos: el resumen del día, el semanal del equipo y lo que se dice de una
//! actividad. Solo títulos, fechas, horas y nombres: nunca descripción, comentario, motivo,
//! notas ni subtareas.

use super::estadisticas::{Estadisticas, Resumen};
use super::filas::FilaSerie;
use super::filtros::{Filtros, normalizar};
use super::seguimiento::recorrer;
use super::vista::{Cargado, Hoy, Parte, SituacionItem, nombre_de_la_titular};
use crate::recurrencia::{Ocurrencia, Regla, Situacion};
use chrono::{Days, NaiveDate};
use std::cmp::{Ordering, Reverse};
use std::collections::BTreeMap;

/// Líneas como máximo en "Necesitan atención".
pub const ATENCION_MAXIMA: usize = 10;

/// Una serie con algo atrasado y su vencimiento más viejo sin resolver.
#[derive(Debug, Clone, PartialEq)]
pub struct LineaAtrasada {
    pub serie_id: i64,
    pub titulo: String,
    pub fecha: NaiveDate,
    /// Si la cubre como suplente, el nombre de la titular.
    pub cubre_a: Option<String>,
}

/// Una actividad de hoy todavía sin resolver.
#[derive(Debug, Clone, PartialEq)]
pub struct LineaHoy {
    pub serie_id: i64,
    pub titulo: String,
    pub hora: Option<String>,
    /// Fecha más vieja de la racha sin resolver de la serie y cuántas fechas lleva sin hacer,
    /// cuando la fila de hoy la lleva.
    pub atraso: Option<(NaiveDate, u32)>,
    /// Último día del plazo, solo cuando todavía no es hoy (`vence > hoy`).
    pub vence: Option<NaiveDate>,
    /// Si la cubre como suplente, el nombre de la titular.
    pub cubre_a: Option<String>,
}

/// Contenido del resumen matutino.
#[derive(Debug, Clone, PartialEq)]
pub struct ResumenDia {
    pub fecha: NaiveDate,
    pub atrasadas: Vec<LineaAtrasada>,
    pub hoy: Vec<LineaHoy>,
}

/// Desde la vista Hoy: solo lo pendiente o atrasado; `None` si no queda nada.
pub fn resumen_dia(hoy: &Hoy) -> Option<ResumenDia> {
    // Una línea por serie (en orden de id), con su fecha sin resolver más vieja: el `desde` de
    // la racha si la fila la lleva, o su vencimiento.
    let mut por_serie: BTreeMap<i64, LineaAtrasada> = BTreeMap::new();
    for item in hoy.atrasadas.iter().filter(|i| sin_resolver(i.situacion)) {
        let fecha = item.atraso.map_or(item.vence, |a| a.desde);
        por_serie
            .entry(item.serie_id)
            .and_modify(|linea| linea.fecha = linea.fecha.min(fecha))
            .or_insert_with(|| LineaAtrasada {
                serie_id: item.serie_id,
                titulo: item.titulo.clone(),
                fecha,
                cubre_a: item.cubre_a.clone(),
            });
    }
    let mut atrasadas: Vec<LineaAtrasada> = por_serie.into_values().collect();
    // Estable: con la misma fecha queda el orden por id.
    atrasadas.sort_by_key(|a| a.fecha);
    // `del_dia` ya viene en el orden de un día.
    let hoy_lineas: Vec<LineaHoy> = hoy
        .del_dia
        .iter()
        .filter(|i| sin_resolver(i.situacion))
        .map(|i| LineaHoy {
            serie_id: i.serie_id,
            titulo: i.titulo.clone(),
            hora: i.hora.clone(),
            atraso: i.atraso.map(|a| (a.desde, a.fechas)),
            vence: (i.vence > hoy.fecha).then_some(i.vence),
            cubre_a: i.cubre_a.clone(),
        })
        .collect();
    (!atrasadas.is_empty() || !hoy_lineas.is_empty()).then_some(ResumenDia {
        fecha: hoy.fecha,
        atrasadas,
        hoy: hoy_lineas,
    })
}

/// Pendiente o pasada sin resolver. "Hoy" nunca produce `SinResolver`, pero también cuenta.
fn sin_resolver(situacion: SituacionItem) -> bool {
    matches!(
        situacion,
        SituacionItem::Pendiente | SituacionItem::Atrasada | SituacionItem::SinResolver
    )
}

/// Cumplimiento y sin resolver de una persona en la semana.
#[derive(Debug, Clone, PartialEq)]
pub struct LineaPersona {
    pub nombre: String,
    pub porcentaje: Option<f64>,
    pub sin_resolver: u32,
}

/// Por qué una serie necesita atención (en orden de prioridad).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotivoAtencion {
    /// Vencimiento más viejo sin resolver.
    SinResolverDesde(NaiveDate),
    /// Cuántas se omitieron.
    Omitida(u32),
    /// Cuántas se completaron tarde.
    Tarde(u32),
}

/// Una línea de "Necesitan atención".
#[derive(Debug, Clone, PartialEq)]
pub struct LineaAtencion {
    pub serie_id: i64,
    pub titulo: String,
    pub responsable: String,
    pub motivo: MotivoAtencion,
}

/// Una ausencia aprobada que toca la semana que empieza el lunes del semanal: la persona y el
/// periodo completo.
#[derive(Debug, Clone, PartialEq)]
pub struct AusenciaSemana {
    pub nombre: String,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
}

/// Contenido del resumen semanal de un equipo.
#[derive(Debug, Clone, PartialEq)]
pub struct SemanalEquipo {
    pub equipo_id: i64,
    pub equipo_nombre: String,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub porcentaje: Option<f64>,
    pub porcentaje_anterior: Option<f64>,
    /// De peor a mejor; sin datos al final.
    pub personas: Vec<LineaPersona>,
    /// Hasta `ATENCION_MAXIMA`.
    pub atencion: Vec<LineaAtencion>,
    /// Ausencias de la semana que empieza (no la revisada; ver [`semana_de_las_ausencias`]), por
    /// fecha de inicio (las agrega quien conoce las ausencias).
    pub ausencias: Vec<AusenciaSemana>,
}

impl SemanalEquipo {
    /// `true` si la semana no tuvo nada esperado, nada que necesite atención ni ausencias: ese
    /// equipo no va en ningún semanal.
    pub fn sin_nada_que_contar(&self) -> bool {
        self.porcentaje.is_none() && self.atencion.is_empty() && self.ausencias.is_empty()
    }
}

/// `semana` y `anterior` son las estadísticas de la semana revisada y de la previa; `cargado` es
/// la carga de la semana revisada.
pub fn semanal_equipo(
    equipo_id: i64,
    equipo_nombre: &str,
    semana: &Estadisticas,
    anterior: &Estadisticas,
    cargado: &Cargado,
    hoy: NaiveDate,
    zona: &str,
) -> SemanalEquipo {
    let mut personas: Vec<LineaPersona> = semana
        .por_persona
        .iter()
        .map(|g| LineaPersona {
            nombre: g.nombre.clone(),
            porcentaje: g.resumen.porcentaje,
            sin_resolver: g.resumen.sin_resolver,
        })
        .collect();
    personas.sort_by(|a, b| {
        por_porcentaje(a.porcentaje, b.porcentaje)
            .then_with(|| normalizar(&a.nombre).cmp(&normalizar(&b.nombre)))
            .then_with(|| a.nombre.cmp(&b.nombre))
    });
    SemanalEquipo {
        equipo_id,
        equipo_nombre: equipo_nombre.to_string(),
        desde: semana.desde,
        hasta: semana.hasta,
        porcentaje: semana.total.porcentaje,
        porcentaje_anterior: anterior.total.porcentaje,
        personas,
        atencion: atencion(semana, cargado, hoy, zona),
        ausencias: Vec::new(),
    }
}

/// La semana cuyas ausencias lista el semanal: la que empieza el lunes del aviso, es decir, la
/// siguiente a la revisada (`revisada_hasta` es su domingo). Al jefe le sirve saber quién falta
/// en los próximos días, no quién faltó.
pub fn semana_de_las_ausencias(revisada_hasta: NaiveDate) -> (NaiveDate, NaiveDate) {
    let lunes = revisada_hasta + Days::new(1);
    (lunes, lunes + Days::new(6))
}

/// Las ausencias (persona, desde, hasta) que se cruzan con `[desde, hasta]`, por fecha de inicio
/// y nombre.
pub fn ausencias_de_la_semana(
    ausencias: &[(String, NaiveDate, NaiveDate)],
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Vec<AusenciaSemana> {
    let mut lista: Vec<AusenciaSemana> = ausencias
        .iter()
        .filter(|(_, inicio, fin)| *inicio <= hasta && *fin >= desde)
        .map(|(nombre, inicio, fin)| AusenciaSemana {
            nombre: nombre.clone(),
            desde: *inicio,
            hasta: *fin,
        })
        .collect();
    lista.sort_by_cached_key(|a| (a.desde, normalizar(&a.nombre), a.nombre.clone()));
    lista
}

/// Ascendente, con `None` al final.
fn por_porcentaje(a: Option<f64>, b: Option<f64>) -> Ordering {
    match (a, b) {
        (Some(x), Some(y)) => x.total_cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

/// Una línea por serie de la semana con algo sin resolver, omitido o tarde (en ese orden de
/// prioridad), con el mismo recorrido que las estadísticas. Las series que no se pueden
/// convertir ya las anotan las estadísticas. Lo que cubrió una suplente va en su propia línea, a
/// su nombre ("Ana cubre a Laura"): es lo suyo, no de la titular.
fn atencion(
    semana: &Estadisticas,
    cargado: &Cargado,
    hoy: NaiveDate,
    zona: &str,
) -> Vec<LineaAtencion> {
    let filtros = Filtros::rango(semana.desde, semana.hasta);
    // Las partes de una serie que una ausencia afecta llegan seguidas: lo de la titular (o la
    // serie entera) en una línea, y lo de cada suplente en otra.
    let (partes, _descartadas) =
        recorrer(cargado, &filtros, hoy, zona, |serie, _, parte, lista| {
            let suplente = match parte {
                Parte::Suplente(id) => Some(id),
                Parte::Toda | Parte::Titular => None,
            };
            Ok(vec![(serie, suplente, lista)])
        });
    let mut por_serie: Vec<(&FilaSerie, Option<i64>, Vec<Ocurrencia>)> = Vec::new();
    for (serie, suplente, lista) in partes {
        match por_serie.last_mut() {
            Some((ultima, de, juntas)) if ultima.id == serie.id && *de == suplente => {
                juntas.extend(lista)
            }
            _ => por_serie.push((serie, suplente, lista)),
        }
    }
    let nombre_de = |id: i64| {
        semana
            .por_persona
            .iter()
            .find(|g| g.id == Some(id))
            .map(|g| g.nombre.clone())
    };
    let mut lineas: Vec<LineaAtencion> = Vec::new();
    for (serie, suplente, lista) in por_serie {
        let resumen = Resumen::de(&lista, hoy);
        // Las sin resolver son las esperadas (hasta hoy) pendientes o atrasadas.
        let mas_vieja = lista
            .iter()
            .filter(|o| {
                o.vence <= hoy && matches!(o.situacion, Situacion::Pendiente | Situacion::Atrasada)
            })
            .map(|o| o.vence)
            .min();
        let motivo = match mas_vieja {
            Some(fecha) => Some(MotivoAtencion::SinResolverDesde(fecha)),
            None if resumen.omitidas > 0 => Some(MotivoAtencion::Omitida(resumen.omitidas)),
            None if resumen.tarde > 0 => Some(MotivoAtencion::Tarde(resumen.tarde)),
            None => None,
        };
        // Quién está a cargo, como texto ("Ana, Beto" o "Equipo Soporte"). Una serie sin
        // `a_cargo` legible ya la anotan las estadísticas.
        let (Some(motivo), Ok(a_cargo)) = (motivo, serie.a_cargo()) else {
            continue;
        };
        // Lo cubierto, a nombre de la suplente; si no se sabe su nombre, el de la titular.
        let suplente = suplente
            .and_then(nombre_de)
            .zip(nombre_de_la_titular(serie))
            .map(|(suplente, titular)| format!("{suplente} cubre a {titular}"));
        lineas.push(LineaAtencion {
            serie_id: serie.id,
            titulo: serie.titulo.clone(),
            responsable: suplente.unwrap_or_else(|| a_cargo.texto()),
            motivo,
        });
    }
    lineas.sort_by_cached_key(|l| {
        (
            clave_motivo(l.motivo),
            normalizar(&l.titulo),
            l.titulo.clone(),
            l.serie_id,
        )
    });
    lineas.truncate(ATENCION_MAXIMA);
    lineas
}

/// Sin resolver por fecha ascendente, luego omitidas de más a menos, luego tarde de más a menos.
fn clave_motivo(motivo: MotivoAtencion) -> (u8, NaiveDate, Reverse<u32>) {
    match motivo {
        MotivoAtencion::SinResolverDesde(fecha) => (0, fecha, Reverse(0)),
        MotivoAtencion::Omitida(n) => (1, NaiveDate::MIN, Reverse(n)),
        MotivoAtencion::Tarde(n) => (2, NaiveDate::MIN, Reverse(n)),
    }
}

/// Lo que dice un aviso de una actividad (por ejemplo, de una nueva asignación).
#[derive(Debug, Clone, PartialEq)]
pub struct AvisoActividad {
    pub serie_id: i64,
    pub titulo: String,
    /// El día en que toca: el que dice el aviso.
    pub fecha: NaiveDate,
    /// La fecha de la regla, con la que se identifica la ocurrencia: la del enlace de la
    /// asignación.
    pub original: NaiveDate,
    pub hora: Option<String>,
    pub repeticion: &'static str,
}

/// "Una vez", "Diaria", "Semanal", "Mensual" o "Anual", según la regla.
pub fn repeticion(regla: &Regla) -> &'static str {
    match regla {
        Regla::Unica => "Una vez",
        Regla::Diaria { .. } => "Diaria",
        Regla::Semanal { .. } => "Semanal",
        Regla::MensualDia { .. } | Regla::MensualPosicion { .. } => "Mensual",
        Regla::Anual { .. } => "Anual",
    }
}
