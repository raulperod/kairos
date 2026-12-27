//! Cuerpos de `POST /api/series/vista-previa` y `POST /api/series`, ya validados (el de una
//! ocurrencia está en `cuerpo_ocurrencia`).
//!
//! Un campo presente con un tipo o formato inválido es 422 aunque el tipo de regla no lo use;
//! los valores válidos que el tipo no usa se ignoran (se guardan como `NULL`). `null` equivale
//! a que el campo no venga.

use super::a_cargo::{ACargoPedido, a_cargo_del_cuerpo};
use super::filas::FilaSubtarea;
use super::{FECHAS_VISTA_PREVIA, PRIORIDAD_POR_DEFECTO};
use crate::entrada::{
    CONTROL_DE_TEXTO_LARGO, MENSAJE_OBLIGATORIO, objeto, sin_control, sin_control_salvo,
    solo_campos, texto_requerido, validacion,
};
use crate::error::Resultado;
use crate::recurrencia::{
    CamposRegla, ErrorPlazo, ErrorRegla, PLAZO_MAXIMO, Regla, Serie, SiNoHabil, motivo,
    plazo_maximo, proximas, saltadas,
};
use chrono::NaiveDate;
use serde::Serialize;
use serde_json::{Map, Value};

/// Longitud máxima del título, en caracteres.
pub const TITULO_MAXIMO: usize = 200;
/// Longitud máxima de la descripción, en caracteres.
pub const DESCRIPCION_MAXIMA: usize = 2000;
/// Duración máxima de una actividad, en minutos (un día).
pub const DURACION_MAXIMA_MIN: i64 = 1440;

/// Fechas saltadas que devuelve la vista previa, como mucho.
const SALTADAS_VISTA_PREVIA: usize = 5;

/// Campos de la regla y su vigencia (cuerpo de la vista previa).
const CAMPOS_REGLA: [&str; 9] = [
    "regla_tipo",
    "regla_intervalo",
    "regla_dias_semana",
    "regla_dia_mes",
    "regla_posicion",
    "regla_mes",
    "fecha_inicio",
    "fecha_fin",
    "si_no_habil",
];
/// Campos propios del alta, además de los de la regla.
const CAMPOS_ALTA: [&str; 11] = [
    "titulo",
    "descripcion",
    "hora",
    "duracion_min",
    "arrastrar",
    "a_cargo",
    "responsable_id",
    "prioridad",
    "categoria_id",
    "subtareas",
    "plazo_dias",
];
/// Campos de la regla (sin las fechas de vigencia).
pub(super) const CAMPOS_SOLO_REGLA: [&str; 6] = [
    "regla_tipo",
    "regla_intervalo",
    "regla_dias_semana",
    "regla_dia_mes",
    "regla_posicion",
    "regla_mes",
];

/// Subtareas máximas de una actividad.
pub const SUBTAREAS_MAXIMAS: usize = 20;
/// Longitud máxima del título de una subtarea, en caracteres.
pub const TITULO_SUBTAREA_MAXIMO: usize = 200;
/// Prioridades válidas.
pub const PRIORIDADES: [&str; 3] = ["alta", "media", "baja"];

pub(super) const MENSAJE_FECHA: &str =
    "La fecha debe tener el formato AAAA-MM-DD y existir en el calendario";
const MENSAJE_ENTERO: &str = "Debe ser un número entero";
const MENSAJE_HORA: &str = "La hora debe tener el formato HH:MM (de 00:00 a 23:59)";
const MENSAJE_DURACION: &str = "La duración debe ser un número entero de minutos entre 1 y 1440";
const MENSAJE_PRIORIDAD: &str = "La prioridad debe ser alta, media o baja";
const MENSAJE_SI_NO_HABIL: &str =
    "Elige qué pasa en un día no hábil: igual, saltar, siguiente o anterior";
const MENSAJE_UNICA_NO_HABIL: &str =
    "Una actividad de una sola vez no cambia de día por un festivo";
pub(super) const MENSAJE_SUBTAREAS: &str =
    "Cada subtarea necesita un título de 1 a 200 caracteres, sin saltos de línea";
pub(super) const MENSAJE_DURACION_SIN_HORA: &str =
    "Para indicar la duración, indica también la hora";

