// Pausas de una serie (`POST/PATCH/DELETE /api/series/:id/pausas`) y eliminación de series
// (`DELETE /api/series/:id[?definitivo=1]`) (Tarea 12 de la fase 2). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import { type SesionSembrada, sembrarOcurrencia, sembrarPausa } from "./semillas";
import {
  type Cuadrilla,
  type VistaCalendario,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
} from "./actividades";

const LENTA = 60_000;
const HOY = "2026-11-10";
const AYER = "2026-11-09";
const MAÑANA = "2026-11-11";

interface PausaRespuesta { id: number; desde: string; hasta: string | null; quitada?: boolean }

interface Detalle {
  serie: Record<string, unknown>;
  pausas: { id: number; desde: string; hasta: string | null }[];
  permisos: { editar: boolean; resolver: boolean; borrar_definitivo: boolean };
}

let c: Cuadrilla;

beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

/** Diaria desde el 1 de noviembre. */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01", ...extra };
}

function pausar(quien: SesionSembrada, id: number, cuerpo: unknown): Promise<Response> {
  return como(quien, "POST", `/api/series/${id}/pausas`, cuerpo);
}

function cerrar(quien: SesionSembrada, id: number, pausaId: number, cuerpo: unknown): Promise<Response> {
  return como(quien, "PATCH", `/api/series/${id}/pausas/${pausaId}`, cuerpo);
}

function quitar(quien: SesionSembrada, id: number, pausaId: number): Promise<Response> {
  return como(quien, "DELETE", `/api/series/${id}/pausas/${pausaId}`);
}

function eliminar(quien: SesionSembrada, id: number, consulta = ""): Promise<Response> {
  return como(quien, "DELETE", `/api/series/${id}${consulta}`);
}

async function exigir<T>(r: Response, estado: number): Promise<T> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

async function esperarError(r: Response, estado: number, codigo: string, campo?: string): Promise<void> {
  expect(r.status).toBe(estado);
  const error = await errorDe(r);
  expect(error.codigo).toBe(codigo);
  if (campo !== undefined) expect(error.campo).toBe(campo);
}

async function detalle(quien: SesionSembrada, id: number): Promise<Detalle> {
  const r = await como(quien, "GET", `/api/series/${id}`);
  expect(r.status, `detalle ${id}`).toBe(200);
  return r.json();
}

async function calendario(quien: SesionSembrada, desde: string, hasta: string): Promise<VistaCalendario> {
  const r = await como(quien, "GET", `/api/calendario?desde=${desde}&hasta=${hasta}`);
  expect(r.status).toBe(200);
  return r.json();
}

/** Detalles (JSON) de la auditoría de la serie con esa acción, en orden. */
function auditoria(serieId: number, accion: string): unknown[] {
  return sql(
    `SELECT detalle FROM auditoria
     WHERE entidad = 'serie' AND entidad_id = ${lit(serieId)} AND accion = ${lit(accion)}
     ORDER BY id`,
  ).map((f) => JSON.parse(String(f.detalle)));
}

