//! Qué acción vale sobre una ocurrencia según su estado guardado (`decidir`) y qué se escribe
//! en su fila (`cambio`).

use super::cuerpo_ocurrencia::{Accion, PedidoOcurrencia};
use super::filas::{FilaOcurrencia, toca_de};
use crate::entrada::validacion;
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Estado, Serie, fecha_que_toca};
use chrono::{Days, NaiveDate};

/// Cuántos días después de hoy se puede posponer, como mucho.
pub const DIAS_MAXIMOS_POSPONER: u64 = 366;

/// Qué hacer con una columna al escribir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Campo<T> {
    /// Se deja como está (al insertar, `NULL`).
    Conservar,
    Poner(T),
    /// Se deja en `NULL`.
    Borrar,
}

impl<T> Campo<T> {
    /// Lo que va en la columna al insertar o al reemplazar: el valor de `Poner`; si no, `NULL`.
    pub fn valor(self) -> Option<T> {
        match self {
            Campo::Poner(valor) => Some(valor),
            Campo::Conservar | Campo::Borrar => None,
        }
    }

    /// Si al actualizar la columna se deja como está.
    pub fn conserva(&self) -> bool {
        matches!(self, Campo::Conservar)
    }
}

/// Lo que se escribe en la fila de una ocurrencia.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cambio<'a> {
    /// `None`: se conserva (al insertar, `pendiente`).
    pub estado: Option<&'static str>,
    pub comentario: Campo<&'a str>,
    pub fecha_nueva: Campo<NaiveDate>,
    /// La fecha que toca al completar u omitir: desde ahí ya no se recalcula.
    pub fecha_tocaba: Campo<NaiveDate>,
    pub motivo: Campo<&'a str>,
    /// Poner: llena `completada_en` y `completada_por`; Borrar: los deja en NULL.
    pub completada: Campo<()>,
    /// Si la fila puede crearse (con `version` 0).
    pub permite_insertar: bool,
    /// Acción de auditoría.
    pub accion_auditoria: &'static str,
}

/// Valida la acción contra lo guardado, en este orden: la fecha debe generarse o tener fila
/// (si no, 404); la `version` del pedido debe ser la guardada (0 si no hay fila; si no, 409,
/// antes de mirar el estado: otro dispositivo cambió la fila); la acción debe valer desde el
/// estado actual (si no, 422 en `accion`); y al posponer, la fecha nueva debe ir de hoy a
/// [`DIAS_MAXIMOS_POSPONER`] días después, ser distinta de la fecha efectiva actual y, en una
/// pospuesta, del día en que toca (eso es reabrir) (si no, 422 en `fecha_nueva`). Completar por adelantado se permite. Un estado o una `fecha_nueva`
/// guardados que no se pueden leer son `Interno`.
pub fn decidir(
    pedido: &PedidoOcurrencia,
    serie: &Serie,
    fecha_original: NaiveDate,
    existente: Option<&FilaOcurrencia>,
    hoy: NaiveDate,
) -> Resultado<()> {
    use Estado::{Completada, Omitida, Pendiente};
    fecha_y_version(pedido.version, serie, fecha_original, existente)?;
    let estado = existente
        .map(|o| {
            Estado::desde_texto(&o.estado)
                .ok_or_else(|| corrupta(o, &format!("estado {:?}", o.estado)))
        })
        .transpose()?;
    let error = |mensaje: &str| Err(validacion(mensaje, "accion"));
    match (&pedido.accion, estado) {
        (Accion::Completar, Some(Omitida)) => error("Reabre la actividad antes de completarla"),
        (Accion::Reabrir, None | Some(Pendiente)) => {
            error("La actividad no tiene nada que reabrir")
        }
        (Accion::Posponer { .. }, Some(Completada | Omitida)) => {
            error("Reabre la actividad antes de posponerla")
        }
        (Accion::Posponer { fecha_nueva, .. }, _) => {
            let toca = toca_de(serie, fecha_original, existente)?;
            let efectiva = fecha_efectiva(existente, toca)?;
            validar_fecha_nueva(*fecha_nueva, efectiva, hoy)?;
            // Una pospuesta vuelve al día en que toca con "reabrir", no con otro posponer.
            if efectiva != toca && *fecha_nueva == toca {
                return Err(validacion(
                    "Para volver a su fecha original, deshaz el posponer",
                    "fecha_nueva",
                ));
            }
            Ok(())
        }
        (Accion::Omitir { .. }, Some(Completada)) => error("Reabre la actividad antes de omitirla"),
        (Accion::Omitir { .. }, Some(Omitida)) => error("La actividad ya está omitida"),
        (Accion::Completar | Accion::Reabrir | Accion::Omitir { .. } | Accion::Comentar, _) => {
            Ok(())
        }
    }
}

