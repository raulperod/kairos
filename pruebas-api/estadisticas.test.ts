// `GET /api/estadisticas` (Tarea 8 de la fase 3). "Hoy" es el martes 2026-11-10.
// Cada prueba usa su propio periodo (o su propia persona) para no contar las series de otra.
import { beforeAll, describe, expect, it } from "vitest";
import { sembrarOcurrencia } from "./semillas";
import { type Cuadrilla, como, crearSerie, cuadrilla, errorDe } from "./actividades";

const LENTA = 60_000;

interface Resumen {
  esperadas: number;
  completadas: number;
  a_tiempo: number;
  tarde: number;
  omitidas: number;
  sin_resolver: number;
  porcentaje: number | null;
}

interface Grupo { id: number | null; nombre: string; color: string | null; resumen: Resumen }
interface Racha { serie_id: number; titulo: string; responsable_nombre: string; dias: number; tope: boolean }

interface Estadisticas {
  desde: string;
  hasta: string;
  hoy: string;
  total: Resumen;
  por_semana: { desde: string; hasta: string; resumen: Resumen }[];
  por_mes: { desde: string; hasta: string; resumen: Resumen }[];
  por_persona: Grupo[];
  por_categoria: Grupo[];
  rachas: Racha[];
}

/** Claves exactas de `Estadisticas`. */
const CLAVES_ESTADISTICAS = [
  "desde", "hasta", "hoy", "por_categoria", "por_mes", "por_persona", "por_semana", "rachas", "total",
].sort();

/** Claves exactas de un `Resumen`. */
const CLAVES_RESUMEN = [
  "a_tiempo", "completadas", "esperadas", "omitidas", "porcentaje", "sin_resolver", "tarde",
].sort();

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

