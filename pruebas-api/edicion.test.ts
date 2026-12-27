// Editar toda la serie (`PATCH /api/series/:id`) y "esta y las siguientes"
// (`POST /api/series/:id/cortar`) (Tarea 11 de la fase 2). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import { type SesionSembrada, sembrarCategoria, sembrarOcurrencia, sembrarPausa } from "./semillas";
import {
  CLAVES_SERIE,
  type Cuadrilla,
  type Serie,
  type VistaCalendario,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
  personas,
} from "./actividades";

const LENTA = 60_000;
/** Claves de la serie que responden la edición y el corte: las del detalle más `subtareas`. */
const CLAVES_EDITADA = [
  ...CLAVES_SERIE, "asignada", "categoria", "creador_nombre", "eliminada", "equipo_nombre",
  "serie_origen_id", "subtareas",
].sort();

interface Editada extends Serie {
  subtareas: { id: number; titulo: string; orden: number }[];
}

interface Detalle {
  serie: Record<string, unknown>;
  subtareas: { id: number; titulo: string; orden: number }[];
  pausas: { id: number; desde: string; hasta: string | null }[];
  historial: { fecha_original: string; situacion: string }[];
}

let c: Cuadrilla;
let ventas: number;
let soporte: number;

beforeAll(async () => {
  c = await cuadrilla();
  ventas = sembrarCategoria(c.equipo1, "Ventas", "#336699");
  soporte = sembrarCategoria(c.equipo2, "Soporte", "#993366");
}, LENTA);

/** Diaria desde el 1 de noviembre. */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01", ...extra };
}

function editar(quien: SesionSembrada, id: number, cuerpo: unknown): Promise<Response> {
  return como(quien, "PATCH", `/api/series/${id}`, cuerpo);
}

function cortar(quien: SesionSembrada, id: number, cuerpo: unknown): Promise<Response> {
  return como(quien, "POST", `/api/series/${id}/cortar`, cuerpo);
}

async function exigir(r: Response, estado: number): Promise<Editada> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

async function detalle(quien: SesionSembrada, id: number): Promise<Detalle> {
  const r = await como(quien, "GET", `/api/series/${id}`);
  expect(r.status, `detalle ${id}`).toBe(200);
  return r.json();
}

async function esperarError(r: Response, estado: number, codigo: string, campo?: string): Promise<string> {
  expect(r.status).toBe(estado);
  const error = await errorDe(r);
  expect(error.codigo).toBe(codigo);
  if (campo !== undefined) expect(error.campo).toBe(campo);
  return error.mensaje;
}

async function calendario(quien: SesionSembrada, desde: string, hasta: string): Promise<VistaCalendario> {
  const r = await como(quien, "GET", `/api/calendario?desde=${desde}&hasta=${hasta}`);
  expect(r.status).toBe(200);
  return r.json();
}

/** Filas de auditoría de la serie con esa acción. */
function auditoria(serieId: number, accion: string): Record<string, unknown>[] {
  return sql(
    `SELECT usuario_id, detalle FROM auditoria
     WHERE entidad = 'serie' AND entidad_id = ${lit(serieId)} AND accion = ${lit(accion)}`,
  );
}

