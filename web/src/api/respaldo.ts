// Respaldo de la base (solo administración): `GET` y `POST /api/respaldo`
// (`api/src/rutas/respaldo.rs`).
import { cifra } from "../pantallas/seguimiento/textos";
import { descargar, pedir } from "./cliente";

/** La última descarga: el día local de la oficina y quién la hizo. */
export type UltimoRespaldo = { fecha: string; por_nombre: string };

/** `GET /api/respaldo`: la última descarga, o `null` si nunca se ha bajado uno. */
export const verRespaldo = () => pedir<{ ultimo: UltimoRespaldo | null }>("GET", "/api/respaldo");

/**
 * `POST /api/respaldo {contrasena, codigo_totp?}`: el archivo `.sql`, con su nombre, su tamaño
 * y cuántas filas trae (de `X-Respaldo-Bytes` y `X-Respaldo-Filas`). Sin `codigoTotp` el campo
 * no se manda.
 */
export async function bajarRespaldo(contrasena: string, codigoTotp?: string): Promise<{ blob: Blob; nombre: string; bytes: number; filas: number }> {
  const cuerpo = codigoTotp === undefined ? { contrasena } : { contrasena, codigo_totp: codigoTotp };
  const { blob, nombre, encabezados } = await descargar("/api/respaldo", cuerpo);
  return { blob, nombre, bytes: entero(encabezados.get("X-Respaldo-Bytes")) ?? blob.size, filas: entero(encabezados.get("X-Respaldo-Filas")) ?? 0 };
}

function entero(texto: string | null): number | undefined {
  const n = Number(texto ?? Number.NaN);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/**
 * "1.2 MB" o "350.0 KB": con un decimal y un espacio que no se parte. La unidad sale del valor ya
 * redondeado, para que nunca diga "1024.0 KB".
 */
export function tamanoArchivo(bytes: number): string {
  const kb = (bytes / 1024).toFixed(1);
  return Number(kb) >= 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)}\u00a0MB` : `${kb}\u00a0KB`;
}

/** "1.2 MB, 4 318 filas": lo que dice el aviso de "Listo" y la bitácora. */
export function resumenRespaldo(bytes: number, filas: number): string {
  return `${tamanoArchivo(bytes)}, ${cifra(filas)} ${filas === 1 ? "fila" : "filas"}`;
}
