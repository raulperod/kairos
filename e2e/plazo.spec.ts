// El recorrido del plazo en días: una actividad con plazo sigue pendiente en Hoy mientras
// corre su plazo y pasa a Atrasadas al vencer; y el formulario de una semanal muestra el plazo
// en "Próximas fechas". Usa a la miembro del recorrido del MCP (Marta): esa prueba corre antes
// y ninguna posterior le pide un Hoy vacío.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { contextoDe, entrarConTotp, type Hallazgos, hoyDelEquipo, sumarDias, vigilar } from "./ayudas";
import { BASE, type CuentasMcp, VARIABLE_CUENTAS_MCP } from "./preparacion";

const TITULO_EN_PLAZO = "Entregar el reporte (plazo en curso)";
const TITULO_VENCIDA = "Enviar la conciliación (plazo vencido)";
const TITULO_SEMANAL = "Revisión semanal con plazo";

const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

/** "mié 16": el día de la semana corto y el número, como lo escribe la interfaz. */
function diaCorto(fecha: string): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  return `${DIAS_CORTOS[d.getUTCDay()]} ${d.getUTCDate()}`;
}

/** La fila de una actividad dentro de la sección de Hoy que se llama `seccion`. */
function filaEn(pagina: Page, seccion: RegExp, titulo: string): Locator {
  return pagina.getByRole("region", { name: seccion }).getByRole("listitem").filter({ hasText: titulo });
}

test("una actividad con plazo sigue pendiente dentro del plazo y se vuelve atrasada al vencer", async ({ browser }) => {
  const { miembro } = JSON.parse(process.env[VARIABLE_CUENTAS_MCP] ?? "{}") as CuentasMcp;
  const contexto = await contextoDe(browser, miembro.correo);
  const marta = await contexto.newPage();
  vigilar(marta, "miembro", hallazgos);
  await marta.setViewportSize({ width: 1280, height: 720 });
  const hoy = hoyDelEquipo();

  await test.step("1. Entra y crea por la API una actividad con el plazo en curso y otra con el plazo vencido", async () => {
    await entrarConTotp(marta, miembro.correo, miembro.contrasena, miembro.secreto);
    await expect(marta.getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
    // Empezó ayer y tiene 3 días: vence mañana.
    const enPlazo = await marta.request.post("/api/series", {
      headers: { Origin: BASE },
      data: { titulo: TITULO_EN_PLAZO, regla_tipo: "unica", fecha_inicio: sumarDias(hoy, -1), plazo_dias: 3, arrastrar: true },
    });
    expect(enPlazo.status()).toBe(201);
    // Empezó hace 3 días y tiene 2: venció anteayer.
    const vencida = await marta.request.post("/api/series", {
      headers: { Origin: BASE },
      data: { titulo: TITULO_VENCIDA, regla_tipo: "unica", fecha_inicio: sumarDias(hoy, -3), plazo_dias: 2, arrastrar: true },
    });
    expect(vencida.status()).toBe(201);
  });

  await test.step("2. En Hoy, la del plazo en curso está en \"Hoy\" con su vencimiento y la vencida en \"Atrasadas\"", async () => {
    await marta.goto("/");
    const fila = filaEn(marta, /^Hoy/, TITULO_EN_PLAZO);
    await expect(fila).toHaveCount(1);
    await expect(fila).toContainText(`vence ${diaCorto(sumarDias(hoy, 1))}`);
    await expect(filaEn(marta, /^Atrasadas/, TITULO_EN_PLAZO)).toHaveCount(0);

    const atrasada = filaEn(marta, /^Atrasadas/, TITULO_VENCIDA);
    await expect(atrasada).toHaveCount(1);
    await expect(filaEn(marta, /^Hoy/, TITULO_VENCIDA)).toHaveCount(0);
  });

  await test.step("3. El formulario de una semanal con 3 días para terminarla muestra el plazo en \"Próximas fechas\"", async () => {
    await marta.getByRole("navigation", { name: "Principal" }).getByRole("link", { name: "Nueva actividad" }).click();
    await expect(marta.getByRole("heading", { name: "Nueva actividad" })).toBeVisible();
    await marta.getByLabel("Título").fill(TITULO_SEMANAL);
    await marta.getByLabel("Se repite").selectOption({ label: "Cada semana" });
    await marta.getByRole("checkbox", { name: "Lunes" }).check({ force: true });
    const dias = marta.getByLabel("Días para terminarla");
    await expect(dias).toBeVisible();
    await dias.fill("3");
    const fechas = marta.getByRole("list", { name: "Próximas fechas" }).getByRole("listitem");
    await expect(fechas.first()).toContainText("→");
    // No se guarda: lo que se prueba es el formulario.
  });
});
