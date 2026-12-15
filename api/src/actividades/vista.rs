//! Vista "Hoy" y forma de una ocurrencia: `Item`, su orden y el armado desde las filas (qué
//! escribir ante una acción está en `decision`; el calendario, en `calendario`).

use super::a_cargo::ACargo;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea};
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor};
use crate::recurrencia::{
    Ocurrencia, Registro, Regla, Serie, Situacion, VENTANA_ARRASTRE_DIAS, ocurrencias, para_hoy,
    racha_actual,
};
use crate::reloj;
use chrono::{Days, NaiveDate};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap, HashSet};

/// Situación de una ocurrencia en JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SituacionItem {
    Pendiente,
    /// Pasada sin resolver que "Hoy" muestra: de la racha actual de una serie que arrastra, o
    /// pospuesta y vencida dentro de la ventana de arrastre.
    Atrasada,
    /// Cualquier otra fecha pasada sin resolver: ya no pide atención.
    SinResolver,
    Completada,
    Omitida,
}

/// Categoría de la serie de un `Item`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CategoriaItem {
    pub id: i64,
    pub nombre: String,
    pub color: String,
}

/// Subtarea de la serie y si está hecha en esta ocurrencia.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SubtareaItem {
    pub id: i64,
    pub titulo: String,
    pub hecha: bool,
}

/// Quién completó una ocurrencia: `{id, nombre}`. Con el id, la interfaz compara con quien mira.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct QuienCompleto {
    pub id: i64,
    pub nombre: String,
}

impl QuienCompleto {
    /// El de una fila guardada, si tiene id y nombre (la cuenta puede ya no existir).
    pub(super) fn de(fila: &FilaOcurrencia) -> Option<QuienCompleto> {
        Some(QuienCompleto {
            id: fila.completada_por?,
            nombre: fila.completada_por_nombre.clone()?,
        })
    }
}

/// Racha de fechas sin resolver de una serie, en la fila que la lleva.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct AtrasoItem {
    /// La fecha original más vieja de la racha.
    pub desde: NaiveDate,
    /// Cuántas fechas sin resolver (sin contar la de hoy cuando la lleva su fila).
    pub fechas: u32,
}

/// Una ocurrencia tal como la ve la interfaz.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Item {
    pub serie_id: i64,
    pub titulo: String,
    pub hora: Option<String>,
    pub duracion_min: Option<i64>,
    pub prioridad: String,
    pub fecha_original: NaiveDate,
    pub fecha_efectiva: NaiveDate,
    /// Último día para terminarla: `fecha_efectiva + plazo_dias − 1` (con plazo 1, la efectiva).
    pub vence: NaiveDate,
    /// Días para terminarla, los de su serie.
    pub plazo_dias: u32,
    pub situacion: SituacionItem,
    /// Solo si está completada; `null` en otro caso.
    pub a_tiempo: Option<bool>,
    pub pospuesta: bool,
    pub comentario: Option<String>,
    /// Hora local `HH:MM` (en `ZONA_HORARIA`) en que se completó; `null` si no está completada.
    pub completada_hora: Option<String>,
    /// Quién la completó; `null` si no está completada (o si esa cuenta ya no existe).
    pub completada_por: Option<QuienCompleto>,
    /// La de la fila; 0 si no hay fila.
    pub version: i64,
    /// Personas o equipo a cargo; se serializa como el Contrato ([`ACargo::json`]).
    pub a_cargo: ACargo,
    /// A cargo no es exactamente `[creador]`.
    pub asignada: bool,
    /// Solo si es asignada.
    pub creador_nombre: Option<String>,
    pub categoria: Option<CategoriaItem>,
    /// En su orden.
    pub subtareas: Vec<SubtareaItem>,
    /// El de la fila de la ocurrencia (pospuesta u omitida).
    pub motivo: Option<String>,
    /// Solo en la fila no pospuesta que arrastra la racha de su serie; `null` en otro caso.
    pub atraso: Option<AtrasoItem>,
    pub puede_resolver: bool,
    pub puede_editar: bool,
}

