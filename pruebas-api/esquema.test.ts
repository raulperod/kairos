import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { RAIZ, lit, sql, sqlVarias } from "./bd";

const TABLAS = [
  "accesos_mcp", "auditoria", "ausencias", "avisos_enviados", "categorias", "codigos_recuperacion", "conexiones_mcp", "equipos", "estado_avisos", "festivos", "limites_mcp",
  "ocurrencias", "pausas", "pertenencias", "preferencias_avisos", "responsables_serie", "series",
  "sesiones", "solicitudes_mcp", "subtareas", "subtareas_hechas", "suplencias", "suscripciones_push", "usuarios",
];

const AHORA = "2026-11-10T12:00:00Z";

/** Tablas que la migración 0003 reconstruye (ids con `AUTOINCREMENT`). */
const RECONSTRUIDAS = ["categorias", "ocurrencias", "pausas", "series", "subtareas", "subtareas_hechas"];

/** Tablas cuyas columnas y claves foráneas se comprueban: las reconstruidas y las que llegaron después. */
const CON_COLUMNAS = [...RECONSTRUIDAS, "festivos"];

/** [tabla, columna, tipo, not null, valor por defecto, posición en la clave primaria]. */
const COLUMNAS_ESPERADAS = [
  ["categorias", "id", "INTEGER", 0, null, 1],
  ["categorias", "equipo_id", "INTEGER", 1, null, 0],
  ["categorias", "nombre", "TEXT", 1, null, 0],
  ["categorias", "color", "TEXT", 1, null, 0],
  ["festivos", "fecha", "TEXT", 0, null, 1],
  ["festivos", "nombre", "TEXT", 1, null, 0],
  ["festivos", "agregado_el", "TEXT", 1, null, 0],
  ["festivos", "agregado_por", "INTEGER", 1, null, 0],
  ["ocurrencias", "id", "INTEGER", 0, null, 1],
  ["ocurrencias", "serie_id", "INTEGER", 1, null, 0],
  ["ocurrencias", "fecha_original", "TEXT", 1, null, 0],
  ["ocurrencias", "estado", "TEXT", 1, null, 0],
  ["ocurrencias", "fecha_nueva", "TEXT", 0, null, 0],
  ["ocurrencias", "motivo", "TEXT", 0, null, 0],
  ["ocurrencias", "comentario", "TEXT", 0, null, 0],
  ["ocurrencias", "completada_en", "TEXT", 0, null, 0],
  ["ocurrencias", "completada_por", "INTEGER", 0, null, 0],
  ["ocurrencias", "version", "INTEGER", 1, "0", 0],
  ["ocurrencias", "actualizado_en", "TEXT", 1, null, 0],
  ["ocurrencias", "fecha_tocaba", "TEXT", 0, null, 0],
  ["pausas", "id", "INTEGER", 0, null, 1],
  ["pausas", "serie_id", "INTEGER", 1, null, 0],
  ["pausas", "desde", "TEXT", 1, null, 0],
  ["pausas", "hasta", "TEXT", 0, null, 0],
  ["series", "id", "INTEGER", 0, null, 1],
  ["series", "equipo_id", "INTEGER", 0, null, 0],
  ["series", "creador_id", "INTEGER", 1, null, 0],
  ["series", "responsable_id", "INTEGER", 1, null, 0],
  ["series", "categoria_id", "INTEGER", 0, null, 0],
  ["series", "titulo", "TEXT", 1, null, 0],
  ["series", "descripcion", "TEXT", 0, null, 0],
  ["series", "prioridad", "TEXT", 1, "'media'", 0],
  ["series", "hora", "TEXT", 0, null, 0],
  ["series", "duracion_min", "INTEGER", 0, null, 0],
  ["series", "regla_tipo", "TEXT", 1, null, 0],
  ["series", "regla_intervalo", "INTEGER", 0, null, 0],
  ["series", "regla_dias_semana", "INTEGER", 0, null, 0],
  ["series", "regla_dia_mes", "INTEGER", 0, null, 0],
  ["series", "regla_posicion", "INTEGER", 0, null, 0],
  ["series", "regla_mes", "INTEGER", 0, null, 0],
  ["series", "fecha_inicio", "TEXT", 1, null, 0],
  ["series", "fecha_fin", "TEXT", 0, null, 0],
  ["series", "arrastrar", "INTEGER", 1, null, 0],
  ["series", "serie_origen_id", "INTEGER", 0, null, 0],
  ["series", "creado_en", "TEXT", 1, null, 0],
  ["series", "eliminada_en", "TEXT", 0, null, 0],
  ["series", "para_equipo", "INTEGER", 1, "0", 0],
  ["series", "plazo_dias", "INTEGER", 1, "1", 0],
  ["series", "si_no_habil", "TEXT", 1, "'igual'", 0],
  ["subtareas", "id", "INTEGER", 0, null, 1],
  ["subtareas", "serie_id", "INTEGER", 1, null, 0],
  ["subtareas", "titulo", "TEXT", 1, null, 0],
  ["subtareas", "orden", "INTEGER", 1, null, 0],
  ["subtareas_hechas", "ocurrencia_id", "INTEGER", 1, null, 1],
  ["subtareas_hechas", "subtarea_id", "INTEGER", 1, null, 2],
];

