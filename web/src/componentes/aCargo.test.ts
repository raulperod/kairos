import { describe, expect, it } from "vitest";
import type { ACargo } from "../api/actividades";
import { aCargoLector, conQuien, marcadaPorOtra, nombreDeEquipo, soloQuienMira, textoACargo, unirNombres } from "./aCargo";

const personas = (...nombres: [number, string][]): ACargo => ({ tipo: "personas", personas: nombres.map(([id, nombre]) => ({ id, nombre })) });
const ANA: [number, string] = [7, "Ana Ruiz"];
const IVAN: [number, string] = [8, "Iván Soto"];
const LUIS: [number, string] = [9, "Luis Mora"];
const ROSA: [number, string] = [10, "Rosa Díaz"];
const MARTA: [number, string] = [2, "Marta Vega"];

describe("textoACargo", () => {
  it("una sola persona: «Tú» si es quien mira; si no, su nombre completo", () => {
    expect(textoACargo(personas(ANA), 7)).toBe("Tú");
    expect(textoACargo(personas(ANA), 2)).toBe("Ana Ruiz");
  });

  it("dos o tres personas: los nombres de pila, con «e» ante un sonido /i/", () => {
    expect(textoACargo(personas(ANA, IVAN), 2)).toBe("Ana e Iván");
    expect(textoACargo(personas(ANA, LUIS), 2)).toBe("Ana y Luis");
    expect(textoACargo(personas(ANA, IVAN, LUIS), 2)).toBe("Ana, Iván y Luis");
  });

  it("«Tú» va siempre primero", () => {
    expect(textoACargo(personas(MARTA, ROSA), 10)).toBe("Tú y Marta");
    expect(textoACargo(personas(ANA, IVAN, MARTA), 2)).toBe("Tú, Ana e Iván");
  });

  it("desde cuatro, dos nombres y «+N»", () => {
    expect(textoACargo(personas(ANA, IVAN, LUIS, ROSA), 2)).toBe("Ana, Iván +2");
    expect(textoACargo(personas(ANA, IVAN, LUIS, ROSA), 9)).toBe("Tú, Ana +2");
  });

  it("el equipo entero: «Equipo» y su nombre", () => {
    expect(textoACargo({ tipo: "equipo", equipo: { id: 4, nombre: "Soporte" } }, 2)).toBe("Equipo Soporte");
  });
});

describe("nombreDeEquipo", () => {
  it("antepone «Equipo» salvo si el nombre ya empieza así (sin distinguir mayúsculas ni espacios al inicio)", () => {
    expect(nombreDeEquipo("Soporte")).toBe("Equipo Soporte");
    expect(nombreDeEquipo("Equipo Soporte")).toBe("Equipo Soporte");
    expect(nombreDeEquipo("  equipo de Sistemas")).toBe("equipo de Sistemas");
    expect(nombreDeEquipo("EQUIPO")).toBe("EQUIPO");
    // «Equipos» o «Equipamiento» no son el prefijo.
    expect(nombreDeEquipo("Equipamiento")).toBe("Equipo Equipamiento");
  });

  it("textoACargo tampoco lo duplica", () => {
    expect(textoACargo({ tipo: "equipo", equipo: { id: 4, nombre: "Equipo Soporte" } }, 2)).toBe("Equipo Soporte");
  });
});

describe("conQuien (lo propio compartido)", () => {
  it("sin «Tú»: «con» y las demás, con la regla de la cuenta total", () => {
    expect(conQuien(personas(ANA, IVAN, LUIS), 7)).toBe("con Iván y Luis");
    expect(conQuien(personas(ANA, IVAN, LUIS, ROSA), 7)).toBe("con Iván, Luis +1");
    expect(conQuien(personas(ANA, ROSA), 10)).toBe("con Ana");
  });

  it("el equipo entero dice el equipo; si quien mira no está en la lista, el texto de siempre", () => {
    expect(conQuien({ tipo: "equipo", equipo: { id: 4, nombre: "Soporte" } }, 7)).toBe("Equipo Soporte");
    expect(conQuien(personas(IVAN, LUIS), 7)).toBe("Iván y Luis");
  });
});

describe("soloQuienMira", () => {
  it("verdadero solo si la lleva únicamente quien mira", () => {
    expect(soloQuienMira(personas(ANA), 7)).toBe(true);
    expect(soloQuienMira(personas(ANA, IVAN), 7)).toBe(false);
    expect(soloQuienMira(personas(IVAN), 7)).toBe(false);
    expect(soloQuienMira({ tipo: "equipo", equipo: { id: 4, nombre: "Soporte" } }, 7)).toBe(false);
  });
});

describe("aCargoLector", () => {
  it("la lista completa para el lector de pantalla", () => {
    expect(aCargoLector(personas(LUIS))).toBe("A cargo de Luis Mora");
    expect(aCargoLector(personas(ANA, IVAN, LUIS), 7)).toBe("A cargo de Ana Ruiz (tú), Iván Soto y Luis Mora");
    expect(aCargoLector({ tipo: "equipo", equipo: { id: 4, nombre: "Soporte" } })).toBe("A cargo de todo el equipo: Equipo Soporte");
  });
});

describe("marcadaPorOtra", () => {
  const IVAN_POR = { id: 8, nombre: "Iván Soto" };
  it("dice quién la marcó solo si no fue quien mira ni la única persona que la lleva", () => {
    expect(marcadaPorOtra(IVAN_POR, personas(ANA, IVAN), 7)).toEqual(IVAN_POR);
    expect(marcadaPorOtra(IVAN_POR, personas(ANA, IVAN), 8)).toBeNull();
    expect(marcadaPorOtra(null, personas(ANA, IVAN), 7)).toBeNull();
    // La lleva solo Iván y la marcó él: la fila ya lo dice.
    expect(marcadaPorOtra(IVAN_POR, personas(IVAN), 2)).toBeNull();
    // La lleva solo Ana y la marcó otra persona (la administración): sí.
    expect(marcadaPorOtra(IVAN_POR, personas(ANA), 2)).toEqual(IVAN_POR);
    expect(marcadaPorOtra(IVAN_POR, { tipo: "equipo", equipo: { id: 4, nombre: "Soporte" } }, 7)).toEqual(IVAN_POR);
  });
});

describe("unirNombres", () => {
  it("une con comas y la conjunción que toca", () => {
    expect(unirNombres([])).toBe("");
    expect(unirNombres(["Ana López"])).toBe("Ana López");
    expect(unirNombres(["Ana López", "Hilda Mar"])).toBe("Ana López e Hilda Mar");
    expect(unirNombres(["Ana", "Hielo"])).toBe("Ana y Hielo");
    expect(unirNombres(["Ana", "Diego", "Paola"])).toBe("Ana, Diego y Paola");
  });
});
