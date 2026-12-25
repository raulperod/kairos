//! Cumplimiento de un equipo para el MCP (`GET /api/mcp/cumplimiento`): solo cifras.
//!
//! Es la única lectura del MCP con datos de otras personas, y se limita a nombres y conteos: sin
//! títulos de actividades, rachas, categorías, comentarios ni motivos. Las cifras salen de las
//! mismas [`Estadisticas`] que Seguimiento.

use super::estadisticas::{Estadisticas, Resumen};
use super::filtros::{DIAS_MAXIMOS_SEGUIMIENTO, normalizar};
use crate::permisos::Rol;
use chrono::{Datelike, Days, NaiveDate};
use serde::Serialize;

/// Días del periodo como máximo, contando ambos extremos: los mismos que Seguimiento.
pub const DIAS_MAXIMOS_CUMPLIMIENTO: i64 = DIAS_MAXIMOS_SEGUIMIENTO;
/// 422 con `hasta` y sin `desde`.
pub const MENSAJE_SIN_DESDE: &str = "Indica también desde.";
/// 422 con `desde` posterior a `hasta`.
pub const MENSAJE_INVERTIDO: &str = "La fecha desde es posterior a hasta.";
/// 422 con solo `desde`, posterior a hoy.
pub const MENSAJE_DESDE_FUTURA: &str = "La fecha desde no puede ser posterior a hoy.";
/// 422 con un periodo de más de [`DIAS_MAXIMOS_CUMPLIMIENTO`] días.
pub const MENSAJE_LARGO: &str = "El periodo puede ser de 366 días como máximo.";
/// 404 de un equipo que no existe o que el jefe no puede ver (el mismo mensaje para ambos).
pub const MENSAJE_NO_EXISTE: &str = "Ese equipo no existe";
/// 403 de un miembro.
pub const MENSAJE_SOLO_JEFES: &str =
    "Solo jefes de equipo y la administración pueden ver el cumplimiento de un equipo.";

/// Un equipo, sin más datos.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct EquipoBreve {
    pub id: i64,
    pub nombre: String,
}

/// Lo de una persona: su nombre y sus cifras.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PersonaCumplimiento {
    pub nombre: String,
    /// Lo suyo, sin las fechas que cubrió una suplente.
    pub resumen: Resumen,
    /// Lo que cubrió como suplente; `null` si no cubrió nada.
    pub como_suplente: Option<Resumen>,
}

/// Una semana: su lunes (aunque el periodo empiece después) y sus cifras dentro del periodo.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SemanaCumplimiento {
    pub lunes: NaiveDate,
    pub resumen: Resumen,
}

/// Respuesta de la ruta con un equipo elegido.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Cumplimiento {
    pub equipo: EquipoBreve,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub total: Resumen,
    pub por_persona: Vec<PersonaCumplimiento>,
    pub por_semana: Vec<SemanaCumplimiento>,
}

/// Qué equipo se muestra, o la lista para escoger (solo la administración sin pedido).
#[derive(Debug, Clone, PartialEq)]
pub enum Eleccion {
    Equipo(EquipoBreve),
    Lista(Vec<EquipoBreve>),
}

/// Un periodo que no vale: el mensaje del 422 y el parámetro al que se refiere.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PeriodoInvalido {
    pub mensaje: &'static str,
    pub campo: &'static str,
}

/// Por qué no se puede mostrar el cumplimiento pedido.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCumplimiento {
    /// 404 [`MENSAJE_NO_EXISTE`].
    NoExiste,
    /// 403 [`MENSAJE_SOLO_JEFES`].
    SoloJefes,
}

/// Periodo pedido: por omisión, del lunes de esta semana a hoy; con solo `desde`, hasta hoy.
/// `hoy` es el día local de America/Hermosillo. Error con solo `hasta` (en `desde`), con solo
/// `desde` posterior a hoy (en `desde`), con `desde` posterior a `hasta` (en `hasta`) o con más
/// de [`DIAS_MAXIMOS_CUMPLIMIENTO`] días (en `hasta`, o en `desde` si vino sola).
pub fn periodo(
    desde: Option<NaiveDate>,
    hasta: Option<NaiveDate>,
    hoy: NaiveDate,
) -> Result<(NaiveDate, NaiveDate), PeriodoInvalido> {
    let invalido = |mensaje, campo| Err(PeriodoInvalido { mensaje, campo });
    let (desde, hasta, campo_fin) = match (desde, hasta) {
        (None, None) => (lunes_de(hoy), hoy, "hasta"),
        (Some(desde), None) if desde > hoy => return invalido(MENSAJE_DESDE_FUTURA, "desde"),
        (Some(desde), None) => (desde, hoy, "desde"),
        (None, Some(_)) => return invalido(MENSAJE_SIN_DESDE, "desde"),
        (Some(desde), Some(hasta)) => (desde, hasta, "hasta"),
    };
    if desde > hasta {
        return invalido(MENSAJE_INVERTIDO, "hasta");
    }
    if (hasta - desde).num_days() + 1 > DIAS_MAXIMOS_CUMPLIMIENTO {
        return invalido(MENSAJE_LARGO, campo_fin);
    }
    Ok((desde, hasta))
}

