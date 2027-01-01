//! Series: `POST /api/series/vista-previa`, `GET/POST /api/series`,
//! `GET/PATCH/DELETE /api/series/:id` y `POST /api/series/:id/cortar` (las ocurrencias están
//! en `ocurrencias` y las pausas en `pausas`).
//!
//! Primero se carga lo necesario y después se decide con `permisos`. Lo que el actor no puede
//! ver responde 404, igual que lo que no existe; lo que puede ver pero no modificar, 403.

use super::guardia::{Contexto, zona_horaria};
use super::{DatosRuta, alcance_autorizado, contexto, json_ok, leer_cuerpo, parametro};
use crate::actividades::{self, ACargoPedido, Eliminacion, FilaPausa, FilaSerie, Lector};
use crate::auth::mcp;
use crate::datos::auditoria::Registro;
use crate::datos::personas::FilaPersona;
use crate::datos::{self, series};
use crate::entrada::{id_de_ruta, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, DatosSerie, Persona};
use crate::recurrencia::Serie;
use serde_json::{Value, json};
use worker::{D1Database, Request, Response, RouteContext, console_log};

/// Estado de una respuesta de alta.
const CREADO: u16 = 201;

const MENSAJE_RESPONSABLE: &str = "El responsable no es válido";
const MENSAJE_EQUIPO: &str = "El equipo no es válido";

/// Campo del error de una persona que no es una cuenta activa: `responsable_id` si el cuerpo
/// pidió con la clave vieja; si no, `a_cargo`.
fn campo_a_cargo(cuerpo: &Value) -> &'static str {
    if cuerpo.get("responsable_id").is_some_and(|v| !v.is_null()) {
        "responsable_id"
    } else {
        "a_cargo"
    }
}

/// Autoriza el `a_cargo` pedido y devuelve el equipo de los responsables (el de la serie).
///
/// - Solo el actor: sin permiso extra; su equipo.
/// - Una persona ajena: si no es una cuenta activa, 422 en `campo` solo para quien puede
///   `AdministrarCuentas` y 403 para los demás (no se revela qué ids son cuentas activas); si
///   lo es, `AsignarA` (403). Su equipo actual.
/// - Dos o más: todas cuentas activas (si no, como arriba) y `AsignarVarios` (403), que exige
///   un mismo equipo; ese equipo.
/// - El equipo: que exista (si no, como arriba) y `AsignarEquipo` (403); ese equipo.
async fn autorizar_a_cargo(
    bd: &D1Database,
    actor: &Actor,
    a_cargo: &ACargoPedido,
    campo: &str,
) -> Resultado<Option<i64>> {
    let no_valido = |mensaje: &str| -> Resultado<Option<i64>> {
        permisos::exigir(actor, &Accion::AdministrarCuentas)?;
        Err(validacion(mensaje, campo))
    };
    match a_cargo {
        ACargoPedido::Personas(ids) if ids.as_slice() == [actor.id] => Ok(actor.equipo_id),
        ACargoPedido::Personas(ids) if ids.len() == 1 => {
            let Some(responsable) = datos::personas::activa(bd, ids[0]).await? else {
                return no_valido(MENSAJE_RESPONSABLE);
            };
            permisos::exigir(actor, &Accion::AsignarA(&responsable.persona()))?;
            Ok(responsable.equipo_id)
        }
        ACargoPedido::Personas(ids) => {
            let activas = datos::personas::activas_de(bd, ids).await?;
            if activas.len() != ids.len() {
                return no_valido(MENSAJE_RESPONSABLE);
            }
            let personas: Vec<Persona> = activas.iter().map(FilaPersona::persona).collect();
            permisos::exigir(actor, &Accion::AsignarVarios(&personas))?;
            // `AsignarVarios` ya exigió que todas compartan un equipo.
            Ok(personas.first().and_then(|p| p.equipo_id))
        }
        ACargoPedido::Equipo(equipo_id) => {
            if !datos::equipos::existe(bd, *equipo_id).await? {
                return no_valido(MENSAJE_EQUIPO);
            }
            permisos::exigir(actor, &Accion::AsignarEquipo(*equipo_id))?;
            Ok(Some(*equipo_id))
        }
    }
}

