// Levanta una vez para toda la suite los dos Workers locales y los detiene al terminar: `kairos`
// (wrangler.toml) y `kairos-mcp` (mcp/wrangler.toml). Son dos procesos de `wrangler dev` sobre la
// misma carpeta de datos (la misma D1) que se ven por el registro local de wrangler (Service
// Bindings `MCP` y `KAIROS`). No se usa un solo `wrangler dev -c ... -c ...`: ahí solo el primer
// Worker escucha en un puerto, y cada uno necesita su propio origen (ver `arrancarMcp`).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createECDH } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestProject } from "vitest/node";
import { BASE, MCP_INTERNO_PRUEBA, PUERTO, PUERTO_MCP, URL_MCP_PRUEBA } from "./base";
import { DIRECTORIO_DATOS, NOMBRE_BD } from "./bd";

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, "..");
/** La primera compilación a wasm puede tardar varios minutos. */
const ESPERA_MAXIMA_MS = 10 * 60 * 1000;
const INTERVALO_MS = 1000;
/**
 * Registro local de wrangler propio de las pruebas, dentro de la carpeta de datos (se borra en cada
 * corrida). En el de la máquina quedan las entradas de la corrida anterior (`taskkill /F` no las
 * quita) y las de otros `wrangler dev` con el mismo nombre: un Service Binding puede tomar una de
 * esas y cada llamada entre `kairos` y `kairos-mcp` falla con «Network connection lost».
 */
const REGISTRO = join(RAIZ, DIRECTORIO_DATOS, "registro");
/**
 * Las dos variables del registro: miniflare prefiere `CLOUDFLARE_DEV_REGISTRY_PATH`, así que una
 * definida en el entorno anularía el propio.
 */
const ENTORNO_REGISTRO = { WRANGLER_REGISTRY_PATH: REGISTRO, CLOUDFLARE_DEV_REGISTRY_PATH: REGISTRO };
/** Base64 de los bytes 0..31: clave AES de prueba del secreto TOTP. */
export const CLAVE_TOTP_PRUEBA = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

/** Par VAPID (P-256) en base64url: la pública sin comprimir (65 bytes) y la privada (32 bytes). */
export interface ParVapid {
  publica: string;
  privada: string;
}

/** Un par VAPID nuevo en cada corrida: NUNCA se usa fuera de las pruebas. */
export function parVapid(): ParVapid {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const privada = ecdh.getPrivateKey();
  // Con ceros a la izquierda por si la privada sale más corta: el Worker exige 32 bytes.
  const completa = Buffer.concat([Buffer.alloc(32 - privada.length), privada]);
  return { publica: ecdh.getPublicKey().toString("base64url"), privada: completa.toString("base64url") };
}

declare module "vitest" {
  export interface ProvidedContext {
    /** `VAPID_PUBLICA` del Worker de las pruebas, para verificar la firma de cada envío. */
    vapidPublica: string;
  }
}

let wrangler: ChildProcess | undefined;
let wranglerMcp: ChildProcess | undefined;

/**
 * `wrangler dev` exige que exista `web/dist/`. Si la interfaz no está compilada se usa el
 * marcador; si ya hay un build (`npm run web:build`), se deja tal cual.
 */
function asegurarMarcador(): void {
  const destino = join(RAIZ, "web", "dist", "index.html");
  if (!existsSync(destino)) {
    mkdirSync(dirname(destino), { recursive: true });
    copyFileSync(join(AQUI, "marcador.html"), destino);
  }
}

/**
 * worker-build toma `wasm-bindgen` y `wasm-opt` de `WASM_BINDGEN_BIN` / `WASM_OPT_BIN`,
 * o los descarga de github.com. Si una variable no viene definida y el ejecutable existe
 * en `herramientas/` (raíz del repo, no versionada), se usa ese; si no, no se toca nada.
 */
