//! Estadísticas de cumplimiento de un periodo (total, por semana, por mes, por persona y por
//! categoría) y las rachas de las actividades diarias.

use super::a_cargo::ACargo;
use super::alcance::Alcance;
use super::filas::{FilaPertenencia, FilaResponsable, FilaSerie};
use super::filtros::{Filtros, normalizar};
use super::pertenencia::{Periodo, contiene, periodos_de};
use super::seguimiento::{pasa_categoria, recorrer};
use super::vista::{Cargado, Indice, Parte, Preparada};
use crate::recurrencia::{Cumplimiento, Ocurrencia, Regla, cumplimiento, porcentaje, racha_hasta};
use chrono::{Datelike, Days, Months, NaiveDate};
use serde::Serialize;
use std::collections::HashMap;

/// Rachas como máximo en las estadísticas.
pub const RACHAS_MAXIMAS: usize = 10;
/// Días hacia atrás (contando hoy) que se miran para una racha.
pub const DIAS_RACHA_MAXIMOS: i64 = 366;
/// Nombre del grupo de las actividades sin categoría.
const SIN_CATEGORIA: &str = "Sin categoría";

/// Conteos y porcentaje de cumplimiento de un conjunto de ocurrencias.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Resumen {
    pub esperadas: u32,
    pub completadas: u32,
    pub a_tiempo: u32,
    pub tarde: u32,
    pub omitidas: u32,
    pub sin_resolver: u32,
    /// completadas / (esperadas − omitidas), 0..1; None si el divisor es 0.
    pub porcentaje: Option<f64>,
}

impl From<Cumplimiento> for Resumen {
    fn from(c: Cumplimiento) -> Resumen {
        Resumen {
            esperadas: c.esperadas,
            completadas: c.completadas,
            a_tiempo: c.a_tiempo,
            tarde: c.tarde,
            omitidas: c.omitidas,
            sin_resolver: c
                .esperadas
                .saturating_sub(c.completadas)
                .saturating_sub(c.omitidas),
            porcentaje: c.porcentaje,
        }
    }
}

impl Resumen {
    /// Resumen de ocurrencias ya filtradas al periodo (ver `recurrencia::cumplimiento`).
    pub fn de(ocurrencias: &[Ocurrencia], hoy: NaiveDate) -> Resumen {
        cumplimiento(ocurrencias, hoy).into()
    }

    /// Suma los conteos de `otro` y recalcula el porcentaje.
    pub fn sumar(&mut self, otro: &Resumen) {
        self.esperadas += otro.esperadas;
        self.completadas += otro.completadas;
        self.a_tiempo += otro.a_tiempo;
        self.tarde += otro.tarde;
        self.omitidas += otro.omitidas;
        self.sin_resolver += otro.sin_resolver;
        self.porcentaje = porcentaje(self.esperadas, self.completadas, self.omitidas);
    }
}

/// Una semana o un mes del periodo, ya recortado a `[desde, hasta]`.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Tramo {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub resumen: Resumen,
}

/// Resumen de una persona o de una categoría.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Grupo {
    pub id: Option<i64>,
    pub nombre: String,
    pub color: Option<String>,
    pub resumen: Resumen,
}

/// Una persona de "por persona": lo suyo y, aparte, lo que cubrió como suplente.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GrupoPersona {
    pub id: Option<i64>,
    pub nombre: String,
    /// Siempre `null`: la misma forma que un [`Grupo`].
    pub color: Option<String>,
    /// Lo suyo, sin las fechas que cubrió una suplente.
    pub resumen: Resumen,
    /// Las fechas que cubrió como suplente en el periodo; `null` si no cubrió ninguna.
    pub como_suplente: Option<Resumen>,
}

/// Racha actual de una actividad diaria.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Racha {
    pub serie_id: i64,
    pub titulo: String,
    pub responsable_nombre: String,
    pub dias: u32,
    /// Llegó a `DIAS_RACHA_MAXIMOS` sin cortarse: puede ser más larga.
    pub tope: bool,
}

/// Respuesta de las estadísticas.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Estadisticas {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub hoy: NaiveDate,
    pub total: Resumen,
    pub por_semana: Vec<Tramo>,
    pub por_mes: Vec<Tramo>,
    pub por_persona: Vec<GrupoPersona>,
    pub por_categoria: Vec<Grupo>,
    pub rachas: Vec<Racha>,
    /// Series omitidas por datos que no se pudieron convertir (id y motivo, sin repetir el id):
    /// van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Una persona que sale en "por persona", con sus periodos en cada equipo (para las series
