// Arranque y cierre del recorrido: compila la interfaz, crea una base nueva con el primer
// administrador (por el camino real: el binario `crear-admin`) y levanta `wrangler dev`.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_INTERNO_PRUEBA } from "../pruebas-api/base";
import { CLAVE_TOTP_PRUEBA, detener, entornoWrangler, type ParVapid, parVapid } from "../pruebas-api/global-setup";
import { codigoTotp, CONTRASENA_PRUEBA, cookieDe, DESDE_EQUIPO_SIEMBRA, HASH_PRUEBA, PASO_TOTP_MS, secretoDeUri } from "../pruebas-api/semillas";

export const RAIZ = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
export const PUERTO = 8797;
export const BASE = `http://127.0.0.1:${PUERTO}`;
/** Carpeta de datos del recorrido (ignorada por git, como todo `.wrangler/`). */
export const DIRECTORIO_DATOS = ".wrangler/e2e";
export const CORREO_ADMIN = "admin.e2e@ejemplo.mx";
export const NOMBRE_ADMIN = "Administradora Prueba";
/** Variable de entorno con la que el arranque entrega la temporal del administrador a la prueba. */
export const VARIABLE_TEMPORAL = "E2E_ADMIN_TEMPORAL";

/**
 * Variable de entorno con las cuentas que el arranque deja listas para el recorrido de la fase 2
 * (JSON `{ jefe, miembro }`, cada una con `correo`, `nombre`, `contrasena` y `secreto` de su
 * verificación en dos pasos). Es contenido de prueba: la base se borra en cada corrida.
 */
export const VARIABLE_CUENTAS_FASE2 = "E2E_CUENTAS_FASE2";
/** El equipo, su jefa y su miembro de la fase 2 (distintos de los del recorrido de la fase 1). */
export const EQUIPO_FASE2 = "Equipo Operaciones";
const JEFE_FASE2 = { nombre: "Julia Jefa", correo: "jefa.e2e@ejemplo.mx", rol: "jefe" };
const MIEMBRO_FASE2 = { nombre: "Mario Miembro", correo: "mario.e2e@ejemplo.mx", rol: "miembro" };

/**
 * Variable de entorno con las cuentas del recorrido de la fase 3 (JSON `{ admin, jefe, miembro }`,
 * con la misma forma que las de la fase 2). Otro equipo y otras personas, para que lo que deja
 * un recorrido no cambie lo que ve el otro.
 */
export const VARIABLE_CUENTAS_FASE3 = "E2E_CUENTAS_FASE3";
export const EQUIPO_FASE3 = "Equipo Soporte";
const ADMIN_FASE3 = { nombre: "Adriana Auditora", correo: "adriana.e2e@ejemplo.mx", rol: "admin" };
const JEFE_FASE3 = { nombre: "Sofía Jefa", correo: "sofia.e2e@ejemplo.mx", rol: "jefe" };
const MIEMBRO_FASE3 = { nombre: "Lucía Miembro", correo: "lucia.e2e@ejemplo.mx", rol: "miembro" };

/**
 * Variable de entorno con las cuentas del recorrido de la fase 4 (misma forma que las de la fase 3).
 * Su propio equipo y sus propias personas: los avisos que dispara este recorrido no deben tocar
 * a las de los otros.
 */
export const VARIABLE_CUENTAS_FASE4 = "E2E_CUENTAS_FASE4";
export const EQUIPO_FASE4 = "Equipo Avisos";
const ADMIN_FASE4 = { nombre: "Alicia Administra", correo: "alicia.e2e@ejemplo.mx", rol: "admin" };
const JEFE_FASE4 = { nombre: "Fernanda Jefa", correo: "fernanda.e2e@ejemplo.mx", rol: "jefe" };
const MIEMBRO_FASE4 = { nombre: "Rocío Avisos", correo: "rocio.e2e@ejemplo.mx", rol: "miembro" };
/** El simulador de Resend de este recorrido (el de `pruebas-api` usa el 8796). */
export const PUERTO_RESEND = 8798;
/**
 * El simulador de push del recorrido (el de `pruebas-api` usa el 8795): los `endpoint` de prueba
 * son `http://127.0.0.1:8794/push/{n}`, permitidos en modo dev.
 */
export const PUERTO_PUSH = 8794;

/**
 * Variable de entorno con las cuentas del recorrido de la fase 5 (JSON `{ jefe, miembro }`, con la
 * misma forma que las de la fase 2). Su propio equipo y sus propias personas (nombres y correos que
 * no usa ningún otro recorrido): las asignaciones y los avisos de este no tocan a los otros.
 */
