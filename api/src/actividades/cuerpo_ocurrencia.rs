//! Cuerpos de `PUT /api/series/:id/ocurrencias/:fecha` y del marcado de una subtarea, ya
//! validados. `null` equivale a que el campo no venga.

use super::cuerpo::{MENSAJE_FECHA, fecha_estricta};
use super::decision::Campo;
use crate::entrada::{
    CONTROL_DE_TEXTO_LARGO, objeto, sin_control_salvo, solo_campos, texto_opcional,
    texto_requerido, validacion,
};
use crate::error::Resultado;
use chrono::NaiveDate;
use serde_json::{Map, Value};

/// Longitud máxima del comentario de una ocurrencia, en caracteres.
pub const COMENTARIO_MAXIMO: usize = 1000;
/// Longitud máxima del motivo al posponer u omitir, en caracteres.
pub const MOTIVO_MAXIMO: usize = 500;

/// Acción sobre una ocurrencia.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Accion {
    Completar,
    Reabrir,
    /// `fecha_nueva` aún sin comparar con hoy ni con la fecha efectiva (eso es de `decidir`).
    Posponer {
        fecha_nueva: NaiveDate,
        motivo: String,
    },
    Omitir {
        motivo: String,
    },
    Comentar,
}

/// Cuerpo de `PUT /api/series/:id/ocurrencias/:fecha`, ya validado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PedidoOcurrencia {
    pub accion: Accion,
    /// Recortado. `Conservar` si no vino (o vino `null`), `Borrar` si vino vacío o solo con
    /// espacios, `Poner` con el texto. Qué hace cada acción con eso lo decide `cambio`.
    pub comentario: Campo<String>,
    /// Versión que el cliente tiene (0 si la ocurrencia no tiene fila).
    pub version: i64,
}

/// Cuerpo del marcado de una subtarea, ya validado.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PedidoSubtarea {
    pub hecha: bool,
    /// Versión que el cliente tiene.
    pub version: i64,
}

/// Cuerpo de `PUT /api/series/:id/ocurrencias/:fecha`.
///
/// Campos admitidos: accion, comentario, version, fecha_nueva, motivo. `fecha_nueva` solo va
/// (y es obligatoria) al posponer; `motivo`, al posponer y al omitir; `comentario`, solo al
/// completar y al comentar (con las demás acciones, 422 en `comentario`).
pub fn pedido_ocurrencia(cuerpo: &Value) -> Resultado<PedidoOcurrencia> {
    let campos = objeto(cuerpo)?;
    solo_campos(
        campos,
        &["accion", "comentario", "version", "fecha_nueva", "motivo"],
    )?;
    let accion = texto_requerido(cuerpo, "accion")?;
    if !["completar", "reabrir", "posponer", "omitir", "comentar"].contains(&accion) {
        return Err(validacion("La acción no es válida", "accion"));
    }
    let version = version(campos)?;
    // Mejor un 422 que descartarlo en silencio: estas acciones no escriben el comentario.
    if matches!(accion, "posponer" | "omitir" | "reabrir")
        && campos.get("comentario").is_some_and(|v| !v.is_null())
    {
        return Err(validacion(
            "El comentario se guarda con la acción comentar",
            "comentario",
        ));
    }
    let comentario = comentario(texto_opcional(cuerpo, "comentario")?)?;
    let fecha_nueva = fecha_nueva(cuerpo, accion == "posponer")?;
    let motivo = motivo(cuerpo, matches!(accion, "posponer" | "omitir"))?;
    let accion = match (accion, fecha_nueva, motivo) {
        ("posponer", Some(fecha_nueva), Some(motivo)) => Accion::Posponer {
            fecha_nueva,
            motivo,
        },
        ("omitir", None, Some(motivo)) => Accion::Omitir { motivo },
        ("completar", None, None) => Accion::Completar,
        ("reabrir", None, None) => Accion::Reabrir,
        ("comentar", None, None) => Accion::Comentar,
        // `fecha_nueva` y `motivo` ya se exigieron (o rechazaron) según la acción.
        _ => return Err(validacion("La acción no es válida", "accion")),
    };
    Ok(PedidoOcurrencia {
        accion,
        comentario,
        version,
    })
}

