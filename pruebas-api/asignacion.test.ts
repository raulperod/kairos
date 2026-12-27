// Alta con asignación, categoría y subtareas; lista por alcance y detalle de una serie (Tarea 9
// de la fase 2). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import {
  type SesionSembrada,
  sembrarCategoria,
  sembrarEquipo,
  sembrarOcurrencia,
  sembrarPausa,
} from "./semillas";
import {
  CLAVES_ITEM,
  CLAVES_SERIE,
  type Cuadrilla,
  type Item,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
  personas,
} from "./actividades";

const LENTA = 60_000;

/** Claves de una serie en `GET /api/series`. */
const CLAVES_LISTA = [...CLAVES_SERIE, "asignada", "categoria", "creador_nombre"].sort();
/** Claves de `serie` en el detalle. */
const CLAVES_DETALLE = [...CLAVES_LISTA, "eliminada", "equipo_nombre", "serie_origen_id"].sort();

interface Detalle {
  serie: Record<string, unknown>;
  subtareas: { id: number; titulo: string; orden: number }[];
  pausas: { id: number; desde: string; hasta: string | null }[];
  proximas: string[];
  ocurrencia: Item | null;
  historial: Record<string, unknown>[];
  permisos: { editar: boolean; resolver: boolean; borrar_definitivo: boolean };
  personas_del_equipo: number | null;
}

let c: Cuadrilla;
let ventas: number;
let soporte: number;

beforeAll(async () => {
  c = await cuadrilla();
  ventas = sembrarCategoria(c.equipo1, "Ventas", "#336699");
  soporte = sembrarCategoria(c.equipo2, "Soporte", "#993366");
}, LENTA);

/** Única de hoy. */
function unica(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "unica", fecha_inicio: "2026-11-10", ...extra };
}

/** Diaria desde el 1 de noviembre. */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01", ...extra };
}

async function detalle(quien: SesionSembrada, serieId: number, consulta = ""): Promise<Detalle> {
  const r = await como(quien, "GET", `/api/series/${serieId}${consulta}`);
  expect(r.status, `${serieId}${consulta}`).toBe(200);
  return r.json();
}