/// Respuesta de `GET /api/hoy`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hoy {
    pub fecha: NaiveDate,
    pub atrasadas: Vec<Item>,
    pub del_dia: Vec<Item>,
    /// Series omitidas por datos que no se pudieron convertir (id y motivo): van a la bitácora.
    #[serde(skip)]
    pub descartadas: Vec<(i64, String)>,
}

/// Todo lo cargado de D1 para un alcance.
#[derive(Debug, Clone, Copy)]
pub struct Cargado<'a> {
    pub series: &'a [FilaSerie],
    pub pausas: &'a [FilaPausa],
    pub ocurrencias: &'a [FilaOcurrencia],
    pub subtareas: &'a [FilaSubtarea],
    pub hechas: &'a [FilaHecha],
    /// Más filas de las mismas series desde `desde_ventana(hoy)`, solo para calcular la racha
    /// cuando `ocurrencias` trae únicamente las de un rango (una fila que esté en las dos listas
    /// cuenta una vez: la de `ocurrencias`). Vacía si `ocurrencias` ya cubre la ventana.
    pub ventana: &'a [FilaOcurrencia],
}

/// Si una fecha pasada sin resolver de una serie sigue pidiendo atención, igual que en "Hoy".
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Atencion {
    /// [`racha_actual`] de la serie.
    racha: BTreeSet<NaiveDate>,
    /// Si la serie arrastra, el primer día de la ventana: una pospuesta vencida desde ahí la
    /// muestra "Hoy" suelta. `None` si no arrastra.
    pospuestas_desde: Option<NaiveDate>,
}

impl Atencion {
    /// La de una serie eliminada es vacía: "Hoy" no la muestra, así que nada suyo pide atención.
    pub(super) fn de(
        serie: &Serie,
        registros: &[Registro],
        eliminada: bool,
        hoy: NaiveDate,
    ) -> Atencion {
        if eliminada {
            return Atencion::default();
        }
        Atencion {
            racha: racha_actual(serie, registros, hoy),
            pospuestas_desde: serie.arrastrar.then(|| desde_ventana(hoy)),
        }
    }

    /// `Atrasada` si la fecha pide atención (está en la racha o es una pospuesta vencida que
    /// "Hoy" muestra suelta) y `SinResolver` si no. Lo demás no cambia: lo de hoy en adelante
    /// sigue pendiente y lo resuelto, igual.
    pub(super) fn situacion(
        &self,
        situacion: SituacionItem,
        fecha_original: NaiveDate,
        fecha_efectiva: NaiveDate,
        pospuesta: bool,
    ) -> SituacionItem {
        if !matches!(
            situacion,
            SituacionItem::Atrasada | SituacionItem::SinResolver
        ) {
            return situacion;
        }
        let pide = if pospuesta {
            self.pospuestas_desde
                .is_some_and(|desde| fecha_efectiva >= desde)
        } else {
            self.racha.contains(&fecha_original)
        };
        if pide {
            SituacionItem::Atrasada
        } else {
            SituacionItem::SinResolver
        }
    }
}

/// Situación del motor en JSON y, si está completada, si fue a tiempo. Lo pasado sin resolver
/// sale `Atrasada`; [`Atencion`] decide si sigue así o queda `SinResolver`.
pub fn situacion_item(situacion: &Situacion) -> (SituacionItem, Option<bool>) {
    match *situacion {
        Situacion::Pendiente => (SituacionItem::Pendiente, None),
        Situacion::Atrasada => (SituacionItem::Atrasada, None),
        Situacion::Completada { a_tiempo } => (SituacionItem::Completada, Some(a_tiempo)),
        Situacion::Omitida => (SituacionItem::Omitida, None),
    }
}

