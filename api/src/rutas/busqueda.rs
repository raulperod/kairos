//! `GET /api/busqueda?desde&hasta[&usuario|equipo][&texto][&categoria][&estado]` → `Busqueda`.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok, parametro};
use crate::actividades::{Filtros, buscar, desde_ventana, filtros, marcar_cubiertas_por};
use crate::datos::{self, series};
use crate::error::Resultado;
use worker::{Request, Response, RouteContext, console_error};

/// Fechas de actividad del alcance en [desde, hasta] (366 días como máximo) que pasan los
/// filtros, de la más reciente a la más antigua y hasta 500. Orden: filtros (422) → alcance
/// (422 / 404). Una serie con datos que no se pueden convertir se omite (y se anota en la
/// bitácora).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let (filtros, _) = filtros_de(&req)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let zona = zona_horaria(&ctx.env)?;
    let carga = series::del_alcance(
        &bd,
        alcance,
        filtros.desde,
        filtros.hasta,
        // La racha puede cortarse fuera del periodo.
        Some(desde_ventana(contexto.hoy)),
    )
    .await?
    .para(&contexto.actor);
    let mut busqueda = buscar(&carga.cargado(), &filtros, contexto.hoy, &zona);
    marcar_cubiertas_por(&mut busqueda.filas, contexto.actor.id);
    for (serie_id, motivo) in &busqueda.descartadas {
        console_error!("búsqueda: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&busqueda)?)
}

/// Lee y valida `desde`, `hasta`, `texto`, `categoria` y `estado` (422); devuelve también el
/// texto tal como llegó (sin normalizar).
pub(super) fn filtros_de(req: &Request) -> Resultado<(Filtros, Option<String>)> {
    let desde = parametro(req, "desde")?;
    let hasta = parametro(req, "hasta")?;
    let texto = parametro(req, "texto")?;
    let categoria = parametro(req, "categoria")?;
    let estado = parametro(req, "estado")?;
    let filtros = filtros(
        desde.as_deref(),
        hasta.as_deref(),
        texto.as_deref(),
        categoria.as_deref(),
        estado.as_deref(),
    )?;
    Ok((filtros, texto))
}
