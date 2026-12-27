//! Seguimiento: una fila por fecha de actividad del periodo, la búsqueda sobre ellas y el
//! reporte de un periodo.

use super::a_cargo::ACargo;
use super::estadisticas::{Estadisticas, PersonaPeriodos, estadisticas, juntar_descartadas};
use super::filas::{FilaOcurrencia, FilaSerie};
use super::filtros::{FiltroCategoria, FiltroEstado, Filtros, normalizar};
use super::vista::{
    Cargado, CategoriaItem, Indice, Item, Parte, Preparada, QuienCompleto, SituacionItem,
    orden_del_dia,
};
use crate::entrada;
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Ocurrencia, ocurrencias};
use crate::reloj;
use chrono::NaiveDate;
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::HashSet;

/// Filas como máximo en la búsqueda en pantalla.
pub const FILAS_MAXIMAS_BUSQUEDA: usize = 500;
/// Filas como máximo en un reporte.
pub const FILAS_MAXIMAS_REPORTE: usize = 20_000;

/// Una fecha de una actividad, tal como la ven la búsqueda, las estadísticas y los reportes.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FilaSeguimiento {
    pub serie_id: i64,
    pub titulo: String,
    pub fecha_original: NaiveDate,
    pub fecha_efectiva: NaiveDate,
    /// Último día para terminarla (el del `Item`).
    pub vence: NaiveDate,
    pub plazo_dias: u32,
    pub hora: Option<String>,
    pub situacion: SituacionItem,
    pub a_tiempo: Option<bool>,
    pub pospuesta: bool,
    /// Por qué toca en otro día que el de la regla (la del `Item`).
    pub movida_por: Option<String>,
    /// Personas o equipo a cargo (el Contrato).
    pub a_cargo: ACargo,
    pub equipo_nombre: Option<String>,
    pub categoria: Option<CategoriaItem>,
    pub prioridad: String,
    pub completada_el: Option<NaiveDate>,
    pub completada_hora: Option<String>,
    /// Quién la completó (`{id, nombre}`); `null` si no está completada.
    pub completada_por: Option<QuienCompleto>,
    pub motivo: Option<String>,
    pub comentario: Option<String>,
    pub serie_eliminada: bool,
    /// Si una suplente cubre esta fecha, el nombre de la titular; `null` si no.
    pub cubre_a: Option<String>,
    /// Si una suplente cubre esta fecha, su nombre; `null` si no.
    pub cubierta_por_nombre: Option<String>,
    /// La cubre quien pide el historial, como suplente (ver [`marcar_cubiertas_por`]).
    pub cubierta_por_mi: bool,
    /// La suplente que cubre esta fecha (no va en el JSON).
    #[serde(skip)]
    pub cubierta_por: Option<i64>,
}

/// Marca `cubierta_por_mi` en las filas que cubre `actor_id` como suplente: las filas se arman
/// sin actor (solo lectura) y la ruta sabe quién pide.
pub fn marcar_cubiertas_por(filas: &mut [FilaSeguimiento], actor_id: i64) {
    for fila in filas {
        fila.cubierta_por_mi = fila.cubierta_por == Some(actor_id);
    }
}

