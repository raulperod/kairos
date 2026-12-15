// Las cuatro herramientas de subtareas: lo que mandan a Kairos y los mensajes de error.
import { describe, expect, it } from "vitest";
import { AMBOS, entornoDePrueba, llamar } from "../../test/entorno";
import { HERRAMIENTAS_ESCRITURA } from "./escritura";

function esquema(nombre: string) {
  const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === nombre);
  if (!h) throw new Error(`sin ${nombre}`);
  return h.entrada;
}

const NO_EXISTE = { error: { codigo: "no_encontrado", mensaje: "No" } };
const ITEM = {
  serie_id: 41, titulo: "Nueva", hora: null, prioridad: "media", fecha_original: "2026-11-10",
  fecha_efectiva: "2026-11-10", situacion: "pendiente", categoria: null, version: 2,
  subtareas: [{ id: 7, titulo: "Uno", hecha: false }, { id: 8, titulo: "Dos", hecha: true }],
};
const MENSAJE_SUBTAREA = "Esa subtarea no existe (o no la puedes ver); vuelve a leer detalle_pendiente";
const MENSAJE_MARCADO = "Esa subtarea no existe o la actividad no tiene ese día; vuelve a leer detalle_pendiente";

describe("agregar_subtareas", () => {
  const respuesta = (omitidas: number) => () =>
    Response.json({
      agregadas: [{ id: 7, titulo: "Uno", orden: 1 }, { id: 8, titulo: "Dos", orden: 2 }],
      omitidas,
      subtareas: [{ id: 7, titulo: "Uno", orden: 1 }, { id: 8, titulo: "Dos", orden: 2 }, { id: 9, titulo: "Tres", orden: 3 }],
    });

  it("llama POST con los títulos y devuelve ids, total y sin aviso", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({ "POST /api/series/41/subtareas": respuesta(0) });
    const r = await llamar(env, AMBOS, "agregar_subtareas", { actividad_id: 41, titulos: ["Uno", "Dos"] });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["POST /api/series/41/subtareas"]);
    expect(cuerpos[0]).toEqual({ titulos: ["Uno", "Dos"] });
    expect(r.datos).toEqual({
      actividad_id: 41,
      agregadas: [{ subtarea_id: 7, titulo: "Uno" }, { subtarea_id: 8, titulo: "Dos" }],
      total: 3,
    });
  });

  it("con omitidas avisa cuántas no cupieron", async () => {
    const { env } = entornoDePrueba({ "POST /api/series/41/subtareas": respuesta(2) });
    const r = await llamar(env, AMBOS, "agregar_subtareas", { actividad_id: 41, titulos: ["Uno", "Dos"] });
    expect(r.datos.aviso).toBe("No cupieron 2: el máximo es 20 por actividad");
  });

  it("rechaza 0 y 21 títulos, títulos vacíos y campos desconocidos", () => {
    const e = esquema("agregar_subtareas");
    const titulos = (n: number) => Array.from({ length: n }, (_, i) => `P${i}`);
    expect(e.safeParse({ actividad_id: 1, titulos: titulos(20) }).success).toBe(true);
    expect(e.safeParse({ actividad_id: 1, titulos: [] }).success).toBe(false);
    expect(e.safeParse({ actividad_id: 1, titulos: titulos(21) }).success).toBe(false);
    expect(e.safeParse({ actividad_id: 1, titulos: [""] }).success).toBe(false);
    expect(e.safeParse({ actividad_id: 1, titulos: ["a"], orden: 1 }).success).toBe(false);
  });

  it("404 da el mensaje de actividad", async () => {
    const { env } = entornoDePrueba({ "POST /api/series/41/subtareas": () => Response.json(NO_EXISTE, { status: 404 }) });
    const r = await llamar(env, AMBOS, "agregar_subtareas", { actividad_id: 41, titulos: ["a"] });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esa actividad no existe");
  });
});

