// Datos de ejemplo de actividades para las pruebas (forma exacta del contrato de la API).
import type { ACargo, Calendario, DetalleSerie, Item, Serie, SerieDetalle, SiNoHabil, TipoRegla, VistaHoy, VistaPrevia } from "../api/actividades";
import type { Simulada } from "./api";

export const FECHA = "2026-11-10";

/** A cargo de una sola persona (por omisión, Ana López, id 7). */
export function aCargoDe(id = 7, nombre = "Ana López"): ACargo {
  return { tipo: "personas", personas: [{ id, nombre }] };
}

/** A cargo de varias personas, en el orden dado (la API las manda por nombre). */
export function aCargoDeVarias(...personas: { id: number; nombre: string }[]): ACargo {
  return { tipo: "personas", personas };
}

/** A cargo de todo un equipo. */
export function aCargoDelEquipo(id: number, nombre: string): ACargo {
  return { tipo: "equipo", equipo: { id, nombre } };
}

/** Un `Item` pendiente de hoy, sin fila (versión 0), propio de Ana López y sin categoría. */
export function item(parcial: Partial<Item> = {}): Item {
  // Con plazo 1, vence el mismo día de su fecha efectiva.
  const fechaEfectiva = parcial.fecha_efectiva ?? FECHA;
  return {
    serie_id: 1,
    titulo: "Revisar el correo del turno",
    hora: null,
    duracion_min: null,
    prioridad: "media",
    fecha_original: FECHA,
    fecha_efectiva: fechaEfectiva,
    vence: fechaEfectiva,
    plazo_dias: 1,
    situacion: "pendiente",
    a_tiempo: null,
    pospuesta: false,
    comentario: null,
    completada_hora: null,
    completada_por: null,
    version: 0,
    a_cargo: aCargoDe(),
    asignada: false,
    creador_nombre: null,
    categoria: null,
    subtareas: [],
    motivo: null,
    puede_resolver: true,
    puede_editar: true,
    atraso: null,
    cubre_a: null,
    cubierta_por_nombre: null,
    cubierta_por_mi: false,
    movida_por: null,
    ...parcial,
  };
}

/** Respuesta 200 de `GET /api/calendario`. */
export function vistaCalendario(items: Item[] = [], desde = FECHA, hasta = FECHA, hoy = FECHA, festivos: Calendario["festivos"] = []): Simulada {
  const cuerpo: Calendario = { desde, hasta, hoy, items, festivos };
  return { estado: 200, cuerpo };
}

/** El `si_no_habil` que pone la API cuando no se manda. */
const SI_NO_HABIL: Record<TipoRegla, SiNoHabil> = { unica: "igual", diaria: "saltar", semanal: "saltar", mensual_dia: "siguiente", mensual_posicion: "siguiente", anual: "siguiente" };

/** Respuesta 200 de `POST /api/series/vista-previa`: fechas que tocan en su día, salvo lo que diga `extra`. */
export function previa(fechas: string[], extra: Partial<VistaPrevia> = {}): Simulada {
  const cuerpo: VistaPrevia = { fechas, plazo_maximo: 31, detalle: fechas.map((fecha) => ({ fecha, original: fecha, movida_por: null })), saltadas: [], ...extra };
  return { estado: 200, cuerpo };
}

/** La serie como sale en el detalle (y en la respuesta de editar o cortar, sin `subtareas`). */
export function serieDetalle(parcial: Partial<SerieDetalle> = {}): SerieDetalle {
  return {
    id: 1,
    titulo: "Revisar el correo del turno",
    descripcion: null,
    hora: null,
    duracion_min: null,
    prioridad: "media",
    regla_tipo: "diaria",
    regla_intervalo: 1,
    regla_dias_semana: null,
    regla_dia_mes: null,
    regla_posicion: null,
    regla_mes: null,
    fecha_inicio: FECHA,
    fecha_fin: null,
    plazo_dias: 1,
    arrastrar: true,
    creador_id: 7,
    a_cargo: aCargoDe(),
    equipo_id: 1,
    creado_en: "2026-11-10T19:00:00Z",
    categoria: null,
    creador_nombre: "Ana López",
    asignada: false,
    eliminada: false,
    serie_origen_id: null,
    equipo_nombre: null,
    si_no_habil: SI_NO_HABIL[parcial.regla_tipo ?? "diaria"],
    ...parcial,
  };
}

/** Cuerpo de `GET /api/series/:id` (sin `?fecha=`, `ocurrencia` es `null`). */
export function detalleSerie(parcial: Partial<DetalleSerie> = {}): DetalleSerie {
  const proximas = parcial.proximas ?? [FECHA];
  return {
    serie: serieDetalle(),
    subtareas: [],
    pausas: [],
    proximas,
    proximas_detalle: proximas.map((fecha) => ({ fecha, original: fecha, movida_por: null })),
    proximas_cubiertas: [],
    ocurrencia: null,
    historial: [],
    permisos: { editar: true, resolver: true, borrar_definitivo: false },
    personas_del_equipo: null,
    ...parcial,
  };
}

/** Una atrasada desde `fecha`. */
export function atrasada(fecha: string, parcial: Partial<Item> = {}): Item {
  return item({ fecha_original: fecha, fecha_efectiva: fecha, situacion: "atrasada", ...parcial });
}

/** Una fecha pasada sin resolver (fuera de la racha actual: Hoy ya no la pide). */
export function sinResolver(fecha: string, parcial: Partial<Item> = {}): Item {
  return item({ fecha_original: fecha, fecha_efectiva: fecha, situacion: "sin_resolver", ...parcial });
}

/** El mismo item, completado a las 08:41 (hora del servidor), con la versión siguiente. */
export function completado(base: Item, parcial: Partial<Item> = {}): Item {
  return { ...base, situacion: "completada", a_tiempo: true, completada_hora: "08:41", version: base.version + 1, ...parcial };
}

/** Respuesta 200 de `GET /api/hoy`. */
export function vistaHoy(del_dia: Item[] = [], atrasadas: Item[] = [], fecha = FECHA, extra: Partial<Pick<VistaHoy, "ausente_hasta" | "ausencias_por_revisar" | "respaldo_atrasado" | "avisos_alerta">> = {}): Simulada {
  const cuerpo: VistaHoy = { fecha, atrasadas, del_dia, ausente_hasta: null, ausencias_por_revisar: null, respaldo_atrasado: null, avisos_alerta: null, ...extra };
  return { estado: 200, cuerpo };
}

export const HOY_VACIO = vistaHoy();

export const CONFLICTO: Simulada = {
  estado: 409,
  cuerpo: { error: { codigo: "conflicto", mensaje: "Otra persona cambió este registro. Recarga e inténtalo de nuevo." } },
};

/** Respuesta 201 de `POST /api/series` (el contenido no importa a la interfaz). */
export const SERIE_CREADA: Simulada = {
  estado: 201,
  cuerpo: {
    id: 5,
    titulo: "Revisar correo",
    descripcion: null,
    hora: null,
    duracion_min: null,
    prioridad: "media",
    regla_tipo: "unica",
    regla_intervalo: null,
    regla_dias_semana: null,
    regla_dia_mes: null,
    regla_posicion: null,
    regla_mes: null,
    fecha_inicio: FECHA,
    fecha_fin: null,
    plazo_dias: 1,
    arrastrar: true,
    creador_id: 7,
    a_cargo: aCargoDe(),
    equipo_id: 1,
    creado_en: "2026-11-10T19:00:00Z",
    si_no_habil: "igual",
  } satisfies Serie,
};
