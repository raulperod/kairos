//! Motor de recurrencia: Rust puro, sin dependencias de Workers ni de D1.

pub mod corte;
pub mod cumplimiento;
pub mod generar;
pub mod habiles;
pub mod hoy;
pub mod ocurrencia;
pub mod regla;
pub mod serie;

#[cfg(test)]
pub(crate) mod util_pruebas;

pub use corte::{LimitesDeCorte, cortar, inicio_con_otra_regla, limites_de_corte};
pub use cumplimiento::{Cumplimiento, cumplimiento, porcentaje, racha, racha_hasta};
pub use generar::{FechaGenerada, fecha_que_toca, generadas, proximas, saltadas, toca_sin_pausas};
pub use habiles::{
    Festivo, Festivos, MotivoNoQuitar, SiNoHabil, TOPE_DIAS, motivo, obligatorios, se_puede_quitar,
};
pub use hoy::{Atraso, VENTANA_ARRASTRE_DIAS, VistaHoy, para_hoy, racha_actual};
pub use ocurrencia::{Estado, Ocurrencia, Registro, Situacion, la_que_toca, ocurrencias};
pub use regla::{CamposRegla, DiasSemana, ErrorRegla, PLAZO_MAXIMO, Posicion, Regla, plazo_maximo};
pub use serie::{ErrorPlazo, Pausa, Resueltas, Serie};