/// Primer día de la ventana de arrastre: `hoy − VENTANA_ARRASTRE_DIAS`.
pub fn desde_ventana(hoy: NaiveDate) -> NaiveDate {
    hoy.checked_sub_days(Days::new(VENTANA_ARRASTRE_DIAS.unsigned_abs()))
        .unwrap_or(NaiveDate::MIN)
}

/// Hora ascendente con las que no tienen hora al final.
fn por_hora(a: &Item, b: &Item) -> Ordering {
    match (&a.hora, &b.hora) {
        (Some(x), Some(y)) => x.cmp(y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

/// alta → media → baja (otro valor, al final).
fn rango_prioridad(prioridad: &str) -> u8 {
    match prioridad {
        "alta" => 0,
        "media" => 1,
        "baja" => 2,
        _ => 3,
    }
}

/// Fecha por la que se ordena una atrasada: el `desde` de su atraso o, sin él, la efectiva.
fn fecha_de_orden(item: &Item) -> NaiveDate {
    item.atraso.map_or(item.fecha_efectiva, |a| a.desde)
}

/// `atrasadas`: `desde` del atraso (o fecha efectiva) ascendente, luego hora (sin hora al final),
/// luego `serie_id`.
pub fn ordenar_atrasadas(items: &mut [Item]) {
    items.sort_by(|a, b| {
        fecha_de_orden(a)
            .cmp(&fecha_de_orden(b))
            .then_with(|| por_hora(a, b))
            .then_with(|| a.serie_id.cmp(&b.serie_id))
            .then_with(|| a.fecha_original.cmp(&b.fecha_original))
    });
}

/// Orden dentro de un día: hora ascendente (sin hora al final), prioridad alta → media → baja,
/// título (sin distinguir mayúsculas), `serie_id` y `fecha_original`.
pub(super) fn orden_del_dia(a: &Item, b: &Item) -> Ordering {
    por_hora(a, b)
        .then_with(|| rango_prioridad(&a.prioridad).cmp(&rango_prioridad(&b.prioridad)))
        .then_with(|| a.titulo.to_lowercase().cmp(&b.titulo.to_lowercase()))
        .then_with(|| a.serie_id.cmp(&b.serie_id))
        .then_with(|| a.fecha_original.cmp(&b.fecha_original))
}

/// `del_dia`: con el orden de un día.
pub fn ordenar_del_dia(items: &mut [Item]) {
    items.sort_by(orden_del_dia);
}

/// Lo cargado, agrupado por serie.
pub(super) struct Indice<'a> {
    pausas: HashMap<i64, Vec<&'a FilaPausa>>,
    ocurrencias: HashMap<i64, Vec<&'a FilaOcurrencia>>,
    /// Las de `Cargado::ventana`, por serie.
    ventana: HashMap<i64, Vec<&'a FilaOcurrencia>>,
    /// Ya en su orden (`orden` y luego `id`).
    subtareas: HashMap<i64, Vec<&'a FilaSubtarea>>,
    /// (ocurrencia, subtarea) hechas.
    hechas: HashSet<(i64, i64)>,
}

impl<'a> Indice<'a> {
    pub(super) fn de(cargado: &Cargado<'a>) -> Indice<'a> {
        let mut pausas: HashMap<i64, Vec<&FilaPausa>> = HashMap::new();
        for pausa in cargado.pausas {
            pausas.entry(pausa.serie_id).or_default().push(pausa);
        }
        let mut ocurrencias: HashMap<i64, Vec<&FilaOcurrencia>> = HashMap::new();
        for ocurrencia in cargado.ocurrencias {
            ocurrencias
                .entry(ocurrencia.serie_id)
                .or_default()
                .push(ocurrencia);
        }
        let mut ventana: HashMap<i64, Vec<&FilaOcurrencia>> = HashMap::new();
        for ocurrencia in cargado.ventana {
            ventana
                .entry(ocurrencia.serie_id)
                .or_default()
                .push(ocurrencia);
        }
        let mut subtareas: HashMap<i64, Vec<&FilaSubtarea>> = HashMap::new();
        for subtarea in cargado.subtareas {
            subtareas
                .entry(subtarea.serie_id)
                .or_default()
                .push(subtarea);
        }
        for lista in subtareas.values_mut() {
            lista.sort_by_key(|s| (s.orden, s.id));
        }
        let hechas = cargado
            .hechas
            .iter()
            .map(|h| (h.ocurrencia_id, h.subtarea_id))
            .collect();
        Indice {
            pausas,
            ocurrencias,
            ventana,
            subtareas,
            hechas,
        }
    }
}

/// Lista de una serie en un índice (vacía si no tiene).
fn de_la_serie<T>(mapa: &HashMap<i64, Vec<T>>, serie_id: i64) -> &[T] {
    mapa.get(&serie_id).map_or(&[][..], Vec::as_slice)
}

/// Una serie lista para calcular sus ocurrencias y armar sus `Item`.
pub(super) struct Preparada<'a> {
    fila: &'a FilaSerie,
    pub(super) serie: Serie,
    pub(super) registros: Vec<Registro>,
    /// Fila de cada fecha original. Con dos de la misma fecha (no debería: hay UNIQUE), vale la
    /// última, como en el motor.
    por_fecha: HashMap<NaiveDate, &'a FilaOcurrencia>,
    subtareas: &'a [&'a FilaSubtarea],
    hechas: &'a HashSet<(i64, i64)>,
    puede_resolver: bool,
    puede_editar: bool,
    /// Calculada una vez por serie.
    atencion: Atencion,
}

impl<'a> Preparada<'a> {
    /// Cualquier dato inválido de la serie, sus pausas u ocurrencias es `Interno`.
    pub(super) fn nueva(
        fila: &'a FilaSerie,
        indice: &'a Indice<'a>,
        actor: &Actor,
        hoy: NaiveDate,
        zona: &str,
    ) -> Resultado<Preparada<'a>> {
        let mut preparada = Preparada::de_lectura(fila, indice, hoy, zona)?;
        let datos = fila.datos_permiso()?;
        let vigente = fila.eliminada_en.is_none();
        preparada.puede_resolver =
            vigente && permisos::puede(actor, &Accion::ResolverOcurrencia(&datos));
        preparada.puede_editar = vigente && permisos::puede(actor, &Accion::EditarSerie(&datos));
        Ok(preparada)
    }

    /// Como `nueva` pero sin actor: para consultas de solo lectura (sus `Item` salen con
    /// `puede_resolver` y `puede_editar` en `false`).
    pub(super) fn de_lectura(
        fila: &'a FilaSerie,
        indice: &'a Indice<'a>,
        hoy: NaiveDate,
        zona: &str,
    ) -> Resultado<Preparada<'a>> {
        let serie = fila.serie(de_la_serie(&indice.pausas, fila.id))?;
        let guardadas = de_la_serie(&indice.ocurrencias, fila.id);
        let registros = guardadas
            .iter()
            .map(|o| o.registro(zona))
            .collect::<Resultado<Vec<Registro>>>()?;
        let por_fecha: HashMap<NaiveDate, &FilaOcurrencia> = registros
            .iter()
            .zip(guardadas)
            .map(|(r, o)| (r.fecha_original, *o))
            .collect();
        // La racha, con las filas de la ventana que el rango no trajo.
        let mut para_racha = registros.clone();
        for fila_ventana in de_la_serie(&indice.ventana, fila.id) {
            let registro = fila_ventana.registro(zona)?;
            if !por_fecha.contains_key(&registro.fecha_original) {
                para_racha.push(registro);
            }
        }
        let atencion = Atencion::de(&serie, &para_racha, fila.eliminada(), hoy);
        Ok(Preparada {
            fila,
            serie,
            registros,
            por_fecha,
            subtareas: de_la_serie(&indice.subtareas, fila.id),
            hechas: &indice.hechas,
            puede_resolver: false,
            puede_editar: false,
            atencion,
        })
    }

    /// Fila guardada de la ocurrencia `fecha_original`, si la hay.
    pub(super) fn guardada(&self, fecha_original: NaiveDate) -> Option<&'a FilaOcurrencia> {
        self.por_fecha.get(&fecha_original).copied()
    }

    /// De una serie eliminada solo se muestran las ocurrencias completadas u omitidas.
    pub(super) fn visible(&self, ocurrencia: &Ocurrencia) -> bool {
        self.fila.eliminada_en.is_none()
            || matches!(
                ocurrencia.situacion,
                Situacion::Completada { .. } | Situacion::Omitida
            )
    }

    /// `Item` de una ocurrencia calculada por el motor (lo pasado sin resolver, `Atrasada` o
    /// `SinResolver` según la racha de la serie). Un `completada_en` mal guardado es `Interno`.
    pub(super) fn item(&self, ocurrencia: &Ocurrencia, zona: &str) -> Resultado<Item> {
        let fila = self.fila;
        let guardada = self.guardada(ocurrencia.fecha_original);
        let completada_hora = match (&ocurrencia.situacion, guardada) {
            (Situacion::Completada { .. }, Some(fila)) => fila
                .completada_en
                .as_deref()
                .map(|instante| reloj::hora_local(instante, zona))
                .transpose()?,
            _ => None,
        };
        let completada_por = match (&ocurrencia.situacion, guardada) {
            (Situacion::Completada { .. }, Some(fila)) => QuienCompleto::de(fila),
            _ => None,
        };
        let (situacion, a_tiempo) = situacion_item(&ocurrencia.situacion);
        let situacion = self.atencion.situacion(
            situacion,
            ocurrencia.fecha_original,
            ocurrencia.fecha_efectiva,
            ocurrencia.pospuesta,
        );
        let asignada = fila.asignada()?;
        let a_cargo = fila.a_cargo()?.clone();
        let categoria = fila.categoria();
        let subtareas = self
            .subtareas
            .iter()
            .map(|s| SubtareaItem {
                id: s.id,
                titulo: s.titulo.clone(),
                hecha: guardada.is_some_and(|o| self.hechas.contains(&(o.id, s.id))),
            })
            .collect();
        Ok(Item {
            serie_id: fila.id,
            titulo: fila.titulo.clone(),
            hora: fila.hora.clone(),
            duracion_min: fila.duracion_min,
            prioridad: fila.prioridad.clone(),
            fecha_original: ocurrencia.fecha_original,
            fecha_efectiva: ocurrencia.fecha_efectiva,
            vence: ocurrencia.vence,
            plazo_dias: self.serie.plazo_dias,
            situacion,
            a_tiempo,
            pospuesta: ocurrencia.pospuesta,
            comentario: guardada.and_then(|o| o.comentario.clone()),
            completada_hora,
            completada_por,
            version: guardada.map_or(0, |o| o.version),
            a_cargo,
            asignada,
            creador_nombre: asignada.then(|| fila.creador_nombre.clone()),
            categoria,
            subtareas,
            motivo: guardada.and_then(|o| o.motivo.clone()),
            atraso: None,
            puede_resolver: self.puede_resolver,
            puede_editar: self.puede_editar,
        })
    }

    /// `Item` de cada ocurrencia visible de la lista.
    pub(super) fn items(&self, mut lista: Vec<Ocurrencia>, zona: &str) -> Resultado<Vec<Item>> {
        lista.retain(|o| self.visible(o));
        lista.iter().map(|o| self.item(o, zona)).collect()
    }
}