export function entornoWrangler(): NodeJS.ProcessEnv {
  const entorno = { ...process.env };
  const exe = process.platform === "win32" ? ".exe" : "";
  const herramientas: Array<[string, string[]]> = [
    ["WASM_BINDGEN_BIN", ["wasm-bindgen", `wasm-bindgen${exe}`]],
    ["WASM_OPT_BIN", ["binaryen", "bin", `wasm-opt${exe}`]],
  ];
  for (const [variable, partes] of herramientas) {
    const ruta = join(RAIZ, "herramientas", ...partes);
    if (!entorno[variable] && existsSync(ruta)) entorno[variable] = ruta;
  }
  return entorno;
}

/** Un servidor viejo en el puerto haría pasar la suite contra código desactualizado. */
async function exigirPuertoLibre(url: string, puerto: number): Promise<void> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(3000) });
  } catch {
    return; // Nada responde: el puerto está libre.
  }
  throw new Error(
    `Ya hay un servidor respondiendo en el puerto ${puerto}. Ciérralo (wrangler dev o workerd ` +
      "que haya quedado vivo) antes de correr las pruebas.",
  );
}

/** Parte de una base limpia: borra los datos anteriores y aplica todas las migraciones. */
function prepararBaseLimpia(): void {
  rmSync(join(RAIZ, DIRECTORIO_DATOS), { recursive: true, force: true });
  const cli = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  const resultado = spawnSync(
    process.execPath,
    [cli, "d1", "migrations", "apply", NOMBRE_BD, "--local", "--persist-to", DIRECTORIO_DATOS],
    // CI=true hace que wrangler no pida confirmación.
    { cwd: RAIZ, env: { ...process.env, CI: "true" }, encoding: "utf8" },
  );
  if (resultado.status !== 0) {
    throw new Error(`No se pudieron aplicar las migraciones:
${resultado.stdout}
${resultado.stderr}`);
  }
}

function arrancarWrangler(vapid: ParVapid): ChildProcess {
  // Se ejecuta el script de wrangler con node directamente (sin shell).
  const cli = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  const args = [
    cli,
    "dev",
    "--ip", "127.0.0.1",
    "--port", String(PUERTO),
    "--persist-to", DIRECTORIO_DATOS,
    // wrangler.toml declara un dominio en [[routes]]; sin esto, wrangler haría que el Worker
    // viera las peticiones locales como si llegaran a ese dominio y el modo dev (solo localhost)
    // no se activaría.
    "--infer-origin-from-routes=false",
    "--var", "ACCESS_MODO:dev",
    // Clave de prueba fija (bytes 0..31): NUNCA se usa fuera de las pruebas.
    "--var", `CLAVE_TOTP:${CLAVE_TOTP_PRUEBA}`,
    // Secreto fijo del modo interno MCP: NUNCA se usa fuera de las pruebas.
    "--var", `MCP_INTERNO:${MCP_INTERNO_PRUEBA}`,
    // Base local de `redirigir_a` en el consentimiento (anula la de wrangler.toml).
    "--var", `URL_MCP:${URL_MCP_PRUEBA}`,
    // Las pruebas usan un admin para el TOTP obligatorio y un miembro para el opcional. Se fija
    // aquí (anula a wrangler.toml, que en producción obliga a los tres roles).
    "--var", "TOTP_OBLIGATORIO_ROLES:admin",
    // Encendidos para que el estado de los avisos y Hoy puedan alertar. El Cron Trigger solo se
    // dispara a mano (`/cdn-cgi/local/scheduled`, la poda de solicitudes MCP) y entonces hace además
    // una pasada contra la base local y los simuladores. Las pruebas de avisos usan la ruta dev.
    "--var", "AVISOS_ACTIVOS:si",
    // Avisos: el cliente de Resend apunta al simulador local (pruebas-api/resend-simulado.ts,
    // puerto 8796) con una clave falsa. NUNCA a la API real de Resend.
    "--var", "RESEND_URL:http://127.0.0.1:8796/emails",
    "--var", "RESEND_API_KEY:prueba",
    // Notificaciones: un par VAPID propio de esta corrida. Los `endpoint` de prueba apuntan al
    // simulador de push (pruebas-api/push-simulado.ts, puerto 8795), permitido en modo dev.
    "--var", `VAPID_PUBLICA:${vapid.publica}`,
    "--var", `VAPID_PRIVADA:${vapid.privada}`,
    "--show-interactive-dev-session=false",
  ];
  return spawn(process.execPath, args, {
    cwd: RAIZ,
    env: { ...entornoWrangler(), ...ENTORNO_REGISTRO },
    stdio: ["ignore", "inherit", "inherit"],
    // En POSIX queda como líder de su grupo para poder matar a sus hijos (workerd).
    detached: process.platform !== "win32",
  });
}

