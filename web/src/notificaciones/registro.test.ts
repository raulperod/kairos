// Registro del service worker y suscripción push de este equipo (Tarea 8 de la fase 5), con
// `serviceWorker`, `PushManager` y `Notification` simulados.
import { afterEach, describe, expect, it, vi } from "vitest";
import { simularApi } from "../pruebas/api";
import { AGENTE_IPHONE, CLAVES, ENDPOINT, olvidarPush, simularPush } from "../pruebas/notificaciones";
import { activar, desactivar, endpointActual, ErrorNotificaciones, estado, registrarServiceWorker, SERVICIO_PUSH_CAIDO } from "./registro";

/** Una clave VAPID pública de 65 bytes (0x04 + 64), en base64url. */
const VAPID = `BA${"A".repeat(85)}`;
const ESTADO = "POST /api/yo/notificaciones/estado";
const SUSCRIPCION = "POST /api/yo/notificaciones/suscripcion";
const BORRAR = "DELETE /api/yo/notificaciones/suscripcion";

afterEach(olvidarPush);

describe("registro de notificaciones", () => {
  it("estado_segun_permiso_y_suscripcion", async () => {
    const { llamadas } = simularApi({ [ESTADO]: { estado: 200, cuerpo: { activo: true } } });

    simularPush({ sinPush: true });
    expect(await estado()).toBe("no-disponible");

    simularPush({ permiso: "denied" });
    expect(await estado()).toBe("bloqueado");

    simularPush({ permiso: "default" });
    expect(await estado()).toBe("inactivo");

    simularPush({ permiso: "granted" });
    expect(await estado()).toBe("inactivo");
    // Sin suscripción local no se pregunta al servidor.
    expect(llamadas).toHaveLength(0);

    simularPush({ permiso: "granted", suscrita: ENDPOINT });
    expect(await estado()).toBe("activo");
    expect(llamadas.map((l) => [`${l.metodo} ${l.ruta}`, l.cuerpo])).toEqual([[ESTADO, { endpoint: ENDPOINT }]]);
  });

  it("estado_suscripcion_huerfana_es_inactivo", async () => {
    const { llamadas } = simularApi({ [ESTADO]: { estado: 200, cuerpo: { activo: false } } });
    const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
    expect(await estado()).toBe("inactivo");
    // No se vuelve a registrar sola: ni POST de suscripción ni suscripción nueva.
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual([ESTADO]);
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(push.suscripcion()?.endpoint).toBe(ENDPOINT);
  });

  it("con el service worker colgado, estado rechaza a los 5 s en vez de esperar para siempre", async () => {
    vi.useFakeTimers();
    try {
      const { llamadas } = simularApi({});
      simularPush({ permiso: "granted", suscrita: ENDPOINT, colgado: true });
      const resultado = estado().catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(4_999);
      let resuelto = false;
      void resultado.then(() => (resuelto = true));
      await Promise.resolve();
      expect(resuelto).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const fallo = await resultado;
      expect(fallo).toBeInstanceOf(ErrorNotificaciones);
      expect((fallo as ErrorNotificaciones).codigo).toBe("no-disponible");
      expect(llamadas).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("iphone_sin_instalar", async () => {
    simularApi({});
    // En Safari de iPhone sin instalar no hay PushManager: cuenta antes que "no-disponible".
    simularPush({ sinPush: true, agente: AGENTE_IPHONE, instalada: false });
    expect(await estado()).toBe("iphone-sin-instalar");

    // Instalada en la pantalla de inicio, sí hay push.
    simularPush({ agente: AGENTE_IPHONE, instalada: true });
    expect(await estado()).toBe("inactivo");
  });

  it("activar_pide_permiso_y_suscribe", async () => {
    const preferencias = { resumen_push: true, equipos_con_notificaciones: 1 };
    const { llamadas } = simularApi({ [SUSCRIPCION]: { estado: 201, cuerpo: preferencias } });
    const push = simularPush({ permiso: "default" });
    // Devuelve el cuerpo del 201 (las preferencias, con los `*_push` ya copiados la primera vez).
    expect(await activar(VAPID)).toEqual(preferencias);
    expect(push.notificacion.requestPermission).toHaveBeenCalledTimes(1);
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    const [{ userVisibleOnly, applicationServerKey }] = push.subscribe.mock.calls[0];
    expect(userVisibleOnly).toBe(true);
    expect(applicationServerKey).toHaveLength(65);
    expect(applicationServerKey[0]).toBe(4);
    // Exactamente el contrato: sin `expirationTime`.
    expect(llamadas.map((l) => [`${l.metodo} ${l.ruta}`, l.cuerpo])).toEqual([[SUSCRIPCION, { endpoint: ENDPOINT, keys: CLAVES }]]);
  });

  it("activar reutiliza la suscripción local si ya existe", async () => {
    const { llamadas } = simularApi({ [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const push = simularPush({ permiso: "granted", suscrita: "https://fcm.googleapis.com/fcm/send/vieja" });
    await activar(VAPID);
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(llamadas[0].cuerpo).toEqual({ endpoint: "https://fcm.googleapis.com/fcm/send/vieja", keys: CLAVES });
  });

  it("si la clave VAPID cambió, borra la vieja en el servidor y suscribe de nuevo", async () => {
    const vieja = "https://fcm.googleapis.com/fcm/send/vieja";
    const { llamadas } = simularApi({ [BORRAR]: { estado: 204 }, [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const push = simularPush({ permiso: "granted", suscrita: vieja, claveSuscrita: new Uint8Array([4, 9, 9]).buffer });
    const local = push.suscripcion();
    await activar(VAPID);
    expect(local?.unsubscribe).toHaveBeenCalledTimes(1);
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    expect(llamadas.map((l) => [`${l.metodo} ${l.ruta}`, l.cuerpo])).toEqual([
      [BORRAR, { endpoint: vieja }],
      [SUSCRIPCION, { endpoint: ENDPOINT, keys: CLAVES }],
    ]);
  });

  it("si borrar la suscripción vieja falla, activar sigue", async () => {
    const { llamadas } = simularApi({ [BORRAR]: "red", [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const push = simularPush({ permiso: "granted", suscrita: "https://fcm.googleapis.com/fcm/send/vieja", claveSuscrita: new ArrayBuffer(3) });
    await activar(VAPID);
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual([BORRAR, SUSCRIPCION]);
  });

  it("con la misma clave VAPID reutiliza la suscripción sin borrar nada", async () => {
    const { llamadas } = simularApi({ [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const misma = Uint8Array.from(atob(`${VAPID}=`.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer;
    const push = simularPush({ permiso: "granted", suscrita: ENDPOINT, claveSuscrita: misma });
    await activar(VAPID);
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual([SUSCRIPCION]);
  });

  it("si el servicio de push del navegador falla (AbortError), lanza un error claro y no hace POST", async () => {
    const { llamadas } = simularApi({ [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const push = simularPush({ permiso: "granted" });
    push.subscribe.mockRejectedValueOnce(new DOMException("Registration failed - push service error", "AbortError"));
    const fallo = await activar(VAPID).catch((e: unknown) => e);
    expect(fallo).toBeInstanceOf(ErrorNotificaciones);
    expect((fallo as ErrorNotificaciones).codigo).toBe("servicio");
    expect((fallo as ErrorNotificaciones).message).toBe(SERVICIO_PUSH_CAIDO);
    expect(llamadas).toHaveLength(0);
  });

  it("activar sin clave VAPID lanza un error claro y no pide nada", async () => {
    const { llamadas } = simularApi({});
    const push = simularPush({ permiso: "default" });
    const fallo = await activar(null).catch((e: unknown) => e);
    expect(fallo).toBeInstanceOf(ErrorNotificaciones);
    expect((fallo as ErrorNotificaciones).codigo).toBe("sin-clave");
    expect(push.notificacion.requestPermission).not.toHaveBeenCalled();
    expect(llamadas).toHaveLength(0);
  });

  it("permiso_denegado_es_bloqueado_sin_post", async () => {
    const { llamadas } = simularApi({ [SUSCRIPCION]: { estado: 201, cuerpo: {} } });
    const push = simularPush({ permiso: "default", respuestaPermiso: "denied" });
    const fallo = await activar(VAPID).catch((e: unknown) => e);
    expect((fallo as ErrorNotificaciones).codigo).toBe("permiso");
    expect(push.subscribe).not.toHaveBeenCalled();
    expect(llamadas).toHaveLength(0);
    expect(await estado()).toBe("bloqueado");
  });

  it("desactivar borra en el servidor y después se desuscribe", async () => {
    const { llamadas } = simularApi({ [BORRAR]: { estado: 204 } });
    const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
    const local = push.suscripcion();
    await desactivar();
    expect(llamadas.map((l) => [`${l.metodo} ${l.ruta}`, l.cuerpo])).toEqual([[BORRAR, { endpoint: ENDPOINT }]]);
    expect(local?.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("si el DELETE falla, no se desuscribe localmente y el error sube", async () => {
    simularApi({ [BORRAR]: "red" });
    const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
    const local = push.suscripcion();
    await expect(desactivar()).rejects.toMatchObject({ codigo: "red" });
    expect(local?.unsubscribe).not.toHaveBeenCalled();
  });

  it("endpointActual da el de la suscripción local o null", async () => {
    simularPush({ sinPush: true });
    expect(await endpointActual()).toBeNull();
    simularPush({ permiso: "granted" });
    expect(await endpointActual()).toBeNull();
    simularPush({ permiso: "granted", suscrita: ENDPOINT });
    expect(await endpointActual()).toBe(ENDPOINT);
  });

  it("registra /sw.js con scope / solo si hay serviceWorker y PushManager", async () => {
    simularPush({ sinPush: true });
    await expect(registrarServiceWorker()).resolves.toBeUndefined();
    const push = simularPush();
    await registrarServiceWorker();
    expect(push.register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });
});
