//! Correos de los avisos: plantillas puras (HTML y texto plano) y el cliente de Resend.

pub mod plantillas;
pub mod resend;

pub use plantillas::{
    Correo, asignacion, decision_ausencia, escapar, previo, prueba, resumen, semanal,
    solicitud_ausencia, suplencia,
};

#[cfg(test)]
mod pruebas_plantillas;
