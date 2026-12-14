// Identificadores que no se reutilizan después de un borrado (Tarea 12b de la fase 2): con
// `AUTOINCREMENT`, la fila nueva nunca recibe el id de la última borrada ni hereda su auditoría.
// "Hoy" es el martes 2026-11-10.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Fila, RAIZ, lit, sql } from "./bd";
import { type Cuadrilla, como, crearSerie, cuadrilla, resolver } from "./actividades";

const LENTA = 60_000;

let c: Cuadrilla;

beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

/** Diaria desde el 1 de noviembre. */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01", ...extra };
}

async function exigir<T>(r: Response, estado: number): Promise<T> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Mayor id de la tabla (0 si está vacía). */
function maximo(tabla: "series" | "categorias" | "pausas" | "ocurrencias"): number {
  return Number(sql(`SELECT COALESCE(max(id), 0) AS n FROM ${tabla}`)[0].n);
}

/** Crea una pausa abierta desde `desde` y devuelve su id. */
async function pausar(serieId: number, desde: string): Promise<number> {
  const r = await como(c.miembro1, "POST", `/api/series/${serieId}/pausas`, { desde });
  return (await exigir<{ id: number }>(r, 201)).id;
}

async function quitarPausa(serieId: number, pausaId: number): Promise<void> {
  await exigir(await como(c.miembro1, "DELETE", `/api/series/${serieId}/pausas/${pausaId}`), 200);
}

