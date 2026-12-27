// `GET /api/reporte` (Tarea 8 de la fase 3). "Hoy" es el martes 2026-11-10 a las 12:00 en
// Hermosillo (`AHORA`).
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { sembrarOcurrencia } from "./semillas";
import { type Cuadrilla, como, crearSerie, cuadrilla, errorDe } from "./actividades";

const LENTA = 60_000;

interface Encabezado { de_quien: string; desde: string; hasta: string; filtros: string[]; generado: string }

interface Reporte {
  encabezado: Encabezado;
  estadisticas: { desde: string; hasta: string; total: { esperadas: number; completadas: number; porcentaje: number | null }; [clave: string]: unknown };
  filas: { serie_id: number; fecha_efectiva: string; situacion: string; [clave: string]: unknown }[];
}

/** Claves exactas de una `FilaSeguimiento` (las mismas de la búsqueda). */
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

async function reporte(quien: Cuadrilla["miembro1"], consulta: string): Promise<Reporte> {
  const r = await como(quien, "GET", `/api/reporte${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

/** Serie diaria de `desde` a `hasta`. */
function diaria(titulo: string, desde: string, hasta: string, extra: Record<string, unknown> = {}) {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: desde, fecha_fin: hasta, ...extra };
}

describe("GET /api/reporte", () => {
  it("reporte_trae_encabezado_estadisticas_y_filas", async () => {
    const s = await crearSerie(c.miembro1, diaria("Revisión de agosto", "2026-08-03", "2026-08-05"));
    await crearSerie(c.miembro1, diaria("Otra de agosto", "2026-08-03", "2026-08-05"));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-08-04", estado: "completada",
      completadaEn: "2026-08-04T18:00:00Z", completadaPor: c.miembro1.id,
    });
    // Diaria de agosto, sin arrastre: lo que quedó sin hacer está sin resolver, no atrasado.
    const r = await reporte(c.miembro1, "?desde=2026-08-03&hasta=2026-08-05&texto=%20Revisi%C3%B3n%20&estado=sin_resolver");
    expect(r.encabezado).toEqual({
      de_quien: "Mis actividades",
      desde: "2026-08-03",
      hasta: "2026-08-05",
      filtros: ["Texto: Revisión", "Estado: sin resolver"],
      // `AHORA` en Hermosillo.
      generado: "10/11/2026 12:00",
    });
    // Las filas siguen los filtros, en orden cronológico.
    expect(r.filas.map((f) => [f.serie_id, f.fecha_efectiva, f.situacion])).toEqual([
      [s.id, "2026-08-03", "sin_resolver"],
      [s.id, "2026-08-05", "sin_resolver"],
    ]);
    const atrasadas = await reporte(c.miembro1, "?desde=2026-08-03&hasta=2026-08-05&texto=revision&estado=atrasada");
    expect(atrasadas.filas).toEqual([]);
    // Las estadísticas solo usan periodo, alcance y categoría: cuentan las dos series.
    expect(r.estadisticas).toMatchObject({ desde: "2026-08-03", hasta: "2026-08-05" });
    expect([r.estadisticas.total.esperadas, r.estadisticas.total.completadas]).toEqual([6, 1]);
  });

  it("de_quien_dice_la_persona_o_el_equipo", async () => {
    const deUno = await reporte(c.jefe1, `?desde=2026-08-03&hasta=2026-08-05&usuario=${c.miembro1.id}`);
    expect([deUno.encabezado.de_quien, deUno.encabezado.filtros, deUno.filas.length]).toEqual(["Beto Miembro Uno", [], 6]);
    const propio = await reporte(c.jefe1, `?desde=2026-08-03&hasta=2026-08-05&usuario=${c.jefe1.id}`);
    expect([propio.encabezado.de_quien, propio.filas]).toEqual(["Mis actividades", []]);
    const equipo = await reporte(c.jefe1, `?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo1}&categoria=ninguna`);
    expect([equipo.encabezado.de_quien, equipo.encabezado.filtros, equipo.filas.length])
      .toEqual(["Equipo uno", ["Categoría: Sin categoría"], 6]);
    const admin = await reporte(c.admin, `?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo2}`);
    expect([admin.encabezado.de_quien, admin.filas]).toEqual(["Equipo dos", []]);
  });

  it("reporte_de_otro_equipo_404", async () => {
    const r = await como(c.jefe1, "GET", `/api/reporte?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo2}`);
    expect([r.status, (await errorDe(r)).codigo]).toEqual([404, "no_encontrado"]);
    const ajena = await como(c.miembro1, "GET", `/api/reporte?desde=2026-08-03&hasta=2026-08-05&usuario=${c.jefe1.id}`);
    expect([ajena.status, (await errorDe(ajena)).codigo]).toEqual([404, "no_encontrado"]);
    const miembro = await como(c.miembro1, "GET", `/api/reporte?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo1}`);
    expect([miembro.status, (await errorDe(miembro)).codigo]).toEqual([404, "no_encontrado"]);
  });

  it("reporte_rango_de_367_dias_422", async () => {
    // Los filtros se validan antes que el alcance: aun con un equipo ajeno es 422.
    const r = await como(c.jefe1, "GET", `/api/reporte?desde=2026-01-01&hasta=2027-01-02&equipo=${c.equipo2}`);
    expect([r.status, (await errorDe(r)).campo]).toEqual([422, "hasta"]);
    const estado = await como(c.miembro1, "GET", "/api/reporte?desde=2026-08-03&hasta=2026-08-05&estado=hecha");
    expect([estado.status, (await errorDe(estado)).campo]).toEqual([422, "estado"]);
  });

  it("respuesta_tiene_claves_exactas", async () => {
    const r = await reporte(c.miembro1, "?desde=2026-08-03&hasta=2026-08-05");
    expect(Object.keys(r).sort()).toEqual(["encabezado", "estadisticas", "filas"]);
    expect(Object.keys(r.encabezado).sort()).toEqual(["de_quien", "desde", "filtros", "generado", "hasta"]);
    expect(Object.keys(r.estadisticas).sort()).toEqual([
      "desde", "hasta", "hoy", "por_categoria", "por_mes", "por_persona", "por_semana", "rachas", "total",
    ]);
    expect(r.filas.length).toBeGreaterThan(0);
    for (const fila of r.filas) expect(Object.keys(fila).sort()).toEqual(CLAVES_FILA);
  });
});

const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe("GET /api/reportes/xlsx", () => {
  it("xlsx_responde_binario_con_nombre", async () => {
    await crearSerie(c.miembro1, diaria("Revisión de septiembre", "2026-09-01", "2026-09-03"));
    const r = await como(c.miembro1, "GET", "/api/reportes/xlsx?desde=2026-09-01&hasta=2026-09-03");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe(TIPO_XLSX);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="kairos-2026-09-01-a-2026-09-03.xlsx"');
    // El libro lleva datos de las personas: ni el navegador ni un proxy lo guardan.
    expect(r.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await r.arrayBuffer());
    // Un .xlsx es un zip: empieza con "PK".
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe("PK");
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("xlsx_sin_filas_tambien_se_genera", async () => {
    const r = await como(c.jefe1, "GET", `/api/reportes/xlsx?desde=2026-02-03&hasta=2026-02-05&usuario=${c.jefe1.id}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="kairos-2026-02-03-a-2026-02-05.xlsx"');
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe("PK");
  });

  it("xlsx_de_otro_equipo_404_en_json", async () => {
    const r = await como(c.jefe1, "GET", `/api/reportes/xlsx?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo2}`);
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.headers.get("content-disposition")).toBeNull();
    expect((await errorDe(r)).codigo).toBe("no_encontrado");
  });

  it("xlsx_rango_invalido_422_en_json", async () => {
    const r = await como(c.miembro1, "GET", "/api/reportes/xlsx?desde=2026-01-01&hasta=2027-01-02");
    expect(r.status).toBe(422);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.headers.get("content-disposition")).toBeNull();
    expect((await errorDe(r)).campo).toBe("hasta");
  });
});

