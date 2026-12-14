// El recorrido de punta a punta de la fase 4: una miembro, su jefa y una administradora, en un
// navegador real, contra el Worker real con la interfaz compilada y una base nueva. Cubre los
// avisos por correo: sus valores por defecto en Mi cuenta, guardarlos, el correo de prueba (y su
// espera), el aviso de una asignación y la bitácora. Resend es un simulador local propio (puerto
// 8798): nunca sale un correo de verdad. Las cuentas las deja listas el arranque (`preparacion.ts`).
import { expect, type Locator, type Page, test } from "@playwright/test";
import * as resend from "../pruebas-api/resend-simulado";
import { aCargoSoloDe, cerrarSesion, contextoDe, entrarConTotp, esperarHoyVacio, type Hallazgos, vigilar } from "./ayudas";
import { BASE, type CuentasFase4, PUERTO_RESEND, VARIABLE_CUENTAS_FASE4 } from "./preparacion";

const TITULO_ASIGNADA = "Entregar el corte de caja";
const RUTA_CORRER = "/api/dev/avisos/correr";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

test.beforeAll(async () => {
  await resend.arrancar(PUERTO_RESEND);
});
test.afterAll(async () => {
  await resend.detener();
});

function leerCuentas(): CuentasFase4 {
  const bruto = process.env[VARIABLE_CUENTAS_FASE4];
  if (!bruto) throw new Error("El arranque no dejó las cuentas de la fase 4 en el entorno");
  return JSON.parse(bruto) as CuentasFase4;
}

/** El interruptor de un aviso (por el nombre de su renglón). */
function interruptor(pagina: Page, nombre: string | RegExp): Locator {
  return pagina.getByRole("switch", { name: nombre });
}

/** Lo que el simulador recibió para `correo`. */
function recibidosPor(correo: string): { to: string[]; subject: string }[] {
  return resend
    .peticiones()
    .map((p) => p.cuerpo as { to: string[]; subject: string })
    .filter((c) => c.to.includes(correo));
}

/** Una pasada del revisor con la hora real (así la asignación recién hecha cae en la ventana de 60 minutos). */
async function correrRevisor(): Promise<void> {
  const r = await fetch(`${BASE}${RUTA_CORRER}`, { method: "POST", headers: { Origin: BASE } });
  expect(r.status, `POST ${RUTA_CORRER}: ${await r.clone().text()}`).toBe(200);
}