describe("editar_subtarea", () => {
  const renombrar = () => Response.json({ id: 7, serie_id: 41, titulo: "Nuevo", orden: 1 });
  const marcar = () => Response.json(ITEM);

  it("sin titulo ni completada: «Indica titulo o completada», sin llamar a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    for (const args of [{ subtarea_id: 7 }, { subtarea_id: 7, fecha: "2026-11-10" }]) {
      const r = await llamar(env, AMBOS, "editar_subtarea", args);
      expect(r.esError).toBe(true);
      expect(r.texto).toBe("Indica titulo o completada");
    }
    expect(llamadas).toEqual([]);
  });

  it("completada sin fecha: «Indica la fecha del día que quieres marcar»", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, completada: true });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Indica la fecha del día que quieres marcar");
    expect(llamadas).toEqual([]);
  });

  it("fecha sin completada pero con título: no se acepta en silencio", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, titulo: "x", fecha: "2026-11-10" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Indica completada junto con la fecha, o quita la fecha");
    expect(llamadas).toEqual([]);
  });

  it("solo título: PATCH con el título", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({ "PATCH /api/subtareas/7": renombrar });
    const r = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, titulo: "Nuevo" });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["PATCH /api/subtareas/7"]);
    expect(cuerpos[0]).toEqual({ titulo: "Nuevo" });
    expect(r.datos).toEqual({ subtarea_id: 7, titulo: "Nuevo" });
  });

  it("solo marcar: PUT con hecha, sin versión, y devuelve la ocurrencia", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({ "PUT /api/subtareas/7/ocurrencias/2026-11-10": marcar });
    const r = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, completada: true, fecha: "2026-11-10" });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["PUT /api/subtareas/7/ocurrencias/2026-11-10"]);
    expect(cuerpos[0]).toEqual({ hecha: true });
    expect(r.datos.subtarea_id).toBe(7);
    expect(r.datos.hecha).toBe(false); // lo que dice Kairos (ITEM: la 7 no está hecha), no lo pedido
    expect(r.datos.ocurrencia).toMatchObject({ actividad_id: 41, fecha: "2026-11-10" });
  });

  it("título y marcado: en ese orden", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      "PATCH /api/subtareas/7": renombrar,
      "PUT /api/subtareas/7/ocurrencias/2026-11-10": marcar,
    });
    const r = await llamar(env, AMBOS, "editar_subtarea", {
      subtarea_id: 7, titulo: "Nuevo", completada: false, fecha: "2026-11-10",
    });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["PATCH /api/subtareas/7", "PUT /api/subtareas/7/ocurrencias/2026-11-10"]);
    expect(cuerpos).toEqual([{ titulo: "Nuevo" }, { hecha: false }]);
    expect(r.datos).toMatchObject({ subtarea_id: 7, titulo: "Nuevo", hecha: false });
  });

  it("si el marcado falla tras renombrar: «El título se guardó, pero no se marcó: …»", async () => {
    const { env } = entornoDePrueba({
      "PATCH /api/subtareas/7": renombrar,
      "PUT /api/subtareas/7/ocurrencias/2026-11-10": () => Response.json(NO_EXISTE, { status: 404 }),
    });
    const r = await llamar(env, AMBOS, "editar_subtarea", {
      subtarea_id: 7, titulo: "Nuevo", completada: true, fecha: "2026-11-10",
    });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe(`El título se guardó, pero no se marcó: ${MENSAJE_MARCADO}`);
  });

  it("404 al renombrar y al marcar dan sus mensajes", async () => {
    const { env } = entornoDePrueba({});
    const a = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, titulo: "x" });
    expect(a.texto).toBe(MENSAJE_SUBTAREA);
    const b = await llamar(env, AMBOS, "editar_subtarea", { subtarea_id: 7, completada: true, fecha: "2026-11-10" });
    expect(b.texto).toBe(MENSAJE_MARCADO);
  });
});

describe("eliminar_subtarea", () => {
  it("llama DELETE y devuelve el id", async () => {
    const { env, llamadas } = entornoDePrueba({ "DELETE /api/subtareas/7": () => new Response(null, { status: 204 }) });
    const r = await llamar(env, AMBOS, "eliminar_subtarea", { subtarea_id: 7 });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["DELETE /api/subtareas/7"]);
    expect(r.datos).toEqual({ eliminada: 7 });
  });

  it("404 da el mensaje de subtarea", async () => {
    const { env } = entornoDePrueba({ "DELETE /api/subtareas/7": () => Response.json(NO_EXISTE, { status: 404 }) });
    const r = await llamar(env, AMBOS, "eliminar_subtarea", { subtarea_id: 7 });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe(MENSAJE_SUBTAREA);
  });
});

describe("reordenar_subtareas", () => {
  it("llama PUT con los ids y devuelve el nuevo orden", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      "PUT /api/series/41/subtareas/orden": () =>
        Response.json({ subtareas: [{ id: 8, titulo: "Dos", orden: 1 }, { id: 7, titulo: "Uno", orden: 2 }] }),
    });
    const r = await llamar(env, AMBOS, "reordenar_subtareas", { actividad_id: 41, subtarea_ids: [8, 7] });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["PUT /api/series/41/subtareas/orden"]);
    expect(cuerpos[0]).toEqual({ ids: [8, 7] });
    expect(r.datos).toEqual({
      actividad_id: 41,
      subtareas: [{ subtarea_id: 8, titulo: "Dos" }, { subtarea_id: 7, titulo: "Uno" }],
    });
  });

  it("acepta de 1 a 20 ids", () => {
    const e = esquema("reordenar_subtareas");
    const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(e.safeParse({ actividad_id: 1, subtarea_ids: ids(20) }).success).toBe(true);
    expect(e.safeParse({ actividad_id: 1, subtarea_ids: [] }).success).toBe(false);
    expect(e.safeParse({ actividad_id: 1, subtarea_ids: ids(21) }).success).toBe(false);
  });
});
