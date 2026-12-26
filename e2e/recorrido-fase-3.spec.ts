// El recorrido de punta a punta de la fase 3: una miembro, su jefa y la administradora, en un
// navegador real, contra el Worker real con la interfaz compilada y una base nueva. Cubre el
// historial con búsqueda y filtros, las estadísticas con sus tablas, las descargas de Excel y
// PDF (también de un periodo sin nada), el alcance de equipo, la bitácora y la barra a 320 px.
// Las cuentas (equipo, jefa, miembro y una administradora, con su verificación en dos pasos ya
// activa) las deja listas el arranque (`preparacion.ts`), como en el recorrido de la fase 2.
import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { cerrarSesion, contextoDe, entrarConTotp, esperarHoyVacio, type Hallazgos, hoyDelEquipo, sumarDias, vigilar } from "./ayudas";
import { BASE, type CuentasFase3, VARIABLE_CUENTAS_FASE3 } from "./preparacion";

/** Con acento: la búsqueda "revision" debe encontrarla. */
const TITULO_HECHA = "Revisión de cámaras";
/** El comentario lleva "%": buscar ese símbolo la encuentra a ella y a nada más. */
const COMENTARIO = "Grabación al 100 % en las cuatro cámaras";
const TITULO_OMITIDA = "Limpieza del cuarto de servidores";
/** Semanal de todos los días que arrastra y empezó hace 5 días: una sola fila con su atraso. */
const TITULO_ATRASADA = "Conciliar caja chica";
/** Diaria que NO arrastra: sus fechas pasadas sin hacer no están en ninguna racha, son "Sin resolver". */
const TITULO_SIN_ARRASTRE = "Archivar recibos del turno";
/** Categoría que la jefa crea para que la bitácora la nombre entre « ». */
const NOMBRE_CATEGORIA = "Redes";
const MOTIVO_OMITIR = "Sin acceso al cuarto por obra";
/** Un periodo de hace un año, antes de que existieran las cuentas: no hay nada en él. */
const PERIODO_VACIO = { desde: "2025-11-01", hasta: "2025-11-30" };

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

/** La fila de una actividad en Hoy. */
function filaDeHoy(pagina: Page, titulo: string): Locator {
  return pagina.getByRole("region", { name: /^Hoy/ }).getByRole("listitem").filter({ hasText: titulo });
}

/** La charola de la pestaña de Seguimiento (historial o estadísticas). */
function charola(pagina: Page): Locator {
  return pagina.getByTestId("seg-charola");
}

/** Los títulos (enlaces) de las filas del historial. */
function titulosDelHistorial(pagina: Page): Locator {
  return charola(pagina).locator(".hist__titulo");
}

