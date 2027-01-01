// Tipos compartidos del Worker `kairos-mcp`.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { z } from "zod";
import type { Categoria } from "./categorias";
import type { OpcionesDePeticion, RespuestaKairos } from "./kairos";
import type { TipoDeUso } from "./limites";

/**
 * Lo que el proveedor OAuth guarda en cada grant y entrega a `/mcp` en `ctx.props`. `autorizada_en`
 * es la de la conexión: liga el grant con ella aunque sus ids se repitan en una base restaurada. Los
 * grants anteriores a esa marca no la traen.
 */
export type PropsMcp = { usuario_id: number; conexion_id: number; scopes: string[]; autorizada_en?: string };

/** Bindings y variables de `mcp/wrangler.toml`. */
export interface Env {
  /** Grants, tokens y clientes del proveedor OAuth. */
  OAUTH_KV: KVNamespace;
  /** La misma base D1 que Kairos: `solicitudes_mcp` y `conexiones_mcp`. */
  DB: D1Database;
  /** El Worker Rust `kairos` (Service Binding). */
  KAIROS: Fetcher;
  /** Base de la web de Kairos: ahí está la pantalla de consentimiento `/conectar`. */
  URL_KAIROS: string;
  /** Dirección pública de este Worker (ver `direccion.ts`): emisor OAuth y base del recurso `/mcp`. */
  URL_MCP: string;
  /** Secreto compartido con Kairos (`X-Kairos-Interno`). Sin él, las rutas internas no existen. */
  MCP_INTERNO?: string;
  /** Límites por minuto (Rate Limiting, periodo de 60 s): por app («usuario:conexión») y por usuario. */
  LIMITE_APP_LECTURA: RateLimit;
  LIMITE_APP_ESCRITURA: RateLimit;
  LIMITE_USUARIO_LECTURA: RateLimit;
  LIMITE_USUARIO_ESCRITURA: RateLimit;
  /** Límites por minuto por IP de las rutas públicas sin autenticar (ver `limite-ip.ts`). */
  LIMITE_IP_AUTORIZAR: RateLimit;
  LIMITE_IP_TOKEN: RateLimit;
  /** Lo inyecta `OAuthProvider` en las peticiones que no son de la API. */
  OAUTH_PROVIDER: OAuthHelpers;
}

/** Lo que una herramienta puede pedir a Kairos, ya con su conexión y su nombre. */
export interface ContextoHerramienta {
  /** `pedirKairos` con la conexión y el nombre de la herramienta. */
  pedir(metodo: string, ruta: string, cuerpo?: unknown, opciones?: OpcionesDePeticion): Promise<RespuestaKairos>;
  /** La categoría llamada así, con su nombre tal como está en Kairos (ver `buscarCategoria`). */
  categoria(nombre: string): Promise<Categoria>;
}

/** Anotaciones MCP de una herramienta (las de la tabla del diseño). */
export interface Anotaciones {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: false;
}

/** Una herramienta MCP: su esquema de entrada y lo que hace con Kairos. */
export interface Herramienta<E extends z.ZodObject = z.ZodObject> {
  nombre: string;
  titulo: string;
  descripcion: string;
  /** Scope y limitadores que usa: `pendientes:leer` o `pendientes:escribir`. */
  tipo: TipoDeUso;
  anotaciones: Anotaciones;
  entrada: E;
  /** Lo que responde, ya compacto; los errores para la IA se lanzan como `ErrorDeHerramienta`. */
  ejecutar(contexto: ContextoHerramienta, args: z.infer<E>): Promise<unknown>;
}
