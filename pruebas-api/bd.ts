// Acceso a la base D1 local de las pruebas (la misma que usa `wrangler dev`).
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");

/** Carpeta (relativa a la raíz) donde `wrangler dev` y las pruebas guardan los datos. */
export const DIRECTORIO_DATOS = ".wrangler/pruebas";
export const NOMBRE_BD = "kairos";

/** Una fila devuelta por D1. */
export type Fila = Record<string, unknown>;

/**
 * Literal SQL de un valor para las siembras: texto entre comillas simples (duplicadas por
 * dentro), `NULL` para null/undefined, números y booleanos (1/0) tal cual. Úsalo SIEMPRE
 * que un valor entre en una consulta.
 */
export function lit(valor: string | number | boolean | null | undefined): string {
  if (valor === null || valor === undefined) return "NULL";
  if (typeof valor === "boolean") return valor ? "1" : "0";
  if (typeof valor === "number") {
    if (!Number.isFinite(valor)) throw new Error(`Número no válido para SQL: ${valor}`);
    return String(valor);
  }
  return `'${valor.replaceAll("'", "''")}'`;
}

/** Ejecuta una consulta SQL contra la base local y devuelve las filas; lanza si falla. */
export function sql(consulta: string): Fila[] {
  return sqlVarias(consulta).flat();
}

/**
 * Como `sql`, pero con varias sentencias separadas por `;` devuelve las filas de cada una
 * por separado (en orden). Sirve para juntar varias comprobaciones en un solo proceso.
 */
export function sqlVarias(consulta: string): Fila[][] {
  return ejecutar(["--command", consulta], consulta);
}

/** Aplica un archivo `.sql` a la base local (como `wrangler d1 execute --file`); lanza si falla. */
export function sqlArchivo(ruta: string): Fila[] {
  return ejecutar(["--file", ruta], `--file ${ruta}`).flat();
}

function ejecutar(origen: string[], consulta: string): Fila[][] {
  const ejecucion = spawnSync(
    process.execPath,
    [CLI, "d1", "execute", NOMBRE_BD, "--local", "--persist-to", DIRECTORIO_DATOS,
     ...origen, "--json"],
    { cwd: RAIZ, encoding: "utf8", env: { ...process.env, CI: "true" } },
  );
  if (ejecucion.status !== 0) {
    throw new Error(`Falló la consulta SQL: ${consulta}\n${ejecucion.stdout}\n${ejecucion.stderr}`);
  }
  const resultado = JSON.parse(ejecucion.stdout) as Array<{ results?: Fila[]; success?: boolean }>;
  if (resultado.some((r) => r.success === false)) {
    throw new Error(`La consulta SQL no tuvo éxito: ${consulta}\n${ejecucion.stdout}`);
  }
  return resultado.map((r) => r.results ?? []);
}

/** SQL que apaga todos los avisos (correo y notificación) de todas las cuentas. */
export const APAGAR_AVISOS = `INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo,
    resumen_hora, previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo,
    resumen_push, asignacion_push, previo_push, semanal_push)
  SELECT id, 0, NULL, 0, NULL, 0, 0, 0, 0, 0, 0 FROM usuarios`;