/// Datos de una serie nueva (`POST /api/series`), ya validados.
#[derive(Debug, Clone, PartialEq)]
pub struct NuevaSerie {
    pub titulo: String,
    pub descripcion: Option<String>,
    pub hora: Option<String>,
    pub duracion_min: Option<i64>,
    /// `alta`, `media` o `baja`; por defecto `media`.
    pub prioridad: String,
    pub categoria_id: Option<i64>,
    /// `a_cargo` o el viejo `responsable_id`; por defecto, el actor.
    pub a_cargo: ACargoPedido,
    /// Títulos de las subtareas, en orden.
    pub subtareas: Vec<String>,
    /// Regla, fechas, arrastre y plazo (sin pausas).
    pub serie: Serie,
}

/// Fecha `YYYY-MM-DD` estricta (cuatro dígitos de año, dos de mes y dos de día, y que exista).
pub fn fecha_estricta(texto: &str) -> Option<NaiveDate> {
    let b = texto.as_bytes();
    let forma = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !forma {
        return None;
    }
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").ok()
}

/// Serie (sin pausas) del cuerpo de la vista previa.
pub fn serie_de_vista_previa(cuerpo: &Value) -> Resultado<Serie> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &CAMPOS_REGLA)?;
    let mut serie = serie_de(campos, None)?;
    serie.si_no_habil = si_no_habil_de(campos, &serie.regla)?;
    Ok(serie)
}

/// `si_no_habil` del cuerpo; si no viene, el de la regla. Otro valor, o uno distinto de `igual`
/// en una `unica`, es 422 en `si_no_habil`.
pub(super) fn si_no_habil_de(campos: &Map<String, Value>, regla: &Regla) -> Resultado<SiNoHabil> {
    match si_no_habil_pedido(campos)? {
        Some(elegido) => si_no_habil_para(elegido, regla),
        None => Ok(regla.si_no_habil_por_defecto()),
    }
}

/// `si_no_habil` del cuerpo, o `None` si no viene; un valor desconocido es 422.
pub(super) fn si_no_habil_pedido(campos: &Map<String, Value>) -> Resultado<Option<SiNoHabil>> {
    presente(campos, "si_no_habil")
        .map(|valor| {
            valor
                .as_str()
                .and_then(SiNoHabil::desde_texto)
                .ok_or_else(|| validacion(MENSAJE_SI_NO_HABIL, "si_no_habil"))
        })
        .transpose()
}

/// `elegido`, si vale para la regla: en una `unica`, algo distinto de `igual` es 422.
pub(super) fn si_no_habil_para(elegido: SiNoHabil, regla: &Regla) -> Resultado<SiNoHabil> {
    if *regla == Regla::Unica && elegido != SiNoHabil::Igual {
        return Err(validacion(MENSAJE_UNICA_NO_HABIL, "si_no_habil"));
    }
    Ok(elegido)
}

/// Lo que responde `POST /api/series/vista-previa`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct VistaPrevia {
    /// Los días en que tocan las próximas.
    pub fechas: Vec<NaiveDate>,
    /// El plazo en días más largo que admite la regla.
    pub plazo_maximo: u32,
    /// Las mismas de `fechas`, en el mismo orden, con su fecha original.
    pub detalle: Vec<FechaMovible>,
    /// Las que no salen desde `max(hoy, fecha_inicio)` hasta la última de `fechas` o, si son
    /// menos de [`FECHAS_VISTA_PREVIA`] porque la serie termina, hasta `fecha_fin`.
    /// [`SALTADAS_VISTA_PREVIA`] como mucho.
    pub saltadas: Vec<FechaSaltada>,
}

/// Una fecha de la regla que no toca, y por qué.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FechaSaltada {
    pub fecha: NaiveDate,
    /// El nombre del festivo, `"sábado"` o `"domingo"`.
    pub motivo: String,
}

/// La vista previa de una serie (con sus festivos) vista `hoy`.
pub fn vista_previa(serie: &Serie, hoy: NaiveDate) -> VistaPrevia {
    let detalle = proximas_movibles(serie, hoy);
    let fechas: Vec<NaiveDate> = detalle.iter().map(|proxima| proxima.fecha).collect();
    let hasta = match serie.fecha_fin {
        Some(fin) if fechas.len() < FECHAS_VISTA_PREVIA => Some(fin),
        _ => fechas.last().copied(),
    };
    let saltadas = hasta.map_or_else(Vec::new, |hasta| {
        saltadas(serie, hoy.max(serie.fecha_inicio), hasta)
            .into_iter()
            .filter_map(|fecha| {
                motivo(&serie.festivos, fecha).map(|motivo| FechaSaltada { fecha, motivo })
            })
            .take(SALTADAS_VISTA_PREVIA)
            .collect()
    });
    VistaPrevia {
        fechas,
        plazo_maximo: plazo_maximo(&serie.regla),
        detalle,
        saltadas,
    }
}

