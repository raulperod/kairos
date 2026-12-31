// El recorrido de las tareas del equipo entero: una jefa y dos miembros de su equipo, en un
// navegador real, contra el Worker real con la interfaz compilada y una base nueva. La jefa crea
// una actividad para todo el equipo; una miembro la completa desde Hoy; el otro la ve hecha "por"
// ella, sin haberla tocado; y en las Estadísticas del equipo la fecha cuenta una vez en el total y
// para cada persona del equipo. Las cuentas (equipo, jefa y miembros, con su pertenencia abierta y
// su verificación en dos pasos ya activa) las deja listas el arranque (`preparacion.ts`).
import { expect, type Locator, type Page, test } from "@playwright/test";
import { cerrarSesion, contextoDe, entrarConTotp, esperarHoyVacio, filaEnElMes, type Hallazgos, vigilar } from "./ayudas";
import { type CuentasResponsables, EQUIPO_RESPONSABLES, VARIABLE_CUENTAS_RESPONSABLES } from "./preparacion";

const TITULO = "Revisar respaldos";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

function leerCuentas(): CuentasResponsables {
  const bruto = process.env[VARIABLE_CUENTAS_RESPONSABLES];
  if (!bruto) throw new Error("El arranque no dejó las cuentas del recorrido del equipo entero en el entorno");
  return JSON.parse(bruto) as CuentasResponsables;
}

/** La fila de una actividad en Hoy. */
function filaDeHoy(pagina: Page, titulo: string): Locator {
  return pagina.getByRole("region", { name: /^Hoy/ }).getByRole("listitem").filter({ hasText: titulo });
}

/** La charola de la pestaña de Seguimiento (historial o estadísticas). */
function charola(pagina: Page): Locator {
  return pagina.getByTestId("seg-charola");
}

/** El nombre de pila, como lo escribe la fila junto al sello ("por Iván"). */
const dePila = (nombre: string) => nombre.split(" ")[0];

