/** Puerto y dirección del `wrangler dev` que levanta el globalSetup. */
export const PUERTO = 8799;
export const BASE = `http://127.0.0.1:${PUERTO}`;
/** Secreto de prueba del modo interno MCP (`X-Kairos-Interno`): NUNCA se usa fuera de las pruebas. */
export const MCP_INTERNO_PRUEBA = "secreto-interno-mcp-de-prueba";
/** Puerto del `wrangler dev` de `kairos-mcp` (mcp/wrangler.toml), que levanta el mismo globalSetup. */
export const PUERTO_MCP = 8798;
/**
 * `URL_MCP` de las pruebas: base de `redirigir_a` del consentimiento y dirección local de
 * `kairos-mcp`.
 */
export const URL_MCP_PRUEBA = `http://127.0.0.1:${PUERTO_MCP}`;
/**
 * Recurso (audiencia) de los tokens de `kairos-mcp`. En local el Worker ve las peticiones como si
 * llegaran a https://mcp.example.com (origen inferido de su ruta de mcp/wrangler.toml), y su `URL_MCP` es esa misma dirección.
 */
export const RECURSO_MCP = "https://mcp.example.com/mcp";
