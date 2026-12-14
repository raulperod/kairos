import { describe, expect, it } from "vitest";
import { detalleSerie, FECHA, HOY_VACIO, item, serieDetalle, vistaCalendario } from "../pruebas/actividades";
import { simularApi } from "../pruebas/api";
import {
  calendario,
  cerrarPausa,
  cortarSerie,
  detalle,
  editarSerie,
  eliminarSerie,
  fechaHoyConocida,
  hoy,
  marcarSubtarea,
  pausar,
  quitarPausa,
  resolverOcurrencia,
} from "./actividades";
import { categorias, crearCategoria, editarCategoria, eliminarCategoria } from "./categorias";
import { personas } from "./personas";

describe("cliente de actividades", () => {
  it("hoy() lleva el alcance como parámetro de consulta y recuerda la fecha del servidor", async () => {
    const { llamadas } = simularApi({
      "GET /api/hoy": HOY_VACIO,
      "GET /api/hoy?usuario=9": HOY_VACIO,
      "GET /api/hoy?equipo=1": HOY_VACIO,
    });
    await hoy();
    await hoy({ tipo: "yo" });
    await hoy({ tipo: "persona", id: 9 });
    await hoy({ tipo: "equipo", id: 1 });
    expect(llamadas.map((l) => l.ruta)).toEqual(["/api/hoy", "/api/hoy", "/api/hoy?usuario=9", "/api/hoy?equipo=1"]);
    expect(fechaHoyConocida()).toBe(FECHA);
  });

  it("calendario() pide el rango y el alcance", async () => {
    const { llamadas } = simularApi({
      "GET /api/calendario?desde=2026-11-01&hasta=2026-11-30": vistaCalendario([item()]),
      "GET /api/calendario?desde=2026-11-01&hasta=2026-11-30&equipo=1": vistaCalendario(),
    });
    expect((await calendario("2026-11-01", "2026-11-30")).items).toHaveLength(1);
    await calendario("2026-11-01", "2026-11-30", { tipo: "equipo", id: 1 });
    expect(llamadas).toHaveLength(2);
  });

  it("detalle() pide la serie, con la fecha de la ocurrencia si se da", async () => {
    const { llamadas } = simularApi({
      "GET /api/series/4": { estado: 200, cuerpo: detalleSerie() },
      "GET /api/series/4?fecha=2026-11-10": { estado: 200, cuerpo: detalleSerie({ ocurrencia: item() }) },
    });
    expect((await detalle(4)).ocurrencia).toBeNull();
    expect((await detalle(4, FECHA)).ocurrencia).toEqual(item());
    expect(llamadas).toHaveLength(2);
  });

  it("resolverOcurrencia() manda las acciones nuevas tal cual y marcarSubtarea() la marca con la versión", async () => {
    const { llamadas } = simularApi({
      "PUT /api/series/1/ocurrencias/2026-11-10": { estado: 200, cuerpo: item({ version: 1, situacion: "omitida", motivo: "Feriado" }) },
      "PUT /api/series/1/ocurrencias/2026-11-10/subtareas/3": { estado: 200, cuerpo: item({ version: 2 }) },
    });
    await resolverOcurrencia(item(), { accion: "omitir", motivo: "Feriado", version: 0 });
    await marcarSubtarea(item({ version: 1 }), 3, true);
    expect(llamadas.map((l) => l.cuerpo)).toEqual([
      { accion: "omitir", motivo: "Feriado", version: 0 },
      { hecha: true, version: 1 },
    ]);
  });

  it("editar, cortar y eliminar la serie", async () => {
    const editada = { ...serieDetalle({ titulo: "Nuevo" }), subtareas: [] };
    const { llamadas } = simularApi({
      "PATCH /api/series/1": { estado: 200, cuerpo: editada },
      "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...editada, id: 2 } },
      "DELETE /api/series/1": { estado: 200, cuerpo: { ok: true, resultado: "terminada" } },
      "DELETE /api/series/2?definitivo=1": { estado: 200, cuerpo: { ok: true, resultado: "borrada" } },
    });
    expect((await editarSerie(1, { titulo: "Nuevo", categoria_id: null })).titulo).toBe("Nuevo");
    expect((await cortarSerie(1, { desde: "2026-11-12", hora: "09:30" })).id).toBe(2);
    expect(await eliminarSerie(1)).toEqual({ ok: true, resultado: "terminada" });
    expect(await eliminarSerie(2, true)).toEqual({ ok: true, resultado: "borrada" });
    expect(llamadas.map((l) => l.cuerpo)).toEqual([{ titulo: "Nuevo", categoria_id: null }, { desde: "2026-11-12", hora: "09:30" }, undefined, undefined]);
  });

  it("pausar, cerrar y quitar una pausa", async () => {
    const { llamadas } = simularApi({
      "POST /api/series/1/pausas": { estado: 201, cuerpo: { id: 5, desde: "2026-11-12", hasta: null } },
      "PATCH /api/series/1/pausas/5": { estado: 200, cuerpo: { id: 5, desde: "2026-11-12", hasta: "2026-11-20", quitada: false } },
      "DELETE /api/series/1/pausas/5": { estado: 200, cuerpo: { ok: true } },
    });
    expect(await pausar(1, "2026-11-12")).toEqual({ id: 5, desde: "2026-11-12", hasta: null });
    expect((await cerrarPausa(1, 5, "2026-11-20")).quitada).toBe(false);
    await expect(quitarPausa(1, 5)).resolves.toBeUndefined();
    expect(llamadas.map((l) => l.cuerpo)).toEqual([{ desde: "2026-11-12" }, { hasta: "2026-11-20" }, undefined]);
  });
});

describe("cliente de personas y categorías", () => {
  it("personas() y las categorías de un equipo", async () => {
    const verde = { id: 3, equipo_id: 1, nombre: "Finanzas", color: "verde" as const };
    const { llamadas } = simularApi({
      "GET /api/personas": { estado: 200, cuerpo: [{ id: 7, nombre: "Ana López", equipo_id: 1, equipo_nombre: "Operaciones" }] },
      "GET /api/categorias": { estado: 200, cuerpo: [verde] },
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [verde] },
      "POST /api/categorias": { estado: 201, cuerpo: verde },
      "PATCH /api/categorias/3": { estado: 200, cuerpo: { ...verde, color: "ocre" } },
      "DELETE /api/categorias/3": { estado: 200, cuerpo: { ok: true } },
    });
    expect((await personas())[0].equipo_nombre).toBe("Operaciones");
    expect(await categorias()).toEqual([verde]);
    expect(await categorias(1)).toEqual([verde]);
    expect(await crearCategoria({ nombre: "Finanzas", color: "verde", equipo_id: 1 })).toEqual(verde);
    expect((await editarCategoria(3, { color: "ocre" })).color).toBe("ocre");
    await expect(eliminarCategoria(3)).resolves.toBeUndefined();
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toHaveLength(6);
    expect(llamadas[3].cuerpo).toEqual({ nombre: "Finanzas", color: "verde", equipo_id: 1 });
  });
});