/** [tabla, columna, tabla referida, columna referida, ON DELETE]. */
const CLAVES_ESPERADAS = [
  ["categorias", "equipo_id", "equipos", "id", "NO ACTION"],
  ["festivos", "agregado_por", "usuarios", "id", "NO ACTION"],
  ["ocurrencias", "completada_por", "usuarios", "id", "NO ACTION"],
  ["ocurrencias", "serie_id", "series", "id", "CASCADE"],
  ["pausas", "serie_id", "series", "id", "CASCADE"],
  ["series", "categoria_id", "categorias", "id", "NO ACTION"],
  ["series", "creador_id", "usuarios", "id", "NO ACTION"],
  ["series", "equipo_id", "equipos", "id", "NO ACTION"],
  ["series", "responsable_id", "usuarios", "id", "NO ACTION"],
  ["series", "serie_origen_id", "series", "id", "NO ACTION"],
  ["subtareas", "serie_id", "series", "id", "CASCADE"],
  ["subtareas_hechas", "ocurrencia_id", "ocurrencias", "id", "CASCADE"],
  ["subtareas_hechas", "subtarea_id", "subtareas", "id", "CASCADE"],
];

/** [tabla, índice, único, origen ('c' CREATE INDEX, 'u' UNIQUE, 'pk' clave primaria)]. */
const INDICES_ESPERADOS = [
  ["categorias", "idx_categorias_equipo_nombre", 1, "c"],
  ["ocurrencias", "idx_ocurrencias_fecha_nueva", 0, "c"],
  ["ocurrencias", "sqlite_autoindex_ocurrencias_1", 1, "u"],
  ["pausas", "idx_pausas_serie", 0, "c"],
  ["series", "idx_series_equipo", 0, "c"],
  ["series", "idx_series_origen", 0, "c"],
  ["subtareas", "idx_subtareas_serie", 0, "c"],
  ["subtareas_hechas", "sqlite_autoindex_subtareas_hechas_1", 1, "pk"],
];

/** CHECK de las tablas reconstruidas (con los espacios normalizados). */
const CHECKS_ESPERADOS = [
  ["series", "CHECK (prioridad IN ('alta', 'media', 'baja'))"],
  ["series", "CHECK (regla_tipo IN ('unica', 'diaria', 'semanal', 'mensual_dia', 'mensual_posicion', 'anual'))"],
  ["series", "CHECK (arrastrar IN (0, 1))"],
  ["series", "CHECK (para_equipo IN (0, 1))"],
  ["series", "CHECK (si_no_habil IN ('igual', 'saltar', 'siguiente', 'anterior'))"],
  ["ocurrencias", "CHECK (estado IN ('pendiente', 'completada', 'pospuesta', 'omitida'))"],
];

function sembrarSerie(): number {
  // Sin ids fijos: otras pruebas siembran en la misma base.
  const [fila] = sql(
    `INSERT INTO equipos (nombre, creado_en) VALUES ('Equipo', ${lit(AHORA)});
     INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, creado_en)
       VALUES (last_insert_rowid(), 'Ana', ${lit(`ana-${Date.now()}@example.com`)}, 'jefe', 'x', ${lit(AHORA)});
     INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, regla_tipo,
                         fecha_inicio, arrastrar, creado_en)
       SELECT equipo_id, id, id, 'Serie', 'unica', '2026-11-10', 1, ${lit(AHORA)}
       FROM usuarios WHERE id = last_insert_rowid()
       RETURNING id`,
  );
  return Number(fila.id);
}

