// La regla de año de "Próximas fechas": solo se omite el año en curso (el de la oficina).
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previa } from "../pruebas/actividades";
import { type Simulada, simularApi } from "../pruebas/api";
import { ESPERA_VISTA_PREVIA_MS, VistaPreviaRegla } from "./VistaPreviaRegla";

/** Pide la vista previa con `hoy` como reloj y devuelve los renglones y lo que oye el lector. */
async function ver(respuesta: Simulada, { hoy = "2026-11-10T17:00:00Z", plazo = 1 } = {}) {
  vi.setSystemTime(new Date(hoy));
  simularApi({ "POST /api/series/vista-previa": respuesta });
  render(<VistaPreviaRegla pedido={{ regla_tipo: "unica", fecha_inicio: "2026-11-10" }} falta={null} alError={() => {}} plazo={plazo} />);
  await act(() => vi.advanceTimersByTimeAsync(ESPERA_VISTA_PREVIA_MS));
  return {
    renglones: within(screen.getByRole("list", { name: "Próximas fechas" })).getAllByRole("listitem").map((li) => li.textContent),
    anuncio: document.querySelector("[aria-live]")?.textContent,
  };
}

describe("VistaPreviaRegla: el año", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["una sola vez en un año futuro", ["2028-03-01"], ["mié 1 mar 2028"]],
    ["una mensual que empieza el año siguiente", ["2027-01-15", "2027-02-15"], ["vie 15 ene 2027", "lun 15 feb 2027"]],
    ["una anual", ["2027-03-01", "2028-03-01"], ["lun 1 mar 2027", "mié 1 mar 2028"]],
    ["una que cruza diciembre", ["2026-12-28", "2027-01-04"], ["lun 28 dic", "lun 4 ene 2027"]],
    ["una que cruza diciembre de un año futuro", ["2027-12-28", "2028-01-04"], ["mar 28 dic 2027", "mar 4 ene 2028"]],
  ])("%s", async (_, fechas, esperados) => {
    const { renglones, anuncio } = await ver(previa(fechas));
    expect(renglones).toEqual(esperados);
    expect(anuncio).toBe(`Próximas fechas: ${esperados.join(", ")}`);
  });

  it("el año en curso es el de Hermosillo, no el de UTC", async () => {
    // 31 de diciembre de 2026 a las 23:30 en Hermosillo.
    const { renglones } = await ver(previa(["2026-12-31", "2027-01-01"]), { hoy: "2027-01-01T06:30:00Z" });
    expect(renglones).toEqual(["jue 31 dic", "vie 1 ene 2027"]);
  });

  it("una movida del 1 de enero al 31 de diciembre anterior dice el año del que viene", async () => {
    const respuesta = previa(["2027-12-31"], { detalle: [{ fecha: "2027-12-31", original: "2028-01-01", movida_por: "sábado" }] });
    const { renglones, anuncio } = await ver(respuesta, { hoy: "2027-11-10T17:00:00Z" });
    expect(renglones).toEqual(["vie 31 dic · pasa del sáb 1 ene 2028"]);
    expect(anuncio).toBe("Próximas fechas: vie 31 dic · pasa del sáb 1 ene 2028");
  });

  it("las movidas y las saltadas de otro año lo dicen; el «pasa del» del mismo año, no", async () => {
    const respuesta = previa(["2027-05-17"], {
      detalle: [{ fecha: "2027-05-17", original: "2027-05-15", movida_por: "sábado" }],
      saltadas: [{ fecha: "2027-09-16", motivo: "Día de la Independencia" }],
    });
    const { renglones } = await ver(respuesta);
    expect(renglones).toEqual(["lun 17 may 2027 · pasa del sáb 15", "jue 16 sep 2027 · no toca: Día de la Independencia"]);
  });

  it("con plazo, el inicio y el vencimiento siguen la misma regla", async () => {
    expect((await ver(previa(["2026-12-30"]), { plazo: 4 })).renglones).toEqual(["mié 30 dic → sáb 2 ene 2027"]);
  });

  it("con plazo en un año futuro, los dos llevan año", async () => {
    expect((await ver(previa(["2027-03-01"]), { plazo: 3 })).renglones).toEqual(["lun 1 mar 2027 → mié 3 mar 2027"]);
  });
});
