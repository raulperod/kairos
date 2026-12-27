// Respuestas compactas de las herramientas: solo lo que la IA necesita.
import { describe, expect, it } from "vitest";
import { compactarDetalle, compactarItem, compactarSerie, hoyEnZona } from "./compacto";

/** Un `Item` completo de `GET /api/hoy`, con datos de otras personas que no deben salir. */
function item(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serie_id: 41,
    titulo: "Revisar facturas",
    hora: "09:30",
    duracion_min: 30,
    prioridad: "alta",
    fecha_original: "2026-11-10",
    fecha_efectiva: "2026-11-12",
    situacion: "pendiente",
    a_tiempo: null,
    pospuesta: true,
    comentario: "nota privada",
    completada_hora: null,
    completada_por: null,
    version: 3,
    a_cargo: { tipo: "personas", personas: [{ id: 7, nombre: "Otra Persona" }] },
    asignada: true,
    creador_nombre: "Jefa",
    categoria: { id: 2, nombre: "Soporte", color: "#00f" },
    subtareas: [{ id: 1, titulo: "Paso", hecha: false }],
    motivo: "viaje",
    atraso: null,
    puede_resolver: true,
    puede_editar: false,
    ...extra,
  };
}

describe("compactarItem", () => {
  it("deja solo actividad_id, titulo, fecha, estado, prioridad, hora y categoria", () => {
    const sinPosponer = item({ fecha_efectiva: "2026-11-10", pospuesta: false, comentario: null, motivo: null });
    expect(compactarItem(sinPosponer)).toEqual({
      actividad_id: 41,
      titulo: "Revisar facturas",
      fecha: "2026-11-10",
      estado: "pendiente",
      prioridad: "alta",
      hora: "09:30",
      categoria: "Soporte",
    });
  });

  it("item con vence distinto de la fecha trae vence; igual no lo trae", () => {
    expect(compactarItem(item({ vence: "2026-11-12", plazo_dias: 3 }))).toMatchObject({ fecha: "2026-11-10", vence: "2026-11-12" });
    const igual = compactarItem(item({ vence: "2026-11-10", plazo_dias: 1 }));
    expect(igual).not.toHaveProperty("vence");
    expect(igual).not.toHaveProperty("plazo_dias");
    expect(compactarItem(item({ vence: "2026-11-13", plazo_dias: 4 }))).not.toHaveProperty("plazo_dias");
  });

  it("omite hora y categoria cuando no hay", () => {
    const compacto = compactarItem(
      item({ hora: null, categoria: null, fecha_efectiva: "2026-11-10", pospuesta: false, comentario: null, motivo: null }),
    );
    expect(Object.keys(compacto).sort()).toEqual(["actividad_id", "estado", "fecha", "prioridad", "titulo"]);
  });

  it("también compacta una fila de la búsqueda", () => {
    const fila = {
      serie_id: 5, titulo: "Junta", fecha_original: "2026-11-01", fecha_efectiva: "2026-11-01", hora: null,
      situacion: "completada", a_tiempo: true, pospuesta: false, prioridad: "media",
      a_cargo: { tipo: "equipo", equipo: { id: 1, nombre: "Equipo" } }, equipo_nombre: "Equipo",
      categoria: null, completada_el: "2026-11-01", completada_hora: "10:00",
      completada_por: { id: 9, nombre: "Alguien" }, motivo: null, comentario: "x", serie_eliminada: false,
    };
    expect(compactarItem(fila)).toEqual({
      actividad_id: 5, titulo: "Junta", fecha: "2026-11-01", estado: "completada", prioridad: "media",
      tiene_comentario: true,
    });
  });

  it("pospuesta: lleva pospuesta_a (la fecha vigente) y el motivo", () => {
    const compacto = compactarItem(item());
    expect(compacto).toMatchObject({ fecha: "2026-11-10", pospuesta_a: "2026-11-12", motivo: "viaje" });
  });

  it("omitida con motivo: lleva motivo y no pospuesta_a", () => {
    const compacto = compactarItem(
      item({ situacion: "omitida", fecha_efectiva: "2026-11-10", pospuesta: false, motivo: "No aplica", comentario: null }),
    );
    expect(compacto).toMatchObject({ estado: "omitida", motivo: "No aplica" });
    expect(compacto).not.toHaveProperty("pospuesta_a");
    expect(compacto).not.toHaveProperty("tiene_comentario");
  });

  it("con comentario: tiene_comentario true, sin el texto", () => {
    const compacto = compactarItem(item({ comentario: "nota privada" }));
    expect(compacto.tiene_comentario).toBe(true);
    expect(JSON.stringify(compacto)).not.toContain("nota privada");
    expect(compacto).not.toHaveProperty("comentario");
  });

  it("sin posponer, sin motivo y sin comentario: ninguno de los tres", () => {
    const compacto = compactarItem(item({ fecha_efectiva: "2026-11-10", pospuesta: false, motivo: null, comentario: null }));
    expect(compacto).not.toHaveProperty("pospuesta_a");
    expect(compacto).not.toHaveProperty("motivo");
    expect(compacto).not.toHaveProperty("tiene_comentario");
    // Un comentario vacío tampoco cuenta.
    expect(compactarItem(item({ comentario: "" }))).not.toHaveProperty("tiene_comentario");
  });
});

