//! `GET /api/hoy[?usuario=|equipo=]` → `{fecha, atrasadas: [Item], del_dia: [Item],
//! ausente_hasta, ausencias_por_revisar}` del alcance.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok};
use crate::actividades::{armar_hoy, desde_ventana};
use crate::datos::{self, ausencias, series};
use crate::error::Resultado;
use crate::permisos::Rol;
use worker::{Request, Response, RouteContext, console_error};

/// Lo que toca hoy y lo atrasado que se arrastra, de las series del alcance (sin parámetros,
/// el actor). Una serie con datos que no se pueden convertir se omite (y se anota en la
/// bitácora) sin tumbar la respuesta. A un jefe o a la administración le dice además cuántas
/// solicitudes de ausencia puede decidir (a un miembro, `null`).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let hoy = contexto.hoy;
    let carga = series::del_alcance_presente(&bd, alcance, desde_ventana(hoy), hoy, None).await?;
    let mut vista = armar_hoy(&carga.cargado(), &contexto.actor, hoy, &zona);
    if matches!(contexto.actor.rol, Rol::Admin | Rol::Jefe) {
        vista.ausencias_por_revisar =
            Some(ausencias::por_revisar(&bd, &contexto.actor, hoy).await?);
    }
    for (serie_id, motivo) in &vista.descartadas {
        console_error!("hoy: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&vista)?)
}