export const VARIABLE_CUENTAS_FASE5 = "E2E_CUENTAS_FASE5";
export const EQUIPO_FASE5 = "Equipo Notificaciones";
const JEFE_FASE5 = { nombre: "Gabriela Jefa", correo: "gabriela.e2e@ejemplo.mx", rol: "jefe" };
const MIEMBRO_FASE5 = { nombre: "Paula Notifica", correo: "paula.e2e@ejemplo.mx", rol: "miembro" };

/**
 * Variable de entorno con las cuentas del recorrido de las tareas del equipo entero
 * (`responsables.spec.ts`): JSON `{ jefe, miembroA, miembroB }`, con la forma de las de la fase 2.
 * Su propio equipo y sus propias personas: la tarea del equipo entero que crea la jefa no debe
 * aparecer en el Hoy ni en las cifras de los otros recorridos.
 */
export const VARIABLE_CUENTAS_RESPONSABLES = "E2E_CUENTAS_RESPONSABLES";
export const EQUIPO_RESPONSABLES = "Equipo Guardias";
const JEFE_RESPONSABLES = { nombre: "Valeria Jefa", correo: "valeria.e2e@ejemplo.mx", rol: "jefe" };
const MIEMBRO_A_RESPONSABLES = { nombre: "Iván Guardia", correo: "ivan.e2e@ejemplo.mx", rol: "miembro" };
const MIEMBRO_B_RESPONSABLES = { nombre: "Nora Guardia", correo: "nora.e2e@ejemplo.mx", rol: "miembro" };

/**
 * Variable de entorno con la cuenta del recorrido del MCP (`mcp.spec.ts`): JSON `{ miembro }`, con
 * la forma de las de la fase 2. Su propio equipo: la app que conecta y revoca no toca a nadie más.
 */
export const VARIABLE_CUENTAS_MCP = "E2E_CUENTAS_MCP";
export const EQUIPO_MCP = "Equipo Conexiones";
const MIEMBRO_MCP = { nombre: "Marta Conecta", correo: "marta.e2e@ejemplo.mx", rol: "miembro" };
/**
 * `URL_MCP` del recorrido: base de la redirección con que termina el consentimiento. Es local y
 * nadie escucha ahí: la prueba responde esa navegación (`page.route`), así que el navegador nunca
 * va al dominio real de `kairos-mcp`.
 */
export const URL_MCP_E2E = "http://127.0.0.1:8792";

/**
 * Variable de entorno con las cuentas del recorrido de ausencias (`ausencias.spec.ts`): JSON
 * `{ admin, jefe, ausente, suplente }`, con la forma de las de la fase 2. Su propio equipo y sus
 * propias personas: la ausencia y la suplencia que deja no tocan el Hoy de los otros recorridos.
 */
export const VARIABLE_CUENTAS_AUSENCIAS = "E2E_CUENTAS_AUSENCIAS";
export const EQUIPO_AUSENCIAS = "Equipo Relevos";
const ADMIN_AUSENCIAS = { nombre: "Berta Revisa", correo: "berta.e2e@ejemplo.mx", rol: "admin" };
const JEFE_AUSENCIAS = { nombre: "Elena Jefa", correo: "elena.e2e@ejemplo.mx", rol: "jefe" };
const AUSENTE_AUSENCIAS = { nombre: "Laura Relevo", correo: "laura.e2e@ejemplo.mx", rol: "miembro" };
const SUPLENTE_AUSENCIAS = { nombre: "Ana Relevo", correo: "ana.e2e@ejemplo.mx", rol: "miembro" };

export interface CuentasAusencias {
  admin: CuentaListaFase2;
  jefe: CuentaListaFase2;
  ausente: CuentaListaFase2;
  suplente: CuentaListaFase2;
}

export interface CuentasMcp {
  miembro: CuentaListaFase2;
}

export interface CuentasResponsables {
  jefe: CuentaListaFase2;
  miembroA: CuentaListaFase2;
  miembroB: CuentaListaFase2;
}

export interface CuentasFase5 {
  jefe: CuentaListaFase2;
  miembro: CuentaListaFase2;
}

export interface CuentasFase4 {
  admin: CuentaListaFase2;
  jefe: CuentaListaFase2;
  miembro: CuentaListaFase2;
}