/** Crea para sí una actividad diaria y vuelve a Hoy. */
async function crearDiaria(pagina: Page, titulo: string): Promise<void> {
  await pagina.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
  await expect(pagina.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
  await pagina.getByLabel("Título").fill(titulo);
  await pagina.getByLabel("Se repite").selectOption({ label: "Cada día" });
  await expect(pagina.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
  await pagina.getByRole("button", { name: "Guardar actividad" }).click();
  await expect(pagina).toHaveURL(/\/$/);
  await expect(filaDeHoy(pagina, titulo)).toBeVisible();
}

/** Escribe en "Buscar" y espera a que el texto llegue a la URL (tras la espera de 300 ms). */
async function buscar(pagina: Page, texto: string): Promise<void> {
  await pagina.getByRole("searchbox", { name: "Buscar" }).fill(texto);
  await expect(pagina).toHaveURL(new RegExp(`[?&]texto=${encodeURIComponent(texto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(&|$)`));
}

/** Pulsa "Descargar Excel" o "Descargar PDF" y devuelve el nombre y los primeros bytes del archivo. */
async function descargar(pagina: Page, formato: "Excel" | "PDF"): Promise<{ nombre: string; inicio: string; tamano: number }> {
  const [descarga] = await Promise.all([pagina.waitForEvent("download"), pagina.getByRole("button", { name: `Descargar ${formato}` }).click()]);
  const ruta = await descarga.path();
  const bytes = readFileSync(ruta);
  await expect(pagina.getByRole("status").filter({ hasText: `${formato} listo:` })).toHaveCount(1);
  return { nombre: descarga.suggestedFilename(), inicio: bytes.subarray(0, 4).toString("latin1"), tamano: bytes.length };
}

/** Lo ancho del documento contra lo que se ve: sin desborde horizontal, el primero no pasa del segundo. */
async function anchos(pagina: Page): Promise<{ documento: number; visible: number }> {
  return pagina.evaluate(() => ({
    documento: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    visible: document.documentElement.clientWidth,
  }));
}

async function sinDesborde(pagina: Page, donde: string): Promise<void> {
  const { documento, visible } = await anchos(pagina);
  expect(documento, `desborde horizontal en ${donde} (${documento} px de documento en ${visible} px)`).toBeLessThanOrEqual(visible);
}

test("la miembro busca, mide y descarga su seguimiento; la jefa ve al equipo y la administración la bitácora", async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const { admin, jefe, miembro } = leerCuentas();

  const contextoMiembro = await contextoDe(browser, miembro.correo);
  const lucia = await contextoMiembro.newPage();
  vigilar(lucia, "miembro", hallazgos);
  const contextoJefa = await contextoDe(browser, jefe.correo);
  const jefa = await contextoJefa.newPage();
  vigilar(jefa, "jefa", hallazgos);
  const contextoAdmin = await contextoDe(browser, admin.correo);
  const adriana = await contextoAdmin.newPage();
  vigilar(adriana, "administradora", hallazgos);

  await test.step("1. La miembro crea dos actividades diarias, completa una con comentario y omite la otra", async () => {
    await entrarConTotp(lucia, miembro.correo, miembro.contrasena, miembro.secreto);
    await esperarHoyVacio(lucia);
    await crearDiaria(lucia, TITULO_HECHA);
    await crearDiaria(lucia, TITULO_OMITIDA);

    const hecha = filaDeHoy(lucia, TITULO_HECHA);
    // La etiqueta de 44 px que envuelve a la casilla (ver `alternar` en recorrido.spec.ts).
    await hecha.locator("label.casilla").click();
    await expect(hecha.getByRole("checkbox")).toBeChecked();
    await expect(hecha).toContainText(/Hecha\s+\d{2}:\d{2}/);
    // La oferta de evidencia llega plegada en una línea: se toca para escribir.
    await hecha.getByRole("button", { name: "Agregar comentario" }).click();
    await hecha.getByLabel("Comentario de evidencia (opcional)").fill(COMENTARIO);
    await hecha.getByRole("button", { name: "Guardar comentario" }).click();
    await expect(hecha).toContainText(COMENTARIO);

    const omitida = filaDeHoy(lucia, TITULO_OMITIDA);
    await omitida.getByRole("button", { name: /^Acciones de «/ }).click();
    await lucia.getByRole("menuitem", { name: /^Omitir/ }).click();
    const cuadro = lucia.getByRole("dialog", { name: "Omitir esta fecha" });
    await cuadro.getByLabel("Motivo").fill(MOTIVO_OMITIR);
    await cuadro.getByRole("button", { name: "Omitir", exact: true }).click();
    await expect(cuadro).toBeHidden();
    await expect(omitida).toContainText("Omitida");
  });

  await test.step("2. En el Historial busca \"revision\" (sin acento) y la encuentra", async () => {
    await lucia.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Seguimiento" }).click();
    await expect(lucia.getByRole("heading", { level: 1, name: "Seguimiento" })).toBeVisible();
    await expect(titulosDelHistorial(lucia)).toHaveCount(2);

    await buscar(lucia, "revision");
    await expect(titulosDelHistorial(lucia)).toHaveCount(1);
    await expect(titulosDelHistorial(lucia)).toHaveText(TITULO_HECHA);
    // Lo encontrado va resaltado, con su acento original.
    await expect(charola(lucia).locator("mark").first()).toHaveText("Revisión");
    await expect(charola(lucia)).toContainText(COMENTARIO);
  });

  await test.step("3. \"%\" y \"_\" se buscan como texto: no encuentran todo", async () => {
    // Antes, las dos filas: la búsqueda anterior ya dejaba una, y contar sin esperar pasaría
    // con ese resultado viejo aunque "%" fuera comodín.
    await lucia.getByRole("searchbox", { name: "Buscar" }).fill("");
    await expect(lucia).not.toHaveURL(/[?&]texto=/);
    await expect(titulosDelHistorial(lucia)).toHaveCount(2);
    // "%" solo está en el comentario de la completada. Se cuenta con la respuesta de esa búsqueda.
    const respuestaPorcentaje = lucia.waitForResponse((r) => r.url().includes("/api/busqueda") && /[?&]texto=%25(&|$)/.test(r.url()) && r.ok());
    await buscar(lucia, "%");
    await respuestaPorcentaje;
    await expect(titulosDelHistorial(lucia)).toHaveCount(1);
    await expect(titulosDelHistorial(lucia)).toHaveText(TITULO_HECHA);
    // "_" no está en ningún texto: nada coincide (como comodín de LIKE coincidiría con todo).
    await buscar(lucia, "_");
    await expect(charola(lucia).getByText("Nada coincide con «_»")).toBeVisible();
    await expect(titulosDelHistorial(lucia)).toHaveCount(0);
    await lucia.getByRole("searchbox", { name: "Buscar" }).fill("");
    await expect(lucia).not.toHaveURL(/[?&]texto=/);
    await expect(titulosDelHistorial(lucia)).toHaveCount(2);
  });

  await test.step("4. Filtra \"Omitida\" y queda solo la omitida, con su motivo", async () => {
    await lucia.getByLabel("Estado").selectOption({ label: "Omitida" });
    await expect(lucia).toHaveURL(/[?&]estado=omitida(&|$)/);
    await expect(titulosDelHistorial(lucia)).toHaveCount(1);
    await expect(titulosDelHistorial(lucia)).toHaveText(TITULO_OMITIDA);
    await expect(charola(lucia)).toContainText(MOTIVO_OMITIR);
    await lucia.getByLabel("Estado").selectOption({ label: "Todos" });
    await expect(titulosDelHistorial(lucia)).toHaveCount(2);
  });

  await test.step("5. En Estadísticas ve su porcentaje y la tabla de cifras de la gráfica", async () => {
    await lucia.getByRole("navigation", { name: "Seguimiento" }).getByRole("link", { name: "Estadísticas" }).click();
    await expect(lucia).toHaveURL(/\/seguimiento\/estadisticas/);
    // Una completada y una omitida (que no cuenta): el 100 %.
    await expect(charola(lucia).getByText(/^Cumpliste el 100\s%: completaste 1 de 1 fecha, ninguna tarde\.$/)).toBeVisible();
    await expect(charola(lucia)).toContainText(/1 se omitió y no cuenta/);

    const porSemana = charola(lucia).getByRole("figure", { name: "Por semana" });
    const cifras = porSemana.getByRole("region", { name: "Cifras por semana" });
    // La tabla siempre está en el documento (para lector de pantalla); "Ver cifras" la muestra.
    const boton = porSemana.getByRole("button", { name: "Ver cifras" });
    await expect(boton).toHaveAttribute("aria-expanded", "false");
    await boton.click();
    await expect(porSemana.getByRole("button", { name: "Ocultar cifras" })).toHaveAttribute("aria-expanded", "true");
    expect((await cifras.boundingBox())?.height ?? 0, "la tabla de cifras se ve (no es el recorte de 1 px)").toBeGreaterThan(40);
    const total = cifras.getByRole("row", { name: /^Total/ });
    await expect(total.getByRole("cell")).toHaveText(["2", "1", "1", "0", "0", /^100\s%$/]);
  });

  await test.step("6. Descarga el Excel y el PDF de lo que ve", async () => {
    const excel = await descargar(lucia, "Excel");
    expect(excel.inicio.slice(0, 2), `el Excel (${excel.nombre}) empieza con PK`).toBe("PK");
    expect(excel.nombre).toMatch(/\.xlsx$/);
    const pdf = await descargar(lucia, "PDF");
    expect(pdf.inicio, `el PDF (${pdf.nombre}) empieza con %PDF`).toBe("%PDF");
    expect(pdf.nombre).toMatch(/\.pdf$/);
  });

  await test.step("7. Un periodo sin actividades: \"Sin datos\" (ni 0 % ni NaN), y el Excel y el PDF se generan igual", async () => {
    await lucia.goto(`/seguimiento/estadisticas?desde=${PERIODO_VACIO.desde}&hasta=${PERIODO_VACIO.hasta}`);
    await expect(charola(lucia).getByText(/^Sin datos: en este periodo no te tocó nada todavía\.$/)).toBeVisible();
    const porSemana = charola(lucia).getByRole("figure", { name: "Por semana" });
    await porSemana.getByRole("button", { name: "Ver cifras" }).click();
    await expect(porSemana.getByRole("region", { name: "Cifras por semana" })).toBeVisible();
    const texto = (await charola(lucia).innerText()).replace(/ /g, " ");
    expect(texto, "el periodo vacío no muestra NaN").not.toMatch(/NaN|undefined|Infinity/);
    expect(texto, "el periodo vacío no muestra 0 %").not.toMatch(/(^|[^\d])0 %/);
    await expect(porSemana.getByRole("row", { name: /^Total/ }).getByRole("cell").last()).toHaveText("Sin datos");

    const excel = await descargar(lucia, "Excel");
    expect(excel.inicio.slice(0, 2), `el Excel vacío (${excel.nombre}) empieza con PK`).toBe("PK");
    const pdf = await descargar(lucia, "PDF");
    expect(pdf.inicio, `el PDF vacío (${pdf.nombre}) empieza con %PDF`).toBe("%PDF");
    // Sin error junto a los botones.
    await expect(lucia.getByText(/^No se generó el/)).toHaveCount(0);
  });

  await test.step("8. La jefa elige a todo el equipo y ve a la miembro en \"Por persona\"", async () => {
    await entrarConTotp(jefa, jefe.correo, jefe.contrasena, jefe.secreto);
    await esperarHoyVacio(jefa);
    await jefa.goto("/seguimiento/estadisticas");
    await jefa.getByLabel("Viendo").selectOption({ label: "Todo el equipo" });
    await expect(jefa.getByLabel("Viendo")).toHaveValue(/^equipo:/);
    await expect(charola(jefa).getByText(/^El equipo cumplió el 100\s%/)).toBeVisible();

    const porPersona = charola(jefa).getByRole("figure", { name: "Por persona" });
    await porPersona.getByRole("button", { name: "Ver cifras" }).click();
    const cifras = porPersona.getByRole("region", { name: "Cifras por persona" });
    await expect(cifras).toBeVisible();
    const fila = cifras.getByRole("row", { name: new RegExp(`^${miembro.nombre}`) });
    await expect(fila.getByRole("cell")).toHaveText(["2", "1", "1", "0", "0", /^100\s%$/]);
  });

  await test.step("9. La administradora abre la bitácora: ve \"completó\" de la miembro y el inicio de sesión de la jefa, con los nombres entre « »", async () => {
    // La jefa (ya con sesión desde el paso 8) crea una categoría de su equipo: es lo que la bitácora debe nombrar.
    const categoria = await jefa.request.post("/api/categorias", { headers: { Origin: BASE }, data: { nombre: NOMBRE_CATEGORIA, color: "azul" } });
    expect(categoria.status()).toBe(201);

    await entrarConTotp(adriana, admin.correo, admin.contrasena, admin.secreto);
    await esperarHoyVacio(adriana);
    await adriana.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Administración" }).click();
    await adriana.getByRole("link", { name: "Bitácora", exact: true }).click();
    await expect(adriana.getByRole("heading", { level: 1, name: "Bitácora" })).toBeVisible();
    const entradas = adriana.locator(".bita-entradas").getByRole("listitem");
    await expect(entradas.filter({ hasText: new RegExp(`${miembro.nombre} completó «${TITULO_HECHA}» del \\d+ \\S+\\.`) })).toHaveCount(1);
    await expect(entradas.filter({ hasText: new RegExp(`${miembro.nombre} omitió «${TITULO_OMITIDA}» del `) })).toHaveCount(1);
    // La de la interfaz, con código (la del arranque, por la API, fue antes de activar la verificación).
    const inicioJefa = entradas.filter({ hasText: `${jefe.nombre} inició sesión.` }).filter({ hasText: "Con el código de verificación." }).first();
    await expect(inicioJefa).toBeVisible();

    // La categoría con su nombre y el del equipo, no con números.
    const deCategoria = entradas.filter({ hasText: new RegExp(`${jefe.nombre} creó la categoría «${NOMBRE_CATEGORIA}» del equipo «[^»]+»\\.`) });
    await expect(deCategoria).toHaveCount(1);
    await expect(deCategoria).not.toContainText("n.º");

    // "Solo cambios": se marca, esconde las sesiones y deja los cambios.
    const soloCambios = adriana.getByRole("button", { name: "Solo cambios" });
    await expect(soloCambios).toHaveAttribute("aria-pressed", "false");
    await expect(soloCambios).toHaveAccessibleDescription("Todo menos sesiones, consultas y respaldos");
    await soloCambios.click();
    await expect(soloCambios).toHaveAttribute("aria-pressed", "true");
    await expect(adriana).toHaveURL(/[?&]grupo=cambios(&|$)/);
    // Primero lo que debe quedar (así no se cuenta una lista a medio cargar) y luego lo que debe faltar.
    await expect(deCategoria).toHaveCount(1);
    await expect(entradas.filter({ hasText: `${miembro.nombre} completó «${TITULO_HECHA}»` })).toHaveCount(1);
    await expect(entradas.filter({ hasText: "inició sesión" })).toHaveCount(0);

    // Otro toque lo apaga y las sesiones vuelven.
    await soloCambios.click();
    await expect(soloCambios).toHaveAttribute("aria-pressed", "false");
    await expect(inicioJefa).toBeVisible();
  });

  await test.step("10. A 320 px: Historial, Estadísticas y Bitácora sin desborde, y \"Admin.\" pasa de la barra a Cuenta", async () => {
    const barra = adriana.getByRole("navigation", { name: "Principal" });
    // Desde 336 px, "Admin." cabe en la barra y Cuenta no repite el enlace.
    await adriana.setViewportSize({ width: 336, height: 800 });
    await adriana.goto("/cuenta");
    await expect(adriana.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    await expect(barra.getByRole("link", { name: "Administración" })).toBeVisible();
    await expect(adriana.getByRole("main").getByRole("link", { name: "Administración" })).toBeHidden();

    // Por debajo de 336 px sale de la barra y la administración se abre desde Cuenta.
    await adriana.setViewportSize({ width: 320, height: 800 });
    await expect(barra.getByRole("link", { name: "Administración" })).toBeHidden();
    await expect(barra.getByRole("link", { name: "Seguimiento" })).toBeVisible();
    await expect(barra.getByRole("link", { name: "Cuenta" })).toBeVisible();
    const enCuenta = adriana.getByRole("main").getByRole("link", { name: "Administración" });
    await expect(enCuenta).toBeVisible();
    await sinDesborde(adriana, "Cuenta");
    await enCuenta.click();
    await expect(adriana.getByRole("heading", { level: 1, name: "Administración" })).toBeVisible();

    // Historial y Estadísticas con datos: los de la miembro.
    await adriana.goto("/seguimiento");
    await adriana.getByLabel("Viendo").selectOption({ label: miembro.nombre });
    await expect(titulosDelHistorial(adriana)).toHaveCount(2);
    await sinDesborde(adriana, "Historial");
    await adriana.getByRole("navigation", { name: "Seguimiento" }).getByRole("link", { name: "Estadísticas" }).click();
    await expect(charola(adriana).getByText(/^Lucía Miembro cumplió el 100\s%/)).toBeVisible();
    const porSemana = charola(adriana).getByRole("figure", { name: "Por semana" });
    await expect(porSemana.locator("canvas")).toBeVisible();
    await porSemana.getByRole("button", { name: "Ver cifras" }).click();
    await expect(porSemana.getByRole("region", { name: "Cifras por semana" })).toBeVisible();
    await sinDesborde(adriana, "Estadísticas");

    await adriana.goto("/administracion/bitacora");
    await expect(adriana.locator(".bita-entradas").getByRole("listitem").first()).toBeVisible();
    await sinDesborde(adriana, "Bitácora");
  });

  await test.step("10b. Una serie que arrastra y lleva 5 fechas sin hacer es una sola fila en Hoy, y al marcar la de hoy desaparece el atraso", async () => {
    await lucia.setViewportSize({ width: 1280, height: 720 });
    const hoy = hoyDelEquipo();
    // Por la API con la sesión de la miembro: es más directo que el formulario para un inicio pasado.
    const creada = await lucia.request.post("/api/series", {
      headers: { Origin: BASE },
      data: { titulo: TITULO_ATRASADA, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 127, fecha_inicio: sumarDias(hoy, -5), arrastrar: true },
    });
    expect(creada.status()).toBe(201);

    await lucia.goto("/");
    // Toca hoy: es una sola fila en toda la pantalla, y está en "Hoy", no en "Atrasadas".
    const filas = lucia.getByRole("listitem").filter({ hasText: TITULO_ATRASADA });
    await expect(filas).toHaveCount(1);
    const fila = filaDeHoy(lucia, TITULO_ATRASADA);
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText(/Atrasada desde .*5 fechas sin hacer/);

    await fila.locator("label.casilla").click();
    await expect(fila.getByRole("checkbox")).toBeChecked();
    await expect(fila).not.toContainText("sin hacer");
    await expect(fila).not.toContainText("Atrasada desde");
  });

  await test.step("10c. En el Calendario, una serie que no arrastra dice \"Sin resolver\" en una fecha pasada, y nada dice \"Atrasada\"", async () => {
    const hoy = hoyDelEquipo();
    const pasada = sumarDias(hoy, -3);
    const creada = await lucia.request.post("/api/series", {
      headers: { Origin: BASE },
      data: { titulo: TITULO_SIN_ARRASTRE, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: pasada, arrastrar: false },
    });
    expect(creada.status()).toBe(201);

    await lucia.goto(`/calendario?vista=dia&fecha=${pasada}`);
    const sinHora = lucia.getByRole("region", { name: /^Sin hora/ });
    const fila = sinHora.getByRole("listitem").filter({ hasText: TITULO_SIN_ARRASTRE });
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText("Sin resolver");
    await expect(fila).not.toContainText("Atrasada");
    // La serie que arrastra, con la de hoy ya hecha (paso 10b), tampoco está en una racha: también "Sin resolver".
    const filaDeLaRacha = sinHora.getByRole("listitem").filter({ hasText: TITULO_ATRASADA });
    await expect(filaDeLaRacha).toHaveCount(1);
    await expect(filaDeLaRacha).toContainText("Sin resolver");
    // Ninguna fila de ese día, de ninguna serie, dice "Atrasada".
    await expect(sinHora.getByText("Atrasada")).toHaveCount(0);
  });

  await test.step("11. Las tres cierran sesión", async () => {
    await adriana.setViewportSize({ width: 1280, height: 720 });
    await cerrarSesion(adriana);
    await cerrarSesion(jefa);
    await cerrarSesion(lucia);
  });

  await contextoMiembro.close();
  await contextoJefa.close();
  await contextoAdmin.close();
});
