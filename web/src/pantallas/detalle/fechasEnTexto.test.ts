import { describe, expect, it } from "vitest";
import { fechaLegible, fechasEnTexto } from "./fechasEnTexto";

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