async function lista(quien: SesionSembrada, consulta = ""): Promise<Record<string, unknown>[]> {
  const r = await como(quien, "GET", `/api/series${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

async function esperarError(r: Response, estado: number, campo?: string): Promise<void> {
  expect(r.status).toBe(estado);
  const error = await errorDe(r);
  if (campo !== undefined) expect(error).toMatchObject({ codigo: "validacion", campo });
}

describe("POST /api/series con responsable, categoría y subtareas", () => {
  it("el jefe asigna a su miembro: sale en su Hoy como asignada, con categoría y subtareas en orden", async () => {
    const s = await crearSerie(c.jefe1, unica("Asignada por la jefa", {
      responsable_id: c.miembro1.id, categoria_id: ventas, subtareas: ["Primero", "  Segundo  ", "Tercero"],
    }));
    expect(Object.keys(s).sort()).toEqual(CLAVES_SERIE);
    expect(s).toMatchObject({
      creador_id: c.jefe1.id, a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), equipo_id: c.equipo1,
    });
    const hoy = await hoyDe(c.miembro1);
    const item = hoy.del_dia.find((i) => i.serie_id === s.id);
    expect(item).toMatchObject({
      asignada: true, creador_nombre: "Ana Jefa Uno", a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]),
      categoria: { id: ventas, nombre: "Ventas", color: "#336699" }, puede_resolver: true, puede_editar: false,
    });
    expect(item?.subtareas.map((t) => [t.titulo, t.hecha])).toEqual([
      ["Primero", false], ["Segundo", false], ["Tercero", false],
    ]);
    const deLaJefa = await hoyDe(c.jefe1);
    expect(deLaJefa.del_dia.map((i) => i.serie_id)).not.toContain(s.id);
    const [[fila], subtareas, auditoria] = sqlVarias(
      `SELECT categoria_id, equipo_id FROM series WHERE id = ${lit(s.id)};
       SELECT titulo, orden FROM subtareas WHERE serie_id = ${lit(s.id)} ORDER BY orden;
       SELECT usuario_id, accion, detalle FROM auditoria WHERE entidad = 'serie' AND entidad_id = ${lit(s.id)}`,
    );
    expect(fila).toEqual({ categoria_id: ventas, equipo_id: c.equipo1 });
    expect(subtareas).toEqual([
      { titulo: "Primero", orden: 1 }, { titulo: "Segundo", orden: 2 }, { titulo: "Tercero", orden: 3 },
    ]);
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ usuario_id: c.jefe1.id, accion: "serie.crear" });
    expect(JSON.parse(String(auditoria[0].detalle))).toEqual({
      regla_tipo: "unica", fecha_inicio: "2026-11-10", responsables: [c.miembro1.id],
    });
  }, LENTA);

  it("el jefe a alguien de otro equipo y el miembro a otro → 403; nada se crea", async () => {
    for (const [quien, responsable] of [
      [c.jefe1, c.miembro2], [c.jefe1, c.jefe2], [c.miembro1, c.jefe1], [c.miembro1, c.miembro2],
    ] as const) {
      const r = await como(quien, "POST", "/api/series", unica("No se crea", { responsable_id: responsable.id }));
      expect([r.status, (await errorDe(r)).codigo], `${quien.id} → ${responsable.id}`).toEqual([403, "sin_permiso"]);
    }
    const [fila] = sql("SELECT count(*) AS n FROM series WHERE titulo = 'No se crea'");
    expect(fila.n).toBe(0);
  }, LENTA);

  it("el administrador asigna a cualquiera; equipo_id es el equipo del responsable", async () => {
    const aDos = await crearSerie(c.admin, unica("Del admin al dos", { responsable_id: c.miembro2.id, categoria_id: soporte }));
    expect(aDos).toMatchObject({
      creador_id: c.admin.id, a_cargo: aCargoDe([c.miembro2.id, "Dario Miembro Dos"]), equipo_id: c.equipo2,
    });
    const aJefa = await crearSerie(c.admin, unica("Del admin a la jefa", { responsable_id: c.jefe1.id }));
    expect(aJefa).toMatchObject({ a_cargo: aCargoDe([c.jefe1.id, "Ana Jefa Uno"]), equipo_id: c.equipo1 });
    const hoy = await hoyDe(c.miembro2);
    expect(hoy.del_dia.find((i) => i.serie_id === aDos.id)).toMatchObject({
      asignada: true, creador_nombre: "Admin General", categoria: { id: soporte, nombre: "Soporte" },
    });
  });

  it("responsable inactivo o inexistente: 422 en responsable_id para el administrador; 403 para jefe y miembro", async () => {
    for (const id of [c.inactiva.id, 999_999_999]) {
      const r = await como(c.admin, "POST", "/api/series", unica("No se crea", { responsable_id: id }));
      await esperarError(r, 422, "responsable_id");
      // Sin revelar qué ids son cuentas activas: igual que alguien fuera de su alcance.
      for (const quien of [c.jefe1, c.miembro1]) {
        const no = await como(quien, "POST", "/api/series", unica("No se crea", { responsable_id: id }));
        expect([no.status, (await errorDe(no)).codigo], `${quien.id} → ${id}`).toEqual([403, "sin_permiso"]);
      }
    }
    const [fila] = sql("SELECT count(*) AS n FROM series WHERE titulo = 'No se crea'");
    expect(fila.n).toBe(0);
  }, LENTA);

  it("categoría de otro equipo o inexistente → 422 en categoria_id; sin equipo, cualquier categoría es 422", async () => {
    const casos: Array<[SesionSembrada, Record<string, unknown>]> = [
      [c.jefe1, { responsable_id: c.miembro1.id, categoria_id: soporte }],
      [c.miembro1, { categoria_id: soporte }],
      [c.miembro1, { categoria_id: 999_999_999 }],
      [c.admin, { categoria_id: ventas }],
      [c.admin, { responsable_id: c.miembro2.id, categoria_id: ventas }],
    ];
    for (const [quien, extra] of casos) {
      const r = await como(quien, "POST", "/api/series", unica("No se crea", extra));
      await esperarError(r, 422, "categoria_id");
    }
    const [fila] = sql("SELECT count(*) AS n FROM series WHERE titulo = 'No se crea'");
    expect(fila.n).toBe(0);
    const propia = await crearSerie(c.miembro1, unica("Con su categoría", { categoria_id: ventas }));
    const [guardada] = sql(`SELECT categoria_id FROM series WHERE id = ${lit(propia.id)}`);
    expect(guardada.categoria_id).toBe(ventas);
  }, LENTA);

  it("prioridad alta ordena antes en el Hoy", async () => {
    const [p] = await personas([{ nombre: "Persona prioridades" }]);
    await crearSerie(p, unica("A baja", { prioridad: "baja" }));
    await crearSerie(p, unica("Z alta", { prioridad: "alta" }));
    await crearSerie(p, unica("M media"));
    const hoy = await hoyDe(p);
    expect(hoy.del_dia.map((i) => [i.titulo, i.prioridad])).toEqual([
      ["Z alta", "alta"], ["M media", "media"], ["A baja", "baja"],
    ]);
  });

  it("la persona cambiada de equipo conserva su categoría anterior en el Item", async () => {
    const equipoA = sembrarEquipo("Equipo A de categorías");
    const equipoB = sembrarEquipo("Equipo B de categorías");
    const deA = sembrarCategoria(equipoA, "De A", "#112233");
    const [viajera] = await personas([{ nombre: "Viajera con categoría", equipoId: equipoA }]);
    const s = await crearSerie(viajera, unica("Con categoría de A", { categoria_id: deA }));
    const cambio = await como(c.admin, "PATCH", `/api/usuarios/${viajera.id}`, { equipo_id: equipoB });
    expect(cambio.status).toBe(200);
    const hoy = await hoyDe(viajera);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.categoria).toEqual({ id: deA, nombre: "De A", color: "#112233" });
    expect((await detalle(viajera, s.id)).serie.categoria).toEqual({ id: deA, nombre: "De A", color: "#112233" });
  }, LENTA);
});

describe("GET /api/series", () => {
  it("?usuario= y ?equipo= con el alcance, sin las eliminadas, de la más nueva a la más vieja", async () => {
    const equipo = sembrarEquipo("Equipo de la lista");
    const categoria = sembrarCategoria(equipo, "De la lista", "#445566");
    const [jefa, miembro] = await personas([
      { rol: "jefe", nombre: "Jefa de la lista", equipoId: equipo },
      { nombre: "Miembro de la lista", equipoId: equipo },
    ]);
    const propia = await crearSerie(miembro, diaria("Propia del miembro"));
    const asignada = await crearSerie(jefa, diaria("Asignada al miembro", { responsable_id: miembro.id, categoria_id: categoria }));
    const borrada = await crearSerie(miembro, diaria("Eliminada"));
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z', fecha_fin = '2026-11-10' WHERE id = ${lit(borrada.id)}`);
    const ids = (filas: Record<string, unknown>[]) => filas.map((s) => s.id);
    const deUsuario = await lista(jefa, `?usuario=${miembro.id}`);
    expect(ids(deUsuario)).toEqual([asignada.id, propia.id]);
    for (const serie of deUsuario) expect(Object.keys(serie).sort()).toEqual(CLAVES_LISTA);
    expect(deUsuario[0]).toMatchObject({
      ...asignada, asignada: true, creador_nombre: "Jefa de la lista",
      a_cargo: aCargoDe([miembro.id, "Miembro de la lista"]),
      categoria: { id: categoria, nombre: "De la lista", color: "#445566" },
    });
    expect(deUsuario[1]).toMatchObject({
      ...propia, asignada: false, creador_nombre: "Miembro de la lista", categoria: null,
    });
    expect(ids(await lista(miembro))).toEqual([asignada.id, propia.id]);
    expect(ids(await lista(jefa))).toEqual([]);
    expect(ids(await lista(jefa, `?equipo=${equipo}`))).toEqual([asignada.id, propia.id]);
    expect(ids(await lista(c.admin, `?usuario=${miembro.id}`))).toEqual([asignada.id, propia.id]);
    for (const [quien, consulta] of [
      [c.jefe1, `?usuario=${miembro.id}`], [c.jefe1, `?equipo=${equipo}`], [miembro, `?equipo=${equipo}`],
    ] as const) {
      const r = await como(quien, "GET", `/api/series${consulta}`);
      expect([r.status, (await errorDe(r)).codigo], consulta).toEqual([404, "no_encontrado"]);
    }
  }, LENTA);
});