export interface CuentasFase3 {
  admin: CuentaListaFase2;
  jefe: CuentaListaFase2;
  miembro: CuentaListaFase2;
}

export interface CuentaListaFase2 {
  nombre: string;
  correo: string;
  contrasena: string;
  /** Clave base32 de su verificación en dos pasos, con la que la prueba calcula códigos. */
  secreto: string;
}
export interface CuentasFase2 {
  jefe: CuentaListaFase2;
  miembro: CuentaListaFase2;
}

const NOMBRE_BD = "kairos";
/** La primera compilación a wasm puede tardar varios minutos. */
const ESPERA_MAXIMA_MS = 10 * 60 * 1000;
const CLI = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");

let wrangler: ChildProcess | undefined;

/**
 * Ejecuta un comando y falla con su salida si no termina bien. Con `salidaSecreta`, el error
 * muestra solo la salida de error y el código: la salida estándar contiene un secreto.
 */
function ejecutar(descripcion: string, comando: string, args: string[], extra: { salidaSecreta?: boolean } = {}) {
  const r = spawnSync(comando, args, {
    cwd: RAIZ,
    encoding: "utf8",
    shell: false,
    env: { ...process.env, CI: "true" },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) {
    const salida = extra.salidaSecreta ? "" : `${r.stdout}\n`;
    throw new Error(`${descripcion} falló (código ${r.status}):\n${salida}${r.stderr}${r.error ? `\n${r.error}` : ""}`);
  }
  return r.stdout;
}

/** Un servidor viejo en el puerto haría pasar el recorrido contra código desactualizado. */
async function exigirPuertoLibre(): Promise<void> {
  try {
    await fetch(`${BASE}/api/salud`, { signal: AbortSignal.timeout(3000) });
  } catch {
    return;
  }
  throw new Error(`Ya hay un servidor respondiendo en el puerto ${PUERTO}. Ciérralo (wrangler dev o workerd que haya quedado vivo) antes del recorrido.`);
}

/** El build real de la interfaz: el recorrido NO usa el servidor de desarrollo de Vite. */
function compilarInterfaz(): void {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  // En Windows, un .cmd solo se ejecuta a través de un shell.
  const r = spawnSync(`${npm} --prefix web run build`, { cwd: RAIZ, encoding: "utf8", shell: true });
  if (r.status !== 0) throw new Error(`No se pudo compilar la interfaz:\n${r.stdout}\n${r.stderr}`);
}

/** Base nueva con todas las migraciones y SOLO el primer administrador. Devuelve su temporal. */
function prepararBase(): string {
  rmSync(join(RAIZ, DIRECTORIO_DATOS), { recursive: true, force: true });
  mkdirSync(join(RAIZ, DIRECTORIO_DATOS), { recursive: true });
  const persistir = ["--local", "--persist-to", DIRECTORIO_DATOS];
  ejecutar("Aplicar las migraciones", process.execPath, [CLI, "d1", "migrations", "apply", NOMBRE_BD, ...persistir]);

  const archivoSql = join(RAIZ, DIRECTORIO_DATOS, "admin.sql.tmp");
  const salida = ejecutar("crear-admin", "cargo", [
    "run", "--quiet", "--manifest-path", join(RAIZ, "api", "Cargo.toml"), "--bin", "crear-admin", "--",
    "--nombre", NOMBRE_ADMIN, "--correo", CORREO_ADMIN, "--salida", archivoSql,
  ], { salidaSecreta: true }); // Su salida estándar trae la temporal.
  const temporal = /Contraseña temporal[^:\n]*: ([A-Z2-9]{16})/.exec(salida)?.[1];
  if (!temporal) throw new Error("crear-admin no mostró una contraseña temporal reconocible");
  ejecutar("Aplicar el SQL del administrador", process.execPath, [CLI, "d1", "execute", NOMBRE_BD, ...persistir, "--file", archivoSql]);
  rmSync(archivoSql, { force: true }); // Contiene el hash de la temporal.
  return temporal;
}

/**
 * Siembra por SQL (antes de arrancar el Worker) un equipo con su jefa y su miembro: cuentas
 * activas, con contraseña ya cambiada. Lo que el recorrido de la fase 1 ya demuestra por la
 * interfaz (crear equipo y cuentas, contraseña temporal, activar la verificación) no se repite.
 */
function sembrarCuentasFase2(): void {
  sembrarEquipo("fase 2", EQUIPO_FASE2, [JEFE_FASE2, MIEMBRO_FASE2]);
}

/**
 * Lo mismo para la fase 3: su equipo con jefa y miembro, y además una administradora sin
 * equipo (la que abre la bitácora; la del recorrido de la fase 1 aún no existe con contraseña
 * propia cuando corre este).
 */
function sembrarCuentasFase3(): void {
  sembrarEquipo("fase 3", EQUIPO_FASE3, [JEFE_FASE3, MIEMBRO_FASE3], [ADMIN_FASE3]);
}

/** Lo mismo para la fase 4: su equipo con jefa y miembro, y una administradora sin equipo. */
function sembrarCuentasFase4(): void {
  sembrarEquipo("fase 4", EQUIPO_FASE4, [JEFE_FASE4, MIEMBRO_FASE4], [ADMIN_FASE4]);
}

/** Lo mismo para la fase 5: su equipo con jefa y miembro. */
function sembrarCuentasFase5(): void {
  sembrarEquipo("fase 5", EQUIPO_FASE5, [JEFE_FASE5, MIEMBRO_FASE5]);
}

/** Lo mismo para las tareas del equipo entero: su equipo con jefa y dos miembros. */
function sembrarCuentasResponsables(): void {
  sembrarEquipo("prueba del equipo entero", EQUIPO_RESPONSABLES, [JEFE_RESPONSABLES, MIEMBRO_A_RESPONSABLES, MIEMBRO_B_RESPONSABLES]);
}

/**
 * Un equipo con sus cuentas, y las cuentas sin equipo, por SQL (antes de arrancar el Worker).
 * Cada cuenta del equipo recibe su pertenencia abierta (como la migración 0007 y el alta por la
 * API) desde `DESDE_EQUIPO_SIEMBRA`, antes de cualquier fecha de los recorridos: sin ella no
 * vería las tareas del equipo entero ni contaría en sus cifras.
 */
function sembrarEquipo(fase: string, equipo: string, delEquipo: { nombre: string; correo: string; rol: string }[], sinEquipo: { nombre: string; correo: string; rol: string }[] = []): void {
  const lit = (texto: string | number) => (typeof texto === "number" ? String(texto) : `'${texto.replaceAll("'", "''")}'`);
  const instante = "2026-11-10T12:00:00Z";
  const archivo = join(RAIZ, DIRECTORIO_DATOS, "equipo.sql.tmp");
  const insertar = (c: { nombre: string; correo: string; rol: string }, equipoId: string) =>
    `INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, debe_cambiar_contrasena, activo, creado_en)
     VALUES (${equipoId}, ${lit(c.nombre)}, ${lit(c.correo)}, ${lit(c.rol)}, ${lit(HASH_PRUEBA)}, 0, 1, ${lit(instante)});`;
  const cuentas = [
    ...delEquipo.map((c) => insertar(c, `(SELECT id FROM equipos WHERE nombre = ${lit(equipo)})`)),
    ...sinEquipo.map((c) => insertar(c, "NULL")),
  ].join(" ");
  const pertenencias = delEquipo.length === 0 ? "" : `INSERT INTO pertenencias (usuario_id, equipo_id, desde)
     SELECT id, equipo_id, ${lit(DESDE_EQUIPO_SIEMBRA)} FROM usuarios WHERE correo IN (${delEquipo.map((c) => lit(c.correo)).join(", ")});`;
  writeFileSync(archivo, `INSERT INTO equipos (nombre, creado_en) VALUES (${lit(equipo)}, ${lit(instante)}); ${cuentas} ${pertenencias}`);
  const persistir = ["--local", "--persist-to", DIRECTORIO_DATOS];
  try {
    ejecutar(`Sembrar el equipo y las cuentas de la ${fase}`, process.execPath, [CLI, "d1", "execute", NOMBRE_BD, ...persistir, "--file", archivo]);
  } finally {
    rmSync(archivo, { force: true });
  }
}

/** La cuenta del recorrido del MCP, en su propio equipo. */
function sembrarCuentasMcp(): void {
  sembrarEquipo("prueba del MCP", EQUIPO_MCP, [MIEMBRO_MCP]);
}

/** Las cuentas del recorrido de ausencias: su equipo con jefa, ausente y suplente, y una administradora sin equipo. */
function sembrarCuentasAusencias(): void {
  sembrarEquipo("prueba de ausencias", EQUIPO_AUSENCIAS, [JEFE_AUSENCIAS, AUSENTE_AUSENCIAS, SUPLENTE_AUSENCIAS], [ADMIN_AUSENCIAS]);
}

/** Petición a la API del Worker del recorrido, como la haría la interfaz de esa persona. */
async function pedirApi(metodo: string, ruta: string, correo: string, opciones: { cookie?: string; cuerpo?: unknown } = {}): Promise<Response> {
  const encabezados: Record<string, string> = { "X-Dev-Correo": correo, Origin: BASE };
  if (opciones.cookie) encabezados.Cookie = opciones.cookie;
  if (opciones.cuerpo !== undefined) encabezados["Content-Type"] = "application/json";
  return fetch(`${BASE}${ruta}`, { method: metodo, headers: encabezados, body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo) });
}

