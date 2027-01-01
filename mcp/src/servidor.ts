// El servidor MCP de `/mcp`: las herramientas (lectura y escritura) y la respuesta HTTP. Cada herramienta comprueba
// su scope, cuenta el límite por minuto, llama a Kairos y compacta; las reglas las decide Kairos.
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { SCOPES } from "./autorizacion";
import { buscarCategoria } from "./categorias";
import { metadatosDelRecurso } from "./direccion";
import { HERRAMIENTAS_ESCRITURA } from "./herramientas/escritura";
import { HERRAMIENTAS_LECTURA } from "./herramientas/lectura";
import { ErrorDeConexion, ErrorDeHerramienta, ErrorDeLimite, pedirKairos } from "./kairos";
import { limitar } from "./limites";
import type { ContextoHerramienta, Env, Herramienta, PropsMcp } from "./tipos";

/**
 * `WWW-Authenticate` del 401 cuando Kairos rechaza la conexión (revocada, cuenta inactiva…): el
 * mismo que da el proveedor OAuth a un token inválido.
 */
export function desafio401(env: Pick<Env, "URL_MCP">): string {
  return (
    `Bearer realm="OAuth", resource_metadata="${metadatosDelRecurso(env)}", error="invalid_token", ` +
    `scope="${SCOPES.join(" ")}"`
  );
}

/** Las dieciséis herramientas, ninguna otra. */
export const HERRAMIENTAS: Herramienta[] = [...HERRAMIENTAS_LECTURA, ...HERRAMIENTAS_ESCRITURA];

/**
 * Lo que una herramienta decidió sobre el estado HTTP de la respuesta (un límite → 429, una
 * conexión rechazada → 401). Uno por petición.
 */
export interface Desenlace {
  http?: { estado: 401 } | { estado: 429; reintentarEnSeg: number };
}

type ResultadoDeHerramienta = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function resultadoDeError(mensaje: string): ResultadoDeHerramienta {
  return { content: [{ type: "text", text: mensaje }], isError: true };
}

/** Scope → límite → Kairos → respuesta compacta (JSON en texto). */
async function ejecutar(
  env: Env,
  props: PropsMcp,
  desenlace: Desenlace,
  herramienta: Herramienta,
  args: unknown,
): Promise<ResultadoDeHerramienta> {
  // Ya no se registra sin su scope; se comprueba otra vez por si acaso.
  if (!props.scopes.includes(scopeDe(herramienta))) {
    return resultadoDeError(`Esta conexión no tiene permiso de ${herramienta.tipo}`);
  }
  const contexto: ContextoHerramienta = {
    pedir: (metodo, ruta, cuerpo, opciones) => pedirKairos(env, props, herramienta.nombre, metodo, ruta, cuerpo, opciones),
    categoria: (nombre) => buscarCategoria(env, props, nombre, herramienta.nombre),
  };
  try {
    const limite = await limitar(env, props, herramienta.tipo);
    if (limite) throw new ErrorDeLimite(limite.reintentarEnSeg);
    const datos = await herramienta.ejecutar(contexto, args as never);
    return { content: [{ type: "text", text: JSON.stringify(datos) }] };
  } catch (error) {
    if (error instanceof ErrorDeLimite) {
      desenlace.http = { estado: 429, reintentarEnSeg: error.reintentarEnSeg };
      return resultadoDeError(error.message);
    }
    if (error instanceof ErrorDeConexion) {
      desenlace.http = { estado: 401 };
      return resultadoDeError(error.message);
    }
    if (error instanceof ErrorDeHerramienta) return resultadoDeError(error.message);
    // Solo el tipo: el mensaje podría traer datos de la petición.
    console.error(`mcp: falla inesperada en ${herramienta.nombre}: ${error instanceof Error ? error.name : typeof error}`);
    return resultadoDeError("Ocurrió un error inesperado");
  }
}

/** El scope que pide una herramienta según su tipo. */
function scopeDe(herramienta: Herramienta): string {
  return herramienta.tipo === "lectura" ? "pendientes:leer" : "pendientes:escribir";
}

