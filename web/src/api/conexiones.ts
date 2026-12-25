// Apps de IA conectadas por el MCP: el consentimiento y la lista con su revocación. Refleja el
// contrato de `api/src/rutas/conexiones.rs` (y `pruebas-api/conexiones.test.ts`).
import { ZONA_OFICINA, fechaSinAnio } from "../fechas";
import { pedir } from "./cliente";

/** Los dos permisos que existen. */
export const LEER = "pendientes:leer";
export const ESCRIBIR = "pendientes:escribir";

/** `GET /api/conexiones/solicitudes/:id`: lo que la pantalla de consentimiento muestra. */
export interface SolicitudConexion {
  cliente_nombre: string;
  /** Tal como la registró la app: se muestra completa, sin acortar. */
  redirect_uri: string;
  scopes_pedidos: string[];
  /** Instante UTC en que vence (10 min después de pedirse). */
  expira_en: string;
}

export type DecisionConexion = { decision: "aceptar"; solo_lectura: boolean; codigo: string } | { decision: "rechazar" };

/** Una conexión vigente (`GET /api/conexiones`). Los instantes son UTC. */
export interface ConexionApp {
  id: number;
  cliente_nombre: string;
  scopes: string[];
  autorizada_en: string;
  ultimo_uso_en: string | null;
}

/** 404 si venció, ya se decidió o no existe. */
export const verSolicitud = (id: string) => pedir<SolicitudConexion>("GET", `/api/conexiones/solicitudes/${encodeURIComponent(id)}`);

/**
 * Decide la solicitud. Aceptar exige el código de verificación (422 en `codigo` si falta o está
 * mal; uno mal cuenta para el bloqueo, como al entrar). Las dos respuestas dicen a dónde ir.
 */
export const decidirSolicitud = (id: string, decision: DecisionConexion) =>
  pedir<{ redirigir_a: string }>("POST", `/api/conexiones/solicitudes/${encodeURIComponent(id)}`, decision);

export const listarConexiones = () => pedir<ConexionApp[]>("GET", "/api/conexiones");

/** 204; 404 si ya estaba revocada (o no es de la persona). */
export const revocarConexion = (id: number) => pedir<void>("POST", `/api/conexiones/${id}/revocar`);

/** "Lectura y escritura" o "Solo lectura". */
export function nombreDePermisos(scopes: readonly string[]): string {
  return scopes.includes(ESCRIBIR) ? "Lectura y escritura" : "Solo lectura";
}

/** Esta API da instantes UTC y no la fecha local ya calculada: la conversión a la oficina va aquí. */
const FORMATO = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_OFICINA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Un instante UTC en la oficina: "1 dic 2026" y "10:24". `null` si no se lee. */
export function enLaOficina(instante: string): { fecha: string; hora: string } | null {
  const ms = Date.parse(instante);
  if (!Number.isFinite(ms)) return null;
  const p = Object.fromEntries(FORMATO.formatToParts(ms).map((x) => [x.type, x.value]));
  return { fecha: `${fechaSinAnio(`${p.year}-${p.month}-${p.day}`)} ${p.year}`, hora: `${p.hour}:${p.minute}` };
}
