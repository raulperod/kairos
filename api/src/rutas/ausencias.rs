//! Ausencias y suplencias: `GET/POST /api/ausencias`, `GET /api/ausencias/:id/actividades`,
//! `PUT /api/ausencias/:id`, `POST /api/ausencias/:id/rechazar` y
//! `POST /api/ausencias/:id/cancelar`.
//!
//! Orden de comprobación, como en `pausas`: ruta (404) → permiso (403) → cuerpo (422) →
//! versión (409) → estado y reglas (422). Una ausencia de una cuenta desactivada no se ve: 404.
//! Cada escritura va en un lote con su auditoría (entidad `ausencia`); si otra petición la
//! cambió entre la carga y el lote, 409.

use super::series::{param, registro};
use super::{DatosRuta, alcance_autorizado, contexto, json_ok, leer_cuerpo};
use crate::actividades::Alcance;
use crate::ausencias::cuerpo;
use crate::ausencias::filas::{Ausencia, EstadoAusencia};
use crate::ausencias::reglas;
use crate::ausencias::resumen::{self, Actividades};
use crate::datos::ausencias::{Alta, AusenciaListada, Escritura};
use crate::datos::{self, ausencias as datos_ausencias};
use crate::entrada::{id_de_ruta, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, Persona, Rol};
use crate::reloj::instante_iso;
use chrono::NaiveDate;
use serde_json::{Value, json};
use worker::{D1Database, Request, Response, RouteContext};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;
/// Veces que se intenta un alta cuando otra, al mismo tiempo, toma el id calculado.
const INTENTOS_ALTA: u32 = 3;
const MENSAJE_PERSONA: &str = "La persona no es válida";
const MENSAJE_TERMINADA: &str = "La ausencia ya terminó";
const MENSAJE_CERRADA: &str = "La ausencia ya no se puede cambiar";
const MENSAJE_SOLICITUD: &str = "Una solicitud no lleva suplencias";

/// `GET /api/ausencias[?usuario=|equipo=]` → las ausencias del alcance, de la más nueva a la
/// más vieja (sin parámetros, las propias). Un alcance que no se puede ver: 404. Las de un
/// equipo son las de sus cuentas activas.
pub async fn listar(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let lista = match alcance_autorizado(&req, &bd, &contexto.actor).await? {
        Alcance::Persona(id) => datos_ausencias::listar(&bd, Some(id), None).await?,
        Alcance::Equipo(id) => datos_ausencias::listar(&bd, None, Some(id)).await?,
    };
    json_ok(&Value::Array(con_resumen(&bd, &lista, contexto.hoy).await?))
}

