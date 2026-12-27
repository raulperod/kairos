import { describe, expect, it } from "vitest";
import { item } from "../pruebas/actividades";
import { rutaEditar } from "./AccionesFila";

describe("rutaEditar", () => {
  it("propone el día en que toca una fecha movida por el calendario", () => {
    const movida = item({ fecha_original: "2026-11-15", fecha_efectiva: "2026-11-16", movida_por: "domingo" });
    expect(rutaEditar(movida)).toBe("/actividad/1/editar?desde=2026-11-16");
  });

  it("con una pospuesta a mano, propone su fecha original", () => {
    const pospuesta = item({ fecha_original: "2026-11-15", fecha_efectiva: "2026-11-20", pospuesta: true });
    expect(rutaEditar(pospuesta)).toBe("/actividad/1/editar?desde=2026-11-15");
  });
});