/// Valida el marcado de una subtarea contra lo guardado, como las dos primeras comprobaciones
/// de [`decidir`]: la fecha debe generarse o tener fila (404) y `version` debe ser la guardada
/// (0 si no hay fila; si no, 409). Vale desde cualquier estado.
pub fn decidir_subtarea(
    version: i64,
    serie: &Serie,
    fecha_original: NaiveDate,
    existente: Option<&FilaOcurrencia>,
) -> Resultado<()> {
    fecha_y_version(version, serie, fecha_original, existente)
}

/// La fecha se genera o tiene fila (si no, 404) y `version` es la guardada (si no, 409).
fn fecha_y_version(
    version: i64,
    serie: &Serie,
    fecha_original: NaiveDate,
    existente: Option<&FilaOcurrencia>,
) -> Resultado<()> {
    if existente.is_none() && fecha_que_toca(serie, fecha_original).is_none() {
        return Err(ErrorApi::NoEncontrado);
    }
    if version != existente.map_or(0, |o| o.version) {
        return Err(ErrorApi::Conflicto);
    }
    Ok(())
}

/// `fecha_nueva` de la fila si la tiene; si no, el día en que `toca`.
fn fecha_efectiva(existente: Option<&FilaOcurrencia>, toca: NaiveDate) -> Resultado<NaiveDate> {
    match existente.and_then(|o| o.fecha_nueva.as_deref().map(|t| (o, t))) {
        None => Ok(toca),
        Some((fila, texto)) => {
            super::cuerpo::fecha_estricta(texto).ok_or_else(|| corrupta(fila, "fecha_nueva"))
        }
    }
}

/// De hoy a hoy + [`DIAS_MAXIMOS_POSPONER`] días, y distinta de la fecha efectiva.
fn validar_fecha_nueva(nueva: NaiveDate, efectiva: NaiveDate, hoy: NaiveDate) -> Resultado<()> {
    let campo = "fecha_nueva";
    let limite = hoy
        .checked_add_days(Days::new(DIAS_MAXIMOS_POSPONER))
        .unwrap_or(NaiveDate::MAX);
    if nueva < hoy {
        Err(validacion(
            "La nueva fecha no puede ser anterior a hoy",
            campo,
        ))
    } else if nueva > limite {
        Err(validacion(
            "La nueva fecha no puede ser más de 366 días después de hoy",
            campo,
        ))
    } else if nueva == efectiva {
        Err(validacion(
            "La nueva fecha debe ser distinta de la fecha actual de la actividad",
            campo,
        ))
    } else {
        Ok(())
    }
}

fn corrupta(fila: &FilaOcurrencia, que: &str) -> ErrorApi {
    ErrorApi::Interno(format!(
        "ocurrencia {} de la serie {}: {que}",
        fila.fecha_original, fila.serie_id
    ))
}

impl Campo<String> {
    /// El mismo campo, prestando el texto.
    pub fn como_str(&self) -> Campo<&str> {
        match self {
            Campo::Conservar => Campo::Conservar,
            Campo::Poner(texto) => Campo::Poner(texto),
            Campo::Borrar => Campo::Borrar,
        }
    }
}