/// `POST /api/series/vista-previa {regla_*, fecha_inicio, fecha_fin?, si_no_habil?}` →
/// [`actividades::VistaPrevia`]: hasta 5 fechas desde `max(hoy, fecha_inicio)`, por qué se movió
/// cada una, las que se saltan y el plazo máximo de la regla. No escribe nada.
pub async fn vista_previa(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    permisos::exigir(&contexto.actor, &Accion::CrearPropia)?;
    let serie = actividades::serie_de_vista_previa(&leer_cuerpo(&mut req).await?)?;
    let festivos = datos::festivos::todos(&datos::bd(&ctx.env)?).await?;
    let si_no_habil = serie.si_no_habil;
    let serie = serie.con_habiles(si_no_habil, festivos);
    json_ok(&a_json(&actividades::vista_previa(&serie, contexto.hoy))?)
}

/// `POST /api/series` → 201 con la serie ([`FilaSerie::json`]). Orden: cuerpo (422) →
/// [`autorizar_a_cargo`] (403 / 422 en `a_cargo` o `responsable_id`) → categoría del equipo de
/// los responsables (422 en `categoria_id`). `equipo_id` es ese equipo: el común de las
/// personas, o el equipo pedido. En modo MCP, tras el cuerpo, solo se admite a cargo del
/// propio usuario (403).
///
/// [`FilaSerie::json`]: crate::actividades::FilaSerie::json
pub async fn crear(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    permisos::exigir(actor, &Accion::CrearPropia)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    let nueva = actividades::nueva_serie(&cuerpo, actor.id)?;
    if contexto.mcp.is_some() && !mcp::crea_personal(&nueva.a_cargo, actor.id) {
        return Err(ErrorApi::SinPermisoMcp(mcp::MENSAJE_CREAR_PERSONAL));
    }
    let bd = datos::bd(&ctx.env)?;
    let equipo_responsable =
        autorizar_a_cargo(&bd, actor, &nueva.a_cargo, campo_a_cargo(&cuerpo)).await?;
    if let Some(categoria_id) = nueva.categoria_id {
        let categoria = datos::categorias::por_id(&bd, categoria_id).await?;
        actividades::categoria_del_equipo(categoria.map(|c| c.equipo_id), equipo_responsable)?;
    }
    // Sin el título: puede traer datos sensibles.
    let mut detalle = nueva.a_cargo.detalle(false);
    detalle.insert(
        "regla_tipo".to_string(),
        json!(nueva.serie.regla.a_campos().tipo),
    );
    detalle.insert(
        "fecha_inicio".to_string(),
        json!(nueva.serie.fecha_inicio.to_string()),
    );
    let detalle = mcp::con_via_mcp(&Value::Object(detalle).to_string(), contexto.mcp.as_ref());
    let registro = registro(contexto, "serie.crear", "serie", &detalle);
    let fila = series::crear(
        &bd,
        &nueva,
        actor.id,
        equipo_responsable,
        contexto.ahora_ms,
        &registro,
    )
    .await?;
    // `crear` no carga quién está a cargo (con nombres): se lee la serie ya escrita.
    let escrita = series::para_editar(&bd, fila.id)
        .await?
        .ok_or_else(|| ErrorApi::Interno(format!("serie {} recién creada sin cargar", fila.id)))?;
    Ok(json_ok(&escrita.serie.json()?)?.with_status(CREADO))
}

/// `GET /api/series[?usuario=|equipo=]` → las series del alcance (sin parámetros, el actor) sin
/// las eliminadas, de la más nueva a la más vieja. Alcance que no se puede ver: 404.
pub async fn listar(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let bd = datos::bd(&ctx.env)?;
    let alcance = alcance_autorizado(&req, &bd, &contexto.actor).await?;
    let mut filas = series::vigentes_del_alcance(&bd, alcance, contexto.hoy).await?;
    actividades::solo_las_que_ve(&mut filas, &contexto.actor, alcance);
    let mut lista = Vec::with_capacity(filas.len());
    for fila in &filas {
        // Una serie sin `a_cargo` (datos inconsistentes) se omite, como en Hoy, en vez de
        // dejar sin lista a todo el alcance.
        if fila.a_cargo.is_none() {
            console_log!("series: se omitió la serie {} (sin a cargo)", fila.id);
            continue;
        }
        lista.push(fila.json_lista()?);
    }
    json_ok(&Value::Array(lista))
}