/// del equipo entero).
#[derive(Debug, Clone, PartialEq)]
pub struct PersonaPeriodos {
    pub id: i64,
    pub nombre: String,
    pub periodos_por_equipo: HashMap<i64, Vec<Periodo>>,
}

/// Quiénes salen en "por persona", ordenados por id.
///
/// - En `Persona(x)`, solo `x`, con sus periodos en cada equipo (las `pertenencias` cargadas
///   son las suyas). Su nombre sale de ahí o, si no tiene ninguna (una cuenta sin equipo), de
///   `responsables`.
/// - En `Equipo(e)`, los miembros activos cuyo equipo actual es `e`, con sus periodos en `e`.
///   Quien ya se fue o está inactivo no sale, aunque sus series cuenten en el total.
///
/// Un periodo ilegible se descarta (no da pertenencia).
pub fn personas_del_alcance(
    alcance: Alcance,
    pertenencias: &[FilaPertenencia],
    responsables: &[FilaResponsable],
) -> Vec<PersonaPeriodos> {
    match alcance {
        Alcance::Persona(x) => {
            let nombre = pertenencias
                .iter()
                .find(|p| p.usuario_id == x)
                .map(|p| p.nombre.clone())
                .or_else(|| {
                    responsables
                        .iter()
                        .find(|r| r.id == x)
                        .map(|r| r.nombre.clone())
                })
                .unwrap_or_default();
            vec![PersonaPeriodos {
                id: x,
                nombre,
                periodos_por_equipo: periodos_de(pertenencias, x),
            }]
        }
        Alcance::Equipo(e) => {
            let mut personas: HashMap<i64, PersonaPeriodos> = HashMap::new();
            for fila in pertenencias
                .iter()
                .filter(|p| p.equipo_id == e && p.activo == 1 && p.equipo_actual == Some(e))
            {
                let persona = personas
                    .entry(fila.usuario_id)
                    .or_insert_with(|| PersonaPeriodos {
                        id: fila.usuario_id,
                        nombre: fila.nombre.clone(),
                        periodos_por_equipo: HashMap::new(),
                    });
                if let Some(periodo) = Periodo::de_texto(&fila.desde, fila.hasta.as_deref()) {
                    persona
                        .periodos_por_equipo
                        .entry(e)
                        .or_default()
                        .push(periodo);
                }
            }
            let mut lista: Vec<PersonaPeriodos> = personas.into_values().collect();
            lista.sort_by_key(|p| p.id);
            lista
        }
    }
}

