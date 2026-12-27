// `GET /api/personas` y `GET /api/calendario` (Tarea 7 de la fase 2). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { type SesionSembrada, sembrarEquipo, sembrarOcurrencia } from "./semillas";
import {
  CLAVES_ITEM,
  type Cuadrilla,
  type VistaCalendario,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  personas,
} from "./actividades";

const LENTA = 60_000;

interface PersonaJson { id: number; nombre: string; equipo_id: number | null; equipo_nombre: string | null }

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

async function personasDe(quien: SesionSembrada): Promise<PersonaJson[]> {
  const r = await como(quien, "GET", "/api/personas");
  expect(r.status).toBe(200);
  return r.json();
}

async function calendario(quien: SesionSembrada, consulta: string): Promise<VistaCalendario> {
  const r = await como(quien, "GET", `/api/calendario${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

/** Lunes y martes (bits 1 + 2) desde el lunes 2 de noviembre. */
function lunesYMartes(titulo: string): Record<string, unknown> {
  return { titulo, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 3, fecha_inicio: "2026-11-02" };
}

describe("GET /api/personas", () => {
  it("el miembro recibe solo a sí mismo, con su equipo", async () => {
    expect(await personasDe(c.miembro1)).toEqual([
      { id: c.miembro1.id, nombre: "Beto Miembro Uno", equipo_id: c.equipo1, equipo_nombre: "Equipo uno" },
    ]);
  });

  it("el jefe recibe a su equipo por nombre, sin la cuenta inactiva", async () => {
    expect(await personasDe(c.jefe1)).toEqual([
      { id: c.jefe1.id, nombre: "Ana Jefa Uno", equipo_id: c.equipo1, equipo_nombre: "Equipo uno" },
      { id: c.miembro1.id, nombre: "Beto Miembro Uno", equipo_id: c.equipo1, equipo_nombre: "Equipo uno" },
    ]);
    expect((await personasDe(c.jefe2)).map((p) => p.id)).toEqual([c.jefe2.id, c.miembro2.id]);
  });

  it("el administrador recibe a todas las cuentas activas, por nombre; la inactiva no sale", async () => {
    const lista = await personasDe(c.admin);
    const activas = sql(
      "SELECT id FROM usuarios WHERE activo = 1 ORDER BY nombre COLLATE NOCASE, id",
    ).map((f) => Number(f.id));
    expect(lista.map((p) => p.id)).toEqual(activas);
    expect(lista.map((p) => p.id)).not.toContain(c.inactiva.id);
    expect(lista.find((p) => p.id === c.admin.id)).toEqual({
      id: c.admin.id, nombre: "Admin General", equipo_id: null, equipo_nombre: null,
    });
  });
});

describe("GET /api/calendario", () => {
  it("sin desde → 422 en desde; 63 días → 422 en hasta; 62 días → 200", async () => {
    const sinDesde = await como(c.miembro1, "GET", "/api/calendario?hasta=2026-11-30");
    expect([sinDesde.status, (await errorDe(sinDesde)).campo]).toEqual([422, "desde"]);
    const largo = await como(c.miembro1, "GET", "/api/calendario?desde=2026-11-01&hasta=2027-01-02");
    expect([largo.status, (await errorDe(largo)).campo]).toEqual([422, "hasta"]);
    const justo = await calendario(c.miembro1, "?desde=2026-11-01&hasta=2027-01-01");
    expect(justo).toMatchObject({ desde: "2026-11-01", hasta: "2027-01-01", hoy: "2026-11-10" });
  });

  it("el rango devuelve las ocurrencias por fecha efectiva", async () => {
    const [p] = await personas([{ nombre: "Elena Calendario" }]);
    const s = await crearSerie(p, lunesYMartes("Lunes y martes"));
    // El martes 3 (antes del rango) pasa al viernes 13; el 10 al jueves 12; el 16 sale del rango.
    // Posponer la de hoy corta la racha: el lunes 9 ya no está en "Hoy" y sale sin resolver.
    for (const [original, nueva] of [["2026-11-03", "2026-11-13"], ["2026-11-10", "2026-11-12"], ["2026-11-16", "2026-11-20"]]) {
      sembrarOcurrencia({ serieId: s.id, fechaOriginal: original, estado: "pospuesta", fechaNueva: nueva, motivo: "Motivo" });
    }
    const vista = await calendario(p, "?desde=2026-11-09&hasta=2026-11-17");
    expect(Object.keys(vista).sort()).toEqual(["desde", "festivos", "hasta", "hoy", "items"]);
    expect(vista).toMatchObject({ desde: "2026-11-09", hasta: "2026-11-17", hoy: "2026-11-10" });
    for (const item of vista.items) expect(Object.keys(item).sort()).toEqual(CLAVES_ITEM);
    expect(vista.items.map((i) => [i.fecha_original, i.fecha_efectiva, i.situacion, i.pospuesta])).toEqual([
      ["2026-11-09", "2026-11-09", "sin_resolver", false],
      ["2026-11-10", "2026-11-12", "pendiente", true],
      ["2026-11-03", "2026-11-13", "pendiente", true],
      ["2026-11-17", "2026-11-17", "pendiente", false],
    ]);
    for (const i of vista.items) expect(i).toMatchObject({ serie_id: s.id, a_cargo: aCargoDe([p.id, "Elena Calendario"]) });
  });

  it("?usuario= y ?equipo= con las mismas reglas de alcance que Hoy", async () => {
    const s = await crearSerie(c.miembro2, lunesYMartes("Del miembro dos"));
    const rango = "?desde=2026-11-16&hasta=2026-11-17";
    const deUsuario = await calendario(c.jefe2, `${rango}&usuario=${c.miembro2.id}`);
    expect(deUsuario.items.filter((i) => i.serie_id === s.id).map((i) => i.fecha_original))
      .toEqual(["2026-11-16", "2026-11-17"]);
    expect(deUsuario.items.every((i) => i.puede_resolver === false)).toBe(true);
    const deEquipo = await calendario(c.admin, `${rango}&equipo=${c.equipo2}`);
    expect(deEquipo.items.some((i) => i.serie_id === s.id)).toBe(true);
    for (const [quien, consulta] of [
      [c.jefe1, `${rango}&usuario=${c.miembro2.id}`],
      [c.jefe1, `${rango}&equipo=${c.equipo2}`],
      [c.miembro2, `${rango}&equipo=${c.equipo2}`],
    ] as const) {
      const r = await como(quien, "GET", `/api/calendario${consulta}`);
      expect([r.status, (await errorDe(r)).codigo], consulta).toEqual([404, "no_encontrado"]);
    }
  });

  it("una persona que cambia de equipo deja de salir en ?equipo= del anterior en la siguiente petición", async () => {
    const equipoA = sembrarEquipo("Equipo A");
    const equipoB = sembrarEquipo("Equipo B");
    const [jefeA, jefeB, viajera] = await personas([
      { rol: "jefe", nombre: "Jefa A", equipoId: equipoA },
      { rol: "jefe", nombre: "Jefe B", equipoId: equipoB },
      { nombre: "Viajera", equipoId: equipoA },
    ]);
    const s = await crearSerie(viajera, lunesYMartes("De la viajera"));
    const rango = "?desde=2026-11-16&hasta=2026-11-16";
    const ids = async (quien: SesionSembrada, equipo: number) =>
      (await calendario(quien, `${rango}&equipo=${equipo}`)).items.map((i) => i.serie_id);
    expect(await ids(jefeA, equipoA)).toEqual([s.id]);
    expect(await ids(jefeB, equipoB)).toEqual([]);
    const cambio = await como(c.admin, "PATCH", `/api/usuarios/${viajera.id}`, { equipo_id: equipoB });
    expect(cambio.status).toBe(200);
    expect(await ids(jefeA, equipoA)).toEqual([]);
    expect(await ids(jefeB, equipoB)).toEqual([s.id]);
    // El jefe anterior ya no la alcanza por persona; el nuevo sí.
    const r = await como(jefeA, "GET", `/api/calendario${rango}&usuario=${viajera.id}`);
    expect(r.status).toBe(404);
    expect((await calendario(jefeB, `${rango}&usuario=${viajera.id}`)).items.map((i) => i.serie_id)).toEqual([s.id]);
  }, LENTA);

  it("una cuenta desactivada deja de salir en ?equipo=", async () => {
    const equipo = sembrarEquipo("Equipo con baja");
    const [jefe, baja] = await personas([
      { rol: "jefe", nombre: "Jefa con baja", equipoId: equipo },
      { nombre: "Baja", equipoId: equipo },
    ]);
    const s = await crearSerie(baja, lunesYMartes("De la baja"));
    const consulta = `?desde=2026-11-16&hasta=2026-11-16&equipo=${equipo}`;
    expect((await calendario(jefe, consulta)).items.map((i) => i.serie_id)).toEqual([s.id]);
    sql(`UPDATE usuarios SET activo = 0 WHERE id = ${lit(baja.id)}`);
    expect((await calendario(jefe, consulta)).items).toEqual([]);
  });
});
