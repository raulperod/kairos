//! Edición de una serie ya creada: cambios a toda la serie, corte "esta y las siguientes",
//! pausas y eliminación. Solo decide; la ruta autoriza (y comprueba que la serie no esté
//! eliminada), escribe y responde.
//!
//! A diferencia del alta, aquí `null` NO equivale a que el campo no venga: en los campos que
//! se pueden quitar, `null` pide quitarlos. Por eso se usa `Option<Option<T>>`.

use super::a_cargo::{ACargoPedido, a_cargo_de, a_cargo_del_cuerpo};
use super::cuerpo::{
    CAMPOS_SOLO_REGLA, MENSAJE_DURACION_SIN_HORA, MENSAJE_FECHA, MENSAJE_SUBTAREAS, booleano,
    descripcion, fecha, hora, id, limite_de_subtareas, minutos, plazo, presente, prioridad,
    regla_de, si_no_habil_para, si_no_habil_pedido, titulo, titulo_subtarea,
};
use super::detalle::subtareas_del_detalle;
use super::filas::{FilaPausa, FilaSerie, FilaSubtarea};
use crate::entrada::{MENSAJE_OBLIGATORIO, objeto, solo_campos, validacion};
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{
    Festivos, LimitesDeCorte, Pausa, Regla, Serie, SiNoHabil, TOPE_DIAS, cortar,
    inicio_con_otra_regla, limites_de_corte,
};
use chrono::{Days, NaiveDate};
use serde_json::{Map, Value, json};
use std::mem::discriminant;
use std::sync::Arc;

const CAMPOS_EDICION: [&str; 6] = [
    "titulo",
    "descripcion",
    "prioridad",
    "categoria_id",
    "subtareas",
    "plazo_dias",
];
const CAMPOS_CORTE: [&str; 9] = [
    "desde",
    "fecha_fin",
    "hora",
    "duracion_min",
    "a_cargo",
    "responsable_id",
    "arrastrar",
    "plazo_dias",
    "si_no_habil",
];
const MENSAJE_CATEGORIA: &str = "La categoría no es válida";

/// Una subtarea de la lista editada: con `id` se conserva, sin `id` se crea.
#[derive(Debug, Clone, PartialEq)]
pub struct SubtareaEditada {
    pub id: Option<i64>,
    pub titulo: String,
}

/// Cambios a toda la serie. Un campo `None` no vino.
#[derive(Debug, Clone, PartialEq)]
pub struct EdicionSerie {
    pub titulo: Option<String>,
    /// `Some(None)`: se borra.
    pub descripcion: Option<Option<String>>,
    pub prioridad: Option<String>,
    /// `Some(None)`: se quita la categoría.
    pub categoria_id: Option<Option<i64>>,
    /// La lista completa en su orden nuevo: con `id` se conserva, sin `id` se crea, la que falta se borra.
    pub subtareas: Option<Vec<SubtareaEditada>>,
    /// Días para terminar cada ocurrencia; la ruta lo valida contra la regla guardada
    /// ([`plazo_editado`]).
    pub plazo_dias: Option<u32>,
}

impl EdicionSerie {
    /// Nombres de los campos que vinieron, en el orden de `CAMPOS_EDICION` (para la auditoría).
    pub fn campos(&self) -> Vec<&'static str> {
        let vinieron = [
            self.titulo.is_some(),
            self.descripcion.is_some(),
            self.prioridad.is_some(),
            self.categoria_id.is_some(),
            self.subtareas.is_some(),
            self.plazo_dias.is_some(),
        ];
        CAMPOS_EDICION
            .iter()
            .zip(vinieron)
            .filter_map(|(campo, vino)| vino.then_some(*campo))
            .collect()
    }
}

/// Las subtareas editadas que traen `id` deben ser de la serie (`existentes`); si no, 422 en
/// `subtareas`.
pub fn subtareas_de_la_serie(
    editadas: &[SubtareaEditada],
    existentes: &[FilaSubtarea],
) -> Resultado<()> {
    let ajena = editadas
        .iter()
        .filter_map(|e| e.id)
        .any(|id| !existentes.iter().any(|s| s.id == id));
    if ajena {
        return Err(validacion(
            "Una subtarea no es de esta actividad",
            "subtareas",
        ));
    }
    Ok(())
}

