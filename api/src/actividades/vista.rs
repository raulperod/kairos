//! Vista "Hoy" y forma de una ocurrencia: `Item`, su orden y el armado desde las filas (qué
//! escribir ante una acción está en `decision`; el calendario, en `calendario`).

use super::a_cargo::ACargo;
use super::alcance::Alcance;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea, toca_de};
use crate::ausencias::cobertura::Cobertura;
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::avisos::estado::Alerta;
use crate::error::{ErrorApi, Resultado};
use crate::permisos::{self, Accion, Actor, DatosSerie};
use crate::recurrencia::{
    Festivos, Ocurrencia, Pausa, Registro, Regla, Serie, SiNoHabil, Situacion,
    VENTANA_ARRASTRE_DIAS, la_que_toca, motivo, ocurrencias, para_hoy, racha_actual,
    toca_sin_pausas,
};
use crate::reloj;
use crate::respaldo::Atraso;
use chrono::{Days, NaiveDate};
use serde::Serialize;
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;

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
    /// Por qué toca en otro día que el de la regla: el nombre del festivo, `"sábado"` o
    /// `"domingo"`. `null` si toca en su día o si alguien la pospuso.
    pub movida_por: Option<String>,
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
    /// Si una suplente cubre esta fecha, el nombre de la titular; `null` si no.
    pub cubre_a: Option<String>,
    /// Si una suplente cubre esta fecha, su nombre; `null` si no (o si su cuenta ya no existe).
    pub cubierta_por_nombre: Option<String>,
    /// La fecha la cubre el actor como suplente (no por un permiso: por ser la suplente).
    pub cubierta_por_mi: bool,
    /// La suplente que cubre esta fecha (no va en el JSON).
    #[serde(skip)]
    pub cubierta_por: Option<i64>,
}

/// Respuesta de `GET /api/hoy`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hoy {
    pub fecha: NaiveDate,
    pub atrasadas: Vec<Item>,
    pub del_dia: Vec<Item>,
    /// Último día de la ausencia en curso de la persona del alcance; `null` si hoy no está
    /// ausente o si el alcance es un equipo.
    pub ausente_hasta: Option<NaiveDate>,
    /// Ausencias por revisar, para jefes y administración (lo llena la ruta); `null` para los
    /// demás.
    pub ausencias_por_revisar: Option<u32>,
    /// Si hace más de 30 días (o nunca) que no se baja un respaldo, solo para la
    /// administración (lo llena la ruta); `null` para los demás.
    pub respaldo_atrasado: Option<Atraso>,
    /// Lo que anda mal con los avisos, solo para la administración (lo llena la ruta); `null`
    /// si nada o para los demás.
    pub avisos_alerta: Option<Alerta>,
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
    /// Ausencias aprobadas de las personas de las series (titulares y suplentes).
    pub ausencias: &'a [Ausencia],
    /// Tramos de suplencia de esas ausencias.
    pub tramos: &'a [Tramo],
    /// Nombre de cada suplente de esos tramos (id y nombre).
    pub suplentes: &'a [(i64, String)],
    /// De quién es la vista: con una persona, de cada serie que una ausencia afecta se muestra lo
    /// suyo (lo que lleva sin cubrir, o lo que cubre como suplente). `None` en las cargas de una
    /// sola serie (detalle, resolver una fecha), donde se ve todo.
    pub alcance: Option<Alcance>,
    /// La lista de festivos.
    pub festivos: &'a Arc<Festivos>,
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

/// Por qué la ocurrencia toca en otro día que el de la regla ([`motivo`]); `None` si toca en su
/// día o si alguien la pospuso.
pub(super) fn movida_por(festivos: &Festivos, ocurrencia: &Ocurrencia) -> Option<String> {
    if ocurrencia.pospuesta || ocurrencia.toca == ocurrencia.fecha_original {
        return None;
    }
    motivo(festivos, ocurrencia.fecha_original)
}