/// Respuesta de la búsqueda.
#[derive(Debug, Serialize)]
pub struct Busqueda {
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    pub hoy: NaiveDate,
    pub total: usize,
    pub truncada: bool,
    pub filas: Vec<FilaSeguimiento>,
    /// Series omitidas por datos que no se pudieron convertir (id y motivo): van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Datos del reporte que no salen de las filas; los arma quien llama.
#[derive(Debug, Serialize)]
pub struct EncabezadoReporte {
    pub de_quien: String,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
    /// "Texto: revisión", "Estado: tarde"…
    pub filtros: Vec<String>,
    /// "13/11/2026 13:45"
    pub generado: String,
}

/// `detalle` de la entrada `reporte.exportar` de la bitácora: formato (`xlsx` o `pdf`), de
/// quién es, periodo, filtros y cuántas filas salieron.
pub fn detalle_exportacion(formato: &str, encabezado: &EncabezadoReporte, filas: usize) -> String {
    serde_json::json!({
        "formato": formato,
        "de_quien": encabezado.de_quien,
        "desde": encabezado.desde.to_string(),
        "hasta": encabezado.hasta.to_string(),
        "filtros": encabezado.filtros,
        "filas": filas,
    })
    .to_string()
}

/// Reporte de un periodo: encabezado, estadísticas y filas.
#[derive(Debug, Serialize)]
pub struct Reporte {
    pub encabezado: EncabezadoReporte,
    pub estadisticas: Estadisticas,
    pub filas: Vec<FilaSeguimiento>,
    /// Series omitidas al armar las filas o las estadísticas (id y motivo, sin repetir el id):
    /// van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Filas en orden cronológico y estadísticas del periodo ("por persona", de
/// `personas_del_alcance`). Más de `FILAS_MAXIMAS_REPORTE`
/// filas es 422 en `hasta`.
pub fn armar_reporte(
    periodo: &Cargado,
    para_rachas: &Cargado,
    personas_del_alcance: &[PersonaPeriodos],
    filtros: &Filtros,
    encabezado: EncabezadoReporte,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Reporte> {
    let (filas, mut descartadas) = filas_y_descartadas(periodo, filtros, hoy, zona);
    if filas.len() > FILAS_MAXIMAS_REPORTE {
        return Err(entrada::validacion(
            "Acota el periodo o los filtros: el reporte pasa de 20 000 filas",
            "hasta",
        ));
    }
    let estadisticas = estadisticas(
        periodo,
        para_rachas,
        personas_del_alcance,
        filtros,
        hoy,
        zona,
    );
    juntar_descartadas(&mut descartadas, estadisticas.descartadas.clone());
    Ok(Reporte {
        encabezado,
        estadisticas,
        filas,
        descartadas,
    })
}

/// Filtros de la lista para el encabezado del reporte, en este orden: "Texto: …" (`texto` es el
/// parámetro tal como llegó, recortado), "Categoría: …" (el nombre que trae alguna serie de
/// `periodo` que ve quien pide, según [`las_que_ve`]; "Sin categoría", o "n.º {id}" si ninguna lo
/// trae) y "Estado: …".
pub fn filtros_del_encabezado(
    filtros: &Filtros,
    texto: Option<&str>,
    periodo: &Cargado,
    hoy: NaiveDate,
    zona: &str,
) -> Vec<String> {
    let mut lista = Vec::new();
    if let Some(texto) = texto.map(str::trim).filter(|t| !t.is_empty()) {
        lista.push(format!("Texto: {texto}"));
    }
    match filtros.categoria {
        None => {}
        Some(FiltroCategoria::Ninguna) => lista.push("Categoría: Sin categoría".to_string()),
        Some(FiltroCategoria::Una(id)) => {
            let nombre = las_que_ve(periodo, filtros, hoy, zona)
                .into_iter()
                .find_map(|serie| serie.categoria_nombre.clone())
                .unwrap_or_else(|| format!("n.º {id}"));
            lista.push(format!("Categoría: {nombre}"));
        }
    }
    if let Some(estado) = filtros.estado {
        let nombre = match estado {
            FiltroEstado::Pendiente => "pendiente",
            FiltroEstado::Atrasada => "atrasada",
            FiltroEstado::SinResolver => "sin resolver",
            FiltroEstado::Completada => "completada",
            FiltroEstado::ATiempo => "a tiempo",
            FiltroEstado::Tarde => "tarde",
            FiltroEstado::Pospuesta => "pospuesta",
            FiltroEstado::Omitida => "omitida",
        };
        lista.push(format!("Estado: {nombre}"));
    }
    lista
}

/// Las series de la categoría de `filtros` que ve el alcance de lo cargado en algún día de
/// `[desde, hasta]`, aunque ese día no tenga filas. La carga trae de más: series que una persona
/// cubrió o que eran de su equipo solo en otras fechas.
///
/// Quien lleva una serie la ve siempre; una suplente, los días que cubre; quien es o fue del
/// equipo, los de su pertenencia. También cuenta una fecha suya pospuesta al periodo.
fn las_que_ve<'a>(
    cargado: &Cargado<'a>,
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
) -> Vec<&'a FilaSerie> {
    let sin_estado = Filtros {
        texto: None,
        estado: None,
        ..filtros.clone()
    };
    let (con_filas, _) = recorrer(cargado, &sin_estado, hoy, zona, |serie, _, _, lista| {
        Ok(lista.first().map(|_| serie.id).into_iter().collect())
    });
    let con_filas: HashSet<i64> = con_filas.into_iter().collect();
    let cobertura = Indice::de(cargado).cobertura;
    let en_periodo = |dia: NaiveDate| (filtros.desde..=filtros.hasta).contains(&dia);
    let ve_un_dia = |serie: &FilaSerie| {
        Parte::todas(&cobertura, serie.id)
            .into_iter()
            .filter(|parte| parte.la_ve(cargado.alcance, serie))
            .any(|parte| match parte {
                Parte::Suplente(suplente) => cobertura
                    .cubiertas(serie.id)
                    .any(|(dia, quien)| quien == suplente && en_periodo(dia)),
                Parte::Toda | Parte::Titular => dentro_un_dia(cargado, serie.id, filtros),
            })
    };
    cargado
        .series
        .iter()
        .filter(|serie| pasa_categoria(serie, filtros.categoria))
        .filter(|serie| con_filas.contains(&serie.id) || ve_un_dia(serie))
        .collect()
}

/// Si algún día del periodo queda dentro de la pertenencia al equipo de la serie: fuera de las
/// pausas que agrega `pertenencia::recortar` (las de `id` 0). Una serie personal no las tiene.
fn dentro_un_dia(cargado: &Cargado, serie_id: i64, filtros: &Filtros) -> bool {
    let fuera: Vec<_> = cargado
        .pausas
        .iter()
        .filter(|p| p.id == 0 && p.serie_id == serie_id)
        .collect();
    // Las fechas en texto `AAAA-MM-DD` se comparan como fechas.
    filtros
        .desde
        .iter_days()
        .take_while(|dia| *dia <= filtros.hasta)
        .map(|dia| dia.to_string())
        .any(|dia| {
            !fuera
                .iter()
                .any(|p| p.desde <= dia && p.hasta.as_ref().is_none_or(|hasta| dia <= *hasta))
        })
}

/// Todas las filas del periodo que pasan los filtros, en orden cronológico
/// (fecha efectiva, luego el orden del día). Aplica la regla de visibilidad de
/// las series eliminadas. Las series con datos inválidos se descartan como en el calendario.
pub fn filas_de(
    cargado: &Cargado,
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
) -> Vec<FilaSeguimiento> {
    filas_y_descartadas(cargado, filtros, hoy, zona).0
}

/// [`filas_de`] y las series descartadas (id y motivo).
fn filas_y_descartadas(
    cargado: &Cargado,
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
) -> (Vec<FilaSeguimiento>, Vec<(i64, String)>) {
    let (mut pares, descartadas): (Vec<(Item, FilaSeguimiento)>, _) =
        recorrer(cargado, filtros, hoy, zona, |serie, preparada, _, lista| {
            de_una_serie(serie, preparada, &lista, filtros, zona)
        });
    // `orden_del_dia` termina en `serie_id` y `fecha_original`: el orden es total y estable.
    pares.sort_by(|(a, _), (b, _)| {
        a.fecha_efectiva
            .cmp(&b.fecha_efectiva)
            .then_with(|| orden_del_dia(a, b))
    });
    let filas = pares.into_iter().map(|(_, fila)| fila).collect();
    (filas, descartadas)
}

/// Las más recientes primero (fecha efectiva descendente) y hasta 500.
pub fn buscar(cargado: &Cargado, filtros: &Filtros, hoy: NaiveDate, zona: &str) -> Busqueda {
    let (mut filas, descartadas) = filas_y_descartadas(cargado, filtros, hoy, zona);
    // El ordenamiento es estable: dentro de un día se conserva el orden del día.
    filas.sort_by_key(|fila| Reverse(fila.fecha_efectiva));
    let total = filas.len();
    filas.truncate(FILAS_MAXIMAS_BUSQUEDA);
    Busqueda {
        desde: filtros.desde,
        hasta: filtros.hasta,
        hoy,
        total,
        truncada: total > FILAS_MAXIMAS_BUSQUEDA,
        filas,
        descartadas,
    }
}

/// Recorre las series que pasan el filtro de categoría con sus ocurrencias visibles de
/// `[desde, hasta]` (con la regla de las series eliminadas) y junta lo que devuelve `cada`.
/// Del filtro usa solo el rango y la categoría. Una serie con datos inválidos, o para la que
/// `cada` falla, se descarta entera y queda en la segunda lista (id y motivo).
///
/// Una serie que una ausencia afecta se recorre por partes (ver [`Parte`]): lo de la titular y
/// lo de cada suplente, cada una con su racha, solo las que ve el alcance de lo cargado. Así
/// cada fecha sale una vez y lo pausado no sale. Una serie que llega dos veces cuenta una.
pub(super) fn recorrer<'a, T>(
    cargado: &Cargado<'a>,
    filtros: &Filtros,
    hoy: NaiveDate,
    zona: &str,
    mut cada: impl FnMut(&'a FilaSerie, &Preparada<'_>, Parte, Vec<Ocurrencia>) -> Resultado<Vec<T>>,
) -> (Vec<T>, Vec<(i64, String)>) {
    let indice = Indice::de(cargado);
    let mut juntas = Vec::new();
    let mut descartadas = Vec::new();
    let mut vistas = HashSet::new();
    for serie in cargado
        .series
        .iter()
        .filter(|serie| pasa_categoria(serie, filtros.categoria))
    {
        if !vistas.insert(serie.id) {
            continue;
        }
        let mut de_la_serie = Vec::new();
        let resultado = Parte::todas(&indice.cobertura, serie.id)
            .into_iter()
            .filter(|parte| parte.la_ve(cargado.alcance, serie))
            .try_for_each(|parte| {
                let preparada = Preparada::de_lectura(serie, &indice, parte, hoy, zona)?;
                let mut lista = ocurrencias(
                    &preparada.serie,
                    &preparada.registros,
                    filtros.desde,
                    filtros.hasta,
                    hoy,
                );
                lista.retain(|o| preparada.visible(o));
                de_la_serie.extend(cada(serie, &preparada, parte, lista)?);
                Ok::<(), ErrorApi>(())
            });
        match resultado {
            Ok(()) => juntas.extend(de_la_serie),
            Err(error) => descartadas.push((serie.id, format!("{error:?}"))),
        }
    }
    (juntas, descartadas)
}