/** La última entrada `reporte.exportar` de la cuenta, con el detalle ya leído; `undefined` si no hay. */
function ultimaExportacion(usuarioId: number): Record<string, unknown> | undefined {
  const [fila] = sql(
    `SELECT detalle FROM auditoria WHERE usuario_id = ${lit(usuarioId)} AND accion = 'reporte.exportar' ORDER BY id DESC LIMIT 1`,
  );
  return fila ? JSON.parse(String(fila.detalle)) : undefined;
}

const exportaciones = (usuarioId: number) =>
  Number(sql(`SELECT COUNT(*) AS n FROM auditoria WHERE usuario_id = ${lit(usuarioId)} AND accion = 'reporte.exportar'`)[0].n);

describe("bitácora de las exportaciones", () => {
  it("el_xlsx_queda_anotado_con_formato_periodo_y_filas", async () => {
    await crearSerie(c.miembro2, diaria("Revisión de octubre", "2026-10-05", "2026-10-07"));
    const r = await como(c.miembro2, "GET", "/api/reportes/xlsx?desde=2026-10-05&hasta=2026-10-07");
    expect(r.status).toBe(200);
    expect(ultimaExportacion(c.miembro2.id)).toEqual({
      formato: "xlsx", de_quien: "Mis actividades", desde: "2026-10-05", hasta: "2026-10-07", filtros: [], filas: 3,
    });
  });

  it("el_reporte_para_el_pdf_queda_anotado_como_pdf", async () => {
    await reporte(c.jefe1, `?desde=2026-10-12&hasta=2026-10-14&equipo=${c.equipo1}`);
    expect(ultimaExportacion(c.jefe1.id)).toMatchObject({ formato: "pdf", desde: "2026-10-12", hasta: "2026-10-14" });
  });

  it("una_exportacion_rechazada_no_se_anota", async () => {
    const antes = exportaciones(c.jefe1.id);
    const r = await como(c.jefe1, "GET", `/api/reportes/xlsx?desde=2026-08-03&hasta=2026-08-05&equipo=${c.equipo2}`);
    expect(r.status).toBe(404);
    expect(exportaciones(c.jefe1.id)).toBe(antes);
  });
});