/// `POST /api/ausencias {usuario_id, desde, hasta, nota?, suplencias?}` → 201 con la ausencia.
///
/// La de uno mismo queda `solicitada` (también la de un jefe o de la administración: nadie
/// aprueba la suya) y no lleva suplencias (422). La de otra persona queda `aprobada` si el actor
/// puede decidirla (`DecidirAusencia`; si no, 403). Una cuenta que no existe o está desactivada
/// es 422 en `usuario_id` para la administración y 403 para los demás. Auditoría
/// `ausencia.solicitar` o `ausencia.registrar`.
pub async fn crear(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let hoy = contexto.hoy;
    let bd = datos::bd(&ctx.env)?;
    let valor = leer_cuerpo(&mut req).await?;
    let usuario_id = cuerpo::usuario_id(&valor)?;
    // La persona decide el estado; su equipo, quién puede suplirla.
    let (estado, equipo) = if usuario_id == actor.id {
        (EstadoAusencia::Solicitada, actor.equipo_id)
    } else {
        let persona = datos_ausencias::persona(&bd, usuario_id)
            .await?
            .filter(|p| p.activo == 1);
        let Some(persona) = persona else {
            permisos::exigir(actor, &Accion::AdministrarCuentas)?;
            return Err(validacion(MENSAJE_PERSONA, "usuario_id"));
        };
        let rol = Rol::desde_texto(&persona.rol)
            .ok_or_else(|| ErrorApi::Interno(format!("usuario {usuario_id}: rol ilegible")))?;
        let decidible = Persona {
            id: persona.id,
            equipo_id: persona.equipo_id,
        };
        permisos::exigir(
            actor,
            &Accion::DecidirAusencia {
                persona: &decidible,
                rol_persona: rol,
            },
        )?;
        (EstadoAusencia::Aprobada, persona.equipo_id)
    };
    let nueva = cuerpo::nueva_ausencia(&valor)?;
    reglas::validar_periodo(nueva.desde, nueva.hasta, hoy)?;
    let aprobada = estado == EstadoAusencia::Aprobada;
    if !aprobada && !nueva.suplencias.is_empty() {
        return Err(validacion(MENSAJE_SOLICITUD, "suplencias"));
    }
    let accion = if aprobada {
        "ausencia.registrar"
    } else {
        "ausencia.solicitar"
    };
    let ahora = instante_iso(contexto.ahora_ms);
    // El id es el mayor más uno: si otra alta lo tomó a la vez, se intenta con uno nuevo. Cada
    // intento valida otra vez (traslapes y suplentes): la alta que ganó pudo ser una ausencia
    // que se encima, o la de la suplente elegida. Solo una ausencia que se encima y apareció
    // entre la validación y el lote llega como 409. Lo que el reintento no ve: una solicitud de
    // la suplente que se aprueba (PUT) entre la validación y el lote queda como una suplencia
    // que no aplica, igual que si se aprobara después (la pantalla lo señala). Ya pasaba antes.
    let mut intentos = 1;
    let id = loop {
        let otras =
            datos_ausencias::encimadas(&bd, usuario_id, nueva.desde, nueva.hasta, None).await?;
        reglas::sin_encimarse(nueva.desde, nueva.hasta, &otras)?;
        let ausencia = Ausencia {
            id: datos_ausencias::proxima(&bd).await?,
            usuario_id,
            desde: nueva.desde,
            hasta: nueva.hasta,
        };
        let actividades = actividades_de(&bd, &ausencia, hoy).await?;
        let mut detalle = periodo(&ausencia);
        if aprobada {
            let (_, afectadas) = &actividades;
            validar_suplencias(
                &bd,
                &nueva.suplencias,
                afectadas,
                (usuario_id, equipo),
                ausencia.desde,
                ausencia.hasta,
            )
            .await?;
            con_suplencias(&mut detalle, &nueva.suplencias, &actividades.0);
        }
        let tramos = reglas::rearmar_tramos(&[], &nueva.suplencias, &ausencia, hoy);
        let detalle = detalle.to_string();
        let registro = registro(contexto, accion, "ausencia", &detalle);
        let fila = Escritura {
            estado,
            desde: ausencia.desde,
            hasta: ausencia.hasta,
            nota: nueva.nota.as_deref(),
            motivo_rechazo: None,
            decidida_por: aprobada.then_some(actor.id),
            decidida_en: aprobada.then_some(ahora.as_str()),
        };
        let alta = datos_ausencias::crear(
            &bd,
            ausencia.id,
            usuario_id,
            &fila,
            actor.id,
            &ahora,
            &tramos,
            &registro,
        )
        .await?;
        match alta {
            Alta::Creada => break ausencia.id,
            Alta::IdTomado if intentos < INTENTOS_ALTA => intentos += 1,
            Alta::IdTomado | Alta::Encimada => return Err(ErrorApi::Conflicto),
        }
    };
    Ok(responder(&bd, id, hoy).await?.with_status(CREADO))
}

