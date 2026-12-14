//! `GET /api/personas` → `[{id, nombre, equipo_id, equipo_nombre}]`: las cuentas activas que
//! el actor alcanza (él mismo; el jefe, su equipo; el administrador, todas), por nombre.

use super::series::a_json;
use super::{DatosRuta, contexto, json_ok};
use crate::datos::{self, personas};
use crate::error::Resultado;
use crate::permisos::{self, Accion, Rol};
use worker::{Request, Response, RouteContext};

/// Las candidatas se cargan según el rol; cuáles se devuelven lo decide `permisos`.
pub async fn listar(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let bd = datos::bd(&ctx.env)?;
    let candidatas = match (actor.rol, actor.equipo_id) {
        (Rol::Admin, _) => personas::activas(&bd, None).await?,
        (Rol::Jefe, Some(equipo)) => personas::activas(&bd, Some(equipo)).await?,
        _ => personas::activa(&bd, actor.id).await?.into_iter().collect(),
    };
    let visibles: Vec<&personas::FilaPersona> = candidatas
        .iter()
        .filter(|p| permisos::puede(actor, &Accion::VerDe(&p.persona())))
        .collect();
    json_ok(&a_json(&visibles)?)
}
