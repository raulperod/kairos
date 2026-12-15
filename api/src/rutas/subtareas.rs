//! Subtareas de una serie: `POST /api/series/:id/subtareas` (agregar),
//! `PUT /api/series/:id/subtareas/orden` (reordenar) y `PATCH/DELETE /api/subtareas/:id`
//! (renombrar y quitar). Marcarlas hechas está en `ocurrencias`.
//!
//! Orden común: ruta (404) → en las rutas por subtarea, la subtarea (404) → la serie editable
//! ([`cargar_editable`]: 404, 403, 409) → en modo MCP, serie personal
//! ([`exigir_personal_mcp`]: 403) → cuerpo (422) → escritura (409 si la serie o sus subtareas
//! cambiaron entre la carga y el lote). La auditoría es de la entidad `serie`, sin títulos.

use super::guardia::Contexto;
use super::series::{a_json, cargar_editable, exigir_personal_mcp, param, registro};
use super::{DatosRuta, contexto, json_ok, leer_cuerpo, sin_contenido};
use crate::actividades::{self, FilaSubtarea, detalle::subtareas_del_detalle};
use crate::auth::mcp;
use crate::datos::{self, series, subtareas};
use crate::entrada::id_de_ruta;
use crate::error::{ErrorApi, Resultado};
use serde_json::{Value, json};
use worker::{D1Database, Request, Response, RouteContext};

/// `POST /api/series/:id/subtareas {titulos}` → `{agregadas, omitidas, subtareas}`: agrega al
/// final las que caben (tope de 20 por serie) y omite las demás; `subtareas` es la lista
/// completa ya escrita. Si ya no cabe ninguna (también si otra petición llenó la lista entre la
/// carga y el lote), 422 en `titulos`. Auditoría `subtarea.agregar` con `{serie_id, cuantas}`.
pub async fn agregar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    exigir_personal_mcp(contexto, &cargada.serie)?;
    let titulos = actividades::pedido_agregar_subtareas(&leer_cuerpo(&mut req).await?)?;
    let caben = actividades::cuantas_caben(cargada.subtareas.len(), titulos.len())?;
    // `datos` completa el detalle con `cuantas`.
    let detalle = detalle_mcp(contexto, json!({ "serie_id": id }));
    let registro = registro(contexto, "subtarea.agregar", "serie", &detalle);
    let agregadas = subtareas::agregar(&bd, id, &titulos[..caben], &registro).await?;
    let escrita = series::para_editar(&bd, id).await?;
    if agregadas.is_empty() {
        // Entre la carga y el lote otra petición llenó la lista (422) o cambió la serie (409).
        return Err(match escrita {
            Some(e) if !e.serie.eliminada() => {
                match actividades::cuantas_caben(e.subtareas.len(), titulos.len()) {
                    Err(limite) => limite,
                    Ok(_) => ErrorApi::Conflicto,
                }
            }
            _ => ErrorApi::Conflicto,
        });
    }
    let todas = escrita.map(|e| e.subtareas).unwrap_or_default();
    json_ok(&json!({
        "agregadas": a_json(&subtareas_del_detalle(&agregadas))?,
        "omitidas": titulos.len() - agregadas.len(),
        "subtareas": a_json(&subtareas_del_detalle(&todas))?,
    }))
}

/// `PATCH /api/subtareas/:id {titulo}` → `{id, serie_id, titulo, orden}`. Auditoría
/// `subtarea.renombrar` con `{serie_id, subtarea_id}`.
pub async fn renombrar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let subtarea = cargar_subtarea(&bd, contexto, &ctx).await?;
    let titulo = actividades::pedido_titulo_subtarea(&leer_cuerpo(&mut req).await?)?;
    let detalle = detalle_de_subtarea(contexto, &subtarea);
    let registro = registro(contexto, "subtarea.renombrar", "serie", &detalle);
    if !subtareas::renombrar(&bd, subtarea.id, &titulo, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    json_ok(&json!({
        "id": subtarea.id,
        "serie_id": subtarea.serie_id,
        "titulo": titulo,
        "orden": subtarea.orden,
    }))
}

/// `DELETE /api/subtareas/:id` → 204 sin cuerpo; sus marcas de hechas se borran con ella.
/// Auditoría `subtarea.eliminar` con `{serie_id, subtarea_id}`.
pub async fn quitar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let subtarea = cargar_subtarea(&bd, contexto, &ctx).await?;
    let detalle = detalle_de_subtarea(contexto, &subtarea);
    let registro = registro(contexto, "subtarea.eliminar", "serie", &detalle);
    if !subtareas::eliminar(&bd, subtarea.id, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    sin_contenido()
}

/// `PUT /api/series/:id/subtareas/orden {ids}` → `{subtareas}` en el orden nuevo. `ids` debe
/// tener todas las subtareas de la serie, una vez cada una (si no, 422 en `ids`). Auditoría
/// `subtarea.reordenar` con `{serie_id}`.
pub async fn reordenar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    exigir_personal_mcp(contexto, &cargada.serie)?;
    let ids = actividades::pedido_orden(&leer_cuerpo(&mut req).await?, &cargada.subtareas)?;
    let detalle = detalle_mcp(contexto, json!({ "serie_id": id }));
    let registro = registro(contexto, "subtarea.reordenar", "serie", &detalle);
    if !subtareas::reordenar(&bd, id, &ids, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    let escrita = series::para_editar(&bd, id)
        .await?
        .ok_or_else(|| ErrorApi::Interno(format!("serie {id} recién escrita sin cargar")))?;
    json_ok(&json!({ "subtareas": a_json(&subtareas_del_detalle(&escrita.subtareas))? }))
}

/// La subtarea de la ruta (404 si el id no es válido o no existe) tras autorizar su serie como
/// editable ([`cargar_editable`]) y, en modo MCP, personal.
async fn cargar_subtarea(
    bd: &D1Database,
    contexto: &Contexto,
    ctx: &RouteContext<DatosRuta>,
) -> Resultado<FilaSubtarea> {
    let id = id_de_ruta(param(ctx, "id"))?;
    let subtarea = subtareas::por_id(bd, id)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let cargada = cargar_editable(bd, contexto, subtarea.serie_id).await?;
    exigir_personal_mcp(contexto, &cargada.serie)?;
    Ok(subtarea)
}

/// `{serie_id, subtarea_id}` (con la marca del MCP si aplica).
fn detalle_de_subtarea(contexto: &Contexto, subtarea: &FilaSubtarea) -> String {
    detalle_mcp(
        contexto,
        json!({ "serie_id": subtarea.serie_id, "subtarea_id": subtarea.id }),
    )
}

/// El detalle de la auditoría con [`mcp::con_via_mcp`].
fn detalle_mcp(contexto: &Contexto, detalle: Value) -> String {
    mcp::con_via_mcp(&detalle.to_string(), contexto.mcp.as_ref())
}
