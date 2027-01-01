//! `GET /api/reporte?desde&hasta[&usuario|equipo][&texto][&categoria][&estado]` → `Reporte`.

use super::busqueda::filtros_de;
use super::estadisticas::cargar;
use super::guardia::zona_horaria;
use super::series::a_json;
use super::{DatosRuta, alcance_autorizado, contexto, json_ok};
use crate::actividades::a_cargo::nombre_de_equipo;
use crate::actividades::{
    Alcance, EncabezadoReporte, Reporte, armar_reporte, detalle_exportacion,
    filtros_del_encabezado, libro, marcar_cubiertas_por, nombre_archivo, personas_del_alcance,
};
use crate::datos::{self, auditoria, equipos, personas};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, Persona};
use crate::reloj::{fecha_local, hora_local, instante_iso};
use chrono::Datelike;
use worker::{D1Database, Request, Response, RouteContext, console_error};

/// Encabezado, estadísticas y filas (en orden cronológico) del alcance en [desde, hasta]
/// (366 días como máximo). Orden: filtros (422) → alcance (422 / 404) → exportar (404) →
/// más de 20 000 filas (422). Una serie con datos que no se pueden convertir se omite (y se
/// anota en la bitácora).
///
/// La web lo pide solo para armar el PDF: queda en la bitácora como `reporte.exportar` (`pdf`).
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let reporte = armar(&req, &ctx).await?;
    let respuesta = json_ok(&a_json(&reporte)?)?;
    anotar_exportacion(&ctx, "pdf", &reporte).await?;
    Ok(respuesta)
}

/// `GET /api/reportes/xlsx`: los mismos parámetros, autorización y errores (en JSON) que
/// [`ver`], pero responde el libro de Excel como descarga. Queda en la bitácora como
/// `reporte.exportar` (`xlsx`).
pub async fn xlsx(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let reporte = armar(&req, &ctx).await?;
    let bytes = libro(&reporte)?;
    anotar_exportacion(&ctx, "xlsx", &reporte).await?;
    let nombre = nombre_archivo(reporte.encabezado.desde, reporte.encabezado.hasta);
    let mut respuesta = Response::from_bytes(bytes)
        .map_err(|e| ErrorApi::Interno(format!("respuesta xlsx: {e}")))?;
    let cabeceras = respuesta.headers_mut();
    for (clave, valor) in [
        ("Content-Type", TIPO_XLSX.to_string()),
        (
            "Content-Disposition",
            format!("attachment; filename=\"{nombre}\""),
        ),
    ] {
        cabeceras
            .set(clave, &valor)
            .map_err(|e| ErrorApi::Interno(format!("{clave}: {e}")))?;
    }
    Ok(respuesta)
}

/// Anota en la bitácora que el actor exportó `reporte` en `formato`. Si la anotación falla,
/// queda en los registros del Worker y la exportación sigue (como el resto de la bitácora).
async fn anotar_exportacion(
    ctx: &RouteContext<DatosRuta>,
    formato: &str,
    reporte: &Reporte,
) -> Resultado<()> {
    let contexto = contexto(ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let detalle = detalle_exportacion(formato, &reporte.encabezado, reporte.filas.len());
    auditoria::anotar_usuario(
        &bd,
        contexto.actor.id,
        "reporte.exportar",
        &detalle,
        contexto.ahora_ms,
    )
    .await;
    Ok(())
}

/// Tipo de contenido de un libro de Excel (.xlsx).
const TIPO_XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/// El reporte de la petición, ya autorizado (ver [`ver`]).
async fn armar(req: &Request, ctx: &RouteContext<DatosRuta>) -> Resultado<Reporte> {
    let contexto = contexto(ctx)?;
    let (filtros, texto) = filtros_de(req)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(req, &bd, &contexto.actor).await?;
    let de_quien = de_quien(&bd, &contexto.actor, alcance).await?;
    let zona = zona_horaria(&ctx.env)?;
    let (periodo, aparte) = cargar(&bd, &contexto.actor, alcance, &filtros, contexto.hoy).await?;
    let para_rachas = aparte.as_ref().unwrap_or(&periodo);
    let instante = instante_iso(contexto.ahora_ms);
    let fecha = fecha_local(&instante, &zona)?;
    let encabezado = EncabezadoReporte {
        de_quien,
        desde: filtros.desde,
        hasta: filtros.hasta,
        filtros: filtros_del_encabezado(
            &filtros,
            texto.as_deref(),
            &periodo.cargado(),
            contexto.hoy,
            &zona,
        ),
        // "13/11/2026 13:45"
        generado: format!(
            "{:02}/{:02}/{:04} {}",
            fecha.day(),
            fecha.month(),
            fecha.year(),
            hora_local(&instante, &zona)?
        ),
    };
    let del_alcance = personas_del_alcance(alcance, &periodo.pertenencias, &periodo.responsables);
    let mut reporte = armar_reporte(
        &periodo.cargado(),
        &para_rachas.cargado(),
        &del_alcance,
        &filtros,
        encabezado,
        contexto.hoy,
        &zona,
    )?;
    for (serie_id, motivo) in &reporte.descartadas {
        console_error!("reporte: se omitió la serie {serie_id}: {motivo}");
    }
    marcar_cubiertas_por(&mut reporte.filas, contexto.actor.id);
    Ok(reporte)
}

/// Autoriza exportar el alcance (`ExportarDe` o `ExportarEquipo`; si no, 404) y dice de quién
/// es: "Mis actividades", el nombre de la persona o "Equipo {nombre}" (con `nombre_de_equipo`,
/// que no repite "Equipo" si el nombre ya lo trae).
async fn de_quien(bd: &D1Database, actor: &Actor, alcance: Alcance) -> Resultado<String> {
    let nombre = match alcance {
        Alcance::Persona(id) if id == actor.id => {
            permisos::puede(actor, &Accion::ExportarDe(&Persona::de(actor)))
                .then(|| "Mis actividades".to_string())
        }
        Alcance::Persona(id) => personas::activa(bd, id)
            .await?
            .filter(|fila| permisos::puede(actor, &Accion::ExportarDe(&fila.persona())))
            .map(|fila| fila.nombre),
        Alcance::Equipo(id) if permisos::puede(actor, &Accion::ExportarEquipo(Some(id))) => {
            equipos::nombre(bd, id)
                .await?
                .map(|nombre| nombre_de_equipo(&nombre))
        }
        Alcance::Equipo(_) => None,
    };
    nombre.ok_or(ErrorApi::NoEncontrado)
}
