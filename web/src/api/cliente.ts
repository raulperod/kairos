// Cliente de la API: `pedir` habla JSON y `descargar` baja archivos; las dos lanzan `ErrorApi`.
import { recargarPagina } from "../navegador";

/** Mensaje cuando no hubo respuesta útil del servidor (red caída, proxy, página de Access). */
export const MENSAJE_SIN_CONEXION = "No se pudo conectar con el servidor. Inténtalo de nuevo.";

/** Error de una petición. `codigo` es el de la API, o `red` / `interno` si no hubo respuesta útil. */
export class ErrorApi extends Error {
  readonly codigo: string;
  readonly campo?: string;
  /** Estado HTTP; 0 si `fetch` ni siquiera obtuvo respuesta. */
  readonly estado: number;
  /**
   * Los demás campos que trajo `error`, aparte de `codigo`, `mensaje` y `campo` (p. ej. las
   * horas del 429 del correo de prueba). Vacío si no trajo otros.
   */
  readonly datos: Readonly<Record<string, unknown>>;

  constructor(estado: number, codigo: string, mensaje: string, campo?: string, datos: Record<string, unknown> = {}) {
    super(mensaje);
    this.name = "ErrorApi";
    this.estado = estado;
    this.codigo = codigo;
    if (campo !== undefined) this.campo = campo;
    this.datos = datos;
  }

  /** Mensaje para la persona (el mismo que `message`). */
  get mensaje(): string {
    return this.message;
  }
}

/** Lo que haya lanzado una operación, como `ErrorApi` (lo desconocido cuenta como `interno`). */
export function aErrorApi(causa: unknown): ErrorApi {
  return causa instanceof ErrorApi ? causa : new ErrorApi(0, "interno", MENSAJE_SIN_CONEXION);
}

// Quien quiere saber que la sesión caducó, o que el servidor negó el permiso, se suscribe aquí
// (el proveedor de sesión). Así este módulo no importa nada de React ni del proveedor.
const suscriptores = new Set<() => void>();
const alNegar = new Set<() => void>();

/**
 * Llama a `alNegado` cuando una petición responde 403 `sin_permiso` (p. ej. el servidor puso
 * a la persona en modo restringido o le cambió el rol). Devuelve cómo dejar de escuchar.
 */
export function alSinPermiso(alNegado: () => void): () => void {
  alNegar.add(alNegado);
  return () => {
    alNegar.delete(alNegado);
  };
}

/** Clave en `sessionStorage` del instante de la última recarga por Access caducado. */
export const MARCA_RECARGA_ACCESS = "recarga-por-access";
/** No se recarga por Access más de una vez en este intervalo (evita un bucle de recargas). */
const ESPERA_ENTRE_RECARGAS_MS = 30_000;

/**
 * La API propia nunca redirige: una redirección es la de Cloudflare Access cuando su sesión
 * caducó. Solo una navegación completa pasa por su página de inicio, así que se recarga la
 * página, salvo que ya se hiciera hace menos de 30 s o no haya dónde anotarlo.
 */
function recargarPorAccess(): void {
  const ahora = Date.now();
  try {
    const anterior = Number(sessionStorage.getItem(MARCA_RECARGA_ACCESS) ?? Number.NaN);
    if (ahora - anterior < ESPERA_ENTRE_RECARGAS_MS) return;
    sessionStorage.setItem(MARCA_RECARGA_ACCESS, String(ahora));
  } catch {
    return;
  }
  recargarPagina();
}

/** Llama a `alCaducar` cuando una petición responde 401 `no_autenticado`. Devuelve cómo dejar de escuchar. */
export function alPerderSesion(alCaducar: () => void): () => void {
  suscriptores.add(alCaducar);
  return () => {
    suscriptores.delete(alCaducar);
  };
}

/**
 * Pide `metodo ruta` a la API (ruta relativa, `/api/...`). Con `cuerpo`, lo manda como JSON;
 * el cuerpo debe llevar exactamente los campos del contrato (la API rechaza los demás).
 */
export async function pedir<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const init: RequestInit = { method: metodo, credentials: "same-origin", redirect: "manual" };
  if (cuerpo !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(cuerpo);
  }

  let respuesta: Response;
  let texto: string;
  try {
    respuesta = await fetch(ruta, init);
    texto = respuesta.type === "opaqueredirect" ? "" : await respuesta.text();
  } catch {
    throw new ErrorApi(0, "red", MENSAJE_SIN_CONEXION);
  }
  if (respuesta.type === "opaqueredirect") {
    recargarPorAccess();
    throw new ErrorApi(0, "red", MENSAJE_SIN_CONEXION);
  }

  const datos = interpretar(texto);
  if (respuesta.ok) {
    if (texto === "") return undefined as T;
    // Un 200 que no es JSON no viene de la API (p. ej. la página de inicio de Access).
    if (datos === NO_ES_JSON) throw new ErrorApi(respuesta.status, "interno", MENSAJE_SIN_CONEXION);
    return datos as T;
  }

  throw avisar(errorDeLaApi(respuesta.status, datos), metodo, ruta);
}