/// Respuesta de la edición y del corte: la serie como en el detalle
/// ([`FilaSerie::json_detalle`]) con sus `subtareas` en orden.
pub fn serie_con_subtareas(fila: &FilaSerie, subtareas: &[FilaSubtarea]) -> Resultado<Value> {
    let mut valor = fila.json_detalle()?;
    if let Value::Object(mapa) = &mut valor {
        let lista = subtareas_del_detalle(subtareas)
            .into_iter()
            .map(|s| json!({ "id": s.id, "titulo": s.titulo, "orden": s.orden }))
            .collect();
        mapa.insert("subtareas".to_string(), Value::Array(lista));
    }
    Ok(valor)
}

/// Campos: titulo, descripcion, prioridad, categoria_id, subtareas, plazo_dias. Cuerpo sin
/// ninguno → 422. `plazo_dias` en `null` es 422: el plazo no se quita.
pub fn edicion_serie(cuerpo: &Value) -> Resultado<EdicionSerie> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &CAMPOS_EDICION)?;
    if campos.is_empty() {
        return Err(ErrorApi::Validacion {
            mensaje: "Indica al menos un cambio".to_string(),
            campo: None,
        });
    }
    let titulo = campos
        .get("titulo")
        .map(|valor| match valor {
            Value::String(texto) => titulo(texto),
            _ => Err(validacion(MENSAJE_OBLIGATORIO, "titulo")),
        })
        .transpose()?;
    let descripcion = campos
        .get("descripcion")
        .map(|valor| match valor {
            Value::Null => Ok(None),
            Value::String(texto) => descripcion(Some(texto)),
            _ => Err(validacion(MENSAJE_OBLIGATORIO, "descripcion")),
        })
        .transpose()?;
    let prioridad = campos.get("prioridad").map(prioridad).transpose()?;
    let categoria_id = campos
        .get("categoria_id")
        .map(|valor| match valor {
            Value::Null => Ok(None),
            otro => id(otro, "categoria_id", MENSAJE_CATEGORIA).map(Some),
        })
        .transpose()?;
    let subtareas = campos
        .get("subtareas")
        .map(subtareas_editadas)
        .transpose()?;
    let plazo_dias = campos.get("plazo_dias").map(plazo).transpose()?;
    Ok(EdicionSerie {
        titulo,
        descripcion,
        prioridad,
        categoria_id,
        subtareas,
        plazo_dias,
    })
}

/// El plazo editado debe caber en la regla guardada de `fila` ([`Serie::con_plazo`]); si no,
/// 422 en `plazo_dias`. Como en el alta, se mide con la regla sola: un festivo no cambia el máximo
/// ni la fecha que dice el error.
pub fn plazo_editado(fila: &FilaSerie, pausas: &[&FilaPausa], plazo_dias: u32) -> Resultado<u32> {
    Ok(fila
        .serie(pausas, &Arc::default())?
        .con_habiles(SiNoHabil::Igual, Arc::default())
        .con_resueltas(Arc::default())
        .con_plazo(plazo_dias)?
        .plazo_dias)
}

/// Lista `[{id?, titulo}]`; más de 20, un elemento inválido o un `id` repetido es 422.
fn subtareas_editadas(valor: &Value) -> Resultado<Vec<SubtareaEditada>> {
    let malas = || validacion(MENSAJE_SUBTAREAS, "subtareas");
    let Value::Array(lista) = valor else {
        return Err(malas());
    };
    limite_de_subtareas(lista.len())?;
    let mut editadas: Vec<SubtareaEditada> = Vec::with_capacity(lista.len());
    for elemento in lista {
        let Value::Object(campos) = elemento else {
            return Err(malas());
        };
        if campos.keys().any(|k| k != "id" && k != "titulo") {
            return Err(malas());
        }
        let id = presente(campos, "id")
            .map(|valor| id(valor, "subtareas", "El id de la subtarea no es válido"))
            .transpose()?;
        let titulo = match campos.get("titulo") {
            Some(Value::String(texto)) => titulo_subtarea(texto)?,
            _ => return Err(malas()),
        };
        if id.is_some() && editadas.iter().any(|e| e.id == id) {
            return Err(validacion("Una subtarea aparece dos veces", "subtareas"));
        }
        editadas.push(SubtareaEditada { id, titulo });
    }
    Ok(editadas)
}

