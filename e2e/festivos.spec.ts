// El recorrido de festivos: la administradora tiene una actividad diaria y una mensual cuyo día
// fijo es un día hábil próximo, agrega ese día como festivo desde Administración y en la Semana
// comprueba que la diaria no sale ese día, la mensual pasa al día siguiente con "Pasó del…" y el
// encabezado del día lleva el nombre del festivo. Usa a la administradora del recorrido de
// ausencias (sin equipo). La lista de festivos es de toda la base, así que al terminar, también si
// falla, quita el festivo y borra las dos actividades.
import { expect, type Page, test } from "@playwright/test";
import { contextoDe, diaDeLaSemana, entrarConTotp, type Hallazgos, hoyDelEquipo, patronDeFechaLarga, sumarDias, vigilar } from "./ayudas";
import { BASE, type CuentasAusencias, VARIABLE_CUENTAS_AUSENCIAS } from "./preparacion";

const TITULO_DIARIA = "Revisar el buzón (festivos)";
const TITULO_MENSUAL = "Enviar el informe mensual (festivos)";
const FESTIVO = "Aniversario de la oficina";

/**
 * El primer día después de `hoy` que sirve de festivo sin que la prueba dependa de cuándo corre:
 * de lunes a jueves (el día hábil siguiente es mañana y cae en la misma Semana) y no después del
 * 27 (todos los meses lo tienen y el siguiente sigue en el mismo mes).
 */
function diaDelFestivo(hoy: string): string {
  let fecha = sumarDias(hoy, 1);
  while (diaDeLaSemana(fecha) < 1 || diaDeLaSemana(fecha) > 4 || Number(fecha.slice(8)) > 27) fecha = sumarDias(fecha, 1);
  return fecha;
}

/** Lo que hay que deshacer: la página con la sesión abierta, el festivo y las actividades. */
let porLimpiar: { pagina: Page; festivo: string; series: number[] } | undefined;

test.afterEach(async () => {
  if (!porLimpiar) return;
  const { pagina, festivo, series } = porLimpiar;
  porLimpiar = undefined;
  const opciones = { headers: { Origin: BASE } };
  // `soft`: un fallo no detiene lo demás por limpiar, y la prueba falla al final.
  // 404: la prueba falló antes de agregarlo.
  const quitado = await pagina.request.delete(`/api/administracion/festivos/${festivo}`, opciones);
  expect.soft([200, 404], "quitar el festivo del recorrido").toContain(quitado.status());
  for (const id of series) {
    const borrada = await pagina.request.delete(`/api/series/${id}?definitivo=1`, opciones);
    expect.soft(borrada.status(), `borrar la actividad ${id} del recorrido`).toBe(200);
  }
});

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

/** El día `fecha` en la vista de Semana. */
function diaDeLaVista(pagina: Page, fecha: string) {
  return pagina.getByRole("region", { name: patronDeFechaLarga(fecha) });
}

test("la administración agrega un festivo y las actividades lo respetan", async ({ browser }) => {
  const { admin } = JSON.parse(process.env[VARIABLE_CUENTAS_AUSENCIAS] ?? "{}") as CuentasAusencias;
  const contexto = await contextoDe(browser, admin.correo);
  const pagina = await contexto.newPage();
  vigilar(pagina, "administradora", hallazgos);

  const hoy = hoyDelEquipo();
  const festivo = diaDelFestivo(hoy);
  const siguiente = sumarDias(festivo, 1);
  const semana = `/calendario?vista=semana&fecha=${festivo}`;
  const original = new Date(`${festivo}T00:00:00Z`);
  const mes = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(original);
  const paso = `Pasó del ${original.getUTCDate()} de ${mes} por ${FESTIVO}`;

  await test.step("1. Entra y crea por la API una diaria y una mensual cuyo día es el del futuro festivo", async () => {
    await entrarConTotp(pagina, admin.correo, admin.contrasena, admin.secreto);
    await expect(pagina.getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
    porLimpiar = { pagina, festivo, series: [] };
    // Sin `si_no_habil`: se prueban los valores por omisión (saltar y siguiente).
    for (const data of [
      { titulo: TITULO_DIARIA, regla_tipo: "diaria", regla_intervalo: 1 },
      { titulo: TITULO_MENSUAL, regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: original.getUTCDate() },
    ]) {
      const creada = await pagina.request.post("/api/series", { headers: { Origin: BASE }, data: { ...data, fecha_inicio: hoy, arrastrar: true } });
      expect(creada.status()).toBe(201);
      porLimpiar.series.push(((await creada.json()) as { id: number }).id);
    }

    await pagina.goto(semana);
    await expect(diaDeLaVista(pagina, festivo).getByText(TITULO_DIARIA)).toBeVisible();
    await expect(diaDeLaVista(pagina, festivo).getByText(TITULO_MENSUAL)).toBeVisible();
  });

  await test.step("2. Agrega ese día como festivo desde Administración", async () => {
    await pagina.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    const seccion = pagina.getByRole("region", { name: "Festivos", exact: true });
    const formulario = seccion.getByRole("form", { name: "Nuevo festivo" });
    await formulario.getByLabel("Fecha", { exact: true }).fill(festivo);
    await formulario.getByLabel("Nombre del festivo").fill(FESTIVO);
    await formulario.getByRole("button", { name: "Agregar festivo" }).click();
    await expect(seccion.getByRole("list", { name: "Próximos" }).getByRole("listitem").filter({ hasText: FESTIVO })).toHaveCount(1);
  });

  await test.step("3. En la Semana, la diaria no sale en el festivo y la mensual pasa al día siguiente", async () => {
    await pagina.goto(semana);
    const elFestivo = diaDeLaVista(pagina, festivo);
    const elSiguiente = diaDeLaVista(pagina, siguiente);
    await expect(elFestivo.getByRole("heading")).toContainText(FESTIVO);
    await expect(elFestivo.getByRole("heading", { name: new RegExp(`festivo: ${FESTIVO}`) })).toBeVisible();

    const mensual = elSiguiente.getByRole("link").filter({ hasText: TITULO_MENSUAL });
    await expect(mensual).toContainText(paso);
    await expect(elSiguiente.getByText(TITULO_DIARIA)).toBeVisible();
    await expect(elFestivo.getByText(TITULO_DIARIA)).toHaveCount(0);
    await expect(elFestivo.getByText(TITULO_MENSUAL)).toHaveCount(0);
  });
});
