//! Kairos: backend.

pub mod actividades;
pub mod auth;
pub mod ausencias;
pub mod avisos;
pub mod bitacora;
pub mod categorias;
pub mod correo;
pub mod cuentas;
pub mod entrada;
pub mod error;
pub mod festivos;
pub mod permisos;
pub mod push;
pub mod recurrencia;
pub mod reloj;
pub mod respaldo;

#[cfg(test)]
mod pruebas_configuracion;

#[cfg(target_arch = "wasm32")]
pub mod datos;
#[cfg(target_arch = "wasm32")]
pub mod rutas;

/// Punto de entrada del Worker: cada petición `fetch` pasa a las rutas.
#[cfg(target_arch = "wasm32")]
#[worker::event(fetch)]
async fn main(
    req: worker::Request,
    env: worker::Env,
    _ctx: worker::Context,
) -> worker::Result<worker::Response> {
    rutas::atender(req, env).await
}

/// Cron Trigger (cada 5 minutos), con la hora programada como "ahora": borra las solicitudes de
/// autorización MCP vencidas hace más de una hora y hace una pasada del revisor de avisos (esta no
/// hace nada si `AVISOS_ACTIVOS` no es `"si"`).
#[cfg(target_arch = "wasm32")]
#[worker::event(scheduled)]
async fn programado(
    evento: worker::ScheduledEvent,
    env: worker::Env,
    _ctx: worker::ScheduleContext,
) {
    rutas::conexiones::podar_programado(&env, evento.schedule()).await;
    rutas::avisos::programado(&env, evento.schedule()).await;
}
