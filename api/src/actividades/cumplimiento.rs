//! Cumplimiento de un equipo para el MCP (`GET /api/mcp/cumplimiento`): solo cifras.
//!
//! Es la única lectura del MCP con datos de otras personas, y se limita a nombres y conteos: sin
//! títulos de actividades, rachas, categorías, comentarios ni motivos. Las cifras salen de las
//! mismas [`Estadisticas`] que Seguimiento.

use super::estadisticas::{Estadisticas, Resumen};
use crate::permisos::Rol;
use chrono::{Datelike, Days, NaiveDate};
use serde::Serialize;

/// Días del periodo como máximo, contando ambos extremos (como Seguimiento).
pub const DIAS_MAXIMOS_CUMPLIMIENTO: i64 = 366;
/// 422 con `hasta` y sin `desde`.
pub const MENSAJE_SIN_DESDE: &str = "Indica también desde.";
/// 422 con `desde` posterior a `hasta`.
pub const MENSAJE_INVERTIDO: &str = "La fecha desde es posterior a hasta.";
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

/// Por qué no se puede mostrar el cumplimiento pedido.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCumplimiento {
    /// 404 [`MENSAJE_NO_EXISTE`].
    NoExiste,
    /// 403 [`MENSAJE_SOLO_JEFES`].
    SoloJefes,
}

/// Periodo pedido: por omisión, del lunes de esta semana a hoy; con solo `desde`, hasta hoy.
/// `hoy` es el día local de America/Hermosillo. Error (el mensaje del 422) con solo `hasta`,
/// con `desde` posterior a `hasta` o con más de [`DIAS_MAXIMOS_CUMPLIMIENTO`] días.
pub fn periodo(
    desde: Option<NaiveDate>,
    hasta: Option<NaiveDate>,
    hoy: NaiveDate,
) -> Result<(NaiveDate, NaiveDate), &'static str> {
    let (desde, hasta) = match (desde, hasta) {
        (None, None) => (lunes_de(hoy), hoy),
        (Some(desde), None) => (desde, hoy),
        (None, Some(_)) => return Err(MENSAJE_SIN_DESDE),
        (Some(desde), Some(hasta)) => (desde, hasta),
    };
    if desde > hasta {
        return Err(MENSAJE_INVERTIDO);
    }
    if (hasta - desde).num_days() + 1 > DIAS_MAXIMOS_CUMPLIMIENTO {
        return Err(MENSAJE_LARGO);
    }
    Ok((desde, hasta))
}

/// El lunes de la semana de `dia`.
fn lunes_de(dia: NaiveDate) -> NaiveDate {
    let atras = u64::from(dia.weekday().num_days_from_monday());
    dia.checked_sub_days(Days::new(atras)).unwrap_or(dia)
}

/// Elige el equipo según el rol. `pedido` es un id o un nombre (sin distinguir mayúsculas ni
/// espacios a los lados; vacío es como no pedir). `equipos` viene ordenado por nombre.
///
/// - Jefe: su equipo; pedir otro (o uno inexistente) es `NoExiste`, igual que no tener equipo.
/// - Administración: el equipo pedido; sin pedido, la lista de todos.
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
            match pedido {
                Some(p) if !coincide(propio, p) => Err(ErrorCumplimiento::NoExiste),
                _ => Ok(Eleccion::Equipo(propio.clone())),
            }
        }
        Rol::Admin => match pedido {
            None => Ok(Eleccion::Lista(equipos.to_vec())),
            Some(p) => equipos
                .iter()
                .find(|e| coincide(e, p))
                .map(|e| Eleccion::Equipo(e.clone()))
                .ok_or(ErrorCumplimiento::NoExiste),
        },
    }
}

/// `true` si `pedido` (ya sin espacios a los lados) es el id del equipo o su nombre sin
/// distinguir mayúsculas.
fn coincide(equipo: &EquipoBreve, pedido: &str) -> bool {
    pedido.parse::<i64>().is_ok_and(|id| id == equipo.id)
        || equipo.nombre.trim().to_lowercase() == pedido.to_lowercase()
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
