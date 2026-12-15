//! Utilidades compartidas por las pruebas del motor de recurrencia.

use super::regla::Regla;
use super::serie::Serie;
use chrono::NaiveDate;

/// Construye una fecha desde `YYYY-MM-DD`; falla (solo en pruebas) si es inválida.
pub(crate) fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

/// Serie sin fin ni pausas, que arrastra pendientes, iniciando en `inicio`.
pub(crate) fn serie(regla: Regla, inicio: &str) -> Serie {
    Serie {
        regla,
        fecha_inicio: f(inicio),
        fecha_fin: None,
        pausas: vec![],
        arrastrar: true,
        plazo_dias: 1,
    }
}
