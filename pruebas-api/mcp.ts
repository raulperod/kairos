// Ayudantes de las pruebas del modo interno MCP (`mcp-interno.test.ts`, `mcp-escritura.test.ts`).
import { AHORA } from "./actividades";
import { BASE, MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql } from "./bd";

export const AMBOS = "pendientes:leer pendientes:escribir";
let clientes = 0;

/** Crea una conexión MCP del usuario y devuelve su id. */
export function sembrarConexion(usuarioId: number, scopes = AMBOS, revocada = false): number {
  clientes += 1;
  const filas = sql(
    `INSERT INTO conexiones_mcp (usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes,
                                 autorizada_en, revocada_en)
     VALUES (${lit(usuarioId)}, ${lit(`cliente-${process.pid}-${clientes}`)}, 'App de prueba',
             'https://ia.example/callback', ${lit(scopes)}, '2026-11-01T12:00:00Z',
             ${lit(revocada ? "2026-11-05T12:00:00Z" : null)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

export interface Extra {
  herramienta?: string;
  /** Encabezados adicionales (p. ej. `X-Dev-Correo` o `Cookie` de otra persona). */
  encabezados?: Record<string, string>;
}

/**
 * Llamada interna como la haría `kairos-mcp`: sin `Origin`, en `AHORA`. `secreto` null omite
 * `X-Kairos-Interno` (petición normal).
 */
export function interno(
  usuario: number,
  conexion: number,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  secreto: string | null = MCP_INTERNO_PRUEBA,
  extra: Extra = {},
): Promise<Response> {
  const encabezados: Record<string, string> = {
    "X-Mcp-Usuario": String(usuario),
    "X-Mcp-Conexion": String(conexion),
    "X-Mcp-Herramienta": extra.herramienta ?? "pendientes_de_hoy",
    "X-Dev-Ahora": String(AHORA),
    ...extra.encabezados,
  };
  if (secreto !== null) encabezados["X-Kairos-Interno"] = secreto;
  let body: string | undefined;
  if (cuerpo !== undefined) {
    encabezados["Content-Type"] = "application/json";
    body = JSON.stringify(cuerpo);
  }
  return fetch(`${BASE}${ruta}`, { method: metodo, headers: encabezados, body });
}
