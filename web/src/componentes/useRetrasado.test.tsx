// La espera del "guardando…": nada si termina antes; aparece si tarda; se va al terminar.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESPERA_LENTA_MS, useRetrasado } from "./useRetrasado";

describe("useRetrasado", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("no se enciende si el trabajo termina antes de la espera", () => {
    const { result, rerender } = renderHook(({ activo }) => useRetrasado(activo), { initialProps: { activo: true } });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(ESPERA_LENTA_MS - 1));
    rerender({ activo: false });
    act(() => vi.advanceTimersByTime(ESPERA_LENTA_MS));
    expect(result.current).toBe(false);
  });

  it("se enciende al cumplirse la espera y se apaga en cuanto termina", () => {
    const { result, rerender } = renderHook(({ activo }) => useRetrasado(activo), { initialProps: { activo: true } });
    act(() => vi.advanceTimersByTime(ESPERA_LENTA_MS));
    expect(result.current).toBe(true);
    rerender({ activo: false });
    expect(result.current).toBe(false);
  });

  it("cada vez vuelve a esperar desde cero", () => {
    const { result, rerender } = renderHook(({ activo }) => useRetrasado(activo), { initialProps: { activo: true } });
    act(() => vi.advanceTimersByTime(ESPERA_LENTA_MS));
    rerender({ activo: false });
    rerender({ activo: true });
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(ESPERA_LENTA_MS));
    expect(result.current).toBe(true);
  });
});