/// Cuerpo de `POST /series/:id/cortar`. Un campo `None` no vino; `Some(None)` lo quita.
#[derive(Debug, Clone, PartialEq)]
pub struct PedidoCorte {
    pub desde: NaiveDate,
    /// Si viene algún `regla_*`, deben venir `regla_tipo` y todos los de su tipo.
    pub regla: Option<Regla>,
    pub fecha_fin: Option<Option<NaiveDate>>,
    pub hora: Option<Option<String>>,
    pub duracion_min: Option<Option<i64>>,
    /// `a_cargo` o el viejo `responsable_id`; `None`: se hereda.
    pub a_cargo: Option<ACargoPedido>,
    pub arrastrar: Option<bool>,
    /// `None`: se hereda el guardado (y se revalida contra la regla resultante).
    pub plazo_dias: Option<u32>,
    /// `None`: el actual, o el de la regla nueva si cambia de tipo.
    pub si_no_habil: Option<SiNoHabil>,
}

/// Mensaje del corte sin ningún cambio además de `desde`.
const MENSAJE_SIN_CAMBIOS_CORTE: &str = "Indica al menos un cambio además de la fecha";
const MENSAJE_DESPUES_DEL_FIN: &str = "La fecha no puede ser posterior al fin de la serie";
const MENSAJE_SIN_FECHAS: &str = "Desde ese día ya no queda ninguna fecha de la serie";

/// Valida el cuerpo del corte. Sin ningún cambio además de `desde` → 422 en `desde`.
pub fn pedido_corte(cuerpo: &Value) -> Resultado<PedidoCorte> {
    let campos = objeto(cuerpo)?;
    let admitidos: Vec<&str> = CAMPOS_CORTE
        .iter()
        .chain(&CAMPOS_SOLO_REGLA)
        .copied()
        .collect();
    solo_campos(campos, &admitidos)?;
    let desde = match campos.get("desde") {
        Some(Value::String(texto)) => fecha(texto, "desde")?,
        Some(_) => return Err(validacion(MENSAJE_FECHA, "desde")),
        None => return Err(validacion(MENSAJE_OBLIGATORIO, "desde")),
    };
    let con_regla = CAMPOS_SOLO_REGLA
        .iter()
        .any(|campo| presente(campos, campo).is_some());
    let regla = if con_regla {
        Some(regla_de(campos)?)
    } else {
        None
    };
    let fecha_fin = anulable(campos, "fecha_fin", |valor| match valor {
        Value::String(texto) => fecha(texto, "fecha_fin"),
        _ => Err(validacion(MENSAJE_FECHA, "fecha_fin")),
    })?;
    let hora = anulable(campos, "hora", |valor| match valor {
        Value::String(texto) => hora(texto),
        _ => Err(validacion(MENSAJE_OBLIGATORIO, "hora")),
    })?;
    let duracion_min = anulable(campos, "duracion_min", minutos)?;
    let a_cargo = a_cargo_del_cuerpo(campos)?;
    let arrastrar = booleano(campos, "arrastrar")?;
    let plazo_dias = presente(campos, "plazo_dias").map(plazo).transpose()?;
    let si_no_habil = si_no_habil_pedido(campos)?;
    let sin_cambios = regla.is_none()
        && fecha_fin.is_none()
        && hora.is_none()
        && duracion_min.is_none()
        && a_cargo.is_none()
        && arrastrar.is_none()
        && plazo_dias.is_none()
        && si_no_habil.is_none();
    if sin_cambios {
        return Err(validacion(MENSAJE_SIN_CAMBIOS_CORTE, "desde"));
    }
    Ok(PedidoCorte {
        desde,
        regla,
        fecha_fin,
        hora,
        duracion_min,
        a_cargo,
        arrastrar,
        plazo_dias,
        si_no_habil,
    })
}

/// Campo que se puede quitar: `None` si no vino, `Some(None)` si vino `null`.
fn anulable<T>(
    campos: &Map<String, Value>,
    campo: &str,
    leer: impl Fn(&Value) -> Resultado<T>,
) -> Resultado<Option<Option<T>>> {
    match campos.get(campo) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(valor) => leer(valor).map(|v| Some(Some(v))),
    }
}

