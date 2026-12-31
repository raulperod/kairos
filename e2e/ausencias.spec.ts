// El recorrido de ausencias y suplentes: una miembro pide ausencia desde Mi cuenta, su jefa la
// aprueba eligiendo a otra miembro como suplente de su actividad, la suplente la ve en su Hoy con
// "Cubre a …" y la completa, y la administradora lo encuentra en la bitácora. Las cuentas (equipo,
// jefa, ausente y suplente con su pertenencia abierta, y una administradora sin equipo, todas con
// la verificación en dos pasos ya activa) las deja listas el arranque (`preparacion.ts`). La base
// es nueva en cada corrida y el equipo es solo de este recorrido: no depende de otros datos.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { cerrarSesion, contextoDe, entrarConTotp, filaEnElMes, type Hallazgos, hoyDelEquipo, sumarDias, vigilar } from "./ayudas";
import { BASE, type CuentasAusencias, VARIABLE_CUENTAS_AUSENCIAS } from "./preparacion";

const TITULO = "Conciliar la caja chica";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

function leerCuentas(): CuentasAusencias {
  const bruto = process.env[VARIABLE_CUENTAS_AUSENCIAS];
  if (!bruto) throw new Error("El arranque no dejó las cuentas del recorrido de ausencias en el entorno");
  return JSON.parse(bruto) as CuentasAusencias;
}

/** La fila de una actividad en Hoy. */
function filaDeHoy(pagina: Page, titulo: string): Locator {
  return pagina.getByRole("region", { name: /^Hoy/ }).getByRole("listitem").filter({ hasText: titulo });
}

/** El nombre de pila, como lo escribe la fila de una fecha cubierta ("Cubre a Laura"). */
const dePila = (nombre: string) => nombre.split(" ")[0];

/** Una fecha corta de la bitácora: "26 dic" o, de otro año, "2 ene 2027". */
const FECHA = String.raw`\d+ \S+(?: \d{4})?`;

