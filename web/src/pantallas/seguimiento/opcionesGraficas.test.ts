// Opciones de las gráficas de Estadísticas: funciones puras, probadas sin ECharts.
import { describe, expect, it } from "vitest";
import type { GrupoEstadisticas, Resumen, Tramo } from "../../api/seguimiento";
import { type ColoresTema, etiquetaTramo, opcionesATiempo, opcionesPorCategoria, opcionesPorPersona, opcionesPorTramo, porcentajeTexto } from "./opcionesGraficas";

const COLORES: ColoresTema = {
  exito: "#33388f",
  tinta: "#16201c",
  tinta2: "#3c4a44",
  tinta3: "#4f5d57",
  campo: "#edf1ee",
  tarjeta: "#f5f8f5",
  impresa: "#1b5a51",
  reglaFuerte: "#8a958f",
  fuenteTexto: "Atkinson Hyperlegible Next, sans-serif",
  fuenteRegistro: "Atkinson Hyperlegible Mono, monospace",
  categorias: { petroleo: "#1d7f85", ocre: "#a8740f" },
};

function resumen(parcial: Partial<Resumen> = {}): Resumen {
  return { esperadas: 36, completadas: 33, a_tiempo: 31, tarde: 2, omitidas: 0, sin_resolver: 3, porcentaje: 33 / 36, ...parcial };
}

const SIN_NADA = resumen({ esperadas: 0, completadas: 0, a_tiempo: 0, tarde: 0, sin_resolver: 0, porcentaje: null });

// Lo que interesa de las opciones, sin pelear con la unión de tipos de ECharts.
type Suelta = any;
const series = (o: unknown) => (o as Suelta).baseOption?.series ?? (o as Suelta).series;
const raiz = (o: unknown) => (o as Suelta).baseOption ?? o;
const serie = (o: unknown, id: string) => series(o).find((s: Suelta) => s.id === id);