describe("pausas", () => {
  it("una pausa que cubre hoy quita lo de hoy; al cerrarla con hasta = ayer vuelve y los días pausados no quedan atrasados", async () => {
    const s = await crearSerie(c.miembro1, diaria("Pausada", { arrastrar: true }));
    const pausa = await exigir<PausaRespuesta>(await pausar(c.miembro1, s.id, { desde: "2026-11-05" }), 201);
    expect(pausa).toEqual({ id: pausa.id, desde: "2026-11-05", hasta: null });
    let hoy = await hoyDe(c.miembro1);
    expect(hoy.del_dia.map((i) => i.serie_id)).not.toContain(s.id);
    const atrasadas = () => hoy.atrasadas.filter((i) => i.serie_id === s.id);
    // Los días pausados no se generan: la racha del 1 al 4 es una sola fila, la del 4.
    expect(atrasadas().map((i) => i.fecha_original)).toEqual(["2026-11-04"]);
    expect(atrasadas()[0].atraso).toEqual({ desde: "2026-11-01", fechas: 4 });
    const cerrada = await exigir<PausaRespuesta>(await cerrar(c.miembro1, s.id, pausa.id, { hasta: AYER }), 200);
    expect(cerrada).toEqual({ id: pausa.id, desde: "2026-11-05", hasta: AYER, quitada: false });
    hoy = await hoyDe(c.miembro1);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)).toMatchObject({ fecha_original: HOY, situacion: "pendiente" });
    // Reanudada: la racha salta la pausa y la lleva la fila de hoy.
    expect(atrasadas()).toEqual([]);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.atraso).toEqual({ desde: "2026-11-01", fechas: 4 });
    expect((await detalle(c.miembro1, s.id)).pausas).toEqual([{ id: pausa.id, desde: "2026-11-05", hasta: AYER }]);
    expect(auditoria(s.id, "serie.pausar")).toEqual([{ pausa_id: pausa.id, desde: "2026-11-05", hasta: null }]);
    expect(auditoria(s.id, "serie.reanudar")).toEqual([
      { pausa_id: pausa.id, desde: "2026-11-05", hasta: AYER, quitada: false },
    ]);
  }, LENTA);

  it("reanudar el mismo día en que empezó quita la pausa en vez de guardarla invertida", async () => {
    const s = await crearSerie(c.miembro1, diaria("Reanudada al momento"));
    const pausa = await exigir<PausaRespuesta>(await pausar(c.miembro1, s.id, { desde: HOY }), 201);
    expect((await hoyDe(c.miembro1)).del_dia.map((i) => i.serie_id)).not.toContain(s.id);
    const quitada = await exigir<PausaRespuesta>(await cerrar(c.miembro1, s.id, pausa.id, { hasta: AYER }), 200);
    expect(quitada).toEqual({ id: pausa.id, desde: HOY, hasta: null, quitada: true });
    expect(sql(`SELECT id FROM pausas WHERE id = ${lit(pausa.id)}`)).toEqual([]);
    expect((await detalle(c.miembro1, s.id)).pausas).toEqual([]);
    expect((await hoyDe(c.miembro1)).del_dia.map((i) => i.serie_id)).toContain(s.id);
    expect(auditoria(s.id, "serie.reanudar")).toEqual([{ pausa_id: pausa.id, desde: HOY, hasta: null, quitada: true }]);
    // Ya no existe: 404.
    await esperarError(await cerrar(c.miembro1, s.id, pausa.id, { hasta: HOY }), 404, "no_encontrado");
  }, LENTA);

  it("lo completado dentro de la pausa sigue en el calendario", async () => {
    const s = await crearSerie(c.miembro1, diaria("Hecha en pausa"));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-06", estado: "completada",
      completadaEn: "2026-11-06T16:00:00Z", completadaPor: c.miembro1.id,
    });
    await exigir(await pausar(c.miembro1, s.id, { desde: "2026-11-05", hasta: "2026-11-08" }), 201);
    const items = (await calendario(c.miembro1, "2026-11-04", "2026-11-09")).items.filter((i) => i.serie_id === s.id);
    // Diaria sin arrastre: lo pasado sin hacer sale sin resolver.
    expect(items.map((i) => [i.fecha_original, i.situacion])).toEqual([
      ["2026-11-04", "sin_resolver"], ["2026-11-06", "completada"], ["2026-11-09", "sin_resolver"],
    ]);
  }, LENTA);

  it("pausa traslapada o invertida → 422; cerrarla traslapando otra → 422 en hasta", async () => {
    const s = await crearSerie(c.miembro1, diaria("Con pausas"));
    const primera = await exigir<PausaRespuesta>(await pausar(c.miembro1, s.id, { desde: "2026-11-02", hasta: "2026-11-04" }), 201);
    await exigir(await pausar(c.miembro1, s.id, { desde: "2026-11-20" }), 201);
    await esperarError(await pausar(c.miembro1, s.id, { desde: "2026-11-04", hasta: "2026-11-06" }), 422, "validacion", "desde");
    await esperarError(await pausar(c.miembro1, s.id, { desde: "2026-11-25" }), 422, "validacion", "desde");
    await esperarError(await pausar(c.miembro1, s.id, { desde: "2026-11-12", hasta: "2026-11-11" }), 422, "validacion", "hasta");
    await esperarError(await pausar(c.miembro1, s.id, {}), 422, "validacion", "desde");
    await esperarError(await cerrar(c.miembro1, s.id, primera.id, { hasta: "2026-11-21" }), 422, "validacion", "hasta");
    await esperarError(await cerrar(c.miembro1, s.id, primera.id, { hasta: "2026-10-30" }), 422, "validacion", "hasta");
    expect((await detalle(c.miembro1, s.id)).pausas.map((p) => [p.desde, p.hasta])).toEqual([
      ["2026-11-02", "2026-11-04"], ["2026-11-20", null],
    ]);
    // Alargarla sin tocar la otra sí se puede.
    expect(await exigir(await cerrar(c.miembro1, s.id, primera.id, { hasta: "2026-11-19" }), 200)).toEqual({
      id: primera.id, desde: "2026-11-02", hasta: "2026-11-19", quitada: false,
    });
    expect(auditoria(s.id, "serie.pausar")).toHaveLength(2);
  }, LENTA);

  it("quitar una pausa la borra; de otra serie → 404", async () => {
    const s = await crearSerie(c.miembro1, diaria("Pausa quitada"));
    const otra = await crearSerie(c.miembro1, diaria("Otra serie"));
    const ajena = sembrarPausa(otra.id, "2026-11-03", "2026-11-04");
    const pausa = sembrarPausa(s.id, "2026-11-03", "2026-11-04");
    await esperarError(await quitar(c.miembro1, s.id, ajena), 404, "no_encontrado");
    await esperarError(await cerrar(c.miembro1, s.id, ajena, { hasta: "2026-11-05" }), 404, "no_encontrado");
    await esperarError(await quitar(c.miembro1, s.id, 999_999_999), 404, "no_encontrado");
    expect(await exigir(await quitar(c.miembro1, s.id, pausa), 200)).toEqual({ ok: true });
    expect(sql(`SELECT id FROM pausas WHERE id IN (${lit(pausa)}, ${lit(ajena)})`)).toEqual([{ id: ajena }]);
    expect(auditoria(s.id, "serie.quitar_pausa")).toEqual([{ pausa_id: pausa, desde: "2026-11-03", hasta: "2026-11-04" }]);
  }, LENTA);

  it("el responsable de una asignada → 403; otro equipo → 404; serie eliminada → 409", async () => {
    const s = await crearSerie(c.jefe1, diaria("Asignada con pausa", { responsable_id: c.miembro1.id }));
    const pausa = sembrarPausa(s.id, "2026-11-03", "2026-11-04");
    await esperarError(await pausar(c.miembro1, s.id, { desde: "2026-11-20" }), 403, "sin_permiso");
    await esperarError(await cerrar(c.miembro1, s.id, pausa, { hasta: "2026-11-05" }), 403, "sin_permiso");
    await esperarError(await quitar(c.miembro1, s.id, pausa), 403, "sin_permiso");
    for (const quien of [c.miembro2, c.jefe2]) {
      await esperarError(await pausar(quien, s.id, { desde: "2026-11-20" }), 404, "no_encontrado");
      await esperarError(await quitar(quien, s.id, pausa), 404, "no_encontrado");
    }
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z', fecha_fin = '2026-11-10' WHERE id = ${lit(s.id)}`);
    await esperarError(await pausar(c.jefe1, s.id, { desde: "2026-11-20" }), 409, "conflicto");
    await esperarError(await cerrar(c.jefe1, s.id, pausa, { hasta: "2026-11-05" }), 409, "conflicto");
    await esperarError(await quitar(c.jefe1, s.id, pausa), 409, "conflicto");
    expect(sql(`SELECT desde, hasta FROM pausas WHERE serie_id = ${lit(s.id)}`)).toEqual([
      { desde: "2026-11-03", hasta: "2026-11-04" },
    ]);
    expect(auditoria(s.id, "serie.pausar")).toHaveLength(0);
  }, LENTA);
});

