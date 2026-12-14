// Posponer, omitir, comentar, reabrir y marcar subtareas (Tarea 10 de la fase 2).
// "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import { type SesionSembrada, sembrarCategoria, sembrarOcurrencia, sembrarSubtarea } from "./semillas";
import {
  AHORA,
  CLAVES_ITEM,
  type Cuadrilla,
  type Item,
  type VistaCalendario,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
  personas,
  resolver,
} from "./actividades";

const LENTA = 60_000;

/** `PUT /api/series/:id/ocurrencias/:fecha/subtareas/:subtarea_id`. */
function marcar(
  quien: SesionSembrada,
  serieId: number,
  fecha: string,
  subtareaId: number,
  cuerpo: unknown,
  ahora: number = AHORA,
): Promise<Response> {
  return como(quien, "PUT", `/api/series/${serieId}/ocurrencias/${fecha}/subtareas/${subtareaId}`, cuerpo, ahora);
}

/** Exige 200 y devuelve el `Item` (con sus claves exactas). */
async function itemDe(respuesta: Response): Promise<Item> {
  const texto = await respuesta.text();
  expect(respuesta.status, texto).toBe(200);
  const item: Item = JSON.parse(texto);
  expect(Object.keys(item).sort()).toEqual(CLAVES_ITEM);
  return item;
}

async function estadoYCodigo(respuesta: Response): Promise<[number, string]> {
  return [respuesta.status, (await errorDe(respuesta)).codigo];
}

async function calendario(quien: SesionSembrada, desde: string, hasta: string = desde): Promise<VistaCalendario> {
  const r = await como(quien, "GET", `/api/calendario?desde=${desde}&hasta=${hasta}`);
  expect(r.status).toBe(200);
  return r.json();
}

function deLaSerie(items: Item[], serieId: number): Item[] {
  return items.filter((i) => i.serie_id === serieId);
}

function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-08", ...extra };
}

/** Lunes y martes (bits 1 + 2) desde el lunes 2 de noviembre; arrastra por defecto. */
function lunesYMartes(titulo: string): Record<string, unknown> {
  return { titulo, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 3, fecha_inicio: "2026-11-02" };
}

function filaDe(serieId: number, fecha: string): Record<string, unknown> {
  const [fila] = sql(`SELECT estado, fecha_nueva, motivo, comentario, completada_en, version FROM ocurrencias
                      WHERE serie_id = ${lit(serieId)} AND fecha_original = ${lit(fecha)}`);
  return fila;
}

async function nueva(): Promise<SesionSembrada> {
  return (await personas([{ nombre: "Persona de ocurrencias" }]))[0];
}

