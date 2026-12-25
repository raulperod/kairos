import { describe, expect, it } from "vitest";
import { cifra, resumenRespaldo, tamanoArchivo } from "./cifras";

const NBSP = "\u00a0";

describe("cifra", () => {
  it("separa los miles con un espacio que no se parte", () => {
    expect(cifra(7)).toBe("7");
    expect(cifra(1984)).toBe(`1${NBSP}984`);
    expect(cifra(4_318_000)).toBe(`4${NBSP}318${NBSP}000`);
  });
});

describe("tamanoArchivo", () => {
  it("con un decimal, en KB por debajo de 1 MB y en MB desde ahí", () => {
    expect(tamanoArchivo(0)).toBe(`0.0${NBSP}KB`);
    expect(tamanoArchivo(358_400)).toBe(`350.0${NBSP}KB`);
    expect(tamanoArchivo(1_258_291)).toBe(`1.2${NBSP}MB`);
    expect(tamanoArchivo(1_048_576)).toBe(`1.0${NBSP}MB`);
  });

  it("lo que redondearía a 1024.0 KB ya se dice en MB", () => {
    expect(tamanoArchivo(1_048_575)).toBe(`1.0${NBSP}MB`);
    // 1023.95 KB redondea a 1024.0: MB.
    expect(tamanoArchivo(1_048_525)).toBe(`1.0${NBSP}MB`);
    // 1023.9 KB se queda en KB.
    expect(tamanoArchivo(1_048_474)).toBe(`1023.9${NBSP}KB`);
  });
});

describe("resumenRespaldo", () => {
  it("tamaño y filas, en singular con una", () => {
    expect(resumenRespaldo(1_048_575, 1)).toBe(`1.0${NBSP}MB, 1 fila`);
    expect(resumenRespaldo(358_400, 4318)).toBe(`350.0${NBSP}KB, 4${NBSP}318 filas`);
  });
});
