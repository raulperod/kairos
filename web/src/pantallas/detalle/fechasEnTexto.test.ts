import { describe, expect, it } from "vitest";
import { fechaLegible, fechasEnTexto, textoMovida } from "./fechasEnTexto";

describe("fechaLegible", () => {
  it("del mismo año que hoy: día de la semana, día y mes", () => {
    expect(fechaLegible("2026-11-24", "2026-11-10")).toBe("mar 24 nov");
  });

  it("de otro año: lleva también el año", () => {
    expect(fechaLegible("2027-01-05", "2026-11-10")).toBe("mar 5 ene 2027");
  });
});

describe("fechasEnTexto", () => {
  it("reemplaza cada fecha AAAA-MM-DD de un mensaje por su forma corta", () => {
    expect(fechasEnTexto("Desde el 2026-11-17 ya hay fechas resueltas. La primera fecha posible es el 2026-11-24.", "2026-11-10")).toBe(
      "Desde el mar 17 nov ya hay fechas resueltas. La primera fecha posible es el mar 24 nov.",
    );
  });

  it("deja igual un texto sin fechas y lo que parece fecha pero no lo es", () => {
    expect(fechasEnTexto("Indica la fecha.", "2026-11-10")).toBe("Indica la fecha.");
    expect(fechasEnTexto("Folio 2026-13-45 y 12026-11-10", "2026-11-10")).toBe("Folio 2026-13-45 y 12026-11-10");
  });
});

describe("textoMovida", () => {
  const movida = (movida_por: string | null, parcial: { fecha_original?: string; fecha_efectiva?: string; pospuesta?: boolean } = {}) =>
    textoMovida({ fecha_original: "2027-05-15", fecha_efectiva: "2027-05-17", pospuesta: false, movida_por, ...parcial });

  it("por fin de semana: «por ser sábado» o «por ser domingo»", () => {
    expect(movida("sábado")).toBe("Pasó del 15 de mayo por ser sábado");
    expect(movida("domingo", { fecha_original: "2027-08-15", fecha_efectiva: "2027-08-16" })).toBe("Pasó del 15 de agosto por ser domingo");
  });

  it("por un festivo: «por» y su nombre", () => {
    expect(movida("Día del Trabajo", { fecha_original: "2027-05-01", fecha_efectiva: "2027-05-03" })).toBe("Pasó del 1 de mayo por Día del Trabajo");
  });

  it("movida sin motivo conocido: solo de cuándo pasó", () => {
    expect(movida(null)).toBe("Pasó del 15 de mayo");
  });

  it("sin moverse, o pospuesta a mano: nada", () => {
    expect(movida(null, { fecha_efectiva: "2027-05-15" })).toBeNull();
    expect(movida(null, { pospuesta: true })).toBeNull();
  });
});
