import { describe, expect, it } from "vitest";
import { atrasada, completado, item, sinResolver } from "../../pruebas/actividades";
import { resumenDeActividades, resumenEnPalabras, resumir } from "./resumen";

describe("resumir", () => {
  it("cuenta por fecha efectiva y devuelve también los días sin nada, en cero", () => {
    const items = [
      completado(item({ serie_id: 1, fecha_original: "2026-11-10", fecha_efectiva: "2026-11-10" })),
      item({ serie_id: 2, fecha_original: "2026-11-10", fecha_efectiva: "2026-11-10" }),
      atrasada("2026-11-09", { serie_id: 3 }),
      item({ serie_id: 4, fecha_original: "2026-11-12", fecha_efectiva: "2026-11-12", situacion: "omitida" }),
    ];
    expect(resumir(items, "2026-11-09", "2026-11-12")).toStrictEqual([
      { fecha: "2026-11-09", hechas: 0, pendientes: 0, atrasadas: 1, sinResolver: 0, omitidas: 0 },
      { fecha: "2026-11-10", hechas: 1, pendientes: 1, atrasadas: 0, sinResolver: 0, omitidas: 0 },
      { fecha: "2026-11-11", hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 0 },
      { fecha: "2026-11-12", hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 1 },
    ]);
  });

  it("cuenta aparte las sin resolver: no son atrasadas", () => {
    const items = [atrasada("2026-11-09", { serie_id: 1 }), sinResolver("2026-11-09", { serie_id: 2 }), sinResolver("2026-11-09", { serie_id: 3 })];
    expect(resumir(items, "2026-11-09", "2026-11-09")).toStrictEqual([{ fecha: "2026-11-09", hechas: 0, pendientes: 0, atrasadas: 1, sinResolver: 2, omitidas: 0 }]);
  });

  it("una pospuesta cuenta en su fecha nueva, no en la original", () => {
    const pospuesta = item({ fecha_original: "2026-11-10", fecha_efectiva: "2026-11-11", pospuesta: true });
    expect(resumir([pospuesta], "2026-11-10", "2026-11-11")).toStrictEqual([
      { fecha: "2026-11-10", hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 0 },
      { fecha: "2026-11-11", hechas: 0, pendientes: 1, atrasadas: 0, sinResolver: 0, omitidas: 0 },
    ]);
  });

  it("da un elemento por día aunque el rango cruce de mes (42 en la cuadrícula de noviembre de 2026)", () => {
    const dias = resumir([], "2026-10-26", "2026-12-06");
    expect(dias).toHaveLength(42);
    expect(dias[0].fecha).toBe("2026-10-26");
    expect(dias[41].fecha).toBe("2026-12-06");
  });

  it("lo que cae fuera del rango no se cuenta", () => {
    expect(resumir([item({ fecha_efectiva: "2026-11-20" })], "2026-11-10", "2026-11-10")).toStrictEqual([
      { fecha: "2026-11-10", hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 0 },
    ]);
  });
});

describe("resumenEnPalabras", () => {
  it("dice solo los estados que hay, en singular o plural", () => {
    expect(resumenEnPalabras({ fecha: "2026-11-11", hechas: 2, pendientes: 1, atrasadas: 1, sinResolver: 0, omitidas: 0 })).toBe("2 hechas, 1 pendiente, 1 atrasada");
    expect(resumenEnPalabras({ fecha: "2026-11-11", hechas: 1, pendientes: 3, atrasadas: 2, sinResolver: 0, omitidas: 2 })).toBe("1 hecha, 3 pendientes, 2 atrasadas, 2 omitidas");
  });

  it("«sin resolver» va entre atrasadas y omitidas y no cambia en plural", () => {
    expect(resumenEnPalabras({ fecha: "2026-11-11", hechas: 1, pendientes: 0, atrasadas: 3, sinResolver: 2, omitidas: 0 })).toBe("1 hecha, 3 atrasadas, 2 sin resolver");
    expect(resumenEnPalabras({ fecha: "2026-11-11", hechas: 0, pendientes: 0, atrasadas: 3, sinResolver: 1, omitidas: 1 })).toBe("3 atrasadas, 1 sin resolver, 1 omitida");
  });

  it("un día sin nada dice «sin actividades»", () => {
    expect(resumenEnPalabras({ fecha: "2026-11-11", hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 0 })).toBe("sin actividades");
  });
});

describe("resumenDeActividades", () => {
  it("dice cuántas son y cuántas hay de cada estado, con las mismas palabras que el Mes", () => {
    const items = [
      completado(item({ serie_id: 1 })),
      completado(item({ serie_id: 2 })),
      item({ serie_id: 3 }),
      atrasada("2026-11-09", { serie_id: 4 }),
      item({ serie_id: 5, situacion: "omitida" }),
    ];
    expect(resumenDeActividades(items)).toBe("5 actividades: 2 hechas, 1 pendiente, 1 atrasada, 1 omitida");
    expect(resumenDeActividades([item()])).toBe("1 actividad: 1 pendiente");
    expect(resumenDeActividades([...items, sinResolver("2026-11-08", { serie_id: 6 }), sinResolver("2026-11-07", { serie_id: 7 })])).toBe(
      "7 actividades: 2 hechas, 1 pendiente, 1 atrasada, 2 sin resolver, 1 omitida",
    );
  });
});