/// Cuerpo del marcado de una subtarea: `{hecha: bool, version}`.
pub fn pedido_subtarea(cuerpo: &Value) -> Resultado<PedidoSubtarea> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["hecha", "version"])?;
    let hecha = match campos.get("hecha") {
        Some(Value::Bool(hecha)) => *hecha,
        _ => return Err(validacion("Indica verdadero o falso", "hecha")),
    };
    Ok(PedidoSubtarea {
        hecha,
        version: version(campos)?,
    })
}

/// `version`: entero mayor o igual a 0.
fn version(campos: &Map<String, Value>) -> Resultado<i64> {
    match campos.get("version").and_then(Value::as_i64) {
        Some(version) if version >= 0 => Ok(version),
        _ => Err(validacion(
            "La versión debe ser un número entero mayor o igual a 0",
            "version",
        )),
    }
}

/// Comentario recortado: `Conservar` si no vino, `Borrar` si quedó vacío.
fn comentario(valor: Option<&str>) -> Resultado<Campo<String>> {
    match valor.map(str::trim) {
        None => Ok(Campo::Conservar),
        Some("") => Ok(Campo::Borrar),
        Some(texto) if texto.chars().count() > COMENTARIO_MAXIMO => Err(validacion(
            "El comentario no puede tener más de 1000 caracteres",
            "comentario",
        )),
        Some(texto) if !sin_control_salvo(texto, CONTROL_DE_TEXTO_LARGO) => Err(validacion(
            "El comentario no puede tener caracteres de control",
            "comentario",
        )),
        Some(texto) => Ok(Campo::Poner(texto.to_string())),
    }
}

/// `fecha_nueva`: obligatoria y estricta si `se_pide`; si no, no debe venir.
fn fecha_nueva(cuerpo: &Value, se_pide: bool) -> Resultado<Option<NaiveDate>> {
    let campo = "fecha_nueva";
    match (cuerpo.get(campo).filter(|v| !v.is_null()), se_pide) {
        (None, false) => Ok(None),
        (Some(_), false) => Err(validacion(
            "La nueva fecha solo se indica al posponer",
            campo,
        )),
        (None, true) => Err(validacion("Indica la nueva fecha", campo)),
        (Some(valor), true) => valor
            .as_str()
            .and_then(fecha_estricta)
            .map(Some)
            .ok_or_else(|| validacion(MENSAJE_FECHA, campo)),
    }
}

/// `motivo`: obligatorio si `se_pide` (recortado, de 1 a [`MOTIVO_MAXIMO`] caracteres, sin
/// caracteres de control salvo saltos de línea y tabuladores); si no, no debe venir.
fn motivo(cuerpo: &Value, se_pide: bool) -> Resultado<Option<String>> {
    let campo = "motivo";
    let texto = texto_opcional(cuerpo, campo)?;
    if !se_pide {
        return match texto {
            None => Ok(None),
            Some(_) => Err(validacion(
                "El motivo solo se indica al posponer u omitir",
                campo,
            )),
        };
    }
    match texto.map(str::trim) {
        None | Some("") => Err(validacion("Indica el motivo", campo)),
        Some(texto) if texto.chars().count() > MOTIVO_MAXIMO => Err(validacion(
            "El motivo no puede tener más de 500 caracteres",
            campo,
        )),
        Some(texto) if !sin_control_salvo(texto, CONTROL_DE_TEXTO_LARGO) => Err(validacion(
            "El motivo no puede tener caracteres de control",
            campo,
        )),
        Some(texto) => Ok(Some(texto.to_string())),
    }
}