/// `periodo`: cargado del rango pedido; `para_rachas`: cargado de [hoy − 365, hoy];
/// `personas_del_alcance`: quiénes salen en "por persona" (ver [`personas_del_alcance`]).
/// Usa del filtro solo el rango y la categoría (decisión 5).
///
/// El total, la categoría y los tramos cuentan cada serie una vez. "Por persona" suma a cada
/// persona del alcance lo suyo de cada serie (ver [`de_cada_persona`]), así que la suma por
/// persona no tiene por qué dar el total.
///
/// De una serie que una ausencia afecta, lo pausado no cuenta y cada fecha cubierta cuenta una
/// vez en el total y, en "por persona", solo en `como_suplente` de la suplente (si está en el
/// alcance), aunque no lleve ninguna serie suya.
pub fn estadisticas(
    periodo: &Cargado,
    para_rachas: &Cargado,
    personas_del_alcance: &[PersonaPeriodos],
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
) -> Estadisticas {
    // Las mismas ocurrencias visibles que las filas de seguimiento, agrupadas por serie.
    // Por partes: lo de la titular y lo de cada suplente van aparte.
    let (por_serie, mut descartadas): (Vec<(&FilaSerie, &ACargo, Parte, Vec<Ocurrencia>)>, _) =
        recorrer(periodo, filtros, hoy, zona, |serie, _, parte, lista| {
            Ok(vec![(serie, serie.a_cargo()?, parte, lista)])
        });
    let semanas = tramos(filtros.desde, filtros.hasta, lunes_siguiente);
    let meses = tramos(filtros.desde, filtros.hasta, primero_del_mes_siguiente);
    let mut cubetas_semana = vec![Vec::new(); semanas.len()];
    let mut cubetas_mes = vec![Vec::new(); meses.len()];
    let mut total = Resumen::default();
    let mut personas: HashMap<i64, GrupoPersona> = HashMap::new();
    let mut categorias: HashMap<Option<i64>, Grupo> = HashMap::new();
    for (serie, a_cargo, parte, lista) in por_serie {
        if lista.is_empty() {
            continue;
        }
        let resumen = Resumen::de(&lista, hoy);
        total.sumar(&resumen);
        let grupo = |persona: &PersonaPeriodos| GrupoPersona {
            id: Some(persona.id),
            nombre: persona.nombre.clone(),
            color: None,
            resumen: Resumen::default(),
            como_suplente: None,
        };
        if let Parte::Suplente(suplente) = parte {
            if let Some(persona) = personas_del_alcance.iter().find(|p| p.id == suplente) {
                personas
                    .entry(persona.id)
                    .or_insert_with(|| grupo(persona))
                    .como_suplente
                    .get_or_insert_with(Resumen::default)
                    .sumar(&resumen);
            }
        } else {
            for (persona, suyo) in
                de_cada_persona(a_cargo, personas_del_alcance, &lista, &resumen, hoy)
            {
                personas
                    .entry(persona.id)
                    .or_insert_with(|| grupo(persona))
                    .resumen
                    .sumar(&suyo);
            }
        }
        let categoria = serie.categoria();
        categorias
            .entry(categoria.as_ref().map(|c| c.id))
            .or_insert_with(|| Grupo {
                id: categoria.as_ref().map(|c| c.id),
                nombre: categoria
                    .as_ref()
                    .map_or_else(|| SIN_CATEGORIA.to_string(), |c| c.nombre.clone()),
                color: categoria.as_ref().map(|c| c.color.clone()),
                resumen: Resumen::default(),
            })
            .resumen
            .sumar(&resumen);
        for ocurrencia in lista {
            meter(&mut cubetas_semana, &semanas, ocurrencia.clone());
            meter(&mut cubetas_mes, &meses, ocurrencia);
        }
    }
    let mut por_persona: Vec<GrupoPersona> = personas.into_values().collect();
    por_persona.sort_by_cached_key(|g| (normalizar(&g.nombre), g.nombre.clone(), g.id));
    let mut por_categoria: Vec<Grupo> = categorias.into_values().collect();
    por_categoria.sort_by_cached_key(|g| {
        (
            g.id.is_none(),
            normalizar(&g.nombre),
            g.nombre.clone(),
            g.id,
        )
    });
    let (rachas, descartadas_rachas) = rachas(para_rachas, filtros, hoy, zona);
    juntar_descartadas(&mut descartadas, descartadas_rachas);
    Estadisticas {
        desde: filtros.desde,
        hasta: filtros.hasta,
        hoy,
        total,
        por_semana: resumir(semanas, cubetas_semana, hoy),
        por_mes: resumir(meses, cubetas_mes, hoy),
        por_persona,
        por_categoria,
        rachas,
        descartadas,
    }
}

/// Lo que suma una serie (o lo de la titular, si una ausencia la afecta) a cada persona del
/// alcance; `resumen` es el de toda `lista`.
///
/// - A cargo de personas: el resumen entero a cada responsable que esté en el alcance.
/// - Del equipo entero: a cada persona, el de las ocurrencias cuya fecha original cae en sus
///   periodos en ese equipo; si no le queda ninguna, nada.
fn de_cada_persona<'a>(
    a_cargo: &ACargo,
    personas_del_alcance: &'a [PersonaPeriodos],
    lista: &[Ocurrencia],
    resumen: &Resumen,
    hoy: NaiveDate,
) -> Vec<(&'a PersonaPeriodos, Resumen)> {
    match a_cargo {
        ACargo::Personas(responsables) => personas_del_alcance
            .iter()
            .filter(|p| responsables.iter().any(|r| r.id == p.id))
            .map(|p| (p, resumen.clone()))
            .collect(),
        ACargo::Equipo { id: equipo, .. } => personas_del_alcance
            .iter()
            .filter_map(|p| {
                let periodos = p.periodos_por_equipo.get(equipo)?;
                let suyas: Vec<Ocurrencia> = lista
                    .iter()
                    .filter(|o| contiene(periodos, o.fecha_original))
                    .cloned()
                    .collect();
                (!suyas.is_empty()).then(|| (p, Resumen::de(&suyas, hoy)))
            })
            .collect(),
    }
}

/// Agrega a `lista` las descartadas de `otras` cuyo id todavía no está.
pub(super) fn juntar_descartadas(lista: &mut Vec<(i64, String)>, otras: Vec<(i64, String)>) {
    for (id, motivo) in otras {
        if !lista.iter().any(|(ya, _)| *ya == id) {
            lista.push((id, motivo));
        }
    }
}

