// Las herramientas de `/mcp` de punta a punta, con los dos Workers locales y tokens reales del
// flujo OAuth: 401 con `WWW-Authenticate`, scopes, aislamiento, el flujo de escritura con la
// bitácora, texto hostil, «hoy» en Hermosillo y el límite por minuto.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { como, crearSerie } from "./actividades";
import { URL_MCP_PRUEBA } from "./base";
import { DIRECTORIO_DATOS, RAIZ, lit, sql } from "./bd";
import { type ConTotp, LENTA, conTotp, conectar } from "./mcp-oauth";

/**
 * `resource_metadata` que anuncia todo 401 de `/mcp`. El Worker la escribe con su origen real
 * (https://mcp.example.com); `wrangler dev` reescribe ese origen al local en los encabezados.
 */
const METADATOS = new RegExp(
  `resource_metadata="(https://mcp\\.example\\.com|${URL_MCP_PRUEBA.replaceAll(".", "\\.")})` +
    `/\\.well-known/oauth-protected-resource/mcp"`,
);
const NO_EXISTE = "Esa actividad no existe";
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** Fecha `AAAA-MM-DD` de ahora en America/Hermosillo. */
function hoyEnHermosillo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Hermosillo" }).format(new Date());
}

function tituloUnico(base: string): string {
  return `${base} ${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function cuentaSeries(titulo: string): number {
  return Number(sql(`SELECT count(*) AS n FROM series WHERE titulo = ${lit(titulo)}`)[0].n);
}

/** `POST /mcp` (MCP 2026-07-28) con el token, sin seguir redirecciones. */
function postMcp(token: string | null, cuerpo: unknown, extra: Record<string, string> = {}): Promise<Response> {
  const encabezados: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    ...extra,
  };
  if (token !== null) encabezados.Authorization = `Bearer ${token}`;
  return fetch(`${URL_MCP_PRUEBA}/mcp`, { method: "POST", headers: encabezados, body: JSON.stringify(cuerpo) });
}

/** El mensaje JSON-RPC de la respuesta, venga como JSON o como SSE. */
async function mensajeDe(respuesta: Response): Promise<Record<string, any>> {
  const texto = await respuesta.text();
  if ((respuesta.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const datos = texto.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    return JSON.parse(datos[datos.length - 1]);
  }
  return JSON.parse(texto);
}

interface Llamada {
  estado: number;
  encabezados: Headers;
  mensaje: Record<string, any>;
  texto?: string;
  datos?: any;
  esError: boolean;
}

/** `tools/call` de `nombre` con `args`. */
async function herramienta(
  token: string | null,
  nombre: string,
  args: Record<string, unknown> = {},
  extra: Record<string, string> = {},
): Promise<Llamada> {
  const r = await postMcp(
    token,
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: nombre, arguments: args, _meta: META } },
    { "Mcp-Method": "tools/call", "Mcp-Name": nombre, ...extra },
  );
  const crudo = await r.clone().text();
  const mensaje = crudo ? await mensajeDe(r) : {};
  const texto: string | undefined = mensaje.result?.content?.[0]?.text;
  let datos: unknown;
  try {
    datos = texto === undefined ? undefined : JSON.parse(texto);
  } catch {
    datos = undefined;
  }
  return { estado: r.status, encabezados: r.headers, mensaje, texto, datos, esError: mensaje.result?.isError === true };
}

/** El 401 de `/mcp`: con `WWW-Authenticate` que apunta a los metadatos del recurso. */
function esperar401(r: Llamada | Response): void {
  const estado = r instanceof Response ? r.status : r.estado;
  const encabezados = r instanceof Response ? r.headers : r.encabezados;
  expect(estado).toBe(401);
  const desafio = encabezados.get("WWW-Authenticate") ?? "";
  expect(desafio).toMatch(/^Bearer /);
  expect(desafio).toMatch(METADATOS);
}

/** Persona con TOTP, su conexión y su token de acceso. */
async function conectada(soloLectura = false): Promise<{ p: ConTotp; token: string; conexion: number }> {
  const p = await conTotp();
  const { clienteId, tokens } = await conectar(p, soloLectura);
  const [{ id }] = sql(`SELECT id FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`);
  return { p, token: tokens.access_token, conexion: Number(id) };
}

/** `wrangler kv` sobre el KV local de `kairos-mcp` (el de las pruebas). */
function kv(args: string[]): string {
  const cli = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  const r = spawnSync(
    process.execPath,
    [cli, "kv", ...args, "--binding", "OAUTH_KV", "--local", "--persist-to", DIRECTORIO_DATOS, "-c", join("mcp", "wrangler.toml")],
    { cwd: RAIZ, encoding: "utf8", env: { ...process.env, CI: "true" } },
  );
  if (r.status !== 0) throw new Error(`wrangler kv ${args[0]} ${args[1]}: ${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** Deja vencido el token de acceso (su `expiresAt` en el pasado), sin tocar nada más. */
function vencer(accessToken: string): void {
  const [usuario, grant] = accessToken.split(":");
  const llaves = JSON.parse(kv(["key", "list", "--prefix", `token:${usuario}:${grant}:`])) as Array<{ name: string }>;
  expect(llaves.length).toBeGreaterThan(0);
  for (const { name } of llaves) {
    const datos = JSON.parse(kv(["key", "get", name, "--text"]));
    datos.expiresAt = 1;
    kv(["key", "put", name, JSON.stringify(datos)]);
  }
}

describe("401 con WWW-Authenticate", () => {
  it("sin token y con un token inválido", async () => {
    const lista = { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META } };
    esperar401(await postMcp(null, lista, { "Mcp-Method": "tools/list" }));
    esperar401(await postMcp("1:abc:def", lista, { "Mcp-Method": "tools/list" }));
    esperar401(await herramienta("no-es-un-token", "pendientes_de_hoy"));
  });

  it("con un token vencido", async () => {
    const { token } = await conectada();
    expect((await herramienta(token, "pendientes_de_hoy")).estado).toBe(200);
    vencer(token);
    esperar401(await herramienta(token, "pendientes_de_hoy"));
  }, LENTA);

  it("revocar en Kairos corta la llamada siguiente", async () => {
    const { p, token, conexion } = await conectada();
    const antes = await herramienta(token, "pendientes_de_hoy");
    expect(antes.estado).toBe(200);
    expect(antes.esError).toBe(false);
    const r = await como(p, "POST", `/api/conexiones/${conexion}/revocar`);
    expect(r.status).toBe(204);
    esperar401(await herramienta(token, "pendientes_de_hoy"));
  }, LENTA);

  it("conexión revocada en D1 aunque el KV conserve el token → 401 sin datos", async () => {
    const { token, conexion } = await conectada();
    expect((await herramienta(token, "pendientes_de_hoy")).estado).toBe(200);
    // Como si el aviso a `kairos-mcp` no hubiera llegado: el grant sigue en el KV.
    sql(`UPDATE conexiones_mcp SET revocada_en = '2026-11-05T12:00:00Z' WHERE id = ${lit(conexion)}`);
    const r = await herramienta(token, "pendientes_de_hoy");
    esperar401(r);
    expect(r.mensaje).toEqual({ error: "invalid_token", error_description: expect.any(String) });
    expect(JSON.stringify(r.mensaje)).not.toContain("secreto");
  }, LENTA);
});

describe("scopes", () => {
  it("token de solo lectura: pendientes_de_hoy funciona y crear_pendiente no existe para la conexión, sin crear", async () => {
    const { token } = await conectada(true);
    const hoy = await herramienta(token, "pendientes_de_hoy");
    expect(hoy.estado).toBe(200);
    expect(hoy.esError).toBe(false);
    const titulo = tituloUnico("Sin permiso");
    const crear = await herramienta(token, "crear_pendiente", { titulo, fecha: hoyEnHermosillo() });
    // Una conexión de solo lectura no ve las herramientas de escritura: el SDK responde que no existe.
    expect(crear.estado).toBe(200);
    expect(crear.mensaje.error?.message).toBe("Tool crear_pendiente not found");
    expect(cuentaSeries(titulo)).toBe(0);
  }, LENTA);
});

describe("aislamiento", () => {
  it("el token de A no ve en buscar_pendientes ni en detalle_pendiente las actividades de B", async () => {
    const a = await conectada();
    const b = await conTotp();
    const marca = tituloUnico("Aislada");
    const hoy = hoyEnHermosillo();
    const deB = await crearSerie(b, { titulo: `${marca} de B`, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: hoy });
    const deA = await herramienta(a.token, "crear_pendiente", { titulo: `${marca} de A`, fecha: hoy });
    expect(deA.esError).toBe(false);

    const busqueda = await herramienta(a.token, "buscar_pendientes", { texto: marca });
    expect(busqueda.esError).toBe(false);
    const ids = (busqueda.datos.pendientes as Array<{ actividad_id: number }>).map((x) => x.actividad_id);
    expect(ids).toContain(deA.datos.actividad_id);
    expect(ids).not.toContain(deB.id);

    const detalle = await herramienta(a.token, "detalle_pendiente", { actividad_id: deB.id });
    expect(detalle.esError).toBe(true);
    expect(detalle.texto).toBe(NO_EXISTE);
    const completar = await herramienta(a.token, "completar_pendiente", { actividad_id: deB.id, fecha: hoy });
    expect(completar.texto).toBe(NO_EXISTE);
  }, LENTA);
});

describe("flujo de escritura", () => {
  it("crear → aparece en pendientes_de_hoy → completar → reabrir → editar título; la bitácora lleva via mcp", async () => {
    const { p, token, conexion } = await conectada();
    const hoy = hoyEnHermosillo();
    const titulo = tituloUnico("Por la IA");

    const creada = await herramienta(token, "crear_pendiente", { titulo, fecha: hoy, prioridad: "alta", notas: "<b>html</b>" });
    expect(creada.esError, creada.texto).toBe(false);
    expect(creada.datos).toMatchObject({ titulo, fecha: hoy, prioridad: "alta", repeticion: "unica" });
    const id = creada.datos.actividad_id as number;

    const deHoy = await herramienta(token, "pendientes_de_hoy");
    expect(deHoy.datos.pendientes).toContainEqual({ actividad_id: id, titulo, fecha: hoy, estado: "pendiente", prioridad: "alta" });

    const completada = await herramienta(token, "completar_pendiente", { actividad_id: id, fecha: hoy, comentario: "Listo" });
    expect(completada.datos).toMatchObject({ actividad_id: id, estado: "completada" });
    const reabierta = await herramienta(token, "reabrir_pendiente", { actividad_id: id, fecha: hoy });
    expect(reabierta.datos).toMatchObject({ actividad_id: id, estado: "pendiente" });
    const nuevo = `${titulo} (editado)`;
    const editada = await herramienta(token, "editar_pendiente", { actividad_id: id, titulo: nuevo });
    expect(editada.datos).toMatchObject({ actividad_id: id, titulo: nuevo });

    const detalle = await herramienta(token, "detalle_pendiente", { actividad_id: id });
    expect(detalle.datos).toMatchObject({ actividad_id: id, titulo: nuevo, notas: "<b>html</b>" });

    const filas = sql(
      `SELECT accion, detalle FROM auditoria WHERE usuario_id = ${lit(p.id)}
         AND accion IN ('serie.crear', 'ocurrencia.completar', 'ocurrencia.reabrir', 'serie.editar') ORDER BY id`,
    );
    expect(filas.map((f) => f.accion)).toEqual(["serie.crear", "ocurrencia.completar", "ocurrencia.reabrir", "serie.editar"]);
    for (const fila of filas) {
      expect(JSON.parse(String(fila.detalle)), String(fila.accion)).toMatchObject({ via: "mcp", conexion_id: conexion });
    }
  }, LENTA);

  it("título de 10 000 caracteres o con caracteres de control → error de validación sin escribir", async () => {
    const { token } = await conectada();
    const hoy = hoyEnHermosillo();
    const enorme = `${tituloUnico("Enorme")} ${"x".repeat(10_000)}`;
    const r1 = await herramienta(token, "crear_pendiente", { titulo: enorme, fecha: hoy });
    expect(r1.esError || r1.mensaje.error !== undefined).toBe(true);
    expect(cuentaSeries(enorme)).toBe(0);

    const conControl = `${tituloUnico("Con")}\u0007control`;
    const r2 = await herramienta(token, "crear_pendiente", { titulo: conControl, fecha: hoy });
    expect(r2.esError).toBe(true);
    expect(r2.texto).toBe("El título no puede tener saltos de línea ni caracteres de control");
    expect(cuentaSeries(conControl)).toBe(0);
  }, LENTA);
});

describe("fecha movida", () => {
  it("se crea con si_no_habil y se lee con su fecha original, pasa_a y movida_por", async () => {
    const { token } = await conectada();
    const titulo = tituloUnico("Corte del 15");
    // Lejos en el futuro para no depender del reloj: el 15 de mayo de 2100 es sábado.
    const creada = await herramienta(token, "crear_pendiente", {
      titulo, fecha: "2100-05-01", recurrencia: { tipo: "mensual_dia", dia_mes: 15, si_no_habil: "anterior" },
    });
    expect(creada.esError, creada.texto).toBe(false);
    const { datos } = await herramienta(token, "detalle_pendiente", {
      actividad_id: creada.datos.actividad_id, fecha: "2100-05-15",
    });
    const movida = { fecha: "2100-05-15", pasa_a: "2100-05-14", movida_por: "sábado" };
    expect(datos.repeticion.si_no_habil).toBe("anterior");
    expect(datos.proximas[0]).toEqual(movida);
    expect(datos.ocurrencia).toMatchObject(movida);
    expect(datos.ocurrencia).not.toHaveProperty("pospuesta_a");
  }, LENTA);
});

describe("hoy", () => {
  it("pendientes_de_hoy trae hoy de Hermosillo aunque la petición diga otra zona", async () => {
    const { token } = await conectada();
    const antes = hoyEnHermosillo();
    const r = await herramienta(
      token,
      "pendientes_de_hoy",
      { zona: "Asia/Tokyo" },
      { "Time-Zone": "Asia/Tokyo", "X-Zona-Horaria": "Asia/Tokyo", "X-Dev-Ahora": "0" },
    );
    const despues = hoyEnHermosillo();
    expect(r.esError).toBe(false);
    expect([antes, despues]).toContain(r.datos.hoy);
  }, LENTA);
});

describe("límite por minuto", () => {
  it("21 escrituras seguidas de la misma app → la 21.ª responde 429 con Retry-After", async () => {
    const { p, token } = await conectada();
    const hoy = hoyEnHermosillo();
    const serie = await crearSerie(p, { titulo: tituloUnico("Límite"), regla_tipo: "unica", fecha_inicio: hoy });
    // Las ventanas del limitador local van alineadas al minuto del reloj: se empieza lejos del cambio.
    const segundo = new Date().getSeconds();
    if (segundo > 35) await new Promise((r) => setTimeout(r, (60 - segundo) * 1000 + 500));
    for (let i = 0; i < 20; i++) {
      const accion = i % 2 === 0 ? "completar_pendiente" : "reabrir_pendiente";
      const r = await herramienta(token, accion, { actividad_id: serie.id, fecha: hoy });
      expect(r.estado, `${i + 1}.ª`).toBe(200);
      expect(r.esError, `${i + 1}.ª: ${r.texto}`).toBe(false);
    }
    const r = await herramienta(token, "completar_pendiente", { actividad_id: serie.id, fecha: hoy });
    expect(r.estado).toBe(429);
    const espera = Number(r.encabezados.get("Retry-After"));
    expect(espera).toBeGreaterThan(0);
    expect(r.mensaje.error.message).toBe(`Llegaste al límite de uso; intenta de nuevo en ${espera} segundos`);
  }, 120_000);
});
