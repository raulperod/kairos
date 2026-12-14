// Del formulario de "Nueva actividad" al cuerpo exacto de `POST /api/series`. Funciones puras.
import type { ACargoPedido, NuevaSerie, Prioridad } from "../api/actividades";
import type { CampoRegla } from "../componentes/CamposRegla";
import type { Fechas } from "../componentes/ConstructorRegla";
import { camposRegla, type EstadoRegla } from "../componentes/regla";

export type NombreCampo =
  | "titulo"
  | "descripcion"
  | "a_cargo"
  | "categoria_id"
  | "prioridad"
  | "hora"
  | "duracion_min"
  | CampoRegla
  | "arrastrar"
  | "subtareas";

/** Orden de los campos en pantalla: el primero con error recibe el foco. */
export const ORDEN: NombreCampo[] = [
  "titulo",
  "descripcion",
  "a_cargo",
  "categoria_id",
  "prioridad",
  "hora",
  "duracion_min",
  "regla_tipo",
  "regla_posicion",
  "regla_dias_semana",
  "regla_dia_mes",
  "regla_mes",
  "regla_intervalo",
  "fecha_inicio",
  "fecha_fin",
  "arrastrar",
  "subtareas",
];

/** Una subtarea en el editor: `id` identifica la fila aunque cambie de lugar o de texto. */
export interface SubtareaEditable {
  id: number;
  texto: string;
}

export interface Valores {
  titulo: string;
  descripcion: string;
  /** Las personas marcadas en "A cargo de", ordenadas por id (uno mismo, salvo que se asigne). */
  responsables: number[];
  /** "Todo el equipo": la lleva quien esté en `equipo` cada día (las marcadas se conservan). */
  paraEquipo: boolean;
  /** El equipo del bloque "A cargo de" (el del jefe, o el que elige la administración); `null`: sin equipo. */
  equipo: number | null;
  /** Id de la categoría elegida como texto, o `""` si no hay. */
  categoria: string;
  prioridad: Prioridad;
  subtareas: SubtareaEditable[];
  /** `HH:MM` o `""`. */
  hora: string;
  /** Minutos como se escribieron, o `""`. */
  duracion: string;
  regla: EstadoRegla;
  fechas: Fechas;
  arrastrar: boolean;
  /** La persona tocó la casilla: se envía su valor; si no, decide el valor por defecto del tipo. */
  arrastreTocado: boolean;
}

export const MENSAJE_SIN_PERSONAS = "Elige al menos una persona.";
export const MENSAJE_INTERVALO = "Escribe un número entero mayor o igual a 1.";
export const MENSAJE_DURACION = "La duración debe ser un número entero de minutos mayor o igual a 1.";

/** Entero ≥ 1 escrito con dígitos (sin signo, sin decimales, sin exponente). */
const enteroPositivo = (texto: string) => /^\d+$/.test(texto.trim()) && Number(texto) >= 1;

/** Tipos con "Repetir cada". */
const CON_INTERVALO = new Set(["diaria", "semanal", "mensual_dia", "mensual_posicion"]);

/**
 * Solo lo evidente; todo lo demás lo decide el servidor. `duracionIlegible`: el navegador no
 * pudo leer lo escrito en la duración (`validity.badInput`; entrega `""`).
 */
export function validarLocal(v: Valores & { duracionIlegible: boolean }): Partial<Record<NombreCampo, string>> {
  const errores: Partial<Record<NombreCampo, string>> = {};
  if (!v.titulo.trim()) errores.titulo = "El título es obligatorio";
  if (!(v.paraEquipo && v.equipo !== null) && v.responsables.length === 0) errores.a_cargo = MENSAJE_SIN_PERSONAS;
  if (v.hora && (v.duracionIlegible || (v.duracion.trim() !== "" && !enteroPositivo(v.duracion)))) {
    errores.duracion_min = MENSAJE_DURACION;
  }
  if (CON_INTERVALO.has(v.regla.tipo) && !enteroPositivo(v.regla.intervalo)) errores.regla_intervalo = MENSAJE_INTERVALO;
  if (v.regla.tipo === "semanal" && v.regla.dias === 0) errores.regla_dias_semana = "Elige al menos un día de la semana.";
  if (v.regla.tipo !== "unica" && v.fechas.fin && v.fechas.inicio && v.fechas.fin < v.fechas.inicio) {
    errores.fecha_fin = "La fecha de fin no puede ser anterior a la de inicio.";
  }
  return errores;
}

/** Los ids sin repetidos y en orden: dos listas iguales en otro orden son la misma. */
export const ordenados = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b);

/** `a_cargo` como lo pide la API: el equipo entero, o las personas marcadas. */
export function aCargoPedido(v: Pick<Valores, "responsables" | "paraEquipo" | "equipo">): ACargoPedido {
  return v.paraEquipo && v.equipo !== null ? { equipo: v.equipo } : { personas: ordenados(v.responsables) };
}

/** La lleva otra persona, varias o el equipo (no solo quien escribe). */
export function asignando(v: Pick<Valores, "responsables" | "paraEquipo" | "equipo">, yoId: number): boolean {
  const pedido = aCargoPedido(v);
  return !("personas" in pedido && pedido.personas.length === 1 && pedido.personas[0] === yoId);
}

/** Exactamente los campos del contrato; los opcionales vacíos no van. `yoId`: quien crea. */
export function cuerpoNuevaSerie(v: Valores, yoId: number): NuevaSerie {
  const descripcion = v.descripcion.trim();
  const duracion = v.hora && v.duracion.trim() !== "" ? Number(v.duracion) : Number.NaN;
  const subtareas = v.subtareas.map((s) => s.texto.trim()).filter((texto) => texto !== "");
  return {
    titulo: v.titulo.trim(),
    ...(descripcion ? { descripcion } : {}),
    // Solo quien crea es lo que vale sin `a_cargo`: no se manda.
    ...(asignando(v, yoId) ? { a_cargo: aCargoPedido(v) } : {}),
    ...(v.categoria ? { categoria_id: Number(v.categoria) } : {}),
    prioridad: v.prioridad,
    ...(subtareas.length > 0 ? { subtareas } : {}),
    ...(v.hora ? { hora: v.hora } : {}),
    ...(Number.isFinite(duracion) ? { duracion_min: duracion } : {}),
    ...camposRegla(v.regla),
    fecha_inicio: v.fechas.inicio,
    ...(v.regla.tipo !== "unica" && v.fechas.fin ? { fecha_fin: v.fechas.fin } : {}),
    ...(v.arrastreTocado ? { arrastrar: v.arrastrar } : {}),
  };
}
