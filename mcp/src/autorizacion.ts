// Autorización de `kairos-mcp`: `GET /autorizar` deja la solicitud en D1 y manda al navegador a
// la pantalla de consentimiento de Kairos (`/conectar`, detrás de Access); `GET /autorizar/fin`
// consume el ticket que Kairos generó al decidir y termina el flujo OAuth.
//
// Solo importa tipos del proveedor: las funciones puras se prueban en Node, donde el módulo del
// proveedor (que importa `cloudflare:workers`) no carga.
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Env, PropsMcp } from "./tipos";

export const SCOPE_LEER = "pendientes:leer";
export const SCOPE_ESCRIBIR = "pendientes:escribir";
/** Scopes que este servidor concede, en su orden fijo. */
export const SCOPES = [SCOPE_LEER, SCOPE_ESCRIBIR];
/** Una solicitud de autorización vence a los 10 minutos. */
export const VIGENCIA_SOLICITUD_MS = 10 * 60 * 1000;
/** Máximo de caracteres del nombre de la app que se guarda y se enseña. */
const MAXIMO_NOMBRE = 80;
/** Máximo de caracteres de la petición OAuth que se guarda. */
const MAXIMO_PETICION = 8_000;
/**
 * Máximo de solicitudes vigentes a la vez: las escribe cualquiera desde internet en la base de
 * Kairos. Las vencidas no cuentan, para que un solo origen (unas 200 por su límite por IP) no
 * bloquee a los demás; el cron de Kairos las borra una hora después.
 */
const MAXIMO_SOLICITUDES = 20_000;

// ── Funciones puras ─────────────────────────────────────────────────────────────────────────────