/// La ocurrencia de una fecha suelta, sin su regla: como si la serie fuera única en el día en que
/// `toca`. `registro` es el de esa fecha, si lo tiene.
pub(super) fn suelta(
    fecha_original: NaiveDate,
    registro: Option<&Registro>,
    toca: NaiveDate,
    plazo_dias: u32,
    hoy: NaiveDate,
) -> Option<Ocurrencia> {
    let unica = Serie {
        regla: Regla::Unica,
        fecha_inicio: toca,
        fecha_fin: None,
        pausas: Vec::new(),
        arrastrar: false,
        plazo_dias,
        si_no_habil: SiNoHabil::Igual,
        festivos: Arc::default(),
    };
    let en_su_dia: Vec<Registro> = registro
        .map(|r| Registro {
            fecha_original: toca,
            ..r.clone()
        })
        .into_iter()
        .collect();
    let efectiva = registro.and_then(|r| r.fecha_nueva).unwrap_or(toca);
    ocurrencias(&unica, &en_su_dia, efectiva, efectiva, hoy)
        .into_iter()
        .find(|o| o.fecha_original == toca)
        .map(|o| Ocurrencia {
            fecha_original,
            toca,
            ..o
        })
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

/// De quién son las fechas de una serie, por el día en que tocan, cuando una ausencia la afecta.
/// Cada parte se calcula como si fuera una serie aparte (sus fechas, su racha, su fila de hoy),
/// para que lo de la titular y lo de cada suplente no se mezclen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Parte {
    /// Toda la serie: ninguna ausencia la afecta (o no se distingue de quién es cada fecha).
    Toda,
    /// Lo de la titular: todo lo no cubierto.
    Titular,
    /// Lo que cubre esa suplente.
    Suplente(i64),
}

impl Parte {
    /// La parte de la fecha de la serie que `toca` ese día (sin mirar las pausas: las ausencias
    /// lo son).
    pub(super) fn de(cobertura: &Cobertura, serie_id: i64, toca: NaiveDate) -> Parte {
        if cobertura.titular(serie_id).is_none() {
            return Parte::Toda;
        }
        match cobertura.suplente(serie_id, toca) {
            Some(suplente) => Parte::Suplente(suplente),
            None => Parte::Titular,
        }
    }

    /// Las partes de la serie: `Toda` si no está afectada; si no, la titular y una por suplente.
    pub(super) fn todas(cobertura: &Cobertura, serie_id: i64) -> Vec<Parte> {
        if cobertura.titular(serie_id).is_none() {
            return vec![Parte::Toda];
        }
        let mut partes = vec![Parte::Titular];
        for (_, suplente) in cobertura.cubiertas(serie_id) {
            if !partes.contains(&Parte::Suplente(suplente)) {
                partes.push(Parte::Suplente(suplente));
            }
        }
        partes
    }

    /// Los `registros` de la serie que son de esta parte (`Toda`: todos).
    ///
    /// Una fecha ya resuelta se queda en el día en que tocaba entonces, aunque ahora la regla la
    /// mande a un día de otra parte: ahí no se genera de nuevo (ese día queda en pausa en `serie`).
    pub(super) fn repartir(
        self,
        serie: &mut Serie,
        cobertura: &Cobertura,
        serie_id: i64,
        mut registros: Vec<Registro>,
    ) -> Vec<Registro> {
        if self == Parte::Toda {
            return registros;
        }
        registros.retain(|registro| {
            let toca = la_que_toca(serie, registro);
            let suya = Parte::de(cobertura, serie_id, toca) == self;
            if !suya
                && let Some(dia) =
                    toca_sin_pausas(serie, registro.fecha_original).filter(|dia| *dia != toca)
            {
                // Un día lo ocupa una sola fecha de la serie: la pausa no esconde ninguna otra.
                serie.pausas.push(Pausa {
                    desde: dia,
                    hasta: Some(dia),
                });
            }
            suya
        });
        registros
    }

    /// `serie` solo con las fechas de esta parte: las de las demás quedan en pausa.
    pub(super) fn recortar(self, serie: &mut Serie, cobertura: &Cobertura, serie_id: i64) {
        match self {
            Parte::Toda => {}
            Parte::Titular => {
                let cubiertas = rachas(cobertura.cubiertas(serie_id).map(|(dia, _)| dia));
                serie
                    .pausas
                    .extend(cubiertas.into_iter().map(|(desde, hasta)| Pausa {
                        desde,
                        hasta: Some(hasta),
                    }));
            }
            Parte::Suplente(suplente) => {
                let suyas = rachas(
                    cobertura
                        .cubiertas(serie_id)
                        .filter(|(_, s)| *s == suplente)
                        .map(|(dia, _)| dia),
                );
                // Lo de fuera de sus rachas, de punta a punta.
                // Empezar en `NaiveDate::MIN` es seguro: una pausa solo se compara con los días que
                // el motor genera en el rango pedido; nunca se recorre de punta a punta.
                let mut desde = Some(NaiveDate::MIN);
                for (inicio, fin) in suyas {
                    if let Some(antes) = desde.filter(|d| *d < inicio) {
                        serie.pausas.push(Pausa {
                            desde: antes,
                            hasta: inicio.pred_opt(),
                        });
                    }
                    desde = fin.succ_opt();
                }
                if let Some(desde) = desde {
                    serie.pausas.push(Pausa { desde, hasta: None });
                }
            }
        }
    }

