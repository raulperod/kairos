// Ayudas del recorrido: contextos por persona, vigilancia de errores y los pasos de acceso.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Locator, type Page, expect } from "@playwright/test";
import { codigoTotp, PASO_TOTP_MS } from "../pruebas-api/semillas";
import { BASE, DIRECTORIO_DATOS, RAIZ } from "./preparacion";

/**
 * Último paso TOTP usado de cada clave en este proceso (el recorrido corre en un solo trabajador).
 * Kairos no acepta un código ya usado ni uno de un paso anterior al último que aceptó.
 */
const ultimoPasoUsado = new Map<string, number>();

/**
 * Un código de `secreto` que todavía no se usó: el del paso actual o, si ese ya se usó, el del
 * siguiente (Kairos acepta un paso de más o de menos). Si también ese se usó, espera a que corra
 * el reloj. La activación de `preparacion.ts` usa el paso anterior, así que no choca con este.
 */
export async function codigoTotpNuevo(secreto: string): Promise<string> {
  for (;;) {
    const actual = Math.floor(Date.now() / PASO_TOTP_MS);
    const paso = Math.max(actual, (ultimoPasoUsado.get(secreto) ?? -1) + 1);
    if (paso <= actual + 1) {
      ultimoPasoUsado.set(secreto, paso);
      return codigoTotp(secreto, paso * PASO_TOTP_MS);
    }
    await new Promise((listo) => setTimeout(listo, (actual + 1) * PASO_TOTP_MS - Date.now() + 100));
  }
}

/** Lo que no debe ocurrir durante el recorrido: se acumula y se afirma al terminar la prueba. */
export type Hallazgos = string[];

/**
 * Una persona = un contexto de navegador propio (sus cookies) con su correo en `X-Dev-Correo`:
 * en local no hay Cloudflare Access y el Worker en modo desarrollo toma el correo de ahí.
 */
export async function contextoDe(browser: Browser, correo: string): Promise<BrowserContext> {
  return browser.newContext({ baseURL: BASE, locale: "es-MX", extraHTTPHeaders: { "X-Dev-Correo": correo } });
}

