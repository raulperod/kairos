// El recorrido de punta a punta de la fase 1: una persona administradora y una miembro, en un
// navegador real, contra el Worker real con la interfaz compilada y una base nueva. El Worker
// arranca como en producción: la verificación en dos pasos es obligatoria para los tres roles,
// así que cada persona la activa en su primer ingreso y después entra con contraseña y código.
import { expect, type Page, test } from "@playwright/test";
import { activarTotpEnPantalla, cambiarContrasenaObligatoria, cerrarSesion, contextoDe, entrar, entrarConTotp, esperarHoyVacio, type Hallazgos, vigilar } from "./ayudas";
import { CORREO_ADMIN, VARIABLE_TEMPORAL } from "./preparacion";

const CORREO_MIEMBRO = "miembro.e2e@ejemplo.mx";
const NOMBRE_MIEMBRO = "Marta Miembro";
const EQUIPO = "Equipo de Pruebas";
const NUEVA_ADMIN = "contraseña de la administradora 2026";
const NUEVA_MIEMBRO = "contraseña de la miembro 2026";
const TITULO = "Revisar respaldos del servidor";
const COMENTARIO = "Respaldo verificado sin errores";
const HORA_DE_LA_SERIE = "09:30";
const TEMPORAL = /^[A-HJ-NP-Z2-9]{16}$/;

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final: así
// aparecen junto al fallo real.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

/** Comprueba el formato de una temporal sin imprimir su valor si falla. */
function exigirFormatoDeTemporal(valor: string, cual: string): void {
  expect(TEMPORAL.test(valor), `${cual} no tiene el formato esperado`).toBe(true);
}

