import { describe, expect, it } from "vitest";
import { serieDetalle } from "../pruebas/actividades";
import { arrastrePorDefecto, camposRegla, estadoDeSerie, reglaEnPalabras, reglaInicial, siNoHabilPorDefecto, TIPOS } from "./regla";

const regla = (parcial: Parameters<typeof serieDetalle>[0]) => serieDetalle({ regla_intervalo: null, ...parcial });

describe("reglaEnPalabras", () => {
  it.each([
    [{ regla_tipo: "unica", fecha_inicio: "2026-11-17" }, "Una sola vez, el 17 de noviembre de 2026"],
    [{ regla_tipo: "diaria", regla_intervalo: 1 }, "Cada día"],
    [{ regla_tipo: "diaria", regla_intervalo: 3 }, "Cada 3 días"],
    [{ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1 | 8 }, "Cada semana, los lunes y jueves"],
    [{ regla_tipo: "semanal", regla_intervalo: 2, regla_dias_semana: 1 | 4 | 16 }, "Cada 2 semanas, los lunes, miércoles y viernes"],
    [{ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 32 | 64 }, "Cada semana, los sábados y domingos"],
    [{ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 127 }, "Cada semana, todos los días"],
    [{ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 17 }, "Cada mes, el día 17"],
    [{ regla_tipo: "mensual_dia", regla_intervalo: 3, regla_dia_mes: 31 }, "Cada 3 meses, el último día"],
    [{ regla_tipo: "mensual_posicion", regla_intervalo: 1, regla_posicion: -1, regla_dias_semana: 16 }, "El último viernes de cada mes"],
    [{ regla_tipo: "mensual_posicion", regla_intervalo: 2, regla_posicion: 1, regla_dias_semana: 1 }, "El primer lunes de cada 2 meses"],
    [{ regla_tipo: "anual", regla_mes: 3, regla_dia_mes: 5 }, "Cada año, el 5 de marzo"],
  ] as const)("%o → %s", (parcial, texto) => {
    expect(reglaEnPalabras(regla(parcial))).toBe(texto);
  });
});

describe("estadoDeSerie", () => {
  it.each([
    { regla_tipo: "unica" },
    { regla_tipo: "diaria", regla_intervalo: 2 },
    { regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 9 },
    { regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 31 },
    { regla_tipo: "mensual_dia", regla_intervalo: 4, regla_dia_mes: 12 },
    { regla_tipo: "mensual_posicion", regla_intervalo: 1, regla_posicion: 3, regla_dias_semana: 2 },
    { regla_tipo: "anual", regla_mes: 11, regla_dia_mes: 17 },
  ] as const)("es el inverso de camposRegla: %o", (parcial) => {
    const serie = regla(parcial);
    const { regla_tipo, regla_intervalo, regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes } = serie;
    const esperados = Object.fromEntries(Object.entries({ regla_tipo, regla_intervalo, regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes }).filter(([, v]) => v !== null));
    expect(camposRegla(estadoDeSerie(serie))).toStrictEqual(esperados);
  });

  it("un día 31 por mes es «el último día»", () => {
    expect(estadoDeSerie(regla({ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 31 })).diaMes).toBe("ultimo");
  });
});

describe("Cada día hábil y si cae en día no hábil", () => {
  const habil = { regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 31, si_no_habil: "saltar" } as const;

  it("va después de «Cada día» y viaja como semanal de lunes a viernes con «saltar»", () => {
    expect(TIPOS.map((t) => t.texto).slice(1, 4)).toEqual(["Cada día", "Cada día hábil", "Cada semana"]);
    expect(camposRegla(reglaInicial("2026-11-10", "habil"))).toStrictEqual(habil);
    expect(arrastrePorDefecto("habil")).toBe(false);
  });

  it("ida y vuelta: esa combinación se reconoce venga de donde venga", () => {
    const serie = regla(habil);
    expect(estadoDeSerie(serie).tipo).toBe("habil");
    expect(camposRegla(estadoDeSerie(serie))).toStrictEqual(habil);
    expect(reglaEnPalabras(serie)).toBe("Cada día hábil");
  });

  it("de lunes a viernes con «igual», o cada dos semanas, sigue como «Cada semana»", () => {
    expect(estadoDeSerie(regla({ ...habil, si_no_habil: "igual" })).tipo).toBe("semanal");
    expect(estadoDeSerie(regla({ ...habil, regla_intervalo: 2 })).tipo).toBe("semanal");
  });

  it.each([
    ["diaria", "saltar"],
    ["semanal", "saltar"],
    ["habil", "saltar"],
    ["mensual_dia", "siguiente"],
    ["mensual_posicion", "siguiente"],
    ["anual", "siguiente"],
    ["unica", "igual"],
  ] as const)("por omisión, %s → %s", (tipo, valor) => {
    expect(siNoHabilPorDefecto(tipo)).toBe(valor);
    expect(reglaInicial("2026-11-10", tipo).siNoHabil).toBe(valor);
  });

  it("si_no_habil solo viaja cuando no es el de omisión", () => {
    const inicial = reglaInicial("2026-11-10", "diaria");
    expect(camposRegla(inicial)).not.toHaveProperty("si_no_habil");
    expect(camposRegla({ ...inicial, siNoHabil: "igual" })).toHaveProperty("si_no_habil", "igual");
    expect(camposRegla({ ...reglaInicial("2026-11-10"), siNoHabil: "saltar" })).toStrictEqual({ regla_tipo: "unica" });
  });

  it.each([
    [{ regla_tipo: "diaria", regla_intervalo: 1, si_no_habil: "siguiente" }, "Cada día; si cae en día no hábil, pasa al día hábil siguiente"],
    [{ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15, si_no_habil: "anterior" }, "Cada mes, el día 15; si cae en día no hábil, pasa al día hábil anterior"],
    [{ regla_tipo: "anual", regla_mes: 3, regla_dia_mes: 5, si_no_habil: "saltar" }, "Cada año, el 5 de marzo; si cae en día no hábil, no toca esa vez"],
    [{ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1, si_no_habil: "igual" }, "Cada semana, los lunes; si cae en día no hábil, se hace ese día"],
  ] as const)("en palabras: %o", (parcial, texto) => {
    expect(reglaEnPalabras(regla(parcial))).toBe(texto);
  });
});
