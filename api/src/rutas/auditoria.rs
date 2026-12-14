//! `GET /api/auditoria?desde&hasta[&usuario][&grupo][&antes]` → `PaginaBitacora`.

use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, contexto, json_ok, parametro};
use crate::bitacora::{detalle_consulta, filtros_bitacora};
use crate::datos::{self, auditoria};
use crate::error::Resultado;
use crate::permisos::{self, Accion};
use worker::{Request, Response, RouteContext};

/// Una página de la bitácora (solo administración). Orden: permiso (403, antes de leer
/// parámetros) → filtros (422) → consulta. La primera página de cada consulta (sin `antes`)
/// queda en la bitácora como `auditoria.ver`; las siguientes no, para no llenarla de páginas.
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    permisos::exigir(&contexto.actor, &Accion::VerAuditoria)?;
    let filtros = filtros_bitacora(
        parametro(&req, "desde")?.as_deref(),
        parametro(&req, "hasta")?.as_deref(),
        parametro(&req, "usuario")?.as_deref(),
        parametro(&req, "grupo")?.as_deref(),
        parametro(&req, "antes")?.as_deref(),
    )?;
    let bd = datos::bd(&ctx.env)?;
    let zona = zona_horaria(&ctx.env)?;
    let pagina = auditoria::consultar(&bd, &filtros, &zona).await?;
    let respuesta = json_ok(&a_json(&pagina)?)?;
    if filtros.antes.is_none() {
        auditoria::anotar_usuario(
            &bd,
            contexto.actor.id,
            "auditoria.ver",
            &detalle_consulta(&filtros),
            contexto.ahora_ms,
        )
        .await;
    }
    Ok(respuesta)
}