test("la jefa crea una tarea para todo el equipo, una miembro la completa y el otro la ve hecha por ella", async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const { jefe, miembroA, miembroB } = leerCuentas();

  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);
  const contextoA = await contextoDe(browser, miembroA.correo);
  const ivan = await contextoA.newPage();
  vigilar(ivan, "miembro A", hallazgos);
  const contextoB = await contextoDe(browser, miembroB.correo);
  const nora = await contextoB.newPage();
  vigilar(nora, "miembro B", hallazgos);

  let horaDelSello = "";

  await test.step(`1. La jefa crea "${TITULO}" para todo ${EQUIPO_RESPONSABLES}`, async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await esperarHoyVacio(jefa);
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await expect(jefa.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
    await jefa.getByLabel("Título").fill(TITULO);

    const aCargo = jefa.getByRole("group", { name: "A cargo de", exact: true });
    const equipoEntero = aCargo.getByRole("radio", { name: `Todo ${EQUIPO_RESPONSABLES}` });
    await expect(aCargo.getByRole("radio", { name: "Personas" })).toBeChecked();
    await expect(equipoEntero).not.toBeChecked();
    // Se pulsa la etiqueta, como una persona: el radio nativo queda bajo ella.
    await aCargo.getByText(`Todo ${EQUIPO_RESPONSABLES}`, { exact: true }).click();
    await expect(equipoEntero).toBeChecked();
    // La jefa y sus dos miembros; la lista de personas se esconde.
    await expect(aCargo.getByText("Hoy son 3 personas.", { exact: true })).toBeVisible();
    await expect(aCargo.getByRole("group", { name: `Personas de ${EQUIPO_RESPONSABLES}` })).toHaveCount(0);
    await expect(jefa.getByText(/^También la verá quien entre después/)).toBeVisible();

    await jefa.getByLabel("Se repite").selectOption({ label: "Cada día" });
    await expect(jefa.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
    await jefa.getByRole("button", { name: "Asignar actividad" }).click();
    await expect(jefa.getByText(`Actividad asignada a todo ${EQUIPO_RESPONSABLES}`).first()).toBeVisible();

    // La jefa también es del equipo: la tiene en su Hoy, a cargo del equipo.
    const fila = filaDeHoy(jefa, TITULO);
    await expect(fila).toBeVisible();
    await expect(fila).toContainText(EQUIPO_RESPONSABLES);
    await expect(fila).toContainText(`A cargo de todo el equipo: ${EQUIPO_RESPONSABLES}`);
  });

  await test.step("2. Una miembro la ve en su Hoy, a cargo del equipo, y la completa", async () => {
    await entrarConTotp(ivan, miembroA.correo, miembroA.contrasena, miembroA.secreto);
    const fila = filaDeHoy(ivan, TITULO);
    await expect(fila).toBeVisible();
    await expect(fila).toContainText(EQUIPO_RESPONSABLES);
    await expect(fila.getByRole("img", { name: `Asignada por ${jefe.nombre}` })).toBeVisible();
    const casilla = fila.getByRole("checkbox");
    await expect(casilla).not.toBeChecked();

    // La etiqueta de 44 px que envuelve a la casilla (ver `alternar` en recorrido.spec.ts).
    await fila.locator("label.casilla").click();
    // Se va de Hoy; el sello queda en el calendario.
    await expect(fila).toHaveCount(0);
    const enElMes = await filaEnElMes(ivan, TITULO);
    await expect(enElMes).toContainText(/Hecha\s+\d{2}:\d{2}/);
    horaDelSello = /Hecha\s+(\d{2}:\d{2})/.exec((await enElMes.textContent()) ?? "")?.[1] ?? "";
    expect(horaDelSello, "hora del sello").toMatch(/^\d{2}:\d{2}$/);
    // La marcó ella misma: no dice "por".
    await expect(enElMes).not.toContainText(`por ${dePila(miembroA.nombre)}`);
    await expect(enElMes.getByRole("checkbox")).not.toHaveAccessibleName(/ por /);
  });

  await test.step("3. Al otro miembro ya no le sale en Hoy; en el calendario la ve hecha, con la hora y por quién", async () => {
    await entrarConTotp(nora, miembroB.correo, miembroB.contrasena, miembroB.secreto);
    await expect(nora.getByText("Todo lo de hoy está hecho.")).toBeVisible();
    await expect(filaDeHoy(nora, TITULO)).toHaveCount(0);
    const fila = await filaEnElMes(nora, TITULO);
    await expect(fila).toContainText(EQUIPO_RESPONSABLES);
    // Una sola tarea compartida: hecha también para él, sin haberla tocado.
    const casilla = fila.getByRole("checkbox");
    await expect(casilla).toBeChecked();
    await expect(fila).toContainText(`Hecha ${horaDelSello}`);
    await expect(fila).toContainText(`por ${dePila(miembroA.nombre)}`);
    // El lector oye el nombre completo en el registro de la casilla.
    await expect(casilla).toHaveAccessibleName(new RegExp(`hecha a las ${horaDelSello} por ${miembroA.nombre}`));
  });

  await test.step("4. En las Estadísticas del equipo cuenta una vez en el total y para cada persona del equipo", async () => {
    await jefa.goto("/seguimiento/estadisticas");
    await jefa.getByLabel("Viendo").selectOption({ label: "Todo el equipo" });
    await expect(jefa.getByLabel("Viendo")).toHaveValue(/^equipo:/);
    await expect(charola(jefa).getByText(/^El equipo cumplió el 100\s%/)).toBeVisible();

    // El total del equipo cuenta la fecha una sola vez (no una por persona).
    const porSemana = charola(jefa).getByRole("figure", { name: "Por semana" });
    await porSemana.getByRole("button", { name: "Ver cifras" }).click();
    const total = porSemana.getByRole("region", { name: "Cifras por semana" }).getByRole("row", { name: /^Total/ });
    await expect(total.getByRole("cell")).toHaveText(["1", "0", "1", "0", "0", /^100\s%$/]);

    // Por persona, cuenta para quien la hizo y para quien no la tocó (y para la jefa, que también
    // es del equipo). Columnas: esperadas, omitidas, a tiempo, tarde, sin resolver, cumplimiento.
    const porPersona = charola(jefa).getByRole("figure", { name: "Por persona" });
    await porPersona.getByRole("button", { name: "Ver cifras" }).click();
    const cifras = porPersona.getByRole("region", { name: "Cifras por persona" });
    await expect(cifras).toBeVisible();
    for (const persona of [miembroA, miembroB, jefe]) {
      const fila = cifras.getByRole("row", { name: new RegExp(`^${persona.nombre}`) });
      await expect(fila.getByRole("cell"), `cifras de ${persona.nombre}`).toHaveText(["1", "0", "1", "0", "0", /^100\s%$/]);
    }
  });

  await test.step("5. Los tres cierran sesión", async () => {
    await cerrarSesion(jefa);
    await cerrarSesion(ivan);
    await cerrarSesion(nora);
  });

  await contextoB.close();
  await contextoA.close();
  await contextoJefa.close();
});