test("la administradora crea una cuenta y la miembro lleva una actividad de principio a fin", async ({ browser }) => {
  const temporalAdmin = process.env[VARIABLE_TEMPORAL] ?? "";
  exigirFormatoDeTemporal(temporalAdmin, "la temporal del administrador que deja el arranque");

  const contextoAdmin = await contextoDe(browser, CORREO_ADMIN);
  const admin = await contextoAdmin.newPage();
  vigilar(admin, "administradora", hallazgos);
  const contextoMiembro = await contextoDe(browser, CORREO_MIEMBRO);
  const miembro = await contextoMiembro.newPage();
  vigilar(miembro, "miembro", hallazgos);

  let temporalMiembro = "";

  await test.step("0. El documento llega con la CSP y el script del tema corre bajo ella", async () => {
    const documento = await admin.goto("/");
    const cabeceras = documento?.headers() ?? {};
    expect(cabeceras["content-security-policy"]).toContain("script-src 'self' 'sha256-");
    expect(cabeceras["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(cabeceras["x-frame-options"]).toBe("DENY");
    // Si la CSP bloqueara el script en línea, no pondría el tema (y habría un console.error).
    await expect(admin.locator("html")).toHaveAttribute("data-theme", /^(light|dark)$/);
  });

  let secretoAdmin = "";

  await test.step("1. La administradora entra con la temporal, cambia su contraseña y queda restringida a Mi cuenta", async () => {
    await entrar(admin, CORREO_ADMIN, temporalAdmin);
    await expect(admin.getByRole("heading", { name: "Cambiar contraseña" })).toBeVisible();
    await cambiarContrasenaObligatoria(admin, temporalAdmin, NUEVA_ADMIN);
    // Modo restringido: la verificación en dos pasos es obligatoria y aún no está activa.
    await expect(admin.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    await expect(admin.getByRole("navigation", { name: "Principal" })).toHaveCount(0);
    await admin.goto("/");
    await expect(admin).toHaveURL(/\/cuenta$/);
    await expect(admin.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    await expect(admin.getByText("Tu rol exige la verificación en dos pasos. No podrás usar la aplicación hasta activarla.")).toBeVisible();
  });

  await test.step("1b. La administradora activa la verificación en dos pasos, guarda los códigos y llega a Hoy", async () => {
    secretoAdmin = await activarTotpEnPantalla(admin, NUEVA_ADMIN);
    await esperarHoyVacio(admin);
  });

  await test.step("1c. La administradora cierra sesión y vuelve a entrar con contraseña y un código nuevo", async () => {
    await cerrarSesion(admin);
    await entrarConTotp(admin, CORREO_ADMIN, NUEVA_ADMIN, secretoAdmin);
    await esperarHoyVacio(admin);
  });

  await test.step("2. La administradora crea un equipo y la cuenta de la miembro, y sale", async () => {
    await admin.getByRole("link", { name: "Administración" }).click();
    await expect(admin.getByRole("heading", { level: 1, name: "Administración" })).toBeVisible();

    const equipos = admin.getByRole("region", { name: "Equipos" });
    await equipos.getByLabel("Nombre del equipo nuevo").fill(EQUIPO);
    await equipos.getByRole("button", { name: "Agregar equipo" }).click();
    await expect(equipos.getByText(EQUIPO, { exact: true })).toBeVisible();

    const cuentas = admin.getByRole("region", { name: "Cuentas" });
    await cuentas.getByRole("button", { name: "Nueva cuenta" }).click();
    const formulario = cuentas.getByRole("form", { name: "Nueva cuenta" });
    await formulario.getByLabel("Nombre").fill(NOMBRE_MIEMBRO);
    await formulario.getByLabel("Correo").fill(CORREO_MIEMBRO);
    await formulario.getByLabel("Papel").selectOption({ label: "Miembro" });
    await formulario.getByLabel("Equipo").selectOption({ label: EQUIPO });
    await formulario.getByRole("button", { name: "Crear cuenta" }).click();

    // El cuadro modal con la contraseña temporal: la prueba la lee y lo cierra con "Ya la copié".
    const cuadro = admin.getByRole("dialog", { name: `Contraseña temporal de ${NOMBRE_MIEMBRO}` });
    await expect(cuadro).toBeVisible();
    // El valor no tiene rol propio: se localiza por su forma (16 caracteres de la temporal).
    const valor = cuadro.getByText(TEMPORAL);
    await expect(valor).toBeVisible();
    temporalMiembro = (await valor.textContent())?.trim() ?? "";
    exigirFormatoDeTemporal(temporalMiembro, "la temporal de la miembro");
    await cuadro.getByRole("button", { name: "Ya la copié" }).click();
    await expect(cuadro).toBeHidden();

    // Las cuentas van agrupadas por equipo: la fila está dentro del grupo de su equipo.
    const fila = cuentas.getByRole("region", { name: EQUIPO }).getByRole("listitem", { name: NOMBRE_MIEMBRO, exact: true });
    await expect(fila).toBeVisible();
    await expect(fila).toContainText("Debe cambiar contraseña");
    await cerrarSesion(admin);
  });

  await test.step("3. La miembro entra, cambia su contraseña y no ve Administración", async () => {
    await entrar(miembro, CORREO_MIEMBRO, temporalMiembro);
    await expect(miembro.getByRole("heading", { name: "Cambiar contraseña" })).toBeVisible();
    await cambiarContrasenaObligatoria(miembro, temporalMiembro, NUEVA_MIEMBRO);
    // Su rol también exige la verificación en dos pasos: la activa antes de ver Hoy.
    await activarTotpEnPantalla(miembro, NUEVA_MIEMBRO);
    await esperarHoyVacio(miembro);

    const navegacion = miembro.getByRole("navigation", { name: "Principal" });
    await expect(navegacion.getByRole("link", { name: "Hoy" })).toBeVisible();
    await expect(navegacion.getByRole("link", { name: "Administración" })).toHaveCount(0);
    await miembro.goto("/administracion");
    await expect(miembro).toHaveURL(/\/$/);
    await esperarHoyVacio(miembro);
    await expect(miembro.getByRole("heading", { name: "Administración" })).toHaveCount(0);
  });

  await test.step("4. La miembro crea una actividad diaria y la ve en Hoy con su hora", async () => {
    await miembro.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await expect(miembro.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
    await miembro.getByLabel("Título").fill(TITULO);
    await miembro.getByLabel("Hora (opcional)").fill(HORA_DE_LA_SERIE);
    await miembro.getByLabel("Duración en minutos (opcional)").fill("45");
    await miembro.getByLabel("Se repite").selectOption({ label: "Cada día" });
    // La vista previa espera 300 ms y pregunta a la API: cinco fechas.
    await expect(miembro.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem")).toHaveCount(5);
    await miembro.getByRole("button", { name: "Guardar actividad" }).click();

    await expect(miembro).toHaveURL(/\/$/);
    await expect(fila(miembro)).toBeVisible();
    await expect(fila(miembro)).toContainText(HORA_DE_LA_SERIE);
  });

  let horaDelSello = "";

  await test.step("5. La miembro la marca como terminada y guarda un comentario de evidencia", async () => {
    await alternar(miembro, true);
    await expect(casilla(miembro)).toBeChecked();
    await expect(fila(miembro)).toContainText(/Hecha\s+\d{2}:\d{2}/);
    horaDelSello = /Hecha\s+(\d{2}:\d{2})/.exec((await fila(miembro).textContent()) ?? "")?.[1] ?? "";
    expect(horaDelSello).toMatch(/^\d{2}:\d{2}$/);

    // La oferta de evidencia llega plegada en una línea: se toca para escribir.
    await fila(miembro).getByRole("button", { name: "Agregar comentario" }).click();
    await fila(miembro).getByLabel("Comentario de evidencia (opcional)").fill(COMENTARIO);
    await fila(miembro).getByRole("button", { name: "Guardar comentario" }).click();
    await expect(fila(miembro)).toContainText(COMENTARIO);
    await expect(fila(miembro).getByRole("button", { name: "Guardar comentario" })).toHaveCount(0);
  });

  await test.step("6. Al recargar, la actividad sigue terminada, con su sello y su comentario", async () => {
    await miembro.reload();
    await expect(fila(miembro)).toBeVisible();
    await expect(casilla(miembro)).toBeChecked();
    await expect(fila(miembro)).toContainText(`Hecha ${horaDelSello}`);
    await expect(fila(miembro)).toContainText(COMENTARIO);
  });

  await test.step("7. La miembro la desmarca: vuelve a estar pendiente (con su comentario), también tras recargar", async () => {
    // Reabrir conserva el comentario (fase 2): solo "Comentar" con el texto vacío lo borra.
    await alternar(miembro, false);
    await expect(casilla(miembro)).not.toBeChecked();
    await expect(fila(miembro)).not.toContainText("Hecha");
    await expect(fila(miembro)).toContainText(COMENTARIO);
    await miembro.reload();
    await expect(fila(miembro)).toBeVisible();
    await expect(casilla(miembro)).not.toBeChecked();
    await expect(fila(miembro)).not.toContainText("Hecha");
    await expect(fila(miembro)).toContainText(COMENTARIO);
  });

  await test.step("8. La miembro cierra sesión y vuelve a Entrar", async () => {
    await cerrarSesion(miembro);
  });

  await test.step("9. La administradora vuelve a entrar con contraseña y código, y la cuenta ya no debe cambiarla", async () => {
    await entrarConTotp(admin, CORREO_ADMIN, NUEVA_ADMIN, secretoAdmin);
    await esperarHoyVacio(admin);
    await admin.getByRole("link", { name: "Administración" }).click();
    const cuenta = admin
      .getByRole("region", { name: "Cuentas" })
      .getByRole("region", { name: EQUIPO })
      .getByRole("listitem", { name: NOMBRE_MIEMBRO, exact: true });
    await expect(cuenta).toBeVisible();
    await expect(cuenta).not.toContainText("Debe cambiar contraseña");
  });

  await test.step("10. La administradora entra confiando en el navegador (con código) y cierra sesión en todos sus dispositivos", async () => {
    await cerrarSesion(admin);
    await entrarConTotp(admin, CORREO_ADMIN, NUEVA_ADMIN, secretoAdmin, true);
    await esperarHoyVacio(admin);
    await admin.getByRole("link", { name: "Cuenta" }).click();
    const sesiones = admin.getByRole("region", { name: "Tus sesiones" });
    await expect(sesiones).toContainText(/Este navegador es de confianza hasta el \S+ \d{1,2} \S+/);
    await sesiones.getByRole("button", { name: "Cerrar sesión en todos mis dispositivos" }).click();
    const cuadro = admin.getByRole("alertdialog", { name: "¿Cerrar sesión en todos tus dispositivos?" });
    await expect(cuadro).toBeVisible();
    await cuadro.getByRole("button", { name: "Cerrar sesión en todos" }).click();
    await expect(admin.getByRole("button", { name: "Entrar" })).toBeVisible();
    // La sesión ya no sirve: Hoy pide entrar de nuevo.
    await admin.goto("/");
    await expect(admin.getByRole("button", { name: "Entrar" })).toBeVisible();
  });

  await contextoAdmin.close();
  await contextoMiembro.close();
});

/** La fila de la actividad en "Hoy"; se vuelve a localizar cada vez (tras recargar, el DOM es otro). */
function fila(pagina: Page) {
  return pagina.getByRole("region", { name: /^Hoy/ }).getByRole("listitem").filter({ hasText: TITULO });
}

function casilla(pagina: Page) {
  return fila(pagina).getByRole("checkbox");
}

/**
 * Marca o desmarca la casilla pulsando lo que ve y toca una persona: la etiqueta de 44 px que
 * envuelve a la casilla real y a su caja dibujada. Es un clic normal de Playwright, con todas
 * sus comprobaciones: si algo tapara la casilla, fallaría.
 *
 * Excepción a la regla de localizar por rol: la etiqueta no tiene rol ni nombre accesible
 * propios, así que se localiza por su clase, acotada a la fila. (Pulsar el `checkbox` por rol
 * no sirve: Playwright ve que el clic lo recibe la caja dibujada, hermana suya, y lo rechaza.)
 * Solo pulsa si el estado actual difiere del deseado, para no alternar dos veces.
 */
async function alternar(pagina: Page, marcar: boolean) {
  if ((await casilla(pagina).isChecked()) === marcar) return;
  await fila(pagina).locator("label.casilla").click();
}
