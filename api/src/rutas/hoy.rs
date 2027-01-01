//! `GET /api/hoy[?usuario=|equipo=]` → `{fecha, atrasadas: [Item], del_dia: [Item],
//! ausente_hasta, ausencias_por_revisar, respaldo_atrasado, avisos_alerta}` del alcance.

use super::estado_avisos;
use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok};
use crate::actividades::{armar_hoy, desde_ventana};
use crate::datos::{self, ausencias, respaldo, series};
use crate::error::Resultado;
use crate::permisos::Rol;
use crate::respaldo::atraso_para_hoy;
use worker::{Request, Response, RouteContext, console_error};

/// Lo que toca hoy y lo atrasado que se arrastra, de las series del alcance (sin parámetros,
/// el actor). Una serie con datos que no se pueden convertir se omite (y se anota en la
/// bitácora) sin tumbar la respuesta. A un jefe o a la administración le dice además cuántas
/// solicitudes de ausencia puede decidir (a un miembro, `null`), y a la administración si hace
/// más de 30 días (o nunca) que no se baja un respaldo y si algo anda mal con los avisos (a los
/// demás, `null`).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let hoy = contexto.hoy;
    let carga = series::del_alcance_presente(&bd, alcance, desde_ventana(hoy), hoy, None)
        .await?
        .para(&contexto.actor);
    let mut vista = armar_hoy(&carga.cargado(), &contexto.actor, hoy, &zona);
    if matches!(contexto.actor.rol, Rol::Admin | Rol::Jefe) {
        vista.ausencias_por_revisar =
            Some(ausencias::por_revisar(&bd, &contexto.actor, hoy).await?);
    }
    if matches!(contexto.actor.rol, Rol::Admin) {
        // Si falla, Hoy sale sin el aviso: no se le niega la pantalla a la administración.
        let ultimo = respaldo::ultimo(&bd).await;
        let creado_en = ultimo
            .as_ref()
            .map(|u| u.as_ref().map(|u| u.creado_en.as_str()));
        vista.respaldo_atrasado = match atraso_para_hoy(creado_en, &zona, hoy) {
            Ok(atraso) => atraso,
            Err(motivo) => {
                console_error!("hoy: sin aviso de respaldo: {motivo}");
                None
            }
        };
        vista.avisos_alerta = match estado_avisos::leer(&bd, &ctx.env, contexto.ahora_ms, hoy).await
        {
            Ok(estado) => estado.alerta,
            Err(error) => {
                console_error!("hoy: sin alerta de avisos: {error:?}");
                None
            }
        };
    }
    for (serie_id, motivo) in &vista.descartadas {
        console_error!("hoy: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&vista)?)
}
