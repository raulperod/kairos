// Tipos y peticiones de actividades (series, "Hoy", calendario, detalle, ocurrencias y pausas).
// Reflejan exactamente el contrato de la API (`api/src/rutas/` y las claves que fijan las pruebas
// de `pruebas-api/`): los cuerpos llevan solo estos campos.
import { hoyLocal } from "../fechas";
import type { Categoria } from "./categorias";
import { pedir } from "./cliente";
import type { Festivo } from "./festivos";
import type { AlertaAvisos } from "./estadoAvisos";
import { tomarPrecargaHoy } from "./precarga";

export type { Categoria, ColorCategoria } from "./categorias";

/**
 * De quién se ven las actividades: las propias, las de una persona o las de todo un equipo.
 * Viaja como `?usuario=ID` o `?equipo=ID`; lo propio no lleva parámetro.
 */
export type Alcance = { tipo: "yo" } | { tipo: "persona"; id: number } | { tipo: "equipo"; id: number };

/** Parámetros de consulta del alcance (`usuario` o `equipo`), para sumarlos a otros. */
export function parametrosDeAlcance(alcance: Alcance = { tipo: "yo" }): [string, string][] {
  if (alcance.tipo === "persona") return [["usuario", String(alcance.id)]];
  if (alcance.tipo === "equipo") return [["equipo", String(alcance.id)]];
  return [];
}

/** `ruta` con su cadena de consulta (sin `?` si no hay parámetros). */
export function conConsulta(ruta: string, parametros: [string, string][]): string {
  const consulta = new URLSearchParams(parametros).toString();
  return consulta ? `${ruta}?${consulta}` : ruta;
}

/**
 * Quién lleva una serie: una o varias personas (por nombre), o todo un equipo (quien esté en él
 * cada día). Reemplaza a `responsable_id` y `responsable_nombre` en la serie, el `Item` y la
 * fila de seguimiento.
 */
export type ACargo = { tipo: "personas"; personas: { id: number; nombre: string }[] } | { tipo: "equipo"; equipo: { id: number; nombre: string } };

/** Quién completó una fecha: `{id, nombre}` (en `Item` y en la fila de seguimiento). */
export type QuienCompleto = { id: number; nombre: string };

/** `a_cargo` en el cuerpo de crear y de cortar: los ids de las personas, o el equipo entero. */
export type ACargoPedido = { personas: number[] } | { equipo: number };

export type TipoRegla = "unica" | "diaria" | "semanal" | "mensual_dia" | "mensual_posicion" | "anual";

/** Qué pasa con una fecha que cae en día no hábil. */
export type SiNoHabil = "igual" | "saltar" | "siguiente" | "anterior";

/** Campos de la regla. Solo van los que usa `regla_tipo`; los demás se omiten. */
export interface CamposRegla {
  regla_tipo: TipoRegla;
  regla_intervalo?: number;
  /** Máscara de bits: lunes = 1, martes = 2, … domingo = 64. */
  regla_dias_semana?: number;
  regla_dia_mes?: number;
  /** 1, 2, 3, 4 o −1 (último). */
  regla_posicion?: number;
  regla_mes?: number;
  /** Sin él, la API pone el de la regla (o, al cortar sin cambiar de tipo, conserva el actual). */
  si_no_habil?: SiNoHabil;
}

/** Cuerpo de `POST /api/series/vista-previa`. */
export interface PedidoVistaPrevia extends CamposRegla {
  fecha_inicio: string;
  fecha_fin?: string;
}

/** Cuerpo de `POST /api/series`. */
export interface NuevaSerie extends PedidoVistaPrevia {
  titulo: string;
  descripcion?: string;
  hora?: string;
  duracion_min?: number;
  arrastrar?: boolean;
  /** Otras personas o el equipo (asignar); sin él, solo quien crea. */
  a_cargo?: ACargoPedido;
  prioridad?: Prioridad;
  /** Una categoría del equipo del responsable. */
  categoria_id?: number;
  /** Títulos, en orden (hasta 20). */
  subtareas?: string[];
  /** Días para terminarla, contando el de inicio (1–31; sin él, 1). */
  plazo_dias?: number;
}

export type Prioridad = "alta" | "media" | "baja";