/// Resultado de planear un corte.
#[derive(Debug, Clone, PartialEq)]
pub struct SerieCortada {
    /// `true`: ninguna fecha toca antes de `desde`, se actualiza la misma serie y no se crea otra.
    pub en_sitio: bool,
    /// La última original que conserva la anterior ([`limites_de_corte`]): `desde − 1` si ninguna
    /// fecha movida cruza el corte. `None` si es en sitio.
    pub fin_anterior: Option<NaiveDate>,
    /// La primera original que ya no es de la anterior (`fin_anterior + 1`; en sitio, el inicio de
    /// la serie): desde ahí no puede haber filas de `ocurrencias`.
    pub limite: NaiveDate,
    /// Regla, inicio, fin, arrastre, plazo, día no hábil y las pausas que siguen. Empieza en
    /// `LimitesDeCorte::primera_siguiente` si la regla no cambia; si cambia, en `desde` o en lo que
    /// diga [`inicio_con_otra_regla`].
    pub serie: Serie,
    pub hora: Option<String>,
    pub duracion_min: Option<i64>,
    pub a_cargo: ACargoPedido,
}

/// Planea el corte de `fila` desde `pedido.desde`; lo que no viene se hereda de la fila (el
/// plazo también, revalidado contra la regla resultante: 422 en `plazo_dias`).
/// `ultima_registrada`: la mayor `fecha_original` con fila en la serie. Si el único cambio es
/// un `a_cargo` igual al actual ([`a_cargo_de`], en cualquier orden y sin repetidos), es un
/// corte sin cambios (422 en `desde`). `desde` es el día que ve la persona: se compara con la fecha
/// que toca, no con la original.
pub fn planear_corte(
    fila: &FilaSerie,
    pausas: &[&FilaPausa],
    festivos: &Arc<Festivos>,
    pedido: &PedidoCorte,
    ultima_registrada: Option<NaiveDate>,
) -> Resultado<SerieCortada> {
    // El mismo a cargo como único cambio no cambia nada: igual que el cuerpo sin cambios.
    let actual_a_cargo = a_cargo_de(fila)?;
    let solo_el_mismo_responsable = pedido.a_cargo.as_ref() == Some(&actual_a_cargo)
        && pedido.regla.is_none()
        && pedido.fecha_fin.is_none()
        && pedido.hora.is_none()
        && pedido.duracion_min.is_none()
        && pedido.arrastrar.is_none()
        && pedido.plazo_dias.is_none()
        && pedido.si_no_habil.is_none();
    if solo_el_mismo_responsable {
        return Err(validacion(MENSAJE_SIN_CAMBIOS_CORTE, "desde"));
    }
    let actual = fila.serie(pausas, festivos)?;
    let desde = pedido.desde;
    if desde < actual.fecha_inicio {
        return Err(validacion(
            "La fecha no puede ser anterior al inicio de la serie",
            "desde",
        ));
    }
    // Una `unica` guarda `fecha_fin` NULL: partirla dejaría su fecha en la anterior y otra en
    // la nueva. Solo se admite el corte en sitio.
    if actual.regla == Regla::Unica && desde != actual.fecha_inicio {
        return Err(validacion(
            "Una actividad de una sola vez solo se puede cambiar desde su fecha",
            "desde",
        ));
    }
    let limites = limites_de_corte(&actual, desde);
    // La última puede tocar después del fin: desde ese día todavía se puede cortar.
    if actual
        .fecha_fin
        .is_some_and(|fin| desde > fin && limites.primera_siguiente > fin)
    {
        return Err(validacion(MENSAJE_DESPUES_DEL_FIN, "desde"));
    }
    let en_sitio = desde == actual.fecha_inicio || limites.fin_anterior.is_none();
    let limite = limite_de(&actual, desde, &limites);
    if let Some(ultima) = ultima_registrada.filter(|u| *u >= limite) {
        let primera = primer_corte_posible(&actual, desde, ultima)
            .map_or_else(|| "ninguna".to_string(), |d| format!("el {d}"));
        return Err(validacion(
            &format!(
                "Ya hay fechas resueltas desde ese día. La primera fecha posible es {primera}"
            ),
            "desde",
        ));
    }
    let fin_anterior = if en_sitio {
        None
    } else {
        // Los límites ya se validaron arriba: un error aquí sería un defecto.
        cortar(&actual, desde)
            .map_err(|e| ErrorApi::Interno(format!("corte de la serie {}: {e:?}", fila.id)))?
            .fecha_fin
    };
    let hora = pedido.hora.clone().unwrap_or_else(|| fila.hora.clone());
    let duracion_min = pedido.duracion_min.unwrap_or(fila.duracion_min);
    if duracion_min.is_some() && hora.is_none() {
        return Err(validacion(MENSAJE_DURACION_SIN_HORA, "duracion_min"));
    }
    let regla = pedido.regla.clone().unwrap_or(actual.regla.clone());
    let si_no_habil = match pedido.si_no_habil {
        Some(elegido) => si_no_habil_para(elegido, &regla)?,
        None if discriminant(&regla) == discriminant(&actual.regla) => actual.si_no_habil,
        None => regla.si_no_habil_por_defecto(),
    };
    let misma_regla = regla == actual.regla && si_no_habil == actual.si_no_habil;
    let inicio = if misma_regla {
        limites.primera_siguiente
    } else {
        inicio_con_otra_regla(&actual, desde, limites.fin_anterior)
    };
    let fin = pedido.fecha_fin.unwrap_or(actual.fecha_fin);
    // Como en el alta, `unica` no usa `fecha_fin`.
    let fin = if regla == Regla::Unica { None } else { fin };
    // La nueva empezaría después de su fin: todo lo que quedaba es de la anterior.
    // Si ese fin viene en el pedido, el error es suyo: lo da `Serie::nueva` en `fecha_fin`.
    if pedido.fecha_fin.is_none() && fin.is_some_and(|fin| (desde..inicio).contains(&fin)) {
        return Err(validacion(MENSAJE_SIN_FECHAS, "desde"));
    }
    // Las pausas siguen a la fecha que toca: se recortan a `desde`, no al inicio de la nueva.
    let pausas_que_siguen = actual
        .pausas
        .iter()
        .filter(|p| p.hasta.is_none_or(|hasta| hasta >= desde))
        .map(|p| Pausa {
            desde: p.desde.max(desde),
            hasta: p.hasta,
        })
        .collect();
    let serie = Serie::nueva(
        regla,
        inicio,
        fin,
        pausas_que_siguen,
        pedido.arrastrar.unwrap_or(actual.arrastrar),
    )?
    // El plazo que no viene se hereda, y debe caber en la regla resultante.
    .con_plazo(pedido.plazo_dias.unwrap_or(actual.plazo_dias))?
    .con_habiles(si_no_habil, Arc::clone(festivos));
    Ok(SerieCortada {
        en_sitio,
        fin_anterior,
        limite,
        serie,
        hora,
        duracion_min,
        a_cargo: pedido.a_cargo.clone().unwrap_or(actual_a_cargo),
    })
}