/// Filas (con su `Item`, para ordenarlas) de una serie que pasan los filtros de estado y
/// texto; cualquier dato inválido es `Interno`.
fn de_una_serie(
    serie: &FilaSerie,
    preparada: &Preparada,
    lista: &[Ocurrencia],
    filtros: &Filtros,
    zona: &str,
) -> Resultado<Vec<(Item, FilaSeguimiento)>> {
    let mut filas = Vec::new();
    for ocurrencia in lista {
        let item = preparada.item(ocurrencia, zona)?;
        if !pasa_estado(&item, filtros.estado) || !pasa_texto(serie, &item, &filtros.texto) {
            continue;
        }
        let guardada = preparada.guardada(ocurrencia.fecha_original);
        let fila = fila_de(serie, &item, guardada, zona)?;
        filas.push((item, fila));
    }
    Ok(filas)
}

/// La fila de un `Item`; lo de quién y cuándo se completó solo si está completada.
fn fila_de(
    serie: &FilaSerie,
    item: &Item,
    guardada: Option<&FilaOcurrencia>,
    zona: &str,
) -> Resultado<FilaSeguimiento> {
    let hecha = guardada.filter(|_| item.situacion == SituacionItem::Completada);
    let completada_el = hecha
        .and_then(|o| o.completada_en.as_deref())
        .map(|instante| reloj::fecha_local(instante, zona))
        .transpose()?;
    Ok(FilaSeguimiento {
        serie_id: item.serie_id,
        titulo: item.titulo.clone(),
        fecha_original: item.fecha_original,
        fecha_efectiva: item.fecha_efectiva,
        vence: item.vence,
        plazo_dias: item.plazo_dias,
        hora: item.hora.clone(),
        situacion: item.situacion,
        a_tiempo: item.a_tiempo,
        pospuesta: item.pospuesta,
        movida_por: item.movida_por.clone(),
        a_cargo: item.a_cargo.clone(),
        equipo_nombre: serie.equipo_nombre.clone(),
        categoria: item.categoria.clone(),
        prioridad: item.prioridad.clone(),
        completada_el,
        completada_hora: item.completada_hora.clone(),
        completada_por: hecha.and(item.completada_por.clone()),
        motivo: item.motivo.clone(),
        comentario: item.comentario.clone(),
        serie_eliminada: serie.eliminada(),
        cubre_a: item.cubre_a.clone(),
        cubierta_por_nombre: item.cubierta_por_nombre.clone(),
        cubierta_por_mi: false,
        cubierta_por: item.cubierta_por,
    })
}

