//! `GET /api/mcp/cumplimiento?desde&hasta&equipo` → `Cumplimiento` o `{ equipos }`.
//!
//! Solo para el modo interno MCP (`cumplimiento_del_equipo`): desde la web es 404. Las cifras
//! son las de `GET /api/estadisticas` para el mismo equipo y periodo, sin textos.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, contexto, json_ok, parametro};
use crate::actividades::cumplimiento::{
    Eleccion, EquipoBreve, ErrorCumplimiento, MENSAJE_NO_EXISTE, MENSAJE_SOLO_JEFES, armar,
    elegir_equipo, periodo,
};
use crate::actividades::{
    Alcance, Filtros, desde_ventana, estadisticas, fecha_estricta, personas_del_alcance,
};
use crate::datos::{self, equipos, series};
use crate::entrada::validacion;
use crate::error::{ErrorApi, Resultado};
use chrono::NaiveDate;
use serde_json::json;
use worker::{Request, Response, RouteContext, console_error};

/// Orden: sin MCP (404) → fechas y periodo (422) → rol y equipo (403 / 404) → cifras. Una
/// serie con datos que no se pueden convertir se omite (y se anota en la bitácora). El acceso
/// lo anota la guardia en el registro de la conexión, como las demás lecturas.
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    if contexto.mcp.is_none() {
        return Err(ErrorApi::NoEncontrado);
    }
    let desde = fecha_opcional(parametro(&req, "desde")?, "desde")?;
    let hasta = fecha_opcional(parametro(&req, "hasta")?, "hasta")?;
    let (desde, hasta) = periodo(desde, hasta, contexto.hoy).map_err(|mensaje| {
        let campo = if desde.is_none() { "desde" } else { "hasta" };
        validacion(mensaje, campo)
    })?;
    let pedido = parametro(&req, "equipo")?;
    let bd = datos::bd(&ctx.env)?;
    let lista: Vec<EquipoBreve> = equipos::listar(&bd)
        .await?
        .into_iter()
        .map(|e| EquipoBreve {
            id: e.id,
            nombre: e.nombre,
        })
        .collect();
    let actor = &contexto.actor;
    let equipo = match elegir_equipo(actor.rol, actor.equipo_id, pedido.as_deref(), &lista) {
        Ok(Eleccion::Equipo(equipo)) => equipo,
        Ok(Eleccion::Lista(equipos)) => return json_ok(&json!({ "equipos": a_json(&equipos)? })),
        Err(ErrorCumplimiento::NoExiste) => {
            return Err(ErrorApi::NoEncontradoMcp(MENSAJE_NO_EXISTE));
        }
        Err(ErrorCumplimiento::SoloJefes) => {
            return Err(ErrorApi::SinPermisoMcp(MENSAJE_SOLO_JEFES));
        }
    };
    let alcance = Alcance::Equipo(equipo.id);
    let filtros = Filtros::rango(desde, hasta);
    let zona = zona_horaria(&ctx.env)?;
    // Como `estadisticas::cargar`, sin la segunda carga de las rachas: aquí no se devuelven, y
    // se calculan sobre el mismo periodo.
    let carga = series::del_alcance(
        &bd,
        alcance,
        desde,
        hasta,
        Some(desde_ventana(contexto.hoy)),
    )
    .await?;
    let personas = personas_del_alcance(alcance, &carga.pertenencias, &carga.responsables);
    let cargado = carga.cargado();
    let estadisticas = estadisticas(&cargado, &cargado, &personas, &filtros, contexto.hoy, &zona);
    for (serie_id, motivo) in &estadisticas.descartadas {
        console_error!("cumplimiento: se omitió la serie {serie_id}: {motivo}");
    }
    json_ok(&a_json(&armar(&estadisticas, equipo))?)
}

/// Fecha AAAA-MM-DD opcional de la consulta; vacía es como no venir.
fn fecha_opcional(texto: Option<String>, campo: &str) -> Resultado<Option<NaiveDate>> {
    match texto.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(t) => fecha_estricta(t)
            .map(Some)
            .ok_or_else(|| validacion("La fecha debe ser AAAA-MM-DD", campo)),
    }
}