/** Deja activa la verificación en dos pasos de una cuenta sembrada y devuelve su clave. */
async function activarTotpPorApi(cuenta: { correo: string }): Promise<string> {
  const entrada = await pedirApi("POST", "/api/sesion", cuenta.correo, { cuerpo: { correo: cuenta.correo, contrasena: CONTRASENA_PRUEBA } });
  if (entrada.status !== 200) throw new Error(`No se pudo iniciar sesión con ${cuenta.correo} (${entrada.status})`);
  const cookie = cookieDe(entrada);
  const inicio = await pedirApi("POST", "/api/yo/totp", cuenta.correo, { cookie });
  if (inicio.status !== 200) throw new Error(`No se pudo iniciar la verificación de ${cuenta.correo} (${inicio.status})`);
  const secreto = secretoDeUri(((await inicio.json()) as { uri: string }).uri);
  const confirmacion = await pedirApi("POST", "/api/yo/totp", cuenta.correo, {
    cookie,
    // El del paso anterior (todavía vale): el del momento queda libre para el primer inicio de
    // sesión del recorrido, porque Kairos no acepta un código dos veces.
    cuerpo: { codigo: codigoTotp(secreto, Date.now() - PASO_TOTP_MS), contrasena: CONTRASENA_PRUEBA },
  });
  if (confirmacion.status !== 200) throw new Error(`No se pudo confirmar la verificación de ${cuenta.correo} (${confirmacion.status})`);
  await pedirApi("DELETE", "/api/sesion", cuenta.correo, { cookie });
  return secreto;
}

