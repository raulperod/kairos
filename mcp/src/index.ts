// Worker `kairos-mcp`: servidor MCP remoto de Kairos, en la dirección de `URL_MCP` (fuera de
// Access). Hace el OAuth 2.1 con `workers-oauth-provider` y atiende `/mcp`; la autorización la
// decide el usuario en la web de Kairos (`/conectar`).
//
// Verificación del SDK (Tarea 5, paso 1; 2026-12-13, paquetes instalados en mcp/node_modules):
// - `@cloudflare/workers-oauth-provider` 1.4.2 (npm, 2026-12-09). Su README declara la
//   autorización MCP 2026-07-28 y OAuth 2.1. Confirmado en `docs/authorization-server.md` y en
//   los tipos:
//   · Client ID Metadata Documents: sí (`clientIdMetadataDocumentEnabled`, exige la bandera
//     `global_fetch_strictly_public`; solo entonces publica `client_id_metadata_document_supported`).
//   · Registro dinámico (RFC 7591): sí (`clientRegistrationEndpoint`).
//   · Recursos (RFC 8707/9728): sí. En `OAuthProvider` (un solo Worker) se configura con
//     `resourceMetadata.resource`; la opción `resources` es de `OAuthAuthorizationServer` (roles
//     separados). Cada token queda atado a ese recurso y se rechaza otro.
//   · `revokeGrant(grantId, userId)`: sí, borra el grant y sus tokens.
//   · PKCE: solo S256, obligatorio para clientes públicos (aquí también para los confidenciales).
//   · Vigencias: `accessTokenTTL` (por omisión 1 h) y `refreshTokenTTL` (30 días); el refresh rota
//     en cada uso.
// - `agents` 0.36.0 (npm, 2026-12-10): `createMcpHandler` de `agents/mcp/server` es sin estado y
//   sirve la revisión MCP 2026-07-28 y, en el mismo endpoint, a los clientes 2025-era
//   (`legacy: "stateless"`). Pide el SDK v2 `@modelcontextprotocol/server` 2.4.0 (dependencia par
//   exacta, no `@modelcontextprotocol/sdk` 1.x, que solo llega a 2025-11-25) y `nodejs_compat`
//   (usa `AsyncLocalStorage`).
// Nada faltó: no hizo falta caer a 2025-11-25 con solo registro dinámico.
import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { SCOPES, autorizar, finalizar } from "./autorizacion";
import { emisor, recurso } from "./direccion";
import { atenderInterno, esRutaInterna } from "./interno";
import { acotarRegistro, limitarPorIp } from "./limite-ip";
import { atenderMcp } from "./servidor";
import type { Env } from "./tipos";

const HORA_S = 60 * 60;
const DIA_S = 24 * HORA_S;

/** Rutas que no son de la API protegida: autorización y rutas internas. */
const manejadorPorOmision: ExportedHandler<Env> = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (esRutaInterna(pathname)) return atenderInterno(request, env);
    if (request.method === "GET" && pathname === "/autorizar") return autorizar(request, env);
    if (request.method === "GET" && pathname === "/autorizar/fin") return finalizar(request, env);
    return new Response("No encontrado", { status: 404 });
  },
};

/**
 * `/mcp` con token válido: el proveedor ya respondió 401 (con `WWW-Authenticate`) a la petición
 * sin token o con uno inválido, vencido o de otra audiencia, y dejó la conexión en `ctx.props`.
 */
const manejadorMcp = {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return atenderMcp(request, env, ctx);
  },
};

/**
 * El proveedor OAuth de una dirección pública: el recurso (audiencia de todo token) es
 * `<URL_MCP>/mcp` y el emisor, este mismo Worker.
 */
function crearProveedor(env: Env) {
  return new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: manejadorMcp,
    defaultHandler: manejadorPorOmision,
    authorizeEndpoint: "/autorizar",
    tokenEndpoint: "/token",
    clientRegistrationEndpoint: "/registro",
    scopesSupported: SCOPES,
    resourceMetadata: { resource: recurso(env), authorization_servers: [emisor(env)] },
    // Lo que la IA pide de entrada: los dos scopes (también los anuncia el desafío del 401, que los
    // clientes MCP usan para pedir). Al aceptar, el usuario puede negar la escritura («Solo lectura»).
    requiredScopes: SCOPES,
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: HORA_S,
    refreshTokenTTL: 30 * DIA_S,
  });
}

/** El proveedor se crea una vez por dirección: `URL_MCP` llega con la primera petición. */
let proveedorActual: { direccion: string; proveedor: ReturnType<typeof crearProveedor> } | undefined;

function proveedorDe(env: Env) {
  const direccion = emisor(env);
  if (proveedorActual?.direccion !== direccion) {
    proveedorActual = { direccion, proveedor: crearProveedor(env) };
  }
  return proveedorActual.proveedor;
}

/** Antes del proveedor, sin tocar D1 ni KV: los límites por IP de las rutas públicas y el tamaño de un registro. */
export default {
  async fetch(request, env, ctx) {
    const limite = await limitarPorIp(request, env);
    if (limite) return limite;
    const acotada = await acotarRegistro(request);
    return acotada instanceof Response ? acotada : proveedorDe(env).fetch(acotada, env, ctx);
  },
} satisfies ExportedHandler<Env>;