describe("fecha movida por un festivo o un fin de semana", () => {
  /** El sábado 15 de mayo de 2027 pasa al lunes 17. */
  const movida = (extra: Record<string, unknown> = {}) =>
    item({
      fecha_original: "2027-05-15", fecha_efectiva: "2027-05-17", pospuesta: false, movida_por: "sábado",
      motivo: null, comentario: null, ...extra,
    });

  it("una_movida_no_es_pospuesta", () => {
    const compacto = compactarItem(movida());
    expect(compacto).toMatchObject({ fecha: "2027-05-15", pasa_a: "2027-05-17", movida_por: "sábado" });
    expect(compacto).not.toHaveProperty("pospuesta_a");
  });

  it("una movida de plazo de un día lleva vence: el día al que pasó", () => {
    expect(compactarItem(movida({ vence: "2027-05-17", plazo_dias: 1 })).vence).toBe("2027-05-17");
  });

  it("sin movida_por (se quitó el festivo después de resolverla) conserva pasa_a", () => {
    const compacto = compactarItem(movida({ situacion: "completada", movida_por: null }));
    expect(compacto.pasa_a).toBe("2027-05-17");
    expect(compacto).not.toHaveProperty("movida_por");
    expect(compacto).not.toHaveProperty("pospuesta_a");
  });

  it("una pospuesta conserva pospuesta_a, sin pasa_a ni movida_por", () => {
    const compacto = compactarItem(item({ movida_por: null }));
    expect(compacto.pospuesta_a).toBe("2026-11-12");
    expect(compacto).not.toHaveProperty("pasa_a");
    expect(compacto).not.toHaveProperty("movida_por");
  });

  it("el detalle: próximas con su original, historial movido y si_no_habil", () => {
    const serie = {
      id: 41, titulo: "X", prioridad: "baja", regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15,
      si_no_habil: "siguiente", fecha_inicio: "2027-05-01",
    };
    const r = compactarDetalle({
      serie,
      proximas: ["2027-05-17", "2027-06-15"],
      proximas_detalle: [
        { fecha: "2027-05-17", original: "2027-05-15", movida_por: "sábado" },
        { fecha: "2027-06-15", original: "2027-06-15", movida_por: null },
      ],
      ocurrencia: movida(),
      historial: [
        { fecha_original: "2027-05-01", fecha_efectiva: "2027-05-03", pospuesta: false, movida_por: "Día del Trabajo", situacion: "completada" },
        { fecha_original: "2027-04-15", fecha_efectiva: "2027-04-20", pospuesta: true, movida_por: null, situacion: "completada" },
      ],
    });
    expect(r.repeticion).toEqual({ tipo: "mensual_dia", intervalo: 1, dia_mes: 15, si_no_habil: "siguiente" });
    expect(r.proximas).toEqual([
      { fecha: "2027-05-15", pasa_a: "2027-05-17", movida_por: "sábado" },
      { fecha: "2027-06-15" },
    ]);
    expect(r.ocurrencia).toMatchObject({ fecha: "2027-05-15", pasa_a: "2027-05-17", movida_por: "sábado" });
    expect(r.historial).toEqual([
      { fecha: "2027-05-01", pasa_a: "2027-05-03", movida_por: "Día del Trabajo", estado: "completada" },
      { fecha: "2027-04-15", estado: "completada" },
    ]);
  });

  it("un Kairos sin proximas_detalle (durante el despliegue) no mueve nada", () => {
    const r = compactarDetalle({ serie: { id: 1 }, proximas: ["2026-11-12"] });
    expect(r.proximas).toEqual([{ fecha: "2026-11-12" }]);
  });
});