/** Serie con las claves de la fase 1, como la devuelve `POST /api/series`. */
export interface Serie {
  id: number;
  titulo: string;
  descripcion: string | null;
  hora: string | null;
  duracion_min: number | null;
  prioridad: string;
  regla_tipo: TipoRegla;
  regla_intervalo: number | null;
  regla_dias_semana: number | null;
  regla_dia_mes: number | null;
  regla_posicion: number | null;
  regla_mes: number | null;
  fecha_inicio: string;
  fecha_fin: string | null;
  /** Días para terminar cada ocurrencia, contando el de inicio (1–31). */
  plazo_dias: number;
  arrastrar: boolean;
  si_no_habil: SiNoHabil;
  creador_id: number;
  a_cargo: ACargo;
  /** El equipo de quienes la llevan, al crearla o cortarla. */
  equipo_id: number | null;
  creado_en: string;
}

/**
 * La serie como sale en su detalle: la de la fase 1 con la categoría, el nombre del creador,
 * si es asignada, si está eliminada y de qué serie salió al cortarla.
 */
export interface SerieDetalle extends Serie {
  categoria: CategoriaItem | null;
  creador_nombre: string;
  /** `a_cargo` no es exactamente el creador. */
  asignada: boolean;
  eliminada: boolean;
  /** La serie de la que salió al cortar "desde una fecha"; `null` si no. */
  serie_origen_id: number | null;
  /** El nombre del equipo de la serie (`equipo_id`), tal cual; `null` si no tiene. */
  equipo_nombre: string | null;
}

/** Subtarea de la serie en el detalle (y en la respuesta de editar o cortar). */
export interface SubtareaSerie {
  id: number;
  titulo: string;
  orden: number;
}

/** Respuesta de `PATCH /api/series/:id` y de `POST /api/series/:id/cortar`. */
export interface SerieEditada extends SerieDetalle {
  subtareas: SubtareaSerie[];
}

/**
 * `atrasada`: lo que Hoy todavía pide (la racha actual de una serie que arrastra, o una pospuesta
 * vencida). `sin_resolver`: cualquier otra fecha pasada que no se resolvió; ya no pide atención.
 */
export type Situacion = "pendiente" | "atrasada" | "sin_resolver" | "completada" | "omitida";

/** Sin resolver todavía (pendiente, atrasada o sin resolver): se puede completar, posponer u omitir. */
export const estaAbierta = (situacion: Situacion) => situacion === "pendiente" || situacion === "atrasada" || situacion === "sin_resolver";

/** La categoría de la serie, como viaja en un `Item` y en la serie del detalle. */
export type CategoriaItem = Pick<Categoria, "id" | "nombre" | "color">;

/** Subtarea de la serie y si está hecha en esta ocurrencia. */
export interface Subtarea {
  id: number;
  titulo: string;
  hecha: boolean;
}

/** Una ocurrencia en "Hoy" y el calendario (y la respuesta de los `PUT` de ocurrencias). */
export interface Item {
  serie_id: number;
  titulo: string;
  hora: string | null;
  duracion_min: number | null;
  prioridad: string;
  fecha_original: string;
  fecha_efectiva: string;
  /** Último día del plazo: `fecha_efectiva + plazo_dias − 1`. */
  vence: string;
  plazo_dias: number;
  situacion: Situacion;
  /** `null` salvo en `completada`. */
  a_tiempo: boolean | null;
  pospuesta: boolean;
  comentario: string | null;
  /** Hora local `HH:MM` (zona de la oficina) en que se completó; `null` si no está completada. */
  completada_hora: string | null;
  /** Quién la completó; `null` si no está completada (o si esa cuenta ya no existe). */
  completada_por: QuienCompleto | null;
  /** 0 si la ocurrencia aún no tiene fila. */
  version: number;
  a_cargo: ACargo;
  /** `a_cargo` no es exactamente el creador. */
  asignada: boolean;
  /** Solo si es asignada. */
  creador_nombre: string | null;
  categoria: CategoriaItem | null;
  /** En su orden. */
  subtareas: Subtarea[];
  /** El de la ocurrencia pospuesta u omitida. */
  motivo: string | null;
  puede_resolver: boolean;
  puede_editar: boolean;
  /**
   * La serie arrastra una racha de fechas sin hacer: desde cuándo (la más vieja) y cuántas.
   * Solo en Hoy, en la fila de Atrasadas de la serie o en su fila de hoy; si no, `null`.
   */
  atraso: Atraso | null;
  /** Si la fecha la cubre una suplente: el nombre de la titular (a quien cubre); `null` si no. */
  cubre_a: string | null;
  /** Si la fecha la cubre una suplente: su nombre; `null` si no (o si su cuenta ya no existe). */
  cubierta_por_nombre: string | null;
  /** La cubre quien mira, como suplente (por identidad, no por permiso). */
  cubierta_por_mi: boolean;
  /**
   * Por qué el calendario movió la fecha: el nombre del festivo, `"sábado"` o `"domingo"`; `null`
   * si no se movió, si la pospusieron o si ya no se sabe el motivo.
   */
  movida_por: string | null;
}