describe("opcionesGraficas", () => {
  it("porcentaje_null_es_sin_datos", () => {
    expect(porcentajeTexto(null)).toBe("Sin datos");
    expect(porcentajeTexto(0.8)).toBe("80 %");
    expect(porcentajeTexto(0)).toBe("0 %");
    expect(porcentajeTexto(1)).toBe("100 %");
    // Nunca "100 %" si falta algo, ni "0 %" si hubo algo.
    expect(porcentajeTexto(0.996)).toBe("99 %");
    expect(porcentajeTexto(0.003)).toBe("1 %");
  });

  it("opciones_usan_los_colores_del_tema_y_decal", () => {
    const tramos: Tramo[] = [
      { desde: "2026-11-09", hasta: "2026-11-15", resumen: resumen() },
      { desde: "2026-11-16", hasta: "2026-11-22", resumen: resumen({ esperadas: 14, completadas: 9, a_tiempo: 9, tarde: 0, sin_resolver: 5, porcentaje: 9 / 14 }) },
    ];
    const o = opcionesPorTramo(tramos, COLORES, { tipo: "semana", hoy: "2026-11-17" });
    // aria y decal activados.
    expect(raiz(o).aria).toMatchObject({ enabled: true, decal: { show: true } });
    expect(raiz(o).animation).toBe(false);
    // A tiempo: lleno en tinta de sello, sin textura.
    expect(serie(o, "a_tiempo").itemStyle).toMatchObject({ color: COLORES.exito, decal: { color: "transparent" } });
    // Tarde: rayado en la misma tinta, con borde (nunca ámbar).
    const tarde = serie(o, "tarde").itemStyle;
    expect(tarde).toMatchObject({ borderColor: COLORES.exito, decal: { symbol: "rect", color: COLORES.exito } });
    expect(tarde.decal.rotation).not.toBe(0);
    // Sin resolver: hueco sobre `campo` con borde `tinta-3`.
    expect(serie(o, "sin_resolver").itemStyle).toMatchObject({ color: COLORES.campo, borderColor: COLORES.tinta3, decal: { color: "transparent" } });
    // Lo lleno es el porcentaje: cada parte es una fracción de lo que contaba.
    expect(serie(o, "a_tiempo").data[0]).toBeCloseTo(31 / 36);
    expect(serie(o, "tarde").data[1]).toBe("-");
    expect(serie(o, "sin_resolver").data[1]).toBeCloseTo(5 / 14);
    // Etiquetas tecleadas a la izquierda (la de la semana en curso, en tinta impresa) y la cifra a la derecha.
    const [izquierda, derecha] = raiz(o).yAxis;
    expect(izquierda.data).toStrictEqual(["9–15 nov", "16 nov–hoy"]);
    expect(izquierda.axisLabel.formatter("16 nov–hoy", 1)).toBe("{curso|16 nov–hoy}");
    expect(izquierda.axisLabel.rich.curso.color).toBe(COLORES.impresa);
    expect(izquierda.axisLabel.fontFamily).toBe(COLORES.fuenteRegistro);
    expect(derecha.axisLabel.formatter(derecha.data[0], 0)).toBe("{p|92 %}\n{n|33/36}");

    const cinta = opcionesATiempo(resumen(), COLORES);
    expect(raiz(cinta).aria).toMatchObject({ enabled: true, decal: { show: true } });
    expect(serie(cinta, "a_tiempo").itemStyle.color).toBe(COLORES.exito);
    expect(serie(cinta, "tarde").itemStyle.decal.color).toBe(COLORES.exito);
    expect(serie(cinta, "a_tiempo").data).toStrictEqual([31]);
  });

  it("tramo_sin_nada_que_contar_es_una_caja_sin_datos", () => {
    const o = opcionesPorTramo([{ desde: "2026-11-22", hasta: "2026-11-28", resumen: SIN_NADA }], COLORES, { tipo: "semana", hoy: "2026-11-17" });
    expect(serie(o, "a_tiempo").data).toStrictEqual(["-"]);
    const sinDatos = serie(o, "sin_datos");
    expect(sinDatos.data).toStrictEqual([1]);
    expect(sinDatos.itemStyle).toMatchObject({ borderType: "dashed", borderColor: COLORES.reglaFuerte });
    expect(sinDatos.label.formatter).toBe("Sin datos");
    const derecha = raiz(o).yAxis[1];
    expect(derecha.axisLabel.formatter(derecha.data[0], 0)).toBe("{p|—}");
  });

  it("etiquetas_de_tramos", () => {
    const hoy = "2026-11-17";
    expect(etiquetaTramo({ desde: "2026-09-01", hasta: "2026-09-06" }, "semana", hoy)).toBe("1–6 sep");
    expect(etiquetaTramo({ desde: "2026-09-28", hasta: "2026-10-04" }, "semana", hoy)).toBe("28 sep–4 oct");
    expect(etiquetaTramo({ desde: "2026-11-16", hasta: "2026-11-22" }, "semana", hoy)).toBe("16 nov–hoy");
    expect(etiquetaTramo({ desde: "2026-11-17", hasta: "2026-11-22" }, "semana", hoy)).toBe("hoy");
    expect(etiquetaTramo({ desde: "2026-11-22", hasta: "2026-11-22" }, "semana", hoy)).toBe("22 nov");
    // Meses: completo, por su nombre; el de otro año, con el año; recortado o en curso, como rango.
    expect(etiquetaTramo({ desde: "2026-09-01", hasta: "2026-09-30" }, "mes", hoy)).toBe("sep");
    expect(etiquetaTramo({ desde: "2025-12-01", hasta: "2025-12-31" }, "mes", hoy)).toBe("dic 2025");
    expect(etiquetaTramo({ desde: "2026-09-15", hasta: "2026-09-30" }, "mes", hoy)).toBe("15–30 sep");
    expect(etiquetaTramo({ desde: "2026-11-01", hasta: "2026-11-30" }, "mes", hoy)).toBe("1 nov–hoy");
  });

  it("personas_y_categorias_con_nombre_y_muestra", () => {
    const grupos: GrupoEstadisticas[] = [
      { id: 3, nombre: "Respaldos", color: "petroleo", resumen: resumen() },
      { id: null, nombre: "Sin categoría", color: null, resumen: resumen() },
    ];
    const cat = opcionesPorCategoria(grupos, COLORES);
    const izquierda = raiz(cat).yAxis[0];
    expect(izquierda.data).toStrictEqual(["Respaldos", "Sin categoría"]);
    expect(izquierda.axisLabel.formatter("Respaldos", 0)).toBe("{m0|}{nombre| Respaldos}");
    expect(izquierda.axisLabel.rich.m0.backgroundColor).toBe(COLORES.categorias.petroleo);
    // Sin categoría: muestra hueca y punteada.
    expect(izquierda.axisLabel.rich.m1).toMatchObject({ borderType: "dashed", backgroundColor: "transparent" });
    // En una gráfica angosta el nombre sube arriba de la barra.
    expect((cat as Suelta).media[0].query.maxWidth).toBeGreaterThan(0);
    expect((cat as Suelta).media[0].option.yAxis[0].axisLabel.inside).toBe(true);

    const per = opcionesPorPersona([{ id: 7, nombre: "Ana López", color: null, resumen: resumen(), como_suplente: null }], COLORES);
    expect(raiz(per).yAxis[0].axisLabel.formatter("Ana López", 0)).toBe("{nombre|Ana López}");
    expect(serie(per, "tarde").itemStyle.decal.color).toBe(COLORES.exito);
    // Quien cubrió a alguien lleva debajo su renglón "como suplente".
    const conSuplencia = opcionesPorPersona(
      [
        { id: 7, nombre: "Ana López", color: null, resumen: resumen(), como_suplente: resumen({ esperadas: 4 }) },
        { id: 9, nombre: "Diego Robles", color: null, resumen: resumen(), como_suplente: null },
      ],
      COLORES,
    );
    expect(raiz(conSuplencia).yAxis[0].data).toStrictEqual(["Ana López", "como suplente", "Diego Robles"]);
  });
});
