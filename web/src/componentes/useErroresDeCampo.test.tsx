import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useErroresDeCampo } from "./useErroresDeCampo";

type C = "correo" | "contrasena";

const montar = () => renderHook(() => useErroresDeCampo<C>("aviso-x"));

describe("useErroresDeCampo", () => {
  it("mostrarErrores fija los errores por campo y quita el aviso", () => {
    const { result } = montar();
    act(() => result.current.mostrarAviso({ titulo: "Algo pasó" }));
    act(() => result.current.mostrarErrores({ correo: "Escribe tu correo" }));
    expect(result.current.aviso).toBeNull();
    expect(result.current.deCampo("correo")).toEqual({ error: "Escribe tu correo", invalido: undefined, descritoPor: undefined });
    expect(result.current.deCampo("contrasena").error).toBeUndefined();
  });

  it("alCambiar borra solo el error de ese campo y el aviso general", () => {
    const { result } = montar();
    act(() => result.current.mostrarErrores({ correo: "a", contrasena: "b" }));
    act(() => result.current.alCambiar("correo"));
    expect(result.current.errores).toEqual({ contrasena: "b" });

    act(() => result.current.mostrarAviso({ titulo: "Incorrectos", campos: ["correo", "contrasena"] }));
    act(() => result.current.alCambiar("contrasena"));
    expect(result.current.aviso).toBeNull();
  });

  it("un aviso con campos los marca inválidos y descritos por el aviso", () => {
    const { result } = montar();
    act(() => result.current.mostrarAviso({ titulo: "Incorrectos", campos: ["contrasena"] }));
    expect(result.current.errores).toEqual({});
    expect(result.current.deCampo("contrasena")).toEqual({ error: undefined, invalido: true, descritoPor: "aviso-x" });
    expect(result.current.deCampo("correo")).toEqual({ error: undefined, invalido: undefined, descritoPor: undefined });
  });

  it("limpiar borra errores y aviso", () => {
    const { result } = montar();
    act(() => result.current.mostrarErrores({ correo: "a" }));
    act(() => result.current.limpiar());
    expect(result.current.errores).toEqual({});
    expect(result.current.aviso).toBeNull();
  });
});
