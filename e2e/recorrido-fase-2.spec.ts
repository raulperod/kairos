// El recorrido de punta a punta de la fase 2: una jefa de equipo y su miembro, en un navegador
// real, contra el Worker real con la interfaz compilada y una base nueva. Cubre categorías,
// asignación con subtareas, posponer y omitir con motivo, el calendario (Semana, Mes y Día), la
// edición "desde una fecha en adelante", pausas y eliminar. Las cuentas (equipo, jefa, miembro,
// con su verificación en dos pasos ya activa) las deja listas el arranque (`preparacion.ts`):
// crear cuentas y activar la verificación ya los demuestra el recorrido de la fase 1.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { aCargoSoloDe, cerrarSesion, contextoDe, diaDeLaSemana, entrarConTotp, esperarHoyVacio, type Hallazgos, hoyDelEquipo, patronDeFechaLarga, sumarDias, vigilar } from "./ayudas";
import { type CuentasFase2, EQUIPO_FASE2, VARIABLE_CUENTAS_FASE2 } from "./preparacion";

const CATEGORIA = "Respaldos";
const TITULO = "Verificar respaldos";
const SUBTAREAS = ["Revisar la bitácora", "Confirmar la copia remota"];
const HORA_INICIAL = "09:30";
const HORA_NUEVA = "10:30";
const TITULO_OTRA = "Cerrar bitácora del turno";
const HORA_OTRA = "16:00";
const MOTIVO_POSPONER = "Mantenimiento del servidor de respaldos";
const MOTIVO_OMITIR = "Día inhábil en la sucursal";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

function leerCuentas(): CuentasFase2 {
  const bruto = process.env[VARIABLE_CUENTAS_FASE2];
  if (!bruto) throw new Error("El arranque no dejó las cuentas de la fase 2 en el entorno");
  return JSON.parse(bruto) as CuentasFase2;
}

/** La región de un día (en Mes: la lista del día elegido; en Semana: la columna del día). */
function regionDelDia(pagina: Page, fecha: string): Locator {
  return pagina.getByRole("region", { name: patronDeFechaLarga(fecha) });
}

/** Las filas (tiras) de una lista que son de la actividad `titulo`. */
function filasDe(lista: Locator, titulo: string): Locator {
  return lista.getByRole("listitem").filter({ hasText: titulo });
}

