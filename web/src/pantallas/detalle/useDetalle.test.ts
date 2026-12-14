import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detalleSerie, FECHA, item } from "../../pruebas/actividades";
import { simularApi } from "../../pruebas/api";
import { claveDe } from "../useVistaHoy";
import { useDetalle } from "./useDetalle";

const OTRA = "2026-11-11";

function montar() {
  simularApi({
    [`GET /api/series/1?fecha=${FECHA}`]: { estado: 200, cuerpo: detalleSerie({ ocurrencia: item() }) },
    [`GET /api/series/1?fecha=${OTRA}`]: { estado: 200, cuerpo: detalleSerie({ ocurrencia: item({ fecha_original: OTRA, fecha_efectiva: OTRA }) }) },
  });
  return renderHook(({ fecha }) => useDetalle(1, fecha), { initialProps: { fecha: FECHA } });
}

describe("useDetalle (la «lista» de una sola fila del detalle)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("solo pinta lo que es de la ocurrencia que está en pantalla", async () => {
    const { result } = montar();
    await waitFor(() => expect(result.current.carga.estado).toBe("lista"));
    const ajena = item({ fecha_original: OTRA, fecha_efectiva: OTRA, situacion: "completada" });
    act(() => result.current.fijarOcurrencia(claveDe(ajena), ajena, true));
    const carga = result.current.carga;
    expect(carga.estado === "lista" && carga.detalle.ocurrencia?.situacion).toBe("pendiente");
    expect(result.current.ocurrenciaDelServidor(claveDe(ajena))).toBeUndefined();

    const propia = item({ situacion: "completada", version: 1 });
    act(() => result.current.fijarOcurrencia(claveDe(propia), propia, true));
    const despues = result.current.carga;
    expect(despues.estado === "lista" && despues.detalle.ocurrencia?.situacion).toBe("completada");
    expect(result.current.ocurrenciaDelServidor(claveDe(propia))?.version).toBe(1);
  });

  it("cada carga por ruta sube la generación: lo que se pidió antes ya no está vigente", async () => {
    const { result, rerender } = montar();
    await waitFor(() => expect(result.current.carga.estado).toBe("lista"));
    const antes = result.current.generacion();
    expect(result.current.vigente(antes)).toBe(true);
    rerender({ fecha: OTRA });
    await waitFor(() => expect(result.current.carga.estado).toBe("lista"));
    expect(result.current.vigente(antes)).toBe(false);
    expect(result.current.vigente(result.current.generacion())).toBe(true);
  });
});