/// Una fecha próxima de la serie, con la de la regla que la identifica.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FechaMovible {
    /// El día en que toca.
    pub fecha: NaiveDate,
    /// La de la regla: con ella se pide su ocurrencia o se resuelve.
    pub original: NaiveDate,
    /// Por qué toca en otro día: el nombre del festivo, `"sábado"` o `"domingo"`. `null` si toca
    /// en su día.
    pub movida_por: Option<String>,
}

/// Hasta [`FECHAS_VISTA_PREVIA`] fechas desde `max(hoy, fecha_inicio)`, con su fecha original.
pub fn proximas_movibles(serie: &Serie, hoy: NaiveDate) -> Vec<FechaMovible> {
    proximas(serie, hoy.max(serie.fecha_inicio), FECHAS_VISTA_PREVIA)
        .into_iter()
        .map(|g| FechaMovible {
            fecha: g.toca,
            original: g.original,
            movida_por: (g.toca != g.original)
                .then(|| motivo(&serie.festivos, g.original))
                .flatten(),
        })
        .collect()
}

/// Cuerpo de `POST /api/series`. No rechaza responsables ajenos: la ruta los autoriza
/// (`AsignarA`, `AsignarVarios` o `AsignarEquipo`). `creador_id` y `equipo_id` no se admiten.
pub fn nueva_serie(cuerpo: &Value, actor_id: i64) -> Resultado<NuevaSerie> {
    let campos = objeto(cuerpo)?;
    let admitidos: Vec<&str> = CAMPOS_REGLA.iter().chain(&CAMPOS_ALTA).copied().collect();
    solo_campos(campos, &admitidos)?;
    let a_cargo =
        a_cargo_del_cuerpo(campos)?.unwrap_or_else(|| ACargoPedido::Personas(vec![actor_id]));
    let titulo = titulo(texto_requerido(cuerpo, "titulo")?)?;
    let descripcion = descripcion(texto_opcional(campos, "descripcion")?)?;
    let hora = texto_opcional(campos, "hora")?.map(hora).transpose()?;
    let duracion_min = duracion(campos, hora.is_some())?;
    let arrastrar = booleano(campos, "arrastrar")?;
    let prioridad = match presente(campos, "prioridad") {
        None => PRIORIDAD_POR_DEFECTO.to_string(),
        Some(valor) => prioridad(valor)?,
    };
    let categoria_id = id_opcional(campos, "categoria_id", "La categoría no es válida")?;
    let subtareas = match presente(campos, "subtareas") {
        None => Vec::new(),
        Some(Value::Array(lista)) => {
            limite_de_subtareas(lista.len())?;
            lista
                .iter()
                .map(|valor| match valor {
                    Value::String(texto) => titulo_subtarea(texto),
                    _ => Err(validacion(MENSAJE_SUBTAREAS, "subtareas")),
                })
                .collect::<Resultado<Vec<_>>>()?
        }
        Some(_) => return Err(validacion(MENSAJE_SUBTAREAS, "subtareas")),
    };
    let plazo_dias = presente(campos, "plazo_dias").map(plazo).transpose()?;
    // El plazo se mide con la regla sola: `si_no_habil` se pone después.
    let mut serie = serie_de(campos, arrastrar)?.con_plazo(plazo_dias.unwrap_or(1))?;
    serie.si_no_habil = si_no_habil_de(campos, &serie.regla)?;
    Ok(NuevaSerie {
        titulo,
        descripcion,
        hora,
        duracion_min,
        prioridad,
        categoria_id,
        a_cargo,
        subtareas,
        serie,
    })
}

/// Valor del campo si vino y no es `null`.
pub(super) fn presente<'a>(campos: &'a Map<String, Value>, campo: &str) -> Option<&'a Value> {
    campos.get(campo).filter(|v| !v.is_null())
}