describe("identificadores que no se reutilizan", () => {
  it("una_serie_nueva_no_reutiliza_el_id_de_la_ultima_borrada", async () => {
    const a = await crearSerie(c.miembro1, diaria("Serie A"));
    expect(maximo("series")).toBe(a.id);
    // Sin registros: se borra de verdad.
    const borrada = await exigir(await como(c.miembro1, "DELETE", `/api/series/${a.id}`), 200);
    expect(borrada).toEqual({ ok: true, resultado: "borrada" });
    const b = await crearSerie(c.miembro1, diaria("Serie B"));
    expect(b.id).toBeGreaterThan(a.id);
    // La serie nueva no hereda la auditoría de la borrada.
    const acciones = sql(
      `SELECT accion FROM auditoria WHERE entidad = 'serie' AND entidad_id = ${lit(b.id)} ORDER BY id`,
    ).map((f) => f.accion);
    expect(acciones).toEqual(["serie.crear"]);
  }, LENTA);

  it("una_categoria_nueva_no_reutiliza_el_id_de_la_ultima_borrada", async () => {
    const crear = async (nombre: string) =>
      (await exigir<{ id: number }>(await como(c.jefe1, "POST", "/api/categorias", { nombre, color: "azul" }), 201)).id;
    const a = await crear("Categoría A de ids");
    expect(maximo("categorias")).toBe(a);
    await exigir(await como(c.jefe1, "DELETE", `/api/categorias/${a}`), 200);
    const b = await crear("Categoría B de ids");
    expect(b).toBeGreaterThan(a);
    const acciones = sql(
      `SELECT accion FROM auditoria WHERE entidad = 'categoria' AND entidad_id = ${lit(b)} ORDER BY id`,
    ).map((f) => f.accion);
    expect(acciones).toEqual(["categoria.crear"]);
  }, LENTA);

  it("una_pausa_nueva_no_reutiliza_el_id_de_la_ultima_borrada", async () => {
    const s = await crearSerie(c.miembro1, diaria("Pausas de ids"));
    const a = await pausar(s.id, "2026-11-20");
    expect(maximo("pausas")).toBe(a);
    await quitarPausa(s.id, a);
    const b = await pausar(s.id, "2026-11-20");
    expect(b).toBeGreaterThan(a);
  }, LENTA);

  it("la_auditoria_de_una_pausa_nueva_tras_borrar_la_ultima_lleva_su_id_real", async () => {
    const s = await crearSerie(c.miembro1, diaria("Auditoría de pausas"));
    const a = await pausar(s.id, "2026-11-20");
    await quitarPausa(s.id, a);
    const b = await pausar(s.id, "2026-11-20");
    const detalles = sql(
      `SELECT detalle FROM auditoria WHERE entidad = 'serie' AND entidad_id = ${lit(s.id)}
       AND accion = 'serie.pausar' ORDER BY id`,
    ).map((f) => JSON.parse(String(f.detalle)));
    expect(detalles).toEqual([
      { pausa_id: a, desde: "2026-11-20", hasta: null },
      { pausa_id: b, desde: "2026-11-20", hasta: null },
    ]);
  }, LENTA);

  it("la_auditoria_de_una_ocurrencia_nueva_lleva_su_id_real_tras_una_purga", async () => {
    const x = await crearSerie(c.miembro1, diaria("Para purgar en ids"));
    const y = await crearSerie(c.miembro1, diaria("Sigue en ids", { subtareas: ["Paso"] }));
    expect((await resolver(c.miembro1, x.id, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(200);
    const purgada = maximo("ocurrencias");
    expect(await exigir(await como(c.admin, "DELETE", `/api/series/${x.id}?definitivo=1`), 200))
      .toEqual({ ok: true, resultado: "borrada" });

    // Completar una fecha de otra serie crea una fila nueva: su auditoría lleva su id real.
    expect((await resolver(c.miembro1, y.id, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(200);
    const [nueva] = sql(`SELECT id FROM ocurrencias WHERE serie_id = ${lit(y.id)} AND fecha_original = '2026-11-10'`);
    expect(Number(nueva.id)).toBeGreaterThan(purgada);
    const auditadas = sql(
      `SELECT entidad_id FROM auditoria WHERE entidad = 'ocurrencia' AND accion = 'ocurrencia.completar'
       AND usuario_id = ${lit(c.miembro1.id)} ORDER BY id DESC LIMIT 1`,
    );
    expect(auditadas).toEqual([{ entidad_id: nueva.id }]);

    // Marcar una subtarea en una fecha sin fila también la crea: misma comprobación.
    const [subtarea] = sql(`SELECT id FROM subtareas WHERE serie_id = ${lit(y.id)}`);
    const r = await como(c.miembro1, "PUT", `/api/series/${y.id}/ocurrencias/2026-11-09/subtareas/${subtarea.id}`,
      { hecha: true, version: 0 });
    expect(r.status).toBe(200);
    const [marcada] = sql(`SELECT id FROM ocurrencias WHERE serie_id = ${lit(y.id)} AND fecha_original = '2026-11-09'`);
    const [auditoria] = sql(
      `SELECT entidad_id FROM auditoria WHERE entidad = 'ocurrencia' AND accion = 'ocurrencia.subtarea'
       AND usuario_id = ${lit(c.miembro1.id)} ORDER BY id DESC LIMIT 1`,
    );
    expect(auditoria).toEqual({ entidad_id: marcada.id });
  }, LENTA);
});

// La migración 0003 sobre una base con datos: una base local propia (otra carpeta, no la de la
// suite), con su propia carpeta de migraciones para aplicar primero 0001–0002 y después 0003
// con `wrangler d1 migrations apply`, igual que en producción.
describe("migración 0003 con datos", () => {
  const CLI = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
  let carpeta: string;
  let migraciones: string;

  beforeAll(() => {
    carpeta = mkdtempSync(join(tmpdir(), "kairos-0003-"));
    migraciones = join(carpeta, "migrations");
    mkdirSync(migraciones);
    // Solo lo que `d1` necesita; el id no importa: todo es `--local`.
    writeFileSync(
      join(carpeta, "wrangler.toml"),
      [
        'name = "kairos-migracion"',
        'compatibility_date = "2026-11-10"',
        "[[d1_databases]]",
        'binding = "DB"',
        'database_name = "kairos"',
        'database_id = "00000000-0000-0000-0000-000000000000"',
        'migrations_dir = "migrations"',
      ].join("\n"),
    );
  });

  afterAll(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  function wrangler(args: string[]): string {
    const r = spawnSync(process.execPath, [CLI, ...args, "--local", "--persist-to", "datos"], {
      cwd: carpeta, encoding: "utf8", env: { ...process.env, CI: "true" },
    });
    if (r.status !== 0) throw new Error(`wrangler ${args.join(" ")}:\n${r.stdout}\n${r.stderr}`);
    return r.stdout;
  }

  function aplicar(...archivos: string[]): void {
    for (const a of archivos) copyFileSync(join(RAIZ, "migrations", a), join(migraciones, a));
    wrangler(["d1", "migrations", "apply", "kairos"]);
  }

  function consultas(consulta: string): Fila[][] {
    const salida = wrangler(["d1", "execute", "kairos", "--json", "--command", consulta]);
    const resultado = JSON.parse(salida) as Array<{ results?: Fila[]; success?: boolean }>;
    if (resultado.some((r) => r.success === false)) throw new Error(`falló: ${consulta}\n${salida}`);
    return resultado.map((r) => r.results ?? []);
  }

  const FAMILIA = ["categorias", "series", "pausas", "subtareas", "ocurrencias", "subtareas_hechas"];
  const TODO = FAMILIA.map((t) => `SELECT * FROM ${t} ORDER BY 1, 2`).join(";\n");

  it("aplicar 0003 conserva todas las filas con sus ids, las claves foráneas y los borrados en cascada", () => {
    aplicar("0001_inicial.sql", "0002_fase_2.sql");
    // Ids salteados y no consecutivos: si algo los renumerara, se notaría.
    consultas(
      `INSERT INTO equipos (id, nombre, creado_en) VALUES (3, 'Equipo', '2026-11-01T00:00:00Z');
       INSERT INTO usuarios (id, equipo_id, nombre, correo, rol, hash_contrasena, creado_en)
         VALUES (4, 3, 'Ana', 'ana@example.com', 'jefe', 'x', '2026-11-01T00:00:00Z');
       INSERT INTO categorias (id, equipo_id, nombre, color) VALUES (6, 3, 'Ventas', 'azul'), (2, 3, 'Otra', 'verde');
       INSERT INTO series (id, equipo_id, creador_id, responsable_id, categoria_id, titulo, regla_tipo,
                           regla_intervalo, fecha_inicio, arrastrar, creado_en)
         VALUES (8, 3, 4, 4, 6, 'Diaria', 'diaria', 1, '2026-11-01', 1, '2026-11-01T00:00:00Z');
       INSERT INTO series (id, equipo_id, creador_id, responsable_id, titulo, regla_tipo, fecha_inicio,
                           arrastrar, serie_origen_id, creado_en, eliminada_en)
         VALUES (12, 3, 4, 4, 'Sucesora', 'unica', '2026-11-20', 0, 8, '2026-11-02T00:00:00Z', NULL);
       INSERT INTO pausas (id, serie_id, desde, hasta) VALUES (9, 8, '2026-11-05', '2026-11-06');
       INSERT INTO subtareas (id, serie_id, titulo, orden) VALUES (14, 8, 'Uno', 1), (15, 8, 'Dos', 2);
       INSERT INTO ocurrencias (id, serie_id, fecha_original, estado, completada_en, completada_por,
                                version, actualizado_en)
         VALUES (21, 8, '2026-11-03', 'completada', '2026-11-03T16:00:00Z', 4, 2, '2026-11-03T16:00:00Z');
       INSERT INTO subtareas_hechas (ocurrencia_id, subtarea_id) VALUES (21, 15)`,
    );
    const antes = consultas(TODO);
    expect(antes.map((filas) => filas.length)).toEqual([2, 2, 1, 2, 1, 1]);

    aplicar("0003_ids_sin_reutilizar.sql");

    const despues = consultas(TODO);
    expect(despues).toEqual(antes);
    const [secuencia, violaciones] = consultas(
      // `d1_migrations` (de wrangler) también es AUTOINCREMENT: no es de esta migración.
      `SELECT name, seq FROM sqlite_sequence WHERE name <> 'd1_migrations' ORDER BY name;
       PRAGMA foreign_key_check`,
    );
    // Copiar con ids explícitos deja la secuencia en el mayor id copiado.
    expect(secuencia).toEqual([
      { name: "categorias", seq: 6 }, { name: "ocurrencias", seq: 21 }, { name: "pausas", seq: 9 },
      { name: "series", seq: 12 }, { name: "subtareas", seq: 15 },
    ]);
    expect(violaciones).toEqual([]);

    // Las claves foráneas apuntan a las tablas nuevas: una categoría en uso no se puede borrar.
    expect(() => consultas("DELETE FROM categorias WHERE id = 6")).toThrow();
    // Una fila nueva recibe un id mayor que todos, aun después de borrar la de id más alto.
    const [[nueva]] = consultas(
      `DELETE FROM pausas WHERE id = 9;
       INSERT INTO pausas (serie_id, desde) VALUES (8, '2026-11-20') RETURNING id`,
    ).filter((filas) => filas.length > 0);
    expect(nueva).toEqual({ id: 10 });

    // Borrar la serie borra en cascada sus pausas, subtareas, ocurrencias y marcas; la sucesora
    // pierde la referencia por la aplicación (aquí se suelta antes, como hace la API).
    const restos = consultas(
      `UPDATE series SET serie_origen_id = NULL WHERE serie_origen_id = 8;
       DELETE FROM series WHERE id = 8;
       SELECT count(*) AS n FROM pausas WHERE serie_id = 8;
       SELECT count(*) AS n FROM subtareas WHERE serie_id = 8;
       SELECT count(*) AS n FROM ocurrencias WHERE serie_id = 8;
       SELECT count(*) AS n FROM subtareas_hechas;
       SELECT id FROM series ORDER BY id;
       SELECT id FROM categorias ORDER BY id`,
    ).slice(2);
    expect(restos).toEqual([
      [{ n: 0 }], [{ n: 0 }], [{ n: 0 }], [{ n: 0 }], [{ id: 12 }], [{ id: 2 }, { id: 6 }],
    ]);
  }, 5 * LENTA);
});
