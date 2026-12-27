//! Ocurrencias: `PUT /api/series/:id/ocurrencias/:fecha` (completar, reabrir, posponer, omitir
//! y comentar) y `PUT /api/series/:id/ocurrencias/:fecha/subtareas/:subtarea_id`.
//!
//! Ambas responden el `Item` completo, igual que `GET /api/hoy`. Primero se carga la serie de
//! cualquier responsable y después se decide con `permisos`: lo que el actor no puede ver
//! responde 404, igual que lo que no existe; lo que ve pero no puede resolver, 403.

use super::guardia::{Contexto, zona_horaria};
use super::series::{a_json, exigir_a_cargo_mcp, fue_suplente_si_decide, param, registro};
use super::{DatosRuta, contexto, json_ok, leer_cuerpo};
use crate::actividades::{self, FilaHecha, FilaOcurrencia};
use crate::auth::mcp;
use crate::datos;
use crate::datos::ocurrencias::{self, Destino, ParaResolver};
use crate::datos::subtareas;
use crate::entrada::{id_de_ruta, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos;
use crate::recurrencia::Serie;
use chrono::NaiveDate;
use serde_json::{Value, json};
use worker::{D1Database, Request, Response, RouteContext};

/// `PUT /api/series/:id/ocurrencias/:fecha {accion, comentario?, fecha_nueva?, motivo?, version}`
/// → el `Item` actualizado. Orden: ruta (404 / 422 en `fecha`) → [`cargar_autorizada`] (404,
/// 403, 409) → cuerpo (422) → fecha generada o con fila (404) → versión (409) → estado y fecha
/// nueva (422). La escritura vuelve a exigir la versión y que la serie siga como se cargó (409 si
/// otra petición ganó entre medias, o cortó, terminó o borró la serie). En modo MCP, antes del
/// cuerpo: solo la acción de la herramienta (422 en `accion`; comentar sin texto, 422 en
/// `comentario`), un `comentario` en blanco se quita (nunca borra) y, sin `version`, la vigente.
/// Al comentar, o al completar con comentario, por el MCP, la respuesta trae además
/// `comentario_anterior` (texto o `null`).
pub async fn resolver(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let (id, fecha) = serie_y_fecha(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let Autorizada {
        mut cargada,
        motor,
        toca,
    } = cargar_autorizada(&bd, contexto, id, fecha).await?;
    let mut cuerpo = leer_cuerpo(&mut req).await?;
    if let Some(contexto_mcp) = &contexto.mcp {
        if let Err(mensaje) = mcp::accion_admitida(&contexto_mcp.herramienta, &cuerpo) {
            let campo = if mensaje == mcp::MENSAJE_COMENTARIO {
                "comentario"
            } else {
                "accion"
            };
            return Err(validacion(mensaje, campo));
        }
        // Un comentario en blanco nunca borra el que hay: se trata como ausente.
        cuerpo = mcp::sin_comentario_en_blanco(cuerpo);
        let vigente = cargada.ocurrencia.as_ref().map_or(0, |o| o.version);
        cuerpo = mcp::con_version_vigente(cuerpo, vigente);
    }
    let anterior_en_respuesta = contexto.mcp.is_some() && mcp::trae_comentario_anterior(&cuerpo);
    let pedido = actividades::pedido_ocurrencia(&cuerpo)?;
    actividades::decidir(
        &pedido,
        &motor,
        fecha,
        cargada.ocurrencia.as_ref(),
        contexto.hoy,
    )?;
    let cambio = actividades::cambio(&pedido, cargada.ocurrencia.as_ref(), toca);
    // Sin el comentario ni el motivo: pueden traer datos sensibles.
    let detalle = mcp::con_via_mcp(
        &json!({ "serie_id": id, "fecha_original": fecha.to_string() }).to_string(),
        contexto.mcp.as_ref(),
    );
    let registro = registro(contexto, cambio.accion_auditoria, "ocurrencia", &detalle);
    let escrita = ocurrencias::escribir(
        &bd,
        &destino(&cargada, fecha, pedido.version),
        &cambio,
        contexto.actor.id,
        contexto.ahora_ms,
        &registro,
    )
    .await?
    .ok_or(ErrorApi::Conflicto)?;
    // Las marcas de hechas no cambian (una fila nueva no tiene ninguna).
    cargada.llenar_resueltas(Some(&escrita));
    let mut item = item_json(&ctx, contexto, &cargada, &escrita, &cargada.hechas, fecha)?;
    // Comentar, y completar con comentario, reemplazan: la IA recibe lo que había para poder
    // decirlo (o rehacerlo).
    if anterior_en_respuesta && let Value::Object(campos) = &mut item {
        let anterior = cargada
            .ocurrencia
            .as_ref()
            .and_then(|o| o.comentario.clone());
        campos.insert("comentario_anterior".to_string(), json!(anterior));
    }
    json_ok(&item)
}

/// `PUT /api/series/:id/ocurrencias/:fecha/subtareas/:subtarea_id {hecha, version}` → el `Item`
/// actualizado. Ver [`marcar`] para el orden de las validaciones.
pub async fn marcar_subtarea(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let (id, fecha) = serie_y_fecha(&ctx)?;
    let subtarea_id = id_de_ruta(param(&ctx, "subtarea_id"))?;
    marcar(req, ctx, id, fecha, subtarea_id).await
}

/// `PUT /api/subtareas/:id/ocurrencias/:fecha {hecha, version?}` → el `Item` actualizado: lo
/// mismo que la ruta por serie, pero la serie sale de la subtarea (404 si no existe). Orden: ruta
/// (404 / 422 en `fecha`) → la subtarea (404) → [`marcar`].
pub async fn marcar_por_subtarea(
    req: Request,
    ctx: RouteContext<DatosRuta>,
) -> Resultado<Response> {
    let subtarea_id = id_de_ruta(param(&ctx, "id"))?;
    let fecha = fecha_de_ruta(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let subtarea = subtareas::por_id(&bd, subtarea_id)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    marcar(req, ctx, subtarea.serie_id, fecha, subtarea_id).await
}

/// Marca o desmarca una subtarea en una fecha de la serie, para las dos rutas. Orden:
/// [`cargar_autorizada`] (404, 403, 409) → cuerpo (422; en modo MCP, sin `version`, la vigente) →
/// la subtarea es de la serie (404) → fecha generada o con fila (404) → versión (409). La
/// escritura vuelve a exigir la versión y que la serie siga como se cargó (409).
async fn marcar(
    mut req: Request,
    ctx: RouteContext<DatosRuta>,
    id: i64,
    fecha: NaiveDate,
    subtarea_id: i64,
) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let Autorizada {
        mut cargada, motor, ..
    } = cargar_autorizada(&bd, contexto, id, fecha).await?;
    let mut cuerpo = leer_cuerpo(&mut req).await?;
    if contexto.mcp.is_some() {
        // Un comentario en blanco nunca borra el que hay: se trata como ausente.
        cuerpo = mcp::sin_comentario_en_blanco(cuerpo);
        let vigente = cargada.ocurrencia.as_ref().map_or(0, |o| o.version);
        cuerpo = mcp::con_version_vigente(cuerpo, vigente);
    }
    let pedido = actividades::pedido_subtarea(&cuerpo)?;
    if !cargada.subtareas.iter().any(|s| s.id == subtarea_id) {
        return Err(ErrorApi::NoEncontrado);
    }
    actividades::decidir_subtarea(pedido.version, &motor, fecha, cargada.ocurrencia.as_ref())?;
    let detalle = mcp::con_via_mcp(
        &json!({
            "serie_id": id,
            "fecha_original": fecha.to_string(),
            "subtarea_id": subtarea_id,
            "hecha": pedido.hecha,
        })
        .to_string(),
        contexto.mcp.as_ref(),
    );
    let registro = registro(contexto, "ocurrencia.subtarea", "ocurrencia", &detalle);
    let escrita = ocurrencias::marcar_subtarea(
        &bd,
        &destino(&cargada, fecha, pedido.version),
        subtarea_id,
        pedido.hecha,
        contexto.ahora_ms,
        &registro,
    )
    .await?
    .ok_or(ErrorApi::Conflicto)?;
    // La versión coincidió: las marcas eran las cargadas, con esta cambiada.
    let mut hechas: Vec<FilaHecha> = cargada
        .hechas
        .iter()
        .filter(|h| h.ocurrencia_id == escrita.id && h.subtarea_id != subtarea_id)
        .cloned()
        .collect();
    if pedido.hecha {
        hechas.push(FilaHecha {
            ocurrencia_id: escrita.id,
            subtarea_id,
        });
    }
    cargada.llenar_resueltas(Some(&escrita));
    json_ok(&item_json(
        &ctx, contexto, &cargada, &escrita, &hechas, fecha,
    )?)
}

/// `:id` (404 si no es un id) y `:fecha` (422 en `fecha` si no es una fecha válida).
fn serie_y_fecha(ctx: &RouteContext<DatosRuta>) -> Resultado<(i64, NaiveDate)> {
    let id = id_de_ruta(param(ctx, "id"))?;
    Ok((id, fecha_de_ruta(ctx)?))
}

/// `:fecha` (422 en `fecha` si no es una fecha válida).
fn fecha_de_ruta(ctx: &RouteContext<DatosRuta>) -> Resultado<NaiveDate> {
    actividades::fecha_estricta(param(ctx, "fecha")).ok_or_else(|| {
        validacion(
            "La fecha debe tener el formato AAAA-MM-DD y existir en el calendario",
            "fecha",
        )
    })
}

/// Lo que da [`cargar_autorizada`].
struct Autorizada {
    cargada: ParaResolver,
    /// `ParaResolver::motor`.
    motor: Serie,
    /// El día en que toca la fecha pedida (`actividades::toca_de`).
    toca: NaiveDate,
}

/// Carga la serie (de cualquier responsable) con lo de la fecha y autoriza: si no existe o el
/// actor no puede verla (`VerSerie`, o haber sido suplente en ella), 404 (no se revela que
/// existe); en modo MCP, si no la tiene a cargo ni cubre esa fecha, también 404; si la ve pero
/// no puede resolver esa fecha (`permisos::puede_resolver_fecha`: una fecha que toca en un
/// día cubierto solo la resuelve su suplente), 403; si está eliminada, 409 (no admite escrituras).
async fn cargar_autorizada(
    bd: &D1Database,
    contexto: &Contexto,
    id: i64,
    fecha: NaiveDate,
) -> Resultado<Autorizada> {
    let actor = &contexto.actor;
    let cargada = ocurrencias::cargar(bd, id, fecha, contexto.hoy)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let datos_permiso = cargada.serie.datos_permiso()?;
    let fue_suplente = fue_suplente_si_decide(bd, contexto, id, &datos_permiso).await?;
    if !permisos::puede_ver_serie(actor, &datos_permiso, fue_suplente) {
        return Err(ErrorApi::NoEncontrado);
    }
    let motor = cargada.motor()?;
    let toca = actividades::toca_de(&motor, fecha, cargada.ocurrencia.as_ref())?;
    let suplente = cargada.suplente(toca);
    if suplente != Some(actor.id) {
        exigir_a_cargo_mcp(contexto, &cargada.serie)?;
    }
    if !permisos::puede_resolver_fecha(actor, &datos_permiso, suplente) {
        return Err(ErrorApi::SinPermiso);
    }
    if cargada.serie.eliminada() {
        return Err(ErrorApi::Conflicto);
    }
    Ok(Autorizada {
        cargada,
        motor,
        toca,
    })
}

/// Lo que se escribe, con la `fecha_fin` leída al cargar: la escritura exige que la serie siga
/// así (y sin eliminar); si no, no escribe y la ruta responde 409.
fn destino(cargada: &ParaResolver, fecha_original: NaiveDate, version: i64) -> Destino<'_> {
    Destino {
        serie_id: cargada.serie.id,
        fecha_original,
        version,
        fin_leido: cargada.serie.fecha_fin.as_deref(),
    }
}

/// El `Item` de la ocurrencia ya escrita, en JSON.
fn item_json(
    ctx: &RouteContext<DatosRuta>,
    contexto: &Contexto,
    cargada: &ParaResolver,
    escrita: &FilaOcurrencia,
    hechas: &[FilaHecha],
    fecha: NaiveDate,
) -> Resultado<Value> {
    let zona = zona_horaria(&ctx.env)?;
    let item = actividades::item_de(
        &cargada.cargado(escrita, hechas),
        &contexto.actor,
        cargada.serie.id,
        fecha,
        contexto.hoy,
        &zona,
    )?;
    a_json(&item)
}
