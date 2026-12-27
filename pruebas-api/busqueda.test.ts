// `GET /api/busqueda` (Tarea 7 de la fase 3). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { sembrarOcurrencia } from "./semillas";
import {
  type ACargo,
  type Cuadrilla,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  idsACargo,
} from "./actividades";

const LENTA = 60_000;

interface FilaSeguimiento {
  serie_id: number;
  titulo: string;
  fecha_original: string;
  fecha_efectiva: string;
  situacion: string;
  a_cargo: ACargo;
  equipo_nombre: string | null;
  completada_el: string | null;
  completada_hora: string | null;
  completada_por: { id: number; nombre: string } | null;
  serie_eliminada: boolean;
  [clave: string]: unknown;
}

interface Busqueda {
  desde: string;
  hasta: string;
  hoy: string;
  total: number;
  truncada: boolean;
  filas: FilaSeguimiento[];
}

/** Claves exactas de una `FilaSeguimiento`. */
const CLAVES_FILA = [
  "a_tiempo", "categoria", "comentario", "completada_el", "completada_hora",
  "completada_por", "equipo_nombre", "fecha_efectiva", "fecha_original", "hora", "motivo",
  "pospuesta", "prioridad", "a_cargo", "serie_eliminada", "serie_id",
  "situacion", "titulo", "vence", "plazo_dias", "cubre_a", "cubierta_por_nombre", "cubierta_por_mi",
  "movida_por",
].sort();

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