/** Atraso de una serie: `desde` es `YYYY-MM-DD`; `fechas`, las ocurrencias sin hacer (≥ 1). */
export interface Atraso {
  desde: string;
  fechas: number;
}

/** Cuerpo de `GET /api/hoy`. */
export interface VistaHoy {
  fecha: string;
  atrasadas: Item[];
  del_dia: Item[];
  /** Último día de la ausencia en curso de la persona del alcance; `null` si hoy no está ausente (o el alcance es un equipo). */
  ausente_hasta: string | null;
  /** Solicitudes de ausencia por revisar, para jefes y administración; `null` para los demás. */
  ausencias_por_revisar: number | null;
  /**
   * Para la administración, si hace falta bajar un respaldo: `"nunca"` si no se ha bajado
   * ninguno, `"vencido"` si el último es de hace más de 30 días; `null` si no hace falta o para
   * los demás roles.
   */
  respaldo_atrasado: "nunca" | "vencido" | null;
  /** Para la administración, si los avisos tienen un problema; `null` si no lo hay o para los demás roles. */
  avisos_alerta: AlertaAvisos | null;
}

/** Cuerpo de `GET /api/calendario`: las ocurrencias con fecha efectiva en [desde, hasta]. */
export interface Calendario {
  desde: string;
  hasta: string;
  hoy: string;
  /** Por fecha efectiva y luego con el orden de un día. */
  items: Item[];
  /** Los del rango, ascendentes. */
  festivos: Festivo[];
}

/** Una ocurrencia con fila, en el historial del detalle. */
export interface EntradaHistorial {
  fecha_original: string;
  fecha_efectiva: string;
  situacion: Situacion;
  /** Solo si está completada. */
  a_tiempo: boolean | null;
  pospuesta: boolean;
  /** Como la del `Item`. */
  movida_por: string | null;
  motivo: string | null;
  comentario: string | null;
  /** Hora local `HH:MM` en que se completó (solo si está completada). */
  completada_hora: string | null;
  /** Fecha local en que se completó (solo si está completada). */
  completada_el: string | null;
  completada_por_nombre: string | null;
  /** Si una suplente cubrió esta fecha, el nombre de la titular; `null` si no. */
  cubre_a: string | null;
  /** Si una suplente cubrió esta fecha, su nombre; `null` si no. */
  cubierta_por_nombre: string | null;
  /** La cubrió quien mira, como suplente. */
  cubierta_por_mi: boolean;
}

/** Pausa de la serie en el detalle (y respuesta de `POST /api/series/:id/pausas`). */
export interface Pausa {
  id: number;
  desde: string;
  /** `null`: sin fecha de fin. */
  hasta: string | null;
}

/** Respuesta de `PATCH /api/series/:id/pausas/:pausa_id`: `quitada` si nunca llegó a aplicar. */
export interface PausaCerrada extends Pausa {
  quitada: boolean;
}

/** Lo que el actor puede hacer con la serie. */
export interface PermisosDetalle {
  editar: boolean;
  resolver: boolean;
  borrar_definitivo: boolean;
}

/** Una fecha próxima con la de la regla que la identifica. */
export interface FechaMovible {
  /** El día en que toca. */
  fecha: string;
  /** La de la regla: con ella se pide su ocurrencia o se resuelve. */
  original: string;
  /** Por qué toca en otro día; puede ser `null` aunque se haya movido. */
  movida_por: string | null;
}

/** Una fecha de la regla que no toca, y por qué. */
export interface FechaSaltada {
  fecha: string;
  motivo: string;
}

/** Una próxima fecha que cubre una suplente ("La cubre Ana"). */
export interface ProximaCubierta extends FechaMovible {
  /** La persona ausente (la titular). */
  cubre_a: string | null;
  /** `null` si la cuenta de la suplente ya no existe. */
  cubierta_por_nombre: string | null;
  /** Quien mira es la suplente. */
  cubierta_por_mi: boolean;
}