/// `GET /api/ausencias/:id/actividades` → `{ausencia, actividades: [{serie_id, titulo,
/// categoria, fechas, suplente_id, suplencia_no_aplica}], sin_fechas}`: las series que lleva
/// sola la persona con fechas en el periodo y quién las cubre de hoy en adelante, más cuántas no
/// tienen fechas en él. Solo quien puede decidirla (403).
pub async fn actividades(_req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let actual = cargar(&bd, id).await?;
    exigir_decidir(&contexto.actor, &actual)?;
    let ausencia = actual.ausencia()?;
    let tramos = datos_ausencias::tramos_de_varias(&bd, &[id]).await?;
    let mut suplentes: Vec<i64> = tramos.iter().map(|t| t.suplente_id).collect();
    suplentes.sort_unstable();
    suplentes.dedup();
    let (_, aprobadas) = datos_ausencias::candidatas(&bd, &suplentes).await?;
    let (series, pausas, festivos) =
        datos_ausencias::series_solas(&bd, std::slice::from_ref(&ausencia)).await?;
    let (lista, _) = resumen::actividades(
        &ausencia,
        &series,
        &pausas,
        &festivos,
        &tramos,
        &aprobadas,
        contexto.hoy,
    );
    let filas = lista
        .con_fechas
        .iter()
        .map(|a| {
            let serie = series.iter().find(|s| s.id == a.serie_id);
            json!({
                "serie_id": a.serie_id,
                "titulo": serie.map(|s| s.titulo.clone()),
                "categoria": serie.and_then(|s| s.categoria()),
                "fechas": a.fechas,
                "suplente_id": a.suplente_id,
                "suplencia_no_aplica": a.suplencia_no_aplica,
            })
        })
        .collect::<Vec<_>>();
    json_ok(&json!({
        "ausencia": json_de(&actual, lista.resumen()),
        "actividades": filas,
        "sin_fechas": lista.sin_fechas,
    }))
}

