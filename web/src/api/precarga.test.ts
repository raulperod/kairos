// La precarga de Hoy: se usa una sola vez, solo en "Mis actividades" y solo si salió bien y es reciente.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoy } from "./actividades";
import { precargarHoy, tomarPrecargaHoy } from "./precarga";

const VISTA = { fecha: "2026-11-10", atrasadas: [], hoy: [] };

function responder(cuerpo: unknown, estado = 200) {
  return vi.fn(async (_ruta: RequestInfo | URL) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { "Content-Type": "application/json" } }));
}

describe("precarga de Hoy", () => {
  beforeEach(async () => {
    tomarPrecargaHoy(); // sin restos de otra prueba
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("«Mis actividades» usa la precarga una sola vez; la siguiente vuelve a pedir", async () => {
    const red = responder(VISTA);
    vi.stubGlobal("fetch", red);
    precargarHoy();
    expect(await hoy({ tipo: "yo" })).toEqual(VISTA);
    expect(red).toHaveBeenCalledTimes(1);
    await hoy({ tipo: "yo" });
    expect(red).toHaveBeenCalledTimes(2);
  });

  it("otro alcance no la usa (y la descarta)", async () => {
    const red = responder(VISTA);
    vi.stubGlobal("fetch", red);
    precargarHoy();
    await hoy({ tipo: "equipo", id: 1 });
    expect(red.mock.calls.map((c) => String(c[0]))).toEqual(["/api/hoy", "/api/hoy?equipo=1"]);
    expect(await tomarPrecargaHoy()).toBeNull();
  });

  it("si la precarga falló, se pide por la vía normal", async () => {
    const red = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 403 })).mockResolvedValueOnce(new Response(JSON.stringify(VISTA), { status: 200 }));
    vi.stubGlobal("fetch", red);
    precargarHoy();
    expect(await hoy()).toEqual(VISTA);
    expect(red).toHaveBeenCalledTimes(2);
  });

  it("vencida no se usa", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const red = responder(VISTA);
    vi.stubGlobal("fetch", red);
    precargarHoy();
    vi.setSystemTime(Date.now() + 16_000);
    await hoy();
    expect(red).toHaveBeenCalledTimes(2);
  });
});
