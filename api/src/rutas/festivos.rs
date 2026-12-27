//! Festivos: `GET /api/festivos` (cualquier sesión) y, solo para la administración,
//! `GET/POST /api/administracion/festivos` y `PATCH/DELETE /api/administracion/festivos/:fecha`.
//!
//! Orden de comprobación: permiso (403) → ruta (404) → cuerpo (422) → reglas (422). Cada escritura
//! va en un lote con su auditoría (entidad `festivo`). El MCP no llega a ninguna: no están en su
//! lista cerrada (`auth::mcp::permiso_de`).

use super::guardia::exigir_admin;
use super::series::{a_json, param, registro};
use super::{DatosRuta, contexto, json_ok, leer_cuerpo, parametro};
use crate::actividades::cuerpo::fecha_estricta;
use crate::datos::{self, festivos as datos_festivos};
use crate::error::{ErrorApi, Resultado};
use crate::festivos::{self, FestivoVisto};
use crate::recurrencia::se_puede_quitar;
use chrono::NaiveDate;
use serde_json::json;
use worker::{Request, Response, RouteContext};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;

/// `GET /api/festivos?desde&hasta` → `[{fecha, nombre}]` del rango (800 días como máximo).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    contexto(&ctx)?;
    let (desde, hasta) = festivos::rango_de_consulta(
        parametro(&req, "desde")?.as_deref(),
        parametro(&req, "hasta")?.as_deref(),
    )?;
    let lista = datos_festivos::todos(&datos::bd(&ctx.env)?).await?;
    let del_rango: Vec<FestivoVisto> = lista.entre(desde, hasta).map(FestivoVisto::from).collect();
    json_ok(&a_json(&del_rango)?)
}

/// `GET /api/administracion/festivos` → `{festivos: [{fecha, nombre, agregado_por_nombre,
/// se_puede_quitar}], propuestos: [{fecha, nombre}]}`: todos, ascendentes, y los descansos
/// obligatorios que faltan.
pub async fn listar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let bd = datos::bd(&ctx.env)?;
    let (lista, autores) = datos_festivos::con_autor(&bd).await?;
    let filas: Vec<_> = lista
        .entre(NaiveDate::MIN, NaiveDate::MAX)
        .map(|f| {
            json!({
                "fecha": f.fecha,
                "nombre": f.nombre,
                "agregado_por_nombre": autores.get(&f.fecha),
                "se_puede_quitar": se_puede_quitar(&lista, f.fecha, contexto.hoy).is_ok(),
            })
        })
        .collect();
    let propuestos = festivos::propuestos(&lista, contexto.hoy);
    json_ok(&json!({ "festivos": filas, "propuestos": a_json(&propuestos)? }))
}

/// `POST /api/administracion/festivos {festivos: [{fecha, nombre}]}` → 201 con los agregados. Se
/// guardan todos o ninguno, cada uno con su `festivo.agregar`.
pub async fn agregar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let bd = datos::bd(&ctx.env)?;
    let existentes = datos_festivos::todos(&bd).await?;
    let nuevos = festivos::alta(&cuerpo, contexto.hoy, &existentes)?;
    let detalles: Vec<String> = nuevos
        .iter()
        .map(|f| json!({ "fecha": f.fecha, "nombre": f.nombre }).to_string())
        .collect();
    let registros: Vec<_> = detalles
        .iter()
        .map(|detalle| registro(contexto, "festivo.agregar", "festivo", detalle))
        .collect();
    datos_festivos::agregar(&bd, &nuevos, contexto.hoy, contexto.actor.id, &registros).await?;
    Ok(json_ok(&a_json(&nuevos)?)?.with_status(CREADO))
}

/// `PATCH /api/administracion/festivos/:fecha {nombre}` → el festivo. No cambia `agregado_el`.
pub async fn renombrar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let fecha = fecha_de_ruta(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    if datos_festivos::todos(&bd).await?.en(fecha).is_none() {
        return Err(ErrorApi::NoEncontrado);
    }
    let nombre = festivos::nombre_pedido(&leer_cuerpo(&mut req).await?)?;
    // El detalle lo arma la base, con el nombre que haya al escribir.
    let registro = registro(contexto, "festivo.renombrar", "festivo", "{}");
    let cambiado = datos_festivos::renombrar(&bd, fecha, &nombre, &registro)
        .await?
        // Otra petición lo quitó entre la lectura y la escritura.
        .ok_or(ErrorApi::NoEncontrado)?;
    json_ok(&a_json(&cambiado)?)
}

/// `DELETE /api/administracion/festivos/:fecha` → `{ok: true}`. 404 si no existe; 422 con el
/// motivo si ya no se puede quitar.
pub async fn quitar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    exigir_admin(contexto)?;
    let fecha = fecha_de_ruta(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let lista = datos_festivos::todos(&bd).await?;
    if lista.en(fecha).is_none() {
        return Err(ErrorApi::NoEncontrado);
    }
    se_puede_quitar(&lista, fecha, contexto.hoy).map_err(festivos::error_al_quitar)?;
    let registro = registro(contexto, "festivo.quitar", "festivo", "{}");
    if !datos_festivos::quitar(&bd, fecha, contexto.hoy, &registro).await? {
        // Otra petición lo quitó entre la lectura y la escritura.
        return Err(ErrorApi::NoEncontrado);
    }
    json_ok(&json!({ "ok": true }))
}

/// La `:fecha` de la ruta; un texto que no es una fecha no nombra ningún festivo (404).
fn fecha_de_ruta(ctx: &RouteContext<DatosRuta>) -> Resultado<NaiveDate> {
    fecha_estricta(param(ctx, "fecha")).ok_or(ErrorApi::NoEncontrado)
}