/// `PUT /api/ausencias/:id {version, desde?, hasta?, nota?, suplencias, aprobar?}` → la
/// ausencia. Aprueba una `solicitada` (con `aprobar: true`; sin él, 422 en `aprobar`) o edita
/// una `aprobada` que no ha terminado (si terminó, 422 en `estado`). `suplencias` es cómo queda
/// de hoy en adelante: lo anterior a hoy no cambia (`reglas::rearmar_tramos`). Una solicitud
/// que pidió días ya pasados se aprueba desde hoy (`reglas::al_aprobar`): ese inicio queda en la
/// ausencia y en la bitácora, y solo se puede acortar. Auditoría
/// `ausencia.aprobar` o `ausencia.editar`; las suplencias van en el detalle solo al aprobar o si
/// cambian.
///
/// Si cambian las fechas, una suplencia reenviada tal como estaba guardada que ya no se puede
/// cubrir en el periodo nuevo se pausa sola en lugar de dar 422 (`reglas::pausadas_por_fechas`).
/// La respuesta lleva `pausadas_por_fechas: [{serie_id, titulo}]` (vacía si no hubo) y el
/// detalle de la bitácora, sus `serie_id`.
pub async fn guardar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let hoy = contexto.hoy;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let actual = cargar(&bd, id).await?;
    exigir_decidir(actor, &actual)?;
    let pedido = cuerpo::edicion_ausencia(&leer_cuerpo(&mut req).await?)?;
    exigir_version(&actual, pedido.version)?;
    let estado = estado_de(&actual)?;
    let aprobar = match estado {
        EstadoAusencia::Solicitada if pedido.aprobar => true,
        EstadoAusencia::Solicitada => {
            return Err(validacion(
                "Una solicitud se aprueba o se rechaza",
                "aprobar",
            ));
        }
        EstadoAusencia::Aprobada => false,
        EstadoAusencia::Rechazada | EstadoAusencia::Cancelada => {
            return Err(validacion(MENSAJE_CERRADA, "estado"));
        }
    };
    let guardada = actual.ausencia()?;
    exigir_no_terminada(&guardada, hoy)?;
    // Una solicitud que pidió días ya pasados se aprueba desde hoy: lo pasado no cambia.
    let tardia = aprobar && guardada.desde < hoy;
    let vieja = if aprobar {
        reglas::al_aprobar(&guardada, hoy)
    } else {
        guardada
    };
    let desde = pedido.desde.unwrap_or(vieja.desde);
    let desde = if tardia { desde.max(hoy) } else { desde };
    let hasta = pedido.hasta.unwrap_or(vieja.hasta);
    reglas::validar_edicion(&vieja, desde, hasta, hoy)?;
    if (desde, hasta) != (vieja.desde, vieja.hasta) {
        let otras =
            datos_ausencias::encimadas(&bd, vieja.usuario_id, desde, hasta, Some(id)).await?;
        reglas::sin_encimarse(desde, hasta, &otras)?;
    }
    let nueva = Ausencia {
        desde,
        hasta,
        ..vieja
    };
    let actividades = actividades_de(&bd, &nueva, hoy).await?;
    let actuales = datos_ausencias::tramos_de_varias(&bd, &[id]).await?;
    let guardadas = reglas::suplencias_desde(&actuales, vieja.desde.max(hoy));
    // Con fechas nuevas, una suplencia reenviada tal como estaba que ya no se puede cubrir (la
    // serie ya no cae en el periodo o la suplente se ausenta en él) se pausa sola, sin 422.
    let pausadas = if (desde, hasta) != (vieja.desde, vieja.hasta) {
        let (_, aprobadas) =
            datos_ausencias::candidatas(&bd, &suplentes_de(&pedido.suplencias)).await?;
        reglas::pausadas_por_fechas(
            &pedido.suplencias,
            &guardadas,
            &actividades.1,
            &aprobadas,
            desde.max(hoy),
            hasta,
        )
    } else {
        Vec::new()
    };
    let suplencias: Vec<(i64, i64)> = pedido
        .suplencias
        .iter()
        .copied()
        .filter(|par| !pausadas.contains(par))
        .collect();
    validar_suplencias(
        &bd,
        &suplencias,
        &actividades.1,
        (vieja.usuario_id, actual.equipo_id),
        desde.max(hoy),
        hasta,
    )
    .await?;
    let ajustados = reglas::ajustar_al_periodo(&actuales, &vieja, &nueva);
    let tramos = reglas::rearmar_tramos(&ajustados, &suplencias, &nueva, hoy);
    let mut pedidas = suplencias.clone();
    pedidas.sort_unstable();
    let cambian = aprobar || guardadas != pedidas;
    let mut detalle = periodo(&nueva);
    if cambian {
        con_suplencias(&mut detalle, &pedidas, &actividades.0);
    }
    let mut pausadas_ids: Vec<i64> = pausadas.iter().map(|(serie, _)| *serie).collect();
    pausadas_ids.sort_unstable();
    if !pausadas_ids.is_empty() {
        detalle["pausadas_por_fechas"] = json!(pausadas_ids);
    }
    let accion = if aprobar {
        "ausencia.aprobar"
    } else {
        "ausencia.editar"
    };
    let detalle = detalle.to_string();
    let registro = registro(contexto, accion, "ausencia", &detalle);
    let ahora = instante_iso(contexto.ahora_ms);
    let nota = match &pedido.nota {
        None => actual.nota.as_deref(),
        Some(nota) => nota.as_deref(),
    };
    let fila = Escritura {
        estado: EstadoAusencia::Aprobada,
        desde,
        hasta,
        nota,
        motivo_rechazo: None,
        decidida_por: if aprobar {
            Some(actor.id)
        } else {
            actual.decidida_por
        },
        decidida_en: if aprobar {
            Some(ahora.as_str())
        } else {
            actual.decidida_en.as_deref()
        },
    };
    let reemplazo = (tramos != actuales).then_some(tramos.as_slice());
    if !datos_ausencias::escribir(&bd, id, actual.version, &fila, &ahora, reemplazo, &registro)
        .await?
    {
        return Err(ErrorApi::Conflicto);
    }
    // Lo que se pausó solo, para que la pantalla lo anuncie: `[{serie_id, titulo}]`.
    let titulos = if pausadas_ids.is_empty() {
        Vec::new()
    } else {
        datos_ausencias::series_solas(&bd, std::slice::from_ref(&vieja))
            .await?
            .0
    };
    let pausadas_json: Vec<Value> = pausadas_ids
        .iter()
        .map(|serie_id| {
            let titulo = titulos
                .iter()
                .find(|s| s.id == *serie_id)
                .map(|s| s.titulo.clone());
            json!({ "serie_id": serie_id, "titulo": titulo })
        })
        .collect();
    let mut escrita = escrita_json(&bd, id, hoy).await?;
    escrita["pausadas_por_fechas"] = Value::Array(pausadas_json);
    json_ok(&escrita)
}

