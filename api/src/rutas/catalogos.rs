//! Equipos y cuentas (solo el administrador): `GET/POST /api/equipos`,
//! `PATCH /api/equipos/:id`, `GET/POST /api/usuarios`, `PATCH /api/usuarios/:id` y
//! `POST /api/usuarios/:id/restablecer`.
//!
//! Cada manejador exige `AdministrarCuentas` ANTES de leer el id o el cuerpo: quien no es
//! administrador recibe 403 y nunca un 404/409/422 que le revele algo.

use super::guardia::Contexto;
use super::{DatosRuta, conexiones, contexto, json_ok, leer_cuerpo, yo};
use crate::auth::contrasena;
use crate::cuentas::{self, Restablecer};
use crate::datos::auditoria::Registro;
use crate::datos::{self, cuentas as cuentas_bd, equipos};
use crate::entrada::id_de_ruta;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion};
use serde_json::{Value, json};
use worker::{D1Database, Request, Response, RouteContext};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;

/// `GET /api/equipos` → `[{id, nombre, creado_en}]` por nombre.
pub async fn listar_equipos(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    administrador(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    json_ok(&a_json(&equipos::listar(&bd).await?)?)
}

/// `POST /api/equipos {nombre}` → 201 con el equipo.
pub async fn crear_equipo(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let nombre = cuentas::nombre_de_equipo(&leer_cuerpo(&mut req).await?)?;
    let bd = datos::bd(&ctx.env)?;
    let detalle = json!({ "nombre": nombre }).to_string();
    let registro = registro(admin, "equipo.crear", "equipo", &detalle);
    let equipo = equipos::crear(&bd, &nombre, admin.ahora_ms, &registro).await?;
    creado(&a_json(&equipo)?)
}

/// `PATCH /api/equipos/:id {nombre}` → 200 con el equipo; 404 si no existe.
pub async fn editar_equipo(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let id = id_param(&ctx)?;
    let nombre = cuentas::nombre_de_equipo(&leer_cuerpo(&mut req).await?)?;
    let bd = datos::bd(&ctx.env)?;
    let detalle = json!({ "nombre": nombre }).to_string();
    let registro = registro(admin, "equipo.editar", "equipo", &detalle);
    let equipo = equipos::renombrar(&bd, id, &nombre, &registro)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    json_ok(&a_json(&equipo)?)
}

/// `GET /api/usuarios` → cuentas por nombre, sin hash, secreto ni contador de intentos.
pub async fn listar_usuarios(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let lista = cuentas_bd::listar(&bd)
        .await?
        .iter()
        .map(|cuenta| cuenta.json(admin.ahora_ms))
        .collect::<Resultado<Vec<_>>>()?;
    json_ok(&Value::Array(lista))
}

/// `POST /api/usuarios {nombre, correo, rol, equipo_id?}` → 201 con la cuenta y, una sola
/// vez, `contrasena_temporal`. Correo repetido → 409.
pub async fn crear_usuario(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let nuevo = cuentas::nuevo_usuario(&leer_cuerpo(&mut req).await?)?;
    let bd = datos::bd(&ctx.env)?;
    if let Some(equipo_id) = nuevo.equipo_id {
        exigir_equipo(&bd, equipo_id).await?;
    }
    let temporal = contrasena::temporal(&datos::aleatorio::<16>()?);
    let hash = contrasena::hashear(&temporal, &datos::aleatorio::<16>()?)?;
    let detalle = json!({
        "nombre": nuevo.nombre,
        "correo": nuevo.correo,
        "rol": nuevo.rol.como_texto(),
        "equipo_id": nuevo.equipo_id,
    })
    .to_string();
    let registro = registro(admin, "usuario.crear", "usuario", &detalle);
    let cuenta = cuentas_bd::crear(&bd, &nuevo, &hash, admin.hoy, admin.ahora_ms, &registro)
        .await?
        .ok_or(ErrorApi::CorreoRepetido)?;
    let mut respuesta = cuenta.json(admin.ahora_ms)?;
    respuesta["contrasena_temporal"] = json!(temporal);
    creado(&respuesta)
}

/// `PATCH /api/usuarios/:id {nombre?, rol?, equipo_id?, activo?}` → 200 con la cuenta.
pub async fn editar_usuario(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let id = id_param(&ctx)?;
    let cambios = cuentas::cambios_usuario(&leer_cuerpo(&mut req).await?)?;
    let bd = datos::bd(&ctx.env)?;
    let antes = cuentas_bd::por_id(&bd, id)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?
        .estado()?;
    let despues = cuentas::aplicar_cambios(admin.actor.id, id, &antes, &cambios)?;
    if let Some(Some(equipo_id)) = cambios.equipo_id {
        exigir_equipo(&bd, equipo_id).await?;
    }
    let detalle = cuentas::detalle_edicion(&antes, &despues).to_string();
    let registro = registro(admin, "usuario.editar", "usuario", &detalle);
    let cambia_equipo = cambios
        .equipo_id
        .is_some_and(|equipo| equipo != antes.equipo_id);
    let conectadas = conexiones::vigentes(&bd, id).await?;
    let Some(cuenta) =
        cuentas_bd::editar(&bd, id, &cambios, cambia_equipo, admin.hoy, &registro).await?
    else {
        // La sentencia no cambió nada (ni auditó): la cuenta cambió entre la lectura y la
        // escritura.
        return Err(motivo_sin_cambios(&bd, admin, id, &cambios).await);
    };
    if cambios.activo == Some(false) {
        conexiones::borrar_grants(&ctx.env, &conectadas).await;
    }
    json_ok(&cuenta.json(admin.ahora_ms)?)
}

/// `POST /api/usuarios/:id/restablecer {que, contrasena?, codigo?}`: `"contrasena"` →
/// `{contrasena_temporal}`; `"totp"` → `{ok: true}`. En ambos casos cierra sus sesiones,
/// desconecta sus apps de IA y quita el bloqueo. Para quitar el TOTP propio hay que confirmar la
/// identidad con `contrasena` y `codigo`: la sesión abierta no basta.
pub async fn restablecer(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let admin = administrador(&ctx)?;
    let id = id_param(&ctx)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let que = cuentas::que_restablecer(&cuerpo)?;
    cuentas::restablecer_permitido(admin.actor.id, id, que)?;
    let bd = datos::bd(&ctx.env)?;
    if cuentas_bd::por_id(&bd, id).await?.is_none() {
        return Err(ErrorApi::NoEncontrado);
    }
    if id == admin.actor.id {
        yo::confirmar_identidad(&bd, &ctx.env, admin, &cuerpo).await?;
    }
    let conectadas = conexiones::vigentes(&bd, id).await?;
    let (hecho, respuesta) = match que {
        Restablecer::Contrasena => {
            let temporal = contrasena::temporal(&datos::aleatorio::<16>()?);
            let hash = contrasena::hashear(&temporal, &datos::aleatorio::<16>()?)?;
            let registro = registro(admin, "usuario.restablecer_contrasena", "usuario", "{}");
            let hecho = cuentas_bd::restablecer_contrasena(&bd, id, &hash, &registro).await?;
            (hecho, json!({ "contrasena_temporal": temporal }))
        }
        Restablecer::Totp => {
            let registro = registro(admin, "usuario.restablecer_totp", "usuario", "{}");
            let hecho = cuentas_bd::restablecer_totp(&bd, id, &registro).await?;
            (hecho, json!({ "ok": true }))
        }
    };
    // Sin la cuenta, el lote no cambió nada (tampoco auditó).
    if !hecho {
        return Err(ErrorApi::NoEncontrado);
    }
    conexiones::borrar_grants(&ctx.env, &conectadas).await;
    json_ok(&respuesta)
}

/// Contexto de la sesión, solo si el actor puede administrar cuentas (si no, 403).
fn administrador(ctx: &RouteContext<DatosRuta>) -> Resultado<&Contexto> {
    let contexto = contexto(ctx)?;
    permisos::exigir(&contexto.actor, &Accion::AdministrarCuentas)?;
    Ok(contexto)
}

/// `:id` de la ruta; si no es un id válido, 404.
fn id_param(ctx: &RouteContext<DatosRuta>) -> Resultado<i64> {
    id_de_ruta(ctx.param("id").map(String::as_str).unwrap_or(""))
}

/// 422 en `equipo_id` si el equipo no existe.
async fn exigir_equipo(bd: &D1Database, equipo_id: i64) -> Resultado<()> {
    if equipos::existe(bd, equipo_id).await? {
        Ok(())
    } else {
        Err(ErrorApi::Validacion {
            mensaje: "El equipo no existe".to_string(),
            campo: Some("equipo_id".to_string()),
        })
    }
}

/// Por qué la edición no cambió ninguna fila, con los valores de ahora: ya no existe (404),
/// los cambios ya no son válidos (su 422) o dejarían al sistema sin administradores (422).
async fn motivo_sin_cambios(
    bd: &D1Database,
    admin: &Contexto,
    id: i64,
    cambios: &cuentas::CambiosUsuario,
) -> ErrorApi {
    let actual = match cuentas_bd::por_id(bd, id).await {
        Ok(Some(actual)) => actual,
        Ok(None) => return ErrorApi::NoEncontrado,
        Err(error) => return error,
    };
    match actual
        .estado()
        .and_then(|estado| cuentas::aplicar_cambios(admin.actor.id, id, &estado, cambios))
    {
        Err(error) => error,
        Ok(_) => cuentas::sin_administradores(cambios),
    }
}

/// Fila de auditoría del administrador. Va en el mismo lote que la operación (`datos`):
/// o quedan las dos o ninguna, y nunca se responde un error después de cambiar datos.
fn registro<'a>(
    admin: &Contexto,
    accion: &'a str,
    entidad: &'a str,
    detalle: &'a str,
) -> Registro<'a> {
    Registro {
        usuario_id: Some(admin.actor.id),
        accion,
        entidad,
        detalle,
        ahora_ms: admin.ahora_ms,
    }
}

fn a_json(valor: &impl serde::Serialize) -> Resultado<Value> {
    serde_json::to_value(valor).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))
}

/// Respuesta 201 con cuerpo JSON.
fn creado(valor: &Value) -> Resultado<Response> {
    Ok(json_ok(valor)?.with_status(CREADO))
}