/**
 * `kairos-mcp` en `PUERTO_MCP`, con la misma D1 local. Se deja que wrangler infiera el origen de
 * su ruta (mcp.example.com) con https: así el Worker ve las peticiones como en producción y el
 * recurso, el emisor y la audiencia de los tokens son los reales. Kairos, en cambio, desactiva
 * esa inferencia (su modo dev exige localhost).
 */
function arrancarMcp(): ChildProcess {
  const cli = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  const args = [
    cli,
    "dev",
    "-c", join("mcp", "wrangler.toml"),
    "--ip", "127.0.0.1",
    "--port", String(PUERTO_MCP),
    "--persist-to", DIRECTORIO_DATOS,
    "--upstream-protocol", "https",
    // El mismo secreto fijo que Kairos: NUNCA se usa fuera de las pruebas.
    "--var", `MCP_INTERNO:${MCP_INTERNO_PRUEBA}`,
    // La pantalla de consentimiento es la del Kairos local.
    "--var", `URL_KAIROS:${BASE}`,
    "--show-interactive-dev-session=false",
  ];
  return spawn(process.execPath, args, {
    cwd: RAIZ,
    env: { ...process.env, ...ENTORNO_REGISTRO },
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
  });
}

/** Mata wrangler y sus hijos (workerd). */
export function detener(proceso: ChildProcess | undefined): void {
  if (!proceso?.pid || proceso.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(proceso.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-proceso.pid, "SIGTERM");
    } catch {
      // El grupo ya terminó.
    }
  }
}

async function esperarSalud(proceso: ChildProcess, url: string): Promise<void> {
  const limite = Date.now() + ESPERA_MAXIMA_MS;
  while (Date.now() < limite) {
    if (proceso.exitCode !== null) {
      throw new Error(`wrangler dev terminó antes de responder en ${url} (código ${proceso.exitCode})`);
    }
    try {
      const respuesta = await fetch(url);
      if (respuesta.ok) return;
    } catch {
      // Aún no escucha.
    }
    await new Promise((r) => setTimeout(r, INTERVALO_MS));
  }
  throw new Error(`wrangler dev no respondió en ${url} en ${ESPERA_MAXIMA_MS / 1000} s`);
}

/** Responde en cuanto el proveedor OAuth de `kairos-mcp` está arriba. */
const SALUD_MCP = `${URL_MCP_PRUEBA}/.well-known/oauth-authorization-server`;

export async function setup(proyecto: TestProject): Promise<void> {
  await exigirPuertoLibre(`${BASE}/api/salud`, PUERTO);
  await exigirPuertoLibre(SALUD_MCP, PUERTO_MCP);
  prepararBaseLimpia();
  asegurarMarcador();
  const vapid = parVapid();
  proyecto.provide("vapidPublica", vapid.publica);
  wrangler = arrancarWrangler(vapid);
  wranglerMcp = arrancarMcp();
  try {
    await Promise.all([esperarSalud(wrangler, `${BASE}/api/salud`), esperarSalud(wranglerMcp, SALUD_MCP)]);
  } catch (error) {
    teardown();
    throw error;
  }
}

export function teardown(): void {
  detener(wrangler);
  detener(wranglerMcp);
}