/// Booleano opcional (`null` es que no vino); otro tipo es `validacion` en ese campo.
pub(super) fn booleano(campos: &Map<String, Value>, campo: &str) -> Resultado<Option<bool>> {
    match presente(campos, campo) {
        None => Ok(None),
        Some(Value::Bool(valor)) => Ok(Some(*valor)),
        Some(_) => Err(validacion("Indica verdadero o falso", campo)),
    }
}

/// Id opcional (`null` es que no vino): entero positivo o `validacion` con `mensaje`.
pub(super) fn id_opcional(
    campos: &Map<String, Value>,
    campo: &str,
    mensaje: &str,
) -> Resultado<Option<i64>> {
    presente(campos, campo)
        .map(|v| id(v, campo, mensaje))
        .transpose()
}

/// Entero positivo; otro valor es `validacion` con `mensaje`.
pub(super) fn id(valor: &Value, campo: &str, mensaje: &str) -> Resultado<i64> {
    match valor.as_i64() {
        Some(id) if id > 0 => Ok(id),
        _ => Err(validacion(mensaje, campo)),
    }
}

/// `alta`, `media` o `baja`.
pub(super) fn prioridad(valor: &Value) -> Resultado<String> {
    match valor.as_str() {
        Some(texto) if PRIORIDADES.contains(&texto) => Ok(texto.to_string()),
        _ => Err(validacion(MENSAJE_PRIORIDAD, "prioridad")),
    }
}

/// Más de [`SUBTAREAS_MAXIMAS`] es `validacion` en `subtareas`.
pub(super) fn limite_de_subtareas(cuantas: usize) -> Resultado<()> {
    if cuantas > SUBTAREAS_MAXIMAS {
        Err(validacion(
            "No puede haber más de 20 subtareas",
            "subtareas",
        ))
    } else {
        Ok(())
    }
}

/// Título de una subtarea: recortado, de 1 a 200 caracteres y sin caracteres de control.
pub(super) fn titulo_subtarea(valor: &str) -> Resultado<String> {
    let recortado = valor.trim();
    let largo = recortado.chars().count();
    if largo == 0 || largo > TITULO_SUBTAREA_MAXIMO || !sin_control(recortado) {
        Err(validacion(MENSAJE_SUBTAREAS, "subtareas"))
    } else {
        Ok(recortado.to_string())
    }
}

/// Mensaje de `PUT /api/series/:id/subtareas/orden` cuando la lista no es el conjunto exacto.
pub(super) const MENSAJE_ORDEN: &str =
    "La lista debe tener todas las subtareas de esta actividad, una vez cada una";

/// El error de `titulo_subtarea` / `limite_de_subtareas` (que dicen `subtareas`) en `campo`.
fn en_campo(error: crate::error::ErrorApi, campo: &str) -> crate::error::ErrorApi {
    match error {
        crate::error::ErrorApi::Validacion { mensaje, .. } => validacion(&mensaje, campo),
        otro => otro,
    }
}

/// Cuerpo de `POST /api/series/:id/subtareas`: `titulos`, de 1 a 20 títulos válidos. Todo error
/// de los títulos es 422 en `titulos`.
pub fn pedido_agregar_subtareas(cuerpo: &Value) -> Resultado<Vec<String>> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["titulos"])?;
    let Some(Value::Array(lista)) = presente(campos, "titulos") else {
        return Err(validacion(MENSAJE_SUBTAREAS, "titulos"));
    };
    if lista.is_empty() {
        return Err(validacion(MENSAJE_SUBTAREAS, "titulos"));
    }
    limite_de_subtareas(lista.len()).map_err(|e| en_campo(e, "titulos"))?;
    lista
        .iter()
        .map(|valor| match valor {
            Value::String(texto) => titulo_subtarea(texto).map_err(|e| en_campo(e, "titulos")),
            _ => Err(validacion(MENSAJE_SUBTAREAS, "titulos")),
        })
        .collect()
}

/// Cuántas de las `pedidas` caben con `existentes` ya guardadas (tope [`SUBTAREAS_MAXIMAS`]).
/// Si ya no cabe ninguna, el error de [`limite_de_subtareas`] en `titulos`.
pub fn cuantas_caben(existentes: usize, pedidas: usize) -> Resultado<usize> {
    if existentes >= SUBTAREAS_MAXIMAS {
        limite_de_subtareas(existentes + 1).map_err(|e| en_campo(e, "titulos"))?;
    }
    Ok(pedidas.min(SUBTAREAS_MAXIMAS - existentes))
}

