//! Cómo se escriben los valores, los nombres y los `INSERT` en el SQL del respaldo.

use std::fmt::Write;

use super::Valor;

/// Un nombre de tabla o de columna, entre comillas dobles.
pub fn identificador(nombre: &str) -> String {
    format!("\"{}\"", nombre.replace('"', "\"\""))
}

/// Un texto entre comillas simples; los saltos de línea van tal cual.
fn texto(t: &str) -> String {
    format!("'{}'", t.replace('\'', "''"))
}

fn valor(v: &Valor) -> String {
    match v {
        Valor::Nulo => "NULL".into(),
        Valor::Entero(n) => n.to_string(),
        // `{:?}` conserva el punto decimal (`2.0`), para que siga siendo un decimal al cargarlo.
        Valor::Real(n) if n.is_finite() => format!("{n:?}"),
        Valor::Real(_) => "NULL".into(),
        Valor::Texto(t) => texto(t),
        Valor::Binario(bytes) => {
            let mut hex = String::from("X'");
            for byte in bytes {
                // Escribir en un `String` no falla.
                let _ = write!(hex, "{byte:02x}");
            }
            hex.push('\'');
            hex
        }
    }
}

/// Una sentencia `INSERT` con los nombres de sus columnas.
pub fn insercion(tabla: &str, columnas: &[String], fila: &[Valor]) -> String {
    let columnas: Vec<String> = columnas.iter().map(|c| identificador(c)).collect();
    let valores: Vec<String> = fila.iter().map(valor).collect();
    format!(
        "INSERT INTO {} ({}) VALUES ({});",
        identificador(tabla),
        columnas.join(", "),
        valores.join(", ")
    )
}