/// `POST /api/ausencias/:id/rechazar {version, motivo?}` → la ausencia. Solo una `solicitada`
/// (si no, 422 en `estado`). Auditoría `ausencia.rechazar`, sin el motivo: se guarda en la
/// ausencia pero no va a la bitácora.
pub async fn rechazar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let actual = cargar(&bd, id).await?;
    exigir_decidir(&contexto.actor, &actual)?;
    let pedido = cuerpo::rechazo(&leer_cuerpo(&mut req).await?)?;
    exigir_version(&actual, pedido.version)?;
    if estado_de(&actual)? != EstadoAusencia::Solicitada {
        return Err(validacion("Solo se rechaza una solicitud", "estado"));
    }
    let ausencia = actual.ausencia()?;
    let detalle = periodo(&ausencia).to_string();
    let registro = registro(contexto, "ausencia.rechazar", "ausencia", &detalle);
    let ahora = instante_iso(contexto.ahora_ms);
    let fila = Escritura {
        estado: EstadoAusencia::Rechazada,
        desde: ausencia.desde,
        hasta: ausencia.hasta,
        nota: actual.nota.as_deref(),
        motivo_rechazo: pedido.motivo.as_deref(),
        decidida_por: Some(contexto.actor.id),
        decidida_en: Some(&ahora),
    };
    if !datos_ausencias::escribir(&bd, id, actual.version, &fila, &ahora, None, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    responder(&bd, id, contexto.hoy).await
}

/// `POST /api/ausencias/:id/cancelar {version}` → la ausencia.
///
/// La persona retira la suya mientras siga `solicitada` (queda `cancelada`; auditoría
/// `ausencia.retirar`); una aprobada no (403: nadie decide la suya). Quien puede decidirla
/// cancela una `aprobada` que no ha terminado (`reglas::cancelar`): antes de empezar o si empezó
/// hoy queda `cancelada`; ya empezada, se acorta a ayer con sus tramos (auditoría
/// `ausencia.cancelar`). Una terminada, 422 en `estado`; una solicitud ajena se rechaza, no se
/// cancela (422).
pub async fn cancelar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let hoy = contexto.hoy;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let actual = cargar(&bd, id).await?;
    let estado = estado_de(&actual)?;
    let retirar = actual.usuario_id == actor.id && estado == EstadoAusencia::Solicitada;
    if !retirar {
        exigir_decidir(actor, &actual)?;
    }
    let version = cuerpo::cancelacion(&leer_cuerpo(&mut req).await?)?;
    exigir_version(&actual, version)?;
    let vieja = actual.ausencia()?;
    let (estado_nuevo, hasta, tramos, accion) = if retirar {
        (
            EstadoAusencia::Cancelada,
            vieja.hasta,
            None,
            "ausencia.retirar",
        )
    } else {
        match estado {
            EstadoAusencia::Solicitada => {
                return Err(validacion(
                    "Una solicitud se rechaza, no se cancela",
                    "estado",
                ));
            }
            EstadoAusencia::Rechazada | EstadoAusencia::Cancelada => {
                return Err(validacion(MENSAJE_CERRADA, "estado"));
            }
            EstadoAusencia::Aprobada => {
                exigir_no_terminada(&vieja, hoy)?;
                match reglas::cancelar(&vieja, hoy) {
                    reglas::Cancelacion::Cancelar => (
                        EstadoAusencia::Cancelada,
                        vieja.hasta,
                        None,
                        "ausencia.cancelar",
                    ),
                    reglas::Cancelacion::AcortarA(hasta) => {
                        let actuales = datos_ausencias::tramos_de_varias(&bd, &[id]).await?;
                        let tramos = reglas::recortar_tramos(&actuales, hasta);
                        (
                            EstadoAusencia::Aprobada,
                            hasta,
                            Some(tramos),
                            "ausencia.cancelar",
                        )
                    }
                }
            }
        }
    };
    let detalle = periodo(&Ausencia { hasta, ..vieja }).to_string();
    let registro = registro(contexto, accion, "ausencia", &detalle);
    let ahora = instante_iso(contexto.ahora_ms);
    let fila = Escritura {
        estado: estado_nuevo,
        desde: vieja.desde,
        hasta,
        nota: actual.nota.as_deref(),
        motivo_rechazo: actual.motivo_rechazo.as_deref(),
        decidida_por: actual.decidida_por,
        decidida_en: actual.decidida_en.as_deref(),
    };
    let escrita = datos_ausencias::escribir(
        &bd,
        id,
        actual.version,
        &fila,
        &ahora,
        tramos.as_deref(),
        &registro,
    )
    .await?;
    if !escrita {
        return Err(ErrorApi::Conflicto);
    }
    responder(&bd, id, hoy).await
}

