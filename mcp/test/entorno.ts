// Ayudantes de las pruebas unitarias del servidor MCP: un `Env` falso (Kairos y limitadores) y
// peticiones JSON-RPC 2026-07-28 a `/mcp`. Solo lo importan los `*.test.ts`; vive fuera de `src/`
// para que nadie lo importe desde el Worker (wrangler empaqueta desde `src/index.ts`).
import { atenderMcp } from "../src/servidor";
import type { Env, PropsMcp } from "../src/tipos";

export const SECRETO_PRUEBA = "secreto-de-prueba-unitaria";
/** `URL_MCP` de las pruebas unitarias: un dominio de ejemplo. */
export const URL_MCP_PRUEBA = "https://mcp.example.com";
export const AMBOS: PropsMcp = { usuario_id: 5, conexion_id: 6, scopes: ["pendientes:leer", "pendientes:escribir"] };
export const SOLO_LECTURA: PropsMcp = { usuario_id: 5, conexion_id: 6, scopes: ["pendientes:leer"] };

/** Respuesta de Kairos según `"MÉTODO /ruta"` (sin la consulta). */
export type Rutas = Record<string, (peticion: Request) => Response | Promise<Response>>;

export interface EntornoDePrueba {
  env: Env;
  /** `"MÉTODO /ruta?consulta"` de cada llamada a Kairos, en orden. */
  llamadas: string[];
  /** Cuerpos JSON enviados a Kairos, en orden (null sin cuerpo). */
  cuerpos: unknown[];
}

/** `Env` falso; `rechazar` lista los limitadores que dicen que no. */
export function entornoDePrueba(rutas: Rutas, rechazar: string[] = []): EntornoDePrueba {
  const llamadas: string[] = [];
  const cuerpos: unknown[] = [];
  const limitador = (nombre: string) => ({ limit: async () => ({ success: !rechazar.includes(nombre) }) });
  const env = {
    MCP_INTERNO: SECRETO_PRUEBA,
    URL_MCP: URL_MCP_PRUEBA,
    LIMITE_APP_LECTURA: limitador("LIMITE_APP_LECTURA"),
    LIMITE_APP_ESCRITURA: limitador("LIMITE_APP_ESCRITURA"),
    LIMITE_USUARIO_LECTURA: limitador("LIMITE_USUARIO_LECTURA"),
    LIMITE_USUARIO_ESCRITURA: limitador("LIMITE_USUARIO_ESCRITURA"),
    KAIROS: {
      fetch: async (entrada: RequestInfo, init?: RequestInit) => {
        const peticion = new Request(entrada, init);
        const url = new URL(peticion.url);
        llamadas.push(`${peticion.method} ${url.pathname}${url.search}`);
        const texto = await peticion.clone().text();
        cuerpos.push(texto ? JSON.parse(texto) : null);
        const responder = rutas[`${peticion.method} ${url.pathname}`];
        if (!responder) return Response.json({ error: { codigo: "no_encontrado", mensaje: "No" } }, { status: 404 });
        return responder(peticion);
      },
    },
  } as unknown as Env;
  return { env, llamadas, cuerpos };
}

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
};

/** Petición MCP 2026-07-28 (sin sesión ni saludo) a `/mcp`. */
export function peticionMcp(metodo: string, params: Record<string, unknown> = {}): Request {
  const encabezados: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": metodo,
  };
  if (typeof params.name === "string") encabezados["Mcp-Name"] = params.name;
  return new Request(`${URL_MCP_PRUEBA}/mcp`, {
    method: "POST",
    headers: encabezados,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: metodo, params: { ...params, _meta: META } }),
  });
}

/** El mensaje JSON-RPC de la respuesta, venga como JSON o como SSE. */
export async function mensajeDe(respuesta: Response): Promise<Record<string, any>> {
  const texto = await respuesta.text();
  if ((respuesta.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const datos = texto.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim());
    return JSON.parse(datos[datos.length - 1]);
  }
  return JSON.parse(texto);
}

function contexto(props: PropsMcp, delToken: string[]): ExecutionContext {
  return { props, auth: { scope: delToken }, waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
}

/**
 * `POST /mcp` con `ctx.props` = `props` y un token con `delToken` (por omisión, todo lo del grant),
 * como lo deja el proveedor OAuth.
 */
export function enviar(env: Env, props: PropsMcp, peticion: Request, delToken = props.scopes): Promise<Response> {
  return atenderMcp(peticion, env, contexto(props, delToken));
}

export interface ResultadoDeHerramienta {
  estado: number;
  encabezados: Headers;
  mensaje: Record<string, any>;
  /** Texto del primer contenido del resultado (si lo hay). */
  texto?: string;
  /** El texto como JSON, si se puede. */
  datos?: any;
  esError: boolean;
}

/** `tools/call` de `nombre` con `args`. */
export async function llamar(
  env: Env,
  props: PropsMcp,
  nombre: string,
  args: Record<string, unknown> = {},
): Promise<ResultadoDeHerramienta> {
  const respuesta = await enviar(env, props, peticionMcp("tools/call", { name: nombre, arguments: args }));
  const mensaje = await mensajeDe(respuesta);
  const texto: string | undefined = mensaje.result?.content?.[0]?.text;
  let datos: unknown;
  try {
    datos = texto === undefined ? undefined : JSON.parse(texto);
  } catch {
    datos = undefined;
  }
  return {
    estado: respuesta.status,
    encabezados: respuesta.headers,
    mensaje,
    texto,
    datos,
    esError: mensaje.result?.isError === true,
  };
}
