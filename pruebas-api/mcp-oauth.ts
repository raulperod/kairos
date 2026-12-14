// Ayudantes del OAuth de `kairos-mcp` de punta a punta (`mcp-oauth.test.ts`,
// `mcp-herramientas.test.ts`): registro dinámico, `/autorizar` → consentimiento en Kairos →
// `/autorizar/fin` → código → `/token`.
import { createHash, randomBytes } from "node:crypto";
import { expect } from "vitest";
import { AHORA, como, personas } from "./actividades";
import { BASE, RECURSO_MCP, URL_MCP_PRUEBA } from "./base";
import { type SesionSembrada, activarTotp, codigoTotp } from "./semillas";

/** Tiempo de una prueba que recorre el flujo OAuth completo. */
export const LENTA = 60_000;
export const REDIRECCION = "https://claude.ai/api/mcp/auth_callback";
export const EMISOR = "https://mcp.example.com";
const AMBOS = "pendientes:leer pendientes:escribir";

export interface ConTotp extends SesionSembrada {
  secreto: string;
}

/** Una persona nueva con sesión en `AHORA` y su TOTP activo (aceptar lo pide). */
export async function conTotp(): Promise<ConTotp> {
  const [p] = await personas([{}]);
  const { secreto } = await activarTotp(p.correo, p.cookie, AHORA);
  return { ...p, secreto };
}

/**
 * Una IP de documentación (2001:db8::/32) distinta en cada llamada, como `CF-Connecting-IP`: las
 * rutas públicas de `kairos-mcp` se limitan por IP (20 o 30 por minuto) y toda la suite sale de
 * 127.0.0.1. En local, wrangler respeta el encabezado si ya viene; en Cloudflare lo pone el borde.
 */
export function ipDePrueba(): string {
  const [a, b, c] = [...randomBytes(6).toString("hex").match(/.{4}/g)!];
  return `2001:db8:${a}:${b}::${c}`;
}

/** Petición a `kairos-mcp` sin seguir redirecciones, desde una IP nueva salvo que `init` traiga una. */
export function mcp(ruta: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", ipDePrueba());
  return fetch(`${URL_MCP_PRUEBA}${ruta}`, { redirect: "manual", ...init, headers });
}

/** Registro dinámico de un cliente público; devuelve su `client_id`. */
export async function registrar(nombre = "IA de prueba"): Promise<string> {
  const r = await mcp("/registro", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: nombre,
      redirect_uris: [REDIRECCION],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  expect(r.status).toBe(201);
  const cuerpo = (await r.json()) as { client_id: string };
  expect(cuerpo.client_id).toBeTruthy();
  return cuerpo.client_id;
}

export interface Pkce {
  verificador: string;
  reto: string;
}

export function pkce(): Pkce {
  const verificador = randomBytes(32).toString("base64url");
  return { verificador, reto: createHash("sha256").update(verificador).digest("base64url") };
}

export function consultaDeAutorizacion(clienteId: string, extra: Record<string, string> = {}): string {
  return new URLSearchParams({
    response_type: "code",
    client_id: clienteId,
    redirect_uri: REDIRECCION,
    scope: AMBOS,
    state: "estado-de-la-ia",
    resource: RECURSO_MCP,
    ...extra,
  }).toString();
}

/** `/autorizar` con PKCE → id de la solicitud (tras comprobar la redirección a `/conectar`). */
export async function pedirAutorizacion(clienteId: string, p: Pkce): Promise<string> {
  const r = await mcp(
    `/autorizar?${consultaDeAutorizacion(clienteId, { code_challenge: p.reto, code_challenge_method: "S256" })}`,
  );
  expect(r.status).toBe(302);
  const destino = r.headers.get("location") ?? "";
  const prefijo = `${BASE}/conectar?solicitud=`;
  expect(destino.startsWith(prefijo), destino).toBe(true);
  const id = decodeURIComponent(destino.slice(prefijo.length));
  expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return id;
}

/** Acepta (con el código TOTP; `soloLectura` niega la escritura) o rechaza; devuelve `redirigir_a`. */
export async function decidir(quien: ConTotp, id: string, aceptar: boolean, soloLectura = false): Promise<string> {
  const cuerpo = aceptar
    ? { decision: "aceptar", codigo: codigoTotp(quien.secreto, AHORA), ...(soloLectura && { solo_lectura: true }) }
    : { decision: "rechazar" };
  const r = await como(quien, "POST", `/api/conexiones/solicitudes/${encodeURIComponent(id)}`, cuerpo);
  expect(r.status).toBe(200);
  const { redirigir_a } = (await r.json()) as { redirigir_a: string };
  expect(redirigir_a.startsWith(`${URL_MCP_PRUEBA}/autorizar/fin?`), redirigir_a).toBe(true);
  return redirigir_a;
}

/** Sigue `redirigir_a` (la ruta de `kairos-mcp`) sin seguir la redirección final. */
export function seguir(redirigirA: string): Promise<Response> {
  return fetch(redirigirA, { redirect: "manual", headers: { "CF-Connecting-IP": ipDePrueba() } });
}

export function token(cuerpo: Record<string, string>): Promise<Response> {
  return mcp("/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(cuerpo).toString(),
  });
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  token_type: string;
}

/** Flujo completo hasta los tokens; devuelve también la conexión y el ticket usado. */
export async function conectar(quien: ConTotp, soloLectura = false) {
  const clienteId = await registrar();
  const p = pkce();
  const solicitud = await pedirAutorizacion(clienteId, p);
  const redirigirA = await decidir(quien, solicitud, true, soloLectura);
  const fin = await seguir(redirigirA);
  expect(fin.status).toBe(302);
  const destino = new URL(fin.headers.get("location") ?? "");
  expect(`${destino.origin}${destino.pathname}`).toBe(REDIRECCION);
  const codigo = destino.searchParams.get("code") ?? "";
  const r = await token({
    grant_type: "authorization_code",
    code: codigo,
    redirect_uri: REDIRECCION,
    client_id: clienteId,
    code_verifier: p.verificador,
    resource: RECURSO_MCP,
  });
  expect(r.status).toBe(200);
  const tokens = (await r.json()) as Tokens;
  return { clienteId, solicitud, redirigirA, destino, codigo, tokens };
}
