// Vista "Hoy" y completar / reabrir ocurrencias (Tarea 19). "Hoy" es el martes 2026-11-10.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import {
  type SesionSembrada,
  sembrarCategoria,
  sembrarOcurrencia,
  sembrarSubtarea,
} from "./semillas";
import {
  AHORA,
  CLAVES_ITEM,
  type Cuadrilla,
  type Item,
  NOCHE,
  type VistaHoy,
  aCargoDe,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
  idsACargo,
  personas,
  resolver,
} from "./actividades";

const LENTA = 60_000;
const MIN = 60_000;
/** 2026-11-10 23:58 en la zona (UTC−7): dos minutos antes de la medianoche local. */
const ANTES_DE_MEDIANOCHE = Date.UTC(2026, 10, 11, 6, 58, 0);

/** Acciones de auditoría de ocurrencias hechas por `usuarioId`, en orden. */
function accionesDe(usuarioId: number): string[] {
  return sql(`SELECT accion FROM auditoria WHERE entidad = 'ocurrencia' AND usuario_id = ${lit(usuarioId)}
              ORDER BY id`).map((f) => String(f.accion));
}

/** Una persona nueva (sin series) con sesión. */
async function nueva(): Promise<SesionSembrada> {
  return (await personas([{}]))[0];
}

function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-08", ...extra };
}

/** Lunes y martes (bits 1 + 2) desde el lunes 2 de noviembre; arrastra por defecto. */
function lunesYMartes(titulo: string): Record<string, unknown> {
  return { titulo, regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 3, fecha_inicio: "2026-11-02" };
}

function fechasDe(items: Item[], serieId: number): string[] {
  return items.filter((i) => i.serie_id === serieId).map((i) => i.fecha_efectiva);
}