/// Cuerpo de `PATCH /api/subtareas/:id`: solo `titulo` (obligatorio), 422 en `titulo`.
pub fn pedido_titulo_subtarea(cuerpo: &Value) -> Resultado<String> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["titulo"])?;
    match presente(campos, "titulo") {
        Some(Value::String(texto)) => titulo_subtarea(texto).map_err(|e| en_campo(e, "titulo")),
        _ => Err(validacion(MENSAJE_SUBTAREAS, "titulo")),
    }
}

/// Cuerpo de `PUT /api/series/:id/subtareas/orden`: `ids` debe ser exactamente el conjunto de
/// ids de `existentes`, sin repetidos y en el orden nuevo; si no, 422 en `ids`.
pub fn pedido_orden(cuerpo: &Value, existentes: &[FilaSubtarea]) -> Resultado<Vec<i64>> {
    let campos = objeto(cuerpo)?;
    solo_campos(campos, &["ids"])?;
    let invalido = || validacion(MENSAJE_ORDEN, "ids");
    let Some(Value::Array(lista)) = presente(campos, "ids") else {
        return Err(invalido());
    };
    let ids = lista
        .iter()
        .map(|v| v.as_i64().ok_or_else(invalido))
        .collect::<Resultado<Vec<_>>>()?;
    let mut pedidos = ids.clone();
    pedidos.sort_unstable();
    let mut propios: Vec<i64> = existentes.iter().map(|s| s.id).collect();
    propios.sort_unstable();
    // Mismo largo e iguales ordenados: ni faltan, ni sobran, ni se repiten.
    if pedidos == propios {
        Ok(ids)
    } else {
        Err(invalido())
    }
}

/// Texto opcional; otro tipo es `validacion` en ese campo.
pub(super) fn texto_opcional<'a>(
    campos: &'a Map<String, Value>,
    campo: &str,
) -> Resultado<Option<&'a str>> {
    match presente(campos, campo) {
        None => Ok(None),
        Some(Value::String(texto)) => Ok(Some(texto)),
        Some(_) => Err(validacion(MENSAJE_OBLIGATORIO, campo)),
    }
}

/// Entero opcional; otro tipo (incluidos decimales) es `validacion` en ese campo.
fn entero_opcional(campos: &Map<String, Value>, campo: &str) -> Resultado<Option<i64>> {
    presente(campos, campo)
        .map(|valor| {
            valor
                .as_i64()
                .ok_or_else(|| validacion(MENSAJE_ENTERO, campo))
        })
        .transpose()
}

/// `plazo_dias`: entero de 1 a 31 (un texto o un decimal no valen); si no, 422 en `plazo_dias`.
/// El máximo de la regla lo revisa [`Serie::con_plazo`].
pub(super) fn plazo(valor: &Value) -> Resultado<u32> {
    valor
        .as_i64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| (1..=PLAZO_MAXIMO).contains(n))
        .ok_or_else(|| ErrorPlazo::FueraDeRango.into())
}

/// Fecha estricta o `validacion` en `campo`.
pub(super) fn fecha(texto: &str, campo: &str) -> Resultado<NaiveDate> {
    fecha_estricta(texto).ok_or_else(|| validacion(MENSAJE_FECHA, campo))
}

/// Regla desde los campos `regla_*`; `regla_tipo` es obligatorio.
pub(super) fn regla_de(campos: &Map<String, Value>) -> Resultado<Regla> {
    let tipo = match presente(campos, "regla_tipo") {
        Some(Value::String(tipo)) => tipo.clone(),
        Some(_) => return Err(ErrorRegla::TipoDesconocido.into()),
        None => return Err(validacion(MENSAJE_OBLIGATORIO, "regla_tipo")),
    };
    Ok(Regla::desde_campos(&CamposRegla {
        tipo,
        intervalo: entero_opcional(campos, "regla_intervalo")?,
        dias_semana: entero_opcional(campos, "regla_dias_semana")?,
        dia_mes: entero_opcional(campos, "regla_dia_mes")?,
        posicion: entero_opcional(campos, "regla_posicion")?,
        mes: entero_opcional(campos, "regla_mes")?,
    })?)
}