test("la jefa asigna y gestiona actividades y su miembro las lleva en Hoy y en el calendario", async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const { jefe, miembro } = leerCuentas();
  const hoy = hoyDelEquipo();
  const manana = sumarDias(hoy, 1);
  const pasado = sumarDias(hoy, 2);

  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);
  const contextoMiembro = await contextoDe(browser, miembro.correo);
  const mario = await contextoMiembro.newPage();
  vigilar(mario, "miembro", hallazgos);

  let urlDeLaSerieNueva = "";

  await test.step("1. La jefa entra con contraseña y código, y crea una categoría en Administración", async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await esperarHoyVacio(jefa);
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    await expect(jefa.getByRole("heading", { level: 1, name: "Administración" })).toBeVisible();
    // Un jefe solo ve las categorías de su equipo (nada de equipos ni cuentas).
    await expect(jefa.getByRole("heading", { name: `Categorías de ${EQUIPO_FASE2}` })).toBeVisible();
    await expect(jefa.getByRole("region", { name: "Cuentas" })).toHaveCount(0);

    await jefa.getByRole("button", { name: "Nueva categoría" }).click();
    const formulario = jefa.getByRole("form", { name: "Nueva categoría" });
    await formulario.getByLabel("Nombre").fill(CATEGORIA);
    await formulario.getByText("Ocre", { exact: true }).click();
    await expect(formulario.getByRole("radio", { name: "Ocre" })).toBeChecked();
    await formulario.getByRole("button", { name: "Guardar" }).click();
    await expect(formulario).toBeHidden();
    const fila = jefa.getByRole("listitem").filter({ hasText: CATEGORIA });
    await expect(fila).toContainText("Ocre");
  });

  await test.step("2. La jefa asigna a su miembro una actividad diaria con dos subtareas, y otra más sencilla", async () => {
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await expect(jefa.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
    await jefa.getByLabel("Título").fill(TITULO);
    await aCargoSoloDe(jefa, jefe.nombre, miembro.nombre);
    // Las categorías son las del equipo de la jefa (el de quien queda a cargo).
    await expect(jefa.getByLabel("Categoría").getByRole("option", { name: CATEGORIA })).toHaveCount(1);
    await jefa.getByLabel("Categoría").selectOption({ label: CATEGORIA });
    await jefa.getByLabel("Hora (opcional)").fill(HORA_INICIAL);
    await jefa.getByLabel("Duración en minutos (opcional)").fill("45");
    await jefa.getByLabel("Se repite").selectOption({ label: "Cada día" });
    await expect(jefa.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
    for (const [i, texto] of SUBTAREAS.entries()) {
      await jefa.getByRole("button", { name: "Agregar subtarea" }).click();
      await jefa.getByLabel(`Subtarea ${i + 1}`, { exact: true }).fill(texto);
    }
    await jefa.getByRole("button", { name: "Asignar actividad" }).click();
    await expect(jefa.getByText(`Actividad asignada a ${miembro.nombre}`).first()).toBeVisible();

    // La segunda actividad: sola, a otra hora (sirve para probar la pausa).
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await jefa.getByLabel("Título").fill(TITULO_OTRA);
    await aCargoSoloDe(jefa, jefe.nombre, miembro.nombre);
    await jefa.getByLabel("Hora (opcional)").fill(HORA_OTRA);
    await jefa.getByLabel("Se repite").selectOption({ label: "Cada día" });
    await expect(jefa.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
    await jefa.getByRole("button", { name: "Asignar actividad" }).click();
    await expect(jefa.getByText(`Actividad asignada a ${miembro.nombre}`).first()).toBeVisible();
  });

  await test.step("3. El miembro entra, ve lo asignado, marca una subtarea y pospone la de hoy a mañana con motivo", async () => {
    await entrarConTotp(mario, miembro.correo, miembro.contrasena, miembro.secreto);
    const hoyDelMiembro = mario.getByRole("region", { name: /^Hoy/ });
    const fila = filasDe(hoyDelMiembro, TITULO);
    await expect(fila).toBeVisible();
    await expect(fila).toContainText(HORA_INICIAL);
    await expect(fila).toContainText(CATEGORIA);
    await expect(fila.getByRole("img", { name: `Asignada por ${jefe.nombre}` })).toBeVisible();
    await expect(filasDe(hoyDelMiembro, TITULO_OTRA)).toBeVisible();

    await fila.getByRole("button", { name: /^Subtareas: 0 de 2/ }).click();
    await fila.getByRole("list", { name: "Subtareas" }).getByText(SUBTAREAS[0], { exact: true }).click();
    await expect(fila.getByRole("button", { name: /^Subtareas: 1 de 2/ })).toBeVisible();

    await fila.getByRole("button", { name: /^Acciones de «/ }).click();
    await mario.getByRole("menuitem", { name: /^Posponer/ }).click();
    const cuadro = mario.getByRole("dialog", { name: "Posponer" });
    await expect(cuadro.getByLabel("Nueva fecha")).toHaveValue(manana);
    await cuadro.getByLabel("Motivo").fill(MOTIVO_POSPONER);
    await cuadro.getByRole("button", { name: "Posponer", exact: true }).click();
    await expect(cuadro).toBeHidden();
    // Se va de Hoy; la otra sigue.
    await expect(filasDe(hoyDelMiembro, TITULO)).toHaveCount(0);
    await expect(filasDe(hoyDelMiembro, TITULO_OTRA)).toBeVisible();
  });

  await test.step("4. El miembro la ve mañana, pospuesta, en la vista de Semana", async () => {
    await mario.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Calendario" }).click();
    await mario.getByRole("navigation", { name: "Vista del calendario" }).getByRole("link", { name: "Semana" }).click();
    // Si mañana es lunes, cae en la semana que sigue.
    if (diaDeLaSemana(manana) === 1) await mario.getByRole("link", { name: "Semana siguiente" }).click();
    const columna = regionDelDia(mario, manana);
    const mini = columna.getByRole("link", { name: /pospuesta/ });
    await expect(mini).toBeVisible();
    await expect(mini).toHaveAccessibleName(new RegExp(`^${HORA_INICIAL}, ${TITULO}, categoría ${CATEGORIA}, pospuesta, subtareas: 1 de 2$`));
  });

  await test.step("5. La jefa elige a su miembro y ve la pospuesta con su motivo, sin casilla", async () => {
    await jefa.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Hoy" }).click();
    await jefa.getByLabel("Viendo").selectOption({ label: miembro.nombre });
    // Lo de hoy de Mario: solo lo que quedó (la otra), y sin casilla: la jefa no resuelve lo de otros.
    const hoyDeMario = jefa.getByRole("region", { name: /^Hoy/ });
    await expect(filasDe(hoyDeMario, TITULO_OTRA)).toBeVisible();
    await expect(filasDe(hoyDeMario, TITULO)).toHaveCount(0);
    await expect(hoyDeMario.getByRole("checkbox")).toHaveCount(0);

    // Mañana, en el Mes: la pospuesta junto a la que le toca normalmente.
    await jefa.goto(`/calendario?vista=mes&fecha=${manana}`);
    await expect(jefa.getByLabel("Viendo")).toHaveValue(/^persona:/);
    const lista = regionDelDia(jefa, manana);
    const pospuesta = filasDe(lista, TITULO).filter({ hasText: "Pospuesta" });
    await expect(pospuesta).toBeVisible();
    await expect(pospuesta).toContainText(MOTIVO_POSPONER);
    await expect(pospuesta).toContainText(`Solo lectura, a cargo de ${miembro.nombre}`);
    await expect(pospuesta.getByRole("checkbox", { name: /^Subtareas/ })).toHaveCount(0);
    await expect(lista.getByRole("checkbox")).toHaveCount(0);
  });

  await test.step("6. La jefa edita \"desde mañana\" la hora de la actividad", async () => {
    const lista = regionDelDia(jefa, manana);
    const normal = filasDe(lista, TITULO).filter({ hasNotText: "Pospuesta" });
    await normal.getByRole("link", { name: /^Ver detalle/ }).click();
    await expect(jefa.getByRole("heading", { level: 1, name: TITULO })).toBeVisible();
    await jefa.getByRole("link", { name: "Editar", exact: true }).click();

    // Paso 1: qué se cambia (sin opción elegida de antemano) y desde cuándo.
    await expect(jefa.getByRole("heading", { name: "Editar actividad" })).toBeVisible();
    await expect(jefa.getByRole("radio", { name: "Toda la actividad" })).not.toBeChecked();
    await expect(jefa.getByRole("radio", { name: "Desde una fecha en adelante" })).not.toBeChecked();
    // El radio nativo queda bajo su etiqueta (que es lo que se pulsa): se pulsa la etiqueta.
    await jefa.getByText("Desde una fecha en adelante", { exact: true }).click();
    await expect(jefa.getByRole("radio", { name: "Desde una fecha en adelante" })).toBeChecked();
    await expect(jefa.getByLabel("Desde", { exact: true })).toHaveValue(manana);
    await jefa.getByRole("button", { name: "Continuar" }).click();

    // Paso 2: solo lo que cambia desde esa fecha.
    await expect(jefa.getByText("Desde una fecha en adelante", { exact: true })).toBeVisible();
    await jefa.getByLabel("Hora (opcional)").fill(HORA_NUEVA);
    await jefa.getByRole("button", { name: "Guardar cambios" }).click();

    // Vuelve al detalle de la serie nueva (la de mañana en adelante).
    await expect(jefa.getByText(/Cambios guardados desde el/).first()).toBeVisible();
    await expect(jefa.getByRole("heading", { level: 1, name: TITULO })).toBeVisible();
    await expect(jefa.getByText(new RegExp(`a las ${HORA_NUEVA}`)).first()).toBeVisible();
    urlDeLaSerieNueva = jefa.url();
  });

  await test.step("7. El miembro ve la hora nueva mañana y omite esa fecha con motivo", async () => {
    await mario.goto(`/calendario?vista=mes&fecha=${manana}`);
    const lista = regionDelDia(mario, manana);
    // La pospuesta de hoy sigue ahí, a su hora de siempre; la de mañana ya va a la hora nueva.
    await expect(filasDe(lista, TITULO).filter({ hasText: "Pospuesta" })).toContainText(HORA_INICIAL);
    const nueva = filasDe(lista, TITULO).filter({ hasText: HORA_NUEVA });
    await expect(nueva).toBeVisible();
    await expect(filasDe(lista, TITULO).filter({ hasText: HORA_INICIAL }).filter({ hasNotText: "Pospuesta" })).toHaveCount(0);

    await nueva.getByRole("button", { name: /^Acciones de «/ }).click();
    await mario.getByRole("menuitem", { name: /^Omitir/ }).click();
    const cuadro = mario.getByRole("dialog", { name: "Omitir esta fecha" });
    await cuadro.getByLabel("Motivo").fill(MOTIVO_OMITIR);
    await cuadro.getByRole("button", { name: "Omitir", exact: true }).click();
    await expect(cuadro).toBeHidden();
    await expect(nueva).toContainText("Omitida");
    await expect(nueva).toContainText(MOTIVO_OMITIR);
  });

  await test.step("8. La jefa programa una pausa, la quita (con confirmación) y pausa la otra actividad desde su detalle de hoy", async () => {
    await jefa.goto("/");
    const hoyDeMario = jefa.getByRole("region", { name: /^Hoy/ });
    // "Ver detalle" abre el detalle en la fecha de hoy (?fecha=), con la ocurrencia de hoy.
    await filasDe(hoyDeMario, TITULO_OTRA).getByRole("link", { name: /^Ver detalle/ }).click();
    await expect(jefa).toHaveURL(new RegExp(`\\?fecha=${hoy}$`));
    await expect(jefa.getByRole("heading", { level: 1, name: TITULO_OTRA })).toBeVisible();
    await expect(jefa.getByRole("heading", { level: 2, name: /^Hoy, / })).toBeVisible();
    const pausas = jefa.getByRole("region", { name: "Pausas" });
    await expect(pausas).toContainText("No tiene pausas.");

    // Una pausa programada para dentro de diez días...
    await pausas.getByRole("button", { name: "Pausar" }).click();
    let cuadro = jefa.getByRole("dialog", { name: "Pausar la actividad" });
    await cuadro.getByLabel("Desde").fill(sumarDias(hoy, 10));
    await cuadro.getByLabel("Hasta (opcional)").fill(sumarDias(hoy, 12));
    await cuadro.getByRole("button", { name: "Pausar", exact: true }).click();
    await expect(cuadro).toBeHidden();
    const programada = pausas.getByRole("listitem").filter({ hasText: "Programada" });
    await expect(programada).toBeVisible();
    // ...que se quita, pero antes pide confirmación (cancelar no la quita).
    await programada.getByRole("button", { name: "Quitar" }).click();
    const confirmacion = jefa.getByRole("alertdialog", { name: /^¿Quitar la pausa/ });
    await confirmacion.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirmacion).toBeHidden();
    await expect(programada).toBeVisible();
    await programada.getByRole("button", { name: "Quitar" }).click();
    await jefa.getByRole("alertdialog", { name: /^¿Quitar la pausa/ }).getByRole("button", { name: "Quitar pausa" }).click();
    await expect(pausas).toContainText("No tiene pausas.");

    // La pausa de verdad: desde hoy y sin fin. El día abierto se queda sin nada, pero el detalle
    // sigue a la vista, con la pausa vigente, "Reanudar" y una nota en lugar de las acciones de hoy.
    await pausas.getByRole("button", { name: "Pausar" }).click();
    cuadro = jefa.getByRole("dialog", { name: "Pausar la actividad" });
    await expect(cuadro.getByLabel("Desde")).toHaveValue(hoy);
    await cuadro.getByRole("button", { name: "Pausar", exact: true }).click();
    await expect(cuadro).toBeHidden();
    await expect(jefa.getByRole("heading", { level: 1, name: TITULO_OTRA })).toBeVisible();
    await expect(pausas.getByRole("listitem").filter({ hasText: "Vigente" })).toBeVisible();
    await expect(pausas.getByRole("button", { name: "Reanudar" })).toBeVisible();
    const dia = jefa.getByRole("region", { name: /^Hoy, / });
    await expect(dia.getByText("Nada para este día")).toBeVisible();
    // La fecha en palabras de la pestaña es la de hoy.
    expect((await dia.getByRole("heading", { level: 2 }).textContent())?.trim()).toMatch(patronDeFechaLarga(hoy));
    await expect(jefa.getByText("No se encontró la actividad")).toHaveCount(0);
  });

  await test.step("9. Hoy del miembro queda sin la actividad pausada", async () => {
    await mario.goto("/");
    await esperarHoyVacio(mario);
  });

  await test.step("10. La jefa elimina la actividad de mañana en adelante (con confirmación)", async () => {
    await jefa.goto(urlDeLaSerieNueva);
    await expect(jefa.getByRole("heading", { level: 1, name: TITULO })).toBeVisible();
    await jefa.getByRole("button", { name: "Eliminar" }).click();
    const confirmacion = jefa.getByRole("alertdialog", { name: "¿Eliminar la actividad?" });
    // Ya tiene una fecha omitida: se conserva su historial.
    await expect(confirmacion).toContainText("ya tiene historial");
    await confirmacion.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirmacion).toBeHidden();
    await jefa.getByRole("button", { name: "Eliminar" }).click();
    await jefa.getByRole("alertdialog", { name: "¿Eliminar la actividad?" }).getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(jefa).toHaveURL(/\/$/);
    await expect(jefa.getByText("Actividad eliminada").first()).toBeVisible();
  });

  await test.step("11. El calendario del miembro conserva lo ya resuelto y no trae lo eliminado ni lo pausado", async () => {
    await mario.goto(`/calendario?vista=dia&fecha=${manana}`);
    const agenda = mario.getByRole("list", { name: "Por hora" });
    // La fecha omitida de la serie eliminada se conserva...
    await expect(agenda.getByRole("link", { name: new RegExp(`^Omitida: ${TITULO}, de ${HORA_NUEVA} a `) })).toBeVisible();
    // ...igual que la pospuesta de hoy (de la serie anterior, que no se eliminó).
    await expect(agenda.getByRole("link", { name: new RegExp(`^Pospuesta: ${TITULO}, de ${HORA_INICIAL} a `) })).toBeVisible();
    // Nada más: ni lo eliminado de mañana en adelante ni lo pausado.
    await expect(agenda.getByRole("link")).toHaveCount(2);
    await mario.goto(`/calendario?vista=dia&fecha=${pasado}`);
    await expect(mario.getByText("Nada para este día")).toBeVisible();
  });

  await test.step("12. Ambos cierran sesión", async () => {
    await cerrarSesion(jefa);
    await cerrarSesion(mario);
  });

  await contextoJefa.close();
  await contextoMiembro.close();
});
