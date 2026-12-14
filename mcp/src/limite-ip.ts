// Límites por IP de las rutas públicas sin autenticar: `/autorizar`, `/autorizar/fin`, `/registro`
// y `/token`. Se cuentan antes de que el proveedor OAuth o `autorizar` toquen D1 o KV, para que
// nadie agote las cuotas (peticiones, escrituras en D1 y KV) que este Worker comparte con Kairos.
// Como los de `/mcp`, son aproximados y por ubicación (Rate Limiting de `mcp/wrangler.toml`).
import { paginaDeError } from "./autorizacion";
import { PERIODO_LIMITE_S } from "./limites";
import type { Env } from "./tipos";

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
 * Cuenta la petición por `"<ruta>:<IP>"` si es de una ruta limitada. `null` si cabe (o no se
 * limita); si no, la respuesta 429 con `Retry-After`. El preflight `OPTIONS` no cuenta.
 */
export async function limitarPorIp(request: Request, env: Env): Promise<Response | null> {
  if (request.method === "OPTIONS") return null;
  const { pathname } = new URL(request.url);
  const ruta = Object.hasOwn(RUTAS, pathname) ? RUTAS[pathname] : undefined;
  if (!ruta) return null;
  const ip = request.headers.get("CF-Connecting-IP")?.trim() || IP_DESCONOCIDA;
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
