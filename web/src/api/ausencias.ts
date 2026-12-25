// Ausencias y suplencias. Refleja exactamente el contrato de la API (`api/src/rutas/ausencias.rs`
// y `pruebas-api/ausencias.test.ts`).
import { type CategoriaItem, conConsulta } from "./actividades";
import { pedir } from "./cliente";
import { diaSemanaCorto, diaYMes, NOMBRES_MESES } from "../fechas";

export type EstadoAusencia = "solicitada" | "aprobada" | "rechazada" | "cancelada";

/**
 * Una ausencia en las respuestas. `cubiertas` y `pausadas` cuentan las actividades que lleva sola
 * la persona con fechas en el periodo: con suplente o sin ella.
 */
export interface Ausencia {
  id: number;
  usuario_id: number;
  nombre: string;
  desde: string;
  hasta: string;
  estado: EstadoAusencia;
  nota: string | null;
  motivo_rechazo: string | null;
  creada_por: number;
  creada_por_nombre: string;
  creada_en: string;
  decidida_por: number | null;
  decidida_por_nombre: string | null;
  decidida_en: string | null;
  version: number;
  cubiertas: number;
  pausadas: number;
}

/**
 * Una actividad que la persona lleva sola con fechas en el periodo, con su suplente de hoy en
 * adelante (`null`: pausada). `suplencia_no_aplica`: la suplente se ausentó en esas fechas.
 */
export interface ActividadDeAusencia {
  serie_id: number;
  titulo: string;
  categoria: CategoriaItem | null;
  fechas: number;
  suplente_id: number | null;
  suplencia_no_aplica: boolean;
}

/** `GET /api/ausencias/:id/actividades`: la ausencia al día, sus actividades y cuántas no tienen fechas en el periodo. */
export interface ActividadesDeAusencia {
  ausencia: Ausencia;
  actividades: ActividadDeAusencia[];
  sin_fechas: number;
}

export type Suplencia = { serie_id: number; suplente_id: number };

export type NuevaAusencia = { usuario_id: number; desde: string; hasta: string; nota?: string; suplencias?: Suplencia[] };

/** Cuerpo de `PUT /api/ausencias/:id`: `suplencias` es la lista completa de cómo queda de hoy en adelante. */
export type EdicionAusencia = { version: number; desde?: string; hasta?: string; nota?: string | null; suplencias: Suplencia[]; aprobar?: true };

/** `GET /api/ausencias`: las de un equipo o una persona; sin nada, las propias. De la más nueva a la más vieja. */
export function listarAusencias(de: { equipo?: number; usuario?: number } = {}): Promise<Ausencia[]> {
  const parametros: [string, string][] = [];
  if (de.equipo !== undefined) parametros.push(["equipo", String(de.equipo)]);
  if (de.usuario !== undefined) parametros.push(["usuario", String(de.usuario)]);
  return pedir<Ausencia[]>("GET", conConsulta("/api/ausencias", parametros));
}

/** La de otra persona, si quien la registra puede decidirla, nace `aprobada`; la propia, `solicitada`. */
export const crearAusencia = (nueva: NuevaAusencia) => pedir<Ausencia>("POST", "/api/ausencias", nueva);
export const actividadesDeAusencia = (id: number) => pedir<ActividadesDeAusencia>("GET", `/api/ausencias/${id}/actividades`);
/** Una suplencia que se pausó sola porque cambiaron las fechas (`titulo` null si ya no se encuentra). */
export interface PausadaPorFechas {
  serie_id: number;
  titulo: string | null;
}

/** Respuesta de `PUT /api/ausencias/:id`: la ausencia y lo que se pausó solo (vacío si nada). */
export type AusenciaGuardada = Ausencia & { pausadas_por_fechas: PausadaPorFechas[] };

export const guardarAusencia = (id: number, edicion: EdicionAusencia) => pedir<AusenciaGuardada>("PUT", `/api/ausencias/${id}`, edicion);
export const rechazarAusencia = (id: number, rechazo: { version: number; motivo?: string }) => pedir<Ausencia>("POST", `/api/ausencias/${id}/rechazar`, rechazo);
export const cancelarAusencia = (id: number, version: number) => pedir<Ausencia>("POST", `/api/ausencias/${id}/cancelar`, { version });

/** Máximo de la nota y del motivo de rechazo (`TEXTO_MAXIMO` de la API). */
export const TEXTO_MAXIMO = 500;
/** Duración máxima de una ausencia, en días, ambos extremos incluidos (la fija la API). */
export const DIAS_MAXIMOS = 90;

/** "lun 5 de enero". */
function diaConMes(fecha: string, conAnio: boolean): string {
  const { dia, mes } = diaYMes(fecha);
  return `${diaSemanaCorto(fecha)} ${dia} de ${NOMBRES_MESES[mes - 1]}${conAnio ? ` de ${fecha.slice(0, 4)}` : ""}`;
}

/**
 * El periodo de una ausencia: "lun 5 – vie 16 de enero", "lun 26 de enero – vie 6 de febrero",
 * con el año en las dos si cambia, o "lun 5 de enero" si es un solo día.
 */
export function periodoAusencia(desde: string, hasta: string): string {
  if (desde === hasta) return diaConMes(desde, false);
  const otroAnio = desde.slice(0, 4) !== hasta.slice(0, 4);
  if (!otroAnio && desde.slice(0, 7) === hasta.slice(0, 7)) return `${diaSemanaCorto(desde)} ${diaYMes(desde).dia} – ${diaConMes(hasta, false)}`;
  return `${diaConMes(desde, otroAnio)} – ${diaConMes(hasta, otroAnio)}`;
}