/// Regla, inicio, fin y arrastre (`None`: el de la regla por defecto).
fn serie_de(campos: &Map<String, Value>, arrastrar: Option<bool>) -> Resultado<Serie> {
    let regla = regla_de(campos)?;
    let inicio = match presente(campos, "fecha_inicio") {
        Some(Value::String(texto)) => fecha(texto, "fecha_inicio")?,
        Some(_) => return Err(validacion(MENSAJE_FECHA, "fecha_inicio")),
        None => return Err(validacion(MENSAJE_OBLIGATORIO, "fecha_inicio")),
    };
    let fin = match presente(campos, "fecha_fin") {
        None => None,
        Some(Value::String(texto)) => Some(fecha(texto, "fecha_fin")?),
        Some(_) => return Err(validacion(MENSAJE_FECHA, "fecha_fin")),
    };
    // `unica` no usa `fecha_fin`: se ignora (y se guarda `NULL`).
    let fin = if regla == Regla::Unica { None } else { fin };
    let arrastrar = arrastrar.unwrap_or_else(|| regla.arrastrar_por_defecto());
    Ok(Serie::nueva(regla, inicio, fin, Vec::new(), arrastrar)?)
}

pub(super) fn titulo(valor: &str) -> Resultado<String> {
    let recortado = valor.trim();
    if recortado.is_empty() {
        Err(validacion("El título es obligatorio", "titulo"))
    } else if !sin_control(recortado) {
        Err(validacion(
            "El título no puede tener saltos de línea ni caracteres de control",
            "titulo",
        ))
    } else if recortado.chars().count() > TITULO_MAXIMO {
        Err(validacion(
            "El título no puede tener más de 200 caracteres",
            "titulo",
        ))
    } else {
        Ok(recortado.to_string())
    }
}

pub(super) fn descripcion(valor: Option<&str>) -> Resultado<Option<String>> {
    match valor.map(str::trim) {
        None | Some("") => Ok(None),
        Some(texto) if texto.chars().count() > DESCRIPCION_MAXIMA => Err(validacion(
            "La descripción no puede tener más de 2000 caracteres",
            "descripcion",
        )),
        Some(texto) if !sin_control_salvo(texto, CONTROL_DE_TEXTO_LARGO) => Err(validacion(
            "La descripción no puede tener caracteres de control",
            "descripcion",
        )),
        Some(texto) => Ok(Some(texto.to_string())),
    }
}

/// `HH:MM` estricta en 24 h (00:00 a 23:59).
pub(super) fn hora(texto: &str) -> Resultado<String> {
    let b = texto.as_bytes();
    let digito = |i: usize| b[i].is_ascii_digit();
    let valida = b.len() == 5 && b[2] == b':' && [0, 1, 3, 4].into_iter().all(digito) && {
        let horas = (b[0] - b'0') * 10 + (b[1] - b'0');
        let minutos = (b[3] - b'0') * 10 + (b[4] - b'0');
        horas < 24 && minutos < 60
    };
    if valida {
        Ok(texto.to_string())
    } else {
        Err(validacion(MENSAJE_HORA, "hora"))
    }
}

/// `duracion_min`: entero de 1 a 1440 y solo con hora.
fn duracion(campos: &Map<String, Value>, con_hora: bool) -> Resultado<Option<i64>> {
    let Some(valor) = presente(campos, "duracion_min") else {
        return Ok(None);
    };
    let minutos = minutos(valor)?;
    if con_hora {
        Ok(Some(minutos))
    } else {
        Err(validacion(MENSAJE_DURACION_SIN_HORA, "duracion_min"))
    }
}

/// Minutos de `duracion_min`: entero de 1 a 1440 (sin mirar la hora).
pub(super) fn minutos(valor: &Value) -> Resultado<i64> {
    match valor.as_i64() {
        Some(minutos) if (1..=DURACION_MAXIMA_MIN).contains(&minutos) => Ok(minutos),
        _ => Err(validacion(MENSAJE_DURACION, "duracion_min")),
    }
}

/// La categoría de una serie debe ser del equipo ACTUAL del responsable: `de_la_categoria` es su
/// equipo (`None` si no existe) y `del_responsable`, el del responsable (`None` si no tiene, y
/// entonces ninguna vale). Si no, `validacion` en `categoria_id`.
pub fn categoria_del_equipo(
    de_la_categoria: Option<i64>,
    del_responsable: Option<i64>,
) -> Resultado<()> {
    match (de_la_categoria, del_responsable) {
        (Some(categoria), Some(responsable)) if categoria == responsable => Ok(()),
        _ => Err(validacion("La categoría no es válida", "categoria_id")),
    }
}