/// La ausencia `id` de una cuenta activa; si no, 404.
async fn cargar(bd: &D1Database, id: i64) -> Resultado<AusenciaListada> {
    datos_ausencias::listada(bd, id)
        .await?
        .filter(|a| a.activo == 1)
        .ok_or(ErrorApi::NoEncontrado)
}

/// 403 si el actor no puede decidir la ausencia (`DecidirAusencia`).
fn exigir_decidir(actor: &Actor, ausencia: &AusenciaListada) -> Resultado<()> {
    permisos::exigir(
        actor,
        &Accion::DecidirAusencia {
            persona: &ausencia.persona(),
            rol_persona: ausencia.rol()?,
        },
    )
}

/// 409 si el cliente tiene otra versión.
fn exigir_version(actual: &AusenciaListada, version: i64) -> Resultado<()> {
    if actual.version == version {
        Ok(())
    } else {
        Err(ErrorApi::Conflicto)
    }
}

/// 422 en `estado` si la ausencia ya terminó: no se edita ni se cancela (`reglas` supone que
/// no ha terminado).
fn exigir_no_terminada(ausencia: &Ausencia, hoy: NaiveDate) -> Resultado<()> {
    if ausencia.hasta < hoy {
        Err(validacion(MENSAJE_TERMINADA, "estado"))
    } else {
        Ok(())
    }
}

fn estado_de(ausencia: &AusenciaListada) -> Resultado<EstadoAusencia> {
    EstadoAusencia::desde_texto(&ausencia.estado).ok_or_else(|| {
        ErrorApi::Interno(format!(
            "ausencia {}: estado {}",
            ausencia.id, ausencia.estado
        ))
    })
}

/// Las actividades de la ausencia (ver `resumen::actividades`), con las series que lleva sola
/// la persona.
async fn actividades_de(
    bd: &D1Database,
    ausencia: &Ausencia,
    hoy: NaiveDate,
) -> Resultado<(Actividades, Vec<i64>)> {
    let (series, pausas, festivos) =
        datos_ausencias::series_solas(bd, std::slice::from_ref(ausencia)).await?;
    Ok(resumen::actividades(
        ausencia,
        &series,
        &pausas,
        &festivos,
        &[],
        &[],
        hoy,
    ))
}

