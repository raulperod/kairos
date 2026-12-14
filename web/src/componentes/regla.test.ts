import { describe, expect, it } from "vitest";
import { serieDetalle } from "../pruebas/actividades";
import { camposRegla, estadoDeSerie, reglaEnPalabras } from "./regla";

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