    /// Si `alcance` ve esta parte de la serie. Una persona ve lo propio (lo de las series que
    /// lleva o de su equipo, sin lo cubierto) y lo que ella cubre; un equipo o una carga sin
    /// alcance, todo.
    pub(super) fn la_ve(self, alcance: Option<Alcance>, fila: &FilaSerie) -> bool {
        let Some(Alcance::Persona(persona)) = alcance else {
            return true;
        };
        match self {
            Parte::Suplente(suplente) => suplente == persona,
            Parte::Toda | Parte::Titular => match &fila.a_cargo {
                Some(ACargo::Personas(personas)) => personas.iter().any(|p| p.id == persona),
                _ => true,
            },
        }
    }
}

/// Días ascendentes agrupados en rachas de días seguidos (`desde`, `hasta`).
fn rachas(dias: impl Iterator<Item = NaiveDate>) -> Vec<(NaiveDate, NaiveDate)> {
    let mut rachas: Vec<(NaiveDate, NaiveDate)> = Vec::new();
    for dia in dias {
        match rachas.last_mut() {
            Some((_, hasta)) if hasta.succ_opt() == Some(dia) => *hasta = dia,
            _ => rachas.push((dia, dia)),
        }
    }
    rachas
}

/// Nombre de la única responsable de una serie (la titular, si una ausencia la afecta).
pub(super) fn nombre_de_la_titular(fila: &FilaSerie) -> Option<String> {
    match &fila.a_cargo {
        Some(ACargo::Personas(personas)) => match personas.as_slice() {
            [unica] => Some(unica.nombre.clone()),
            _ => None,
        },
        _ => None,
    }
}