/// La categoría de la serie es la pedida (o no tiene, con `Ninguna`).
pub(super) fn pasa_categoria(serie: &FilaSerie, filtro: Option<FiltroCategoria>) -> bool {
    match filtro {
        None => true,
        Some(FiltroCategoria::Una(id)) => serie.categoria_id.is_some_and(|c| c == id),
        Some(FiltroCategoria::Ninguna) => serie.categoria_id.is_none(),
    }
}

/// `pendiente`/`atrasada`/`sin_resolver`/`omitida`/`completada` por situación, `a_tiempo`/`tarde` por
/// `a_tiempo` y `pospuesta` por la marca, en cualquier situación.
fn pasa_estado(item: &Item, filtro: Option<FiltroEstado>) -> bool {
    match filtro {
        None => true,
        Some(FiltroEstado::Pendiente) => item.situacion == SituacionItem::Pendiente,
        Some(FiltroEstado::Atrasada) => item.situacion == SituacionItem::Atrasada,
        Some(FiltroEstado::SinResolver) => item.situacion == SituacionItem::SinResolver,
        Some(FiltroEstado::Omitida) => item.situacion == SituacionItem::Omitida,
        Some(FiltroEstado::Completada) => item.situacion == SituacionItem::Completada,
        Some(FiltroEstado::ATiempo) => item.a_tiempo == Some(true),
        Some(FiltroEstado::Tarde) => item.a_tiempo == Some(false),
        Some(FiltroEstado::Pospuesta) => item.pospuesta,
    }
}

/// El texto (ya normalizado) está en el título, la descripción, el comentario o el motivo,
/// comparando con cada campo normalizado igual. Es una búsqueda literal: `%` o `_` no son
/// comodines.
fn pasa_texto(serie: &FilaSerie, item: &Item, texto: &Option<String>) -> bool {
    let Some(texto) = texto else {
        return true;
    };
    [
        Some(serie.titulo.as_str()),
        serie.descripcion.as_deref(),
        item.comentario.as_deref(),
        item.motivo.as_deref(),
    ]
    .into_iter()
    .flatten()
    .any(|campo| normalizar(campo).contains(texto.as_str()))
}
