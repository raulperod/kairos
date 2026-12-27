//! Tabla `festivos` (solo wasm32): la lista completa, para el motor de recurrencia, y sus
//! escrituras.
//!
//! Para el motor va siempre en el mismo lote que carga las series: ninguna ruta la pide por serie.
//! Sola ([`todos`]) la piden la vista previa, que no carga ninguna, y las rutas de festivos.

use super::auditoria::{self, Registro};
use super::{entero, error_bd, filas_cambiadas, lote, sentencia as preparar, texto};
use crate::actividades::cuerpo::fecha_estricta;
use crate::entrada::validacion;
use crate::error::{ErrorApi, Resultado};
use crate::festivos::{FestivoVisto, ya_es_festivo};
use crate::recurrencia::{Festivo, Festivos};
use chrono::NaiveDate;
use std::collections::HashMap;
use std::sync::Arc;
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Fila de `festivos` (lo que usa el motor).
#[derive(serde::Deserialize)]
struct Fila {
    fecha: String,
    nombre: String,
    agregado_el: String,
}

/// La consulta de todos los festivos, para meterla en un lote y leerla con [`leer`].
pub(super) fn sentencia(bd: &D1Database) -> Resultado<D1PreparedStatement> {
    preparar(bd, "SELECT fecha, nombre, agregado_el FROM festivos", &[])
}

/// Todos los festivos, con una sola consulta.
pub async fn todos(bd: &D1Database) -> Resultado<Arc<Festivos>> {
    leer(&sentencia(bd)?.all().await.map_err(error_bd)?)
}

/// La lista que da [`sentencia`]; una fecha ilegible es `Interno`.
pub(super) fn leer(resultado: &D1Result) -> Resultado<Arc<Festivos>> {
    let filas: Vec<Fila> = resultado.results().map_err(error_bd)?;
    let lista = filas
        .into_iter()
        .map(|fila| {
            let ilegible = || ErrorApi::Interno(format!("festivo {}: fecha ilegible", fila.fecha));
            Ok(Festivo {
                fecha: fecha_estricta(&fila.fecha).ok_or_else(ilegible)?,
                agregado_el: fecha_estricta(&fila.agregado_el).ok_or_else(ilegible)?,
                nombre: fila.nombre,
            })
        })
        .collect::<Resultado<Vec<_>>>()?;
    Ok(Arc::new(Festivos::de(lista)))
}

/// Todos los festivos y el nombre de quien agregó cada uno, con una sola consulta.
pub async fn con_autor(bd: &D1Database) -> Resultado<(Arc<Festivos>, HashMap<NaiveDate, String>)> {
    #[derive(serde::Deserialize)]
    struct Autor {
        fecha: String,
        agregado_por_nombre: String,
    }
    let resultado = preparar(
        bd,
        "SELECT f.fecha, f.nombre, f.agregado_el, u.nombre AS agregado_por_nombre \
         FROM festivos f JOIN usuarios u ON u.id = f.agregado_por",
        &[],
    )?
    .all()
    .await
    .map_err(error_bd)?;
    let autores: Vec<Autor> = resultado.results().map_err(error_bd)?;
    let autores = autores
        .into_iter()
        .filter_map(|a| Some((fecha_estricta(&a.fecha)?, a.agregado_por_nombre)))
        .collect();
    Ok((leer(&resultado)?, autores))
}

/// Inserta todos (o ninguno) con su fila de auditoría (`registros`, uno por festivo y en el mismo
/// orden). Si otra alta tomó una de las fechas entre la validación y el lote, el 422 de repetida.
pub async fn agregar(
    bd: &D1Database,
    nuevos: &[FestivoVisto],
    agregado_el: NaiveDate,
    agregado_por: i64,
    registros: &[Registro<'_>],
) -> Resultado<()> {
    let mut sentencias = Vec::with_capacity(nuevos.len() * 2);
    for (festivo, registro) in nuevos.iter().zip(registros) {
        sentencias.push(preparar(
            bd,
            "INSERT INTO festivos (fecha, nombre, agregado_el, agregado_por) VALUES (?, ?, ?, ?)",
            &[
                texto(&festivo.fecha.to_string()),
                texto(&festivo.nombre),
                texto(&agregado_el.to_string()),
                entero(agregado_por),
            ],
        )?);
        sentencias.push(auditoria::sentencia(bd, registro, None)?);
    }
    let Err(error) = lote(bd, sentencias).await else {
        return Ok(());
    };
    let guardados = todos(bd).await?;
    match nuevos.iter().find(|f| guardados.en(f.fecha).is_some()) {
        Some(repetido) => Err(validacion(&ya_es_festivo(repetido.fecha), "fecha")),
        None => Err(error),
    }
}

/// Cambia el nombre; `None` si ya no existe. El detalle de la auditoría (`fecha`, `nombre` y
/// `antes`) sale de la fila, en el mismo lote y antes del cambio; con el mismo nombre no hay fila
/// de auditoría.
pub async fn renombrar(
    bd: &D1Database,
    fecha: NaiveDate,
    nombre: &str,
    registro: &Registro<'_>,
) -> Resultado<Option<FestivoVisto>> {
    #[derive(serde::Deserialize)]
    struct Cambiado {
        nombre: String,
    }
    let dia = fecha.to_string();
    let sentencias = vec![
        auditoria::sentencia_si_con(
            bd,
            registro,
            "NULL",
            "(SELECT json_object('fecha', fecha, 'nombre', ?7, 'antes', nombre) \
              FROM festivos WHERE fecha = ?6)",
            "EXISTS (SELECT 1 FROM festivos WHERE fecha = ?6 AND nombre <> ?7)",
            &[texto(&dia), texto(nombre)],
        )?,
        preparar(
            bd,
            "UPDATE festivos SET nombre = ? WHERE fecha = ? RETURNING nombre",
            &[texto(nombre), texto(&dia)],
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let filas: Vec<Cambiado> = ultimo(&resultados)?.results().map_err(error_bd)?;
    Ok(filas.into_iter().next().map(|f| FestivoVisto {
        fecha,
        nombre: f.nombre,
    }))
}

/// Borra el festivo si sigue siendo posterior a `hoy`; `false` si no borró nada. La auditoría va
/// en el mismo lote, con la misma condición.
pub async fn quitar(
    bd: &D1Database,
    fecha: NaiveDate,
    hoy: NaiveDate,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let (dia, hoy) = (fecha.to_string(), hoy.to_string());
    let sentencias = vec![
        auditoria::sentencia_si_con(
            bd,
            registro,
            "NULL",
            "(SELECT json_object('fecha', fecha, 'nombre', nombre) FROM festivos WHERE fecha = ?6)",
            "EXISTS (SELECT 1 FROM festivos WHERE fecha = ?6 AND fecha > ?7)",
            &[texto(&dia), texto(&hoy)],
        )?,
        preparar(
            bd,
            "DELETE FROM festivos WHERE fecha = ? AND fecha > ?",
            &[texto(&dia), texto(&hoy)],
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    Ok(filas_cambiadas(ultimo(&resultados)?)? == 1)
}

/// El resultado de la escritura, la última sentencia del lote.
fn ultimo(resultados: &[D1Result]) -> Resultado<&D1Result> {
    resultados
        .last()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))
}