/// Las suplentes de `pedido`, sin repetir.
fn suplentes_de(pedido: &[(i64, i64)]) -> Vec<i64> {
    let mut ids: Vec<i64> = pedido.iter().map(|(_, suplente)| *suplente).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// `reglas::validar_suplencias` con lo que hace falta de D1 (las suplentes y sus ausencias
/// aprobadas).
async fn validar_suplencias(
    bd: &D1Database,
    pedido: &[(i64, i64)],
    afectadas: &[i64],
    ausente: (i64, Option<i64>),
    desde: NaiveDate,
    hasta: NaiveDate,
) -> Resultado<()> {
    if pedido.is_empty() {
        return Ok(());
    }
    let (candidatas, aprobadas) = datos_ausencias::candidatas(bd, &suplentes_de(pedido)).await?;
    reglas::validar_suplencias(
        pedido,
        afectadas,
        ausente,
        &candidatas,
        &aprobadas,
        desde,
        hasta,
    )
}

/// `{usuario_id, desde, hasta}` del detalle de auditoría.
fn periodo(ausencia: &Ausencia) -> Value {
    json!({
        "usuario_id": ausencia.usuario_id,
        "desde": ausencia.desde.to_string(),
        "hasta": ausencia.hasta.to_string(),
    })
}

/// Agrega al detalle las suplencias de hoy en adelante (por serie) y cuántas actividades quedan
/// cubiertas y pausadas con ellas.
fn con_suplencias(detalle: &mut Value, pedido: &[(i64, i64)], actividades: &Actividades) {
    let mut pedido = pedido.to_vec();
    pedido.sort_unstable();
    let series: Vec<i64> = pedido.iter().map(|(serie, _)| *serie).collect();
    let (cubiertas, pausadas) = actividades.resumen_con(&series);
    detalle["suplencias"] = pedido
        .iter()
        .map(|(serie_id, suplente_id)| json!({ "serie_id": serie_id, "suplente_id": suplente_id }))
        .collect();
    detalle["cubiertas"] = json!(cubiertas);
    detalle["pausadas"] = json!(pausadas);
}

/// La ausencia `id` recién escrita, con su resumen.
async fn responder(bd: &D1Database, id: i64, hoy: NaiveDate) -> Resultado<Response> {
    json_ok(&escrita_json(bd, id, hoy).await?)
}

/// La ausencia `id` recién escrita, en JSON con su resumen.
async fn escrita_json(bd: &D1Database, id: i64, hoy: NaiveDate) -> Resultado<Value> {
    let escrita = datos_ausencias::listada(bd, id)
        .await?
        .ok_or_else(|| ErrorApi::Interno(format!("ausencia {id} recién escrita sin cargar")))?;
    let mut con = con_resumen(bd, std::slice::from_ref(&escrita), hoy).await?;
    Ok(con.pop().unwrap_or(Value::Null))
}

/// Las ausencias en JSON con su resumen (`cubiertas`, `pausadas`): las series que lleva sola
/// cada persona con fechas en el periodo, con algún tramo o sin él.
async fn con_resumen(
    bd: &D1Database,
    lista: &[AusenciaListada],
    hoy: NaiveDate,
) -> Resultado<Vec<Value>> {
    let ausencias = lista
        .iter()
        .map(AusenciaListada::ausencia)
        .collect::<Resultado<Vec<_>>>()?;
    let ids: Vec<i64> = lista.iter().map(|a| a.id).collect();
    let (series, pausas, festivos) = datos_ausencias::series_solas(bd, &ausencias).await?;
    let tramos = datos_ausencias::tramos_de_varias(bd, &ids).await?;
    lista
        .iter()
        .zip(&ausencias)
        .map(|(fila, ausencia)| {
            let (actividades, _) =
                resumen::actividades(ausencia, &series, &pausas, &festivos, &tramos, &[], hoy);
            Ok(json_de(fila, actividades.resumen()))
        })
        .collect()
}

/// Una ausencia en las respuestas.
fn json_de(a: &AusenciaListada, (cubiertas, pausadas): (usize, usize)) -> Value {
    json!({
        "id": a.id,
        "usuario_id": a.usuario_id,
        "nombre": a.nombre,
        "desde": a.desde,
        "hasta": a.hasta,
        "estado": a.estado,
        "nota": a.nota,
        "motivo_rechazo": a.motivo_rechazo,
        "creada_por": a.creada_por,
        "creada_por_nombre": a.creada_por_nombre,
        "creada_en": a.creada_en,
        "decidida_por": a.decidida_por,
        "decidida_por_nombre": a.decidida_por_nombre,
        "decidida_en": a.decidida_en,
        "version": a.version,
        "cubiertas": cubiertas,
        "pausadas": pausadas,
    })
}