describe("GET /api/series/:id", () => {
  let s: Record<string, unknown> & { id: number };
  let pausa: number;

  beforeAll(async () => {
    s = await crearSerie(c.jefe1, diaria("Detalle asignado", {
      responsable_id: c.miembro1.id, categoria_id: ventas, subtareas: ["Uno", "Dos"],
    }));
    pausa = sembrarPausa(s.id, "2026-11-12", "2026-11-13");
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-09", estado: "completada", comentario: "Listo",
      completadaEn: "2026-11-09T20:30:00Z", completadaPor: c.miembro1.id,
    });
  });

  it("detalle de una serie asignada: serie, subtareas, pausas, próximas e historial", async () => {
    const d = await detalle(c.miembro1, s.id);
    expect(Object.keys(d).sort()).toEqual(
      ["historial", "ocurrencia", "pausas", "permisos", "personas_del_equipo", "proximas", "proximas_cubiertas", "proximas_detalle", "serie", "subtareas"],
    );
    expect(Object.keys(d.serie).sort()).toEqual(CLAVES_DETALLE);
    expect(d.serie).toMatchObject({
      ...s, categoria: { id: ventas, nombre: "Ventas", color: "#336699" },
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]),
      creador_nombre: "Ana Jefa Uno", asignada: true, eliminada: false, serie_origen_id: null,
    });
    // De personas: el nombre del equipo de la serie, sin la cifra de "quien esté".
    expect(typeof d.serie.equipo_nombre).toBe("string");
    expect(d.personas_del_equipo).toBeNull();
    expect(d.subtareas.map((t) => [t.titulo, t.orden])).toEqual([["Uno", 1], ["Dos", 2]]);
    expect(d.pausas).toEqual([{ id: pausa, desde: "2026-11-12", hasta: "2026-11-13" }]);
    expect(d.proximas).toEqual(["2026-11-10", "2026-11-11", "2026-11-14", "2026-11-15", "2026-11-16"]);
    expect(d.ocurrencia).toBeNull();
    expect(d.historial).toEqual([{
      fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", vence: "2026-11-09", plazo_dias: 1,
      situacion: "completada", a_tiempo: true, pospuesta: false, movida_por: null, motivo: null, comentario: "Listo", completada_hora: "13:30",
      completada_el: "2026-11-09", completada_por_nombre: "Beto Miembro Uno", cubre_a: null,
      cubierta_por_nombre: null, cubierta_por_mi: false,
    }]);
  });

  it("permisos según quién mira; alguien de otro equipo → 404", async () => {
    expect((await detalle(c.miembro1, s.id)).permisos).toEqual({ editar: false, resolver: true, borrar_definitivo: false });
    expect((await detalle(c.jefe1, s.id)).permisos).toEqual({ editar: true, resolver: false, borrar_definitivo: false });
    expect((await detalle(c.admin, s.id)).permisos).toEqual({ editar: true, resolver: true, borrar_definitivo: true });
    for (const quien of [c.miembro2, c.jefe2]) {
      const r = await como(quien, "GET", `/api/series/${s.id}`);
      expect([r.status, (await errorDe(r)).codigo]).toEqual([404, "no_encontrado"]);
      // Tampoco revela si la fecha existe.
      const conFecha = await como(quien, "GET", `/api/series/${s.id}?fecha=2026-11-09`);
      expect(conFecha.status).toBe(404);
    }
  });

  it("?fecha=: el Item de esa fecha; no generada → detalle con ocurrencia null; formato inválido → 422 en fecha", async () => {
    const completada = (await detalle(c.miembro1, s.id, "?fecha=2026-11-09")).ocurrencia;
    expect(Object.keys(completada ?? {}).sort()).toEqual(CLAVES_ITEM);
    expect(completada).toMatchObject({
      serie_id: s.id, fecha_original: "2026-11-09", situacion: "completada", a_tiempo: true, version: 1,
      comentario: "Listo", asignada: true, puede_resolver: true, puede_editar: false,
    });
    expect(completada?.subtareas.map((t) => [t.titulo, t.hecha])).toEqual([["Uno", false], ["Dos", false]]);
    const pendiente = (await detalle(c.miembro1, s.id, "?fecha=2026-11-14")).ocurrencia;
    expect(pendiente).toMatchObject({ fecha_original: "2026-11-14", situacion: "pendiente", version: 0 });
    // Sin ocurrencia ese día (en una pausa o antes del inicio): 200 con el detalle y `ocurrencia: null`.
    const sinFecha = await detalle(c.miembro1, s.id);
    for (const fecha of ["2026-11-12", "2026-10-31"]) {
      const sinNada = await detalle(c.miembro1, s.id, `?fecha=${fecha}`);
      expect(sinNada.ocurrencia, fecha).toBeNull();
      expect(sinNada, fecha).toEqual({ ...sinFecha, ocurrencia: null });
    }
    for (const fecha of ["2026-02-30", "10-11-2026", ""]) {
      const r = await como(c.miembro1, "GET", `/api/series/${s.id}?fecha=${fecha}`);
      await esperarError(r, 422, "fecha");
    }
  });

  it("el historial de una serie cortada incluye lo de su antecesora", async () => {
    const [p, otra] = await personas([{ nombre: "Persona del corte" }, { nombre: "Otra persona" }]);
    const antes = await crearSerie(p, diaria("Antes del corte"));
    const despues = await crearSerie(p, diaria("Después del corte", { fecha_inicio: "2026-11-08" }));
    const ajena = await crearSerie(otra, diaria("Ajena"));
    sql(`UPDATE series SET fecha_fin = '2026-11-07' WHERE id = ${lit(antes.id)};
         UPDATE series SET serie_origen_id = ${lit(antes.id)} WHERE id = ${lit(despues.id)}`);
    sembrarOcurrencia({ serieId: antes.id, fechaOriginal: "2026-11-03", estado: "omitida", motivo: "Feriado" });
    sembrarOcurrencia({
      serieId: antes.id, fechaOriginal: "2026-11-05", estado: "completada",
      completadaEn: "2026-11-07T18:00:00Z", completadaPor: p.id,
    });
    sembrarOcurrencia({
      serieId: despues.id, fechaOriginal: "2026-11-09", estado: "pospuesta", fechaNueva: "2026-11-11", motivo: "Viaje",
    });
    sembrarOcurrencia({ serieId: ajena.id, fechaOriginal: "2026-11-04", estado: "omitida", motivo: "Ajena" });
    const d = await detalle(p, despues.id);
    expect(d.serie.serie_origen_id).toBe(antes.id);
    expect(d.historial.map((h) => [h.fecha_original, h.fecha_efectiva, h.situacion, h.a_tiempo, h.pospuesta, h.motivo]))
      .toEqual([
        ["2026-11-09", "2026-11-11", "pendiente", null, true, "Viaje"],
        ["2026-11-05", "2026-11-05", "completada", false, false, null],
        ["2026-11-03", "2026-11-03", "omitida", null, false, "Feriado"],
      ]);
    expect(d.historial[1]).toMatchObject({ completada_el: "2026-11-07", completada_por_nombre: "Persona del corte" });
    // Hacia atrás solamente: la antecesora no ve lo de la nueva.
    expect((await detalle(p, antes.id)).historial.map((h) => h.fecha_original)).toEqual(["2026-11-05", "2026-11-03"]);
  }, LENTA);

  it("el detalle distingue atrasada y sin resolver con la racha de la serie", async () => {
    // Diaria que arrastra con el 5 completado: la racha va del 6 a hoy. El 3 y el 7 tienen fila
    // pendiente (con comentario).
    const [p] = await personas([{ nombre: "Persona de la racha" }]);
    const s = await crearSerie(p, diaria("Con racha", { arrastrar: true }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-05", estado: "completada",
      completadaEn: "2026-11-05T18:00:00Z", completadaPor: p.id,
    });
    for (const fecha of ["2026-11-03", "2026-11-07"]) {
      sembrarOcurrencia({ serieId: s.id, fechaOriginal: fecha, estado: "pendiente", comentario: "Falta material" });
    }
    const d = await detalle(p, s.id);
    expect(d.historial.map((h) => [h.fecha_original, h.situacion])).toEqual([
      ["2026-11-07", "atrasada"], ["2026-11-05", "completada"], ["2026-11-03", "sin_resolver"],
    ]);
    // La ocurrencia de `?fecha=`, con fila o sin ella, sigue la misma racha.
    const situacion = async (fecha: string) => (await detalle(p, s.id, `?fecha=${fecha}`)).ocurrencia?.situacion;
    expect(await situacion("2026-11-03")).toBe("sin_resolver");
    expect(await situacion("2026-11-02")).toBe("sin_resolver");
    expect(await situacion("2026-11-06")).toBe("atrasada");
    expect(await situacion("2026-11-07")).toBe("atrasada");
    expect(await situacion("2026-11-10")).toBe("pendiente");
  }, LENTA);

  it("el historial no trae lo de una antecesora cuyo responsable el actor no alcanza", async () => {
    const antes = await crearSerie(c.miembro1, diaria("Antes, del equipo uno"));
    const despues = await crearSerie(c.admin, diaria("Después, del equipo dos", {
      fecha_inicio: "2026-11-08", responsable_id: c.miembro2.id,
    }));
    sql(`UPDATE series SET fecha_fin = '2026-11-07' WHERE id = ${lit(antes.id)};
         UPDATE series SET serie_origen_id = ${lit(antes.id)} WHERE id = ${lit(despues.id)}`);
    sembrarOcurrencia({
      serieId: antes.id, fechaOriginal: "2026-11-05", estado: "completada", comentario: "Dato del equipo uno",
      completadaEn: "2026-11-05T18:00:00Z", completadaPor: c.miembro1.id,
    });
    sembrarOcurrencia({ serieId: despues.id, fechaOriginal: "2026-11-09", estado: "omitida", motivo: "Del dos" });
    const deLaJefa = await detalle(c.jefe2, despues.id);
    expect(deLaJefa.historial.map((h) => h.fecha_original)).toEqual(["2026-11-09"]);
    expect(JSON.stringify(deLaJefa)).not.toContain("Dato del equipo uno");
    expect(JSON.stringify(deLaJefa)).not.toContain("Beto Miembro Uno");
    const delMiembro = await detalle(c.miembro2, despues.id);
    expect(delMiembro.historial.map((h) => h.fecha_original)).toEqual(["2026-11-09"]);
    const delAdmin = await detalle(c.admin, despues.id);
    expect(delAdmin.historial.map((h) => [h.fecha_original, h.comentario])).toEqual([
      ["2026-11-09", null], ["2026-11-05", "Dato del equipo uno"],
    ]);
  }, LENTA);

  it("una serie eliminada se ve, sin permisos de cambio ni próximas, y solo con lo resuelto", async () => {
    const [p] = await personas([{ nombre: "Persona de la eliminada" }]);
    const borrada = await crearSerie(p, diaria("Eliminada con historia"));
    sembrarOcurrencia({
      serieId: borrada.id, fechaOriginal: "2026-11-09", estado: "completada",
      completadaEn: "2026-11-09T20:30:00Z", completadaPor: p.id,
    });
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z', fecha_fin = '2026-11-10' WHERE id = ${lit(borrada.id)}`);
    const d = await detalle(p, borrada.id);
    expect(d.serie.eliminada).toBe(true);
    expect(d.permisos).toEqual({ editar: false, resolver: false, borrar_definitivo: false });
    expect(d.proximas).toEqual([]);
    expect(d.historial).toHaveLength(1);
    expect((await detalle(p, borrada.id, "?fecha=2026-11-09")).ocurrencia).toMatchObject({ situacion: "completada" });
    // Lo que quedó sin resolver: el detalle completo, sin ocurrencia de esa fecha.
    for (const fecha of ["2026-11-08", "2026-11-10"]) {
      const sinNada = await detalle(p, borrada.id, `?fecha=${fecha}`);
      expect([sinNada.ocurrencia, sinNada.serie.eliminada, sinNada.historial.length], fecha).toEqual([null, true, 1]);
    }
    expect((await lista(p)).map((x) => x.id)).not.toContain(borrada.id);
  }, LENTA);
});