/**
 * Avisa a los suscriptores de un 401 `no_autenticado` (salvo al iniciar sesión) o de un 403
 * `sin_permiso`, y devuelve el mismo error para lanzarlo.
 */
function avisar(error: ErrorApi, metodo: string, ruta: string): ErrorApi {
  const esInicioDeSesion = metodo.toUpperCase() === "POST" && ruta === "/api/sesion";
  if (error.estado === 401 && error.codigo === "no_autenticado" && !esInicioDeSesion) {
    suscriptores.forEach((alCaducar) => alCaducar());
  }
  if (error.estado === 403 && error.codigo === "sin_permiso") {
    alNegar.forEach((alNegado) => alNegado());
  }
  return error;
}

/**
 * Baja un archivo: GET, o POST con `cuerpo` en JSON (p. ej. el respaldo, que pide la contraseña).
 * Errores igual que `pedir` (JSON, 401, 403, redirección de Access). Solo se da por archivo una
 * respuesta 200 con `Content-Disposition: attachment`: así una página de inicio de sesión (de
 * Access o de un proxy) nunca se guarda en disco con nombre de .xlsx. `encabezados` son los de
 * la respuesta, para quien necesite otro dato (p. ej. `X-Respaldo-Filas`).
 */
export async function descargar(ruta: string, cuerpo?: unknown): Promise<{ blob: Blob; nombre: string; encabezados: Headers }> {
  const metodo = cuerpo === undefined ? "GET" : "POST";
  const init: RequestInit = { method: metodo, credentials: "same-origin", redirect: "manual" };
  if (cuerpo !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(cuerpo);
  }
  let respuesta: Response;
  try {
    respuesta = await fetch(ruta, init);
  } catch {
    throw new ErrorApi(0, "red", MENSAJE_SIN_CONEXION);
  }
  if (respuesta.type === "opaqueredirect") {
    recargarPorAccess();
    throw new ErrorApi(0, "red", MENSAJE_SIN_CONEXION);
  }

  try {
    if (!respuesta.ok) {
      const error = errorDeLaApi(respuesta.status, interpretar(await respuesta.text()));
      throw avisar(error, metodo, ruta);
    }
    const disposicion = respuesta.headers.get("Content-Disposition") ?? "";
    if (!/^\s*attachment\b/i.test(disposicion)) throw new ErrorApi(respuesta.status, "interno", MENSAJE_SIN_CONEXION);
    return { blob: await respuesta.blob(), nombre: nombreDeArchivo(disposicion), encabezados: respuesta.headers };
  } catch (causa) {
    // Lo que no es de la API (el cuerpo se cortó a medias) cuenta como red.
    throw causa instanceof ErrorApi ? causa : new ErrorApi(0, "red", MENSAJE_SIN_CONEXION);
  }
}

/** Nombre de `Content-Disposition` (`filename*=UTF-8''…` o `filename="…"`); si no trae, "descarga". */
function nombreDeArchivo(disposicion: string): string {
  const codificado = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposicion)?.[1];
  if (codificado) {
    try {
      return decodeURIComponent(codificado.trim());
    } catch {
      // Mal codificado: se prueba con `filename`.
    }
  }
  const nombre = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(disposicion);
  return (nombre?.[1] ?? nombre?.[2] ?? "").trim() || "descarga";
}

const NO_ES_JSON = Symbol("no es JSON");

function interpretar(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    return NO_ES_JSON;
  }
}

/**
 * `{ "error": { "codigo", "mensaje", "campo"?, …extra } }` → `ErrorApi` (lo extra va en `datos`);
 * cualquier otra cosa → `interno`.
 */
function errorDeLaApi(estado: number, datos: unknown): ErrorApi {
  const error = esObjeto(datos) && esObjeto(datos.error) ? datos.error : undefined;
  if (error && typeof error.codigo === "string" && typeof error.mensaje === "string") {
    const extra: Record<string, unknown> = { ...error };
    for (const clave of ["codigo", "mensaje", "campo"]) delete extra[clave];
    const campo = typeof error.campo === "string" ? error.campo : undefined;
    return new ErrorApi(estado, error.codigo, error.mensaje, campo, extra);
  }
  return new ErrorApi(estado, "interno", MENSAJE_SIN_CONEXION);
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null;
}
