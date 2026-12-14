// Notificaciones push en este navegador: el registro del service worker (`public/sw.js`), el estado
// de la suscripción y cómo activarla o desactivarla. No sabe nada de React: la pantalla (Tarea 9)
// lo usa a través de `useNotificaciones`.
import { desuscribirEquipo, estadoEquipo, type PreferenciasAvisos, suscribirEquipo } from "../api/avisos";

/** Lo que este equipo puede hacer con las notificaciones de Kairos. */
export type EstadoNotificaciones =
  /** El navegador no tiene service worker o push. */
  | "no-disponible"
  /** iPhone o iPad con Kairos abierto en Safari: solo hay push instalado en la pantalla de inicio. */
  | "iphone-sin-instalar"
  /** La persona negó el permiso; solo se puede cambiar desde el navegador. */
  | "bloqueado"
  /** Hay suscripción local y el servidor la tiene a nombre de esta persona. */
  | "activo"
  /** Se puede activar (sin permiso aún, sin suscripción o con una que el servidor ya no tiene). */
  | "inactivo";

/** Por qué no se pudo activar. Los fallos de la API llegan como `ErrorApi`. */
export class ErrorNotificaciones extends Error {
  readonly codigo: "sin-clave" | "no-disponible" | "permiso" | "servicio";

  constructor(codigo: ErrorNotificaciones["codigo"], mensaje: string) {
    super(mensaje);
    this.name = "ErrorNotificaciones";
    this.codigo = codigo;
  }
}

/**
 * El navegador no logró darse de alta en su servicio de push (el de Microsoft en Edge, el de
 * Google en Chrome): `subscribe` rechaza con `AbortError`. Suele ser la red o una política de la
 * empresa; Kairos y la conexión con él están bien, así que no se pide revisar la conexión.
 */
export const SERVICIO_PUSH_CAIDO =
  "No se pudieron activar las notificaciones en este navegador: el navegador no logró conectarse con su servicio de notificaciones, quizá porque la red lo bloquea. Tus avisos por correo siguen llegando.";

const RUTA_SW = "/sw.js";
/** Cuánto se espera al service worker antes de rendirse al activar (no debería tardar). */
const ESPERA_SW_MS = 10_000;
/** Cuánto se espera la suscripción local al leer el estado antes de darlo por error. */
const ESPERA_ESTADO_MS = 5_000;
/** Cuánto se espera el `endpoint` al cerrar sesión: nunca debe frenar la salida. */
const ESPERA_ENDPOINT_MS = 1_000;

function hayPush(): boolean {
  return typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof globalThis.PushManager !== "undefined";
}

/** iPhone, iPod o iPad (el iPad moderno se presenta como Mac con pantalla táctil). */
function esIos(): boolean {
  const agente = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(agente) || (/Macintosh/.test(agente) && navigator.maxTouchPoints > 1);
}

function esIphoneSinInstalar(): boolean {
  return esIos() && !globalThis.matchMedia?.("(display-mode: standalone)").matches;
}

/** `promesa`, o `respaldo` si tarda más de `ms`. */
function conLimite<T, R>(promesa: Promise<T>, ms: number, respaldo: () => R): Promise<T | R> {
  return new Promise((resolver, rechazar) => {
    const reloj = setTimeout(() => {
      try {
        resolver(respaldo());
      } catch (error) {
        rechazar(error);
      }
    }, ms);
    promesa.then(
      (valor) => {
        clearTimeout(reloj);
        resolver(valor);
      },
      (error: unknown) => {
        clearTimeout(reloj);
        rechazar(error);
      },
    );
  });
}

/** El permiso de notificaciones de este navegador, o `null` si no las tiene. */
export function permisoActual(): NotificationPermission | null {
  return typeof globalThis.Notification === "undefined" ? null : Notification.permission;
}