/// La primera original que deja de ser de la serie actual al cortarla en `desde` (`limites` son los
/// de ese corte): el día siguiente a `fin_anterior` o, en sitio, el inicio de la serie.
fn limite_de(actual: &Serie, desde: NaiveDate, limites: &LimitesDeCorte) -> NaiveDate {
    match limites.fin_anterior.and_then(|fin| fin.succ_opt()) {
        Some(limite) if desde > actual.fecha_inicio => limite,
        _ => actual.fecha_inicio,
    }
}

/// El primer día posterior a `desde` en que se puede cortar sin quitarle a la serie su fila más
/// reciente, la de la original `ultima`. `None` si no hay.
fn primer_corte_posible(actual: &Serie, desde: NaiveDate, ultima: NaiveDate) -> Option<NaiveDate> {
    // Una fecha se aleja de su original `TOPE_DIAS`, como mucho: antes o después no hace falta mirar.
    let primero = ultima
        .checked_sub_days(Days::new(TOPE_DIAS))
        .map_or(desde, |dia| dia.max(desde))
        .succ_opt()?;
    primero
        .iter_days()
        .take_while(|dia| {
            ultima
                .checked_add_days(Days::new(2 * TOPE_DIAS))
                .is_none_or(|t| *dia <= t)
        })
        .find(|dia| limite_de(actual, *dia, &limites_de_corte(actual, *dia)) > ultima)
}

/// Pausa nueva ya validada; `hasta` en `None` es indefinida.
#[derive(Debug, Clone, PartialEq)]
pub struct NuevaPausa {
    pub desde: NaiveDate,
    pub hasta: Option<NaiveDate>,
}