describe("PATCH /api/series/:id", () => {
  it("cambia título y prioridad y Hoy y el calendario lo reflejan en todas las fechas", async () => {
    const s = await crearSerie(c.miembro1, diaria("Antes de editar", { descripcion: "Texto viejo" }));
    const editada = await exigir(await editar(c.miembro1, s.id, { titulo: "Después de editar", prioridad: "alta" }), 200);
    expect(Object.keys(editada).sort()).toEqual(CLAVES_EDITADA);
    expect(editada).toMatchObject({
      id: s.id, titulo: "Después de editar", prioridad: "alta", descripcion: "Texto viejo",
      eliminada: false, serie_origen_id: null, subtareas: [],
    });
    const hoy = await hoyDe(c.miembro1);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)).toMatchObject({ titulo: "Después de editar", prioridad: "alta" });
    const items = (await calendario(c.miembro1, "2026-11-01", "2026-11-20")).items.filter((i) => i.serie_id === s.id);
    expect(items).toHaveLength(20);
    for (const item of items) expect([item.titulo, item.prioridad]).toEqual(["Después de editar", "alta"]);
    const filas = auditoria(s.id, "serie.editar");
    expect(filas).toHaveLength(1);
    expect(filas[0].usuario_id).toBe(c.miembro1.id);
    expect(JSON.parse(String(filas[0].detalle))).toEqual({ campos: ["titulo", "prioridad"] });
    // La descripción se borra con null; quitar la categoría también.
    const sinDescripcion = await exigir(await editar(c.miembro1, s.id, { descripcion: null, categoria_id: null }), 200);
    expect(sinDescripcion).toMatchObject({ descripcion: null, categoria: null, titulo: "Después de editar" });
  }, LENTA);

  it("quitar una subtarea borra sus marcas y conserva las demás; reordenar conserva los id", async () => {
    const s = await crearSerie(c.miembro1, diaria("Con subtareas", { subtareas: ["A", "B", "C"] }));
    const [a, b, cc] = (await detalle(c.miembro1, s.id)).subtareas.map((t) => t.id);
    const ocurrencia = sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-11-10", estado: "pendiente" });
    sql(`INSERT INTO subtareas_hechas (ocurrencia_id, subtarea_id)
         VALUES (${lit(ocurrencia)}, ${lit(a)}), (${lit(ocurrencia)}, ${lit(b)})`);
    const editada = await exigir(await editar(c.miembro1, s.id, {
      subtareas: [{ id: cc, titulo: "C renombrada" }, { id: a, titulo: "A" }, { titulo: "D nueva" }],
    }), 200);
    expect(editada.subtareas.map((t) => [t.titulo, t.orden])).toEqual([["C renombrada", 1], ["A", 2], ["D nueva", 3]]);
    expect(editada.subtareas.slice(0, 2).map((t) => t.id)).toEqual([cc, a]);
    expect([a, b, cc]).not.toContain(editada.subtareas[2].id);
    const [hechas, restantes] = sqlVarias(
      `SELECT subtarea_id FROM subtareas_hechas WHERE ocurrencia_id = ${lit(ocurrencia)};
       SELECT id FROM subtareas WHERE serie_id = ${lit(s.id)} ORDER BY orden`,
    );
    expect(hechas).toEqual([{ subtarea_id: a }]);
    expect(restantes.map((f) => f.id)).toEqual(editada.subtareas.map((t) => t.id));
    const item = (await hoyDe(c.miembro1)).del_dia.find((i) => i.serie_id === s.id);
    expect(item?.subtareas.map((t) => [t.id, t.titulo, t.hecha])).toEqual([
      [cc, "C renombrada", false], [a, "A", true], [editada.subtareas[2].id, "D nueva", false],
    ]);
    expect(JSON.parse(String(auditoria(s.id, "serie.editar")[0].detalle))).toEqual({ campos: ["subtareas"] });
    // Una subtarea de otra serie → 422 y nada cambia.
    const otra = await crearSerie(c.miembro1, diaria("Otra con subtarea", { subtareas: ["Ajena"] }));
    const [ajena] = (await detalle(c.miembro1, otra.id)).subtareas.map((t) => t.id);
    await esperarError(await editar(c.miembro1, s.id, { subtareas: [{ id: ajena, titulo: "Robada" }] }), 422, "validacion", "subtareas");
    expect((await detalle(c.miembro1, s.id)).subtareas.map((t) => t.id)).toEqual(editada.subtareas.map((t) => t.id));
  }, LENTA);

  it("el responsable de una asignada → 403; otro equipo → 404; categoría de otro equipo → 422", async () => {
    const s = await crearSerie(c.jefe1, diaria("Asignada para editar", { responsable_id: c.miembro1.id }));
    await esperarError(await editar(c.miembro1, s.id, { titulo: "No" }), 403, "sin_permiso");
    for (const quien of [c.miembro2, c.jefe2]) {
      await esperarError(await editar(quien, s.id, { titulo: "No" }), 404, "no_encontrado");
    }
    await esperarError(await editar(c.jefe1, 999_999_999, { titulo: "No" }), 404, "no_encontrado");
    await esperarError(await editar(c.jefe1, s.id, { categoria_id: soporte }), 422, "validacion", "categoria_id");
    await esperarError(await editar(c.jefe1, s.id, { categoria_id: 999_999_999 }), 422, "validacion", "categoria_id");
    await esperarError(await editar(c.jefe1, s.id, {}), 422, "validacion");
    await esperarError(await editar(c.jefe1, s.id, { hora: "09:00" }), 422, "validacion", "hora");
    expect(auditoria(s.id, "serie.editar")).toHaveLength(0);
    const conCategoria = await exigir(await editar(c.jefe1, s.id, { categoria_id: ventas }), 200);
    expect(conCategoria.categoria).toEqual({ id: ventas, nombre: "Ventas", color: "#336699" });
    const delAdmin = await exigir(await editar(c.admin, s.id, { titulo: "Editada por el admin" }), 200);
    expect(delAdmin).toMatchObject({
      titulo: "Editada por el admin", a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), creador_id: c.jefe1.id,
    });
  }, LENTA);
});

