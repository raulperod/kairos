// Tipos y peticiones de seguimiento: búsqueda (historial), estadísticas y reportes. Reflejan
// exactamente el contrato de la API (`api/src/rutas/busqueda.rs`, `estadisticas.rs` y
// `reportes.rs`, y las claves que fijan `pruebas-api/busqueda.test.ts`, `estadisticas.test.ts`
// y `reportes.test.ts`).
import { type ACargo, type Alcance, type CategoriaItem, conConsulta, parametrosDeAlcance, type Prioridad, type QuienCompleto, type Situacion } from "./actividades";
import { descargar, pedir } from "./cliente";

/** Estado por el que se filtra: una situación, o lo completado a tiempo o tarde, pospuesto u omitido. */
export type EstadoFiltro = "pendiente" | "atrasada" | "sin_resolver" | "completada" | "a_tiempo" | "tarde" | "pospuesta" | "omitida";

/**
 * Filtros comunes del historial, las estadísticas y los reportes. Periodo de 366 días como
 * máximo y texto de hasta 100 caracteres (los valida la API, con 422 en su campo).
 */
export interface FiltrosSeguimiento {
  desde: string;
  hasta: string;
  texto?: string;
  /** Id de la categoría, o `"ninguna"` para lo que no tiene categoría. */
  categoria?: number | "ninguna";
  estado?: EstadoFiltro;
}

/** Una fecha de una actividad, tal como la ven la búsqueda, las estadísticas y los reportes. */
export interface FilaSeguimiento {
  serie_id: number;
  titulo: string;
  fecha_original: string;
  fecha_efectiva: string;
  /** Último día del plazo: `fecha_efectiva + plazo_dias − 1`. */
  vence: string;
  plazo_dias: number;
  /** `HH:MM`, o `null` si la actividad no tiene hora. */
  hora: string | null;
  situacion: Situacion;
  /** Solo si está completada; `null` en otro caso. */
  a_tiempo: boolean | null;
  pospuesta: boolean;
  /** Por qué toca en otro día que el de la regla ("sábado", "domingo" o el festivo); `null` si no se sabe o no se movió. */
  movida_por: string | null;
  a_cargo: ACargo;
  equipo_nombre: string | null;
  categoria: CategoriaItem | null;
  prioridad: Prioridad;
  /** Fecha local en que se completó. */
  completada_el: string | null;
  completada_hora: string | null;
  /** Quién la completó; `null` si no está completada. */
  completada_por: QuienCompleto | null;
  motivo: string | null;
  comentario: string | null;
  /** La serie se eliminó: la fila sigue en el historial, pero no hay detalle que abrir. */
  serie_eliminada: boolean;
  /** Si una suplente cubrió esta fecha, el nombre de la titular; `null` si no. */
  cubre_a: string | null;
  /** Si una suplente cubrió esta fecha, su nombre; `null` si no. */
  cubierta_por_nombre: string | null;
  /** La cubre quien pide el historial, como suplente. */
  cubierta_por_mi: boolean;
}

/** Respuesta de `GET /api/busqueda`: de la más reciente a la más antigua, 500 como máximo. */
export interface Busqueda {
  desde: string;
  hasta: string;
  hoy: string;
  /** Cuántas pasan los filtros (puede ser más que `filas.length`). */
  total: number;
  /** Se cortó en 500. */
  truncada: boolean;
  filas: FilaSeguimiento[];
}

/** Conteos y porcentaje de cumplimiento. */
export interface Resumen {
  esperadas: number;
  completadas: number;
  a_tiempo: number;
  tarde: number;
  omitidas: number;
  sin_resolver: number;
  /** completadas / (esperadas − omitidas), de 0 a 1; `null` si no hubo nada que contar. */
  porcentaje: number | null;
}

/** Una semana o un mes del periodo, recortado a `[desde, hasta]`. */
export interface Tramo {
  desde: string;
  hasta: string;
  resumen: Resumen;
}

/** Una persona o una categoría (`id` y `color` son `null` en "Sin categoría"). */
export interface GrupoEstadisticas {
  id: number | null;
  nombre: string;
  color: string | null;
  resumen: Resumen;
}

/** Una persona de "por persona": lo suyo y, aparte, lo que cubrió como suplente (`null` si no cubrió nada). */
export interface GrupoPersona extends GrupoEstadisticas {
  como_suplente: Resumen | null;
}

/** Racha actual de una actividad diaria. */
export interface Racha {
  serie_id: number;
  titulo: string;
  responsable_nombre: string;
  dias: number;
  /** Llegó al tope (366 días) sin cortarse: puede ser más larga. */
  tope: boolean;
}

/** Respuesta de `GET /api/estadisticas`. */
export interface Estadisticas {
  desde: string;
  hasta: string;
  hoy: string;
  total: Resumen;
  por_semana: Tramo[];
  por_mes: Tramo[];
  por_persona: GrupoPersona[];
  por_categoria: GrupoEstadisticas[];
  rachas: Racha[];
}

/** Encabezado del reporte (lo arma la API). */
export interface EncabezadoReporte {
  /** "Mis actividades", el nombre de la persona o "Equipo {nombre}". */
  de_quien: string;
  desde: string;
  hasta: string;
  /** "Texto: revisión", "Estado: tarde"… */
  filtros: string[];
  /** "13/11/2026 13:45" */
  generado: string;
}

/** Respuesta de `GET /api/reporte`: filas en orden cronológico, 20 000 como máximo. */
export interface Reporte {
  encabezado: EncabezadoReporte;
  estadisticas: Estadisticas;
  filas: FilaSeguimiento[];
}

/** Parámetros de consulta de los filtros (sin el texto vacío) y del alcance. */
function parametros(f: FiltrosSeguimiento, alcance?: Alcance, campos: (keyof FiltrosSeguimiento)[] = ["texto", "categoria", "estado"]): [string, string][] {
  const lista: [string, string][] = [
    ["desde", f.desde],
    ["hasta", f.hasta],
  ];
  if (campos.includes("texto") && f.texto !== undefined && f.texto.trim() !== "") lista.push(["texto", f.texto]);
  if (campos.includes("categoria") && f.categoria !== undefined) lista.push(["categoria", String(f.categoria)]);
  if (campos.includes("estado") && f.estado !== undefined) lista.push(["estado", f.estado]);
  return [...lista, ...parametrosDeAlcance(alcance)];
}

/** `GET /api/busqueda`: las fechas de actividad del alcance que pasan los filtros. */
export function buscar(f: FiltrosSeguimiento, alcance?: Alcance): Promise<Busqueda> {
  return pedir<Busqueda>("GET", conConsulta("/api/busqueda", parametros(f, alcance)));
}

/** `GET /api/estadisticas`. La API usa del filtro solo el periodo y la categoría. */
export function estadisticas(f: FiltrosSeguimiento, alcance?: Alcance): Promise<Estadisticas> {
  return pedir<Estadisticas>("GET", conConsulta("/api/estadisticas", parametros(f, alcance, ["categoria"])));
}

/** `GET /api/reporte`: encabezado, estadísticas y filas (para el PDF). */
export function reporte(f: FiltrosSeguimiento, alcance?: Alcance): Promise<Reporte> {
  return pedir<Reporte>("GET", conConsulta("/api/reporte", parametros(f, alcance)));
}

/** `GET /api/reportes/xlsx`: el mismo reporte como libro de Excel, con el nombre que da el servidor. */
export function descargarXlsx(f: FiltrosSeguimiento, alcance?: Alcance): Promise<{ blob: Blob; nombre: string }> {
  return descargar(conConsulta("/api/reportes/xlsx", parametros(f, alcance)));
}
