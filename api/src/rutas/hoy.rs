//! `GET /api/hoy[?usuario=|equipo=]` → `{fecha, atrasadas: [Item], del_dia: [Item]}` del alcance.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok};
use crate::actividades::{armar_hoy, desde_ventana};
use crate::datos::{self, series};
use crate::error::Resultado;
use worker::{Request, Response, RouteContext, console_error};

/// Lo que toca hoy y lo atrasado que se arrastra, de las series del alcance (sin parámetros,
/// el actor). Una serie con datos que no se pueden convertir se omite (y se anota en la
/// bitácora) sin tumbar la respuesta.
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let hoy = contexto.hoy;
    let carga = series::del_alcance_presente(&bd, alcance, desde_ventana(hoy), hoy, None).await?;
    let vista = armar_hoy(&carga.cargado(), &contexto.actor, hoy, &zona);
    for (serie_id, motivo) in &vista.descartadas {
        console_error!("hoy: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&vista)?)
}