function arrancarWrangler(vapid: ParVapid): ChildProcess {
  const args = [
    CLI, "dev",
    "--ip", "127.0.0.1",
    "--port", String(PUERTO),
    "--persist-to", DIRECTORIO_DATOS,
    // wrangler.toml declara un dominio en [[routes]]; sin esto, wrangler haría que el Worker
    // viera las peticiones locales como si llegaran a ese dominio y el modo dev (solo localhost)
    // no se activaría.
    "--infer-origin-from-routes=false",
    "--var", "ACCESS_MODO:dev",
    "--var", `CLAVE_TOTP:${CLAVE_TOTP_PRUEBA}`,
    // Los tres roles obligados, como en producción; se fija aquí (anula a wrangler.toml) para
    // que el recorrido no dependa de lo que se decida allí.
    "--var", "TOTP_OBLIGATORIO_ROLES:admin,jefe,miembro",
    // Avisos: el cliente de Resend apunta al simulador local (pruebas-api/resend-simulado.ts, que
    // arranca el recorrido de la fase 4 en su propio puerto) con una clave falsa. NUNCA a la API
    // real de Resend.
    "--var", `RESEND_URL:http://127.0.0.1:${PUERTO_RESEND}/emails`,
    "--var", "RESEND_API_KEY:prueba",
    // Notificaciones: un par VAPID nuevo en cada corrida (NUNCA se usa fuera de las pruebas).
    "--var", `VAPID_PUBLICA:${vapid.publica}`,
    "--var", `VAPID_PRIVADA:${vapid.privada}`,
    // MCP: el consentimiento redirige a una dirección local que responde la prueba (NUNCA al
    // dominio real de `kairos-mcp`).
    "--var", `URL_MCP:${URL_MCP_E2E}`,
    // Con este secreto la prueba del MCP llama a la API como lo haría `kairos-mcp`, que aquí no corre.
    "--var", `MCP_INTERNO:${MCP_INTERNO_PRUEBA}`,
    "--show-interactive-dev-session=false",
  ];
  return spawn(process.execPath, args, {
    cwd: RAIZ,
    env: entornoWrangler(),
    stdio: ["ignore", "ignore", "inherit"],
    detached: process.platform !== "win32",
  });
}