/** La clave pública VAPID (base64url) en bytes, como la pide `pushManager.subscribe`. */
function bytesDeBase64url(texto: string): Uint8Array<ArrayBuffer> {
  const base64 = texto.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(texto.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function mismosBytes(a: ArrayBuffer, b: Uint8Array): boolean {
  const vista = new Uint8Array(a);
  return vista.length === b.length && vista.every((byte, i) => byte === b[i]);
}

/** La suscripción push de este navegador, si la hay (sin esperar a que el service worker esté listo). */
async function suscripcionLocal(): Promise<PushSubscription | null> {
  if (!hayPush()) return null;
  const registro = await navigator.serviceWorker.getRegistration("/");
  return registro ? registro.pushManager.getSubscription() : null;
}

/**
 * Registra `/sw.js` con alcance `/` si el navegador tiene service worker y push. Se llama al
 * iniciar la app (`main.tsx`) para que el service worker atienda las notificaciones y
 * `pushsubscriptionchange` tras recargar. Si falla, la app sigue igual.
 */
export async function registrarServiceWorker(): Promise<void> {
  if (!hayPush()) return;
  try {
    await navigator.serviceWorker.register(RUTA_SW, { scope: "/" });
  } catch {
    // Sin service worker no hay notificaciones; nada más depende de él.
  }
}

/**
 * Estado de este equipo. Con suscripción local pregunta al servidor (`/estado`): pudo borrarla
 * tras "Cerrar sesión en todos" o un cambio de contraseña, y entonces es `"inactivo"` (no se
 * vuelve a registrar sola). Si esa pregunta falla, rechaza con el `ErrorApi`; si el navegador no
 * da la suscripción local en 5 s (service worker colgado), con `ErrorNotificaciones("no-disponible")`.
 */
export async function estado(): Promise<EstadoNotificaciones> {
  if (esIphoneSinInstalar()) return "iphone-sin-instalar";
  if (!hayPush() || typeof globalThis.Notification === "undefined") return "no-disponible";
  if (Notification.permission === "denied") return "bloqueado";
  if (Notification.permission !== "granted") return "inactivo";
  // Un service worker colgado no debe dejar la pantalla en "cargando" para siempre.
  const suscripcion = await conLimite(suscripcionLocal(), ESPERA_ESTADO_MS, () => {
    throw new ErrorNotificaciones("no-disponible", "El navegador no respondió al preguntar por las notificaciones.");
  });
  if (!suscripcion) return "inactivo";
  const { activo } = await estadoEquipo(suscripcion.endpoint);
  return activo ? "activo" : "inactivo";
}

/**
 * Activa las notificaciones en este navegador: pide el permiso, reutiliza la suscripción local
 * (o crea una con `vapidPublica`) y la manda a la API. Devuelve lo que respondió el 201: las
 * preferencias, como `GET /api/yo/avisos` (la primera vez en la vida de la cuenta, con los
 * `*_push` ya copiados del correo). Sin clave, sin push, sin permiso o sin
 * servicio de push lanza `ErrorNotificaciones`; un fallo de la API llega como `ErrorApi`.
 */
export async function activar(vapidPublica: string | null): Promise<PreferenciasAvisos> {
  if (!vapidPublica) {
    throw new ErrorNotificaciones("sin-clave", "Las notificaciones todavía no están configuradas en el servidor.");
  }
  if (!hayPush() || typeof globalThis.Notification === "undefined") {
    throw new ErrorNotificaciones("no-disponible", "Este navegador no puede recibir notificaciones.");
  }
  const permiso = await Notification.requestPermission();
  if (permiso !== "granted") {
    throw new ErrorNotificaciones("permiso", "El navegador no dio permiso para mostrar notificaciones.");
  }
  const clave = bytesDeBase64url(vapidPublica);
  await navigator.serviceWorker.register(RUTA_SW, { scope: "/" });
  const registro = await conLimite(navigator.serviceWorker.ready, ESPERA_SW_MS, () => {
    throw new ErrorNotificaciones("no-disponible", "El navegador no terminó de preparar las notificaciones. Inténtalo de nuevo.");
  });
  let suscripcion = await registro.pushManager.getSubscription();
  // Una suscripción hecha con otra clave (el servidor cambió las suyas) no sirve: se rehace.
  const claveAnterior = suscripcion?.options.applicationServerKey;
  if (suscripcion && claveAnterior && !mismosBytes(claveAnterior, clave)) {
    // La vieja se borra antes en el servidor, en el mejor esfuerzo: si falla, se sigue (el
    // servicio de push responderá 410 a ese endpoint y el servidor la borrará entonces).
    await desuscribirEquipo(suscripcion.endpoint).catch(() => undefined);
    await suscripcion.unsubscribe();
    suscripcion = null;
  }
  suscripcion ??= await registro.pushManager
    .subscribe({ userVisibleOnly: true, applicationServerKey: clave })
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") throw new ErrorNotificaciones("servicio", SERVICIO_PUSH_CAIDO);
      throw error;
    });
  const { endpoint, keys } = suscripcion.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) {
    throw new ErrorNotificaciones("no-disponible", "El navegador no dio una suscripción válida.");
  }
  return suscribirEquipo({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
}

/**
 * Desactiva este equipo: primero lo borra en el servidor y después suelta la suscripción local.
 * Si el servidor falla, la local se conserva y el error sube.
 */
export async function desactivar(): Promise<void> {
  const suscripcion = await suscripcionLocal();
  if (!suscripcion) return;
  await desuscribirEquipo(suscripcion.endpoint);
  await suscripcion.unsubscribe();
}

/** El `endpoint` de la suscripción local, o `null` si no hay, si falla o si tarda más de un segundo. */
export async function endpointActual(): Promise<string | null> {
  try {
    const suscripcion = await conLimite(suscripcionLocal(), ESPERA_ENDPOINT_MS, () => null);
    return suscripcion?.endpoint ?? null;
  } catch {
    return null;
  }
}

/**
 * Al entrar: si hay suscripción local y el servidor dice que no es de esta persona (era de quien
 * usó antes este navegador, o ya se borró), la suelta, para que este equipo deje de recibir los
 * títulos de otra cuenta. Si es suya o la consulta falla, no toca nada. Nunca rechaza.
 */
export async function soltarSuscripcionAjena(): Promise<void> {
  try {
    const endpoint = await endpointActual();
    if (!endpoint) return;
    const { activo } = await estadoEquipo(endpoint);
    if (!activo) await soltarSuscripcionLocal();
  } catch {
    // Sin respuesta no se sabe de quién es: se deja como está.
  }
}

/** Tras cerrar sesión: suelta la suscripción local en el mejor esfuerzo (nunca rechaza). */
export async function soltarSuscripcionLocal(): Promise<void> {
  try {
    const suscripcion = await conLimite(suscripcionLocal(), ESPERA_ENDPOINT_MS, () => null);
    await suscripcion?.unsubscribe();
  } catch {
    // Si no se pudo, queda una suscripción local que el servidor ya no tiene: `estado()` la ve
    // inactiva y `activar()` la reutiliza.
  }
}