describe("DELETE /api/series/:id", () => {
  it("sin registros la borra con sus pausas y subtareas; su GET da 404 y otra vez → 404", async () => {
    const s = await crearSerie(c.miembro1, diaria("Sin registros", { subtareas: ["Uno", "Dos"] }));
    sembrarPausa(s.id, "2026-11-03", "2026-11-04");
    expect(await exigir(await eliminar(c.miembro1, s.id), 200)).toEqual({ ok: true, resultado: "borrada" });
    await esperarError(await como(c.miembro1, "GET", `/api/series/${s.id}`), 404, "no_encontrado");
    const [series, pausas, subtareas] = sqlVarias(
      `SELECT id FROM series WHERE id = ${lit(s.id)};
       SELECT id FROM pausas WHERE serie_id = ${lit(s.id)};
       SELECT id FROM subtareas WHERE serie_id = ${lit(s.id)}`,
    );
    expect([series, pausas, subtareas]).toEqual([[], [], []]);
    expect(auditoria(s.id, "serie.eliminar")).toEqual([{ resultado: "borrada", definitivo: false }]);
    await esperarError(await eliminar(c.miembro1, s.id), 404, "no_encontrado");
  }, LENTA);

  it("con una completada ayer y dos fechas viejas sin hacer: Hoy queda sin ella, el calendario de ayer conserva la completada y el detalle dice eliminada", async () => {
    const s = await crearSerie(c.miembro1, diaria("Con historial", { fecha_inicio: "2026-11-07", arrastrar: true }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: AYER, estado: "completada",
      completadaEn: "2026-11-09T16:00:00Z", completadaPor: c.miembro1.id,
    });
    const antes = await hoyDe(c.miembro1);
    // La completada de ayer ya retomó: las dos fechas viejas no son una racha.
    expect(antes.atrasadas.filter((i) => i.serie_id === s.id)).toHaveLength(0);
    expect(antes.del_dia.map((i) => i.serie_id)).toContain(s.id);
    expect(await exigir(await eliminar(c.miembro1, s.id), 200)).toEqual({ ok: true, resultado: "terminada" });
    const hoy = await hoyDe(c.miembro1);
    expect([...hoy.del_dia, ...hoy.atrasadas].map((i) => i.serie_id)).not.toContain(s.id);
    const ayer = (await calendario(c.miembro1, AYER, AYER)).items.filter((i) => i.serie_id === s.id);
    expect(ayer.map((i) => [i.fecha_original, i.situacion])).toEqual([[AYER, "completada"]]);
    const d = await detalle(c.miembro1, s.id);
    expect(d.serie).toMatchObject({ eliminada: true, fecha_fin: HOY });
    const [fila] = sql(`SELECT eliminada_en FROM series WHERE id = ${lit(s.id)}`);
    expect(fila.eliminada_en).toMatch(/^2026-11-10T\d{2}:\d{2}:\d{2}Z$/);
    expect(auditoria(s.id, "serie.eliminar")).toEqual([{ resultado: "terminada", definitivo: false }]);
    // Terminada (eliminada): otra vez → 409.
    await esperarError(await eliminar(c.miembro1, s.id), 409, "conflicto");
  }, LENTA);

  it("sin fecha_fin, con la de hoy pendiente y una completada ayer: ni Hoy ni el calendario de hoy y mañana la muestran", async () => {
    const s = await crearSerie(c.miembro1, diaria("Pendiente hoy", { fecha_inicio: AYER }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: AYER, estado: "completada",
      completadaEn: "2026-11-09T16:00:00Z", completadaPor: c.miembro1.id,
    });
    expect((await hoyDe(c.miembro1)).del_dia.map((i) => i.serie_id)).toContain(s.id);
    expect(await exigir(await eliminar(c.miembro1, s.id), 200)).toEqual({ ok: true, resultado: "terminada" });
    const hoy = await hoyDe(c.miembro1);
    expect(hoy.del_dia.map((i) => i.serie_id)).not.toContain(s.id);
    expect(hoy.atrasadas.map((i) => i.serie_id)).not.toContain(s.id);
    const items = (await calendario(c.miembro1, AYER, MAÑANA)).items.filter((i) => i.serie_id === s.id);
    expect(items.map((i) => [i.fecha_original, i.situacion])).toEqual([[AYER, "completada"]]);
    const d = await detalle(c.miembro1, s.id);
    expect(d.serie.eliminada).toBe(true);
    expect(d.permisos).toMatchObject({ editar: false, resolver: false });
  }, LENTA);

  it("una serie que ya había terminado conserva su fecha_fin", async () => {
    const s = await crearSerie(c.miembro1, diaria("Ya terminada", { fecha_fin: "2026-11-08" }));
    sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-11-05", estado: "omitida", motivo: "No hubo" });
    expect(await exigir(await eliminar(c.miembro1, s.id), 200)).toEqual({ ok: true, resultado: "terminada" });
    const [fila] = sql(`SELECT fecha_fin, eliminada_en IS NOT NULL AS eliminada FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ fecha_fin: "2026-11-08", eliminada: 1 });
  }, LENTA);

  it("?definitivo=1 como jefe → 403; como administrador borra también las ocurrencias, sin huérfanas", async () => {
    const s = await crearSerie(c.jefe1, diaria("Para purgar", { subtareas: ["Paso"] }));
    const [subtarea] = sql(`SELECT id FROM subtareas WHERE serie_id = ${lit(s.id)}`);
    const pausa = sembrarPausa(s.id, "2026-11-03", "2026-11-04");
    const ocurrencia = sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-11-05", estado: "pendiente" });
    sql(`INSERT INTO subtareas_hechas (ocurrencia_id, subtarea_id) VALUES (${lit(ocurrencia)}, ${lit(subtarea.id as number)})`);
    await esperarError(await eliminar(c.jefe1, s.id, "?definitivo=1"), 403, "sin_permiso");
    for (const malo of ["?definitivo=0", "?definitivo=true", "?definitivo="]) {
      await esperarError(await eliminar(c.jefe1, s.id, malo), 422, "validacion", "definitivo");
    }
    // El jefe la termina (tiene registros); otra vez → 409; el administrador la purga.
    expect(await exigir(await eliminar(c.jefe1, s.id), 200)).toEqual({ ok: true, resultado: "terminada" });
    await esperarError(await eliminar(c.jefe1, s.id), 409, "conflicto");
    await esperarError(await eliminar(c.jefe1, s.id, "?definitivo=1"), 403, "sin_permiso");
    expect(await exigir(await eliminar(c.admin, s.id, "?definitivo=1"), 200)).toEqual({ ok: true, resultado: "borrada" });
    const restos = sqlVarias(
      `SELECT id FROM series WHERE id = ${lit(s.id)};
       SELECT id FROM pausas WHERE id = ${lit(pausa)} OR serie_id = ${lit(s.id)};
       SELECT id FROM subtareas WHERE id = ${lit(subtarea.id as number)} OR serie_id = ${lit(s.id)};
       SELECT id FROM ocurrencias WHERE id = ${lit(ocurrencia)} OR serie_id = ${lit(s.id)};
       SELECT ocurrencia_id FROM subtareas_hechas WHERE ocurrencia_id = ${lit(ocurrencia)}
         OR subtarea_id = ${lit(subtarea.id as number)}`,
    );
    expect(restos).toEqual([[], [], [], [], []]);
    expect(auditoria(s.id, "serie.eliminar")).toEqual([
      { resultado: "terminada", definitivo: false },
      { resultado: "borrada", definitivo: true },
    ]);
    await esperarError(await eliminar(c.admin, s.id, "?definitivo=1"), 404, "no_encontrado");
  }, LENTA);

  it("eliminar la antecesora de una serie cortada no rompe el detalle de la sucesora", async () => {
    const s = await crearSerie(c.miembro1, diaria("Antecesora", { fecha_inicio: MAÑANA }));
    const r = await como(c.miembro1, "POST", `/api/series/${s.id}/cortar`, { desde: "2026-11-13", hora: "09:00" });
    const nueva = await exigir<{ id: number; serie_origen_id: number }>(r, 201);
    expect(nueva.serie_origen_id).toBe(s.id);
    expect(await exigir(await eliminar(c.miembro1, s.id), 200)).toEqual({ ok: true, resultado: "borrada" });
    const d = await detalle(c.miembro1, nueva.id);
    expect(d.serie).toMatchObject({ id: nueva.id, serie_origen_id: null, eliminada: false });
  }, LENTA);

  it("el responsable de una asignada → 403; otro equipo → 404; nada cambia", async () => {
    const s = await crearSerie(c.jefe1, diaria("Asignada para eliminar", { responsable_id: c.miembro1.id }));
    await esperarError(await eliminar(c.miembro1, s.id), 403, "sin_permiso");
    for (const quien of [c.miembro2, c.jefe2]) await esperarError(await eliminar(quien, s.id), 404, "no_encontrado");
    await esperarError(await eliminar(c.jefe1, 999_999_999), 404, "no_encontrado");
    const [fila] = sql(`SELECT eliminada_en FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ eliminada_en: null });
    expect(auditoria(s.id, "serie.eliminar")).toHaveLength(0);
  }, LENTA);

  it("tres eliminaciones simultáneas → una sola la borra", async () => {
    const s = await crearSerie(c.miembro1, diaria("Carrera de borrado"));
    const respuestas = await Promise.all([1, 2, 3].map(() => eliminar(c.miembro1, s.id)));
    const estados = respuestas.map((r) => r.status);
    expect(estados.filter((e) => e === 200)).toHaveLength(1);
    for (const e of estados.filter((e) => e !== 200)) expect([404, 409]).toContain(e);
    expect(auditoria(s.id, "serie.eliminar")).toHaveLength(1);
  }, LENTA);
});
