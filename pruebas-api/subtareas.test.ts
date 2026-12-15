// Rutas de subtareas: agregar (`POST /api/series/:id/subtareas`), renombrar
// (`PATCH /api/subtareas/:id`), quitar (`DELETE /api/subtareas/:id`) y reordenar
// (`PUT /api/series/:id/subtareas/orden`), por la web y por el modo interno MCP. "Hoy" es el
// martes 2026-11-10 (`AHORA`).
import { describe, expect, it } from "vitest";
import { type Serie, como, crearSerie, errorDe, personas } from "./actividades";
import { MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql, sqlVarias } from "./bd";
import { interno, sembrarConexion } from "./mcp";
import type { SesionSembrada } from "./semillas";

const LIMITE = "No puede haber más de 20 subtareas";
const ORDEN = "La lista debe tener todas las subtareas de esta actividad, una vez cada una";
const EDITAR_PERSONAL = "Por el MCP solo puedes editar tus actividades personales";

interface Subtarea { id: number; titulo: string; orden: number }

function tituloUnico(base: string): string {
  return `${base} ${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Serie diaria de `quien` con las subtareas indicadas (o `n` numeradas). */
function conSubtareas(quien: SesionSembrada, subtareas: string[] | number): Promise<Serie> {
  const lista = typeof subtareas === "number"
    ? Array.from({ length: subtareas }, (_, i) => `Paso ${i + 1}`)
    : subtareas;
  return crearSerie(quien, {
    titulo: tituloUnico("Con subtareas"),
    regla_tipo: "diaria",
    regla_intervalo: 1,
    fecha_inicio: "2026-11-08",
    subtareas: lista,
  });
}

/** Subtareas del detalle (`GET /api/series/:id`), en su orden. */
async function subtareasDe(quien: SesionSembrada, serieId: number): Promise<Subtarea[]> {
  const r = await como(quien, "GET", `/api/series/${serieId}`);
  expect(r.status).toBe(200);
  return (await r.json()).subtareas;
}

function agregar(quien: SesionSembrada, serieId: number, titulos: unknown): Promise<Response> {
  return como(quien, "POST", `/api/series/${serieId}/subtareas`, { titulos });
}

function reordenar(quien: SesionSembrada, serieId: number, ids: unknown): Promise<Response> {
  return como(quien, "PUT", `/api/series/${serieId}/subtareas/orden`, { ids });
}

/** Llamada interna con la herramienta indicada. */
function mcp(
  usuario: number,
  conexion: number,
  herramienta: string,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
): Promise<Response> {
  return interno(usuario, conexion, metodo, ruta, cuerpo, MCP_INTERNO_PRUEBA, { herramienta });
}

/** `detalle` (JSON, y el texto) de la última entrada de la bitácora con esa acción sobre la serie. */
function bitacora(accion: string, serieId: number): { detalle: Record<string, unknown>; texto: string } {
  const filas = sql(
    `SELECT detalle FROM auditoria WHERE accion = ${lit(accion)} AND entidad = 'serie'
       AND entidad_id = ${lit(serieId)} ORDER BY id DESC LIMIT 1`,
  );
  expect(filas.length, accion).toBe(1);
  const texto = String(filas[0].detalle);
  return { detalle: JSON.parse(texto), texto };
}

/** Las cuatro rutas sobre la serie `s` y su subtarea `subtareaId`, con su herramienta del MCP. */
function lasCuatro(s: Serie, subtareaId: number, ids: number[]) {
  return [
    { herramienta: "agregar_subtareas", metodo: "POST", ruta: `/api/series/${s.id}/subtareas`, cuerpo: { titulos: ["Nueva"] } },
    { herramienta: "editar_subtarea", metodo: "PATCH", ruta: `/api/subtareas/${subtareaId}`, cuerpo: { titulo: "Otro" } },
    { herramienta: "eliminar_subtarea", metodo: "DELETE", ruta: `/api/subtareas/${subtareaId}`, cuerpo: undefined },
    { herramienta: "reordenar_subtareas", metodo: "PUT", ruta: `/api/series/${s.id}/subtareas/orden`, cuerpo: { ids } },
  ];
}

describe("agregar subtareas", () => {
  it("con 19 caben solo 1 de 3 (omitidas 2); con 20 → 422; un título inválido no escribe nada", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, 19);
    const r = await agregar(p, s.id, ["Extra 1", "Extra 2", "Extra 3"]);
    expect(r.status).toBe(200);
    const cuerpo: { agregadas: Subtarea[]; omitidas: number; subtareas: Subtarea[] } = await r.json();
    expect(cuerpo.agregadas).toHaveLength(1);
    expect(cuerpo.agregadas[0]).toMatchObject({ titulo: "Extra 1", orden: 20 });
    expect(cuerpo.omitidas).toBe(2);
    expect(cuerpo.subtareas).toHaveLength(20);
    expect(cuerpo.subtareas[19]).toEqual(cuerpo.agregadas[0]);
    expect(await subtareasDe(p, s.id)).toHaveLength(20);
    expect(bitacora("subtarea.agregar", s.id).detalle).toEqual({ serie_id: s.id, cuantas: 1 });

    const llena = await agregar(p, s.id, ["Una más"]);
    expect(llena.status).toBe(422);
    expect(await errorDe(llena)).toEqual({ codigo: "validacion", mensaje: LIMITE, campo: "titulos" });

    const otra = await conSubtareas(p, ["Uno", "Dos"]);
    const invalida = await agregar(p, otra.id, ["ok", "a\nb"]);
    expect(invalida.status).toBe(422);
    expect((await errorDe(invalida)).campo).toBe("titulos");
    expect((await subtareasDe(p, otra.id)).map((x) => x.titulo)).toEqual(["Uno", "Dos"]);
  });

  it("dos agregar simultáneos con 19: nunca más de 20 (uno 200 con 1, el otro 422)", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, 19);
    const respuestas = await Promise.all([agregar(p, s.id, ["A la vez 1"]), agregar(p, s.id, ["A la vez 2"])]);
    const estados = respuestas.map((r) => r.status).sort();
    expect(estados).toEqual([200, 422]);
    const ok = respuestas.find((r) => r.status === 200)!;
    expect((await ok.json()).agregadas).toHaveLength(1);
    const rechazo = respuestas.find((r) => r.status === 422)!;
    expect((await errorDe(rechazo)).mensaje).toBe(LIMITE);
    expect(await subtareasDe(p, s.id)).toHaveLength(20);
    expect(Number(sql(`SELECT count(*) AS n FROM subtareas WHERE serie_id = ${lit(s.id)}`)[0].n)).toBe(20);
  });
});

describe("renombrar, quitar y reordenar", () => {
  it("renombrar → 200 {id, serie_id, titulo, orden}; título vacío → 422 en titulo", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Uno", "Dos"]);
    const [, dos] = await subtareasDe(p, s.id);
    const r = await como(p, "PATCH", `/api/subtareas/${dos.id}`, { titulo: "  Segundo  " });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: dos.id, serie_id: s.id, titulo: "Segundo", orden: 2 });
    expect((await subtareasDe(p, s.id)).map((x) => x.titulo)).toEqual(["Uno", "Segundo"]);
    expect(bitacora("subtarea.renombrar", s.id).detalle).toEqual({ serie_id: s.id, subtarea_id: dos.id });
    const vacia = await como(p, "PATCH", `/api/subtareas/${dos.id}`, { titulo: "  " });
    expect(vacia.status).toBe(422);
    expect((await errorDe(vacia)).campo).toBe("titulo");
  });

  it("quitar una subtarea marcada → 204, se van sus marcas y el detalle sigue en orden", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Uno", "Dos", "Tres"]);
    const [uno, dos, tres] = await subtareasDe(p, s.id);
    const marcar = await como(p, "PUT", `/api/series/${s.id}/ocurrencias/2026-11-10/subtareas/${dos.id}`, {
      hecha: true,
      version: 0,
    });
    expect(marcar.status).toBe(200);
    expect(Number(sql(`SELECT count(*) AS n FROM subtareas_hechas WHERE subtarea_id = ${lit(dos.id)}`)[0].n)).toBe(1);
    const r = await como(p, "DELETE", `/api/subtareas/${dos.id}`);
    expect(r.status).toBe(204);
    expect(await r.text()).toBe("");
    expect(Number(sql(`SELECT count(*) AS n FROM subtareas_hechas WHERE subtarea_id = ${lit(dos.id)}`)[0].n)).toBe(0);
    expect((await subtareasDe(p, s.id)).map((x) => x.id)).toEqual([uno.id, tres.id]);
    expect(bitacora("subtarea.eliminar", s.id).detalle).toEqual({ serie_id: s.id, subtarea_id: dos.id });
  });

  it("reordenar [c, a, b] → ese orden; faltantes, repetidos o de otra serie → 422 en ids sin escribir", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["A", "B", "C"]);
    const otra = await conSubtareas(p, ["Ajena"]);
    const [a, b, c] = await subtareasDe(p, s.id);
    const [ajena] = await subtareasDe(p, otra.id);
    const r = await reordenar(p, s.id, [c.id, a.id, b.id]);
    expect(r.status).toBe(200);
    const esperado = [
      { id: c.id, titulo: "C", orden: 1 },
      { id: a.id, titulo: "A", orden: 2 },
      { id: b.id, titulo: "B", orden: 3 },
    ];
    expect(await r.json()).toEqual({ subtareas: esperado });
    expect(await subtareasDe(p, s.id)).toEqual(esperado);
    expect(bitacora("subtarea.reordenar", s.id).detalle).toEqual({ serie_id: s.id });
    for (const ids of [
      [c.id, a.id],
      [c.id, a.id, b.id, b.id],
      [c.id, a.id, ajena.id],
      [c.id, a.id, b.id, ajena.id],
      [],
    ]) {
      const mal = await reordenar(p, s.id, ids);
      expect(mal.status, JSON.stringify(ids)).toBe(422);
      expect(await errorDe(mal)).toEqual({ codigo: "validacion", mensaje: ORDEN, campo: "ids" });
    }
    expect(await subtareasDe(p, s.id)).toEqual(esperado);
  });
});

describe("permisos y existencia", () => {
  it("otro usuario sin acceso → 404 en las cuatro rutas, por la web y por el MCP", async () => {
    const [duena, otra] = await personas([{}, {}]);
    const s = await conSubtareas(duena, ["Uno", "Dos"]);
    const [uno, dos] = await subtareasDe(duena, s.id);
    const c = sembrarConexion(otra.id);
    for (const { herramienta, metodo, ruta, cuerpo } of lasCuatro(s, uno.id, [dos.id, uno.id])) {
      const web = await como(otra, metodo, ruta, cuerpo);
      expect(web.status, `${metodo} ${ruta}`).toBe(404);
      expect((await errorDe(web)).codigo).toBe("no_encontrado");
      const porMcp = await mcp(otra.id, c, herramienta, metodo, ruta, cuerpo);
      expect(porMcp.status, `MCP ${metodo} ${ruta}`).toBe(404);
    }
    expect(await subtareasDe(duena, s.id)).toEqual([uno, dos]);
  });

  it("por el MCP, una serie a cargo del usuario pero creada por otro → 403 en las cuatro", async () => {
    const [admin, creador] = await personas([{ rol: "admin" }, {}]);
    const s = await conSubtareas(admin, ["Uno", "Dos"]);
    sql(`UPDATE series SET creador_id = ${lit(creador.id)} WHERE id = ${lit(s.id)}`);
    const [uno, dos] = await subtareasDe(admin, s.id);
    const c = sembrarConexion(admin.id);
    for (const { herramienta, metodo, ruta, cuerpo } of lasCuatro(s, uno.id, [dos.id, uno.id])) {
      const r = await mcp(admin.id, c, herramienta, metodo, ruta, cuerpo);
      expect(r.status, `${metodo} ${ruta}`).toBe(403);
      expect(await errorDe(r)).toMatchObject({ codigo: "sin_permiso", mensaje: EDITAR_PERSONAL });
    }
    expect(await subtareasDe(admin, s.id)).toEqual([uno, dos]);
  });

  it("serie eliminada → 409 en las cuatro rutas", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Uno", "Dos"]);
    const [uno, dos] = await subtareasDe(p, s.id);
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z' WHERE id = ${lit(s.id)}`);
    for (const { metodo, ruta, cuerpo } of lasCuatro(s, uno.id, [dos.id, uno.id])) {
      const r = await como(p, metodo, ruta, cuerpo);
      expect(r.status, `${metodo} ${ruta}`).toBe(409);
      expect((await errorDe(r)).codigo).toBe("conflicto");
    }
    const filas = sql(`SELECT id, titulo, orden FROM subtareas WHERE serie_id = ${lit(s.id)} ORDER BY orden`);
    expect(filas).toEqual([uno, dos]);
  });

  it("subtarea inexistente → 404 al renombrar y al quitar", async () => {
    const [p] = await personas([{}]);
    for (const [metodo, cuerpo] of [["PATCH", { titulo: "x" }], ["DELETE", undefined]] as const) {
      const r = await como(p, metodo, "/api/subtareas/999999999", cuerpo);
      expect(r.status, metodo).toBe(404);
      expect((await errorDe(r)).codigo).toBe("no_encontrado");
    }
  });
});