/// Lo que se escribe para el pedido, según la fila `existente` (la misma versión que se
/// escribirá: `decidir` ya lo comprobó y la escritura vuelve a exigirlo).
///
/// Completar lo ya completado solo guarda el comentario: se audita `ocurrencia.comentar` y la
/// escritura conserva `completada_en` y `completada_por` (`datos::ocurrencias::escribir`).
///
/// Al completar, un comentario ausente conserva el de la fila (una nota dejada antes con
/// `comentar` no se pierde al marcar) y uno vacío lo borra. Al comentar, ausente o vacío lo
/// borra.
///
/// Completar u omitir guarda en `fecha_tocaba` el día en que `toca` (sin mirar las pausas):
/// desde ahí ya no se recalcula. Reabrir la borra.
pub fn cambio<'a>(
    pedido: &'a PedidoOcurrencia,
    existente: Option<&FilaOcurrencia>,
    toca: NaiveDate,
) -> Cambio<'a> {
    let estado = existente.and_then(|o| Estado::desde_texto(&o.estado));
    let comentario = pedido.comentario.como_str();
    // Lo que no cambia ninguna acción por omisión.
    let base = Cambio {
        estado: None,
        comentario: Campo::Conservar,
        fecha_nueva: Campo::Conservar,
        fecha_tocaba: Campo::Conservar,
        motivo: Campo::Conservar,
        completada: Campo::Conservar,
        permite_insertar: true,
        accion_auditoria: "ocurrencia.comentar",
    };
    match (&pedido.accion, estado) {
        (Accion::Completar, _) => Cambio {
            estado: Some(Estado::Completada.como_texto()),
            comentario,
            completada: Campo::Poner(()),
            fecha_tocaba: if estado == Some(Estado::Completada) {
                Campo::Conservar
            } else {
                Campo::Poner(toca)
            },
            accion_auditoria: if estado == Some(Estado::Completada) {
                "ocurrencia.comentar"
            } else {
                "ocurrencia.completar"
            },
            ..base
        },
        // Reabrir nunca toca el comentario: es una nota que solo cambia con `comentar`.
        (Accion::Reabrir, Some(Estado::Pospuesta)) => Cambio {
            estado: Some(Estado::Pendiente.como_texto()),
            comentario: Campo::Conservar,
            fecha_nueva: Campo::Borrar,
            fecha_tocaba: Campo::Borrar,
            motivo: Campo::Borrar,
            completada: Campo::Borrar,
            permite_insertar: false,
            accion_auditoria: "ocurrencia.reabrir",
        },
        // Completada u omitida: vuelve a pospuesta si tiene `fecha_nueva` (y conserva su
        // motivo: una pospuesta siempre lo tiene); si no, a pendiente, y una omitida pierde el
        // motivo de omitir.
        (Accion::Reabrir, _) => {
            let pospuesta = existente.is_some_and(|o| o.fecha_nueva.is_some());
            Cambio {
                estado: Some(if pospuesta {
                    Estado::Pospuesta.como_texto()
                } else {
                    Estado::Pendiente.como_texto()
                }),
                motivo: if estado == Some(Estado::Omitida) && !pospuesta {
                    Campo::Borrar
                } else {
                    Campo::Conservar
                },
                fecha_tocaba: Campo::Borrar,
                completada: Campo::Borrar,
                permite_insertar: false,
                accion_auditoria: "ocurrencia.reabrir",
                ..base
            }
        }
        (
            Accion::Posponer {
                fecha_nueva,
                motivo,
            },
            _,
        ) => Cambio {
            estado: Some(Estado::Pospuesta.como_texto()),
            fecha_nueva: Campo::Poner(*fecha_nueva),
            motivo: Campo::Poner(motivo),
            accion_auditoria: "ocurrencia.posponer",
            ..base
        },
        (Accion::Omitir { motivo }, _) => Cambio {
            estado: Some(Estado::Omitida.como_texto()),
            fecha_tocaba: Campo::Poner(toca),
            motivo: Campo::Poner(motivo),
            accion_auditoria: "ocurrencia.omitir",
            ..base
        },
        (Accion::Comentar, _) => Cambio {
            comentario: match comentario {
                Campo::Conservar => Campo::Borrar,
                otro => otro,
            },
            ..base
        },
    }
}