test("la miembro cambia sus avisos y pide una prueba, la jefa le asigna algo y le llega el correo, y la administración lo ve en la bitácora", async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const { admin, jefe, miembro } = leerCuentas();
  resend.limpiar();

  const contextoMiembro = await contextoDe(browser, miembro.correo);
  const marta = await contextoMiembro.newPage();
  vigilar(marta, "miembro", hallazgos);
  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);
  const contextoAdmin = await contextoDe(browser, admin.correo);
  const alicia = await contextoAdmin.newPage();
  vigilar(alicia, "administradora", hallazgos);

  const titulo = marta.getByRole("heading", { level: 2, name: "Avisos", exact: true });
  const resumen = interruptor(marta, "Resumen del día, Correo");
  const asignacion = interruptor(marta, "Nueva asignación, Correo");
  const previo = interruptor(marta, "Antes de una actividad, Correo");
  const hora = marta.getByRole("group", { name: "Hora del resumen" }).getByLabel("Hora", { exact: true });
  const minutos = marta.getByRole("group", { name: "Hora del resumen" }).getByLabel("Minutos", { exact: true });

  await test.step("1. La miembro abre Mi cuenta y ve sus avisos con los valores por defecto", async () => {
    await entrarConTotp(marta, miembro.correo, miembro.contrasena, miembro.secreto);
    await esperarHoyVacio(marta);
    await marta.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Cuenta" }).click();
    await expect(marta.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    await expect(titulo).toBeVisible();
    await expect(marta.getByText("Por correo a")).toContainText(miembro.correo);

    await expect(resumen).toBeChecked();
    await expect(hora).toHaveValue("07");
    await expect(minutos).toHaveValue("30");
    await expect(asignacion).toBeChecked();
    await expect(previo).not.toBeChecked();
    // Con el previo apagado no se pide cuánto antes, y una miembro no tiene el resumen semanal.
    await expect(marta.getByRole("group", { name: "Cuánto antes" })).toHaveCount(0);
    await expect(interruptor(marta, /Resumen semanal/)).toHaveCount(0);
  });

  await test.step("2. Enciende el previo (30 min) y cambia el resumen a las 08:00; se guarda solo y al recargar siguen así", async () => {
    await previo.check();
    await expect(marta.getByRole("group", { name: "Cuánto antes" })).toBeVisible();
    await marta.locator("label.minuto").filter({ hasText: "30 min" }).click();
    await expect(marta.getByRole("radio", { name: "30 min" })).toBeChecked();
    await hora.selectOption("08");
    await minutos.selectOption("00");
    // Sin botón: cada cambio se guarda al momento (los que llegan mientras guarda salen juntos).
    await expect(marta.getByRole("button", { name: "Guardar avisos" })).toHaveCount(0);
    await expect(marta.getByText(/^Guardado a las/)).toBeVisible();

    // Con el ancla, como llegaría desde un correo: el foco va al título de la sección.
    await marta.goto("/cuenta#avisos");
    await marta.reload();
    await expect(titulo).toBeFocused();
    await expect(hora).toHaveValue("08");
    await expect(minutos).toHaveValue("00");
    await expect(previo).toBeChecked();
    await expect(marta.getByRole("radio", { name: "30 min" })).toBeChecked();
    await expect(resumen).toBeChecked();
    await expect(asignacion).toBeChecked();
  });

  await test.step("3. Pide un correo de prueba: el simulador lo recibe, y de inmediato dice que espere", async () => {
    // Dentro de la sección: el mismo texto también va a la región viva, solo para lector.
    const seccion = marta.locator("#avisos");
    const boton = marta.getByRole("button", { name: "Enviarme un correo de prueba" });
    // Las pruebas van plegadas: primero se abren.
    await expect(boton).toBeHidden();
    await seccion.getByText("Pruebas", { exact: true }).click();
    await boton.click();
    await expect(seccion.getByText(/Te lo enviamos a las \d{2}:\d{2}/)).toBeVisible();
    await expect.poll(() => recibidosPor(miembro.correo).length).toBe(1);
    expect(resend.peticiones(), "el simulador recibió exactamente una petición").toHaveLength(1);
    expect(recibidosPor(miembro.correo)[0]?.to).toEqual([miembro.correo]);

    // Tras el 202 el botón queda `aria-disabled` con la espera; un segundo clic no llega a la API.
    await expect(boton).toHaveAttribute("aria-disabled", "true");
    await expect(seccion.getByText(/Puedes pedir otro desde las \d{2}:\d{2}/)).toBeVisible();
    await boton.click({ force: true });
    await marta.waitForTimeout(1000);
    await expect(boton).toHaveAttribute("aria-disabled", "true");
    expect(resend.peticiones(), "el segundo clic no mandó otro correo").toHaveLength(1);
  });

  await test.step("4. La jefa le asigna una actividad y, al correr el revisor, el simulador recibe el aviso para la miembro", async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await esperarHoyVacio(jefa);
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await expect(jefa.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
    await jefa.getByLabel("Título").fill(TITULO_ASIGNADA);
    await aCargoSoloDe(jefa, jefe.nombre, miembro.nombre);
    await jefa.getByLabel("Se repite").selectOption({ label: "Cada día" });
    await expect(jefa.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
    await jefa.getByRole("button", { name: "Asignar actividad" }).click();
    await expect(jefa.getByText(`Actividad asignada a ${miembro.nombre}`).first()).toBeVisible();

    await correrRevisor();
    const asunto = `Kairos · ${jefe.nombre} te asignó «${TITULO_ASIGNADA}»`;
    await expect.poll(() => recibidosPor(miembro.correo).filter((c) => c.subject === asunto).length).toBe(1);
  });

  await test.step("5. La administradora ve en la bitácora que la miembro cambió sus avisos", async () => {
    await entrarConTotp(alicia, admin.correo, admin.contrasena, admin.secreto);
    await esperarHoyVacio(alicia);
    await alicia.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    await alicia.getByRole("link", { name: "Bitácora", exact: true }).click();
    await expect(alicia.getByRole("heading", { level: 1, name: "Bitácora" })).toBeVisible();
    // Cada cambio se guarda al momento: una entrada por guardado, cada una con lo que cambió.
    const entradas = alicia.locator(".bita-entradas").getByRole("listitem").filter({ hasText: `${miembro.nombre} cambió sus avisos` });
    await expect(entradas.first()).toBeVisible();
    await expect(entradas.filter({ hasText: "hora del resumen" }).first()).toBeVisible();
    await expect(entradas.filter({ hasText: "aviso antes de una actividad" }).first()).toBeVisible();
  });

  await test.step("6. Las tres cierran sesión", async () => {
    await cerrarSesion(alicia);
    await cerrarSesion(jefa);
    await cerrarSesion(marta);
  });

  await contextoMiembro.close();
  await contextoJefa.close();
  await contextoAdmin.close();
});