describe("por el MCP", () => {
  it("cada acción deja su bitácora con via mcp y sin títulos; accesos_mcp sin serie en /api/subtareas/:id", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Secreto uno", "Secreto dos"]);
    const [uno, dos] = await subtareasDe(p, s.id);
    const c = sembrarConexion(p.id);
    const via = { via: "mcp", conexion_id: c };

    const agregada = await mcp(p.id, c, "agregar_subtareas", "POST", `/api/series/${s.id}/subtareas`, {
      titulos: ["Secreto tres"],
    });
    expect(agregada.status).toBe(200);
    const [tres] = (await agregada.json()).agregadas as Subtarea[];
    const a = bitacora("subtarea.agregar", s.id);
    expect(a.detalle).toEqual({ serie_id: s.id, cuantas: 1, ...via });

    const renombrada = await mcp(p.id, c, "editar_subtarea", "PATCH", `/api/subtareas/${uno.id}`, {
      titulo: "Secreto nuevo",
    });
    expect(renombrada.status).toBe(200);
    const b = bitacora("subtarea.renombrar", s.id);
    expect(b.detalle).toEqual({ serie_id: s.id, subtarea_id: uno.id, ...via });

    const reordenada = await mcp(p.id, c, "reordenar_subtareas", "PUT", `/api/series/${s.id}/subtareas/orden`, {
      ids: [tres.id, dos.id, uno.id],
    });
    expect(reordenada.status).toBe(200);
    const o = bitacora("subtarea.reordenar", s.id);
    expect(o.detalle).toEqual({ serie_id: s.id, ...via });

    const quitada = await mcp(p.id, c, "eliminar_subtarea", "DELETE", `/api/subtareas/${dos.id}`);
    expect(quitada.status).toBe(204);
    const e = bitacora("subtarea.eliminar", s.id);
    expect(e.detalle).toEqual({ serie_id: s.id, subtarea_id: dos.id, ...via });

    for (const { texto } of [a, b, o, e]) expect(texto).not.toContain("Secreto");
    expect((await subtareasDe(p, s.id)).map((x) => x.titulo)).toEqual(["Secreto tres", "Secreto nuevo"]);

    const [accesos] = sqlVarias(
      `SELECT herramienta, serie_id FROM accesos_mcp WHERE conexion_id = ${lit(c)} ORDER BY id`,
    );
    expect(accesos).toEqual([
      { herramienta: "agregar_subtareas", serie_id: s.id },
      { herramienta: "editar_subtarea", serie_id: null },
      { herramienta: "reordenar_subtareas", serie_id: s.id },
      { herramienta: "eliminar_subtarea", serie_id: null },
    ]);
  });
});