/// El lunes de la semana de `dia`.
fn lunes_de(dia: NaiveDate) -> NaiveDate {
    let atras = u64::from(dia.weekday().num_days_from_monday());
    dia.checked_sub_days(Days::new(atras)).unwrap_or(dia)
}

/// Elige el equipo según el rol. `pedido` es un id o un nombre (sin distinguir mayúsculas,
/// acentos ni espacios; vacío es como no pedir). `equipos` viene ordenado por nombre. Primero
/// el id: si `pedido` es un número y hay un equipo con ese id, es ese, aunque otro se llame
/// así; si no, por nombre, que puede repetirse (`equipos.nombre` no es único).
///
/// - Jefe: su equipo; pedir otro (o uno inexistente) es `NoExiste`, igual que no tener equipo.
/// - Administración: el equipo pedido; si el nombre lo tienen varios, la lista solo de esos;
///   sin pedido, la lista de todos.
/// - Miembro: `SoloJefes`, pida lo que pida.
pub fn elegir_equipo(
    rol: Rol,
    equipo_propio: Option<i64>,
    pedido: Option<&str>,
    equipos: &[EquipoBreve],
) -> Result<Eleccion, ErrorCumplimiento> {
    let pedido = pedido.map(str::trim).filter(|p| !p.is_empty());
    match rol {
        Rol::Miembro => Err(ErrorCumplimiento::SoloJefes),
        Rol::Jefe => {
            let propio = equipo_propio
                .and_then(|id| equipos.iter().find(|e| e.id == id))
                .ok_or(ErrorCumplimiento::NoExiste)?;
            match pedido.map(|p| coincidencias(equipos, p)) {
                None => Ok(Eleccion::Equipo(propio.clone())),
                Some(hallados) if hallados.iter().any(|e| e.id == propio.id) => {
                    Ok(Eleccion::Equipo(propio.clone()))
                }
                Some(_) => Err(ErrorCumplimiento::NoExiste),
            }
        }
        Rol::Admin => match pedido {
            None => Ok(Eleccion::Lista(equipos.to_vec())),
            Some(p) => {
                let mut hallados = coincidencias(equipos, p);
                match hallados.len() {
                    0 => Err(ErrorCumplimiento::NoExiste),
                    1 => Ok(Eleccion::Equipo(hallados.remove(0))),
                    _ => Ok(Eleccion::Lista(hallados)),
                }
            }
        },
    }
}

/// Los equipos que corresponden a `pedido` (ya sin espacios a los lados), en el orden de
/// `equipos`: el del id si `pedido` es el id de alguno; si no, los que se llaman así sin
/// distinguir mayúsculas, acentos ni espacios repetidos (ninguno, uno o varios).
fn coincidencias(equipos: &[EquipoBreve], pedido: &str) -> Vec<EquipoBreve> {
    if let Ok(id) = pedido.parse::<i64>()
        && let Some(equipo) = equipos.iter().find(|e| e.id == id)
    {
        return vec![equipo.clone()];
    }
    let pedido = normalizar(pedido);
    equipos
        .iter()
        .filter(|e| normalizar(&e.nombre) == pedido)
        .cloned()
        .collect()
}

/// Respuesta solo con cifras a partir de las estadísticas del equipo: deja fuera rachas,
/// categorías, meses, ids y colores.
pub fn armar(estadisticas: &Estadisticas, equipo: EquipoBreve) -> Cumplimiento {
    Cumplimiento {
        equipo,
        desde: estadisticas.desde,
        hasta: estadisticas.hasta,
        total: estadisticas.total.clone(),
        por_persona: estadisticas
            .por_persona
            .iter()
            .map(|p| PersonaCumplimiento {
                nombre: p.nombre.clone(),
                resumen: p.resumen.clone(),
                como_suplente: p.como_suplente.clone(),
            })
            .collect(),
        por_semana: estadisticas
            .por_semana
            .iter()
            .map(|t| SemanaCumplimiento {
                lunes: lunes_de(t.desde),
                resumen: t.resumen.clone(),
            })
            .collect(),
    }
}
