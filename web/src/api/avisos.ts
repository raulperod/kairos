// Avisos de la persona de la sesión (`/api/yo/avisos`) y los equipos con notificaciones
// (`/api/yo/notificaciones/*`). Refleja exactamente el contrato de `api/src/rutas/avisos.rs` y
// las claves que fijan `pruebas-api/preferencias.test.ts` y `pruebas-api/notificaciones.test.ts`.
import { type ErrorApi, pedir } from "./cliente";

/** Minutos de anticipación del aviso previo que acepta la API. */
export const MINUTOS_PREVIO = [5, 15, 30, 60] as const;
export type MinutosPrevio = (typeof MINUTOS_PREVIO)[number];

/** Cuerpo de `GET` y `PUT /api/yo/avisos`. */
export interface PreferenciasAvisos {
  resumen_activo: boolean;
  /** Hora local `HH:MM`, en múltiplos de 5 minutos. */
  resumen_hora: string;
  previo_activo: boolean;
  previo_minutos: MinutosPrevio;
  asignacion_activo: boolean;
  semanal_equipo_activo: boolean;
  /** El semanal existe para el rol (jefes y administración). */
  semanal_disponible: boolean;
  /** Correo al que llegan los avisos: el de la sesión. */
  correo: string;
  /** Los mismos cuatro avisos por notificación (`false` mientras la persona no los inicializó). */
  resumen_push: boolean;
  asignacion_push: boolean;
  previo_push: boolean;
  semanal_push: boolean;
  /** Clave pública VAPID (base64url) para suscribirse, o `null` si el servidor aún no tiene las claves. */
  vapid_publica: string | null;
  /** Cuántos equipos de la persona reciben las notificaciones. */
  equipos_con_notificaciones: number;
}

/** Las diez preferencias que se guardan: seis de correo y cuatro de notificación. */
export type AvisosEditables = Omit<PreferenciasAvisos, "semanal_disponible" | "correo" | "vapid_publica" | "equipos_con_notificaciones">;

/** Respuesta 202 de `POST /api/yo/avisos/prueba`, en hora local de la oficina (`HH:MM`). */
export interface PruebaEnviada {
  enviado_a_las: string;
  otra_desde: string;
}

export const leerAvisos = () => pedir<PreferenciasAvisos>("GET", "/api/yo/avisos");

/** Los cuatro interruptores de notificación. */
export type InterruptoresNotificacion = Pick<AvisosEditables, "resumen_push" | "asignacion_push" | "previo_push" | "semanal_push">;

/** Lo que manda `PUT /api/yo/avisos`: las seis de correo y, si se quiere, los cuatro `*_push` (los cuatro o ninguno). */
export type AvisosAGuardar = Omit<AvisosEditables, keyof InterruptoresNotificacion> &
  (InterruptoresNotificacion | { [K in keyof InterruptoresNotificacion]?: never });

/**
 * Guarda las seis de correo y los cuatro `*_push` solo si vienen. Sin ellos la API conserva los
 * guardados (y su `NULL`: así la primera suscripción todavía copia los de correo).
 */
export function guardarAvisos(p: AvisosAGuardar): Promise<PreferenciasAvisos> {
  const { resumen_activo, resumen_hora, previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo } = p;
  const correo = { resumen_activo, resumen_hora, previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo };
  if (p.resumen_push === undefined) return pedir<PreferenciasAvisos>("PUT", "/api/yo/avisos", correo);
  const { resumen_push, asignacion_push, previo_push, semanal_push } = p;
  return pedir<PreferenciasAvisos>("PUT", "/api/yo/avisos", { ...correo, resumen_push, asignacion_push, previo_push, semanal_push });
}

export const enviarPrueba = () => pedir<PruebaEnviada>("POST", "/api/yo/avisos/prueba");

/** Las horas de un 429 `demasiadas` de la prueba (vienen dentro de `error`), o `null`. */
export function horasDeEspera(error: ErrorApi): PruebaEnviada | null {
  const { enviado_a_las, otra_desde } = error.datos;
  return error.estado === 429 && typeof enviado_a_las === "string" && typeof otra_desde === "string" ? { enviado_a_las, otra_desde } : null;
}

// ---------- Equipos con notificaciones ----------

/** Lo que da `PushSubscription.toJSON()` y pide la API (sin `expirationTime`). */
export interface SuscripcionEquipo {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Respuesta 202 de `POST /api/yo/notificaciones/prueba`: horas locales y equipos que la recibieron. */
export interface NotificacionPruebaEnviada extends PruebaEnviada {
  equipos: number;
}

/** `POST /api/yo/notificaciones/suscripcion` → 201 con las preferencias (como `GET /api/yo/avisos`). */
export const suscribirEquipo = ({ endpoint, keys: { p256dh, auth } }: SuscripcionEquipo) =>
  pedir<PreferenciasAvisos>("POST", "/api/yo/notificaciones/suscripcion", { endpoint, keys: { p256dh, auth } });

/** `DELETE /api/yo/notificaciones/suscripcion` `{endpoint}` → 204. */
export const desuscribirEquipo = (endpoint: string) => pedir<void>("DELETE", "/api/yo/notificaciones/suscripcion", { endpoint });

/** `POST /api/yo/notificaciones/estado` `{endpoint}` → `{activo}`: si el servidor aún tiene este equipo. */
export const estadoEquipo = (endpoint: string) => pedir<{ activo: boolean }>("POST", "/api/yo/notificaciones/estado", { endpoint });

/** `POST /api/yo/notificaciones/prueba` → 202. Un 429 trae las horas como el correo de prueba (`horasDeEspera`). */
export const enviarNotificacionPrueba = () => pedir<NotificacionPruebaEnviada>("POST", "/api/yo/notificaciones/prueba");