/** Cuerpo de `GET /api/series/:id[?fecha=]`. */
export interface DetalleSerie {
  serie: SerieDetalle;
  subtareas: SubtareaSerie[];
  /** Por `desde`. */
  pausas: Pausa[];
  /** Hasta 5 fechas desde hoy (vacía si la serie está eliminada). */
  proximas: string[];
  /** Las de `proximas`, en el mismo orden, con su fecha original. */
  proximas_detalle: FechaMovible[];
  /** Las de `proximas` que cubre una suplente, en el mismo orden. */
  proximas_cubiertas: ProximaCubierta[];
  /** El `Item` de `?fecha=`; `null` sin ella. */
  ocurrencia: Item | null;
  /** Lo más reciente primero, hasta 50. */
  historial: EntradaHistorial[];
  permisos: PermisosDetalle;
  /** En una del equipo entero, cuántas personas activas tiene hoy el equipo; `null` si no. */
  personas_del_equipo: number | null;
}

/**
 * Cuerpo de `PATCH /api/series/:id`: solo los campos que cambian (al menos uno). `null` quita
 * la descripción o la categoría. `subtareas` es la lista completa en su orden nuevo: con `id`
 * se conserva, sin `id` se crea y la que falta se borra.
 */
export interface EdicionSerie {
  titulo?: string;
  descripcion?: string | null;
  prioridad?: Prioridad;
  categoria_id?: number | null;
  subtareas?: { id?: number; titulo: string }[];
}

/**
 * Cuerpo de `POST /api/series/:id/cortar`: desde qué fecha cambia y al menos un cambio. Si va
 * algún `regla_*`, van `regla_tipo` y todos los de su tipo. `null` quita el fin, la hora o la
 * duración.
 */
export interface PedidoCorte extends Partial<CamposRegla> {
  desde: string;
  fecha_fin?: string | null;
  hora?: string | null;
  duracion_min?: number | null;
  a_cargo?: ACargoPedido;
  arrastrar?: boolean;
  /** Sin él se hereda el de la serie (y se vuelve a validar contra la regla nueva). */
  plazo_dias?: number;
}

/** Cuerpo de `PUT /api/series/:id/ocurrencias/:fecha`. */
export type PedidoOcurrencia =
  | { accion: "completar" | "comentar"; comentario?: string; version: number }
  | { accion: "reabrir"; version: number }
  | { accion: "posponer"; fecha_nueva: string; motivo: string; version: number }
  | { accion: "omitir"; motivo: string; version: number };

// La última fecha de "hoy" que dio la API, con la fecha local del navegador en ese momento:
// si el navegador ya cambió de día, la recordada caducó.
let fechaConocida: { servidor: string; local: string } | null = null;

/** Fecha de hoy según la última respuesta de `GET /api/hoy`, si sigue vigente; si no, `null`. */
export function fechaHoyConocida(): string | null {
  return fechaConocida && fechaConocida.local === hoyLocal() ? fechaConocida.servidor : null;
}

/** La fecha de hoy que debe usar la interfaz: la del servidor si sigue vigente, si no la local. */
export function fechaDeHoy(): string {
  return fechaHoyConocida() ?? hoyLocal();
}

/** Solo para las pruebas: olvida la fecha conocida. */
export function olvidarFechaHoy(): void {
  fechaConocida = null;
}

/**
 * `GET /api/hoy[?usuario=|equipo=]`. Recuerda la fecha de hoy del servidor. La primera vez, en
 * "Mis actividades", usa la precarga del arranque si la hay (`precarga.ts`).
 */
export async function hoy(alcance?: Alcance): Promise<VistaHoy> {
  // Sin precarga no se espera nada: la petición sale en el mismo turno, como antes.
  const enCurso = tomarPrecargaHoy();
  const precargada = enCurso ? await enCurso : null;
  const vista =
    precargada && (!alcance || alcance.tipo === "yo")
      ? (precargada as VistaHoy)
      : await pedir<VistaHoy>("GET", conConsulta("/api/hoy", parametrosDeAlcance(alcance)));
  fechaConocida = { servidor: vista.fecha, local: hoyLocal() };
  return vista;
}

/** `GET /api/calendario?desde&hasta[&usuario|equipo]` (62 días como máximo). */
export function calendario(desde: string, hasta: string, alcance?: Alcance): Promise<Calendario> {
  const parametros: [string, string][] = [["desde", desde], ["hasta", hasta], ...parametrosDeAlcance(alcance)];
  return pedir<Calendario>("GET", conConsulta("/api/calendario", parametros));
}