describe("esquema de D1", () => {
  it("tiene exactamente las 24 tablas de la especificación", () => {
    const filas = sql(
      `SELECT name FROM sqlite_master WHERE type = 'table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'
       ORDER BY name`,
    );
    expect(filas.map((f) => f.name)).toEqual(TABLAS);
  });

  it("la migración 0002: series.eliminada_en y los índices nuevos existen", () => {
    const [columnas, indices] = sqlVarias(
      `SELECT name FROM pragma_table_info('series') WHERE name = 'eliminada_en';
       SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name IN (
         'idx_series_origen', 'idx_pausas_serie', 'idx_subtareas_serie',
         'idx_ocurrencias_fecha_nueva', 'idx_categorias_equipo_nombre') ORDER BY name`,
    );
    expect(columnas).toEqual([{ name: "eliminada_en" }]);
    expect(indices).toEqual([
      { name: "idx_categorias_equipo_nombre", tbl_name: "categorias" },
      { name: "idx_ocurrencias_fecha_nueva", tbl_name: "ocurrencias" },
      { name: "idx_pausas_serie", tbl_name: "pausas" },
      { name: "idx_series_origen", tbl_name: "series" },
      { name: "idx_subtareas_serie", tbl_name: "subtareas" },
    ]);
  });

  it("la migración 0004: los índices de la auditoría existen con sus columnas", () => {
    const [indices, creado, usuario] = sqlVarias(
      `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name IN (
         'idx_auditoria_creado', 'idx_auditoria_usuario') ORDER BY name;
       SELECT name FROM pragma_index_info('idx_auditoria_creado') ORDER BY seqno;
       SELECT name FROM pragma_index_info('idx_auditoria_usuario') ORDER BY seqno`,
    );
    expect(indices).toEqual([
      { name: "idx_auditoria_creado", tbl_name: "auditoria" },
      { name: "idx_auditoria_usuario", tbl_name: "auditoria" },
    ]);
    expect(creado.map((f) => f.name)).toEqual(["creado_en"]);
    expect(usuario.map((f) => f.name)).toEqual(["usuario_id", "creado_en"]);
  });

  it("la migración 0012: el índice de la auditoría por acción existe con sus columnas", () => {
    const [indices, columnas] = sqlVarias(
      `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name = 'idx_auditoria_accion';
       SELECT name FROM pragma_index_info('idx_auditoria_accion') ORDER BY seqno`,
    );
    expect(indices).toEqual([{ name: "idx_auditoria_accion", tbl_name: "auditoria" }]);
    expect(columnas.map((f) => f.name)).toEqual(["accion", "id"]);
  });

  it("la_0014_pone_saltar_solo_a_diarias_y_semanales", () => {
    const carpeta = join(RAIZ, "migrations");
    const archivos = readdirSync(carpeta).filter((n) => n.endsWith(".sql")).sort();
    const corte = archivos.indexOf("0014_festivos.sql");
    expect(corte).toBeGreaterThan(0);
    const bd = new DatabaseSync(":memory:");
    // En una transacción, como D1: la 0003 difiere las claves foráneas.
    const aplicar = (nombre: string) =>
      bd.exec(`BEGIN;\n${readFileSync(join(carpeta, nombre), "utf8")}\n;COMMIT`);
    archivos.slice(0, corte).forEach(aplicar);
    bd.exec(`INSERT INTO equipos (nombre, creado_en) VALUES ('Equipo', ${lit(AHORA)});
             INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena, creado_en)
               VALUES (1, 'Ana', 'ana@example.com', 'jefe', 'x', ${lit(AHORA)})`);
    for (const tipo of ["unica", "diaria", "semanal", "mensual_dia", "mensual_posicion", "anual"]) {
      bd.exec(`INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, regla_tipo,
                                   fecha_inicio, arrastrar, creado_en)
               VALUES (1, 1, 1, ${lit(tipo)}, ${lit(tipo)}, '2026-11-10', 1, ${lit(AHORA)})`);
    }
    aplicar("0014_festivos.sql");
    const filas = bd.prepare("SELECT regla_tipo AS tipo, si_no_habil AS valor FROM series").all();
    bd.close();
    expect(Object.fromEntries(filas.map((f) => [f.tipo, f.valor]))).toEqual({
      diaria: "saltar", semanal: "saltar", unica: "igual", mensual_dia: "igual",
      mensual_posicion: "igual", anual: "igual",
    });
  });

  it("la_migracion_conserva_los_datos: columnas y claves de las reconstruidas y de festivos, y sus CHECK e índices", () => {
    const [columnas, claves, indices, tablas, indiceNombre, secuencia] = sqlVarias(
      `SELECT m.name AS t, p.name, p.type, p."notnull" AS nn, p.dflt_value AS d, p.pk
         FROM sqlite_master m, pragma_table_info(m.name) p
        WHERE m.type = 'table' AND m.name IN (${CON_COLUMNAS.map(lit).join(", ")}) ORDER BY m.name, p.cid;
       SELECT m.name AS t, f."from" AS de, f."table" AS a, f."to" AS hacia, f.on_delete
         FROM sqlite_master m, pragma_foreign_key_list(m.name) f
        WHERE m.type = 'table' AND m.name IN (${CON_COLUMNAS.map(lit).join(", ")}) ORDER BY m.name, f."from";
       SELECT m.name AS t, i.name, i."unique" AS u, i.origin
         FROM sqlite_master m, pragma_index_list(m.name) i
        WHERE m.type = 'table' AND m.name IN (${RECONSTRUIDAS.map(lit).join(", ")}) ORDER BY m.name, i.name;
       SELECT name, sql FROM sqlite_master WHERE type = 'table'
          AND name IN (${RECONSTRUIDAS.map(lit).join(", ")}) ORDER BY name;
       SELECT sql FROM sqlite_master WHERE name = 'idx_categorias_equipo_nombre';
       SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`,
    );
    expect(columnas.map((f) => [f.t, f.name, f.type, f.nn, f.d, f.pk])).toEqual(COLUMNAS_ESPERADAS);
    expect(claves.map((f) => [f.t, f.de, f.a, f.hacia, f.on_delete])).toEqual(CLAVES_ESPERADAS);
    expect(indices.map((f) => [f.t, f.name, f.u, f.origin])).toEqual(INDICES_ESPERADOS);
    // Los CHECK siguen en la definición; los cinco ids son AUTOINCREMENT.
    const definicion = Object.fromEntries(
      tablas.map((f) => [String(f.name), String(f.sql).replace(/\s+/g, " ")]),
    );
    for (const [tabla, check] of CHECKS_ESPERADOS) expect(definicion[tabla], tabla).toContain(check);
    for (const tabla of RECONSTRUIDAS.filter((t) => t !== "subtareas_hechas")) {
      expect(definicion[tabla], tabla).toContain("id INTEGER PRIMARY KEY AUTOINCREMENT");
    }
    // Ninguna referencia quedó apuntando a una tabla temporal `_n`.
    for (const texto of Object.values(definicion)) expect(texto).not.toMatch(/_n"?\s*\(/);
    expect(String(indiceNombre[0].sql)).toContain("nombre COLLATE NOCASE");
    expect(secuencia).toEqual([{ name: "sqlite_sequence" }]);
  });

  it("la migración 0006: interruptores push y suscripciones_push", () => {
    const [columnasPush, columnas, claves, indices, indiceUsuario] = sqlVarias(
      `SELECT name, type, "notnull" AS nn, dflt_value AS d FROM pragma_table_info('preferencias_avisos')
        WHERE name LIKE '%_push' ORDER BY cid;
       SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('suscripciones_push') ORDER BY cid;
       SELECT "from" AS de, "table" AS a, "to" AS hacia, on_delete FROM pragma_foreign_key_list('suscripciones_push');
       SELECT name, "unique" AS u, origin FROM pragma_index_list('suscripciones_push') ORDER BY name;
       SELECT name FROM pragma_index_info('idx_suscripciones_push_usuario') ORDER BY seqno`,
    );
    expect(columnasPush.map((f) => [f.name, f.type, f.nn, f.d])).toEqual([
      ["resumen_push", "INTEGER", 0, null],
      ["asignacion_push", "INTEGER", 0, null],
      ["previo_push", "INTEGER", 0, null],
      ["semanal_push", "INTEGER", 0, null],
    ]);
    expect(columnas.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["id", "INTEGER", 0, null, 1],
      ["usuario_id", "INTEGER", 1, null, 0],
      ["endpoint", "TEXT", 1, null, 0],
      ["p256dh", "TEXT", 1, null, 0],
      ["auth", "TEXT", 1, null, 0],
      ["creada_en", "TEXT", 1, null, 0],
      ["ultimo_envio_en", "TEXT", 0, null, 0],
    ]);
    expect(claves).toEqual([{ de: "usuario_id", a: "usuarios", hacia: "id", on_delete: "CASCADE" }]);
    expect(indices.map((f) => [f.name, f.u, f.origin])).toEqual([
      ["idx_suscripciones_push_usuario", 0, "c"],
      ["sqlite_autoindex_suscripciones_push_1", 1, "u"],
    ]);
    expect(indiceUsuario.map((f) => f.name)).toEqual(["usuario_id"]);
  });

  it("la migración 0007: tablas, columna, índices y CHECK de para_equipo", () => {
    const [respCols, respClaves, respIdx, perCols, perClaves, perIdx, paraEquipo, defSeries, idxViejo] = sqlVarias(
      `SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('responsables_serie') ORDER BY cid;
       SELECT "from" AS de, "table" AS a, "to" AS hacia, on_delete FROM pragma_foreign_key_list('responsables_serie') ORDER BY "from";
       SELECT name FROM pragma_index_info('idx_responsables_serie_usuario') ORDER BY seqno;
       SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('pertenencias') ORDER BY cid;
       SELECT "from" AS de, "table" AS a, "to" AS hacia, on_delete FROM pragma_foreign_key_list('pertenencias') ORDER BY "from";
       SELECT i.name AS indice, c.name FROM sqlite_master i, pragma_index_info(i.name) c
        WHERE i.type = 'index' AND i.tbl_name = 'pertenencias' AND i.name LIKE 'idx_%' ORDER BY i.name;
       SELECT type, "notnull" AS nn, dflt_value AS d FROM pragma_table_info('series') WHERE name = 'para_equipo';
       SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'series';
       SELECT name FROM sqlite_master WHERE name = 'idx_series_responsable'`,
    );
    expect(respCols.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["serie_id", "INTEGER", 1, null, 1],
      ["usuario_id", "INTEGER", 1, null, 2],
    ]);
    expect(respClaves.map((f) => [f.de, f.a, f.hacia, f.on_delete])).toEqual([
      ["serie_id", "series", "id", "CASCADE"],
      ["usuario_id", "usuarios", "id", "NO ACTION"],
    ]);
    expect(respIdx.map((f) => f.name)).toEqual(["usuario_id"]);
    expect(perCols.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["id", "INTEGER", 0, null, 1],
      ["usuario_id", "INTEGER", 1, null, 0],
      ["equipo_id", "INTEGER", 1, null, 0],
      ["desde", "TEXT", 1, null, 0],
      ["hasta", "TEXT", 0, null, 0],
    ]);
    expect(perClaves.map((f) => [f.de, f.a, f.hacia, f.on_delete])).toEqual([
      ["equipo_id", "equipos", "id", "NO ACTION"],
      ["usuario_id", "usuarios", "id", "CASCADE"],
    ]);
    expect(perIdx.map((f) => [f.indice, f.name])).toEqual([
      ["idx_pertenencias_equipo", "equipo_id"],
      ["idx_pertenencias_usuario", "usuario_id"],
    ]);
    expect(paraEquipo).toEqual([{ type: "INTEGER", nn: 1, d: "0" }]);
    expect(String(defSeries[0].sql).replace(/\s+/g, " ")).toContain("CHECK (para_equipo IN (0, 1))");
    expect(idxViejo).toEqual([]);
  });

  it("0007: para_equipo vale 0 por omisión y rechaza otros valores", () => {
    const serie = sembrarSerie();
    expect(sql(`SELECT para_equipo FROM series WHERE id = ${lit(serie)}`)).toEqual([{ para_equipo: 0 }]);
    expect(() => sql(`UPDATE series SET para_equipo = 2 WHERE id = ${lit(serie)}`)).toThrow();
  });

  it("0007 copia cada responsable y abre una pertenencia por cuenta con equipo", () => {
    // El globalSetup ya migró, así que se siembra después y se ejecutan las mismas sentencias de
    // relleno que lleva el archivo de la migración, acotadas a lo sembrado aquí.
    const migracion = readFileSync(join(RAIZ, "migrations", "0007_varios_responsables.sql"), "utf8");
    const rellenoResp = migracion.match(/INSERT INTO responsables_serie[^;]*;/)?.[0];
    const rellenoPert = migracion.match(/INSERT INTO pertenencias[^;]*;/)?.[0];
    expect(rellenoResp).toBeDefined();
    expect(rellenoPert).toBeDefined();

    const serie = sembrarSerie();
    const [cuenta] = sql(`SELECT responsable_id AS id FROM series WHERE id = ${lit(serie)}`);
    const [admin] = sql(
      `INSERT INTO usuarios (nombre, correo, rol, hash_contrasena, creado_en)
       VALUES ('Admin', ${lit(`admin-${Date.now()}@example.com`)}, 'admin', 'x', ${lit(AHORA)}) RETURNING id`,
    );
    const idCuenta = Number(cuenta.id);
    const idAdmin = Number(admin.id);
    // Se limpia lo que pudiera haber para ver solo el efecto del relleno.
    sql(`DELETE FROM responsables_serie WHERE serie_id = ${lit(serie)};
         DELETE FROM pertenencias WHERE usuario_id IN (${lit(idCuenta)}, ${lit(idAdmin)})`);

    sql(
      `${rellenoResp!.replace(/;$/, "")} WHERE id = ${lit(serie)};
       ${rellenoPert!.replace(/;$/, "")} AND id IN (${lit(idCuenta)}, ${lit(idAdmin)});`,
    );

    const [responsables, pertenencias, paraEquipo, admins] = sqlVarias(
      `SELECT serie_id, usuario_id FROM responsables_serie WHERE serie_id = ${lit(serie)};
       SELECT p.equipo_id, p.desde, p.hasta, u.equipo_id AS equipo_actual, date(u.creado_en) AS creada
         FROM pertenencias p JOIN usuarios u ON u.id = p.usuario_id WHERE p.usuario_id = ${lit(idCuenta)};
       SELECT para_equipo FROM series WHERE id = ${lit(serie)};
       SELECT count(*) AS n FROM pertenencias WHERE usuario_id = ${lit(idAdmin)}`,
    );
    expect(responsables).toEqual([{ serie_id: serie, usuario_id: idCuenta }]);
    expect(paraEquipo).toEqual([{ para_equipo: 0 }]);
    expect(pertenencias).toHaveLength(1);
    expect(pertenencias[0].equipo_id).toBe(pertenencias[0].equipo_actual);
    expect(pertenencias[0].desde).toBe(pertenencias[0].creada);
    expect(pertenencias[0].desde).toBe("2026-11-10");
    expect(pertenencias[0].hasta).toBeNull();
    expect(admins).toEqual([{ n: 0 }]);
  });

  it("0008_crea_las_tablas_del_mcp", () => {
    const [tablas, indice, estados] = sqlVarias(
      `SELECT name FROM sqlite_master WHERE type = 'table'
        AND name IN ('solicitudes_mcp', 'conexiones_mcp', 'accesos_mcp', 'limites_mcp') ORDER BY name;
       SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_conexiones_mcp_vigente';
       SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'solicitudes_mcp'`,
    );
    expect(tablas.map((f) => f.name)).toEqual(["accesos_mcp", "conexiones_mcp", "limites_mcp", "solicitudes_mcp"]);
    const def = String(indice[0].sql).replace(/\s+/g, " ");
    expect(def).toContain("CREATE UNIQUE INDEX");
    expect(def).toContain("(usuario_id, cliente_id) WHERE revocada_en IS NULL");
    expect(String(estados[0].sql).replace(/\s+/g, " ")).toContain("CHECK (estado IN ('pendiente', 'aprobada', 'rechazada'))");
  });

  it("0009: usuarios.totp_ultimo_paso (anti-replay) y los índices del registro y la poda del MCP", () => {
    const [columna, indices, conexion, creado, dia] = sqlVarias(
      `SELECT type, "notnull", dflt_value FROM pragma_table_info('usuarios') WHERE name = 'totp_ultimo_paso';
       SELECT name, tbl_name FROM sqlite_master WHERE type = 'index'
         AND name IN ('idx_accesos_mcp_conexion', 'idx_accesos_mcp_creado', 'idx_limites_mcp_dia') ORDER BY name;
       SELECT name FROM pragma_index_info('idx_accesos_mcp_conexion') ORDER BY seqno;
       SELECT name FROM pragma_index_info('idx_accesos_mcp_creado') ORDER BY seqno;
       SELECT name FROM pragma_index_info('idx_limites_mcp_dia') ORDER BY seqno`,
    );
    expect(columna).toEqual([{ type: "INTEGER", notnull: 0, dflt_value: null }]);
    expect(indices).toEqual([
      { name: "idx_accesos_mcp_conexion", tbl_name: "accesos_mcp" },
      { name: "idx_accesos_mcp_creado", tbl_name: "accesos_mcp" },
      { name: "idx_limites_mcp_dia", tbl_name: "limites_mcp" },
    ]);
    expect(conexion).toEqual([{ name: "conexion_id" }]);
    expect(creado).toEqual([{ name: "creado_en" }]);
    expect(dia).toEqual([{ name: "dia" }]);
  });

  it("series tiene plazo_dias con valor por omisión 1", () => {
    const serie = sembrarSerie();
    expect(sql(`SELECT plazo_dias FROM series WHERE id = ${lit(serie)}`)).toEqual([{ plazo_dias: 1 }]);
    sql(`UPDATE series SET plazo_dias = 31 WHERE id = ${lit(serie)}`);
    expect(() => sql(`UPDATE series SET plazo_dias = 0 WHERE id = ${lit(serie)}`)).toThrow();
    expect(() => sql(`UPDATE series SET plazo_dias = 32 WHERE id = ${lit(serie)}`)).toThrow();
  });

  it("la migración 0011: ausencias y suplencias con sus columnas, claves, índices y CHECK", () => {
    const [ausCols, ausClaves, supCols, supClaves, indices, defAusencias] = sqlVarias(
      `SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('ausencias') ORDER BY cid;
       SELECT "from" AS de, "table" AS a, "to" AS hacia, on_delete FROM pragma_foreign_key_list('ausencias') ORDER BY "from";
       SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('suplencias') ORDER BY cid;
       SELECT "from" AS de, "table" AS a, "to" AS hacia, on_delete FROM pragma_foreign_key_list('suplencias') ORDER BY "from";
       SELECT i.name AS indice, c.name FROM sqlite_master i, pragma_index_info(i.name) c
        WHERE i.type = 'index' AND i.tbl_name IN ('ausencias', 'suplencias') AND i.name LIKE 'idx_%'
        ORDER BY i.name, c.seqno;
       SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ausencias'`,
    );
    expect(ausCols.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["id", "INTEGER", 0, null, 1],
      ["usuario_id", "INTEGER", 1, null, 0],
      ["desde", "TEXT", 1, null, 0],
      ["hasta", "TEXT", 1, null, 0],
      ["estado", "TEXT", 1, null, 0],
      ["nota", "TEXT", 0, null, 0],
      ["motivo_rechazo", "TEXT", 0, null, 0],
      ["creada_por", "INTEGER", 1, null, 0],
      ["creada_en", "TEXT", 1, null, 0],
      ["decidida_por", "INTEGER", 0, null, 0],
      ["decidida_en", "TEXT", 0, null, 0],
      ["version", "INTEGER", 1, "0", 0],
      ["actualizada_en", "TEXT", 1, null, 0],
    ]);
    expect(ausClaves.map((f) => [f.de, f.a, f.hacia, f.on_delete])).toEqual([
      ["creada_por", "usuarios", "id", "NO ACTION"],
      ["decidida_por", "usuarios", "id", "NO ACTION"],
      ["usuario_id", "usuarios", "id", "NO ACTION"],
    ]);
    expect(supCols.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["id", "INTEGER", 0, null, 1],
      ["ausencia_id", "INTEGER", 1, null, 0],
      ["serie_id", "INTEGER", 1, null, 0],
      ["suplente_id", "INTEGER", 1, null, 0],
      ["desde", "TEXT", 1, null, 0],
      ["hasta", "TEXT", 1, null, 0],
    ]);
    expect(supClaves.map((f) => [f.de, f.a, f.hacia, f.on_delete])).toEqual([
      ["ausencia_id", "ausencias", "id", "CASCADE"],
      ["serie_id", "series", "id", "CASCADE"],
      ["suplente_id", "usuarios", "id", "NO ACTION"],
    ]);
    expect(indices.map((f) => [f.indice, f.name])).toEqual([
      ["idx_ausencias_usuario", "usuario_id"],
      ["idx_ausencias_usuario", "desde"],
      ["idx_suplencias_ausencia", "ausencia_id"],
      ["idx_suplencias_ausencia", "serie_id"],
      ["idx_suplencias_suplente", "suplente_id"],
    ]);
    expect(String(defAusencias[0].sql).replace(/\s+/g, " ")).toContain(
      "CHECK (estado IN ('solicitada', 'aprobada', 'rechazada', 'cancelada'))",
    );
  });

  it("la migración 0013: estado_avisos y el vencimiento de los apartados", () => {
    const [estado, enCurso] = sqlVarias(
      `SELECT name, type, "notnull" AS nn, dflt_value AS d, pk FROM pragma_table_info('estado_avisos') ORDER BY cid;
       SELECT m.name AS t, p.name, p.type, p."notnull" AS nn, p.dflt_value AS d, p.pk
         FROM sqlite_master m, pragma_table_info(m.name) p
        WHERE m.name = 'avisos_enviados' AND p.name = 'en_curso_hasta'`,
    );
    expect(estado.map((f) => [f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["fecha", "TEXT", 0, null, 1],
      ["pasadas", "INTEGER", 1, "0", 0],
      ["ultima_pasada_en", "TEXT", 1, null, 0],
      ["correos_enviados", "INTEGER", 1, "0", 0],
      ["correos_fallidos", "INTEGER", 1, "0", 0],
      ["correos_permanentes", "INTEGER", 1, "0", 0],
      ["push_enviados", "INTEGER", 1, "0", 0],
      ["push_fallidos", "INTEGER", 1, "0", 0],
      ["push_borradas", "INTEGER", 1, "0", 0],
      ["errores_bd", "INTEGER", 1, "0", 0],
      ["por_tope", "INTEGER", 1, "0", 0],
      ["por_cuota", "INTEGER", 1, "0", 0],
      ["ultimo_problema", "TEXT", 0, null, 0],
      ["ultimo_problema_en", "TEXT", 0, null, 0],
    ]);
    expect(enCurso.map((f) => [f.t, f.name, f.type, f.nn, f.d, f.pk])).toEqual([
      ["avisos_enviados", "en_curso_hasta", "TEXT", 0, null, 0],
    ]);
  });

  it("una_sola_conexion_vigente_por_usuario_y_cliente", () => {
    const [u] = sql(
      `INSERT INTO usuarios (nombre, correo, rol, hash_contrasena, creado_en)
       VALUES ('Mía', ${lit(`mia-${Date.now()}@example.com`)}, 'miembro', 'x', ${lit(AHORA)}) RETURNING id`,
    );
    const id = Number(u.id);
    const insertar = (revocada: string | null) =>
      sql(`INSERT INTO conexiones_mcp (usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes, autorizada_en, revocada_en)
           VALUES (${lit(id)}, 'cliente-1', 'IA', 'https://ia.example/cb', 'pendientes:leer', ${lit(AHORA)}, ${lit(revocada)})`);
    insertar(AHORA);
    insertar(null);
    expect(() => insertar(null)).toThrow();
    insertar(AHORA);
  });

  it("suscripciones_push: endpoint único, CHECK de los push y borrado en cascada", () => {
    const [u] = sql(
      `INSERT INTO usuarios (nombre, correo, rol, hash_contrasena, creado_en)
       VALUES ('Pía', ${lit(`pia-${Date.now()}@example.com`)}, 'miembro', 'x', ${lit(AHORA)}) RETURNING id`,
    );
    const id = Number(u.id);
    const insertar = `INSERT INTO suscripciones_push (usuario_id, endpoint, p256dh, auth, creada_en)
                      VALUES (${lit(id)}, ${lit(`https://fcm.googleapis.com/fcm/send/${id}`)}, 'p', 'a', ${lit(AHORA)})`;
    sql(insertar);
    expect(() => sql(insertar)).toThrow();
    sql(`INSERT INTO preferencias_avisos (usuario_id, resumen_push) VALUES (${lit(id)}, 1)`);
    expect(() =>
      sql(`UPDATE preferencias_avisos SET semanal_push = 2 WHERE usuario_id = ${lit(id)}`),
    ).toThrow();
    sql(`DELETE FROM usuarios WHERE id = ${lit(id)}`);
    expect(sql(`SELECT count(*) AS n FROM suscripciones_push WHERE usuario_id = ${lit(id)}`)).toEqual([{ n: 0 }]);
  });

  it("rechaza dos categorías del mismo equipo con el mismo nombre sin distinguir mayúsculas", () => {
    const [equipo] = sql(`INSERT INTO equipos (nombre, creado_en) VALUES ('Equipo', ${lit(AHORA)}) RETURNING id`);
    const insertar = (nombre: string) =>
      sql(`INSERT INTO categorias (equipo_id, nombre, color) VALUES (${lit(Number(equipo.id))}, ${lit(nombre)}, '#000000')`);
    insertar("Ventas");
    expect(() => insertar("VENTAS")).toThrow();
  });

  it("rechaza dos ocurrencias con el mismo (serie_id, fecha_original)", () => {
    const serie = sembrarSerie();
    const insertar = `INSERT INTO ocurrencias (serie_id, fecha_original, estado, actualizado_en)
                      VALUES (${lit(serie)}, '2026-11-10', 'pendiente', ${lit(AHORA)})`;
    sql(insertar);
    expect(() => sql(insertar)).toThrow();
  });

  it("rechaza un usuario con rol inválido", () => {
    expect(() =>
      sql(`INSERT INTO usuarios (nombre, correo, rol, hash_contrasena, creado_en)
           VALUES ('Eva', 'eva@example.com', 'jefazo', 'x', ${lit(AHORA)})`),
    ).toThrow();
  });

  it("hace cumplir las claves foráneas", () => {
    expect(() =>
      sql(`INSERT INTO pausas (serie_id, desde) VALUES (999, '2026-11-10')`),
    ).toThrow();
  });
});
