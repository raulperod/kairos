//! `GET /api/calendario?desde&hasta[&usuario|equipo]` →
//! `{desde, hasta, hoy, items: [Item], festivos: [{fecha, nombre}]}`.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok, parametro};
use crate::actividades::{armar_calendario, desde_ventana, rango};
use crate::datos::{self, series};
use crate::error::Resultado;
use worker::{Request, Response, RouteContext, console_error};

/// Ocurrencias del alcance con fecha efectiva en [desde, hasta] (62 días como máximo). Orden:
/// rango (422) → alcance (422 / 404). Una serie con datos que no se pueden convertir se omite
/// (y se anota en la bitácora).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let desde = parametro(&req, "desde")?;
    let hasta = parametro(&req, "hasta")?;
    let (desde, hasta) = rango(desde.as_deref(), hasta.as_deref())?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let carga = series::del_alcance(
        &bd,
        alcance,
        desde,
        hasta,
        // La racha puede cortarse fuera del rango.
        Some(desde_ventana(contexto.hoy)),
    )
    .await?
    .para(&contexto.actor);
    let calendario = armar_calendario(
        &carga.cargado(),
        &contexto.actor,
        desde,
        hasta,
        contexto.hoy,
        &zona,
    );
    for (serie_id, motivo) in &calendario.descartadas {
        console_error!("calendario: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&calendario)?)
}
