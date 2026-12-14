// Simulación de `serviceWorker`, `PushManager` y `Notification` para las pruebas (jsdom no
// trae ninguno). `simularPush` los instala; `afterEach` de `preparar.ts` no los conoce, así que
// cada archivo que la use debe llamar a `olvidarPush()` al terminar.
import { vi } from "vitest";

/** Claves de una suscripción como las da `PushSubscription.toJSON()`. */
export const CLAVES = { p256dh: "BClaveDelNavegador", auth: "secretoAuth" };
export const ENDPOINT = "https://fcm.googleapis.com/fcm/send/equipo-1";

export interface OpcionesPush {
  /** `Notification.permission` al empezar. */
  permiso?: NotificationPermission;
  /** Lo que responde `requestPermission()`. */
  respuestaPermiso?: NotificationPermission;
  /** Si ya hay una suscripción local (con este `endpoint`). */
  suscrita?: string | null;
  /** Clave VAPID con la que se hizo la suscripción local (`null`: el navegador no la dice). */
  claveSuscrita?: ArrayBuffer | null;
  /** Agente de usuario (para simular un iPhone). */
  agente?: string;
  /** `matchMedia("(display-mode: standalone)").matches`. */
  instalada?: boolean;
  /** Sin `serviceWorker` ni `PushManager` (navegador sin push). */
  sinPush?: boolean;
  /** `getRegistration()` nunca resuelve (service worker colgado). */
  colgado?: boolean;
}

export interface SuscripcionFalsa {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON(): { endpoint: string; expirationTime: null; keys: typeof CLAVES };
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
}

function suscripcion(endpoint: string, clave: ArrayBuffer | null = null): SuscripcionFalsa {
  return {
    endpoint,
    options: { applicationServerKey: clave },
    toJSON: () => ({ endpoint, expirationTime: null, keys: CLAVES }),
    unsubscribe: vi.fn(async () => {
      estado.actual = null;
      return true;
    }),
  };
}

const estado: { actual: SuscripcionFalsa | null } = { actual: null };
const PROPIEDADES = ["serviceWorker"] as const;

/** Instala el navegador simulado; devuelve los espías para comprobar qué se llamó. */
export function simularPush(opciones: OpcionesPush = {}) {
  const { permiso = "default", respuestaPermiso = "granted", suscrita = null, claveSuscrita = null, agente, instalada = false, sinPush = false, colgado = false } = opciones;
  estado.actual = suscrita ? suscripcion(suscrita, claveSuscrita) : null;

  const notificacion = { permission: permiso, requestPermission: vi.fn(async () => respuestaPermiso) };
  notificacion.requestPermission.mockImplementation(async () => {
    notificacion.permission = respuestaPermiso;
    return respuestaPermiso;
  });
  const subscribe = vi.fn(async ({ applicationServerKey }: { userVisibleOnly: boolean; applicationServerKey: Uint8Array }) => {
    estado.actual = suscripcion(ENDPOINT, applicationServerKey.slice().buffer);
    return estado.actual;
  });
  const pushManager = { getSubscription: vi.fn(async () => estado.actual), subscribe };
  const registro = { pushManager, scope: "/" };
  const register = vi.fn(async () => registro);
  const getRegistration = vi.fn(() => (colgado ? new Promise<never>(() => undefined) : Promise.resolve(registro)));
  const trabajador = { register, getRegistration, ready: colgado ? new Promise<never>(() => undefined) : Promise.resolve(registro) };

  // Cada llamada empieza de cero (una prueba puede simular varios navegadores seguidos).
  for (const p of PROPIEDADES) Reflect.deleteProperty(navigator, p);
  if (sinPush) {
    vi.stubGlobal("PushManager", undefined);
  } else {
    vi.stubGlobal("PushManager", function PushManager() {});
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: trabajador });
  }
  vi.stubGlobal("Notification", notificacion);
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agente ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0");
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: consulta.includes("standalone") ? instalada : false,
    media: consulta,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

  return {
    notificacion,
    subscribe,
    register,
    getRegistration,
    /** La suscripción local en este momento. */
    suscripcion: () => estado.actual,
  };
}

/** Quita lo que `simularPush` puso en `navigator` (lo de `globalThis` lo quita `unstubGlobals`). */
export function olvidarPush(): void {
  estado.actual = null;
  for (const p of PROPIEDADES) Reflect.deleteProperty(navigator, p);
}

/** Agente de usuario de un iPhone con Safari. */
export const AGENTE_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