describe("posponer", () => {
  it("mueve la ocurrencia de Hoy a su fecha nueva en el calendario, con pospuesta y motivo", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Posponer"));
    const item = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "  Falta material  ",
    }));
    expect(item).toMatchObject({
      fecha_original: "2026-11-10", fecha_efectiva: "2026-11-12", situacion: "pendiente", pospuesta: true,
      motivo: "Falta material", version: 1, a_cargo: aCargoDe([p.id, "Persona de ocurrencias"]),
    });
    expect(deLaSerie((await hoyDe(p)).del_dia, s.id)).toEqual([]);
    const dia12 = deLaSerie((await calendario(p, "2026-11-12")).items, s.id);
    expect(dia12.map((i) => [i.fecha_original, i.fecha_efectiva, i.pospuesta, i.motivo])).toEqual([
      ["2026-11-10", "2026-11-12", true, "Falta material"],
      ["2026-11-12", "2026-11-12", false, null],
    ]);
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({
      estado: "pospuesta", fecha_nueva: "2026-11-12", motivo: "Falta material", version: 1,
    });
  });

  it("posponer dos veces conserva fecha_original; reabrir la pospuesta la devuelve a su fecha", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Dos veces"));
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "Primero",
    }));
    const otra = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 1, fecha_nueva: "2026-11-14", motivo: "Segundo",
    }));
    expect(otra).toMatchObject({
      fecha_original: "2026-11-10", fecha_efectiva: "2026-11-14", motivo: "Segundo", version: 2,
    });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ fecha_nueva: "2026-11-14", motivo: "Segundo" });
    const reabierta = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 2 }));
    expect(reabierta).toMatchObject({
      fecha_efectiva: "2026-11-10", pospuesta: false, motivo: null, situacion: "pendiente", version: 3,
    });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pendiente", fecha_nueva: null, motivo: null });
    expect(deLaSerie((await hoyDe(p)).del_dia, s.id).map((i) => i.fecha_original)).toEqual(["2026-11-10"]);
  });

  it("dos posponer con la misma versión: el segundo 409 y la fila queda con la primera fecha", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Misma versión"));
    const primero = { accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "Uno" };
    expect((await resolver(p, s.id, "2026-11-10", primero)).status).toBe(200);
    const segundo = await resolver(p, s.id, "2026-11-10", { ...primero, fecha_nueva: "2026-11-13", motivo: "Dos" });
    expect(await estadoYCodigo(segundo)).toEqual([409, "conflicto"]);
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ fecha_nueva: "2026-11-12", motivo: "Uno", version: 1 });
    // Simultáneos: uno gana y la fila queda con su fecha.
    const otra = await crearSerie(p, diaria("Simultáneos"));
    const fechas = ["2026-11-12", "2026-11-13"];
    const respuestas = await Promise.all(fechas.map((fecha_nueva) =>
      resolver(p, otra.id, "2026-11-10", { accion: "posponer", version: 0, fecha_nueva, motivo: "Carrera" })));
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    const ganadora = fechas[respuestas.findIndex((r) => r.status === 200)];
    expect(filaDe(otra.id, "2026-11-10")).toMatchObject({ fecha_nueva: ganadora, version: 1 });
  });

  it("a la fecha de otra ocurrencia de la misma serie: las dos ese día y completar una no cambia la otra", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Se juntan"));
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-11", motivo: "Mañana",
    }));
    expect(deLaSerie((await calendario(p, "2026-11-11")).items, s.id).map((i) => i.fecha_original))
      .toEqual(["2026-11-10", "2026-11-11"]);
    const hecha = await itemDe(await resolver(p, s.id, "2026-11-11", { accion: "completar", version: 0 }));
    expect(hecha).toMatchObject({ fecha_original: "2026-11-11", situacion: "completada", pospuesta: false });
    const dia = deLaSerie((await calendario(p, "2026-11-11")).items, s.id);
    expect(dia.map((i) => [i.fecha_original, i.situacion, i.pospuesta, i.version])).toEqual([
      ["2026-11-10", "pendiente", true, 1],
      ["2026-11-11", "completada", false, 1],
    ]);
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pospuesta", completada_en: null, version: 1 });
  });

  it("una serie que empieza mañana con su primera fecha adelantada a hoy aparece en Hoy y en el calendario", async () => {
    const p = await nueva();
    const s = await crearSerie(p, { titulo: "Adelantada", regla_tipo: "unica", fecha_inicio: "2026-11-11" });
    const item = await itemDe(await resolver(p, s.id, "2026-11-11", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-10", motivo: "Se adelanta",
    }));
    expect(item).toMatchObject({ fecha_original: "2026-11-11", fecha_efectiva: "2026-11-10", pospuesta: true });
    const esperado = { fecha_original: "2026-11-11", fecha_efectiva: "2026-11-10", situacion: "pendiente", pospuesta: true };
    expect(deLaSerie((await hoyDe(p)).del_dia, s.id)).toMatchObject([esperado]);
    expect(deLaSerie((await calendario(p, "2026-11-10")).items, s.id)).toMatchObject([esperado]);
  });
});