/** `GET /api/series/:id[?fecha=]`: con `fecha`, el detalle trae el `Item` de esa ocurrencia. */
export function detalle(id: number, fecha?: string): Promise<DetalleSerie> {
  return pedir<DetalleSerie>("GET", conConsulta(`/api/series/${id}`, fecha ? [["fecha", fecha]] : []));
}

/** `POST /api/series` → 201 con la serie. */
export function crearSerie(cuerpo: NuevaSerie): Promise<Serie> {
  return pedir<Serie>("POST", "/api/series", cuerpo);
}

/** Respuesta de la vista previa: hasta 5 fechas y el plazo máximo que admite la regla. */
export interface VistaPrevia {
  /** Los días en que tocan. */
  fechas: string[];
  plazo_maximo: number;
  /** Las mismas de `fechas`, en el mismo orden, con su original. */
  detalle: FechaMovible[];
  /** Las que no tocan entre tanto (5 como mucho); con `fechas` vacía, las que quedaban. */
  saltadas: FechaSaltada[];
}

/** `POST /api/series/vista-previa` → hasta 5 fechas y el plazo máximo de la regla. */
export function vistaPrevia(cuerpo: PedidoVistaPrevia): Promise<VistaPrevia> {
  return pedir<VistaPrevia>("POST", "/api/series/vista-previa", cuerpo);
}

/** `PATCH /api/series/:id`: cambia toda la serie. */
export function editarSerie(id: number, cambios: EdicionSerie): Promise<SerieEditada> {
  return pedir<SerieEditada>("PATCH", `/api/series/${id}`, cambios);
}

/** `POST /api/series/:id/cortar`: 201 con la serie nueva, o 200 con la misma si `desde` es su inicio. */
export function cortarSerie(id: number, pedido: PedidoCorte): Promise<SerieEditada> {
  return pedir<SerieEditada>("POST", `/api/series/${id}/cortar`, pedido);
}

/**
 * `DELETE /api/series/:id[?definitivo=1]`: sin ocurrencias registradas (o definitiva) se borra;
 * si no, se termina y conserva su historial.
 */
export function eliminarSerie(id: number, definitivo = false): Promise<{ ok: true; resultado: "borrada" | "terminada" }> {
  return pedir("DELETE", conConsulta(`/api/series/${id}`, definitivo ? [["definitivo", "1"]] : []));
}

/** `POST /api/series/:id/pausas` → 201 con la pausa. Sin `hasta`, no tiene fin. */
export function pausar(id: number, desde: string, hasta?: string): Promise<Pausa> {
  return pedir<Pausa>("POST", `/api/series/${id}/pausas`, hasta === undefined ? { desde } : { desde, hasta });
}

/** `PATCH /api/series/:id/pausas/:pausa_id`: la cierra en `hasta` (o la quita si nunca aplicó). */
export function cerrarPausa(id: number, pausaId: number, hasta: string): Promise<PausaCerrada> {
  return pedir<PausaCerrada>("PATCH", `/api/series/${id}/pausas/${pausaId}`, { hasta });
}

/** `DELETE /api/series/:id/pausas/:pausa_id`. */
export async function quitarPausa(id: number, pausaId: number): Promise<void> {
  await pedir<{ ok: true }>("DELETE", `/api/series/${id}/pausas/${pausaId}`);
}

/** `PUT /api/series/:id/ocurrencias/:fecha_original` → el `Item` con su versión nueva. */
export function resolverOcurrencia(item: Pick<Item, "serie_id" | "fecha_original">, pedido: PedidoOcurrencia): Promise<Item> {
  return pedir<Item>("PUT", `/api/series/${item.serie_id}/ocurrencias/${item.fecha_original}`, pedido);
}

/** `PUT /api/series/:id/ocurrencias/:fecha_original/subtareas/:subtarea_id` → el `Item` actualizado. */
export function marcarSubtarea(
  item: Pick<Item, "serie_id" | "fecha_original" | "version">,
  subtareaId: number,
  hecha: boolean,
): Promise<Item> {
  const ruta = `/api/series/${item.serie_id}/ocurrencias/${item.fecha_original}/subtareas/${subtareaId}`;
  return pedir<Item>("PUT", ruta, { hecha, version: item.version });
}
