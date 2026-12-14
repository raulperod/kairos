//! Categorías por equipo: `GET/POST /api/categorias`, `PATCH/DELETE /api/categorias/:id`.
//!
//! Ver (`VerCategoriasDe`) y gestionar (`GestionarCategoriasDe`) se deciden en `permisos`:
//! lo que el actor no puede ver responde 404, lo que ve pero no gestiona, 403.

use super::series::a_json;
use super::{DatosRuta, contexto, json_ok, leer_cuerpo, parametro};
use crate::categorias::{self, EdicionCategoria};
use crate::datos::auditoria::Registro;
use crate::datos::categorias::{self as bd_categorias, Categoria};
use crate::datos::{self, equipos};
use crate::entrada::{id_de_ruta, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion};
use serde_json::json;
use worker::{D1Database, Request, Response, RouteContext};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;

/// `GET /api/categorias[?equipo=ID]` → `[{id, equipo_id, nombre, color}]` por nombre.
/// Sin parámetro: las del equipo del actor (el administrador sin equipo: todas).
pub async fn listar(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let actor = &contexto(&ctx)?.actor;
    // El parámetro manda; si no viene, el equipo del actor (puede ser `None`).
    let equipo = equipo_pedido(parametro(&req, "equipo")?.as_deref())?.or(actor.equipo_id);
    permisos::exigir(actor, &Accion::VerCategoriasDe(equipo))
        .map_err(|_| ErrorApi::NoEncontrado)?;
    let bd = datos::bd(&ctx.env)?;
    json_ok(&a_json(&bd_categorias::listar(&bd, equipo).await?)?)
}

/// `POST /api/categorias {nombre, color, equipo_id?}` → 201 con la categoría.
pub async fn crear(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let nueva = categorias::nueva_categoria(&leer_cuerpo(&mut req).await?)?;
    let equipo = nueva.equipo_id.or(contexto.actor.equipo_id);
    permisos::exigir(&contexto.actor, &Accion::GestionarCategoriasDe(equipo))?;
    let equipo = equipo.ok_or_else(|| validacion("Indica el equipo", "equipo_id"))?;
    let bd = datos::bd(&ctx.env)?;
    if !equipos::existe(&bd, equipo).await? {
        return Err(validacion("El equipo no existe", "equipo_id"));
    }
    let existentes = bd_categorias::listar(&bd, Some(equipo)).await?;
    categorias::hay_cupo(existentes.len())?;
    let nombres: Vec<&str> = existentes.iter().map(|c| c.nombre.as_str()).collect();
    categorias::nombre_libre(&nueva.nombre, &nombres)?;
    let detalle = json!({ "equipo_id": equipo }).to_string();
    let registro = registro(
        contexto.actor.id,
        contexto.ahora_ms,
        "categoria.crear",
        &detalle,
    );
    let categoria = bd_categorias::crear(&bd, equipo, &nueva.nombre, &nueva.color, &registro)
        .await
        .map_err(nombre_repetido)?;
    Ok(json_ok(&a_json(&categoria)?)?.with_status(CREADO))
}

/// `PATCH /api/categorias/:id {nombre?, color?}` → 200 con la categoría.
pub async fn editar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let actual = categoria_gestionable(&ctx, &bd).await?;
    let EdicionCategoria { nombre, color } =
        categorias::edicion_categoria(&leer_cuerpo(&mut req).await?)?;
    if let Some(nuevo) = &nombre {
        // Su propio nombre actual no cuenta: cambiar solo las mayúsculas se permite.
        let otros = bd_categorias::listar(&bd, Some(actual.equipo_id)).await?;
        let nombres: Vec<&str> = otros
            .iter()
            .filter(|c| c.id != actual.id)
            .map(|c| c.nombre.as_str())
            .collect();
        categorias::nombre_libre(nuevo, &nombres)?;
    }
    let detalle = json!({ "equipo_id": actual.equipo_id }).to_string();
    let registro = registro(
        contexto.actor.id,
        contexto.ahora_ms,
        "categoria.editar",
        &detalle,
    );
    let categoria = bd_categorias::editar(
        &bd,
        actual.id,
        actual.equipo_id,
        nombre.as_deref(),
        color.as_deref(),
        &registro,
    )
    .await
    .map_err(nombre_repetido)?
    .ok_or(ErrorApi::NoEncontrado)?;
    json_ok(&a_json(&categoria)?)
}

/// `DELETE /api/categorias/:id` → `{ok: true}`; sus series quedan sin categoría.
pub async fn eliminar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let actual = categoria_gestionable(&ctx, &bd).await?;
    let detalle = json!({ "equipo_id": actual.equipo_id }).to_string();
    let registro = registro(
        contexto.actor.id,
        contexto.ahora_ms,
        "categoria.eliminar",
        &detalle,
    );
    if !bd_categorias::eliminar(&bd, actual.id, &registro).await? {
        // Otra petición la borró entre la lectura y la escritura.
        return Err(ErrorApi::NoEncontrado);
    }
    json_ok(&json!({ "ok": true }))
}

/// Carga la categoría de `:id`: 404 si no existe o el actor no ve su equipo; 403 si la ve pero
/// no la gestiona.
async fn categoria_gestionable(
    ctx: &RouteContext<DatosRuta>,
    bd: &D1Database,
) -> Resultado<Categoria> {
    let actor = &contexto(ctx)?.actor;
    let id = id_de_ruta(ctx.param("id").map(String::as_str).unwrap_or(""))?;
    let categoria = bd_categorias::por_id(bd, id)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let equipo = Some(categoria.equipo_id);
    permisos::exigir(actor, &Accion::VerCategoriasDe(equipo))
        .map_err(|_| ErrorApi::NoEncontrado)?;
    permisos::exigir(actor, &Accion::GestionarCategoriasDe(equipo))?;
    Ok(categoria)
}

/// `?equipo=`: ausente es `None`; otro valor debe ser un entero positivo (si no, 422).
fn equipo_pedido(texto: Option<&str>) -> Resultado<Option<i64>> {
    let Some(texto) = texto else { return Ok(None) };
    match texto.parse::<i64>() {
        Ok(id) if id > 0 && texto.bytes().all(|b| b.is_ascii_digit()) => Ok(Some(id)),
        _ => Err(validacion("El equipo no es válido", "equipo")),
    }
}

/// El índice único rechazó el nombre por una carrera: el mismo 422 que la validación previa.
fn nombre_repetido(error: ErrorApi) -> ErrorApi {
    match error {
        ErrorApi::Conflicto => validacion("Ya existe una categoría con ese nombre", "nombre"),
        otro => otro,
    }
}

/// Fila de auditoría; va en el mismo lote que la operación (`datos`).
fn registro<'a>(usuario_id: i64, ahora_ms: i64, accion: &'a str, detalle: &'a str) -> Registro<'a> {
    Registro {
        usuario_id: Some(usuario_id),
        accion,
        entidad: "categoria",
        detalle,
        ahora_ms,
    }
}