describe("omitir, comentar y reabrir", () => {
  it("omitir la saca de la racha y la deja en el calendario como omitida; reabrirla la devuelve", async () => {
    const p = await nueva();
    const s = await crearSerie(p, lunesYMartes("Omitir"));
    const omitida = await itemDe(await resolver(p, s.id, "2026-11-09", {
      accion: "omitir", version: 0, motivo: "Feriado",
    }));
    expect(omitida).toMatchObject({ situacion: "omitida", motivo: "Feriado", version: 1 });
    // Omitida la última, ya retomó: sin atrasadas ni atraso.
    let hoy = await hoyDe(p);
    expect(deLaSerie(hoy.atrasadas, s.id)).toEqual([]);
    expect(deLaSerie(hoy.del_dia, s.id)[0].atraso).toBeNull();
    expect(deLaSerie((await calendario(p, "2026-11-09")).items, s.id)).toMatchObject([
      { fecha_original: "2026-11-09", situacion: "omitida", motivo: "Feriado" },
    ]);
    const reabierta = await itemDe(await resolver(p, s.id, "2026-11-09", { accion: "reabrir", version: 1 }));
    expect(reabierta).toMatchObject({ situacion: "atrasada", motivo: null, version: 2 });
    hoy = await hoyDe(p);
    expect(deLaSerie(hoy.atrasadas, s.id)).toEqual([]);
    expect(deLaSerie(hoy.del_dia, s.id)[0].atraso).toEqual({ desde: "2026-11-02", fechas: 3 });
    expect(filaDe(s.id, "2026-11-09")).toMatchObject({ estado: "pendiente", motivo: null });
  });

  it("comentar sin fila la crea pendiente sin marcarla hecha; posponer y comentar conservan lo demás", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Comentar"));
    const comentada = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "comentar", version: 0, comentario: "Nota",
    }));
    expect(comentada).toMatchObject({
      situacion: "pendiente", comentario: "Nota", completada_hora: null, a_tiempo: null, version: 1,
    });
    expect(filaDe(s.id, "2026-11-10")).toEqual({
      estado: "pendiente", fecha_nueva: null, motivo: null, comentario: "Nota", completada_en: null, version: 1,
    });
    // Posponer no toca el comentario; comentar no toca la fecha nueva ni el motivo.
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 1, fecha_nueva: "2026-11-12", motivo: "Lluvia",
    }));
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pospuesta", comentario: "Nota" });
    const otra = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "comentar", version: 2, comentario: "Otra nota",
    }));
    expect(otra).toMatchObject({ pospuesta: true, fecha_efectiva: "2026-11-12", motivo: "Lluvia", comentario: "Otra nota" });
    expect(filaDe(s.id, "2026-11-10")).toEqual({
      estado: "pospuesta", fecha_nueva: "2026-11-12", motivo: "Lluvia", comentario: "Otra nota",
      completada_en: null, version: 3,
    });
    // Omitir una pospuesta conserva su fecha nueva.
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "omitir", version: 3, motivo: "Ya no" }));
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({
      estado: "omitida", fecha_nueva: "2026-11-12", motivo: "Ya no", comentario: "Otra nota",
    });
  });

  it("reabrir (y deshacer un posponer) conserva el comentario; solo comentar vacío lo borra", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Conserva la nota"));
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "comentar", version: 0, comentario: "Nota" }));
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 1, fecha_nueva: "2026-11-12", motivo: "Lluvia",
    }));
    const deshecha = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 2 }));
    expect(deshecha).toMatchObject({ pospuesta: false, motivo: null, comentario: "Nota", version: 3 });
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "omitir", version: 3, motivo: "Ya no" }));
    const reabierta = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 4 }));
    expect(reabierta).toMatchObject({ situacion: "pendiente", comentario: "Nota", version: 5 });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pendiente", motivo: null, comentario: "Nota" });
    const borrada = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "comentar", version: 5, comentario: "" }));
    expect(borrada.comentario).toBeNull();
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ comentario: null, version: 6 });
  });

  it("completar sin comentario conserva la nota; con texto la reemplaza; con \"\" la borra", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Nota al completar"));
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "comentar", version: 0, comentario: "Nota" }));
    // Pendiente con nota → completar sin comentario: la nota sigue.
    const hecha = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 1 }));
    expect(hecha).toMatchObject({ situacion: "completada", comentario: "Nota", version: 2 });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "completada", comentario: "Nota", version: 2 });
    // Completar lo ya completado sin comentario (también con `null`): se conserva.
    const otraVez = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 2 }));
    expect(otraVez).toMatchObject({ situacion: "completada", comentario: "Nota", version: 3 });
    const conNulo = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "completar", version: 3, comentario: null,
    }));
    expect(conNulo).toMatchObject({ comentario: "Nota", version: 4 });
    // Reabrir y volver a marcar: la nota sigue.
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 4 }));
    const remarcada = await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 5 }));
    expect(remarcada).toMatchObject({ situacion: "completada", comentario: "Nota", version: 6 });
    // Con texto la reemplaza (recortado).
    const otra = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "completar", version: 6, comentario: "  Otra nota  ",
    }));
    expect(otra).toMatchObject({ comentario: "Otra nota", version: 7 });
    // Presente y vacío (o solo espacios): la borra.
    const borrada = await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "completar", version: 7, comentario: "   ",
    }));
    expect(borrada).toMatchObject({ situacion: "completada", comentario: null, version: 8 });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "completada", comentario: null, version: 8 });
    // Completar una pendiente con nota mandando "": la borra al marcar.
    const t = await crearSerie(p, diaria("Nota borrada al completar"));
    await itemDe(await resolver(p, t.id, "2026-11-10", { accion: "comentar", version: 0, comentario: "Nota" }));
    const vacia = await itemDe(await resolver(p, t.id, "2026-11-10", { accion: "completar", version: 1, comentario: "" }));
    expect(vacia).toMatchObject({ situacion: "completada", comentario: null, version: 2 });
    expect(filaDe(t.id, "2026-11-10")).toMatchObject({ estado: "completada", comentario: null });
    // Sin fila previa, completar sin comentario la crea con el comentario en NULL.
    const u = await crearSerie(p, diaria("Sin fila al completar"));
    await itemDe(await resolver(p, u.id, "2026-11-10", { accion: "completar", version: 0 }));
    expect(filaDe(u.id, "2026-11-10")).toMatchObject({ estado: "completada", comentario: null, version: 1 });
  }, LENTA);

  it("un comentario con posponer, omitir o reabrir → 422 en comentario, sin escribir", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Comentario fuera de lugar"));
    const cuerpos = [
      { accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "m", comentario: "Nota" },
      { accion: "omitir", version: 0, motivo: "m", comentario: "Nota" },
      { accion: "reabrir", version: 0, comentario: "" },
    ];
    for (const cuerpo of cuerpos) {
      const r = await resolver(p, s.id, "2026-11-10", cuerpo);
      expect([r.status, await errorDe(r)], cuerpo.accion).toEqual([422, {
        codigo: "validacion", campo: "comentario", mensaje: "El comentario se guarda con la acción comentar",
      }]);
    }
    expect(filaDe(s.id, "2026-11-10")).toBeUndefined();
  });

  it("posponer una pospuesta a su fecha original → 422 en fecha_nueva (eso es deshacer el posponer)", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Vuelta al origen"));
    await itemDe(await resolver(p, s.id, "2026-11-11", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-13", motivo: "Primero",
    }));
    const r = await resolver(p, s.id, "2026-11-11", {
      accion: "posponer", version: 1, fecha_nueva: "2026-11-11", motivo: "Vuelve",
    });
    expect([r.status, await errorDe(r)]).toEqual([422, {
      codigo: "validacion", campo: "fecha_nueva", mensaje: "Para volver a su fecha original, deshaz el posponer",
    }]);
    expect(filaDe(s.id, "2026-11-11")).toMatchObject({ estado: "pospuesta", fecha_nueva: "2026-11-13", version: 1 });
  });

  it("reabrir algo sin nada que reabrir → 422 con su mensaje", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Nada que reabrir"));
    const r = await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 0 });
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toMatchObject({ campo: "accion", mensaje: "La actividad no tiene nada que reabrir" });
  });

  it("el motivo y el comentario no llegan a auditoria.detalle", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Auditoría"));
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "MOTIVO-PRIVADO-T10",
    }));
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pospuesta", comentario: null });
    await itemDe(await resolver(p, s.id, "2026-11-10", {
      accion: "comentar", version: 1, comentario: "COMENTARIO-PRIVADO-T10",
    }));
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "omitir", version: 2, motivo: "MOTIVO-PRIVADO-T10" }));
    const [filas, [conTexto]] = sqlVarias(
      `SELECT accion, detalle FROM auditoria WHERE entidad = 'ocurrencia' AND usuario_id = ${lit(p.id)} ORDER BY id;
       SELECT count(*) AS n FROM auditoria WHERE detalle LIKE '%PRIVADO-T10%'`,
    );
    expect(filas.map((f) => f.accion)).toEqual(["ocurrencia.posponer", "ocurrencia.comentar", "ocurrencia.omitir"]);
    for (const fila of filas) {
      expect(JSON.parse(String(fila.detalle))).toEqual({ serie_id: s.id, fecha_original: "2026-11-10" });
    }
    expect(conTexto.n).toBe(0);
  });
});