describe("cubre_a", () => {
  it("compacta_conserva_cubre_a", () => {
    const cubierta = item({ cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López", cubierta_por_mi: true });
    const compacto = compactarItem(cubierta);
    expect(compacto).toMatchObject({ actividad_id: 41, cubre_a: "Laura Méndez" });
    expect(compacto).not.toHaveProperty("cubierta_por_nombre");
    expect(compacto).not.toHaveProperty("cubierta_por_mi");
    const detalle = compactarDetalle({
      serie: { id: 41, titulo: "X", prioridad: "baja", regla_tipo: "diaria", fecha_inicio: "2026-11-02" },
      ocurrencia: cubierta,
      historial: [
        { fecha_original: "2026-11-09", situacion: "completada", comentario: null, completada_por_nombre: "Ana López", cubre_a: "Laura Méndez" },
      ],
    });
    expect(detalle.ocurrencia).toMatchObject({ cubre_a: "Laura Méndez" });
    expect(detalle.historial).toEqual([
      { fecha: "2026-11-09", estado: "completada", completada_por: "Ana López", cubre_a: "Laura Méndez" },
    ]);
  });

  it("compacta_omite_cubre_a_nulo", () => {
    const sinCubrir = item({ cubre_a: null, cubierta_por_nombre: null, cubierta_por_mi: false });
    expect(compactarItem(sinCubrir)).not.toHaveProperty("cubre_a");
    const detalle = compactarDetalle({
      serie: { id: 41, titulo: "X", prioridad: "baja", regla_tipo: "diaria", fecha_inicio: "2026-11-02" },
      ocurrencia: sinCubrir,
      historial: [{ fecha_original: "2026-11-09", situacion: "pendiente", cubre_a: null }],
    });
    expect(detalle.ocurrencia).not.toHaveProperty("cubre_a");
    expect(detalle.historial).toEqual([{ fecha: "2026-11-09", estado: "pendiente" }]);
  });
});

describe("compactarSerie", () => {
  it("la serie recién escrita: id, título, fecha de inicio, prioridad, hora, categoría y repetición", () => {
    const serie = {
      id: 8, titulo: "Pagar luz", descripcion: "notas", hora: null, duracion_min: null, prioridad: "media",
      regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dias_semana: null, regla_dia_mes: 5,
      regla_posicion: null, regla_mes: null, fecha_inicio: "2026-12-05", fecha_fin: null, arrastrar: true,
      creador_id: 3, a_cargo: { tipo: "personas", personas: [{ id: 3, nombre: "Yo" }] }, equipo_id: 1,
      creado_en: "2026-12-01T00:00:00Z", categoria: { id: 2, nombre: "Casa", color: "#000" },
    };
    expect(compactarSerie(serie)).toEqual({
      actividad_id: 8, titulo: "Pagar luz", fecha: "2026-12-05", prioridad: "media", categoria: "Casa",
      repeticion: "mensual_dia",
    });
  });
});

describe("compactarDetalle", () => {
  it("notas, subtareas, repetición e historial; sin a_cargo ni ids de otras personas", () => {
    const detalle = {
      serie: {
        id: 41, titulo: "Revisar facturas", descripcion: "<b>ojo</b>", hora: "09:30", duracion_min: 30,
        prioridad: "alta", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 5, regla_dia_mes: null,
        regla_posicion: null, regla_mes: null, fecha_inicio: "2026-11-02", fecha_fin: null, arrastrar: true,
        creador_id: 7, a_cargo: { tipo: "personas", personas: [{ id: 7, nombre: "Otra Persona" }] },
        equipo_id: 1, creado_en: "x", categoria: { id: 2, nombre: "Soporte", color: "#00f" },
        creador_nombre: "Otra Persona", asignada: false, eliminada: false, equipo_nombre: "Equipo",
        serie_origen_id: null,
      },
      subtareas: [{ id: 1, titulo: "Paso uno", orden: 1 }],
      pausas: [],
      proximas: ["2026-11-12"],
      ocurrencia: item(),
      historial: [
        {
          fecha_original: "2026-11-03", fecha_efectiva: "2026-11-03", situacion: "completada", a_tiempo: true,
          pospuesta: false, motivo: null, comentario: "listo", completada_hora: "10:00",
          completada_el: "2026-11-03", completada_por_nombre: "Otra Persona",
        },
      ],
      permisos: { editar: true, resolver: true, borrar_definitivo: false },
      personas_del_equipo: null,
    };
    expect(compactarDetalle(detalle)).toEqual({
      actividad_id: 41,
      titulo: "Revisar facturas",
      notas: "<b>ojo</b>",
      prioridad: "alta",
      hora: "09:30",
      categoria: "Soporte",
      repeticion: { tipo: "semanal", intervalo: 1, dias_semana: 5 },
      fecha_inicio: "2026-11-02",
      subtareas: [{ subtarea_id: 1, titulo: "Paso uno", hecha: false }],
      proximas: [{ fecha: "2026-11-12" }],
      ocurrencia: {
        actividad_id: 41, titulo: "Revisar facturas", fecha: "2026-11-10", estado: "pendiente", prioridad: "alta",
        hora: "09:30", categoria: "Soporte", pospuesta_a: "2026-11-12", motivo: "viaje", comentario: "nota privada",
      },
      historial: [{ fecha: "2026-11-03", estado: "completada", comentario: "listo", completada_por: "Otra Persona" }],
    });
  });
});

describe("compactarDetalle: comentario y motivo de la ocurrencia", () => {
  const serie = { id: 41, titulo: "X", prioridad: "baja", regla_tipo: "unica", fecha_inicio: "2026-11-10" };

  it("la ocurrencia lleva el texto del comentario y el motivo", () => {
    const r = compactarDetalle({ serie, ocurrencia: item({ situacion: "omitida", comentario: "Le avisé", motivo: "Cerrado" }) });
    expect(r.ocurrencia).toMatchObject({ comentario: "Le avisé", motivo: "Cerrado" });
    expect(r.ocurrencia).not.toHaveProperty("tiene_comentario");
  });

  it("sin comentario ni motivo no los lleva", () => {
    const r = compactarDetalle({ serie, ocurrencia: item({ fecha_efectiva: "2026-11-10", comentario: null, motivo: null }) });
    expect(r.ocurrencia).not.toHaveProperty("comentario");
    expect(r.ocurrencia).not.toHaveProperty("motivo");
  });
});

describe("compactarDetalle con subtareas por día", () => {
  const serie = { id: 41, titulo: "X", prioridad: "baja", regla_tipo: "unica", fecha_inicio: "2026-11-10" };
  const subtareas = [{ id: 7, titulo: "Uno", orden: 1 }, { id: 9, titulo: "Dos", orden: 2 }];

  it("con ocurrencia, cada subtarea lleva `hecha`", () => {
    const ocurrencia = item({ subtareas: [{ id: 7, titulo: "Uno", hecha: true }, { id: 9, titulo: "Dos", hecha: false }] });
    const r = compactarDetalle({ serie, subtareas, ocurrencia });
    expect(r.subtareas).toEqual([
      { subtarea_id: 7, titulo: "Uno", hecha: true },
      { subtarea_id: 9, titulo: "Dos", hecha: false },
    ]);
  });

  it("sin fecha (sin ocurrencia) no hay `hecha`", () => {
    const r = compactarDetalle({ serie, subtareas });
    expect(r.subtareas).toEqual([{ subtarea_id: 7, titulo: "Uno" }, { subtarea_id: 9, titulo: "Dos" }]);
  });
});

describe("hoyEnZona", () => {
  it("la fecha en America/Hermosillo, aunque en UTC ya sea otro día", () => {
    // 2026-11-11T02:00Z son las 19:00 del 10 en Hermosillo (UTC−7).
    expect(hoyEnZona(new Date(Date.UTC(2026, 10, 11, 2, 0, 0)))).toBe("2026-11-10");
    expect(hoyEnZona(new Date(Date.UTC(2026, 10, 11, 7, 0, 0)))).toBe("2026-11-11");
  });
});
