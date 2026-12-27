// Contenido del reporte en PDF: lo que se escribe en la hoja, armado del `Reporte` de la API
// sin tocar jsPDF ni el DOM.
import { describe, expect, it } from "vitest";
import type { FilaSeguimiento, Reporte, Resumen } from "../../api/seguimiento";
import { aCargoDe } from "../../pruebas/actividades";
import { contenidoPdf, nombrePdf } from "./contenidoPdf";

const NBSP = " ";

function resumen(parcial: Partial<Resumen> = {}): Resumen {
  return { esperadas: 504, completadas: 429, a_tiempo: 393, tarde: 36, omitidas: 23, sin_resolver: 52, porcentaje: 429 / 481, ...parcial };
}

function fila(parcial: Partial<FilaSeguimiento> = {}): FilaSeguimiento {
  return {
    serie_id: 1,
    titulo: "Verificar el respaldo nocturno",
    fecha_original: "2026-09-01",
    fecha_efectiva: "2026-09-01",
    vence: "2026-09-01",
    plazo_dias: 1,
    hora: "08:00",
    situacion: "completada",
    a_tiempo: true,
    pospuesta: false,
    movida_por: null,
    a_cargo: aCargoDe(7, "Andrés Valdez"),
    equipo_nombre: "Sistemas",
    categoria: { id: 3, nombre: "Respaldos", color: "petroleo" },
    prioridad: "media",
    completada_el: "2026-09-01",
    completada_hora: "08:09",
    completada_por: { id: 7, nombre: "Andrés Valdez" },
    motivo: null,
    comentario: null,
    serie_eliminada: false,
    cubre_a: null,
    cubierta_por_nombre: null,
    cubierta_por_mi: false,
    ...parcial,
  };
}

function reporte(parcial: { de_quien?: string; filtros?: string[]; total?: Resumen; filas?: FilaSeguimiento[] } = {}): Reporte {
  const total = parcial.total ?? resumen();
  return {
    encabezado: { de_quien: parcial.de_quien ?? "Equipo Sistemas", desde: "2026-09-01", hasta: "2026-11-17", filtros: parcial.filtros ?? [], generado: "17/11/2026 13:45" },
    estadisticas: {
      desde: "2026-09-01",
      hasta: "2026-11-17",
      hoy: "2026-11-17",
      total,
      por_semana: [{ desde: "2026-09-01", hasta: "2026-09-06", resumen: total }],
      por_mes: [{ desde: "2026-09-01", hasta: "2026-09-30", resumen: total }],
      por_persona: [
        { id: 7, nombre: "Andrés Valdez", color: null, resumen: resumen({ completadas: 104, tarde: 6, esperadas: 118, omitidas: 4, porcentaje: 104 / 114 }), como_suplente: null },
        { id: 8, nombre: "Iván Ruiz", color: null, resumen: resumen({ esperadas: 0, completadas: 0, a_tiempo: 0, tarde: 0, omitidas: 0, sin_resolver: 0, porcentaje: null }), como_suplente: null },
      ],
      por_categoria: [],
      rachas: [],
    },
    filas: parcial.filas ?? [fila()],
  };
}