test("una miembro pide ausencia, la jefa la aprueba con suplente y la suplente cubre su actividad", async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const { admin, jefe, ausente, suplente } = leerCuentas();
  const hoy = hoyDelEquipo();

  const contextoLaura = await contextoDe(browser, ausente.correo);
  const laura = await contextoLaura.newPage();
  vigilar(laura, "ausente", hallazgos);
  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);
  const contextoAna = await contextoDe(browser, suplente.correo);
  const ana = await contextoAna.newPage();
  vigilar(ana, "suplente", hallazgos);
  const contextoAdmin = await contextoDe(browser, admin.correo);
  const berta = await contextoAdmin.newPage();
  vigilar(berta, "administradora", hallazgos);

  await test.step(`1. La miembro tiene "${TITULO}" hoy y pide ausencia desde hoy hasta pasado mañana`, async () => {
    await entrarConTotp(laura, ausente.correo, ausente.contrasena, ausente.secreto);
    await expect(laura.getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
    // Crear actividades por la interfaz ya lo prueban los otros recorridos: aquí va por la API.
    const serie = await laura.request.post("/api/series", {
      headers: { Origin: BASE },
      data: { titulo: TITULO, regla_tipo: "unica", fecha_inicio: hoy, arrastrar: true },
    });
    expect(serie.status()).toBe(201);
    await laura.reload();
    await expect(filaDeHoy(laura, TITULO)).toHaveCount(1);

    await laura.goto("/cuenta#ausencias");
    const seccion = laura.getByRole("region", { name: "Mis ausencias" });
    await expect(seccion.getByText("No has pedido ausencias.")).toBeVisible();
    await seccion.getByRole("button", { name: "Pedir ausencia" }).click();
    const formulario = seccion.getByRole("form", { name: "Pedir ausencia" });
    await formulario.getByLabel("Desde").fill(hoy);
    await formulario.getByLabel("Hasta").fill(sumarDias(hoy, 2));
    await formulario.getByRole("button", { name: "Pedir", exact: true }).click();
    await expect(formulario).toHaveCount(0);
    const fila = seccion.getByRole("list", { name: "Tus ausencias" }).getByRole("listitem");
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText("Solicitada");
  });

  await test.step("2. La jefa la revisa y la aprueba con la otra miembro como suplente", async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    const seccion = jefa.getByRole("region", { name: "Ausencias", exact: true });
    await seccion.getByRole("button", { name: `Revisar la ausencia de ${ausente.nombre}` }).click();
    await expect(seccion.getByRole("heading", { name: new RegExp(`^Ausencia de ${ausente.nombre}`) })).toBeVisible();

    const actividades = seccion.getByRole("list", { name: "Actividades de la ausencia" });
    const selector = actividades.getByLabel(TITULO);
    // Por omisión, pausada.
    await expect(selector).toHaveValue("");
    await selector.selectOption({ label: suplente.nombre });
    await seccion.getByRole("button", { name: "Aprobar ausencia", exact: true }).click();

    // De vuelta en la lista, la ausencia está en curso con su resumen.
    const proximas = seccion.getByRole("list", { name: "Próximas y en curso" }).getByRole("listitem");
    await expect(proximas.filter({ hasText: ausente.nombre })).toHaveCount(1);
    await expect(proximas.filter({ hasText: ausente.nombre })).toContainText("En curso");
    await expect(seccion.getByText("No hay solicitudes por revisar.")).toBeVisible();
  });

  await test.step('3. La suplente ve la actividad en su Hoy con "Cubre a …" y la completa', async () => {
    await entrarConTotp(ana, suplente.correo, suplente.contrasena, suplente.secreto);
    const fila = filaDeHoy(ana, TITULO);
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText(`Cubre a ${dePila(ausente.nombre)}`);
    const casilla = fila.getByRole("checkbox");
    await expect(casilla).not.toBeChecked();
    // La etiqueta de 44 px que envuelve a la casilla (ver `alternar` en recorrido.spec.ts).
    await fila.locator("label.casilla").click();
    // Se va de Hoy; en el calendario sigue hecha y cubierta.
    await expect(fila).toHaveCount(0);
    const enElMes = await filaEnElMes(ana, TITULO);
    await expect(enElMes.getByRole("checkbox")).toBeChecked();
    await expect(enElMes).toContainText(/Hecha\s+\d{2}:\d{2}/);
    await expect(enElMes).toContainText(`Cubre a ${dePila(ausente.nombre)}`);
  });

  await test.step("4. La administradora ve en la bitácora la solicitud, la aprobación y lo que completó la suplente", async () => {
    await entrarConTotp(berta, admin.correo, admin.contrasena, admin.secreto);
    await berta.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    await berta.getByRole("link", { name: "Bitácora", exact: true }).click();
    await expect(berta.getByRole("heading", { level: 1, name: "Bitácora" })).toBeVisible();
    const entradas = berta.locator(".bita-entradas").getByRole("listitem");
    await expect(entradas.filter({ hasText: new RegExp(`${ausente.nombre} pidió ausencia del ${FECHA} al ${FECHA}\\.`) })).toHaveCount(1);
    await expect(
      entradas.filter({ hasText: new RegExp(`${jefe.nombre} aprobó la ausencia de ${ausente.nombre} del ${FECHA} al ${FECHA} \\(1 cubierta, 0 pausadas\\)\\.`) }),
    ).toHaveCount(1);
    await expect(entradas.filter({ hasText: new RegExp(`${suplente.nombre} completó «${TITULO}» del ${FECHA}\\.`) })).toHaveCount(1);

    // "Ausencias" deja solo las de ausencias.
    await berta.goto("/administracion/bitacora?grupo=ausencias");
    await expect(entradas.filter({ hasText: `${jefe.nombre} aprobó la ausencia de ${ausente.nombre}` })).toHaveCount(1);
    await expect(entradas.filter({ hasText: "completó" })).toHaveCount(0);
  });

  await test.step("5. Las cuatro cierran sesión", async () => {
    await cerrarSesion(laura);
    await cerrarSesion(jefa);
    await cerrarSesion(ana);
    await cerrarSesion(berta);
  });

  await contextoAdmin.close();
  await contextoAna.close();
  await contextoJefa.close();
  await contextoLaura.close();
});