/** SHA-256 del texto del ticket en hexadecimal minúsculo: lo que Kairos guarda en `ticket_hash`. */
export async function hashTicket(ticket: string): Promise<string> {
  const resumen = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket));
  return [...new Uint8Array(resumen)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** `<URL_KAIROS>/conectar?solicitud=<id>`: la pantalla de consentimiento de la solicitud. */
export function urlDeConsentimiento(urlKairos: string, solicitud: string): string {
  return `${urlKairos.trim().replace(/\/+$/, "")}/conectar?solicitud=${encodeURIComponent(solicitud)}`;
}

/**
 * Redirección de error OAuth a la IA (RFC 6749 §4.1.2.1): agrega `error`, la descripción si la
 * hay, el `state` de la IA y el emisor (`iss`, RFC 9207). Solo con una `redirect_uri` que el
 * proveedor ya validó.
 */
export function redireccionConError(
  codigo: string,
  redirectUri: string,
  state: string,
  emisor?: string,
  descripcion?: string,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", codigo);
  if (descripcion) url.searchParams.set("error_description", descripcion);
  if (state) url.searchParams.set("state", state);
  if (emisor) url.searchParams.set("iss", emisor);
  return url.toString();
}

/** El usuario rechazó: `error=access_denied` con el `state` de la IA. */
export function redireccionDeRechazo(redirectUri: string, state: string, emisor?: string): string {
  return redireccionConError("access_denied", redirectUri, state, emisor);
}

/**
 * El id del grant recién creado, tomado del código de la redirección. El proveedor emite sus
 * códigos y tokens con la forma `usuario:grant:secreto` (documentada en su configuración
 * avanzada) y `completeAuthorization` no devuelve el id de otro modo.
 */
export function grantIdDelCodigo(redireccion: string): string | null {
  const codigo = new URL(redireccion).searchParams.get("code");
  const partes = codigo?.split(":") ?? [];
  return partes.length === 3 && /^[A-Za-z0-9_-]+$/.test(partes[1]) ? partes[1] : null;
}

/**
 * Scopes pedidos que se guardan en la solicitud, separados por espacio: solo los conocidos, y
 * siempre el de leer, porque Kairos lo concede aunque no se pida (`scopes_concedidos`) y la
 * pantalla de consentimiento debe enseñarlo. Si la
 * IA no pidió ninguno conocido, se piden los dos y la pantalla de consentimiento decide (con
 * «Solo lectura»).
 */
export function scopesPedidos(pedidos: string[]): string {
  const conocidos = SCOPES.filter((s) => pedidos.includes(s));
  if (conocidos.length === 0) return SCOPES.join(" ");
  return SCOPES.filter((s) => s === "pendientes:leer" || conocidos.includes(s)).join(" ");
}

/** `texto` con a lo más `maximo` caracteres; si sobra, termina en «…». */
export function recortar(texto: string, maximo: number): string {
  const letras = [...texto];
  return letras.length > maximo ? `${letras.slice(0, maximo - 1).join("")}…` : texto;
}

/** Instante ISO UTC sin milisegundos (`AAAA-MM-DDTHH:MM:SSZ`), como `instante_iso` de Kairos. */
export function instante(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`;
}

/** Id de una solicitud: 32 bytes aleatorios en base64url sin relleno. */
export function idAleatorio(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ── Rutas ───────────────────────────────────────────────────────────────────────────────────────

/** Fila que devuelve el consumo del ticket. */
interface SolicitudConsumida {
  estado: "aprobada" | "rechazada";
  peticion: string;
  usuario_id: number | null;
  scopes_concedidos: string | null;
  conexion_id: number | null;
}

/**
 * `GET /autorizar`: valida la petición OAuth (cliente, redirección, PKCE, `resource`), guarda la
 * solicitud y manda al navegador a Kairos. Una petición inválida con redirección ya validada
 * vuelve a la IA con el error; sin ella, página de error.
 */
export async function autorizar(request: Request, env: Env): Promise<Response> {
  let peticion: AuthRequest;
  try {
    peticion = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  } catch (error) {
    return errorDePeticion(error);
  }
  // El proveedor ya exige PKCE S256 a los clientes públicos; aquí también a los confidenciales.
  if (!peticion.codeChallenge || peticion.codeChallengeMethod !== "S256") {
    const destino = redireccionConError(
      "invalid_request",
      peticion.redirectUri,
      peticion.state,
      peticion.issuer,
      "PKCE con S256 es obligatorio",
    );
    return redirigir(destino);
  }
  let nombre: string;
  try {
    const cliente = await env.OAUTH_PROVIDER.lookupClient(peticion.clientId);
    if (!cliente) return paginaDeError("La app de IA no está registrada.");
    nombre = recortar(cliente.clientName?.trim() || peticion.clientId, MAXIMO_NOMBRE);
  } catch (error) {
    console.error("mcp: no se pudo resolver el cliente", error);
    return paginaDeError("No se pudieron leer los datos de la app de IA. Intenta de nuevo.");
  }
  const guardada = JSON.stringify(peticion);
  if (guardada.length > MAXIMO_PETICION) return paginaDeError("La solicitud de conexión es demasiado larga.");
  const id = idAleatorio();
  const ahora = Date.now();
  const alta = await env.DB.prepare(
    `INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos,
                                  peticion, creada_en, expira_en)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT count(*) FROM solicitudes_mcp WHERE expira_en > ?) < ?`,
  )
    .bind(
      id,
      peticion.clientId,
      nombre,
      peticion.redirectUri,
      scopesPedidos(peticion.scope),
      guardada,
      instante(ahora),
      instante(ahora + VIGENCIA_SOLICITUD_MS),
      instante(ahora),
      MAXIMO_SOLICITUDES,
    )
    .run();
  if (alta.meta.changes !== 1) {
    console.error("mcp: se llegó al máximo de solicitudes de conexión vigentes");
    return paginaDeError("Hay demasiadas solicitudes de conexión. Intenta de nuevo más tarde.", 503);
  }
  return redirigir(urlDeConsentimiento(env.URL_KAIROS, id));
}

/**
 * `GET /autorizar/fin?solicitud&ticket`: consume el ticket en una sola sentencia (no usado, no
 * vencido, de esa solicitud y ya decidida). Aprobada → grant, `grant_id` en la conexión y
 * redirección con el código (si el grant no se pudo crear, la conexión queda revocada); rechazada
 * → `access_denied`, si el cliente sigue registrado con esa redirección; cualquier otra cosa →
 * página de error, sin redirigir.
 */
export async function finalizar(request: Request, env: Env): Promise<Response> {
  const parametros = new URL(request.url).searchParams;
  const solicitud = parametros.get("solicitud");
  const ticket = parametros.get("ticket");
  if (!solicitud || !ticket) return paginaDeSolicitudInvalida();
  const fila = await env.DB.prepare(
    `UPDATE solicitudes_mcp SET usada_en = ?1
     WHERE id = ?2 AND usada_en IS NULL AND estado IN ('aprobada', 'rechazada')
       AND expira_en > ?1 AND ticket_hash = ?3
     RETURNING estado, peticion, usuario_id, scopes_concedidos, conexion_id`,
  )
    .bind(instante(Date.now()), solicitud, await hashTicket(ticket))
    .first<SolicitudConsumida>();
  if (!fila) return paginaDeSolicitudInvalida();
  const peticion = JSON.parse(fila.peticion) as AuthRequest;
  if (fila.estado === "rechazada") {
    // La redirección se validó al pedir la autorización; antes de usarla otra vez se comprueba
    // que el cliente siga registrado con ella (pudo borrarse o cambiar en estos minutos).
    if (!(await redireccionRegistrada(env, peticion))) return paginaDeSolicitudInvalida();
    return redirigir(redireccionDeRechazo(peticion.redirectUri, peticion.state, peticion.issuer));
  }

  const scopes = (fila.scopes_concedidos ?? "").split(/\s+/).filter((s) => SCOPES.includes(s));
  if (fila.usuario_id === null || fila.conexion_id === null || scopes.length === 0) {
    console.error(`mcp: la solicitud aprobada ${solicitud} está incompleta`);
    return paginaDeSolicitudInvalida();
  }
  const usuario = String(fila.usuario_id);
  let destino: string;
  try {
    const conexion = await env.DB.prepare("SELECT autorizada_en FROM conexiones_mcp WHERE id = ? AND usuario_id = ?")
      .bind(fila.conexion_id, fila.usuario_id)
      .first<{ autorizada_en: string }>();
    if (!conexion) throw new Error("la conexión de la solicitud no existe");
    const props: PropsMcp = {
      usuario_id: fila.usuario_id,
      conexion_id: fila.conexion_id,
      scopes,
      autorizada_en: conexion.autorizada_en,
    };
    const resultado = await env.OAUTH_PROVIDER.completeAuthorization({
      request: peticion,
      userId: usuario,
      scope: scopes,
      props,
      metadata: { conexion_id: fila.conexion_id },
      // Una app = una conexión por usuario: también con Client ID Metadata Documents.
      revokeExistingGrants: true,
    });
    destino = resultado.redirectTo;
  } catch (error) {
    console.error(`mcp: no se pudo completar la autorización ${solicitud}`, error);
    await revocarConexion(env, fila.conexion_id, fila.usuario_id);
    return paginaDeSolicitudInvalida();
  }
  const grantId = grantIdDelCodigo(destino);
  if (!grantId) {
    console.error(`mcp: el código de la solicitud ${solicitud} no trae el grant`);
    await revocarConexion(env, fila.conexion_id, fila.usuario_id);
    return paginaDeSolicitudInvalida();
  }
  const guardado = await env.DB.prepare(
    `UPDATE conexiones_mcp SET grant_id = ?
     WHERE id = ? AND usuario_id = ? AND revocada_en IS NULL`,
  )
    .bind(grantId, fila.conexion_id, fila.usuario_id)
    .run();
  if (guardado.meta.changes !== 1) {
    // La conexión se revocó o reemplazó mientras tanto: el grant no debe sobrevivirla.
    await env.OAUTH_PROVIDER.revokeGrant(grantId, usuario);
    return paginaDeSolicitudInvalida();
  }
  return redirigir(destino);
}

/** `true` si el cliente de `peticion` sigue registrado y `redirectUri` es una de sus redirecciones. */
async function redireccionRegistrada(env: Env, peticion: AuthRequest): Promise<boolean> {
  try {
    const cliente = await env.OAUTH_PROVIDER.lookupClient(peticion.clientId);
    return cliente?.redirectUris.includes(peticion.redirectUri) ?? false;
  } catch (error) {
    console.error("mcp: no se pudo resolver el cliente al rechazar", error);
    return false;
  }
}

/**
 * Marca revocada la conexión de Kairos que quedó sin grant (la autorización no se completó): así
 * no queda una conexión vigente con `grant_id` NULL. Si falla solo va a los registros; la
 * conexión sin grant no tiene token con que usarse.
 */
async function revocarConexion(env: Env, conexionId: number, usuarioId: number): Promise<void> {
  try {
    await env.DB.prepare(
      `UPDATE conexiones_mcp SET revocada_en = ?
       WHERE id = ? AND usuario_id = ? AND revocada_en IS NULL`,
    )
      .bind(instante(Date.now()), conexionId, usuarioId)
      .run();
  } catch (error) {
    console.error(`mcp: no se pudo revocar la conexión ${conexionId} sin grant`, error);
  }
}

// ── Respuestas ──────────────────────────────────────────────────────────────────────────────────

function redirigir(destino: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: destino, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

/**
 * Error de `parseAuthRequest`: con `redirectTo` (la redirección ya se validó) vuelve a la IA; sin
 * él, o con cualquier otro error, página local.
 */
function errorDePeticion(error: unknown): Response {
  if (error instanceof Error && error.name === "AuthorizationError") {
    const { redirectTo, description } = error as Error & { redirectTo?: string; description?: string };
    if (redirectTo) return redirigir(redirectTo);
    return paginaDeError(`La app de IA envió una solicitud de conexión no válida: ${description ?? error.message}`);
  }
  console.error("mcp: solicitud de autorización ilegible", error);
  return paginaDeError("La app de IA envió una solicitud de conexión no válida.");
}

function paginaDeSolicitudInvalida(): Response {
  return paginaDeError(
    "Esta solicitud de conexión ya no es válida: venció, ya se usó o no existe. Vuelve a tu app de IA e inicia la conexión otra vez.",
  );
}

function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Página de error (400 por omisión) sin redirección, con los colores y la tipografía de Kairos. */
export function paginaDeError(mensaje: string, estado = 400): Response {
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>No se pudo conectar · Kairos</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #e8edea;
         color: #16201c; font: 400 1rem/1.5 "Atkinson Hyperlegible Next", system-ui, "Segoe UI", Roboto, Arial, sans-serif; }
  main { max-width: 32rem; margin: 24px; padding: 32px; background: #f5f8f5; border-radius: 6px;
         border-left: 4px solid #9f241c; }
  h1 { margin: 0 0 12px; font-size: 1.25rem; font-weight: 700; line-height: 1.2; letter-spacing: -0.01em; }
  p { margin: 0; color: #3c4a44; }
</style>
</head>
<body>
<main>
<h1>No se pudo conectar la app</h1>
<p>${escapar(mensaje)}</p>
</main>
</body>
</html>`;
  return new Response(html, {
    status: estado,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}