describe("POST /api/series/:id/cortar", () => {
  it("una diaria desde mañana cambiando la hora: hoy conserva la vieja, mañana trae la nueva; dos series enlazadas", async () => {
    const s = await crearSerie(c.miembro1, diaria("Diaria con hora", { hora: "08:00" }));
    const nueva = await exigir(await cortar(c.miembro1, s.id, { desde: "2026-11-11", hora: "09:30" }), 201);
    expect(Object.keys(nueva).sort()).toEqual(CLAVES_EDITADA);
    expect(nueva.id).not.toBe(s.id);
    expect(nueva).toMatchObject({
      titulo: "Diaria con hora", hora: "09:30", fecha_inicio: "2026-11-11", fecha_fin: null,
      serie_origen_id: s.id, a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), regla_tipo: "diaria",
      regla_intervalo: 1,
    });
    const [anterior] = sql(`SELECT fecha_fin, hora FROM series WHERE id = ${lit(s.id)}`);
    expect(anterior).toEqual({ fecha_fin: "2026-11-10", hora: "08:00" });
    const hoy = (await hoyDe(c.miembro1)).del_dia;
    expect(hoy.find((i) => i.serie_id === s.id)?.hora).toBe("08:00");
    expect(hoy.map((i) => i.serie_id)).not.toContain(nueva.id);
    // Mañana, en el calendario (la sesión de prueba expira tras 8 horas sin uso).
    const mañana = (await calendario(c.miembro1, "2026-11-11", "2026-11-11")).items;
    expect(mañana.find((i) => i.serie_id === nueva.id)?.hora).toBe("09:30");
    expect(mañana.map((i) => i.serie_id)).not.toContain(s.id);
    const filas = auditoria(s.id, "serie.cortar");
    expect(filas).toHaveLength(1);
    expect(JSON.parse(String(filas[0].detalle))).toEqual({
      desde: "2026-11-11", serie_nueva_id: nueva.id,
      responsables_anteriores: [c.miembro1.id], responsables: [c.miembro1.id],
    });
  }, LENTA);

  it("la serie nueva hereda título, descripción, prioridad, categoría, creador y subtareas, y las pausas que siguen", async () => {
    const s = await crearSerie(c.jefe1, diaria("Heredada", {
      responsable_id: c.miembro1.id, descripcion: "Detalle", prioridad: "alta", categoria_id: ventas,
      subtareas: ["Uno", "Dos"],
    }));
    const pasada = sembrarPausa(s.id, "2026-11-05", "2026-11-06");
    const cruza = sembrarPausa(s.id, "2026-11-10", "2026-11-12");
    const futura = sembrarPausa(s.id, "2026-11-20");
    const nueva = await exigir(await cortar(c.jefe1, s.id, { desde: "2026-11-11", arrastrar: true }), 201);
    expect(nueva).toMatchObject({
      titulo: "Heredada", descripcion: "Detalle", prioridad: "alta", arrastrar: true,
      categoria: { id: ventas, nombre: "Ventas", color: "#336699" }, creador_id: c.jefe1.id,
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), equipo_id: c.equipo1, asignada: true,
      serie_origen_id: s.id,
    });
    const originales = (await detalle(c.jefe1, s.id)).subtareas;
    expect(nueva.subtareas.map((t) => [t.titulo, t.orden])).toEqual([["Uno", 1], ["Dos", 2]]);
    for (const t of nueva.subtareas) expect(originales.map((o) => o.id)).not.toContain(t.id);
    const deLaNueva = await detalle(c.jefe1, nueva.id);
    expect(deLaNueva.pausas.map((p) => [p.desde, p.hasta])).toEqual([["2026-11-11", "2026-11-12"], ["2026-11-20", null]]);
    const deLaAnterior = await detalle(c.jefe1, s.id);
    expect(deLaAnterior.pausas.map((p) => p.id)).toEqual([pasada, cruza]);
    expect(deLaAnterior.pausas.map((p) => p.id)).not.toContain(futura);
  }, LENTA);

  it("con desde igual al inicio no crea otra serie: actualiza la misma (200)", async () => {
    const s = await crearSerie(c.miembro1, diaria("En sitio", { fecha_inicio: "2026-11-12", subtareas: ["Paso"] }));
    const misma = await exigir(await cortar(c.miembro1, s.id, {
      desde: "2026-11-12", hora: "07:00", regla_tipo: "diaria", regla_intervalo: 2,
    }), 200);
    expect(misma).toMatchObject({ id: s.id, hora: "07:00", regla_intervalo: 2, fecha_inicio: "2026-11-12", serie_origen_id: null });
    expect(misma.subtareas.map((t) => t.titulo)).toEqual(["Paso"]);
    const [fila] = sql("SELECT count(*) AS n FROM series WHERE titulo = 'En sitio'");
    expect(fila.n).toBe(1);
    expect(JSON.parse(String(auditoria(s.id, "serie.cortar")[0].detalle))).toEqual({
      desde: "2026-11-12", serie_nueva_id: s.id,
      responsables_anteriores: [c.miembro1.id], responsables: [c.miembro1.id],
    });
  }, LENTA);

  it("con la de hoy ya completada y desde = hoy → 422 con la fecha de mañana en el mensaje", async () => {
    const s = await crearSerie(c.miembro1, diaria("Hoy ya hecha"));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-10", estado: "completada",
      completadaEn: "2026-11-10T16:00:00Z", completadaPor: c.miembro1.id,
    });
    const mensaje = await esperarError(await cortar(c.miembro1, s.id, { desde: "2026-11-10", hora: "10:00" }), 422, "validacion", "desde");
    expect(mensaje).toContain("2026-11-11");
    const [fila] = sql(`SELECT fecha_fin, (SELECT count(*) FROM series WHERE serie_origen_id = ${lit(s.id)}) AS nuevas
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ fecha_fin: null, nuevas: 0 });
  }, LENTA);

  it("con el mismo responsable como único cambio → 422 en desde, sin partir la serie", async () => {
    const s = await crearSerie(c.miembro1, diaria("Mismo responsable"));
    const mensaje = await esperarError(
      await cortar(c.miembro1, s.id, { desde: "2026-11-12", responsable_id: c.miembro1.id }), 422, "validacion", "desde",
    );
    expect(mensaje).toBe("Indica al menos un cambio además de la fecha");
    const [fila] = sql(`SELECT fecha_fin, (SELECT count(*) FROM series WHERE serie_origen_id = ${lit(s.id)}) AS nuevas
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ fecha_fin: null, nuevas: 0 });
    expect(auditoria(s.id, "serie.cortar")).toEqual([]);
  }, LENTA);

  it("cambiando el responsable: las futuras pasan al Hoy del nuevo y las pasadas quedan en el historial del anterior", async () => {
    const [nuevo] = await personas([{ nombre: "Nuevo responsable", equipoId: c.equipo1 }]);
    const s = await crearSerie(c.jefe1, diaria("Cambia de manos", { responsable_id: c.miembro1.id }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-09", estado: "completada",
      completadaEn: "2026-11-09T16:00:00Z", completadaPor: c.miembro1.id,
    });
    const nueva = await exigir(await cortar(c.jefe1, s.id, { desde: "2026-11-10", responsable_id: nuevo.id }), 201);
    expect(nueva).toMatchObject({ a_cargo: aCargoDe([nuevo.id, "Nuevo responsable"]), equipo_id: c.equipo1 });
    expect((await hoyDe(nuevo)).del_dia.find((i) => i.serie_id === nueva.id)).toMatchObject({ titulo: "Cambia de manos", asignada: true });
    const delAnterior = (await hoyDe(c.miembro1)).del_dia.map((i) => i.serie_id);
    expect(delAnterior).not.toContain(s.id);
    expect(delAnterior).not.toContain(nueva.id);
    const anterior = await detalle(c.miembro1, s.id);
    expect(anterior.serie).toMatchObject({
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), fecha_fin: "2026-11-09",
    });
    expect(anterior.historial.map((h) => h.fecha_original)).toEqual(["2026-11-09"]);
    expect((await detalle(c.jefe1, nueva.id)).historial.map((h) => h.fecha_original)).toEqual(["2026-11-09"]);
    const [fila] = sql(`SELECT serie_id FROM ocurrencias WHERE serie_id IN (${lit(s.id)}, ${lit(nueva.id)})`);
    expect(fila.serie_id).toBe(s.id);
  }, LENTA);

  it("el jefe que reasigna a otro equipo → 403; responsable inexistente o inactivo: 403 o 422 para el admin", async () => {
    const s = await crearSerie(c.jefe1, diaria("Reasignar", { responsable_id: c.miembro1.id, categoria_id: ventas }));
    const desde = "2026-11-11";
    for (const responsable of [c.miembro2.id, c.jefe2.id, 999_999_999, c.inactiva.id]) {
      await esperarError(await cortar(c.jefe1, s.id, { desde, responsable_id: responsable }), 403, "sin_permiso");
    }
    for (const responsable of [999_999_999, c.inactiva.id]) {
      await esperarError(await cortar(c.admin, s.id, { desde, responsable_id: responsable }), 422, "validacion", "responsable_id");
    }
    // El responsable de una asignada no la corta; otro equipo no la ve.
    await esperarError(await cortar(c.miembro1, s.id, { desde, hora: "09:00" }), 403, "sin_permiso");
    await esperarError(await cortar(c.jefe2, s.id, { desde, hora: "09:00" }), 404, "no_encontrado");
    let [fila] = sql(`SELECT count(*) AS n FROM series WHERE serie_origen_id = ${lit(s.id)}`);
    expect(fila.n).toBe(0);
    // El administrador sí: la categoría del equipo uno no pasa al equipo dos.
    const nueva = await exigir(await cortar(c.admin, s.id, { desde, responsable_id: c.miembro2.id }), 201);
    expect(nueva).toMatchObject({
      a_cargo: aCargoDe([c.miembro2.id, "Dario Miembro Dos"]), equipo_id: c.equipo2, categoria: null,
    });
    [fila] = sql(`SELECT categoria_id, equipo_id FROM series WHERE id = ${lit(nueva.id)}`);
    expect(fila).toEqual({ categoria_id: null, equipo_id: c.equipo2 });
    // La bitácora guarda el responsable de antes y el de después (los avisos de asignación).
    expect(JSON.parse(String(auditoria(s.id, "serie.cortar")[0].detalle))).toEqual({
      desde, serie_nueva_id: nueva.id,
      responsables_anteriores: [c.miembro1.id], responsables: [c.miembro2.id],
    });
  }, LENTA);

  it("dos cortes simultáneos con el mismo desde → uno 201 y los otros 409 o 422, nunca dos series nuevas", async () => {
    const s = await crearSerie(c.miembro1, diaria("Carrera de cortes"));
    const respuestas = await Promise.all(
      ["09:00", "10:00", "11:00"].map((hora) => cortar(c.miembro1, s.id, { desde: "2026-11-12", hora })),
    );
    const estados = respuestas.map((r) => r.status).sort();
    expect(estados.filter((e) => e === 201)).toHaveLength(1);
    for (const e of estados.filter((e) => e !== 201)) expect([409, 422]).toContain(e);
    const [fila] = sql(`SELECT count(*) AS n FROM series WHERE serie_origen_id = ${lit(s.id)}`);
    expect(fila.n).toBe(1);
    expect(auditoria(s.id, "serie.cortar")).toHaveLength(1);
  }, LENTA);
});

