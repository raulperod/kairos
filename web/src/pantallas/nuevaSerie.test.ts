import { describe, expect, it } from "vitest";
import { reglaInicial } from "../componentes/regla";
import { cuerpoNuevaSerie, ORDEN, plazoDe, validarLocal, type Valores } from "./nuevaSerie";

const INICIO = "2026-12-14"; // lunes

/** Una actividad válida, propia, de una sola vez el 14 de diciembre. */
function valores(parcial: Partial<Valores> = {}): Valores {
  return {
    titulo: "Entregar el informe",
    descripcion: "",
    responsables: [7],
    paraEquipo: false,
    equipo: 1,
    categoria: "",
    prioridad: "media",
    subtareas: [],
    hora: "",
    duracion: "",
    regla: reglaInicial(INICIO),
    fechas: { inicio: INICIO, fin: "" },
    arrastrar: true,
    arrastreTocado: false,
    plazoDias: "",
    fechaLimite: "",
    ...parcial,
  };
}

const semanal = { ...reglaInicial(INICIO, "semanal"), dias: 1 };
const validar = (v: Valores, plazoMaximo: number | null = null) => validarLocal({ ...v, duracionIlegible: false, plazoIlegible: false, plazoMaximo });

describe("plazo en el formulario", () => {
  it("plazo_dias va en ORDEN justo después de fecha_fin", () => {
    expect(ORDEN[ORDEN.indexOf("fecha_fin") + 1]).toBe("plazo_dias");
  });

  it("por encima del máximo de la regla: «Hasta 7 días.»", () => {
    expect(validar(valores({ regla: semanal, plazoDias: "8" }), 7)).toStrictEqual({ plazo_dias: "Hasta 7 días." });
    expect(validar(valores({ regla: semanal, plazoDias: "7" }), 7)).toStrictEqual({});
  });

  it("con máximo 1 dice «día»", () => {
    expect(validar(valores({ regla: { ...reglaInicial(INICIO, "diaria") }, plazoDias: "2" }), 1)).toStrictEqual({ plazo_dias: "Hasta 1 día." });
  });

  it("fuera de 1 a 31 o no entero", () => {
    for (const plazoDias of ["0", "x", "1.5", "32", "-2"]) {
      expect(validar(valores({ regla: semanal, plazoDias }))).toStrictEqual({ plazo_dias: "El plazo es de 1 a 31 días." });
    }
  });

  it("sin máximo todavía solo se revisa 1 a 31; vacío vale 1", () => {
    expect(validar(valores({ regla: semanal, plazoDias: "20" }))).toStrictEqual({});
    expect(validar(valores({ regla: semanal, plazoDias: "" }), 1)).toStrictEqual({});
  });

  it("de una sola vez: la fecha límite no puede ser anterior al inicio ni pasar de 31 días", () => {
    expect(validar(valores({ fechaLimite: "2026-12-13" }))).toStrictEqual({ plazo_dias: "La fecha límite no puede ser anterior a la de inicio." });
    expect(validar(valores({ fechaLimite: "2027-01-14" }))).toStrictEqual({ plazo_dias: "El plazo es de 1 a 31 días." });
    expect(validar(valores({ fechaLimite: "2027-01-13" }))).toStrictEqual({});
    expect(validar(valores({ fechaLimite: INICIO }))).toStrictEqual({});
  });

  it("días que el navegador no pudo leer (llegan vacíos): error, no 1", () => {
    expect(validarLocal({ ...valores({ regla: semanal, plazoDias: "" }), duracionIlegible: false, plazoIlegible: true, plazoMaximo: 7 })).toStrictEqual({ plazo_dias: "El plazo es de 1 a 31 días." });
  });

  it("de una sola vez no mira el campo de días (oculto)", () => {
    expect(validar(valores({ plazoDias: "x" }), 31)).toStrictEqual({});
  });

  it("plazoDe: días contados con el de inicio", () => {
    expect(plazoDe(valores({ fechaLimite: "2026-12-16" }))).toBe(3);
    expect(plazoDe(valores({ fechaLimite: "" }))).toBe(1);
    expect(plazoDe(valores({ regla: semanal, plazoDias: "" }))).toBe(1);
    expect(plazoDe(valores({ regla: semanal, plazoDias: " 4 " }))).toBe(4);
    // Cruza el fin de año.
    expect(plazoDe(valores({ fechas: { inicio: "2026-12-30", fin: "" }, fechaLimite: "2027-01-02" }))).toBe(4);
  });

  it("cuerpoNuevaSerie: una única con fecha límite dos días después lleva plazo_dias: 3", () => {
    expect(cuerpoNuevaSerie(valores({ fechaLimite: "2026-12-16" }), 7)).toStrictEqual({
      titulo: "Entregar el informe",
      prioridad: "media",
      regla_tipo: "unica",
      fecha_inicio: INICIO,
      plazo_dias: 3,
    });
  });

  it("cuerpoNuevaSerie: los días escritos en una que se repite", () => {
    expect(cuerpoNuevaSerie(valores({ regla: semanal, plazoDias: "3" }), 7)).toMatchObject({ regla_tipo: "semanal", plazo_dias: 3 });
  });

  it("cuerpoNuevaSerie: sin plazo (o de 1) no lo manda", () => {
    expect(cuerpoNuevaSerie(valores(), 7)).not.toHaveProperty("plazo_dias");
    expect(cuerpoNuevaSerie(valores({ regla: semanal, plazoDias: "1" }), 7)).not.toHaveProperty("plazo_dias");
    expect(cuerpoNuevaSerie(valores({ fechaLimite: INICIO }), 7)).not.toHaveProperty("plazo_dias");
    // El campo oculto de días no se cuela en una de una sola vez.
    expect(cuerpoNuevaSerie(valores({ plazoDias: "5" }), 7)).not.toHaveProperty("plazo_dias");
  });
});
