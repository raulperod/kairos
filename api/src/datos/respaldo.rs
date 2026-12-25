//! Lectura de la base para el respaldo y la última descarga (solo wasm32).
//!
//! Nada de lo leído va a la bitácora ni a los registros del Worker: los errores solo nombran la
//! tabla o la columna, nunca un valor.

use super::{error_bd, lote, sentencia, texto};
use crate::error::{ErrorApi, Resultado};
use crate::respaldo::{Lectura, Objeto, Tabla, Valor, identificador, tablas_a_leer, valor_de_json};
use serde::Deserialize;
use serde_json::Value;
use worker::{D1Database, D1Result};

/// Acción de la bitácora con la que queda cada descarga.
pub const ACCION_DESCARGAR: &str = "respaldo.descargar";

/// La descarga más reciente: cuándo y quién.
#[derive(Debug, Deserialize)]
pub struct UltimoRespaldo {
    pub creado_en: String,
    pub por_nombre: String,
}

/// Fila de `sqlite_master`.
#[derive(Deserialize)]
struct FilaObjeto {
    tipo: String,
    nombre: String,
    tabla: String,
    sql: Option<String>,
}

#[derive(Deserialize)]
struct FilaColumna {
    name: String,
}

#[derive(Deserialize)]
struct FilaSecuencia {
    name: String,
    seq: i64,
}

/// Lee todo lo que va en el respaldo. Primero la estructura (`sqlite_master`, en orden de
/// creación); después, en un solo lote (una transacción de D1, una foto de un mismo instante),
/// las columnas y las filas de cada tabla que lleva filas, y los contadores de `sqlite_sequence`.
/// Las columnas salen de `pragma_table_info` para que una tabla vacía también las tenga.
pub async fn leer(bd: &D1Database) -> Resultado<Lectura> {
    let objetos: Vec<Objeto> = sentencia(
        bd,
        "SELECT type AS tipo, name AS nombre, tbl_name AS tabla, sql FROM sqlite_master \
         ORDER BY rowid",
        &[],
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results::<FilaObjeto>()
    .map_err(error_bd)?
    .into_iter()
    .map(|f| Objeto {
        tipo: f.tipo,
        nombre: f.nombre,
        tabla: f.tabla,
        sql: f.sql,
    })
    .collect();

    let nombres = tablas_a_leer(&objetos);
    let con_secuencias = objetos
        .iter()
        .any(|o| o.tipo == "table" && o.nombre == "sqlite_sequence");
    let mut sentencias = Vec::with_capacity(nombres.len() * 2 + 1);
    for nombre in &nombres {
        sentencias.push(sentencia(
            bd,
            "SELECT name FROM pragma_table_info(?1) ORDER BY cid",
            &[texto(nombre)],
        )?);
        sentencias.push(sentencia(
            bd,
            &format!("SELECT * FROM {}", identificador(nombre)),
            &[],
        )?);
    }
    if con_secuencias {
        sentencias.push(sentencia(
            bd,
            "SELECT name, seq FROM sqlite_sequence ORDER BY rowid",
            &[],
        )?);
    }
    let esperados = sentencias.len();
    let resultados = lote(bd, sentencias).await?;
    if resultados.len() != esperados {
        return Err(ErrorApi::Interno(format!(
            "respaldo: el lote devolvió {} resultados de {esperados}",
            resultados.len()
        )));
    }

    let mut resultados = resultados.into_iter();
    let mut tablas = Vec::with_capacity(nombres.len());
    for nombre in nombres {
        let (Some(columnas), Some(filas)) = (resultados.next(), resultados.next()) else {
            return Err(ErrorApi::Interno(format!(
                "respaldo: falta la lectura de {nombre}"
            )));
        };
        tablas.push(tabla(nombre, &columnas, &filas)?);
    }
    let secuencias = match resultados.next() {
        Some(resultado) => resultado
            .results::<FilaSecuencia>()
            .map_err(error_bd)?
            .into_iter()
            .map(|f| (f.name, f.seq))
            .collect(),
        None => Vec::new(),
    };
    Ok(Lectura {
        objetos,
        tablas,
        secuencias,
    })
}

/// Las filas de una tabla en el orden de sus columnas. Una columna que no llegue en una fila es
/// un error: no se entrega un archivo con datos de menos.
fn tabla(nombre: String, columnas: &D1Result, filas: &D1Result) -> Resultado<Tabla> {
    let columnas: Vec<String> = columnas
        .results::<FilaColumna>()
        .map_err(error_bd)?
        .into_iter()
        .map(|c| c.name)
        .collect();
    let filas = filas
        .results::<Value>()
        .map_err(error_bd)?
        .iter()
        .map(|fila| {
            columnas
                .iter()
                .map(|columna| {
                    fila.get(columna).map(valor_de_json).ok_or_else(|| {
                        ErrorApi::Interno(format!("respaldo: falta {nombre}.{columna} en una fila"))
                    })
                })
                .collect::<Resultado<Vec<Valor>>>()
        })
        .collect::<Resultado<Vec<_>>>()?;
    Ok(Tabla {
        nombre,
        columnas,
        filas,
    })
}

/// La entrada `respaldo.descargar` más reciente de la bitácora, con el nombre de quien la hizo.
pub async fn ultimo(bd: &D1Database) -> Resultado<Option<UltimoRespaldo>> {
    sentencia(
        bd,
        "SELECT a.creado_en, COALESCE(u.nombre, '') AS por_nombre \
         FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id \
         WHERE a.accion = ?1 ORDER BY a.id DESC LIMIT 1",
        &[texto(ACCION_DESCARGAR)],
    )?
    .first::<UltimoRespaldo>(None)
    .await
    .map_err(error_bd)
}