/// El nombre de la suplente `id`, si está entre los cargados.
pub(super) fn nombre_de_suplente(suplentes: &[(i64, String)], id: i64) -> Option<String> {
    suplentes
        .iter()
        .find(|(suplente, _)| *suplente == id)
        .map(|(_, nombre)| nombre.clone())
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
    /// Qué fechas de cada serie quedan en pausa o cubiertas por las ausencias.
    pub(super) cobertura: Cobertura,
    /// Nombre de cada suplente (`Cargado::suplentes`).
    suplentes: &'a [(i64, String)],
    festivos: &'a Arc<Festivos>,
    /// Las pausas que solo existen en memoria (`Cobertura::pausas_virtuales`), por serie.
    virtuales: HashMap<i64, Vec<FilaPausa>>,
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
        let cobertura = Cobertura::calcular(cargado.series, cargado.ausencias, cargado.tramos);
        let virtuales = cargado
            .series
            .iter()
            .map(|s| (s.id, cobertura.pausas_virtuales(s.id)))
            .filter(|(_, lista)| !lista.is_empty())
            .collect();
        Indice {
            pausas,
            ocurrencias,
            ventana,
            subtareas,
            hechas,
            cobertura,
            suplentes: cargado.suplentes,
            festivos: cargado.festivos,
            virtuales,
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
    cobertura: &'a Cobertura,
    suplentes: &'a [(i64, String)],
    /// El de las fechas sin cubrir.
    puede_resolver: bool,
    puede_editar: bool,
    /// Con qué decidir si el actor resuelve una fecha cubierta (solo con actor y serie vigente).
    permiso: Option<(Actor, DatosSerie)>,
    /// Quién mira (`None` en las consultas de solo lectura): `cubierta_por_mi`.
    actor_id: Option<i64>,
    /// Calculada una vez por serie (por parte).
    atencion: Atencion,
}

impl<'a> Preparada<'a> {
    /// La `parte` de la serie (ver [`Parte`]) para `actor`. Cualquier dato inválido de la
    /// serie, sus pausas u ocurrencias es `Interno`.
    pub(super) fn nueva(
        fila: &'a FilaSerie,
        indice: &'a Indice<'a>,
        parte: Parte,
        actor: &Actor,
        hoy: NaiveDate,
        zona: &str,
    ) -> Resultado<Preparada<'a>> {
        let mut preparada = Preparada::de_la_parte(fila, indice, parte, hoy, zona)?;
        let datos = fila.datos_permiso()?;
        let vigente = fila.eliminada_en.is_none();
        preparada.puede_resolver =
            vigente && permisos::puede(actor, &Accion::ResolverOcurrencia(&datos));
        preparada.puede_editar = vigente && permisos::puede(actor, &Accion::EditarSerie(&datos));
        preparada.permiso = vigente.then(|| (actor.clone(), datos));
        preparada.actor_id = Some(actor.id);
        Ok(preparada)
    }

    /// Como `nueva` pero sin actor: para consultas de solo lectura (sus `Item` salen con
    /// `puede_resolver` y `puede_editar` en `false`). Cada parte lleva su propia racha.
    pub(super) fn de_lectura(
        fila: &'a FilaSerie,
        indice: &'a Indice<'a>,
        parte: Parte,
        hoy: NaiveDate,
        zona: &str,
    ) -> Resultado<Preparada<'a>> {
        Preparada::de_la_parte(fila, indice, parte, hoy, zona)
    }

    /// La `parte` de la serie, sin actor. Lleva las pausas reales y las de las ausencias.
    fn de_la_parte(
        fila: &'a FilaSerie,
        indice: &'a Indice<'a>,
        parte: Parte,
        hoy: NaiveDate,
        zona: &str,
    ) -> Resultado<Preparada<'a>> {
        let cobertura = &indice.cobertura;
        let mut pausas: Vec<&FilaPausa> = de_la_serie(&indice.pausas, fila.id).to_vec();
        pausas.extend(de_la_serie(&indice.virtuales, fila.id));
        let mut serie = fila.serie(&pausas, indice.festivos)?;
        parte.recortar(&mut serie, cobertura, fila.id);
        let mut registros = Vec::new();
        let mut por_fecha: HashMap<NaiveDate, &FilaOcurrencia> = HashMap::new();
        for guardada in de_la_serie(&indice.ocurrencias, fila.id) {
            let registro = guardada.registro(zona)?;
            por_fecha.insert(registro.fecha_original, guardada);
            registros.push(registro);
        }
        let registros = parte.repartir(&mut serie, cobertura, fila.id, registros);
        let suyas: HashSet<NaiveDate> = registros.iter().map(|r| r.fecha_original).collect();
        por_fecha.retain(|fecha, _| suyas.contains(fecha));
        // La racha, con las filas de la ventana que el rango no trajo.
        let mut de_la_ventana = Vec::new();
        for fila_ventana in de_la_serie(&indice.ventana, fila.id) {
            let registro = fila_ventana.registro(zona)?;
            if !por_fecha.contains_key(&registro.fecha_original) {
                de_la_ventana.push(registro);
            }
        }
        let mut para_racha = parte.repartir(&mut serie, cobertura, fila.id, de_la_ventana);
        para_racha.extend(registros.iter().cloned());
        let atencion = Atencion::de(&serie, &para_racha, fila.eliminada(), hoy);
        Ok(Preparada {
            fila,
            serie,
            registros,
            por_fecha,
            subtareas: de_la_serie(&indice.subtareas, fila.id),
            hechas: &indice.hechas,
            cobertura,
            suplentes: indice.suplentes,
            puede_resolver: false,
            puede_editar: false,
            permiso: None,
            actor_id: None,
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
        // El día en que toca decide quién la cubre; la suplente la resuelve, la titular no.
        let cubierta_por = self.cobertura.suplente(fila.id, ocurrencia.toca);
        let puede_resolver = match (cubierta_por, &self.permiso) {
            (None, _) => self.puede_resolver,
            (Some(suplente), Some((actor, datos))) => {
                permisos::puede_resolver_fecha(actor, datos, Some(suplente))
            }
            (Some(_), None) => false,
        };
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
            movida_por: movida_por(&self.serie.festivos, ocurrencia),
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
            puede_resolver,
            puede_editar: self.puede_editar,
            cubre_a: cubierta_por.and_then(|_| nombre_de_la_titular(fila)),
            cubierta_por_nombre: cubierta_por.and_then(|id| nombre_de_suplente(self.suplentes, id)),
            cubierta_por_mi: cubierta_por.is_some() && cubierta_por == self.actor_id,
            cubierta_por,
        })
    }

    /// `Item` de cada ocurrencia visible de la lista.
    pub(super) fn items(&self, mut lista: Vec<Ocurrencia>, zona: &str) -> Resultado<Vec<Item>> {
        lista.retain(|o| self.visible(o));
        lista.iter().map(|o| self.item(o, zona)).collect()
    }
}