// El 15 de mayo de 2027 es sábado: con `siguiente` toca el lunes 17; con `anterior`, el viernes 14.
describe("cortar con fechas movidas por un día no hábil", () => {
  const SABADO = "2027-05-15";
  const LUNES = "2027-05-17";

  function del15(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      titulo, regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15, fecha_inicio: "2027-01-01", ...extra,
    };
  }

  function fila(id: number): Record<string, unknown> {
    return sql(`SELECT fecha_inicio, fecha_fin, si_no_habil FROM series WHERE id = ${lit(id)}`)[0];
  }

  /** `[serie, fecha original, fecha en que toca]` de esas series en el calendario de mayo de `quien`. */
  async function mayo(quien: SesionSembrada, ...series: number[]): Promise<unknown[]> {
    return (await calendario(quien, "2027-05-01", "2027-05-31")).items
      .filter((i) => series.includes(i.serie_id))
      .map((i) => [i.serie_id, i.fecha_original, i.fecha_efectiva]);
  }

  it("desde el lunes 17, otra persona se lleva también la del sábado 15", async () => {
    const [nueva] = await personas([{ nombre: "Quien sigue", equipoId: c.equipo1 }]);
    const s = await crearSerie(c.jefe1, del15("Reporte que cambia de manos", { responsable_id: c.miembro1.id }));
    // Empieza después de `desde`: pasa a la nueva.
    sembrarPausa(s.id, "2027-06-14", "2027-06-16");
    const cortada = await exigir(await cortar(c.jefe1, s.id, { desde: LUNES, a_cargo: { personas: [nueva.id] } }), 201);
    expect(cortada).toMatchObject({ fecha_inicio: SABADO, si_no_habil: "siguiente", serie_origen_id: s.id });
    expect(fila(s.id)).toMatchObject({ fecha_fin: "2027-04-15", si_no_habil: "siguiente" });
    expect(await mayo(nueva, s.id, cortada.id)).toEqual([[cortada.id, SABADO, LUNES]]);
    expect(await mayo(c.miembro1, s.id, cortada.id)).toEqual([]);
    const delEquipo = await como(c.jefe1, "GET", `/api/calendario?desde=${LUNES}&hasta=${LUNES}&equipo=${c.equipo1}`);
    expect(delEquipo.status).toBe(200);
    const items = ((await delEquipo.json()) as VistaCalendario).items;
    expect(items.filter((i) => [s.id, cortada.id].includes(i.serie_id))).toHaveLength(1);
    expect(sql(`SELECT serie_id, desde, hasta FROM pausas WHERE serie_id IN (${lit(s.id)}, ${lit(cortada.id)})`))
      .toEqual([{ serie_id: cortada.id, desde: "2027-06-14", hasta: "2027-06-16" }]);
    // La bitácora (y el aviso de asignación) dicen el día que se pidió.
    expect(JSON.parse(String(auditoria(s.id, "serie.cortar")[0].detalle))).toMatchObject({ desde: LUNES });
  }, LENTA);

  it("con la del 15 ya completada, desde el 17 → 422; desde el 18, se queda en la anterior", async () => {
    const s = await crearSerie(c.miembro1, del15("Reporte ya hecho"));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: SABADO, estado: "completada", completadaEn: "2027-05-17T16:00:00Z",
      completadaPor: c.miembro1.id, fechaTocaba: LUNES,
    });
    const mensaje = await esperarError(
      await cortar(c.miembro1, s.id, { desde: LUNES, hora: "09:00" }), 422, "validacion", "desde");
    expect(mensaje).toBe("Ya hay fechas resueltas desde ese día. La primera fecha posible es el 2027-05-18");
    expect(fila(s.id).fecha_fin).toBeNull();
    const nueva = await exigir(await cortar(c.miembro1, s.id, { desde: "2027-05-18", hora: "09:00" }), 201);
    expect(await mayo(c.miembro1, s.id, nueva.id)).toEqual([[s.id, SABADO, LUNES]]);
  }, LENTA);

  it("la que se adelantó y ya se completó no impide cortar desde su fecha original", async () => {
    const s = await crearSerie(c.miembro1, del15("Reporte adelantado", { si_no_habil: "anterior" }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: SABADO, estado: "completada", completadaEn: "2027-05-14T16:00:00Z",
      completadaPor: c.miembro1.id, fechaTocaba: "2027-05-14",
    });
    const nueva = await exigir(await cortar(c.miembro1, s.id, { desde: SABADO, hora: "09:00" }), 201);
    expect(fila(s.id).fecha_fin).toBe(SABADO);
    expect(await mayo(c.miembro1, s.id, nueva.id)).toEqual([[s.id, SABADO, "2027-05-14"]]);
  }, LENTA);

  it("conserva si_no_habil al cambiar otra cosa y lo cambia si viene; el PATCH no lo admite", async () => {
    const s = await crearSerie(c.jefe1, del15("Conserva su valor", { responsable_id: c.miembro1.id }));
    await exigir(await editar(c.jefe1, s.id, { titulo: "Conserva su valor, renombrada" }), 200);
    expect(fila(s.id).si_no_habil).toBe("siguiente");
    const deOtra = await exigir(
      await cortar(c.jefe1, s.id, { desde: "2027-03-01", a_cargo: { personas: [c.jefe1.id] } }), 201);
    expect([deOtra.si_no_habil, fila(deOtra.id).si_no_habil]).toEqual(["siguiente", "siguiente"]);
    // Como único cambio, partiendo y en sitio.
    const saltada = await exigir(await cortar(c.jefe1, deOtra.id, { desde: LUNES, si_no_habil: "saltar" }), 201);
    expect(fila(saltada.id)).toEqual({ fecha_inicio: LUNES, fecha_fin: null, si_no_habil: "saltar" });
    expect(await mayo(c.jefe1, deOtra.id, saltada.id)).toEqual([]);
    const enSitio = await exigir(await cortar(c.jefe1, saltada.id, { desde: LUNES, si_no_habil: "igual" }), 200);
    expect([enSitio.id, fila(saltada.id).si_no_habil]).toEqual([saltada.id, "igual"]);
    // Un cambio de tipo toma el valor del tipo nuevo.
    const semanal = await exigir(await cortar(c.jefe1, saltada.id, {
      desde: LUNES, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1,
    }), 200);
    expect(semanal.si_no_habil).toBe("saltar");
    await esperarError(await editar(c.jefe1, s.id, { si_no_habil: "saltar" }), 422, "validacion", "si_no_habil");
    await esperarError(
      await cortar(c.jefe1, saltada.id, { desde: "2027-06-01", si_no_habil: "nunca" }), 422, "validacion", "si_no_habil");
  }, LENTA);

  it("si nada toca antes de desde, cambia la misma serie (200)", async () => {
    const s = await crearSerie(c.miembro1, del15("Empieza movida", { fecha_inicio: "2027-05-01" }));
    const misma = await exigir(await cortar(c.miembro1, s.id, { desde: LUNES, hora: "09:00" }), 200);
    expect(misma).toMatchObject({ id: s.id, fecha_inicio: SABADO, hora: "09:00", si_no_habil: "siguiente" });
    expect(await mayo(c.miembro1, s.id)).toEqual([[s.id, SABADO, LUNES]]);
    expect(JSON.parse(String(auditoria(s.id, "serie.cortar")[0].detalle))).toMatchObject({ serie_nueva_id: s.id });
  }, LENTA);
});

