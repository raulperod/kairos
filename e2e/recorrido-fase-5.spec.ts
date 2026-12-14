// El recorrido de punta a punta de la fase 5: una miembro y su jefa, en un navegador real, contra
// el Worker real con la interfaz compilada y una base nueva. Cubre las notificaciones push: activar
// este equipo en Mi cuenta (la copia de los interruptores del correo), apagar y encender la de
// asignación, que la asignación llegue por correo y, según el interruptor, por notificación, y que
// "Cerrar sesión" borre la suscripción de este equipo.
//
// Nada sale a un servicio de push de verdad: el Worker manda a un simulador local
// (`pruebas-api/push-simulado.ts`, puerto 8794) y, en el navegador de la miembro, `PushManager`
// se reemplaza por una suscripción falsa con `endpoint` hacia ese simulador (permitido en modo
// dev). Sus claves son un par P-256 real generado en Node: así el recorrido descifra lo que llega.
// Resend es el simulador de siempre (puerto 8798). Las cuentas las deja listas `preparacion.ts`.
import { randomBytes } from "node:crypto";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import * as push from "../pruebas-api/push-simulado";
import * as resend from "../pruebas-api/resend-simulado";
import { aCargoSoloDe, cerrarSesion, contextoDe, entrarConTotp, esperarHoyVacio, type Hallazgos, vigilar } from "./ayudas";
import { BASE, type CuentasFase5, PUERTO_PUSH, PUERTO_RESEND, VARIABLE_CUENTAS_FASE5 } from "./preparacion";

const TITULO_APAGADA = "Revisar el inventario del almacén";
const TITULO_ENCENDIDA = "Conciliar las facturas del mes";
const TITULO_TRAS_SALIR = "Archivar los contratos firmados";
const RUTA_CORRER = "/api/dev/avisos/correr";
/** Dónde guarda la suscripción falsa el navegador de la miembro (sobrevive a recargas). */
const CLAVE_ALMACEN = "e2e-suscripcion-push-falsa";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

test.beforeAll(async () => {
  await resend.arrancar(PUERTO_RESEND);
  await push.arrancar(PUERTO_PUSH);
});
test.afterAll(async () => {
  await resend.detener();
  await push.detener();
});

function leerCuentas(): CuentasFase5 {
  const bruto = process.env[VARIABLE_CUENTAS_FASE5];
  if (!bruto) throw new Error("El arranque no dejó las cuentas de la fase 5 en el entorno");
  return JSON.parse(bruto) as CuentasFase5;
}

/** El interruptor de un aviso (por el nombre de su renglón y su canal). */
function interruptor(pagina: Page, nombre: string): Locator {
  return pagina.getByRole("switch", { name: nombre, exact: true });
}

/** Asuntos de los correos que el simulador de Resend recibió para `correo`. */
function asuntosPara(correo: string): string[] {
  return resend
    .peticiones()
    .map((p) => p.cuerpo as { to: string[]; subject: string })
    .filter((c) => c.to.includes(correo))
    .map((c) => c.subject);
}

/** Lo que el Worker manda en cada notificación (`api/src/push/mensajes.rs`). */
interface CargaUtil {
  titulo: string;
  cuerpo: string;
  url: string;
  tag: string;
}

/**
 * Suscripción falsa de este equipo. Las claves son de verdad (P-256 y 16 bytes de `auth`): el
 * Worker cifra con ellas como con las de un navegador, y la privada se queda en Node para descifrar.
 */
interface EquipoFalso {
  endpoint: string;
  ruta: string;
  claves: push.ParCliente;
}

function equipoFalso(): EquipoFalso {
  const ruta = `/push/fase5-${randomBytes(6).toString("hex")}`;
  return { endpoint: `http://127.0.0.1:${PUERTO_PUSH}${ruta}`, ruta, claves: push.parCliente() };
}

/** Las peticiones que el simulador de push recibió para este equipo, ya descifradas. */
function notificacionesPara(equipo: EquipoFalso): { peticion: push.PeticionPush; carga: CargaUtil }[] {
  return push
    .peticiones()
    .filter((p) => p.ruta === equipo.ruta)
    .map((peticion) => ({ peticion, carga: push.descifrar(peticion, equipo.claves.privadaB64url, equipo.claves.authB64url) as CargaUtil }));
}

/**
 * Reemplaza `PushManager` en las páginas de este contexto (no en el service worker, que no lo usa
 * al activar): `subscribe` crea la suscripción falsa y la guarda en `localStorage`, `getSubscription`
 * la devuelve (también tras recargar) y `unsubscribe` la quita. El resto (registrar `/sw.js`, el
 * permiso, la API) es el de verdad.
 */
