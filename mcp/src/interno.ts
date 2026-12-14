// Rutas internas de `kairos-mcp`, que solo llama Kairos por su Service Binding `MCP` con el secreto
// compartido `MCP_INTERNO`. Sin el secreto correcto no existen: 404.
import type { Env } from "./tipos";

/** Encabezado con el secreto compartido, el mismo que usa Kairos (`api/src/auth/mcp.rs`). */
export const ENCABEZADO_INTERNO = "X-Kairos-Interno";

/**
 * `true` si `recibido` es el secreto esperado. Compara los SHA-256 de ambos en tiempo constante;
 * sin secreto configurado, nunca.
 */
export async function secretoValido(recibido: string | null, esperado: string | undefined): Promise<boolean> {
  if (!esperado || recibido === null) return false;
  const [a, b] = await Promise.all([resumen(recibido), resumen(esperado)]);
  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a[i] ^ b[i];
  return diferencia === 0;
}

async function resumen(texto: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto)));
}

/** `true` si la ruta es interna (`/interno/...`). */
export function esRutaInterna(pathname: string): boolean {
  return pathname === "/interno" || pathname.startsWith("/interno/");
}

/**
 * Atiende `/interno/*`. Hoy solo `POST /interno/revocar {grant_id, usuario_id}`: borra el grant de
 * una conexión revocada o reemplazada en Kairos, con sus tokens → 204.
 */
export async function atenderInterno(request: Request, env: Env): Promise<Response> {
  if (!(await secretoValido(request.headers.get(ENCABEZADO_INTERNO), env.MCP_INTERNO))) {
    return new Response("No encontrado", { status: 404 });
  }
  const { pathname } = new URL(request.url);
  if (pathname !== "/interno/revocar") return new Response("No encontrado", { status: 404 });
  if (request.method !== "POST") {
    return new Response("Método no permitido", { status: 405, headers: { Allow: "POST" } });
  }
  let cuerpo: unknown;
  try {
    cuerpo = await request.json();
  } catch {
    return new Response("El cuerpo no es JSON", { status: 400 });
  }
  const { grant_id, usuario_id } = (cuerpo ?? {}) as { grant_id?: unknown; usuario_id?: unknown };
  // El proveedor arma sus llaves de KV con `usuario:grant`: nada de `:` ni otros separadores.
  const grantValido = typeof grant_id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(grant_id);
  const usuarioValido = typeof usuario_id === "number" && Number.isSafeInteger(usuario_id) && usuario_id > 0;
  if (!grantValido || !usuarioValido) {
    return new Response("Faltan grant_id o usuario_id válidos", { status: 400 });
  }
  await env.OAUTH_PROVIDER.revokeGrant(grant_id, String(usuario_id));
  return new Response(null, { status: 204 });
}
