//! Utilidades compartidas por las pruebas del motor de recurrencia.

use super::generar::generadas;
use super::habiles::{Festivo, Festivos, SiNoHabil};
use super::regla::Regla;
use super::serie::{Resueltas, Serie};
use chrono::NaiveDate;
use std::sync::Arc;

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
        si_no_habil: SiNoHabil::Igual,
        festivos: Arc::default(),
        resueltas: Arc::default(),
    }
}

/// Las fechas que tocan en [desde, hasta], sin sus originales.
pub(crate) fn fechas(serie: &Serie, desde: NaiveDate, hasta: NaiveDate) -> Vec<NaiveDate> {
    generadas(serie, desde, hasta)
        .into_iter()
        .map(|g| g.toca)
        .collect()
}

/// Festivos de esos días, agregados el 1 de diciembre de 2026.
pub(crate) fn festivos(dias: &[&str]) -> Arc<Festivos> {
    let lista = dias.iter().map(|dia| Festivo {
        fecha: f(dia),
        nombre: format!("Festivo {dia}"),
        agregado_el: f("2026-12-01"),
    });
    Arc::new(Festivos::de(lista.collect()))
}

/// Las fechas resueltas de (original, día en que tocaba).
pub(crate) fn resueltas(dias: &[(&str, &str)]) -> Arc<Resueltas> {
    Arc::new(Resueltas::de(dias.iter().map(|(o, d)| (f(o), f(d)))))
}

/// Los de apoyo: lunes 1 de febrero, lunes 15 de marzo, sábado 1 de mayo y jueves 16 de
/// septiembre de 2027.
pub(crate) fn de_apoyo() -> Arc<Festivos> {
    festivos(&["2027-02-01", "2027-03-15", "2027-05-01", "2027-09-16"])
}
