// Acceso a la base D1 local de las pruebas (la misma que usa `wrangler dev`).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
 * por separado (en orden). Todas van en una transacción, como en `wrangler d1 execute`; si
 * ninguna escribe, es de solo lectura y no le quita al Worker el candado de escritura.
 *
 * Abre el archivo SQLite de la base local en vez de llamar a `wrangler d1 execute`, que arranca
 * otro `workerd` sobre los mismos datos en cada llamada: tarda segundos y a veces responde
 * `internal error`.
 */
export function sqlVarias(consulta: string): Fila[][] {
  const bd = new DatabaseSync(archivoBd());
  try {
    bd.exec("PRAGMA busy_timeout = 10000");
    bd.exec(ESCRIBE.test(consulta) ? "BEGIN IMMEDIATE" : "BEGIN");
    const resultados: Fila[][] = [];
    let resto = sinComentariosIniciales(consulta);
    while (resto !== "") {
      // `prepare` solo compila la primera sentencia; `sourceSQL` dice hasta dónde llegó.
      const sentencia = bd.prepare(resto);
      resultados.push(sentencia.all().map((fila) => ({ ...fila })));
      resto = sinComentariosIniciales(resto.slice(sentencia.sourceSQL.length));
    }
    bd.exec("COMMIT");
    return resultados;
  } catch (error) {
    throw new Error(`Falló la consulta SQL: ${consulta}\n${String(error)}`, { cause: error });
  } finally {
    bd.close(); // Sin `COMMIT`, cerrar deshace la transacción.
  }
}

/**
 * Si una consulta escribe. Una palabra de estas dentro de un texto solo adelanta el candado, que
 * no hace daño.
 */
const ESCRIBE = /\b(insert|update|delete|replace|create|drop|alter)\b/i;

/** Quita los espacios, comentarios y `;` que no son parte de ninguna sentencia. */
function sinComentariosIniciales(texto: string): string {
  return texto.replace(/^(\s|;|--[^\n]*|\/\*[\s\S]*?\*\/)+/, "");
}

/** El archivo que `wrangler` creó para la base local (su nombre es un hash). */
function archivoBd(): string {
  const carpeta = join(RAIZ, DIRECTORIO_DATOS, "v3", "d1", "miniflare-D1DatabaseObject");
  if (!existsSync(carpeta)) {
    throw new Error(
      `No existe la base local de pruebas (${carpeta}). La crean el \`globalSetup\` de la suite, al ` +
        "aplicar las migraciones locales y levantar `wrangler dev`: corre las pruebas con " +
        "`npm run probar:api`.",
    );
  }
  const archivos = readdirSync(carpeta).filter((n) => n.endsWith(".sqlite") && n !== "metadata.sqlite");
  if (archivos.length !== 1) {
    throw new Error(`Se esperaba una sola base en ${carpeta} y hay ${archivos.length}`);
  }
  return join(carpeta, archivos[0]);
}

/** Aplica un archivo `.sql` a la base local con `wrangler d1 execute --file`; lanza si falla. */
export function sqlArchivo(ruta: string): void {
  const ejecucion = spawnSync(
    process.execPath,
    [CLI, "d1", "execute", NOMBRE_BD, "--local", "--persist-to", DIRECTORIO_DATOS,
     "--file", ruta, "--json"],
    { cwd: RAIZ, encoding: "utf8", env: { ...process.env, CI: "true" } },
  );
  if (ejecucion.status !== 0) {
    throw new Error(`Falló --file ${ruta}\n${ejecucion.stdout}\n${ejecucion.stderr}`);
  }
}

/** SQL que apaga todos los avisos (correo y notificación) de todas las cuentas. */
export const APAGAR_AVISOS = `INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo,
    resumen_hora, previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo,
    resumen_push, asignacion_push, previo_push, semanal_push)
  SELECT id, 0, NULL, 0, NULL, 0, 0, 0, 0, 0, 0 FROM usuarios`;