/// `GET /api/series/:id[?fecha=AAAA-MM-DD]` → el detalle de la serie. Orden: ruta (404) →
/// `fecha` (422) → la serie de cualquier responsable (404) → `VerSerie` o haber sido suplente en
/// ella ([`fue_suplente_si_decide`]; 404, sin revelar que existe) → en modo MCP, que la tenga a
/// cargo o haya sido suplente en ella (404). Si la fecha no se genera ni tiene fila
/// (o la serie está eliminada y la fecha quedó sin resolver), o si quien pide no puede leer esa
/// fecha, 200 con `ocurrencia: null`.
pub async fn ver(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let fecha = parametro(&req, "fecha")?
        .map(|texto| {
            actividades::fecha_estricta(&texto).ok_or_else(|| {
                validacion(
                    "La fecha debe tener el formato AAAA-MM-DD y existir en el calendario",
                    "fecha",
                )
            })
        })
        .transpose()?;
    let bd = datos::bd(&ctx.env)?;
    let carga = series::detalle(&bd, id, fecha)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let datos_permiso = carga.serie.datos_permiso()?;
    let fue_suplente = fue_suplente_si_decide(&bd, contexto, id, &datos_permiso).await?;
    if !permisos::puede_ver_serie(&contexto.actor, &datos_permiso, fue_suplente) {
        return Err(ErrorApi::NoEncontrado);
    }
    if !fue_suplente {
        exigir_a_cargo_mcp(contexto, &carga.serie)?;
    }
    let zona = zona_horaria(&ctx.env)?;
    let lector = if contexto.mcp.is_some() {
        Lector::Ia
    } else {
        Lector::Persona
    };
    let detalle = actividades::armar_detalle(
        &carga.carga(),
        &contexto.actor,
        lector,
        fecha,
        contexto.hoy,
        &zona,
    )?;
    json_ok(&a_json(&detalle)?)
}

/// `PATCH /api/series/:id {titulo?, descripcion?, prioridad?, categoria_id?, subtareas?,
/// plazo_dias?}` → la serie como en el detalle, con sus `subtareas`. Orden: ruta (404) →
/// [`cargar_editable`] (404, 403, 409) → cuerpo (422) → categoría del equipo de la serie
/// (`FilaSerie::equipo_sin_cambio`; 422 en `categoria_id`) → subtareas de esta serie (422 en
/// `subtareas`) → plazo contra la regla guardada (422 en `plazo_dias`). En modo MCP la carga ya
/// exige tenerla a cargo (404) y, tras ella, la serie debe ser personal (403). Si la serie se
/// eliminó entre la carga y el lote, o si viene el plazo y su regla cambió (un corte en sitio), 409.
pub async fn editar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    exigir_personal_mcp(contexto, &cargada.serie)?;
    let edicion = actividades::edicion_serie(&leer_cuerpo(&mut req).await?)?;
    if let Some(Some(categoria_id)) = edicion.categoria_id {
        let categoria = datos::categorias::por_id(&bd, categoria_id).await?;
        actividades::categoria_del_equipo(
            categoria.map(|c| c.equipo_id),
            cargada.serie.equipo_sin_cambio()?,
        )?;
    }
    if let Some(subtareas) = &edicion.subtareas {
        actividades::subtareas_de_la_serie(subtareas, &cargada.subtareas)?;
    }
    if let Some(plazo_dias) = edicion.plazo_dias {
        let pausas: Vec<&FilaPausa> = cargada.pausas.iter().collect();
        actividades::plazo_editado(&cargada.serie, &pausas, plazo_dias)?;
    }
    // Solo los nombres de los campos: los valores pueden traer datos sensibles.
    let detalle = mcp::con_via_mcp(
        &json!({ "campos": edicion.campos() }).to_string(),
        contexto.mcp.as_ref(),
    );
    let registro = registro(contexto, "serie.editar", "serie", &detalle);
    if !series::editar(&bd, id, &edicion, &cargada.serie, &registro).await? {
        return Err(ErrorApi::Conflicto);
    }
    responder_serie(&bd, id).await
}