async function simularPushManager(contexto: BrowserContext, equipo: EquipoFalso): Promise<void> {
  await contexto.grantPermissions(["notifications"], { origin: BASE });
  await contexto.addInitScript(
    ({ endpoint, p256dh, auth, almacen }) => {
      if (typeof PushManager === "undefined") return;
      const aBase64url = (bytes: Uint8Array) =>
        btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      const deBase64url = (texto: string) => {
        const base64 = texto.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(texto.length / 4) * 4, "=");
        return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      };
      const leer = (): string | null => localStorage.getItem(almacen);
      const crear = (claveServidor: string) => ({
        endpoint,
        expirationTime: null,
        options: { userVisibleOnly: true, applicationServerKey: deBase64url(claveServidor).buffer },
        getKey: (nombre: string) => (nombre === "p256dh" ? deBase64url(p256dh).buffer : nombre === "auth" ? deBase64url(auth).buffer : null),
        toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh, auth } }),
        unsubscribe: async () => {
          localStorage.removeItem(almacen);
          return true;
        },
      });
      PushManager.prototype.getSubscription = async function () {
        const clave = leer();
        return (clave === null ? null : crear(clave)) as unknown as PushSubscription | null;
      };
      PushManager.prototype.subscribe = async function (opciones?: PushSubscriptionOptionsInit) {
        const bruta = opciones?.applicationServerKey;
        const bytes =
          typeof bruta === "string"
            ? deBase64url(bruta)
            : bruta instanceof ArrayBuffer
              ? new Uint8Array(bruta)
              : bruta
                ? new Uint8Array(bruta.buffer, bruta.byteOffset, bruta.byteLength)
                : new Uint8Array();
        const clave = aBase64url(bytes);
        localStorage.setItem(almacen, clave);
        return crear(clave) as unknown as PushSubscription;
      };
    },
    { endpoint: equipo.endpoint, p256dh: equipo.claves.publicaB64url, auth: equipo.claves.authB64url, almacen: CLAVE_ALMACEN },
  );
}

/** Una pasada del revisor con la hora real (así la asignación recién hecha cae en la ventana de 60 minutos). */
async function correrRevisor(): Promise<void> {
  const r = await fetch(`${BASE}${RUTA_CORRER}`, { method: "POST", headers: { Origin: BASE } });
  expect(r.status, `POST ${RUTA_CORRER}: ${await r.clone().text()}`).toBe(200);
}