/// Atrasadas y del día de una serie; cualquier dato inválido es `Interno`.
fn de_una_serie(
    fila: &FilaSerie,
    indice: &Indice,
    actor: &Actor,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<(Vec<Item>, Vec<Item>)> {
    let preparada = Preparada::nueva(fila, indice, actor, hoy, zona)?;
    let vista = para_hoy(&preparada.serie, &preparada.registros, hoy);
    let mut atrasadas = preparada.items(vista.atrasadas, zona)?;
    let mut del_dia = preparada.items(vista.del_dia, zona)?;
    // La racha va en la fila no pospuesta de su fecha (la atrasada o la de hoy).
    if let Some(atraso) = vista.atraso {
        let lleva = atrasadas
            .iter_mut()
            .chain(del_dia.iter_mut())
            .find(|i| !i.pospuesta && i.fecha_original == atraso.de);
        if let Some(item) = lleva {
            item.atraso = Some(AtrasoItem {
                desde: atraso.desde,
                fechas: atraso.fechas,
            });
        }
    }
    Ok((atrasadas, del_dia))
}

/// Vista "Hoy" a partir de lo cargado. Una serie cuyos datos (o los de sus pausas u
/// ocurrencias) no se pueden convertir se descarta y queda en `descartadas`.
pub fn armar_hoy(cargado: &Cargado, actor: &Actor, hoy: NaiveDate, zona: &str) -> Hoy {
    let indice = Indice::de(cargado);
    let mut vista = Hoy {
        fecha: hoy,
        atrasadas: Vec::new(),
        del_dia: Vec::new(),
        descartadas: Vec::new(),
    };
    for fila in cargado.series {
        match de_una_serie(fila, &indice, actor, hoy, zona) {
            Ok((atrasadas, del_dia)) => {
                vista.atrasadas.extend(atrasadas);
                vista.del_dia.extend(del_dia);
            }
            Err(error) => vista.descartadas.push((fila.id, format!("{error:?}"))),
        }
    }
    ordenar_atrasadas(&mut vista.atrasadas);
    ordenar_del_dia(&mut vista.del_dia);
    vista
}

/// `Item` de la ocurrencia `fecha_original` de la serie `serie_id` de lo cargado. Una serie que
/// no está en lo cargado es `Interno`.
///
/// Una fila pendiente de una fecha que la regla ya no genera (el motor la ignora) se calcula
/// como si la serie fuera única en esa fecha, con el plazo de la serie.
///
/// La racha sale de las filas de `cargado`: si no trae todas las de la serie, puede salir
/// `Atrasada` una fecha que con todas saldría `SinResolver` (nunca al revés). Al escribir una
/// ocurrencia, `ParaResolver` también carga las filas de la ventana, así que el PUT sale bien;
/// solo una carga sin la ventana podría inflar "Atrasada". El detalle la corrige con su historial.
pub fn item_de(
    cargado: &Cargado,
    actor: &Actor,
    serie_id: i64,
    fecha_original: NaiveDate,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<Item> {
    let fila = cargado
        .series
        .iter()
        .find(|s| s.id == serie_id)
        .ok_or_else(|| ErrorApi::Interno(format!("serie {serie_id} no cargada")))?;
    let indice = Indice::de(cargado);
    let preparada = Preparada::nueva(fila, &indice, actor, hoy, zona)?;
    let efectiva = preparada
        .registros
        .iter()
        .rev()
        .find(|r| r.fecha_original == fecha_original)
        .and_then(|r| r.fecha_nueva)
        .unwrap_or(fecha_original);
    let buscar = |serie: &Serie| {
        ocurrencias(serie, &preparada.registros, efectiva, efectiva, hoy)
            .into_iter()
            .find(|o| o.fecha_original == fecha_original)
    };
    let unica = Serie {
        regla: Regla::Unica,
        fecha_inicio: fecha_original,
        fecha_fin: None,
        pausas: Vec::new(),
        arrastrar: preparada.serie.arrastrar,
        plazo_dias: preparada.serie.plazo_dias,
    };
    buscar(&preparada.serie)
        .or_else(|| buscar(&unica))
        .ok_or_else(|| {
            ErrorApi::Interno(format!(
                "ocurrencia {fecha_original} de la serie {serie_id} sin calcular"
            ))
        })
        .and_then(|o| preparada.item(&o, zona))
}
