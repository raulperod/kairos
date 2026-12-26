//! `GET /api/administracion/avisos/estado` → `{activos, ultima_pasada_en, alerta, dias}`: cómo
//! van los avisos, con los últimos 7 días locales. Solo para el rol admin. La alerta es la misma
//! que lleva Hoy (`avisos_alerta`).

use super::guardia::Contexto;
use super::series::a_json;
use super::{DatosRuta, contexto, json_ok};
use crate::avisos::calendario::avisos_activos;
use crate::avisos::estado::{Alerta, FilaEstado, alerta};
use crate::datos::{self, estado_avisos};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::Rol;
use chrono::{Days, NaiveDate};
use serde::Serialize;
use worker::{D1Database, Env, Request, Response, RouteContext};

/// Días anteriores a hoy que acompañan al de hoy.
const DIAS_ANTERIORES: u64 = 6;

/// Respuesta de la ruta.
#[derive(Serialize)]
pub struct Estado {
    pub activos: bool,
    /// La de cualquier día.
    pub ultima_pasada_en: Option<String>,
    pub alerta: Option<Alerta>,
    /// De la más reciente a la más vieja.
    pub dias: Vec<FilaEstado>,
}

/// Lee el estado y calcula la alerta en `ahora_ms`, con `hoy` como día local.
pub async fn leer(bd: &D1Database, env: &Env, ahora_ms: i64, hoy: NaiveDate) -> Resultado<Estado> {
    let activos = avisos_activos(
        env.var("AVISOS_ACTIVOS")
            .map(|v| v.to_string())
            .ok()
            .as_deref(),
    );
    let desde = hoy
        .checked_sub_days(Days::new(DIAS_ANTERIORES))
        .unwrap_or(NaiveDate::MIN);
    let mut dias = estado_avisos::desde(bd, desde).await?;
    dias.iter_mut().for_each(FilaEstado::completar_mensaje);
    let ultima_pasada_en = estado_avisos::ultima_pasada(bd).await?;
    let alerta = alerta(activos, ahora_ms, hoy, ultima_pasada_en.as_deref(), &dias);
    Ok(Estado {
        activos,
        ultima_pasada_en,
        alerta,
        dias,
    })
}

/// Solo la administración: a los demás, 403 antes de leer nada.
fn exigir_admin(contexto: &Contexto) -> Resultado<()> {
    if matches!(contexto.actor.rol, Rol::Admin) {
        Ok(())
    } else {
        Err(ErrorApi::SinPermiso)
    }
}

/// `GET /api/administracion/avisos/estado`.
pub async fn ver(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let bd = datos::bd(&ctx.env)?;
    let estado = leer(&bd, &ctx.env, contexto.ahora_ms, contexto.hoy).await?;
    json_ok(&a_json(&estado)?)
}