/**
 * Servidor MCP para la conexión de `props`, con las herramientas que sus scopes permiten: una
 * conexión de solo lectura no ve las de escritura.
 */
export function crearServidor(env: Env, props: PropsMcp, desenlace: Desenlace = {}): McpServer {
  const servidor = new McpServer(
    { name: "kairos", title: "Kairos", version: "1.0.0" },
    {
      instructions:
        "Pendientes del usuario en Kairos. Las fechas son AAAA-MM-DD en America/Hermosillo; cada " +
        "pendiente se identifica por actividad_id y, en las ocurrencias, fecha. Una fecha que se movió " +
        "por un festivo o un fin de semana trae además `pasa_a` (el día en que toca) y `movida_por` " +
        "(el motivo, si se conoce); para identificarla se sigue usando `fecha`.",
    },
  );
  for (const herramienta of HERRAMIENTAS.filter((h) => props.scopes.includes(scopeDe(h)))) {
    servidor.registerTool(
      herramienta.nombre,
      {
        title: herramienta.titulo,
        description: herramienta.descripcion,
        inputSchema: herramienta.entrada,
        annotations: herramienta.anotaciones,
      },
      (args: unknown) => ejecutar(env, props, desenlace, herramienta, args),
    );
  }
  return servidor;
}

/** `id` de la petición JSON-RPC (para el error del 429), o null. */
async function idDePeticion(request: Request): Promise<string | number | null> {
  if (request.method !== "POST") return null;
  try {
    const id = ((await request.clone().json()) as { id?: unknown }).id;
    return typeof id === "string" || typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}

/** Los encabezados CORS de `respuesta` (para conservarlos al cambiar el estado). */
function encabezadosCors(respuesta: Response): Headers {
  const encabezados = new Headers();
  for (const [nombre, valor] of respuesta.headers) {
    if (nombre.toLowerCase().startsWith("access-control-")) encabezados.set(nombre, valor);
  }
  return encabezados;
}

/**
 * Las `props` del grant con solo los scopes del token: la app pudo pedir menos al canjear el código
 * o al renovar (RFC 6749 §6). Sin los datos del token no queda ninguno.
 */
function propsDelToken(ctx: ExecutionContext): PropsMcp {
  const props = ctx.props as PropsMcp;
  const delToken = (ctx as { auth?: { scope?: string[] } }).auth?.scope ?? [];
  return { ...props, scopes: props.scopes.filter((scope) => delToken.includes(scope)) };
}

/**
 * `/mcp` con un token válido (`ctx.props` lo puso el proveedor OAuth): sin estado, un servidor
 * por petición. Si una herramienta topó con un límite o Kairos rechazó la conexión, la respuesta
 * es HTTP 429 (con `Retry-After`) o 401 (con `WWW-Authenticate`) en vez de 200.
 */
export async function atenderMcp(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const props = propsDelToken(ctx);
  const desenlace: Desenlace = {};
  const id = await idDePeticion(request);
  const manejador = createMcpHandler(() => crearServidor(env, props, desenlace), { route: "/mcp" });
  const respuesta = await manejador(request, env, ctx);
  if (request.method !== "POST") return respuesta;
  // Se lee entera: así la herramienta ya terminó y el desenlace está decidido.
  const cuerpo = await respuesta.arrayBuffer();
  const http = desenlace.http;
  if (!http) return new Response(cuerpo, respuesta);
  const encabezados = encabezadosCors(respuesta);
  if (http.estado === 401) {
    encabezados.set("WWW-Authenticate", desafio401(env));
    return Response.json(
      { error: "invalid_token", error_description: new ErrorDeConexion().message },
      { status: 401, headers: encabezados },
    );
  }
  encabezados.set("Retry-After", String(http.reintentarEnSeg));
  return Response.json(
    { jsonrpc: "2.0", id, error: { code: -32000, message: new ErrorDeLimite(http.reintentarEnSeg).message } },
    { status: 429, headers: encabezados },
  );
}
