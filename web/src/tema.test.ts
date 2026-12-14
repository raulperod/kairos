import { describe, expect, it, vi } from "vitest";
import { simularSistema } from "./pruebas/sistema";
import { aplicarTema, elegirTema, escucharSistema, temaEfectivo, temaGuardado } from "./tema";

const raiz = () => document.documentElement.getAttribute("data-theme");

describe("tema", () => {
  it("sin clave guardada sigue al sistema", () => {
    simularSistema("oscuro");
    expect(temaGuardado()).toBeNull();
    expect(temaEfectivo()).toBe("oscuro");
    simularSistema("claro");
    expect(temaEfectivo()).toBe("claro");
  });

  it("la elección guardada gana al sistema y se aplica como data-theme", () => {
    simularSistema("oscuro");
    elegirTema("claro");
    expect(localStorage.getItem("tema")).toBe("claro");
    expect(temaEfectivo()).toBe("claro");
    expect(raiz()).toBe("light");
    elegirTema("oscuro");
    expect(localStorage.getItem("tema")).toBe("oscuro");
    expect(raiz()).toBe("dark");
  });

  it("un valor guardado desconocido se ignora", () => {
    localStorage.setItem("tema", "azul");
    simularSistema("oscuro");
    expect(temaGuardado()).toBeNull();
    expect(temaEfectivo()).toBe("oscuro");
  });

  it("aplicarTema pone light o dark en <html>", () => {
    aplicarTema("oscuro");
    expect(raiz()).toBe("dark");
    aplicarTema("claro");
    expect(raiz()).toBe("light");
  });

  it("si el sistema cambia y no hay elección guardada, avisa con el tema nuevo", () => {
    const cambiar = simularSistema("claro");
    const oyente = vi.fn();
    const dejar = escucharSistema(oyente);
    cambiar("oscuro");
    expect(oyente).toHaveBeenLastCalledWith("oscuro");
    dejar();
    cambiar("claro");
    expect(oyente).toHaveBeenCalledTimes(1);
  });

  it("con localStorage inaccesible no lanza: sigue al sistema y aplica igual", () => {
    simularSistema("oscuro");
    const roto = () => {
      throw new DOMException("bloqueado", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(roto);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(roto);
    expect(temaGuardado()).toBeNull();
    expect(temaEfectivo()).toBe("oscuro");
    expect(() => elegirTema("claro")).not.toThrow();
    expect(raiz()).toBe("light");
  });

  it("sin matchMedia usa claro", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(temaEfectivo()).toBe("claro");
  });
});