/// Atrasadas y del día de una serie, de las partes que ve `alcance`; cualquier dato inválido
/// es `Interno`.
fn de_una_serie(
    fila: &FilaSerie,
    indice: &Indice,
    alcance: Option<Alcance>,
    actor: &Actor,
    hoy: NaiveDate,
    zona: &str,
) -> Resultado<(Vec<Item>, Vec<Item>)> {
    let mut todas_atrasadas = Vec::new();
    let mut todo_del_dia = Vec::new();
    for parte in Parte::todas(&indice.cobertura, fila.id) {
        if !parte.la_ve(alcance, fila) {
            continue;
        }
        let preparada = Preparada::nueva(fila, indice, parte, actor, hoy, zona)?;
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
        todas_atrasadas.extend(atrasadas);
        todo_del_dia.extend(del_dia);
    }
    Ok((todas_atrasadas, todo_del_dia))
}

/// La persona del alcance, si es una persona.
fn persona_de(alcance: Option<Alcance>) -> Option<i64> {
    match alcance {
        Some(Alcance::Persona(persona)) => Some(persona),
        _ => None,
    }
}

/// Vista "Hoy" a partir de lo cargado. Una serie cuyos datos (o los de sus pausas u
/// ocurrencias) no se pueden convertir se descarta y queda en `descartadas`. Una serie que
/// llega dos veces (la de una persona trae las que lleva y las que cubre) cuenta una.
pub fn armar_hoy(cargado: &Cargado, actor: &Actor, hoy: NaiveDate, zona: &str) -> Hoy {
    let indice = Indice::de(cargado);
    let mut vista = Hoy {
        fecha: hoy,
        atrasadas: Vec::new(),
        del_dia: Vec::new(),
        ausente_hasta: persona_de(cargado.alcance)
            .and_then(|persona| indice.cobertura.ausente_hasta(persona, hoy)),
        ausencias_por_revisar: None,
        respaldo_atrasado: None,
        avisos_alerta: None,
        descartadas: Vec::new(),
    };
    let mut vistas = HashSet::new();
    for fila in cargado.series {
        if !vistas.insert(fila.id) {
            continue;
        }
        match de_una_serie(fila, &indice, cargado.alcance, actor, hoy, zona) {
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
/// no está en lo cargado es `Interno`. Si una ausencia afecta la serie, se calcula con la parte
/// del día en que toca (ver [`Parte`]).
///
/// Una fila pendiente de una fecha que la regla ya no genera (el motor la ignora) se calcula
/// como si la serie fuera única en el día en que toca, con el plazo de la serie.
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
    let guardada = cargado
        .ocurrencias
        .iter()
        .rev()
        .find(|o| o.serie_id == serie_id && o.fecha_original == fecha_original.to_string());
    let toca = toca_de(
        &fila.serie(&[], cargado.festivos)?,
        fecha_original,
        guardada,
    )?;
    let parte = Parte::de(&indice.cobertura, serie_id, toca);
    let preparada = Preparada::nueva(fila, &indice, parte, actor, hoy, zona)?;
    let registro = preparada
        .registros
        .iter()
        .rev()
        .find(|r| r.fecha_original == fecha_original);
    let efectiva = registro.and_then(|r| r.fecha_nueva).unwrap_or(toca);
    ocurrencias(
        &preparada.serie,
        &preparada.registros,
        efectiva,
        efectiva,
        hoy,
    )
    .into_iter()
    .find(|o| o.fecha_original == fecha_original)
    .or_else(|| {
        let plazo_dias = preparada.serie.plazo_dias;
        suelta(fecha_original, registro, toca, plazo_dias, hoy)
    })
    .ok_or_else(|| {
        ErrorApi::Interno(format!(
            "ocurrencia {fecha_original} de la serie {serie_id} sin calcular"
        ))
    })
    .and_then(|o| preparada.item(&o, zona))
}