describe("contenidoPdf", () => {
  it("contenido_tiene_encabezado_periodo_filtros_y_resumen", () => {
    const c = contenidoPdf(reporte({ filtros: ["Texto: revisión", "Estado: tarde"] }));
    expect(c.titulo).toBe("Reporte de actividades");
    expect(c.subtitulo).toBe("Equipo Sistemas · del 01/09/2026 al 17/11/2026");
    expect(c.filtros).toEqual(["Texto: revisión", "Estado: tarde"]);
    expect(c.generado).toBe("17/11/2026 13:45");
    expect(c.resumen).toEqual([
      ["Esperadas", "504"],
      ["Completadas", "429"],
      ["Omitidas (no cuentan)", "23"],
      ["Sin resolver", "52"],
    ]);
    expect(c.frase.map((p) => p.texto).join("")).toBe(`El equipo cumplió el 89${NBSP}%: completó 429 de 481 fechas, 36 de ellas tarde.`);
    expect(c.frase.filter((p) => p.negrita).map((p) => p.texto)).toEqual([`89${NBSP}%`, "429 de 481"]);
    // La cinta y la tabla corta "Por persona" (alcance de equipo).
    expect(c.pieCinta).toEqual([
      ["A tiempo", `393 · 92${NBSP}%`],
      ["Tarde", `36 · 8${NBSP}%`],
    ]);
    expect(c.porPersona?.columnas).toEqual(["Persona", "Cumpl.", "Tarde"]);
    expect(c.porPersona?.filas[0]).toEqual(["Andrés Valdez", `91${NBSP}%`, "6"]);
    // La tabla de actividades.
    expect(c.columnas).toEqual(["Fecha", "Actividad", "A cargo de", "Categoría", "Estado", "Terminada", "Motivo o comentario"]);
    expect(c.filas).toEqual([["01/09/2026", "Verificar el respaldo nocturno", "Andrés Valdez", "Respaldos", "Completada, a tiempo", "01/09 08:09", "—"]]);
    expect(c.vacio).toBeNull();
    expect(nombrePdf(reporte())).toBe("kairos-2026-09-01-a-2026-11-17.pdf");
  });

  it("una fecha movida lo dice en corto junto al estado; una pospuesta, no", () => {
    const filas = [
      fila({ fecha_original: "2026-08-30", movida_por: "domingo" }),
      fila({ fecha_original: "2026-08-30", pospuesta: true }),
      fila(),
    ];
    expect(contenidoPdf(reporte({ filas })).filas.map((f) => f[4])).toEqual(["Completada, a tiempo (pasó del 30/08)", "Completada, a tiempo (pospuesta del 30/08)", "Completada, a tiempo"]);
  });

  it("filtros_vacios_frase_de_quien_y_filas_con_estados", () => {
    const filas = [
      fila({ a_tiempo: false, pospuesta: true, fecha_original: "2026-09-01", fecha_efectiva: "2026-09-03", completada_el: "2026-09-04", completada_hora: "12:30", motivo: "Faltaban los datos.", categoria: null }),
      fila({ situacion: "omitida", a_tiempo: null, completada_el: null, completada_hora: null, motivo: "Se hizo en agosto.", comentario: "Sin tóner." }),
      fila({ situacion: "atrasada", a_tiempo: null, completada_el: null, completada_hora: null, serie_eliminada: true }),
      fila({ situacion: "sin_resolver", a_tiempo: null, completada_el: null, completada_hora: null }),
    ];
    const c = contenidoPdf(reporte({ de_quien: "Mis actividades", filas }));
    expect(c.subtitulo).toBe("Mis actividades · del 01/09/2026 al 17/11/2026");
    expect(c.filtros).toEqual([]);
    expect(c.frase.map((p) => p.texto).join("")).toMatch(/^Cumpliste el 89\s%: completaste 429 de 481 fechas/);
    // Sin alcance de equipo no hay tabla por persona.
    expect(c.porPersona).toBeNull();
    expect(c.filas).toEqual([
      ["03/09/2026", "Verificar el respaldo nocturno", "Andrés Valdez", "Sin categoría", "Completada, tarde (pospuesta del 01/09)", "04/09 12:30", "Motivo: Faltaban los datos."],
      ["01/09/2026", "Verificar el respaldo nocturno", "Andrés Valdez", "Respaldos", "Omitida", "—", "Motivo: Se hizo en agosto. Comentario: Sin tóner."],
      ["01/09/2026", "Verificar el respaldo nocturno (eliminada)", "Andrés Valdez", "Respaldos", "Atrasada", "—", "—"],
      ["01/09/2026", "Verificar el respaldo nocturno", "Andrés Valdez", "Respaldos", "Sin resolver", "—", "—"],
    ]);
    expect(contenidoPdf(reporte({ de_quien: "Diego Robles" })).frase.map((p) => p.texto).join("")).toMatch(/^Diego Robles cumplió el 89\s%: completó/);
  });

  it("contenido_sin_filas_dice_sin_actividades", () => {
    const c = contenidoPdf(reporte({ filas: [] }));
    expect(c.filas).toEqual([]);
    expect(c.vacio).toBe("Sin actividades en este periodo con estos filtros.");
  });

  it("porcentaje_sin_datos", () => {
    const nada = resumen({ esperadas: 0, completadas: 0, a_tiempo: 0, tarde: 0, omitidas: 0, sin_resolver: 0, porcentaje: null });
    const c = contenidoPdf(reporte({ total: nada, filas: [] }));
    const frase = c.frase.map((p) => p.texto).join("");
    expect(frase).toBe("Sin datos: en este periodo al equipo no le tocó nada.");
    expect(frase).not.toMatch(/0\s%/);
    // Sin nada completado, la cinta no tiene cifras que dar.
    expect(c.pieCinta).toBeNull();
    // Una persona sin nada que contar dice "Sin datos", nunca "0 %".
    expect(c.porPersona?.filas[1]).toEqual(["Iván Ruiz", "Sin datos", "0"]);
    const omitido = resumen({ esperadas: 3, completadas: 0, a_tiempo: 0, tarde: 0, omitidas: 3, sin_resolver: 0, porcentaje: null });
    expect(contenidoPdf(reporte({ total: omitido })).frase.map((p) => p.texto).join("")).toBe("Sin datos: todo lo de este periodo se omitió.");
  });

  it("pdf_incluye_como_suplente", () => {
    const base = reporte();
    const [andres, ivan] = base.estadisticas.por_persona;
    const cubrio = resumen({ esperadas: 4, completadas: 2, a_tiempo: 1, tarde: 1, omitidas: 0, sin_resolver: 2, porcentaje: 0.5 });
    const c = contenidoPdf({ ...base, estadisticas: { ...base.estadisticas, por_persona: [{ ...andres, como_suplente: cubrio }, ivan] } });
    // Debajo de la persona, su línea "como suplente" con sus cifras (como el Excel).
    expect(c.porPersona?.filas).toEqual([
      ["Andrés Valdez", `91${NBSP}%`, "6"],
      ["como suplente", `50${NBSP}%`, "1"],
      ["Iván Ruiz", "Sin datos", "0"],
    ]);
    expect(c.porPersona?.suplente).toEqual([1]);
  });

  it("periodo_largo_usa_meses_en_la_grafica", () => {
    const corto = contenidoPdf(reporte());
    expect(corto.tramos.titulo).toBe("Cumplimiento por semana");
    expect(corto.tramos.tipo).toBe("semana");
    const r = reporte();
    r.estadisticas.por_semana = Array.from({ length: 20 }, () => r.estadisticas.por_semana[0]);
    const largo = contenidoPdf(r);
    expect(largo.tramos.titulo).toBe("Cumplimiento por mes");
    expect(largo.tramos.lista).toBe(r.estadisticas.por_mes);
  });
});
