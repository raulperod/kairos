// El recorrido de la franja de avisos: la administración entra cuando el revisor no ha corrido, ve
// la franja en Hoy (también a 320 px de ancho) y con «Ver estado» llega a la sección Avisos de
// Administración. Usa la administradora que el arranque deja lista para la fase 3 (`preparacion.ts`).
//
// Necesita una base sin pasadas del revisor. En la corrida completa la tiene porque los archivos
// corren en orden alfabético y este va antes que los de las fases 4 y 5, que sí lo corren.
import { expect, test } from "@playwright/test";
import { cerrarSesion, contextoDe, entrarConTotp, type Hallazgos, vigilar } from "./ayudas";
import { type CuentasFase3, VARIABLE_CUENTAS_FASE3 } from "./preparacion";

const SIN_PASADAS = "Los avisos no han corrido en los últimos 30 minutos";
const TEXTO_FRANJA = `Los avisos tienen un problema: ${SIN_PASADAS}. Ver estado`;

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

function leerCuentas(): CuentasFase3 {
  const bruto = process.env[VARIABLE_CUENTAS_FASE3];
  if (!bruto) throw new Error("El arranque no dejó las cuentas de la fase 3 en el entorno");
  return JSON.parse(bruto) as CuentasFase3;
}

test("sin pasadas del revisor, la administración ve la franja en Hoy y «Ver estado» la lleva a la sección Avisos", async ({ browser }) => {
  const { admin } = leerCuentas();
  const contexto = await contextoDe(browser, admin.correo);
  const pagina = await contexto.newPage();
  vigilar(pagina, "administradora", hallazgos);

  const franja = pagina.locator(".franja-avisos");
  const verEstado = franja.getByRole("link", { name: "Ver estado" });

  await test.step("1. Entra y Hoy muestra la franja", async () => {
    await entrarConTotp(pagina, admin.correo, admin.contrasena, admin.secreto);
    await expect(franja).toHaveText(TEXTO_FRANJA);
  });

  await test.step("2. A 320 px de ancho la franja y su enlace se ven, sin desborde horizontal", async () => {
    const ancho = pagina.viewportSize();
    await pagina.setViewportSize({ width: 320, height: 640 });
    await expect(franja).toBeVisible();
    await expect(verEstado).toBeVisible();
    await expect(verEstado).toBeInViewport({ ratio: 1 });
    const sobra = await pagina.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sobra, "píxeles de desborde horizontal de la página").toBeLessThanOrEqual(0);
    if (ancho) await pagina.setViewportSize(ancho);
  });

  await test.step("3. «Ver estado» lleva a Administración, donde la sección dice «Con problemas»", async () => {
    await verEstado.click();
    await expect(pagina).toHaveURL(/\/administracion#avisos$/);
    const seccion = pagina.locator("section#avisos");
    await expect(seccion.getByRole("heading", { level: 2, name: "Avisos", exact: true })).toBeFocused();
    await expect(seccion.getByText("Con problemas", { exact: true })).toBeVisible();
    await expect(seccion.getByText("Todavía no ha corrido")).toBeVisible();
    await expect(seccion.getByText(SIN_PASADAS, { exact: true })).toBeVisible();
    await cerrarSesion(pagina);
  });

  await contexto.close();
});
