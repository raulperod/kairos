//! El respaldo de la base: un archivo SQL que carga una D1 nueva o SQLite.
//!
//! Aquí solo se escribe el texto a partir de lo ya leído; no sabe de D1 ni de HTTP.

mod sql;

use chrono::{NaiveDate, NaiveDateTime, Timelike};
use serde::Serialize;
use serde_json::Value;

#[cfg(test)]
mod pruebas;

/// Tablas cuyas filas caducan solas y no sirven en otra base: solo va su estructura.
pub const TABLAS_SIN_FILAS: [&str; 4] = [
    "sesiones",
    "solicitudes_mcp",
    "limites_mcp",
    "avisos_enviados",
];

/// Un valor de una columna, como lo guarda SQLite.
#[derive(Debug, Clone, PartialEq)]
pub enum Valor {
    Nulo,
    Entero(i64),
    Real(f64),
    Texto(String),
    Binario(Vec<u8>),
}

/// Una fila de `sqlite_master`; se reciben en orden de `rowid`.
pub struct Objeto {
    pub tipo: String,
    pub nombre: String,
    pub tabla: String,
    /// Nulo en los índices automáticos.
    pub sql: Option<String>,
}

/// Las filas leídas de una tabla.
pub struct Tabla {
    pub nombre: String,
    pub columnas: Vec<String>,
    pub filas: Vec<Vec<Valor>>,
}

/// Todo lo leído de la base para armar el respaldo.
pub struct Lectura {
    pub objetos: Vec<Objeto>,
    pub tablas: Vec<Tabla>,
    /// Los contadores de `sqlite_sequence`: tabla y último id.
    pub secuencias: Vec<(String, i64)>,
}

/// El archivo armado.
pub struct Respaldo {
    pub texto: String,
    /// Filas de tablas, sin contar las de `sqlite_sequence`.
    pub filas: u64,
}

/// Lo que le falta a la administración en cuanto a respaldos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Atraso {
    Nunca,
    Vencido,
}

/// Convierte un valor como llega de D1. Un arreglo de bytes es un dato binario.
pub fn valor_de_json(v: &Value) -> Valor {
    match v {
        Value::Null => Valor::Nulo,
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(entero), _) => Valor::Entero(entero),
            (None, Some(real)) => Valor::Real(real),
            (None, None) => Valor::Texto(n.to_string()),
        },
        Value::String(t) => Valor::Texto(t.clone()),
        Value::Array(elementos) => {
            let bytes: Option<Vec<u8>> = elementos
                .iter()
                .map(|e| e.as_u64().and_then(|n| u8::try_from(n).ok()))
                .collect();
            bytes.map_or_else(|| Valor::Texto(v.to_string()), Valor::Binario)
        }
        otro => Valor::Texto(otro.to_string()),
    }
}

/// Las tablas de SQLite y de Cloudflare no son de Kairos.
fn es_interna(nombre: &str) -> bool {
    nombre.starts_with("sqlite_") || nombre.starts_with("_cf_")
}

fn lleva_filas(nombre: &str) -> bool {
    !es_interna(nombre) && !TABLAS_SIN_FILAS.contains(&nombre)
}

/// Las tablas cuyas filas hay que leer.
pub fn tablas_a_leer(objetos: &[Objeto]) -> Vec<String> {
    objetos
        .iter()
        .filter(|o| o.tipo == "table" && lleva_filas(&o.nombre))
        .map(|o| o.nombre.clone())
        .collect()
}

/// Escribe el archivo: tablas, filas, índices, disparadores, vistas y contadores.
/// `generado` es la hora local de Hermosillo.
pub fn armar(
    lectura: &Lectura,
    generado: NaiveDateTime,
    ultima_migracion: Option<&str>,
) -> Respaldo {
    let mut lineas = vec![
        "-- Respaldo de Kairos".to_string(),
        format!(
            "-- Generado: {} {:02}:{:02} (America/Hermosillo)",
            generado.date(),
            generado.hour(),
            generado.minute()
        ),
        format!(
            "-- Última migración: {}",
            ultima_migracion.unwrap_or("ninguna")
        ),
        "-- Trae los pendientes y los datos de acceso de todas las cuentas. \
         Guárdalo como guardarías una contraseña y no lo compartas."
            .to_string(),
        "-- Para restaurarlo, sigue la sección «Respaldo y mudanza» del README.".to_string(),
        "PRAGMA defer_foreign_keys=TRUE;".to_string(),
    ];

    // Primero las tablas; lo demás va después de las filas, para que no se dispare al cargarlas.
    let (tablas, resto): (Vec<&Objeto>, Vec<&Objeto>) = lectura
        .objetos
        .iter()
        .filter(|o| !es_interna(&o.nombre) && !es_interna(&o.tabla))
        .partition(|o| o.tipo == "table");
    let sentencia = |o: &&Objeto| o.sql.as_ref().map(|s| format!("{s};"));

    lineas.extend(tablas.iter().filter_map(sentencia));
    let mut filas = 0;
    for tabla in lectura.tablas.iter().filter(|t| lleva_filas(&t.nombre)) {
        for fila in &tabla.filas {
            lineas.push(sql::insercion(&tabla.nombre, &tabla.columnas, fila));
            filas += 1;
        }
    }
    lineas.extend(resto.iter().filter_map(sentencia));

    if !lectura.secuencias.is_empty() {
        // Cargar las filas ya dejó un contador por tabla, y `sqlite_sequence` no tiene llave: sin
        // borrarlo quedarían dos y SQLite haría caso al primero, con lo que reutilizaría ids.
        lineas.push(format!(
            "DELETE FROM {};",
            sql::identificador("sqlite_sequence")
        ));
        let columnas = ["name".to_string(), "seq".to_string()];
        for (nombre, seq) in &lectura.secuencias {
            let fila = [Valor::Texto(nombre.clone()), Valor::Entero(*seq)];
            lineas.push(sql::insercion("sqlite_sequence", &columnas, &fila));
        }
    }

    let mut texto = lineas.join("\n");
    texto.push('\n');
    Respaldo { texto, filas }
}

/// Nombre del archivo que baja el navegador, con el día local.
pub fn nombre_de_archivo(dia: NaiveDate) -> String {
    format!("kairos-respaldo-{dia}.sql")
}

/// `None` si hay un respaldo de los últimos 30 días.
pub fn atraso(ultimo: Option<NaiveDate>, hoy: NaiveDate) -> Option<Atraso> {
    match ultimo {
        None => Some(Atraso::Nunca),
        Some(ultimo) if (hoy - ultimo).num_days() > 30 => Some(Atraso::Vencido),
        Some(_) => None,
    }
}
