//! Pausas de una serie: `POST /api/series/:id/pausas` y
//! `PATCH/DELETE /api/series/:id/pausas/:pausa_id`.
//!
//! Orden común: ruta (404) → la serie editable ([`cargar_editable`]: 404, 403, 409) → la pausa
//! de esa serie (404) → cuerpo (422). Si la serie o la pausa cambiaron entre la carga y el
//! lote, 409.

use super::series::{cargar_editable, param, registro};
use super::{DatosRuta, contexto, json_ok, leer_cuerpo};
use crate::actividades::{self, CierrePausa, FilaPausa};
use crate::datos::{self, pausas, series::ParaEditar};
use crate::entrada::id_de_ruta;
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::Pausa;
use serde_json::json;
use worker::{Request, Response, RouteContext};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;

/// `POST /api/series/:id/pausas {desde, hasta?}` → 201 `{id, desde, hasta}`. La pausa no puede
/// traslaparse con otra de la serie (422 en `desde`). Auditoría `serie.pausar`.
pub async fn crear(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    let existentes = del_motor(cargada.pausas.iter())?;
    let nueva = actividades::nueva_pausa(&leer_cuerpo(&mut req).await?, &existentes)?;
    let (desde, hasta) = (nueva.desde.to_string(), nueva.hasta.map(|h| h.to_string()));
    // `datos` completa el detalle con `pausa_id`.
    let detalle = json!({ "desde": desde, "hasta": hasta }).to_string();
    let registro = registro(contexto, "serie.pausar", "serie", &detalle);
    let fila = pausas::crear(&bd, id, &nueva, &registro)
        .await?
        .ok_or(ErrorApi::Conflicto)?;
    Ok(
        json_ok(&json!({ "id": fila.id, "desde": fila.desde, "hasta": fila.hasta }))?
            .with_status(CREADO),
    )
}

/// `PATCH /api/series/:id/pausas/:pausa_id {hasta}` → `{id, desde, hasta, quitada}`.
/// `hasta = desde − 1` (la pausa nunca llegó a aplicar) la borra y responde `hasta: null,
/// quitada: true`; si no, la cierra (422 en `hasta` si se traslapa con otra pausa). Auditoría
/// `serie.reanudar` con `{pausa_id, desde, hasta, quitada}`.
pub async fn cerrar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let (id, pausa_id) = ids(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    let fila = de_la_serie(&cargada, pausa_id)?;
    let pausa = Pausa::try_from(fila)?;
    let otras = del_motor(cargada.pausas.iter().filter(|p| p.id != pausa_id))?;
    let cierre = actividades::cerrar_pausa(&leer_cuerpo(&mut req).await?, &pausa, &otras)?;
    let (hasta, quitada) = match cierre {
        CierrePausa::Quitar => (None, true),
        CierrePausa::Cerrar(hasta) => (Some(hasta.to_string()), false),
    };
    let detalle = json!({
        "pausa_id": pausa_id, "desde": fila.desde, "hasta": hasta, "quitada": quitada,
    })
    .to_string();
    let registro = registro(contexto, "serie.reanudar", "serie", &detalle);
    let escrita = match cierre {
        CierrePausa::Quitar => pausas::borrar(&bd, fila, &registro).await?,
        CierrePausa::Cerrar(hasta) => pausas::cerrar(&bd, fila, hasta, &registro).await?,
    };
    if !escrita {
        return Err(ErrorApi::Conflicto);
    }
    json_ok(&json!({ "id": pausa_id, "desde": fila.desde, "hasta": hasta, "quitada": quitada }))
}

/// `DELETE /api/series/:id/pausas/:pausa_id` → `{ok: true}`. Auditoría `serie.quitar_pausa`
/// con `{pausa_id, desde, hasta}`.
pub async fn quitar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let (id, pausa_id) = ids(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    let fila = de_la_serie(&cargada, pausa_id)?;
    let detalle =
        json!({ "pausa_id": pausa_id, "desde": fila.desde, "hasta": fila.hasta }).to_string();
    let registro = registro(contexto, "serie.quitar_pausa", "serie", &detalle);
    if !pausas::borrar(&bd, fila, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    json_ok(&json!({ "ok": true }))
}

/// Ids de la serie y de la pausa en la ruta (404 si no son válidos).
fn ids(ctx: &RouteContext<DatosRuta>) -> Resultado<(i64, i64)> {
    Ok((
        id_de_ruta(param(ctx, "id"))?,
        id_de_ruta(param(ctx, "pausa_id"))?,
    ))
}

/// La pausa `pausa_id` de la serie cargada; 404 si no es suya.
fn de_la_serie(cargada: &ParaEditar, pausa_id: i64) -> Resultado<&FilaPausa> {
    cargada
        .pausas
        .iter()
        .find(|p| p.id == pausa_id)
        .ok_or(ErrorApi::NoEncontrado)
}

/// Las pausas como las usa el motor de recurrencia.
fn del_motor<'a>(filas: impl Iterator<Item = &'a FilaPausa>) -> Resultado<Vec<Pausa>> {
    filas.map(Pausa::try_from).collect()
}
