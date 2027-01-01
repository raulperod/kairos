//! `GET /api/estadisticas?desde&hasta[&usuario|equipo][&categoria]` → `Estadisticas`.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok, parametro};
use crate::actividades::{
    Alcance, DIAS_RACHA_MAXIMOS, Filtros, desde_ventana, estadisticas, filtros,
    personas_del_alcance,
};
use crate::datos::{self, series, series::CargaAlcance};
use crate::error::Resultado;
use crate::permisos::Actor;
use chrono::{Days, NaiveDate};
use worker::{D1Database, Request, Response, RouteContext, console_error};

/// Cumplimiento del alcance en [desde, hasta] (366 días como máximo) y sus rachas. Del filtro
/// usa solo el periodo y la categoría. Orden: filtros (422) → alcance (422 / 404). Una serie
/// con datos que no se pueden convertir se omite (y se anota en la bitácora).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let desde = parametro(&req, "desde")?;
    let hasta = parametro(&req, "hasta")?;
    let categoria = parametro(&req, "categoria")?;
    let filtros = filtros(
        desde.as_deref(),
        hasta.as_deref(),
        None,
        categoria.as_deref(),
        None,
    )?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let (periodo, aparte) = cargar(&bd, &contexto.actor, alcance, &filtros, contexto.hoy).await?;
    let para_rachas = aparte.as_ref().unwrap_or(&periodo);
    let personas = personas_del_alcance(alcance, &periodo.pertenencias, &periodo.responsables);
    let estadisticas = estadisticas(
        &periodo.cargado(),
        &para_rachas.cargado(),
        &personas,
        &filtros,
        contexto.hoy,
        &zona,
    );
    for (serie_id, motivo) in &estadisticas.descartadas {
        console_error!("estadísticas: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&estadisticas)?)
}

/// Carga el periodo de los filtros y, solo si no contiene `[hoy − 365, hoy]` (los días que
/// miran las rachas), una segunda carga de esos días; `None` si basta la del periodo. Las dos,
/// solo con lo que `actor` puede ver.
pub(super) async fn cargar(
    bd: &D1Database,
    actor: &Actor,
    alcance: Alcance,
    filtros: &Filtros,
    hoy: NaiveDate,
) -> Resultado<(CargaAlcance, Option<CargaAlcance>)> {
    // Las filas del reporte salen del periodo y su racha puede cortarse fuera de él; las
    // estadísticas no usan la ventana.
    let periodo = series::del_alcance(
        bd,
        alcance,
        filtros.desde,
        filtros.hasta,
        Some(desde_ventana(hoy)),
    )
    .await?
    .para(actor);
    let inicio_rachas = hoy
        .checked_sub_days(Days::new(DIAS_RACHA_MAXIMOS.unsigned_abs() - 1))
        .unwrap_or(NaiveDate::MIN);
    if filtros.desde <= inicio_rachas && hoy <= filtros.hasta {
        return Ok((periodo, None));
    }
    let para_rachas = series::del_alcance(bd, alcance, inicio_rachas, hoy, None)
        .await?
        .para(actor);
    Ok((periodo, Some(para_rachas)))
}