describe("marcar por subtarea", () => {
  const marcarPor = (usuario: number, conexion: number, subtareaId: number, fecha: string, cuerpo: unknown) =>
    mcp(usuario, conexion, "editar_subtarea", "PUT", `/api/subtareas/${subtareaId}/ocurrencias/${fecha}`, cuerpo);

  it("por el MCP sin version marca y desmarca; devuelve el Item", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Uno", "Dos"]);
    const [uno, dos] = await subtareasDe(p, s.id);
    const c = sembrarConexion(p.id);
    const marcada = await marcarPor(p.id, c, uno.id, "2026-11-10", { hecha: true });
    expect(marcada.status).toBe(200);
    const item = await marcada.json();
    expect(item.subtareas).toEqual([
      { id: uno.id, titulo: "Uno", hecha: true },
      { id: dos.id, titulo: "Dos", hecha: false },
    ]);
    const desmarcada = await marcarPor(p.id, c, uno.id, "2026-11-10", { hecha: false });
    expect(desmarcada.status).toBe(200);
    expect((await desmarcada.json()).subtareas.map((x: { hecha: boolean }) => x.hecha)).toEqual([false, false]);
  });

  it("serie a cargo pero no personal: marcar → 200, renombrar → 403", async () => {
    const [admin, creador] = await personas([{ rol: "admin" }, {}]);
    const s = await conSubtareas(admin, ["Uno"]);
    sql(`UPDATE series SET creador_id = ${lit(creador.id)} WHERE id = ${lit(s.id)}`);
    const [uno] = await subtareasDe(admin, s.id);
    const c = sembrarConexion(admin.id);
    const ok = await marcarPor(admin.id, c, uno.id, "2026-11-10", { hecha: true });
    expect(ok.status).toBe(200);
    expect((await ok.json()).subtareas[0].hecha).toBe(true);
    const renombrar = await mcp(admin.id, c, "editar_subtarea", "PATCH", `/api/subtareas/${uno.id}`, { titulo: "X" });
    expect(renombrar.status).toBe(403);
  });

  it("por el MCP: serie no a cargo, subtarea inexistente o fecha que no genera → 404", async () => {
    const [duena, otra] = await personas([{}, {}]);
    const s = await conSubtareas(duena, ["Uno"]);
    const [uno] = await subtareasDe(duena, s.id);
    const c = sembrarConexion(otra.id);
    expect((await marcarPor(otra.id, c, uno.id, "2026-11-10", { hecha: true })).status).toBe(404);
    const cd = sembrarConexion(duena.id);
    expect((await marcarPor(duena.id, cd, 999999999, "2026-11-10", { hecha: true })).status).toBe(404);
    // Antes de `fecha_inicio` la serie no genera ese día.
    expect((await marcarPor(duena.id, cd, uno.id, "2026-11-01", { hecha: true })).status).toBe(404);
  });

  it("sesión web: sin version → 422 en version; con version marca", async () => {
    const [p] = await personas([{}]);
    const s = await conSubtareas(p, ["Uno"]);
    const [uno] = await subtareasDe(p, s.id);
    const sin = await como(p, "PUT", `/api/subtareas/${uno.id}/ocurrencias/2026-11-10`, { hecha: true });
    expect(sin.status).toBe(422);
    expect((await errorDe(sin)).campo).toBe("version");
    const con = await como(p, "PUT", `/api/subtareas/${uno.id}/ocurrencias/2026-11-10`, { hecha: true, version: 0 });
    expect(con.status).toBe(200);
    expect((await con.json()).subtareas[0].hecha).toBe(true);
  });
});