async function buscar(quien: Cuadrilla["miembro1"], consulta: string): Promise<Busqueda> {
  const r = await como(quien, "GET", `/api/busqueda${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

/** Serie diaria desde el lunes 2 de noviembre. */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-02", ...extra };
}

describe("GET /api/busqueda", () => {
  it("miembro_busca_lo_suyo_por_texto_sin_acentos", async () => {
    const s = await crearSerie(c.miembro1, diaria("Revisión de bitácora"));
    await crearSerie(c.miembro1, diaria("Otra cosa"));
    const b = await buscar(c.miembro1, "?desde=2026-11-09&hasta=2026-11-10&texto=REVISION%20de");
    expect(b).toMatchObject({ desde: "2026-11-09", hasta: "2026-11-10", hoy: "2026-11-10", total: 2, truncada: false });
    // Lo más reciente primero.
    expect(b.filas.map((f) => [f.serie_id, f.fecha_efectiva])).toEqual([
      [s.id, "2026-11-10"],
      [s.id, "2026-11-09"],
    ]);
    expect(b.filas.every((f) => idsACargo(f.a_cargo).includes(c.miembro1.id))).toBe(true);
  });

  it("jefe_busca_en_su_equipo_y_ve_responsable_y_equipo", async () => {
    const s = await crearSerie(c.miembro1, diaria("Inventario del jefe"));
    const b = await buscar(c.jefe1, `?desde=2026-11-10&hasta=2026-11-10&equipo=${c.equipo1}&texto=inventario`);
    expect(b.filas.map((f) => [f.serie_id, f.a_cargo, f.equipo_nombre])).toEqual([
      [s.id, aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), "Equipo uno"],
    ]);
    const deUsuario = await buscar(c.jefe1, `?desde=2026-11-10&hasta=2026-11-10&usuario=${c.miembro1.id}&texto=inventario`);
    expect(deUsuario.filas.map((f) => f.serie_id)).toEqual([s.id]);
  });

  it("jefe_no_busca_otro_equipo_404", async () => {
    const r = await como(c.jefe1, "GET", `/api/busqueda?desde=2026-11-10&hasta=2026-11-10&equipo=${c.equipo2}`);
    expect([r.status, (await errorDe(r)).codigo]).toEqual([404, "no_encontrado"]);
  });

  it("miembro_con_usuario_ajeno_404", async () => {
    const r = await como(c.miembro1, "GET", `/api/busqueda?desde=2026-11-10&hasta=2026-11-10&usuario=${c.jefe1.id}`);
    expect([r.status, (await errorDe(r)).codigo]).toEqual([404, "no_encontrado"]);
  });

  it("rango_de_367_dias_422_en_hasta", async () => {
    // Los filtros se validan antes que el alcance: aun con un equipo ajeno es 422.
    const r = await como(c.jefe1, "GET", `/api/busqueda?desde=2026-01-01&hasta=2027-01-02&equipo=${c.equipo2}`);
    expect([r.status, (await errorDe(r)).campo]).toEqual([422, "hasta"]);
    const estado = await como(c.miembro1, "GET", "/api/busqueda?desde=2026-11-01&hasta=2026-11-02&estado=hecha");
    expect([estado.status, (await errorDe(estado)).campo]).toEqual([422, "estado"]);
    const justo = await buscar(c.miembro1, "?desde=2026-01-01&hasta=2027-01-01&texto=nada%20coincide%20con%20esto");
    expect(justo).toMatchObject({ desde: "2026-01-01", hasta: "2027-01-01", total: 0, filas: [] });
  });

  it("completada_trae_quien_la_completo", async () => {
    const s = await crearSerie(c.jefe1, diaria("Completada por otro", { responsable_id: c.miembro1.id }));
    // 05:30 UTC del 6 son las 22:30 del 5 en Hermosillo; la completó la jefa.
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-05", estado: "completada",
      completadaEn: "2026-11-06T05:30:00Z", completadaPor: c.jefe1.id, comentario: "Listo",
    });
    const b = await buscar(c.miembro1, "?desde=2026-11-05&hasta=2026-11-06&texto=completada%20por%20otro");
    const [otra, hecha] = b.filas;
    expect([hecha.fecha_original, hecha.situacion, hecha.completada_el, hecha.completada_hora, hecha.completada_por])
      .toEqual(["2026-11-05", "completada", "2026-11-05", "22:30", { id: c.jefe1.id, nombre: "Ana Jefa Uno" }]);
    // Diaria sin arrastre: lo pasado sin hacer ya no pide atención.
    expect([otra.fecha_original, otra.situacion, otra.completada_por]).toEqual(["2026-11-06", "sin_resolver", null]);
  });

  it("estado_atrasada_y_sin_resolver_siguen_la_racha", async () => {
    // Lunes que arrastra desde el 5 de octubre con el 19 completado: la racha (lo que "Hoy"
    // cuenta) es 26 de octubre, 2 y 9 de noviembre; el 5 y el 12 de octubre quedan sin resolver.
    const s = await crearSerie(c.miembro1, {
      titulo: "Racha de los lunes", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1,
      fecha_inicio: "2026-10-05",
    });
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-10-19", estado: "completada",
      completadaEn: "2026-10-19T18:00:00Z", completadaPor: c.miembro1.id,
    });
    const por = async (estado: string) =>
      (await buscar(c.miembro1, `?desde=2026-10-01&hasta=2026-11-16&texto=racha%20de%20los%20lunes&estado=${estado}`))
        .filas.map((f) => [f.fecha_original, f.situacion]);
    expect(await por("atrasada")).toEqual([
      ["2026-11-09", "atrasada"], ["2026-11-02", "atrasada"], ["2026-10-26", "atrasada"],
    ]);
    expect(await por("sin_resolver")).toEqual([["2026-10-12", "sin_resolver"], ["2026-10-05", "sin_resolver"]]);
    expect(await por("pendiente")).toEqual([["2026-11-16", "pendiente"]]);
  }, LENTA);

  it("estado_a_tiempo_y_atrasada_se_miden_contra_vence", async () => {
    // Única del viernes 6 con 3 días (vence el 8), completada el sábado 7; única de ayer con 3
    // días (vence mañana), sin resolver.
    const hecha = await crearSerie(c.miembro1, {
      titulo: "Plazo de seguimiento hecha", regla_tipo: "unica", fecha_inicio: "2026-11-06", plazo_dias: 3,
    });
    sembrarOcurrencia({
      serieId: hecha.id, fechaOriginal: "2026-11-06", estado: "completada",
      completadaEn: "2026-11-07T18:00:00Z", completadaPor: c.miembro1.id,
    });
    const viva = await crearSerie(c.miembro1, {
      titulo: "Plazo de seguimiento viva", regla_tipo: "unica", fecha_inicio: "2026-11-09", plazo_dias: 3,
    });
    const por = async (estado: string) =>
      (await buscar(c.miembro1, `?desde=2026-11-01&hasta=2026-11-10&texto=plazo%20de%20seguimiento&estado=${estado}`))
        .filas.map((f) => [f.serie_id, f.fecha_efectiva, f.vence, f.plazo_dias, f.situacion]);
    expect(await por("a_tiempo")).toEqual([[hecha.id, "2026-11-06", "2026-11-08", 3, "completada"]]);
    expect(await por("atrasada")).toEqual([]);
    expect(await por("pendiente")).toEqual([[viva.id, "2026-11-09", "2026-11-11", 3, "pendiente"]]);
    // El historial del detalle también: a tiempo, con su vencimiento.
    const r = await como(c.miembro1, "GET", `/api/series/${hecha.id}`);
    expect(r.status).toBe(200);
    const { historial } = await r.json();
    expect(historial).toMatchObject([
      { fecha_original: "2026-11-06", vence: "2026-11-08", plazo_dias: 3, situacion: "completada", a_tiempo: true },
    ]);
  });

  it("serie_eliminada_solo_historial", async () => {
    const s = await crearSerie(c.miembro1, diaria("Eliminada con historia"));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-03", estado: "completada",
      completadaEn: "2026-11-03T18:00:00Z", completadaPor: c.miembro1.id,
    });
    sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-11-04", estado: "omitida", motivo: "Feriado" });
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z', fecha_fin = '2026-11-10' WHERE id = ${lit(s.id)}`);
    const b = await buscar(c.miembro1, "?desde=2026-11-02&hasta=2026-11-10&texto=eliminada%20con%20historia");
    expect(b.filas.map((f) => [f.fecha_original, f.situacion, f.serie_eliminada])).toEqual([
      ["2026-11-04", "omitida", true],
      ["2026-11-03", "completada", true],
    ]);
  });

  it("respuesta_tiene_claves_exactas", async () => {
    await crearSerie(c.miembro1, diaria("Claves exactas"));
    const r = await como(c.miembro1, "GET", "/api/busqueda?desde=2026-11-10&hasta=2026-11-10&texto=claves%20exactas");
    expect(r.status).toBe(200);
    const b: Busqueda = await r.json();
    expect(Object.keys(b).sort()).toEqual(["desde", "filas", "hasta", "hoy", "total", "truncada"]);
    expect(b.filas).toHaveLength(1);
    for (const fila of b.filas) expect(Object.keys(fila).sort()).toEqual(CLAVES_FILA);
  });
});
