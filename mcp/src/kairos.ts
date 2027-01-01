// Llamadas al Worker Rust `kairos` por el Service Binding `KAIROS`, en modo interno MCP: las
// mismas rutas `/api/*`, con el secreto y la identidad de la conexión en cuatro cabeceras. Las
// reglas de negocio (scopes, alcance, límites diarios, registro) las decide Kairos.
import type { Env, PropsMcp } from "./tipos";

/** Origen ficticio de las peticiones por el Service Binding (no sale a internet). */
const ORIGEN_KAIROS = "https://kairos.interno";
/** Si Kairos no manda `Retry-After` en un 429, se pide esperar un minuto. */
const REINTENTO_POR_OMISION_S = 60;

/** Encabezado con el que Kairos responde «hoy» (`AAAA-MM-DD` en su zona) en modo interno. */
const ENCABEZADO_HOY = "X-Kairos-Hoy";

/** Ajustes de una petición a Kairos. */
export interface OpcionesDePeticion {
  /** Mensaje del 404 cuando lo que no existe no es una actividad (p. ej. una subtarea). */
  noExiste?: string;
  /**
   * Con `true`, `noExiste` se usa solo si Kairos responde ese mismo mensaje; otro 404 (una ruta
   * que ese Kairos aún no tiene, p. ej. si el MCP se desplegó antes) da el mensaje genérico.
   */
  soloSiKairosLoDice?: boolean;
}

/** Respuesta 2xx de Kairos, ya leída. */
export interface RespuestaKairos {
  estado: number;
  cuerpo: unknown;
  /** «Hoy» según Kairos (`X-Kairos-Hoy`): siempre viene con la conexión ya validada. */
  hoy?: string;
}

/** Error que la herramienta devuelve a la IA tal cual (mensaje en español, sin detalles). */
export class ErrorDeHerramienta extends Error {
  override name = "ErrorDeHerramienta";
}

/** Kairos rechazó la conexión (revocada, cuenta inactiva o restringida): HTTP 401 en `/mcp`. */
export class ErrorDeConexion extends Error {
  override name = "ErrorDeConexion";
  constructor() {
    super("La conexión con Kairos ya no es válida; vuelve a conectar la app");
  }
}

/** Mensaje del límite de uso. */
export function mensajeDeLimite(segundos: number): string {
  return `Llegaste al límite de uso; intenta de nuevo en ${segundos} segundos`;
}

/** Límite de uso excedido (por minuto aquí, o diario en Kairos): HTTP 429 en `/mcp`. */
export class ErrorDeLimite extends Error {
  override name = "ErrorDeLimite";
  constructor(readonly reintentarEnSeg: number) {
    super(mensajeDeLimite(reintentarEnSeg));
  }
}

const MENSAJE_NO_EXISTE = "Esa actividad no existe";
const MENSAJE_FALLA = "Kairos no pudo atender la petición; intenta de nuevo en un momento";

/** `mensaje` de un cuerpo de error de Kairos (`{error: {codigo, mensaje}}`), si lo hay. */
function mensajeDeKairos(cuerpo: unknown): string | undefined {
  const mensaje = (cuerpo as { error?: { mensaje?: unknown } } | null)?.error?.mensaje;
  return typeof mensaje === "string" && mensaje.length > 0 ? mensaje : undefined;
}

async function leerJson(respuesta: Response): Promise<unknown> {
  try {
    return await respuesta.json();
  } catch {
    return null;
  }
}

/**
 * `metodo` + `ruta` en Kairos como la conexión de `props`, desde `herramienta`. Devuelve la
 * respuesta 2xx; si no, lanza: 401 → [`ErrorDeConexion`], 404 → `opciones.noExiste` o «Esa actividad no existe»
 * (con `soloSiKairosLoDice`, el genérico si Kairos dijo otra cosa),
 * 403/409/422 → el mensaje de Kairos, 429 → [`ErrorDeLimite`] con su `Retry-After`; lo demás,
 * un mensaje genérico.
 */
export async function pedirKairos(
  env: Env,
  props: PropsMcp,
  herramienta: string,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  opciones?: OpcionesDePeticion,
): Promise<RespuestaKairos> {
  // Sin el secreto Kairos no reconoce el modo interno: mejor no llamar.
  if (!env.MCP_INTERNO) throw new ErrorDeHerramienta(MENSAJE_FALLA);
  const encabezados: Record<string, string> = {
    "X-Kairos-Interno": env.MCP_INTERNO,
    "X-Mcp-Usuario": String(props.usuario_id),
    "X-Mcp-Conexion": String(props.conexion_id),
    "X-Mcp-Herramienta": herramienta,
  };
  if (props.autorizada_en !== undefined) encabezados["X-Mcp-Autorizada"] = props.autorizada_en;
  const init: RequestInit = { method: metodo, headers: encabezados };
  if (cuerpo !== undefined) {
    encabezados["Content-Type"] = "application/json";
    init.body = JSON.stringify(cuerpo);
  }
  let respuesta: Response;
  try {
    respuesta = await env.KAIROS.fetch(`${ORIGEN_KAIROS}${ruta}`, init);
  } catch {
    throw new ErrorDeHerramienta(MENSAJE_FALLA);
  }
  const datos = await leerJson(respuesta);
  if (respuesta.ok) return { estado: respuesta.status, cuerpo: datos, hoy: respuesta.headers.get(ENCABEZADO_HOY) ?? undefined };
  switch (respuesta.status) {
    case 401:
      throw new ErrorDeConexion();
    case 404:
      if (opciones?.soloSiKairosLoDice && mensajeDeKairos(datos) !== opciones.noExiste) {
        throw new ErrorDeHerramienta(MENSAJE_FALLA);
      }
      throw new ErrorDeHerramienta(opciones?.noExiste ?? MENSAJE_NO_EXISTE);
    case 429: {
      const segundos = Number.parseInt(respuesta.headers.get("Retry-After") ?? "", 10);
      throw new ErrorDeLimite(Number.isFinite(segundos) && segundos > 0 ? segundos : REINTENTO_POR_OMISION_S);
    }
    case 403:
    case 409:
    case 422:
      throw new ErrorDeHerramienta(mensajeDeKairos(datos) ?? MENSAJE_FALLA);
    default:
      throw new ErrorDeHerramienta(MENSAJE_FALLA);
  }
}