/// `POST /api/series/:id/cortar {desde, regla_*?, fecha_fin?, hora?, duracion_min?,
/// a_cargo? | responsable_id?, arrastrar?, plazo_dias?, si_no_habil?}` → 201 con la serie nueva, o
/// 200 con la misma si nada toca antes de `desde` (en sitio). Orden: ruta (404) → [`cargar_editable`] (404, 403, 409) →
/// cuerpo (422) → si `a_cargo` cambia (la misma lista en otro orden no es un cambio),
/// [`autorizar_a_cargo`] como en el alta (403 / 422) → plan del corte (422 en `desde`, o en
/// `plazo_dias` si el plazo, el pedido o el guardado, no cabe en la regla resultante). Si
/// otra petición cambió la serie entre la carga y el lote, 409.
/// En modo MCP: la carga ya exige tenerla a cargo (404); tras ella, serie personal (403); sin
/// `regla_*` ni `si_no_habil` (422); `a_cargo`, si viene,
/// solo el usuario (403), y corte en el inicio o en una `unica` (422 en `hora`).
pub async fn cortar(mut req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_editable(&bd, contexto, id).await?;
    exigir_personal_mcp(contexto, &cargada.serie)?;
    let cuerpo = leer_cuerpo(&mut req).await?;
    if contexto.mcp.is_some()
        && let Some(campo) = mcp::campo_de_regla(&cuerpo)
    {
        return Err(validacion(mcp::MENSAJE_REGLA, &campo));
    }
    let pedido = actividades::pedido_corte(&cuerpo)?;
    if contexto.mcp.is_some() {
        corte_personal_mcp(actor, &cargada.serie, &pedido)?;
    }
    let anterior = actividades::a_cargo_de(&cargada.serie)?;
    // "Mismo equipo" y los permisos de asignar solo se validan si `a_cargo` cambia.
    let equipo_id = match pedido.a_cargo.as_ref().filter(|a| **a != anterior) {
        None => cargada.serie.equipo_sin_cambio()?,
        Some(nuevo) => autorizar_a_cargo(&bd, actor, nuevo, campo_a_cargo(&cuerpo)).await?,
    };
    let ultima = cargada
        .ultima_registrada
        .as_deref()
        .map(|texto| {
            actividades::fecha_estricta(texto)
                .ok_or_else(|| ErrorApi::Interno(format!("serie {id}: fecha_original inválida")))
        })
        .transpose()?;
    let pausas: Vec<&FilaPausa> = cargada.pausas.iter().collect();
    let cortada =
        actividades::planear_corte(&cargada.serie, &pausas, &cargada.festivos, &pedido, ultima)?;
    let desde = pedido.desde.to_string();
    // En una partición, `datos` completa el detalle con el id de la serie nueva. Los
    // responsables de antes y de después sirven a los avisos de asignación.
    let mut detalle = cortada.a_cargo.detalle(false);
    detalle.extend(anterior.detalle(true));
    detalle.insert("desde".to_string(), json!(desde));
    if cortada.en_sitio {
        detalle.insert("serie_nueva_id".to_string(), json!(id));
    }
    let detalle = mcp::con_via_mcp(&Value::Object(detalle).to_string(), contexto.mcp.as_ref());
    let registro = registro(contexto, "serie.cortar", "serie", &detalle);
    let corte = series::Corte {
        anterior: &cargada.serie,
        desde: pedido.desde,
        cortada: &cortada,
        equipo_id,
    };
    let resultante = series::cortar(&bd, &corte, contexto.ahora_ms, &registro)
        .await?
        .ok_or(ErrorApi::Conflicto)?;
    let respuesta = responder_serie(&bd, resultante).await?;
    Ok(if cortada.en_sitio {
        respuesta
    } else {
        respuesta.with_status(CREADO)
    })
}