async function esperarSalud(proceso: ChildProcess): Promise<void> {
  const limite = Date.now() + ESPERA_MAXIMA_MS;
  while (Date.now() < limite) {
    if (proceso.exitCode !== null) throw new Error(`wrangler dev terminó antes de responder (código ${proceso.exitCode})`);
    try {
      if ((await fetch(`${BASE}/api/salud`)).ok) return;
    } catch {
      // Aún no escucha.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`wrangler dev no respondió en ${ESPERA_MAXIMA_MS / 1000} s`);
}

/** globalSetup de Playwright: lo que devuelve es el globalTeardown. */
export default async function preparar(): Promise<() => void> {
  await exigirPuertoLibre();
  compilarInterfaz();
  const temporal = prepararBase();
  sembrarCuentasFase2();
  sembrarCuentasFase3();
  sembrarCuentasFase4();
  sembrarCuentasFase5();
  sembrarCuentasResponsables();
  sembrarCuentasMcp();
  sembrarCuentasAusencias();
  // wrangler (y workerd) se lanzan ANTES de poner la temporal en el entorno: no la heredan.
  wrangler = arrancarWrangler(parVapid());
  process.env[VARIABLE_TEMPORAL] = temporal;
  try {
    await esperarSalud(wrangler);
    // La verificación en dos pasos es obligatoria para los tres roles: se deja activa por la API
    // (la misma que usa la interfaz) y las claves pasan a la prueba por el entorno, sin imprimirse.
    const cuentas: CuentasFase2 = {
      jefe: { ...JEFE_FASE2, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_FASE2) },
      miembro: { ...MIEMBRO_FASE2, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_FASE2) },
    };
    process.env[VARIABLE_CUENTAS_FASE2] = JSON.stringify(cuentas);
    const cuentasFase3: CuentasFase3 = {
      admin: { ...ADMIN_FASE3, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(ADMIN_FASE3) },
      jefe: { ...JEFE_FASE3, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_FASE3) },
      miembro: { ...MIEMBRO_FASE3, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_FASE3) },
    };
    process.env[VARIABLE_CUENTAS_FASE3] = JSON.stringify(cuentasFase3);
    const cuentasFase4: CuentasFase4 = {
      admin: { ...ADMIN_FASE4, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(ADMIN_FASE4) },
      jefe: { ...JEFE_FASE4, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_FASE4) },
      miembro: { ...MIEMBRO_FASE4, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_FASE4) },
    };
    process.env[VARIABLE_CUENTAS_FASE4] = JSON.stringify(cuentasFase4);
    const cuentasFase5: CuentasFase5 = {
      jefe: { ...JEFE_FASE5, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_FASE5) },
      miembro: { ...MIEMBRO_FASE5, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_FASE5) },
    };
    process.env[VARIABLE_CUENTAS_FASE5] = JSON.stringify(cuentasFase5);
    const cuentasResponsables: CuentasResponsables = {
      jefe: { ...JEFE_RESPONSABLES, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_RESPONSABLES) },
      miembroA: { ...MIEMBRO_A_RESPONSABLES, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_A_RESPONSABLES) },
      miembroB: { ...MIEMBRO_B_RESPONSABLES, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_B_RESPONSABLES) },
    };
    process.env[VARIABLE_CUENTAS_RESPONSABLES] = JSON.stringify(cuentasResponsables);
    const cuentasMcp: CuentasMcp = {
      miembro: { ...MIEMBRO_MCP, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(MIEMBRO_MCP) },
    };
    process.env[VARIABLE_CUENTAS_MCP] = JSON.stringify(cuentasMcp);
    const cuentasAusencias: CuentasAusencias = {
      admin: { ...ADMIN_AUSENCIAS, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(ADMIN_AUSENCIAS) },
      jefe: { ...JEFE_AUSENCIAS, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(JEFE_AUSENCIAS) },
      ausente: { ...AUSENTE_AUSENCIAS, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(AUSENTE_AUSENCIAS) },
      suplente: { ...SUPLENTE_AUSENCIAS, contrasena: CONTRASENA_PRUEBA, secreto: await activarTotpPorApi(SUPLENTE_AUSENCIAS) },
    };
    process.env[VARIABLE_CUENTAS_AUSENCIAS] = JSON.stringify(cuentasAusencias);
  } catch (error) {
    detener(wrangler);
    throw error;
  }
  return () => detener(wrangler);
}