describe("plazo_dias", () => {
  /** Semanal de los lunes desde el lunes 2 de noviembre. */
  function lunes(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { titulo, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1, fecha_inicio: "2026-11-02", ...extra };
  }

  function crear(quien: SesionSembrada, cuerpo: unknown): Promise<Response> {
    return como(quien, "POST", "/api/series", cuerpo);
  }

  it("crear con plazo_dias 3 en semanal lunes → 201 y la serie trae plazo_dias 3", async () => {
    const r = await crear(c.miembro1, lunes("Lunes con tres días", { plazo_dias: 3 }));
    const serie = await exigir(r, 201);
    expect(serie.plazo_dias).toBe(3);
    expect((await detalle(c.miembro1, serie.id)).serie.plazo_dias).toBe(3);
    const [fila] = sql(`SELECT plazo_dias FROM series WHERE id = ${lit(serie.id)}`);
    expect(fila.plazo_dias).toBe(3);
    // Sin el campo, 1.
    expect((await crearSerie(c.miembro1, lunes("Lunes sin plazo"))).plazo_dias).toBe(1);
  }, LENTA);

  it("plazo_dias 8 en semanal lunes → 422 en plazo_dias con el máximo y la siguiente fecha", async () => {
    const mensaje = await esperarError(await crear(c.miembro1, lunes("Lunes de ocho días", { plazo_dias: 8 })), 422, "validacion", "plazo_dias");
    expect(mensaje.startsWith("Hasta 7 días")).toBe(true);
    expect(mensaje).toBe("Hasta 7 días: la siguiente es el lunes 9");
  }, LENTA);

  it("plazo_dias 0, 32, \"3\" o 2.5 → 422 en plazo_dias y no crea nada", async () => {
    for (const plazo of [0, 32, "3", 2.5]) {
      const mensaje = await esperarError(
        await crear(c.miembro1, lunes("Plazo inválido", { plazo_dias: plazo })), 422, "validacion", "plazo_dias",
      );
      expect(mensaje, String(plazo)).toBe("El plazo es de 1 a 31 días");
    }
    const [fila] = sql("SELECT count(*) AS n FROM series WHERE titulo = 'Plazo inválido'");
    expect(fila.n).toBe(0);
  }, LENTA);

  it("editar la regla a diaria con plazo guardado 3 → 422 en plazo_dias y nada cambia", async () => {
    const s = await crearSerie(c.miembro1, lunes("Lunes que pasa a diaria", { plazo_dias: 3 }));
    for (const desde of ["2026-11-02", "2026-11-16"]) {
      const mensaje = await esperarError(
        await cortar(c.miembro1, s.id, { desde, regla_tipo: "diaria", regla_intervalo: 1 }), 422, "validacion", "plazo_dias",
      );
      expect(mensaje).toMatch(/^Hasta 1 día: la siguiente es el martes (3|17)$/);
    }
    const [fila] = sql(`SELECT regla_tipo, plazo_dias, fecha_fin,
                          (SELECT count(*) FROM series WHERE serie_origen_id = ${lit(s.id)}) AS nuevas
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ regla_tipo: "semanal", plazo_dias: 3, fecha_fin: null, nuevas: 0 });
    // Con un plazo que cabe en la regla nueva, sí.
    const nueva = await exigir(await cortar(c.miembro1, s.id, {
      desde: "2026-11-16", regla_tipo: "diaria", regla_intervalo: 1, plazo_dias: 1,
    }), 201);
    expect(nueva).toMatchObject({ regla_tipo: "diaria", plazo_dias: 1 });
  }, LENTA);

  it("editar sin plazo_dias conserva el plazo guardado: PATCH, corte en sitio y desde una fecha", async () => {
    const s = await crearSerie(c.miembro1, lunes("Lunes que conserva su plazo", { plazo_dias: 3 }));
    expect((await exigir(await editar(c.miembro1, s.id, { titulo: "Lunes que conserva su plazo (2)" }), 200)).plazo_dias).toBe(3);
    expect((await exigir(await cortar(c.miembro1, s.id, { desde: "2026-11-02", hora: "08:00" }), 200)).plazo_dias).toBe(3);
    const nueva = await exigir(await cortar(c.miembro1, s.id, { desde: "2026-11-16", hora: "09:00" }), 201);
    expect(nueva).toMatchObject({ plazo_dias: 3, serie_origen_id: s.id, hora: "09:00" });
    const filas = sql(`SELECT id, plazo_dias FROM series WHERE id IN (${lit(s.id)}, ${lit(nueva.id)}) ORDER BY id`);
    expect(filas).toEqual([{ id: s.id, plazo_dias: 3 }, { id: nueva.id, plazo_dias: 3 }]);
  }, LENTA);

  it("PATCH y corte aceptan plazo_dias y lo validan contra la regla", async () => {
    const s = await crearSerie(c.miembro1, lunes("Lunes con plazo editado"));
    const editada = await exigir(await editar(c.miembro1, s.id, { plazo_dias: 5 }), 200);
    expect(editada.plazo_dias).toBe(5);
    expect(JSON.parse(String(auditoria(s.id, "serie.editar")[0].detalle))).toEqual({ campos: ["plazo_dias"] });
    const mensaje = await esperarError(await editar(c.miembro1, s.id, { plazo_dias: 8 }), 422, "validacion", "plazo_dias");
    expect(mensaje).toBe("Hasta 7 días: la siguiente es el lunes 9");
    for (const plazo of [null, 0, "3", 2.5]) {
      await esperarError(await editar(c.miembro1, s.id, { plazo_dias: plazo }), 422, "validacion", "plazo_dias");
    }
    // Solo el plazo es un cambio para el corte.
    const nueva = await exigir(await cortar(c.miembro1, s.id, { desde: "2026-11-16", plazo_dias: 2 }), 201);
    expect(nueva.plazo_dias).toBe(2);
    const [anterior] = sql(`SELECT plazo_dias FROM series WHERE id = ${lit(s.id)}`);
    expect(anterior.plazo_dias).toBe(5);
  }, LENTA);
});

describe("serie eliminada", () => {
  it("no se edita ni se corta → 409", async () => {
    const s = await crearSerie(c.miembro1, diaria("Eliminada para editar"));
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z', fecha_fin = '2026-11-10' WHERE id = ${lit(s.id)}`);
    await esperarError(await editar(c.miembro1, s.id, { titulo: "No" }), 409, "conflicto");
    await esperarError(await cortar(c.miembro1, s.id, { desde: "2026-11-10", hora: "09:00" }), 409, "conflicto");
    const [fila] = sql(`SELECT titulo, (SELECT count(*) FROM series WHERE serie_origen_id = ${lit(s.id)}) AS nuevas
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ titulo: "Eliminada para editar", nuevas: 0 });
  }, LENTA);
});

describe("el historial tras un corte", () => {
  it("marca atrasada la racha de la antecesora, igual que Hoy y el calendario", async () => {
    // Lunes que arrastra desde el 5 de octubre con el 19 completado y filas pendientes (con
    // comentario) el 12 de octubre y el 2 de noviembre; se corta desde mañana.
    const [p] = await personas([{ nombre: "Persona del corte con racha" }]);
    const s = await crearSerie(p, {
      titulo: "Lunes que se corta", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1,
      fecha_inicio: "2026-10-05",
    });
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-10-19", estado: "completada",
      completadaEn: "2026-10-19T18:00:00Z", completadaPor: p.id,
    });
    for (const fecha of ["2026-10-12", "2026-11-02"]) {
      sembrarOcurrencia({ serieId: s.id, fechaOriginal: fecha, estado: "pendiente", comentario: "Falta material" });
    }
    const nueva = await exigir(await cortar(p, s.id, { desde: "2026-11-11", hora: "09:00" }), 201);
    // La anterior sigue con su racha en Hoy: del 26 de octubre al 9 de noviembre.
    const atrasada = (await hoyDe(p)).atrasadas.find((i) => i.serie_id === s.id);
    expect(atrasada?.atraso).toEqual({ desde: "2026-10-26", fechas: 3 });
    const enCalendario = (await calendario(p, "2026-10-12", "2026-11-02")).items
      .filter((i) => i.serie_id === s.id)
      .map((i) => [i.fecha_original, i.situacion]);
    expect(enCalendario).toEqual([
      ["2026-10-12", "sin_resolver"], ["2026-10-19", "completada"], ["2026-10-26", "atrasada"],
      ["2026-11-02", "atrasada"],
    ]);
    const historial = (await detalle(p, nueva.id)).historial.map((h) => [h.fecha_original, h.situacion]);
    expect(historial).toEqual([
      ["2026-11-02", "atrasada"], ["2026-10-19", "completada"], ["2026-10-12", "sin_resolver"],
    ]);
  }, LENTA);
});