/// Tramos consecutivos `(desde, hasta)` que cubren `[desde, hasta]`; `siguiente` da el primer
/// día del tramo que sigue al que contiene una fecha (`None` si no cabe en el calendario).
fn tramos(
    desde: NaiveDate,
    hasta: NaiveDate,
    siguiente: fn(NaiveDate) -> Option<NaiveDate>,
) -> Vec<(NaiveDate, NaiveDate)> {
    let mut lista = Vec::new();
    let mut inicio = desde;
    while inicio <= hasta {
        match siguiente(inicio) {
            Some(proximo) => {
                let fin = proximo.pred_opt().unwrap_or(proximo).min(hasta);
                lista.push((inicio, fin));
                inicio = proximo;
            }
            None => {
                lista.push((inicio, hasta));
                break;
            }
        }
    }
    lista
}

/// El lunes de la semana siguiente a `fecha`.
fn lunes_siguiente(fecha: NaiveDate) -> Option<NaiveDate> {
    let resto = 7 - u64::from(fecha.weekday().num_days_from_monday());
    fecha.checked_add_days(Days::new(resto))
}

/// El día 1 del mes siguiente a `fecha`.
fn primero_del_mes_siguiente(fecha: NaiveDate) -> Option<NaiveDate> {
    fecha.with_day(1)?.checked_add_months(Months::new(1))
}

/// Pone la ocurrencia en la cubeta del tramo que contiene su fecha efectiva.
fn meter(
    cubetas: &mut [Vec<Ocurrencia>],
    tramos: &[(NaiveDate, NaiveDate)],
    ocurrencia: Ocurrencia,
) {
    let i = tramos.partition_point(|(_, hasta)| *hasta < ocurrencia.fecha_efectiva);
    if let Some(cubeta) = cubetas.get_mut(i) {
        cubeta.push(ocurrencia);
    }
}

/// Un `Tramo` por tramo, con el resumen de su cubeta (vacía si no tuvo ocurrencias).
fn resumir(
    tramos: Vec<(NaiveDate, NaiveDate)>,
    cubetas: Vec<Vec<Ocurrencia>>,
    hoy: NaiveDate,
) -> Vec<Tramo> {
    tramos
        .into_iter()
        .zip(cubetas)
        .map(|((desde, hasta), cubeta)| Tramo {
            desde,
            hasta,
            resumen: Resumen::de(&cubeta, hoy),
        })
        .collect()
}

/// Rachas de las series diarias de intervalo 1 no eliminadas que pasan el filtro de categoría, con `dias > 0`,
/// de mayor a menor (empate por título) y hasta `RACHAS_MAXIMAS`, mirando hasta
/// `DIAS_RACHA_MAXIMOS` días atrás. Una serie con datos inválidos se descarta y queda en la
/// segunda lista (id y motivo).
///
/// De una serie que una ausencia afecta, la racha es la de la titular: lo pausado y lo cubierto
/// no la cortan ni la alargan. Sale solo si el alcance ve lo de la titular.
fn rachas(
    cargado: &Cargado,
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
) -> (Vec<Racha>, Vec<(i64, String)>) {
    let limite = hoy
        .checked_sub_days(Days::new(DIAS_RACHA_MAXIMOS.unsigned_abs() - 1))
        .unwrap_or(NaiveDate::MIN);
    let indice = Indice::de(cargado);
    let mut descartadas = Vec::new();
    let mut lista: Vec<Racha> = cargado
        .series
        .iter()
        .filter(|serie| !serie.eliminada() && pasa_categoria(serie, filtros.categoria))
        .filter_map(|serie| {
            let parte = if indice.cobertura.titular(serie.id).is_some() {
                Parte::Titular
            } else {
                Parte::Toda
            };
            if !parte.la_ve(cargado.alcance, serie) {
                return None;
            }
            let preparada = match Preparada::de_lectura(serie, &indice, parte, hoy, zona) {
                Ok(preparada) => preparada,
                Err(error) => {
                    descartadas.push((serie.id, format!("{error:?}")));
                    return None;
                }
            };
            // Solo las de todos los días: la pantalla cuenta la racha en días seguidos.
            if !matches!(preparada.serie.regla, Regla::Diaria { intervalo: 1 }) {
                return None;
            }
            let responsable_nombre = match serie.a_cargo() {
                Ok(a_cargo) => a_cargo.texto(),
                Err(error) => {
                    descartadas.push((serie.id, format!("{error:?}")));
                    return None;
                }
            };
            let (dias, tope) = racha_hasta(&preparada.serie, &preparada.registros, hoy, limite);
            (dias > 0).then(|| Racha {
                serie_id: serie.id,
                titulo: serie.titulo.clone(),
                responsable_nombre,
                dias,
                tope,
            })
        })
        .collect();
    lista.sort_by_cached_key(|r| {
        (
            std::cmp::Reverse(r.dias),
            normalizar(&r.titulo),
            r.titulo.clone(),
            r.serie_id,
        )
    });
    lista.truncate(RACHAS_MAXIMAS);
    (lista, descartadas)
}
