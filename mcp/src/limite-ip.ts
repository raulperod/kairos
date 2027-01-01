// Límites por IP de las rutas públicas sin autenticar: `/autorizar`, `/autorizar/fin`, `/registro`
// y `/token`. Se cuentan antes de que el proveedor OAuth o `autorizar` toquen D1 o KV, para que
// nadie agote las cuotas (peticiones, escrituras en D1 y KV) que este Worker comparte con Kairos.
// Como los de `/mcp`, son aproximados y por ubicación (Rate Limiting de `mcp/wrangler.toml`).
import { paginaDeError } from "./autorizacion";
import { PERIODO_LIMITE_S } from "./limites";
import type { Env } from "./tipos";

/** Lo más que puede medir el cuerpo de `/registro`: sus datos se guardan 90 días en KV. */
export const MAXIMO_REGISTRO_BYTES = 16 * 1024;

/** Llave de la IP cuando falta `CF-Connecting-IP` (en Cloudflare siempre llega). */
export const IP_DESCONOCIDA = "desconocida";

interface RutaLimitada {
  limitador: "LIMITE_IP_AUTORIZAR" | "LIMITE_IP_TOKEN";
  /** Ruta OAuth que lee una máquina (error JSON) o una que abre el navegador (página). */
  json: boolean;
}

/** Cada ruta lleva su propia cuenta (la llave incluye la ruta). */
const RUTAS: Record<string, RutaLimitada> = {
  "/autorizar": { limitador: "LIMITE_IP_AUTORIZAR", json: false },
  "/registro": { limitador: "LIMITE_IP_AUTORIZAR", json: true },
  "/token": { limitador: "LIMITE_IP_TOKEN", json: true },
  "/autorizar/fin": { limitador: "LIMITE_IP_TOKEN", json: false },
};

/**
 * Lo que identifica a quien llama: la IPv4 completa, o el bloque /48 de una IPv6 (sus primeros tres
 * grupos). Quien tiene una red IPv6 puede estrenar dirección en cada petición, pero no de bloque.
 */
export function origenDe(ip: string): string {
  if (!ip.includes(":")) return ip;
  const ipv4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (ipv4) return ipv4[1];
  const [antes, despues] = ip.toLowerCase().split("::");
  const inicio = antes ? antes.split(":") : [];
  const fin = despues ? despues.split(":") : [];
  const ceros = despues === undefined ? [] : Array<string>(Math.max(0, 8 - inicio.length - fin.length)).fill("0");
  const grupos = [...inicio, ...ceros, ...fin].slice(0, 3).map((g) => g.replace(/^0+(?=.)/, ""));
  return `${grupos.join(":")}::/48`;
}

/**
 * La petición a `/registro` con su cuerpo ya leído, o un 413 si pasa de [`MAXIMO_REGISTRO_BYTES`]:
 * deja de leer al pasarlo, diga lo que diga `Content-Length`. Las demás pasan igual.
 */
export async function acotarRegistro(request: Request): Promise<Request | Response> {
  if (request.method !== "POST" || new URL(request.url).pathname !== "/registro" || !request.body) return request;
  const lector = request.body.getReader();
  const partes: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAXIMO_REGISTRO_BYTES) {
      await lector.cancel().catch(() => undefined);
      return Response.json(
        { error: "invalid_client_metadata", error_description: "Los datos de la app son demasiado largos." },
        { status: 413, headers: { "Cache-Control": "no-store" } },
      );
    }
    partes.push(value);
  }
  const cuerpo = new Uint8Array(bytes);
  let desde = 0;
  for (const parte of partes) {
    cuerpo.set(parte, desde);
    desde += parte.byteLength;
  }
  return new Request(request.url, { method: "POST", headers: request.headers, body: cuerpo });
}

/**
 * Cuenta la petición por `"<ruta>:<origen>"` (ver [`origenDe`]) si es de una ruta limitada. `null` si cabe (o no se
 * limita); si no, la respuesta 429 con `Retry-After`. El preflight `OPTIONS` no cuenta.
 */
export async function limitarPorIp(request: Request, env: Env): Promise<Response | null> {
  if (request.method === "OPTIONS") return null;
  const { pathname } = new URL(request.url);
  const ruta = Object.hasOwn(RUTAS, pathname) ? RUTAS[pathname] : undefined;
  if (!ruta) return null;
  const ip = origenDe(request.headers.get("CF-Connecting-IP")?.trim() || IP_DESCONOCIDA);
  const { success } = await env[ruta.limitador].limit({ key: `${pathname}:${ip}` });
  if (success) return null;
  return ruta.json ? errorJson() : pagina();
}

function errorJson(): Response {
  return Response.json(
    { error: "slow_down", error_description: "Demasiadas solicitudes desde esta dirección; intenta de nuevo en un minuto." },
    { status: 429, headers: { "Retry-After": String(PERIODO_LIMITE_S), "Cache-Control": "no-store" } },
  );
}

function pagina(): Response {
  const respuesta = paginaDeError(
    "Demasiados intentos de conexión desde esta dirección. Espera un minuto y vuelve a intentarlo desde tu app de IA.",
    429,
  );
  respuesta.headers.set("Retry-After", String(PERIODO_LIMITE_S));
  return respuesta;
}
