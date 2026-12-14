// `public/sw.js` cargado en un `self` simulado: el service worker es JavaScript plano, sin
// módulos, así que se evalúa con `new Function("self", código)`.
import { describe, expect, it, vi } from "vitest";
import codigo from "../../public/sw.js?raw";

const ORIGEN = "https://kairos.example.com";

type Oyente = (evento: Record<string, unknown>) => void;

function cargar({ ventanas = [] as { url: string }[] } = {}) {
  const oyentes = new Map<string, Oyente>();
  const esperas: Promise<unknown>[] = [];
  const clientesVentanas = ventanas.map((v) => ({ ...v, focus: vi.fn(async () => undefined), navigate: vi.fn(async () => undefined) }));
  const fetch = vi.fn(async () => new Response(null, { status: 201 }));
  const self = {
    location: { origin: ORIGEN },
    addEventListener: (tipo: string, oyente: Oyente) => oyentes.set(tipo, oyente),
    skipWaiting: vi.fn(async () => undefined),
    fetch,
    registration: {
      showNotification: vi.fn(async () => undefined),
      pushManager: {
        subscribe: vi.fn(async () => ({
          toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/nueva", expirationTime: null, keys: { p256dh: "p", auth: "a" } }),
        })),
      },
    },
    clients: {
      claim: vi.fn(async () => undefined),
      matchAll: vi.fn(async () => clientesVentanas),
      openWindow: vi.fn(async () => null),
    },
  };
  new Function("self", codigo)(self);
  /** Lanza el evento `tipo` y espera lo que haya pasado a `waitUntil`. */
  async function disparar(tipo: string, evento: Record<string, unknown> = {}) {
    const oyente = oyentes.get(tipo);
    if (!oyente) throw new Error(`sw.js no escucha ${tipo}`);
    oyente({ ...evento, waitUntil: (p: Promise<unknown>) => esperas.push(p) });
    await Promise.all(esperas);
  }
  return { self, disparar, clientesVentanas };
}

const conDatos = (datos: unknown) => ({ data: { json: () => datos } });

describe("sw.js", () => {
  it("sw_muestra_la_notificacion_con_su_tag", async () => {
    const { self, disparar } = cargar();
    await disparar(
      "push",
      conDatos({ titulo: "Tu día: 4 para hoy", cuerpo: "Lo primero: Revisar", url: `${ORIGEN}/`, tag: "kairos-resumen-2026-11-24" }),
    );
    expect(self.registration.showNotification).toHaveBeenCalledWith("Tu día: 4 para hoy", {
      body: "Lo primero: Revisar",
      tag: "kairos-resumen-2026-11-24",
      renotify: true,
      icon: "/icono-192.png",
      badge: "/icono-192.png",
      data: { url: `${ORIGEN}/` },
    });
  });

  it("un push sin JSON legible muestra igual una notificación de Kairos", async () => {
    const { self, disparar } = cargar();
    await disparar("push", { data: { json: () => { throw new SyntaxError("no es JSON"); } } });
    await disparar("push", {});
    const opciones = { body: "", icon: "/icono-192.png", badge: "/icono-192.png", data: { url: "/" } };
    expect(self.registration.showNotification.mock.calls).toEqual([["Kairos", opciones], ["Kairos", opciones]]);
  });

  it("un push sin tag no lleva tag ni renotify", async () => {
    const { self, disparar } = cargar();
    await disparar("push", conDatos({ titulo: "Prueba", cuerpo: "Hola", url: `${ORIGEN}/cuenta` }));
    expect(self.registration.showNotification).toHaveBeenCalledWith("Prueba", {
      body: "Hola",
      icon: "/icono-192.png",
      badge: "/icono-192.png",
      data: { url: `${ORIGEN}/cuenta` },
    });
  });

  it("install y activate toman el control enseguida", async () => {
    const { self, disparar } = cargar();
    await disparar("install");
    expect(self.skipWaiting).toHaveBeenCalled();
    await disparar("activate");
    expect(self.clients.claim).toHaveBeenCalled();
  });

  it("al tocarla enfoca la ventana de Kairos y la lleva a la url", async () => {
    const { self, disparar, clientesVentanas } = cargar({ ventanas: [{ url: `${ORIGEN}/calendario` }] });
    const cerrar = vi.fn();
    await disparar("notificationclick", { notification: { close: cerrar, data: { url: `${ORIGEN}/actividades/9` } } });
    expect(cerrar).toHaveBeenCalled();
    expect(clientesVentanas[0].focus).toHaveBeenCalled();
    expect(clientesVentanas[0].navigate).toHaveBeenCalledWith(`${ORIGEN}/actividades/9`);
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });

  it("sin ventana abierta abre una nueva; una url ajena o ausente abre /", async () => {
    const { self, disparar } = cargar();
    await disparar("notificationclick", { notification: { close: vi.fn(), data: { url: `${ORIGEN}/cuenta` } } });
    await disparar("notificationclick", { notification: { close: vi.fn(), data: { url: "https://evil.com/" } } });
    await disparar("notificationclick", { notification: { close: vi.fn(), data: {} } });
    expect(self.clients.openWindow.mock.calls).toEqual([[`${ORIGEN}/cuenta`], [`${ORIGEN}/`], [`${ORIGEN}/`]]);
  });

  it("pushsubscriptionchange vuelve a suscribir con la misma clave y la manda a la API", async () => {
    const { self, disparar } = cargar();
    const clave = new Uint8Array([4, 1, 2]).buffer;
    await disparar("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: clave } } });
    expect(self.registration.pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: clave });
    expect(self.fetch).toHaveBeenCalledWith("/api/yo/notificaciones/suscripcion", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/nueva", keys: { p256dh: "p", auth: "a" } }),
    });
  });

  it("pushsubscriptionchange sin clave anterior no hace nada; un POST fallido se ignora", async () => {
    const { self, disparar } = cargar();
    await disparar("pushsubscriptionchange", {});
    expect(self.registration.pushManager.subscribe).not.toHaveBeenCalled();
    self.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(
      disparar("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: new ArrayBuffer(1) } } }),
    ).resolves.toBeUndefined();
  });
});