/// `{desde, hasta?}`; `hasta < desde` → 422 en `hasta`; se traslapa con una existente → 422 en `desde`.
pub fn nueva_pausa(cuerpo: &Value, existentes: &[Pausa]) -> Resultado<NuevaPausa> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["desde", "hasta"])?;
    let desde = fecha_requerida(campos, "desde")?;
    let hasta = match presente(campos, "hasta") {
        None => None,
        Some(Value::String(texto)) => Some(fecha(texto, "hasta")?),
        Some(_) => return Err(validacion(MENSAJE_FECHA, "hasta")),
    };
    if hasta.is_some_and(|h| h < desde) {
        return Err(validacion(
            "El fin de la pausa no puede ser anterior a su inicio",
            "hasta",
        ));
    }
    // Dos periodos se traslapan si cada uno empieza antes de que termine el otro.
    let traslapa = existentes
        .iter()
        .any(|p| p.hasta.is_none_or(|h| desde <= h) && hasta.is_none_or(|h| p.desde <= h));
    if traslapa {
        return Err(validacion(
            "Se traslapa con otra pausa de la serie",
            "desde",
        ));
    }
    Ok(NuevaPausa { desde, hasta })
}

/// `{hasta}` para cerrar una pausa; `hasta < pausa.desde − 1` → 422.
pub fn cierre_de_pausa(cuerpo: &Value, pausa: &Pausa) -> Resultado<NaiveDate> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["hasta"])?;
    let hasta = fecha_requerida(campos, "hasta")?;
    // `hasta = desde − 1` deja la pausa sin días; antes de eso no tiene sentido.
    if hasta
        .succ_opt()
        .is_some_and(|siguiente| siguiente < pausa.desde)
    {
        return Err(validacion(
            "El fin de la pausa no puede ser anterior a su inicio",
            "hasta",
        ));
    }
    Ok(hasta)
}

/// Qué hacer con una pausa al cerrarla.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CierrePausa {
    /// `hasta = desde − 1`: la pausa nunca llegó a aplicar y se borra (guardada así, quedaría
    /// invertida).
    Quitar,
    /// Se guarda con este `hasta`.
    Cerrar(NaiveDate),
}

/// `{hasta}` para cerrar `pausa` ([`cierre_de_pausa`]). Si la pausa resultante se traslapa con
/// una de `otras` (las demás de la serie), 422 en `hasta`.
pub fn cerrar_pausa(cuerpo: &Value, pausa: &Pausa, otras: &[Pausa]) -> Resultado<CierrePausa> {
    let hasta = cierre_de_pausa(cuerpo, pausa)?;
    if hasta < pausa.desde {
        return Ok(CierrePausa::Quitar);
    }
    let traslapa = otras
        .iter()
        .any(|p| p.hasta.is_none_or(|h| pausa.desde <= h) && p.desde <= hasta);
    if traslapa {
        return Err(validacion(
            "Se traslapa con otra pausa de la serie",
            "hasta",
        ));
    }
    Ok(CierrePausa::Cerrar(hasta))
}

/// Parámetro `definitivo` de `DELETE /series/:id`: ausente es `false`, `1` es `true`; cualquier
/// otro valor, 422 en `definitivo`.
pub fn definitivo(valor: Option<&str>) -> Resultado<bool> {
    match valor {
        None => Ok(false),
        Some("1") => Ok(true),
        Some(_) => Err(validacion(
            "El valor de definitivo no es válido",
            "definitivo",
        )),
    }
}

/// `fecha_fin` de una serie que se termina: hoy, salvo que ya hubiera terminado antes (se
/// conserva) o que empiece después de hoy (su inicio: el fin no puede quedar antes del inicio).
pub fn fin_al_terminar(inicio: NaiveDate, fin: Option<NaiveDate>, hoy: NaiveDate) -> NaiveDate {
    fin.map_or(hoy, |f| f.min(hoy)).max(inicio)
}

/// Fecha obligatoria del campo.
fn fecha_requerida(campos: &Map<String, Value>, campo: &str) -> Resultado<NaiveDate> {
    match campos.get(campo) {
        Some(Value::String(texto)) => fecha(texto, campo),
        Some(Value::Null) | None => Err(validacion(MENSAJE_OBLIGATORIO, campo)),
        Some(_) => Err(validacion(MENSAJE_FECHA, campo)),
    }
}

/// Qué hacer al eliminar una serie.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Eliminacion {
    /// Se borra de verdad, con todo lo suyo.
    Borrar,
    /// Se termina con `fecha_fin = hoy` y se conserva el historial.
    Terminar,
}

/// Sin registros → `Borrar`. Con registros → `Terminar`, salvo `definitivo`, que es `Borrar`.
pub fn planear_eliminacion(tiene_registros: bool, definitivo: bool) -> Eliminacion {
    if tiene_registros && !definitivo {
        Eliminacion::Terminar
    } else {
        Eliminacion::Borrar
    }
}