async function estadisticas(quien: Cuadrilla["miembro1"], consulta: string): Promise<Estadisticas> {
  const r = await como(quien, "GET", `/api/estadisticas${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

/** Serie diaria de `desde` a `hasta`. */
function diaria(titulo: string, desde: string, hasta: string | null, extra: Record<string, unknown> = {}) {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: desde, fecha_fin: hasta, ...extra };
}

/** Completada en `en` (instante UTC). */
function completar(serieId: number, fecha: string, en: string, por: number): void {
  sembrarOcurrencia({ serieId, fechaOriginal: fecha, estado: "completada", completadaEn: en, completadaPor: por });
}

describe("GET /api/estadisticas", () => {
  it("estadisticas_del_miembro_cuadran_con_lo_sembrado", async () => {
    const s = await crearSerie(c.miembro1, diaria("Cuadre de octubre", "2026-10-01", "2026-10-06"));
    // 18:00 UTC son las 11:00 en Hermosillo: el 01, 02 y 03 a tiempo; el 04, al día siguiente.
    for (const dia of ["01", "02", "03"]) completar(s.id, `2026-10-${dia}`, `2026-10-${dia}T18:00:00Z`, c.miembro1.id);
    completar(s.id, "2026-10-04", "2026-10-05T18:00:00Z", c.miembro1.id);
    sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-10-05", estado: "omitida", motivo: "Feriado" });
    // El 06 queda atrasado (sin fila).
    const e = await estadisticas(c.miembro1, "?desde=2026-10-01&hasta=2026-10-06");
    expect(e).toMatchObject({ desde: "2026-10-01", hasta: "2026-10-06", hoy: "2026-11-10" });
    expect(e.total).toEqual({
      esperadas: 6, completadas: 4, a_tiempo: 3, tarde: 1, omitidas: 1, sin_resolver: 1, porcentaje: 0.8,
    });
    expect(e.por_persona.map((g) => [g.id, g.nombre, g.resumen.esperadas])).toEqual([
      [c.miembro1.id, "Beto Miembro Uno", 6],
    ]);
    expect(e.por_categoria.map((g) => [g.id, g.nombre, g.resumen.porcentaje])).toEqual([[null, "Sin categoría", 0.8]]);
    // Jueves 1 a domingo 4, y lunes 5 a martes 6.
    expect(e.por_semana.map((t) => [t.desde, t.hasta, t.resumen.esperadas])).toEqual([
      ["2026-10-01", "2026-10-04", 4],
      ["2026-10-05", "2026-10-06", 2],
    ]);
    expect(e.por_mes.map((t) => [t.desde, t.hasta, t.resumen.esperadas])).toEqual([["2026-10-01", "2026-10-06", 6]]);
  });

  it("estadisticas_periodo_futuro_porcentaje_null", async () => {
    await crearSerie(c.miembro1, diaria("Futura de diciembre", "2026-12-01", "2026-12-07"));
    const e = await estadisticas(c.miembro1, "?desde=2026-12-01&hasta=2026-12-07");
    expect(e.total).toEqual({
      esperadas: 0, completadas: 0, a_tiempo: 0, tarde: 0, omitidas: 0, sin_resolver: 0, porcentaje: null,
    });
    // La persona aparece, con todo en cero.
    expect(e.por_persona.map((g) => [g.nombre, g.resumen.esperadas, g.resumen.porcentaje])).toEqual([
      ["Beto Miembro Uno", 0, null],
    ]);
  });

  it("jefe_ve_por_persona_de_su_equipo", async () => {
    await crearSerie(c.jefe1, diaria("Septiembre de la jefa", "2026-09-01", "2026-09-03"));
    await crearSerie(c.jefe1, diaria("Septiembre del miembro", "2026-09-01", "2026-09-03", { responsable_id: c.miembro1.id }));
    const e = await estadisticas(c.jefe1, `?desde=2026-09-01&hasta=2026-09-03&equipo=${c.equipo1}`);
    expect(e.por_persona.map((g) => [g.id, g.nombre, g.resumen.esperadas, g.resumen.sin_resolver])).toEqual([
      [c.jefe1.id, "Ana Jefa Uno", 3, 3],
      [c.miembro1.id, "Beto Miembro Uno", 3, 3],
    ]);
    expect([e.total.esperadas, e.total.porcentaje]).toEqual([6, 0]);
    const deUno = await estadisticas(c.jefe1, `?desde=2026-09-01&hasta=2026-09-03&usuario=${c.miembro1.id}`);
    expect(deUno.por_persona.map((g) => g.nombre)).toEqual(["Beto Miembro Uno"]);
    const ajeno = await como(c.jefe1, "GET", `/api/estadisticas?desde=2026-09-01&hasta=2026-09-03&equipo=${c.equipo2}`);
    expect([ajeno.status, (await errorDe(ajeno)).codigo]).toEqual([404, "no_encontrado"]);
    const miembro = await como(c.miembro1, "GET", `/api/estadisticas?desde=2026-09-01&hasta=2026-09-03&equipo=${c.equipo1}`);
    expect([miembro.status, (await errorDe(miembro)).codigo]).toEqual([404, "no_encontrado"]);
  });

  it("racha_de_una_diaria", async () => {
    // Solo `miembro2` tiene series en este archivo.
    const s = await crearSerie(c.miembro2, diaria("Racha de noviembre", "2026-11-05", null));
    for (const dia of ["05", "06", "07", "08", "09", "10"]) {
      completar(s.id, `2026-11-${dia}`, `2026-11-${dia}T18:00:00Z`, c.miembro2.id);
    }
    const esperada = [{ serie_id: s.id, titulo: "Racha de noviembre", responsable_nombre: "Dario Miembro Dos", dias: 6, tope: false }];
    // El periodo no cubre [hoy − 365, hoy]: las rachas salen de una segunda carga.
    const corto = await estadisticas(c.miembro2, "?desde=2026-11-01&hasta=2026-11-10");
    expect(corto.rachas).toEqual(esperada);
    // El periodo cubre esos 366 días: las rachas salen de la misma carga.
    const largo = await estadisticas(c.miembro2, "?desde=2025-11-10&hasta=2026-11-10");
    expect(largo.rachas).toEqual(esperada);
    // Un periodo pasado igual trae la racha de hoy.
    const pasado = await estadisticas(c.miembro2, "?desde=2026-01-01&hasta=2026-01-31");
    expect([pasado.total.esperadas, pasado.rachas]).toEqual([0, esperada]);
  });

  it("completada después de su fecha y antes de vence cuenta a tiempo", async () => {
    // Única del lunes 3 de agosto con 3 días (vence el 5), completada el martes 4 a las 11:00.
    const s = await crearSerie(c.miembro1, {
      titulo: "Única de agosto con plazo", regla_tipo: "unica", fecha_inicio: "2026-08-03", plazo_dias: 3,
    });
    completar(s.id, "2026-08-03", "2026-08-04T18:00:00Z", c.miembro1.id);
    const e = await estadisticas(c.miembro1, "?desde=2026-08-01&hasta=2026-08-09");
    expect(e.total).toEqual({
      esperadas: 1, completadas: 1, a_tiempo: 1, tarde: 0, omitidas: 0, sin_resolver: 0, porcentaje: 1,
    });
  });

  it("filtros_422_antes_del_alcance", async () => {
    const r = await como(c.jefe1, "GET", `/api/estadisticas?desde=2026-01-01&hasta=2027-01-02&equipo=${c.equipo2}`);
    expect([r.status, (await errorDe(r)).campo]).toEqual([422, "hasta"]);
    const categoria = await como(c.miembro1, "GET", "/api/estadisticas?desde=2026-11-01&hasta=2026-11-02&categoria=abc");
    expect([categoria.status, (await errorDe(categoria)).campo]).toEqual([422, "categoria"]);
  });

  it("respuesta_tiene_claves_exactas", async () => {
    const e = await estadisticas(c.miembro1, "?desde=2026-10-01&hasta=2026-10-06");
    expect(Object.keys(e).sort()).toEqual(CLAVES_ESTADISTICAS);
    expect(Object.keys(e.total).sort()).toEqual(CLAVES_RESUMEN);
    expect(Object.keys(e.por_semana[0]).sort()).toEqual(["desde", "hasta", "resumen"]);
    expect(Object.keys(e.por_persona[0]).sort()).toEqual(["color", "como_suplente", "id", "nombre", "resumen"]);
    const r = await estadisticas(c.miembro2, "?desde=2026-11-10&hasta=2026-11-10");
    expect(Object.keys(r.rachas[0]).sort()).toEqual(["dias", "responsable_nombre", "serie_id", "titulo", "tope"]);
  });
});