/** La jefa (`nombreJefa`) asigna a la miembro una actividad diaria con `titulo`. */
async function asignar(jefa: Page, nombreJefa: string, titulo: string, nombreMiembro: string): Promise<void> {
  await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
  await expect(jefa.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
  await jefa.getByLabel("Título").fill(titulo);
  await aCargoSoloDe(jefa, nombreJefa, nombreMiembro);
  await jefa.getByLabel("Se repite").selectOption({ label: "Cada día" });
  await expect(jefa.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
  await jefa.getByRole("button", { name: "Asignar actividad" }).click();
  await expect(jefa.getByText(`Actividad asignada a ${nombreMiembro}`).first()).toBeVisible();
}

test("la miembro activa las notificaciones en su equipo, la de asignación llega solo encendida, y al cerrar sesión el equipo deja de recibirlas", async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const { jefe, miembro } = leerCuentas();
  resend.limpiar();
  push.limpiar();
  const equipo = equipoFalso();

  const contextoMiembro = await contextoDe(browser, miembro.correo);
  await simularPushManager(contextoMiembro, equipo);
  const paula = await contextoMiembro.newPage();
  vigilar(paula, "miembro", hallazgos);
  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);

  const tarjeta = paula.getByRole("group", { name: "Este navegador" });
  const resumenCorreo = interruptor(paula, "Resumen del día, Correo");
  const resumenNoti = interruptor(paula, "Resumen del día, Notificación");
  const asignacionCorreo = interruptor(paula, "Nueva asignación, Correo");
  const asignacionNoti = interruptor(paula, "Nueva asignación, Notificación");
  const previoCorreo = interruptor(paula, "Antes de una actividad, Correo");
  const previoNoti = interruptor(paula, "Antes de una actividad, Notificación");
  const guardado = paula.getByText(/^Guardado a las/);
  const asuntoDe = (titulo: string) => `Kairos · ${jefe.nombre} te asignó «${titulo}»`;
  const deAsignacion = (titulo: string) =>
    notificacionesPara(equipo).filter(({ carga }) => carga.titulo === `${jefe.nombre} te asignó una actividad` && carga.cuerpo.startsWith(`${titulo} · `));

  await test.step("1. La miembro abre Mi cuenta y activa las notificaciones en este equipo", async () => {
    await entrarConTotp(paula, miembro.correo, miembro.contrasena, miembro.secreto);
    await esperarHoyVacio(paula);
    await paula.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Cuenta" }).click();
    await expect(paula.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();

    // Nunca activó un equipo: los interruptores de notificación están apagados (su `NULL`).
    await expect(tarjeta).toContainText("Notificaciones en este navegador: desactivadas");
    await expect(tarjeta).toContainText("Aún no las recibes en ningún navegador.");
    await expect(resumenNoti).not.toBeChecked();
    await expect(asignacionNoti).not.toBeChecked();
    await expect(previoNoti).not.toBeChecked();

    await tarjeta.getByRole("button", { name: "Activar notificaciones en este navegador" }).click();
    await expect(tarjeta).toContainText("Notificaciones en este navegador: activadas");
    await expect(tarjeta).toContainText("Las recibes en 1 navegador: este.");
    await expect(tarjeta.getByRole("button", { name: "Desactivar en este navegador" })).toBeFocused();
  });

  await test.step("2. Las notificaciones copian los valores del correo; apaga la de asignación (se guarda sola) y al recargar sigue así", async () => {
    // Los de correo por defecto de una miembro: resumen y asignación encendidos, previo apagado.
    await expect(resumenCorreo).toBeChecked();
    await expect(asignacionCorreo).toBeChecked();
    await expect(previoCorreo).not.toBeChecked();
    await expect(resumenNoti).toBeChecked();
    await expect(asignacionNoti).toBeChecked();
    await expect(previoNoti).not.toBeChecked();
    // La copia ya está guardada (la hizo el servidor al suscribir): activar no guardó nada más.
    await expect(guardado).toHaveCount(0);

    await asignacionNoti.uncheck();
    await expect(guardado).toBeVisible();

    await paula.reload();
    await expect(tarjeta).toContainText("Notificaciones en este navegador: activadas");
    await expect(asignacionNoti).not.toBeChecked();
    await expect(asignacionCorreo).toBeChecked();
    await expect(resumenNoti).toBeChecked();
    await expect(previoNoti).not.toBeChecked();
  });

  await test.step("3. Con la de asignación apagada llega el correo y no la notificación; encendida, llega", async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await esperarHoyVacio(jefa);

    await asignar(jefa, jefe.nombre, TITULO_APAGADA, miembro.nombre);
    await correrRevisor();
    await expect.poll(() => asuntosPara(miembro.correo).filter((a) => a === asuntoDe(TITULO_APAGADA)).length).toBe(1);
    // La pasada termina antes de responder: lo que no llegó, ya no llega.
    expect(
      notificacionesPara(equipo).filter(({ carga }) => carga.titulo.endsWith("te asignó una actividad")),
      "con la notificación de asignación apagada no sale ninguna a este equipo",
    ).toEqual([]);

    // Tras recargar no había "Guardado"; este es el de encenderla.
    await asignacionNoti.check();
    await expect(guardado).toBeVisible();

    await asignar(jefa, jefe.nombre, TITULO_ENCENDIDA, miembro.nombre);
    await correrRevisor();
    await expect.poll(() => asuntosPara(miembro.correo).filter((a) => a === asuntoDe(TITULO_ENCENDIDA)).length).toBe(1);
    const llegadas = deAsignacion(TITULO_ENCENDIDA);
    expect(llegadas, "exactamente una notificación de la nueva asignación para este equipo").toHaveLength(1);
    const { peticion, carga } = llegadas[0]!;
    expect(peticion.metodo).toBe("POST");
    expect(peticion.cabeceras["content-encoding"]).toBe("aes128gcm");
    expect(peticion.cabeceras.ttl).toBe(String(24 * 60 * 60));
    expect(peticion.cabeceras.urgency).toBe("normal");
    expect(peticion.cabeceras.authorization).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    expect(carga.url).toMatch(/\/actividad\/\d+\?fecha=\d{4}-\d{2}-\d{2}$/);
    expect(carga.tag).toMatch(/^kairos-asignacion-/);
  });

  await test.step("4. Cierra sesión: manda el endpoint, y una asignación después ya no llega a este equipo (el correo sí)", async () => {
    const cierre = paula.waitForRequest((r) => r.method() === "DELETE" && new URL(r.url()).pathname === "/api/sesion");
    await cerrarSesion(paula);
    expect((await cierre).postDataJSON(), "el cierre de sesión manda el endpoint de este equipo").toEqual({ endpoint: equipo.endpoint });
    // Tras el cierre, la suscripción local también se suelta.
    await expect.poll(() => paula.evaluate((clave) => localStorage.getItem(clave), CLAVE_ALMACEN)).toBeNull();

    const antes = notificacionesPara(equipo).length;
    await asignar(jefa, jefe.nombre, TITULO_TRAS_SALIR, miembro.nombre);
    await correrRevisor();
    await expect.poll(() => asuntosPara(miembro.correo).filter((a) => a === asuntoDe(TITULO_TRAS_SALIR)).length).toBe(1);
    expect(notificacionesPara(equipo), "tras cerrar sesión, ninguna petición más a este equipo").toHaveLength(antes);
    expect(deAsignacion(TITULO_TRAS_SALIR)).toEqual([]);
  });

  await test.step("5. La jefa cierra sesión", async () => {
    await cerrarSesion(jefa);
  });

  await contextoMiembro.close();
  await contextoJefa.close();
});