/// `DELETE /api/series/:id[?definitivo=1]` → `{ok: true, resultado: "borrada" | "terminada"}`.
/// Orden: ruta (404) → `definitivo` (422) → [`cargar_autorizada`] (404, 403) → con
/// `definitivo`, `BorrarSerieDefinitivo` (403; vale aunque ya esté eliminada: así se purga);
/// sin él, eliminada → 409. Sin ocurrencias registradas (o definitiva) la borra; si no, la
/// termina con [`actividades::fin_al_terminar`]. Si otra petición la cambió entre la carga y el
/// lote (la eliminó, le registró una ocurrencia o le cambió el fin), 409; si ya no existe, 404.
pub async fn eliminar(req: Request, ctx: RouteContext<DatosRuta>) -> Resultado<Response> {
    let contexto = contexto(&ctx)?;
    let actor = &contexto.actor;
    let id = id_de_ruta(param(&ctx, "id"))?;
    let definitivo = actividades::definitivo(parametro(&req, "definitivo")?.as_deref())?;
    let bd = datos::bd(&ctx.env)?;
    let cargada = cargar_autorizada(&bd, contexto, id).await?;
    if definitivo {
        permisos::exigir(actor, &Accion::BorrarSerieDefinitivo)?;
    } else if cargada.serie.eliminada() {
        return Err(ErrorApi::Conflicto);
    }
    let tiene_registros = cargada.ultima_registrada.is_some();
    let plan = actividades::planear_eliminacion(tiene_registros, definitivo);
    let resultado = match plan {
        Eliminacion::Borrar => "borrada",
        Eliminacion::Terminar => "terminada",
    };
    let detalle = json!({ "resultado": resultado, "definitivo": definitivo }).to_string();
    let registro = registro(contexto, "serie.eliminar", "serie", &detalle);
    let escrita = match plan {
        Eliminacion::Borrar => series::borrar(&bd, id, !definitivo, &registro).await?,
        Eliminacion::Terminar => {
            let actual = Serie::try_from(&cargada.serie)?;
            let fin =
                actividades::fin_al_terminar(actual.fecha_inicio, actual.fecha_fin, contexto.hoy);
            series::terminar(&bd, &cargada.serie, fin, contexto.ahora_ms, &registro).await?
        }
    };
    if !escrita {
        return Err(if definitivo {
            ErrorApi::NoEncontrado
        } else {
            ErrorApi::Conflicto
        });
    }
    json_ok(&json!({ "ok": true, "resultado": resultado }))
}

/// [`cargar_autorizada`] y además, si la serie está eliminada, 409.
pub(super) async fn cargar_editable(
    bd: &D1Database,
    contexto: &Contexto,
    id: i64,
) -> Resultado<series::ParaEditar> {
    let cargada = cargar_autorizada(bd, contexto, id).await?;
    if cargada.serie.eliminada() {
        return Err(ErrorApi::Conflicto);
    }
    Ok(cargada)
}

/// Carga la serie (de cualquier responsable) para editarla y autoriza: si no existe o el actor
/// no puede verla (`VerSerie`), 404 (no se revela que existe); en modo MCP, si no la tiene a
/// cargo, también 404 (como al verla); si la ve pero no puede editarla, 403.
async fn cargar_autorizada(
    bd: &D1Database,
    contexto: &Contexto,
    id: i64,
) -> Resultado<series::ParaEditar> {
    let actor = &contexto.actor;
    let cargada = series::para_editar(bd, id)
        .await?
        .ok_or(ErrorApi::NoEncontrado)?;
    let datos_permiso = cargada.serie.datos_permiso()?;
    if !permisos::puede(actor, &Accion::VerSerie(&datos_permiso)) {
        return Err(ErrorApi::NoEncontrado);
    }
    exigir_a_cargo_mcp(contexto, &cargada.serie)?;
    permisos::exigir(actor, &Accion::EditarSerie(&datos_permiso))?;
    Ok(cargada)
}

/// Si el actor tiene o tuvo una suplencia en la serie `serie_id`, de una ausencia aprobada
/// (`datos::ausencias::fue_suplente`), para `permisos::puede_ver_serie`. Solo se consulta cuando
/// decide algo: si `VerSerie` no le deja verla o, en modo MCP, si no la tiene a cargo; si no,
/// `false` (ya la puede ver).
pub(super) async fn fue_suplente_si_decide(
    bd: &D1Database,
    contexto: &Contexto,
    serie_id: i64,
    datos_permiso: &DatosSerie,
) -> Resultado<bool> {
    let actor = &contexto.actor;
    let la_ve = permisos::puede(actor, &Accion::VerSerie(datos_permiso));
    let a_cargo_mcp = contexto.mcp.is_none()
        || mcp::esta_a_cargo(&datos_permiso.a_cargo, actor.id, actor.equipo_id);
    if la_ve && a_cargo_mcp {
        return Ok(false);
    }
    datos::ausencias::fue_suplente(bd, actor.id, serie_id).await
}