describe("subtareas", () => {
  it("marcar y desmarcar cambia subtareas[].hecha y sube la versión; repetir también la sube", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Con subtareas"));
    const uno = sembrarSubtarea(s.id, "Uno", 1);
    const dos = sembrarSubtarea(s.id, "Dos", 2);
    const marcada = await itemDe(await marcar(p, s.id, "2026-11-10", uno, { hecha: true, version: 0 }));
    expect(marcada).toMatchObject({
      situacion: "pendiente", version: 1,
      subtareas: [{ id: uno, titulo: "Uno", hecha: true }, { id: dos, titulo: "Dos", hecha: false }],
    });
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pendiente", completada_en: null, version: 1 });
    // Marcar lo ya marcado es idempotente, pero sube la versión.
    const otraVez = await itemDe(await marcar(p, s.id, "2026-11-10", uno, { hecha: true, version: 1 }));
    expect(otraVez).toMatchObject({ version: 2, subtareas: [{ hecha: true }, { hecha: false }] });
    const desmarcada = await itemDe(await marcar(p, s.id, "2026-11-10", uno, { hecha: false, version: 2 }));
    expect(desmarcada).toMatchObject({ version: 3, subtareas: [{ hecha: false }, { hecha: false }] });
    const nada = await itemDe(await marcar(p, s.id, "2026-11-10", dos, { hecha: false, version: 3 }));
    expect(nada).toMatchObject({ version: 4, subtareas: [{ hecha: false }, { hecha: false }] });
    // Sobre lo completado conserva el estado.
    await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 4 }));
    const sobreHecha = await itemDe(await marcar(p, s.id, "2026-11-10", dos, { hecha: true, version: 5 }));
    expect(sobreHecha).toMatchObject({
      situacion: "completada", completada_hora: "12:00", version: 6, subtareas: [{ hecha: false }, { hecha: true }],
    });
    expect((await hoyDe(p)).del_dia.find((i) => i.serie_id === s.id)?.subtareas)
      .toEqual([{ id: uno, titulo: "Uno", hecha: false }, { id: dos, titulo: "Dos", hecha: true }]);
    const [[ocurrencia], auditoria] = sqlVarias(
      `SELECT id FROM ocurrencias WHERE serie_id = ${lit(s.id)};
       SELECT accion, entidad_id, detalle FROM auditoria
       WHERE entidad = 'ocurrencia' AND usuario_id = ${lit(p.id)} AND accion = 'ocurrencia.subtarea' ORDER BY id`,
    );
    expect(auditoria.map((f) => [f.entidad_id, JSON.parse(String(f.detalle))])).toEqual([
      [ocurrencia.id, { serie_id: s.id, fecha_original: "2026-11-10", subtarea_id: uno, hecha: true }],
      [ocurrencia.id, { serie_id: s.id, fecha_original: "2026-11-10", subtarea_id: uno, hecha: true }],
      [ocurrencia.id, { serie_id: s.id, fecha_original: "2026-11-10", subtarea_id: uno, hecha: false }],
      [ocurrencia.id, { serie_id: s.id, fecha_original: "2026-11-10", subtarea_id: dos, hecha: false }],
      [ocurrencia.id, { serie_id: s.id, fecha_original: "2026-11-10", subtarea_id: dos, hecha: true }],
    ]);
  }, LENTA);

  it("dos marcas con la misma versión → la segunda 409 sin cambiar nada", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Dos marcas"));
    const uno = sembrarSubtarea(s.id, "Uno", 1);
    const dos = sembrarSubtarea(s.id, "Dos", 2);
    expect((await marcar(p, s.id, "2026-11-10", uno, { hecha: true, version: 0 })).status).toBe(200);
    const segunda = await marcar(p, s.id, "2026-11-10", dos, { hecha: true, version: 0 });
    expect(await estadoYCodigo(segunda)).toEqual([409, "conflicto"]);
    const [[fila], hechas, auditoria] = sqlVarias(
      `SELECT version FROM ocurrencias WHERE serie_id = ${lit(s.id)};
       SELECT subtarea_id FROM subtareas_hechas WHERE subtarea_id IN (${lit(uno)}, ${lit(dos)});
       SELECT id FROM auditoria WHERE accion = 'ocurrencia.subtarea' AND usuario_id = ${lit(p.id)}`,
    );
    expect(fila.version).toBe(1);
    expect(hechas).toEqual([{ subtarea_id: uno }]);
    expect(auditoria).toHaveLength(1);
    // Simultáneas sobre una fecha sin fila: una gana.
    const estados = (await Promise.all([
      marcar(p, s.id, "2026-11-11", uno, { hecha: true, version: 0 }),
      marcar(p, s.id, "2026-11-11", dos, { hecha: true, version: 0 }),
    ])).map((r) => r.status).sort();
    expect(estados).toEqual([200, 409]);
    const [[otra], [marcas]] = sqlVarias(
      `SELECT version FROM ocurrencias WHERE serie_id = ${lit(s.id)} AND fecha_original = '2026-11-11';
       SELECT count(*) AS n FROM subtareas_hechas h JOIN ocurrencias o ON o.id = h.ocurrencia_id
       WHERE o.serie_id = ${lit(s.id)} AND o.fecha_original = '2026-11-11'`,
    );
    expect([otra.version, marcas.n]).toEqual([1, 1]);
  }, LENTA);

  it("subtarea de otra serie o inexistente, fecha no generada → 404; versión sin fila → 409; cuerpo → 422", async () => {
    const p = await nueva();
    const s = await crearSerie(p, lunesYMartes("Validar subtareas"));
    const otra = await crearSerie(p, lunesYMartes("Otra serie"));
    const propia = sembrarSubtarea(s.id, "Propia", 1);
    const ajena = sembrarSubtarea(otra.id, "Ajena", 1);
    const casos: Array<[number, string, number, unknown, [number, string]]> = [
      [s.id, "2026-11-10", ajena, { hecha: true, version: 0 }, [404, "no_encontrado"]],
      [s.id, "2026-11-10", 999_999_999, { hecha: true, version: 0 }, [404, "no_encontrado"]],
      [s.id, "2026-11-11", propia, { hecha: true, version: 0 }, [404, "no_encontrado"]],
      [s.id, "2026-11-10", propia, { hecha: true, version: 3 }, [409, "conflicto"]],
      [s.id, "2026-11-10", propia, { hecha: "sí", version: 0 }, [422, "validacion"]],
      [s.id, "2026-11-10", propia, { hecha: true }, [422, "validacion"]],
      [999_999_999, "2026-11-10", propia, { hecha: true, version: 0 }, [404, "no_encontrado"]],
    ];
    for (const [serie, fecha, subtarea, cuerpo, esperado] of casos) {
      const r = await marcar(p, serie, fecha, subtarea, cuerpo);
      expect(await estadoYCodigo(r), JSON.stringify([serie === s.id, fecha, subtarea, cuerpo])).toEqual(esperado);
    }
    const mal = await como(p, "PUT", `/api/series/${s.id}/ocurrencias/2026-11-10/subtareas/abc`, { hecha: true, version: 0 });
    expect(mal.status).toBe(404);
    const fecha = await marcar(p, s.id, "2026-02-30", propia, { hecha: true, version: 0 });
    expect([fecha.status, (await errorDe(fecha)).campo]).toEqual([422, "fecha"]);
    const [n] = sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id IN (${lit(s.id)}, ${lit(otra.id)})`);
    expect(n.n).toBe(0);
  }, LENTA);
});

describe("permisos y series eliminadas", () => {
  let c: Cuadrilla;
  beforeAll(async () => {
    c = await cuadrilla();
  }, LENTA);

  it("el jefe que pospone o marca lo de su miembro → 403; de otro equipo → 404; el administrador puede", async () => {
    const s = await crearSerie(c.miembro1, diaria("Del miembro"));
    const sub = sembrarSubtarea(s.id, "Paso", 1);
    const posponer = { accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "Jefe" };
    expect(await estadoYCodigo(await resolver(c.jefe1, s.id, "2026-11-10", posponer))).toEqual([403, "sin_permiso"]);
    // Aun con un cuerpo inválido: primero se decide el permiso.
    expect((await resolver(c.jefe1, s.id, "2026-11-10", { accion: "nada" })).status).toBe(403);
    expect(await estadoYCodigo(await marcar(c.jefe1, s.id, "2026-11-10", sub, { hecha: true, version: 0 })))
      .toEqual([403, "sin_permiso"]);
    for (const quien of [c.jefe2, c.miembro2]) {
      expect(await estadoYCodigo(await resolver(quien, s.id, "2026-11-10", posponer))).toEqual([404, "no_encontrado"]);
      expect(await estadoYCodigo(await marcar(quien, s.id, "2026-11-10", sub, { hecha: true, version: 0 })))
        .toEqual([404, "no_encontrado"]);
    }
    expect(Number(sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id = ${lit(s.id)}`)[0].n)).toBe(0);
    const delAdmin = await itemDe(await resolver(c.admin, s.id, "2026-11-10", posponer));
    expect(delAdmin).toMatchObject({
      pospuesta: true, a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), puede_resolver: true,
    });
    const marcada = await itemDe(await marcar(c.admin, s.id, "2026-11-10", sub, { hecha: true, version: 1 }));
    expect(marcada).toMatchObject({ version: 2, subtareas: [{ id: sub, hecha: true }] });
  }, LENTA);

  it("ambas rutas responden el Item completo: categoría, nombres, subtareas y motivo", async () => {
    const categoria = sembrarCategoria(c.equipo1, "Limpieza", "#117733");
    const s = await crearSerie(c.miembro1, diaria("Completa", { hora: "08:00", prioridad: "alta" }));
    sql(`UPDATE series SET categoria_id = ${lit(categoria)}, creador_id = ${lit(c.jefe1.id)} WHERE id = ${lit(s.id)}`);
    const sub = sembrarSubtarea(s.id, "Barrer", 1);
    const esperado = {
      serie_id: s.id, titulo: "Completa", hora: "08:00", prioridad: "alta",
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), asignada: true,
      creador_nombre: "Ana Jefa Uno", categoria: { id: categoria, nombre: "Limpieza", color: "#117733" },
      puede_resolver: true, puede_editar: false,
    };
    const pospuesta = await itemDe(await resolver(c.miembro1, s.id, "2026-11-10", {
      accion: "posponer", version: 0, fecha_nueva: "2026-11-13", motivo: "Sin escoba",
    }));
    expect(pospuesta).toMatchObject({
      ...esperado, motivo: "Sin escoba", subtareas: [{ id: sub, titulo: "Barrer", hecha: false }],
    });
    const marcada = await itemDe(await marcar(c.miembro1, s.id, "2026-11-10", sub, { hecha: true, version: 1 }));
    expect(marcada).toMatchObject({
      ...esperado, motivo: "Sin escoba", fecha_efectiva: "2026-11-13",
      subtareas: [{ id: sub, titulo: "Barrer", hecha: true }],
    });
    // Las marcas se conservan al resolver.
    const comentada = await itemDe(await resolver(c.miembro1, s.id, "2026-11-10", {
      accion: "comentar", version: 2, comentario: "Ya casi",
    }));
    expect(comentada.subtareas).toEqual([{ id: sub, titulo: "Barrer", hecha: true }]);
  }, LENTA);

  it("en una serie eliminada toda escritura → 409 (después de autorizar)", async () => {
    const s = await crearSerie(c.miembro2, diaria("Eliminada"));
    const sub = sembrarSubtarea(s.id, "Paso", 1);
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z' WHERE id = ${lit(s.id)}`);
    const cuerpos = [
      { accion: "completar", version: 0 },
      { accion: "comentar", version: 0, comentario: "x" },
      { accion: "posponer", version: 0, fecha_nueva: "2026-11-12", motivo: "m" },
      { accion: "omitir", version: 0, motivo: "m" },
    ];
    for (const cuerpo of cuerpos) {
      expect(await estadoYCodigo(await resolver(c.miembro2, s.id, "2026-11-10", cuerpo)), cuerpo.accion)
        .toEqual([409, "conflicto"]);
    }
    expect(await estadoYCodigo(await marcar(c.miembro2, s.id, "2026-11-10", sub, { hecha: true, version: 0 })))
      .toEqual([409, "conflicto"]);
    // Quien no la ve sigue recibiendo 404.
    expect(await estadoYCodigo(await resolver(c.miembro1, s.id, "2026-11-10", cuerpos[0]))).toEqual([404, "no_encontrado"]);
    expect(Number(sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id = ${lit(s.id)}`)[0].n)).toBe(0);
  }, LENTA);

  it("eliminada entre dos peticiones: la escritura siguiente → 409 sin escribir nada", async () => {
    const s = await crearSerie(c.miembro2, diaria("Eliminada después"));
    const sub = sembrarSubtarea(s.id, "Paso", 1);
    await itemDe(await resolver(c.miembro2, s.id, "2026-11-10", { accion: "comentar", version: 0, comentario: "Nota" }));
    expect((await como(c.miembro2, "DELETE", `/api/series/${s.id}`)).status).toBe(200);
    expect(await estadoYCodigo(await resolver(c.miembro2, s.id, "2026-11-10", { accion: "completar", version: 1 })))
      .toEqual([409, "conflicto"]);
    expect(await estadoYCodigo(await marcar(c.miembro2, s.id, "2026-11-10", sub, { hecha: true, version: 1 })))
      .toEqual([409, "conflicto"]);
    expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "pendiente", comentario: "Nota", version: 1 });
  }, LENTA);
});


// La escritura exige que la serie siga como se cargó (sin eliminar y con la misma `fecha_fin`,
// también cuando no es NULL). La carrera en sí no se puede intercalar desde fuera (`wrangler dev`
// recibe el cuerpo completo antes de correr la ruta); aquí se comprueba que la condición se
// cumple cuando nada cambió, con y sin `fecha_fin`.
describe("escritura con la serie tal como se cargó", () => {
  it("con fecha_fin (no NULL) y sin ella, completar, comentar y marcar escriben", async () => {
    const p = await nueva();
    const conFin = await crearSerie(p, diaria("Con fin", { fecha_fin: "2026-11-30" }));
    const sinFin = await crearSerie(p, diaria("Sin fin"));
    for (const s of [conFin, sinFin]) {
      const sub = sembrarSubtarea(s.id, "Paso", 1);
      await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 }));
      await itemDe(await resolver(p, s.id, "2026-11-10", { accion: "comentar", version: 1, comentario: "Nota" }));
      const marcada = await itemDe(await marcar(p, s.id, "2026-11-11", sub, { hecha: true, version: 0 }));
      expect(marcada).toMatchObject({ version: 1, subtareas: [{ id: sub, hecha: true }] });
      expect(filaDe(s.id, "2026-11-10")).toMatchObject({ estado: "completada", comentario: "Nota", version: 2 });
    }
    expect(sql(`SELECT fecha_fin FROM series WHERE id = ${lit(conFin.id)}`)).toEqual([{ fecha_fin: "2026-11-30" }]);
  }, LENTA);
});

describe("la respuesta de una escritura sigue la racha de la serie", () => {
  it("comentar, completar y reabrir una fecha fuera de la racha devuelven sin_resolver", async () => {
    // Lunes que arrastra desde el 5 de octubre con el 19 completado: la racha es 26 de octubre,
    // 2 y 9 de noviembre; el 12 de octubre ya no pide atención.
    const p = await nueva();
    const s = await crearSerie(p, {
      titulo: "Lunes con racha", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1,
      fecha_inicio: "2026-10-05",
    });
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-10-19", estado: "completada",
      completadaEn: "2026-10-19T18:00:00Z", completadaPor: p.id,
    });
    const comentada = await itemDe(await resolver(p, s.id, "2026-10-12", {
      accion: "comentar", version: 0, comentario: "Sin material",
    }));
    expect(comentada).toMatchObject({ fecha_original: "2026-10-12", situacion: "sin_resolver", version: 1 });
    await itemDe(await resolver(p, s.id, "2026-10-12", { accion: "completar", version: 1 }));
    const reabierta = await itemDe(await resolver(p, s.id, "2026-10-12", { accion: "reabrir", version: 2 }));
    expect(reabierta).toMatchObject({ situacion: "sin_resolver", version: 3 });
    // Lo mismo que dice el calendario.
    expect(deLaSerie((await calendario(p, "2026-10-12")).items, s.id)).toMatchObject([
      { fecha_original: "2026-10-12", situacion: "sin_resolver" },
    ]);
    // Una fecha de la racha sigue atrasada.
    const enLaRacha = await itemDe(await resolver(p, s.id, "2026-11-02", {
      accion: "comentar", version: 0, comentario: "Pendiente",
    }));
    expect(enLaRacha).toMatchObject({ fecha_original: "2026-11-02", situacion: "atrasada" });
  }, LENTA);
});