/** Si la URL es de la API de la aplicación (`/api/*`). */
function esDeLaApi(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

/**
 * Registra lo que no debe ocurrir: errores de consola, excepciones de la página, respuestas
 * inesperadas y peticiones que no obtienen respuesta.
 *
 * - `/api/*`: un 4xx es una respuesta esperada de la aplicación (el 401 de `/api/yo` antes de
 *   entrar, etc.); solo un 5xx es un hallazgo.
 * - Cualquier otra ruta (un `.js`, un `.css`, una fuente): todo 4xx o 5xx es un hallazgo.
 */
export function vigilar(pagina: Page, quien: string, hallazgos: Hallazgos): void {
  pagina.on("console", (mensaje) => {
    if (mensaje.type() !== "error") return;
    // El navegador escribe "Failed to load resource: … 4xx" por cada respuesta 4xx. Solo se
    // ignora si el recurso es de `/api/` (respuesta esperada); el resto se registra aquí y,
    // con su URL, en el oyente de respuestas de abajo.
    const es4xx = /^Failed to load resource: the server responded with a status of 4\d\d/.test(mensaje.text());
    if (es4xx && esDeLaApi(mensaje.location().url)) return;
    hallazgos.push(`[${quien}] console.error: ${mensaje.text()} (${mensaje.location().url})`);
  });
  pagina.on("pageerror", (error) => hallazgos.push(`[${quien}] excepción de la página: ${error.message}`));
  pagina.on("response", (respuesta) => {
    const estado = respuesta.status();
    // Un recurso estático que no existe NO da 404 aquí: el modo de aplicación de una sola
    // página responde 200 con `index.html`. Por eso también es un hallazgo que un script, una
    // hoja de estilos, una fuente o una imagen reciba HTML.
    const tipo = respuesta.request().resourceType();
    const esRecurso = tipo === "script" || tipo === "stylesheet" || tipo === "font" || tipo === "image";
    if (estado < 400 && esRecurso && (respuesta.headers()["content-type"] ?? "").startsWith("text/html")) {
      hallazgos.push(`[${quien}] ${tipo} que recibió HTML en lugar del recurso: ${respuesta.url()}`);
      return;
    }
    if (estado < 400) return;
    if (esDeLaApi(respuesta.url()) && estado < 500) return;
    hallazgos.push(`[${quien}] ${estado} en ${respuesta.request().method()} ${respuesta.url()}`);
  });
  pagina.on("requestfailed", (peticion) => {
    const motivo = peticion.failure()?.errorText ?? "sin motivo";
    // Única excepción: al navegar o recargar, el propio navegador cancela las peticiones en
    // curso de la página que se va (net::ERR_ABORTED); no es un fallo de la aplicación.
    if (motivo === "net::ERR_ABORTED") return;
    hallazgos.push(`[${quien}] petición fallida (${motivo}): ${peticion.method()} ${peticion.url()}`);
  });
}

/** Abre la aplicación, ve "Entrar" y entra con correo y contraseña. */
export async function entrar(pagina: Page, correo: string, contrasena: string, confiar = false): Promise<void> {
  await pagina.goto("/");
  await expect(pagina.getByRole("button", { name: "Entrar" })).toBeVisible();
  await pagina.getByLabel("Correo").fill(correo);
  await pagina.getByLabel("Contraseña", { exact: true }).fill(contrasena);
  const casillaConfiar = pagina.getByRole("checkbox", { name: "Confiar en este navegador durante 7 días" });
  await expect(casillaConfiar).not.toBeChecked();
  if (confiar) {
    // Se pulsa su etiqueta, como una persona: la caja dibujada tapa la casilla real.
    await pagina.getByText("Confiar en este navegador durante 7 días", { exact: true }).click();
    await expect(casillaConfiar).toBeChecked();
  }
  await pagina.getByRole("button", { name: "Entrar" }).click();
}

/** La pantalla del cambio obligatorio: pone la nueva contraseña y la guarda. */
export async function cambiarContrasenaObligatoria(pagina: Page, actual: string, nueva: string): Promise<void> {
  await expect(pagina.getByRole("button", { name: "Guardar contraseña" })).toBeVisible();
  await pagina.getByLabel("Contraseña actual", { exact: true }).fill(actual);
  await pagina.getByLabel("Nueva contraseña", { exact: true }).fill(nueva);
  await pagina.getByLabel("Confirmar nueva contraseña", { exact: true }).fill(nueva);
  await pagina.getByRole("button", { name: "Guardar contraseña" }).click();
}

/** "Hoy" sin actividades: la navegación marca Hoy y aparece el estado vacío. */
/**
 * Abre el Mes en hoy y da la fila de esa actividad en la lista del día: ahí sigue lo hecho y lo
 * omitido, que Hoy ya no lista.
 */
export async function filaEnElMes(pagina: Page, titulo: string): Promise<Locator> {
  const hoy = hoyDelEquipo();
  await pagina.goto(`/calendario?vista=mes&fecha=${hoy}`);
  return pagina.getByRole("region", { name: patronDeFechaLarga(hoy) }).getByRole("listitem").filter({ hasText: titulo });
}

export async function esperarHoyVacio(pagina: Page): Promise<void> {
  await expect(pagina.getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
  await expect(pagina.getByText("No tienes actividades para hoy")).toBeVisible();
}

export async function cerrarSesion(pagina: Page): Promise<void> {
  // Exacto: en Mi cuenta también está "Cerrar sesión en todos mis dispositivos".
  await pagina.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(pagina.getByRole("button", { name: "Entrar" })).toBeVisible();
}

/**
 * Con el rol obligado a la verificación en dos pasos, la cuenta recién creada queda en Mi
 * cuenta sin navegación: activa la verificación como lo hace una persona (clave del cuadro →
 * código de la aplicación → contraseña), anota los 10 códigos de recuperación sin imprimirlos y
 * confirma "Ya los guardé". Devuelve la clave, con la que `entrarConTotp` calcula códigos.
 */
export async function activarTotpEnPantalla(pagina: Page, contrasena: string): Promise<string> {
  await expect(pagina.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
  await pagina.getByRole("button", { name: "Activar verificación", exact: true }).click();
  // La clave en grupos de 4 (la que se teclea en la aplicación si no se escanea el QR).
  const clave = pagina.getByText(/^[A-Z2-7]{4}( [A-Z2-7]{4})+$/);
  await expect(clave).toBeVisible();
  const secreto = ((await clave.textContent()) ?? "").replace(/\s+/g, "");
  expect(secreto, "clave del cuadro de activación").toMatch(/^[A-Z2-7]{16,}$/);

  const formulario = pagina.getByRole("form", { name: "Confirmar la verificación en dos pasos" });
  await formulario.getByLabel("Código de 6 dígitos").fill(await codigoTotpNuevo(secreto));
  await formulario.getByLabel("Tu contraseña actual", { exact: true }).fill(contrasena);
  await formulario.getByRole("button", { name: "Confirmar y activar" }).click();

  const cuadro = pagina.getByRole("dialog", { name: "Códigos de recuperación" });
  await expect(cuadro).toBeVisible();
  const codigos = cuadro.getByRole("list", { name: "Códigos de recuperación" }).getByRole("listitem");
  await expect(codigos).toHaveCount(10);
  await cuadro.getByRole("button", { name: "Ya los guardé" }).click();
  await expect(cuadro).toBeHidden();
  return secreto;
}

/** Entrar con correo y contraseña, y después con el código de 6 dígitos que pide la cuenta. */
export async function entrarConTotp(pagina: Page, correo: string, contrasena: string, secreto: string, confiar = false): Promise<void> {
  await entrar(pagina, correo, contrasena, confiar);
  await expect(pagina.getByRole("heading", { name: "Código de verificación" })).toBeVisible();
  await pagina.getByLabel("Código", { exact: true }).fill(await codigoTotpNuevo(secreto));
  await pagina.getByRole("button", { name: "Verificar" }).click();
}

/** La zona horaria del equipo (`ZONA_HORARIA` de wrangler.toml): en ella el Worker calcula "hoy". */
const ZONA_HORARIA = "America/Hermosillo";

/** Hoy (`YYYY-MM-DD`) en la zona del equipo, calculado igual que el Worker. */
export function hoyDelEquipo(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: ZONA_HORARIA });
}

/** `fecha` (`YYYY-MM-DD`) más `dias` días. */
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado. */
export function diaDeLaSemana(fecha: string): number {
  return new Date(`${fecha}T00:00:00Z`).getUTCDay();
}

/** Patrón del nombre largo de un día como lo escribe la interfaz: "viernes 13 de noviembre". */
export function patronDeFechaLarga(fecha: string): RegExp {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = d.getUTCDate();
  const mes = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(d);
  return new RegExp(`(^| )${dia} de ${mes}( |,|$)`, "i");
}

/**
 * En "A cargo de" (Nueva actividad de una jefa), deja a cargo solo a `nombre`: desmarca "Tú
 * ({jefa})", que viene marcada, y marca a esa persona. Pulsa las etiquetas, como una persona: la
 * caja dibujada tapa la casilla real.
 */
export async function aCargoSoloDe(pagina: Page, nombreJefa: string, nombre: string): Promise<void> {
  const bloque = pagina.getByRole("group", { name: "A cargo de", exact: true });
  await expect(bloque.getByRole("radio", { name: "Personas" })).toBeChecked();
  const pulsar = async (etiqueta: string, marcada: boolean) => {
    const casilla = bloque.getByRole("checkbox", { name: etiqueta, exact: true });
    const id = await casilla.getAttribute("id");
    await bloque.locator(`label[for="${id}"]`).click();
    if (marcada) await expect(casilla).toBeChecked();
    else await expect(casilla).not.toBeChecked();
  };
  await pulsar(`Tú (${nombreJefa})`, false);
  await pulsar(nombre, true);
}

/** Consulta la base del recorrido (la misma que usa `wrangler dev`). */
export function sql(consulta: string): Record<string, unknown>[] {
  const cli = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  const r = spawnSync(process.execPath, [cli, "d1", "execute", "kairos", "--local", "--persist-to", DIRECTORIO_DATOS, "--command", consulta, "--json"], {
    cwd: RAIZ,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
  });
  if (r.status !== 0) throw new Error(`Falló la consulta SQL: ${consulta}\n${r.stdout}\n${r.stderr}`);
  return (JSON.parse(r.stdout) as { results?: Record<string, unknown>[] }[]).flatMap((x) => x.results ?? []);
}