/// En modo MCP, la serie debe estar a cargo del usuario ([`mcp::esta_a_cargo`]); si no, 404,
/// igual que una que no existe: aunque sea jefe o admin, el MCP solo llega a lo de su Hoy.
pub(super) fn exigir_a_cargo_mcp(contexto: &Contexto, serie: &FilaSerie) -> Resultado<()> {
    if contexto.mcp.is_none() {
        return Ok(());
    }
    let actor = &contexto.actor;
    if mcp::esta_a_cargo(&serie.datos_permiso()?.a_cargo, actor.id, actor.equipo_id) {
        Ok(())
    } else {
        Err(ErrorApi::NoEncontrado)
    }
}

/// En modo MCP, la serie debe ser personal del usuario ([`mcp::es_personal`]); si no, 403.
pub(super) fn exigir_personal_mcp(contexto: &Contexto, serie: &FilaSerie) -> Resultado<()> {
    if contexto.mcp.is_none() {
        return Ok(());
    }
    let datos_permiso = serie.datos_permiso()?;
    if mcp::es_personal(
        datos_permiso.creador_id,
        &datos_permiso.a_cargo,
        serie.para_equipo == 1,
        contexto.actor.id,
    ) {
        Ok(())
    } else {
        Err(ErrorApi::SinPermisoMcp(mcp::MENSAJE_EDITAR_PERSONAL))
    }
}

/// Reglas del corte por el MCP: `a_cargo` (si viene) sigue siendo solo el usuario (403), y el
/// corte no deja historial atrás ([`mcp::corte_sin_historial`]; si no, 422 en `hora`).
fn corte_personal_mcp(
    actor: &Actor,
    serie: &FilaSerie,
    pedido: &actividades::PedidoCorte,
) -> Resultado<()> {
    if pedido
        .a_cargo
        .as_ref()
        .is_some_and(|a| !mcp::crea_personal(a, actor.id))
    {
        return Err(ErrorApi::SinPermisoMcp(mcp::MENSAJE_EDITAR_PERSONAL));
    }
    let inicio = actividades::fecha_estricta(&serie.fecha_inicio)
        .ok_or_else(|| ErrorApi::Interno(format!("serie {}: fecha_inicio inválida", serie.id)))?;
    if mcp::corte_sin_historial(pedido.desde, inicio, serie.regla_tipo == "unica") {
        Ok(())
    } else {
        Err(validacion(mcp::MENSAJE_HISTORIAL, "hora"))
    }
}

/// Respuesta 200 con la serie `id` ya escrita ([`actividades::serie_con_subtareas`]).
async fn responder_serie(bd: &D1Database, id: i64) -> Resultado<Response> {
    let escrita = series::para_editar(bd, id)
        .await?
        .ok_or_else(|| ErrorApi::Interno(format!("serie {id} recién escrita sin cargar")))?;
    json_ok(&actividades::serie_con_subtareas(
        &escrita.serie,
        &escrita.subtareas,
    )?)
}

/// Parámetro de la ruta (vacío si falta).
pub(super) fn param<'a>(ctx: &'a RouteContext<DatosRuta>, nombre: &str) -> &'a str {
    ctx.param(nombre).map(String::as_str).unwrap_or("")
}

/// Fila de auditoría del actor; va en el mismo lote que la operación (`datos`).
pub(super) fn registro<'a>(
    contexto: &Contexto,
    accion: &'a str,
    entidad: &'a str,
    detalle: &'a str,
) -> Registro<'a> {
    Registro {
        usuario_id: Some(contexto.actor.id),
        accion,
        entidad,
        detalle,
        ahora_ms: contexto.ahora_ms,
    }
}

/// JSON de un valor serializable.
pub fn a_json(valor: &impl serde::Serialize) -> Resultado<Value> {
    serde_json::to_value(valor).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))
}
