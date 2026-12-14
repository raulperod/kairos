import { describe, expect, it } from "vitest";
import { simularApi } from "../pruebas/api";
import { bitacora } from "./auditoria";
import { buscar, descargarXlsx, estadisticas, reporte } from "./seguimiento";

const VACIA = { desde: "2026-11-01", hasta: "2026-11-10", hoy: "2026-11-10", total: 0, truncada: false, filas: [] };

describe("seguimiento", () => {
  it("buscar manda periodo, filtros y alcance; omite el texto vacío", async () => {
    const { llamadas } = simularApi({
      "GET /api/busqueda?desde=2026-11-01&hasta=2026-11-10&texto=revisi%C3%B3n+de&categoria=4&estado=tarde&equipo=2": { estado: 200, cuerpo: VACIA },
      "GET /api/busqueda?desde=2026-11-01&hasta=2026-11-10&categoria=ninguna&usuario=9": { estado: 200, cuerpo: VACIA },
      "GET /api/busqueda?desde=2026-11-01&hasta=2026-11-10": { estado: 200, cuerpo: VACIA },
    });
    await expect(
      buscar({ desde: "2026-11-01", hasta: "2026-11-10", texto: "revisión de", categoria: 4, estado: "tarde" }, { tipo: "equipo", id: 2 }),
    ).resolves.toEqual(VACIA);
    await buscar({ desde: "2026-11-01", hasta: "2026-11-10", texto: "  ", categoria: "ninguna" }, { tipo: "persona", id: 9 });
    await buscar({ desde: "2026-11-01", hasta: "2026-11-10" });
    expect(llamadas.map((l) => l.metodo)).toEqual(["GET", "GET", "GET"]);
  });

  it("estadisticas manda solo periodo, categoría y alcance (la API no usa texto ni estado)", async () => {
    const { llamadas } = simularApi({ "GET /api/estadisticas?desde=2026-11-01&hasta=2026-11-10&categoria=4&usuario=9": { estado: 200, cuerpo: {} } });
    await estadisticas({ desde: "2026-11-01", hasta: "2026-11-10", texto: "x", categoria: 4, estado: "pendiente" }, { tipo: "persona", id: 9 });
    expect(llamadas[0].ruta).toBe("/api/estadisticas?desde=2026-11-01&hasta=2026-11-10&categoria=4&usuario=9");
  });

  it("reporte y descargarXlsx usan los mismos parámetros que buscar", async () => {
    const consulta = "desde=2026-09-01&hasta=2026-09-03&texto=a&estado=omitida&equipo=1";
    simularApi({
      [`GET /api/reporte?${consulta}`]: { estado: 200, cuerpo: { encabezado: {}, estadisticas: {}, filas: [] } },
      [`GET /api/reportes/xlsx?${consulta}`]: {
        estado: 200,
        texto: "PK",
        tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        encabezados: { "Content-Disposition": 'attachment; filename="kairos-2026-09-01-a-2026-09-03.xlsx"' },
      },
    });
    const filtros = { desde: "2026-09-01", hasta: "2026-09-03", texto: "a", estado: "omitida" as const };
    await expect(reporte(filtros, { tipo: "equipo", id: 1 })).resolves.toEqual({ encabezado: {}, estadisticas: {}, filas: [] });
    expect((await descargarXlsx(filtros, { tipo: "equipo", id: 1 })).nombre).toBe("kairos-2026-09-01-a-2026-09-03.xlsx");
  });
});

describe("auditoria", () => {
  it("bitacora manda periodo, persona, grupo y la página anterior", async () => {
    const pagina = { entradas: [], siguiente: null };
    const { llamadas } = simularApi({
      "GET /api/auditoria?desde=2026-11-04&hasta=2026-11-10&usuario=3&grupo=sesiones&antes=120": { estado: 200, cuerpo: pagina },
      "GET /api/auditoria?desde=2026-11-04&hasta=2026-11-10": { estado: 200, cuerpo: pagina },
    });
    await expect(bitacora({ desde: "2026-11-04", hasta: "2026-11-10", usuario: 3, grupo: "sesiones", antes: 120 })).resolves.toEqual(pagina);
    await bitacora({ desde: "2026-11-04", hasta: "2026-11-10" });
    expect(llamadas).toHaveLength(2);
  });
});