function ocurrenciasDe(serieId: number): number {
  return Number(sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id = ${lit(serieId)}`)[0].n);
}

beforeEach(() => {
  sql("DELETE FROM estado_avisos");
});

describe("GET /api/hoy", () => {
  it("alerta_de_avisos_solo_para_la_administracion", async () => {
    const [admin, jefe] = await personas([{ rol: "admin" }, { rol: "jefe" }]);
    expect(await hoyDe(admin)).toHaveProperty("avisos_alerta.codigo", "sin_pasadas");
    expect(await hoyDe(jefe)).toHaveProperty("avisos_alerta", null);
  }, LENTA);

  it("un_problema_vigente_no_le_llega_a_una_persona", async () => {
    const [admin, miembro] = await personas([{ rol: "admin" }, { rol: "miembro" }]);
    const ahora = new Date(AHORA).toISOString().replace(".000Z", "Z");
    sql(`INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, ultimo_problema, ultimo_problema_en)
         VALUES ('2026-11-10', 1, ${lit(ahora)}, 'claves_vapid', ${lit(ahora)})`);
    expect(await hoyDe(admin)).toHaveProperty("avisos_alerta.codigo", "claves_vapid");
    expect(await hoyDe(miembro)).toHaveProperty("avisos_alerta", null);
  }, LENTA);

  it("sin series: listas vacías con la fecha de hoy en la zona", async () => {
    const p = await nueva();
    expect(await hoyDe(p)).toEqual({
      fecha: "2026-11-10", atrasadas: [], del_dia: [], ausente_hasta: null, ausencias_por_revisar: null,
      respaldo_atrasado: null, avisos_alerta: null,
    });
  });

  it("diaria y semanal en del_dia; la semanal arrastra sus atrasadas y la diaria no", async () => {
    const p = await nueva();
    const d = await crearSerie(p, diaria("Diaria"));
    const s = await crearSerie(p, lunesYMartes("Semanal"));
    const hoy = await hoyDe(p);
    expect(hoy.fecha).toBe("2026-11-10");
    expect(hoy.del_dia.map((i) => i.serie_id).sort()).toEqual([d.id, s.id].sort());
    for (const i of hoy.del_dia) {
      expect(Object.keys(i).sort()).toEqual(CLAVES_ITEM);
      expect(i).toMatchObject({
        fecha_original: "2026-11-10", fecha_efectiva: "2026-11-10", situacion: "pendiente",
        a_tiempo: null, pospuesta: false, comentario: null, version: 0, prioridad: "media",
      });
    }
    // La semanal toca hoy (martes): no queda en atrasadas y su fila de hoy lleva la racha (el 2, el 3
    // y el 9 sin resolver). Los días 8 y 9 de la diaria no se arrastran.
    expect(fechasDe(hoy.atrasadas, s.id)).toEqual([]);
    expect(fechasDe(hoy.atrasadas, d.id)).toEqual([]);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.atraso).toEqual({ desde: "2026-11-02", fechas: 3 });
    expect(hoy.del_dia.find((i) => i.serie_id === d.id)?.atraso).toBeNull();
    expect(hoy.atrasadas.every((i) => i.situacion === "atrasada" && i.a_tiempo === null)).toBe(true);
  });

  it("orden de del_dia: por hora, sin hora al final", async () => {
    const p = await nueva();
    const sin = await crearSerie(p, diaria("A sin hora"));
    const nueve = await crearSerie(p, diaria("B nueve", { hora: "09:00", duracion_min: 30 }));
    const siete = await crearSerie(p, diaria("C siete", { hora: "07:30" }));
    const hoy = await hoyDe(p);
    expect(hoy.del_dia.map((i) => i.serie_id)).toEqual([siete.id, nueve.id, sin.id]);
    expect(hoy.del_dia[1]).toMatchObject({ hora: "09:00", duracion_min: 30, titulo: "B nueve" });
  });

  it("una serie que terminó ayer sigue mostrando una atrasada con su racha", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Terminó ayer", {
      fecha_inicio: "2026-11-07", fecha_fin: "2026-11-09", arrastrar: true,
    }));
    const hoy = await hoyDe(p);
    // Una sola fila por serie: la última sin resolver, con la racha desde el 7.
    expect(fechasDe(hoy.atrasadas, s.id)).toEqual(["2026-11-09"]);
    expect(hoy.atrasadas.find((i) => i.serie_id === s.id)?.atraso).toEqual({ desde: "2026-11-07", fechas: 3 });
    expect(fechasDe(hoy.del_dia, s.id)).toEqual([]);
  });

  it("una serie en pausa hoy no aparece", async () => {
    const p = await nueva();
    const pausada = await crearSerie(p, diaria("En pausa"));
    const activa = await crearSerie(p, diaria("Activa"));
    sql(`INSERT INTO pausas (serie_id, desde, hasta) VALUES (${lit(pausada.id)}, '2026-11-10', NULL)`);
    const hoy = await hoyDe(p);
    expect(hoy.del_dia.map((i) => i.serie_id)).toEqual([activa.id]);
  });

  it("con X-Dev-Ahora 2026-11-11T02:00:00Z la fecha es 2026-11-10 y completar el 10 es a tiempo", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Noche"));
    expect((await hoyDe(p, NOCHE)).fecha).toBe("2026-11-10");
    const r = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 }, NOCHE);
    expect(r.status).toBe(200);
    // La hora de terminación es la local de la oficina (19:00 del 10), no la UTC.
    expect(await r.json()).toMatchObject({ situacion: "completada", a_tiempo: true, version: 1, completada_hora: "19:00" });
    const [fila] = sql(`SELECT completada_en FROM ocurrencias WHERE serie_id = ${lit(s.id)}`);
    expect(fila.completada_en).toBe("2026-11-11T02:00:00Z");
    // También en GET /api/hoy.
    expect((await hoyDe(p, NOCHE)).del_dia[0]).toMatchObject({ serie_id: s.id, completada_hora: "19:00" });
  });

  it("una completada hoy sigue en del_dia como completada; versión 0 antes y 1 después", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Completar hoy"));
    expect((await hoyDe(p)).del_dia[0]).toMatchObject({ serie_id: s.id, version: 0, situacion: "pendiente" });
    const r = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0, comentario: "  Hecho  " });
    expect(r.status).toBe(200);
    const despues = (await hoyDe(p)).del_dia;
    expect(despues).toHaveLength(1);
    expect(despues[0]).toMatchObject({
      serie_id: s.id, situacion: "completada", a_tiempo: true, version: 1, comentario: "Hecho",
    });
  });
});

describe("GET /api/hoy con plazo_dias", () => {
  it("una única de ayer con plazo 3 sale en del_dia como pendiente con vence = mañana", async () => {
    const p = await nueva();
    const s = await crearSerie(p, { titulo: "Única de ayer con plazo", regla_tipo: "unica", fecha_inicio: "2026-11-09", plazo_dias: 3 });
    const hoy = await hoyDe(p);
    expect(hoy.atrasadas).toEqual([]);
    const [item] = hoy.del_dia;
    expect(Object.keys(item).sort()).toEqual(CLAVES_ITEM);
    expect(item).toMatchObject({
      serie_id: s.id, fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", vence: "2026-11-11",
      plazo_dias: 3, situacion: "pendiente",
    });
    // Completarla hoy (después de su fecha, antes de vencer) es a tiempo.
    const r = await resolver(p, s.id, "2026-11-09", { accion: "completar", version: 0 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ situacion: "completada", a_tiempo: true, vence: "2026-11-11", plazo_dias: 3 });
  }, LENTA);

  it("una única de hace 3 días con plazo 2 sale en atrasadas", async () => {
    const p = await nueva();
    const s = await crearSerie(p, { titulo: "Única vencida con plazo", regla_tipo: "unica", fecha_inicio: "2026-11-07", plazo_dias: 2 });
    const hoy = await hoyDe(p);
    expect(hoy.del_dia).toEqual([]);
    expect(hoy.atrasadas.map((i) => [i.serie_id, i.fecha_efectiva, i.vence, i.plazo_dias, i.situacion])).toEqual([
      [s.id, "2026-11-07", "2026-11-08", 2, "atrasada"],
    ]);
  }, LENTA);
});

describe("PUT /api/series/:id/ocurrencias/:fecha", () => {
  it("completar → completada v1; repetir con v0 → 409; reabrir v1 → pendiente con su comentario; completar de nuevo", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Ciclo"));
    const cuerpo = { accion: "completar", version: 0, comentario: "Evidencia" };
    const completar = await resolver(p, s.id, "2026-11-10", cuerpo);
    expect(completar.status).toBe(200);
    const item = await completar.json();
    expect(Object.keys(item).sort()).toEqual(CLAVES_ITEM);
    expect(item).toEqual({
      serie_id: s.id, titulo: "Ciclo", hora: null, duracion_min: null, prioridad: "media",
      fecha_original: "2026-11-10", fecha_efectiva: "2026-11-10", vence: "2026-11-10", plazo_dias: 1,
      situacion: "completada",
      a_tiempo: true, pospuesta: false, movida_por: null, comentario: "Evidencia", completada_hora: "12:00", version: 1,
      completada_por: { id: p.id, nombre: "Persona de prueba" },
      // El mismo `Item` completo que en GET /api/hoy.
      a_cargo: aCargoDe([p.id, "Persona de prueba"]), asignada: false, creador_nombre: null,
      categoria: null, subtareas: [], motivo: null, atraso: null, puede_resolver: true, puede_editar: true,
      cubre_a: null, cubierta_por_nombre: null, cubierta_por_mi: false,
    });
    const repetida = await resolver(p, s.id, "2026-11-10", cuerpo);
    expect(repetida.status).toBe(409);
    expect((await errorDe(repetida)).codigo).toBe("conflicto");
    const reabrir = await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 1 });
    expect(reabrir.status).toBe(200);
    expect(await reabrir.json()).toMatchObject({
      situacion: "pendiente", a_tiempo: null, comentario: "Evidencia", completada_hora: null, completada_por: null, version: 2,
    });
    // Reabrir conserva el comentario: solo `comentar` con texto vacío lo borra.
    expect(sql(`SELECT estado, completada_en, completada_por, comentario, version FROM ocurrencias
                WHERE serie_id = ${lit(s.id)}`)).toEqual([
      { estado: "pendiente", completada_en: null, completada_por: null, comentario: "Evidencia", version: 2 },
    ]);
    // Sobre lo ya completado con la versión correcta: se permite y sube la versión.
    expect((await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 2 })).status).toBe(200);
    const otra = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 3, comentario: "Otra" }, NOCHE);
    expect(otra.status).toBe(200);
    expect(await otra.json()).toMatchObject({ situacion: "completada", comentario: "Otra", version: 4 });
    const auditoria = sql(`SELECT accion, entidad, entidad_id, detalle FROM auditoria
                           WHERE entidad = 'ocurrencia' AND usuario_id = ${lit(p.id)} ORDER BY id`);
    // El último "completar" fue sobre lo ya completado: guarda el comentario y se audita así.
    expect(auditoria.map((f) => f.accion)).toEqual([
      "ocurrencia.completar", "ocurrencia.reabrir", "ocurrencia.completar", "ocurrencia.comentar",
    ]);
    const [id] = sql(`SELECT id FROM ocurrencias WHERE serie_id = ${lit(s.id)}`);
    for (const fila of auditoria) {
      expect(fila.entidad_id).toBe(id.id);
      expect(JSON.parse(String(fila.detalle))).toEqual({ serie_id: s.id, fecha_original: "2026-11-10" });
    }
    // El texto del comentario nunca llega a la auditoría.
    const [conTexto] = sql(`SELECT count(*) AS n FROM auditoria WHERE detalle LIKE '%Evidencia%'`);
    expect(conTexto.n).toBe(0);
  }, LENTA);

  it("fecha que la serie no genera → 404 sin crear fila; fecha mal formada → 422; id no numérico → 404", async () => {
    const p = await nueva();
    const s = await crearSerie(p, lunesYMartes("Solo lunes y martes"));
    const antes = Number(sql("SELECT count(*) AS n FROM ocurrencias")[0].n);
    for (const fecha of ["2026-11-11", "2026-10-27"]) {
      const r = await resolver(p, s.id, fecha, { accion: "completar", version: 0 });
      expect([r.status, (await errorDe(r)).codigo], fecha).toEqual([404, "no_encontrado"]);
    }
    expect(Number(sql("SELECT count(*) AS n FROM ocurrencias")[0].n)).toBe(antes);
    for (const fecha of ["2026-11-1", "2026-02-30", "hoy"]) {
      const r = await resolver(p, s.id, fecha, { accion: "completar", version: 0 });
      expect(r.status, fecha).toBe(422);
      expect((await errorDe(r)).campo, fecha).toBe("fecha");
    }
    expect((await resolver(p, "abc", "2026-11-10", { accion: "completar", version: 0 })).status).toBe(404);
    expect((await resolver(p, 999_999_999, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(404);
  });

  it("validaciones del cuerpo (422)", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Validar"));
    const casos: Array<[unknown, string]> = [
      [{ accion: "posponer", version: 0 }, "fecha_nueva"],
      [{ accion: "posponer", version: 0, fecha_nueva: "2026-11-12" }, "motivo"],
      [{ accion: "posponer", version: 0, fecha_nueva: "2026-11-09", motivo: "Ayer" }, "fecha_nueva"],
      [{ accion: "omitir", version: 0 }, "motivo"],
      [{ accion: "comentar", version: 0, fecha_nueva: "2026-11-12" }, "fecha_nueva"],
      [{ accion: "borrar", version: 0 }, "accion"],
      [{ version: 0 }, "accion"],
      [{ accion: "completar" }, "version"],
      [{ accion: "completar", version: -1 }, "version"],
      [{ accion: "completar", version: 0, comentario: "c".repeat(1001) }, "comentario"],
      [{ accion: "completar", version: 0, motivo: "x" }, "motivo"],
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await resolver(p, s.id, "2026-11-10", cuerpo);
      expect(r.status, JSON.stringify(cuerpo).slice(0, 60)).toBe(422);
      expect((await errorDe(r)).campo).toBe(campo);
    }
    expect(ocurrenciasDe(s.id)).toBe(0);
    const mil = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0, comentario: "c".repeat(1000) });
    expect(mil.status).toBe(200);
  });

  it("comentar lo completado (reenviando completar) conserva cuándo y quién; sube la versión", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Comentar después"));
    const hecha = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(await hecha.json()).toMatchObject({ completada_hora: "12:00", a_tiempo: true, version: 1 });
    const [antes] = sql(`SELECT completada_en, completada_por FROM ocurrencias WHERE serie_id = ${lit(s.id)}`);
    const comentada = await resolver(
      p, s.id, "2026-11-10", { accion: "completar", version: 1, comentario: "Evidencia" }, AHORA + 10 * MIN,
    );
    expect(comentada.status).toBe(200);
    expect(await comentada.json()).toMatchObject({
      situacion: "completada", completada_hora: "12:00", a_tiempo: true, comentario: "Evidencia", version: 2,
    });
    expect(sql(`SELECT completada_en, completada_por, comentario, version FROM ocurrencias
                WHERE serie_id = ${lit(s.id)}`)).toEqual([{ ...antes, comentario: "Evidencia", version: 2 }]);
    expect(antes.completada_por).toBe(p.id);
    expect(accionesDe(p.id)).toEqual(["ocurrencia.completar", "ocurrencia.comentar"]);
  });

  it("completada a las 23:58 y comentada a las 00:01 (hora local) sigue a tiempo y con su hora", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Medianoche"));
    // La sesión se usa a las 19:00 locales para que no caduque por inactividad.
    await hoyDe(p, NOCHE);
    const hecha = await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 }, ANTES_DE_MEDIANOCHE);
    expect(await hecha.json()).toMatchObject({ completada_hora: "23:58", a_tiempo: true, version: 1 });
    const comentada = await resolver(
      p, s.id, "2026-11-10", { accion: "completar", version: 1, comentario: "Ya pasada la medianoche" },
      ANTES_DE_MEDIANOCHE + 3 * MIN,
    );
    expect(comentada.status).toBe(200);
    expect(await comentada.json()).toMatchObject({
      situacion: "completada", completada_hora: "23:58", a_tiempo: true,
      comentario: "Ya pasada la medianoche", version: 2,
    });
    expect(sql(`SELECT completada_en, completada_por FROM ocurrencias WHERE serie_id = ${lit(s.id)}`))
      .toEqual([{ completada_en: "2026-11-11T06:58:00Z", completada_por: p.id }]);
    expect(accionesDe(p.id)).toEqual(["ocurrencia.completar", "ocurrencia.comentar"]);
  });

  it("el administrador comenta lo que completó otra persona: completada_por sigue siendo ella", async () => {
    const [p, admin] = await personas([{}, { rol: "admin" }]);
    const s = await crearSerie(p, diaria("Ajena comentada"));
    expect((await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(200);
    const comentada = await resolver(
      admin, s.id, "2026-11-10", { accion: "completar", version: 1, comentario: "Revisado" }, AHORA + 10 * MIN,
    );
    expect(comentada.status).toBe(200);
    expect(await comentada.json()).toMatchObject({ completada_hora: "12:00", comentario: "Revisado", version: 2 });
    expect(sql(`SELECT completada_por FROM ocurrencias WHERE serie_id = ${lit(s.id)}`))
      .toEqual([{ completada_por: p.id }]);
    expect(accionesDe(p.id)).toEqual(["ocurrencia.completar"]);
    expect(accionesDe(admin.id)).toEqual(["ocurrencia.comentar"]);
  }, LENTA);

  it("reabrir o completar con una versión vieja → 409 (antes de mirar el estado), sin escribir", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Dos dispositivos"));
    await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 });
    // Otro dispositivo reabre (v1 → v2); este, que aún tiene la v1, también intenta reabrir.
    expect((await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 1 })).status).toBe(200);
    for (const cuerpo of [{ accion: "reabrir", version: 1 }, { accion: "completar", version: 1 }]) {
      const r = await resolver(p, s.id, "2026-11-10", cuerpo);
      expect(r.status, cuerpo.accion).toBe(409);
      expect((await errorDe(r)).codigo).toBe("conflicto");
    }
    // Sin fila y con versión > 0 → 409; sin fila y con versión 0 → 422 al reabrir.
    const otra = await crearSerie(p, diaria("Sin fila"));
    const sinFila = await resolver(p, otra.id, "2026-11-10", { accion: "reabrir", version: 3 });
    expect([sinFila.status, (await errorDe(sinFila)).codigo]).toEqual([409, "conflicto"]);
    expect(ocurrenciasDe(otra.id)).toBe(0);
    expect(sql(`SELECT estado, version FROM ocurrencias WHERE serie_id = ${lit(s.id)}`))
      .toEqual([{ estado: "pendiente", version: 2 }]);
    expect(accionesDe(p.id)).toEqual(["ocurrencia.completar", "ocurrencia.reabrir"]);
  });

  it("reabrir lo que no tiene nada que reabrir → 422 y no cambia ninguna fila", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Reabrir"));
    const sinFila = await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 0 });
    expect(sinFila.status).toBe(422);
    expect(await errorDe(sinFila)).toMatchObject({ campo: "accion", mensaje: "La actividad no tiene nada que reabrir" });
    expect(ocurrenciasDe(s.id)).toBe(0);
    // Con fila pendiente (completada y reabierta) tampoco.
    await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 });
    await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 1 });
    const pendiente = await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 2 });
    expect(pendiente.status).toBe(422);
    expect(sql(`SELECT version FROM ocurrencias WHERE serie_id = ${lit(s.id)}`)).toEqual([{ version: 2 }]);
  });

  it("completar la última atrasada corta la racha con a_tiempo false; reabrirla la devuelve a la fila de hoy", async () => {
    const p = await nueva();
    const s = await crearSerie(p, lunesYMartes("Atrasada"));
    const r = await resolver(p, s.id, "2026-11-09", { accion: "completar", version: 0 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      fecha_original: "2026-11-09", situacion: "completada", a_tiempo: false, version: 1,
    });
    // Con el 9 hecho ya retomó: ni atrasadas ni atraso (el 2 y el 3 quedan atrás de la racha).
    let hoy = await hoyDe(p);
    expect(fechasDe(hoy.atrasadas, s.id)).toEqual([]);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.atraso).toBeNull();
    const reabrir = await resolver(p, s.id, "2026-11-09", { accion: "reabrir", version: 1 });
    expect(await reabrir.json()).toMatchObject({ situacion: "atrasada", version: 2 });
    hoy = await hoyDe(p);
    expect(fechasDe(hoy.atrasadas, s.id)).toEqual([]);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.atraso).toEqual({ desde: "2026-11-02", fechas: 3 });
  });

  it("reabrir la de hoy devuelve el atraso", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Con arrastre", { arrastrar: true }));
    const delDia = async () => (await hoyDe(p)).del_dia.find((i) => i.serie_id === s.id);
    expect((await delDia())?.atraso).toEqual({ desde: "2026-11-08", fechas: 2 });
    expect(await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 })).toHaveProperty("status", 200);
    // Con la de hoy hecha ya retomó: sin atraso ni fila en atrasadas.
    expect((await delDia())?.atraso).toBeNull();
    expect(fechasDe((await hoyDe(p)).atrasadas, s.id)).toEqual([]);
    expect(await resolver(p, s.id, "2026-11-10", { accion: "reabrir", version: 1 })).toHaveProperty("status", 200);
    expect((await delDia())?.atraso).toEqual({ desde: "2026-11-08", fechas: 2 });
    expect(fechasDe((await hoyDe(p)).atrasadas, s.id)).toEqual([]);
  });

  it("completar por adelantado se permite y es a tiempo", async () => {
    const p = await nueva();
    const s = await crearSerie(p, lunesYMartes("Adelantada"));
    const r = await resolver(p, s.id, "2026-11-16", { accion: "completar", version: 0 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ fecha_original: "2026-11-16", situacion: "completada", a_tiempo: true });
  });

  it("dos PUT simultáneos con la misma versión: exactamente un 200 y un 409, y una sola auditoría", async () => {
    const p = await nueva();
    const s = await crearSerie(p, diaria("Simultánea"));
    const cuerpo = { accion: "completar", version: 0 };
    const estados = (await Promise.all([
      resolver(p, s.id, "2026-11-10", cuerpo),
      resolver(p, s.id, "2026-11-10", cuerpo),
    ])).map((r) => r.status).sort();
    expect(estados).toEqual([200, 409]);
    const [[fila], auditoria] = sqlVarias(
      `SELECT version FROM ocurrencias WHERE serie_id = ${lit(s.id)};
       SELECT id FROM auditoria WHERE entidad = 'ocurrencia' AND usuario_id = ${lit(p.id)}`,
    );
    expect(fila.version).toBe(1);
    expect(auditoria).toHaveLength(1);
  });
});

describe("GET /api/hoy con alcance (?usuario= / ?equipo=)", () => {
  let c: Cuadrilla;
  beforeAll(async () => {
    c = await cuadrilla();
  }, LENTA);

  async function hoyCon(quien: SesionSembrada, consulta: string): Promise<VistaHoy> {
    const r = await como(quien, "GET", `/api/hoy${consulta}`);
    expect(r.status, consulta).toBe(200);
    return r.json();
  }

  async function estadoDe(quien: SesionSembrada, consulta: string): Promise<[number, string]> {
    const r = await como(quien, "GET", `/api/hoy${consulta}`);
    return [r.status, (await errorDe(r)).codigo];
  }

  it("?usuario= de alguien de su equipo: el jefe ve sus actividades con puede_resolver false", async () => {
    const s = await crearSerie(c.miembro1, diaria("Del miembro uno"));
    const hoy = await hoyCon(c.jefe1, `?usuario=${c.miembro1.id}`);
    expect(hoy.fecha).toBe("2026-11-10");
    expect(hoy.del_dia.every((i) => idsACargo(i.a_cargo).includes(c.miembro1.id))).toBe(true);
    const item = hoy.del_dia.find((i) => i.serie_id === s.id);
    expect(Object.keys(item ?? {}).sort()).toEqual(CLAVES_ITEM);
    expect(item).toMatchObject({
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), asignada: false,
      creador_nombre: null, puede_resolver: false, puede_editar: false,
    });
    // El propio miembro sí puede resolverla.
    const propia = (await hoyDe(c.miembro1)).del_dia.find((i) => i.serie_id === s.id);
    expect(propia).toMatchObject({ puede_resolver: true, a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]) });
  });

  it("?usuario= fuera del alcance → 404: de otro equipo, ajena para un miembro, inactiva o inexistente", async () => {
    expect(await estadoDe(c.jefe1, `?usuario=${c.miembro2.id}`)).toEqual([404, "no_encontrado"]);
    expect(await estadoDe(c.miembro1, `?usuario=${c.jefe1.id}`)).toEqual([404, "no_encontrado"]);
    expect(await estadoDe(c.jefe1, `?usuario=${c.inactiva.id}`)).toEqual([404, "no_encontrado"]);
    expect(await estadoDe(c.admin, `?usuario=${c.inactiva.id}`)).toEqual([404, "no_encontrado"]);
    expect(await estadoDe(c.admin, "?usuario=999999999")).toEqual([404, "no_encontrado"]);
    // Pedirse a sí mismo es lo mismo que no indicar nada.
    expect((await hoyCon(c.miembro1, `?usuario=${c.miembro1.id}`)).fecha).toBe("2026-11-10");
  });

  it("?equipo= propio del jefe junta las de todos con a_cargo; ?equipo= ajeno → 404", async () => {
    const delJefe = await crearSerie(c.jefe1, diaria("Del jefe uno"));
    const delMiembro = await crearSerie(c.miembro1, diaria("Otra del miembro uno"));
    const deOtroEquipo = await crearSerie(c.miembro2, diaria("Del miembro dos"));
    const hoy = await hoyCon(c.jefe1, `?equipo=${c.equipo1}`);
    const ids = hoy.del_dia.map((i) => i.serie_id);
    expect(ids).toContain(delJefe.id);
    expect(ids).toContain(delMiembro.id);
    expect(ids).not.toContain(deOtroEquipo.id);
    expect(new Set(hoy.del_dia.flatMap((i) => idsACargo(i.a_cargo)))).toEqual(new Set([c.jefe1.id, c.miembro1.id]));
    expect(hoy.del_dia.find((i) => i.serie_id === delJefe.id)).toMatchObject({
      a_cargo: aCargoDe([c.jefe1.id, "Ana Jefa Uno"]), puede_resolver: true,
    });
    expect(hoy.del_dia.find((i) => i.serie_id === delMiembro.id)).toMatchObject({
      a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]), puede_resolver: false,
    });
    expect(await estadoDe(c.jefe1, `?equipo=${c.equipo2}`)).toEqual([404, "no_encontrado"]);
    expect(await estadoDe(c.miembro1, `?equipo=${c.equipo1}`)).toEqual([404, "no_encontrado"]);
  });

  it("el administrador con ?equipo= del equipo 2 ve el equipo 2; un equipo inexistente → 404", async () => {
    const s = await crearSerie(c.jefe2, diaria("Del jefe dos"));
    const otra = await crearSerie(c.miembro1, diaria("Fuera del equipo dos"));
    const hoy = await hoyCon(c.admin, `?equipo=${c.equipo2}`);
    const ids = hoy.del_dia.map((i) => i.serie_id);
    expect(ids).toContain(s.id);
    expect(ids).not.toContain(otra.id);
    expect(
      hoy.del_dia.every((i) => idsACargo(i.a_cargo).some((id) => [c.jefe2.id, c.miembro2.id].includes(id))),
    ).toBe(true);
    // El administrador puede resolver cualquier ocurrencia.
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)?.puede_resolver).toBe(true);
    expect(await estadoDe(c.admin, "?equipo=999999999")).toEqual([404, "no_encontrado"]);
  });

  it("parámetros inválidos → 422: los dos a la vez (en equipo) y un id que no es entero positivo", async () => {
    const ambos = await como(c.jefe1, "GET", `/api/hoy?usuario=${c.jefe1.id}&equipo=${c.equipo1}`);
    expect([ambos.status, (await errorDe(ambos)).campo]).toEqual([422, "equipo"]);
    const texto = await como(c.jefe1, "GET", "/api/hoy?usuario=abc");
    expect([texto.status, (await errorDe(texto)).campo]).toEqual([422, "usuario"]);
  });

  it("carga categoría, nombres, subtareas (con la hecha) y el motivo de la fila", async () => {
    const categoria = sembrarCategoria(c.equipo1, "Mantenimiento", "#aa3300");
    const s = await crearSerie(c.miembro1, diaria("Con todo"));
    const omitida = await crearSerie(c.miembro1, diaria("Omitida hoy"));
    sql(`UPDATE series SET categoria_id = ${lit(categoria)}, creador_id = ${lit(c.jefe1.id)}
         WHERE id = ${lit(s.id)}`);
    const primera = sembrarSubtarea(s.id, "Primera", 1);
    const segunda = sembrarSubtarea(s.id, "Segunda", 2);
    const ocurrencia = sembrarOcurrencia({ serieId: s.id, fechaOriginal: "2026-11-10", estado: "pendiente" });
    sql(`INSERT INTO subtareas_hechas (ocurrencia_id, subtarea_id) VALUES (${lit(ocurrencia)}, ${lit(segunda)})`);
    sembrarOcurrencia({
      serieId: omitida.id, fechaOriginal: "2026-11-10", estado: "omitida", motivo: "Sin material",
    });
    const hoy = await hoyDe(c.miembro1);
    expect(hoy.del_dia.find((i) => i.serie_id === s.id)).toMatchObject({
      categoria: { id: categoria, nombre: "Mantenimiento", color: "#aa3300" },
      asignada: true, creador_nombre: "Ana Jefa Uno", a_cargo: aCargoDe([c.miembro1.id, "Beto Miembro Uno"]),
      version: 1,
      subtareas: [
        { id: primera, titulo: "Primera", hecha: false },
        { id: segunda, titulo: "Segunda", hecha: true },
      ],
    });
    expect(hoy.del_dia.find((i) => i.serie_id === omitida.id)).toMatchObject({
      situacion: "omitida", motivo: "Sin material",
    });
  });

  it("una serie eliminada oculta lo pendiente y conserva lo completado", async () => {
    const pendiente = await crearSerie(c.miembro2, diaria("Eliminada pendiente"));
    const completada = await crearSerie(c.miembro2, diaria("Eliminada completada"));
    expect((await resolver(c.miembro2, completada.id, "2026-11-10", { accion: "completar", version: 0 })).status)
      .toBe(200);
    sql(`UPDATE series SET eliminada_en = '2026-11-10T18:00:00Z'
         WHERE id IN (${lit(pendiente.id)}, ${lit(completada.id)})`);
    const hoy = await hoyDe(c.miembro2);
    expect(hoy.del_dia.find((i) => i.serie_id === pendiente.id)).toBeUndefined();
    expect(hoy.del_dia.find((i) => i.serie_id === completada.id)).toMatchObject({
      situacion: "completada", puede_resolver: false, puede_editar: false,
    });
  });

  it("deuda de la fase 1: una serie terminada hace 120 días con una pospuesta para hoy aparece", async () => {
    const s = await crearSerie(c.miembro2, diaria("Terminada hace 120 días", {
      fecha_inicio: "2026-07-01", fecha_fin: "2026-07-13", arrastrar: false,
    }));
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-07-13", estado: "pospuesta", fechaNueva: "2026-11-10",
      motivo: "Faltó el proveedor",
    });
    const hoy = await hoyDe(c.miembro2);
    expect(hoy.del_dia.filter((i) => i.serie_id === s.id)).toMatchObject([{
      fecha_original: "2026-07-13", fecha_efectiva: "2026-11-10", situacion: "pendiente", pospuesta: true,
      motivo: "Faltó el proveedor",
    }]);
  });
});
