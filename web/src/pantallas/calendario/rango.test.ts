import { afterEach, describe, expect, it } from "vitest";
import { mover, rangoDe, semanasDelMes, tituloPeriodo } from "./rango";

// Sin @types/node: lo único que se usa de `process` es `env`.
const entorno = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const TZ_ORIGINAL = entorno.TZ;
// Dos zonas a 25 horas de distancia y dos intermedias: el resultado no depende de ninguna.
const ZONAS = ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Mexico_City", "UTC"];

describe("rango del calendario", () => {
  afterEach(() => {
    entorno.TZ = TZ_ORIGINAL;
  });

  it("rangoDe: el día es solo esa fecha; la semana va de lunes a domingo; el mes, de semana completa a semana completa", () => {
    for (const zona of ZONAS) {
      entorno.TZ = zona;
      expect(rangoDe("dia", "2026-11-11")).toStrictEqual({ desde: "2026-11-11", hasta: "2026-11-11" });
      expect(rangoDe("semana", "2026-11-11")).toStrictEqual({ desde: "2026-11-09", hasta: "2026-11-15" });
      // El lunes y el domingo son su propia semana.
      expect(rangoDe("semana", "2026-11-09")).toStrictEqual({ desde: "2026-11-09", hasta: "2026-11-15" });
      expect(rangoDe("semana", "2026-11-15")).toStrictEqual({ desde: "2026-11-09", hasta: "2026-11-15" });
      // Cruzando el año.
      expect(rangoDe("semana", "2027-01-01")).toStrictEqual({ desde: "2026-12-28", hasta: "2027-01-03" });
      expect(rangoDe("mes", "2026-11-11")).toStrictEqual({ desde: "2026-10-26", hasta: "2026-12-06" });
      // Febrero de 2027 empieza en lunes y acaba en domingo: sin días vecinos.
      expect(rangoDe("mes", "2027-02-10")).toStrictEqual({ desde: "2027-02-01", hasta: "2027-02-28" });
    }
  });

  it("mover: anterior y siguiente por día, semana y mes", () => {
    for (const zona of ZONAS) {
      entorno.TZ = zona;
      expect(mover("dia", "2026-11-11", 1)).toBe("2026-11-12");
      expect(mover("dia", "2026-12-31", 1)).toBe("2027-01-01");
      expect(mover("dia", "2026-03-01", -1)).toBe("2026-02-28");
      expect(mover("semana", "2026-11-11", 1)).toBe("2026-11-18");
      expect(mover("semana", "2026-11-11", -1)).toBe("2026-11-04");
      // El mes conserva el día si existe; si no, el último del mes destino.
      expect(mover("mes", "2026-01-31", 1)).toBe("2026-02-28");
      expect(mover("mes", "2028-01-31", 1)).toBe("2028-02-29");
      expect(mover("mes", "2026-03-31", -1)).toBe("2026-02-28");
      expect(mover("mes", "2026-11-11", 1)).toBe("2026-12-11");
      expect(mover("mes", "2026-12-15", 1)).toBe("2027-01-15");
      expect(mover("mes", "2027-01-15", -1)).toBe("2026-12-15");
      expect(mover("mes", "2026-11-11", 14)).toBe("2028-01-11");
    }
  });

  it("semanasDelMes: filas de lunes a domingo, con los días de los meses vecinos", () => {
    for (const zona of ZONAS) {
      entorno.TZ = zona;
      const febrero = semanasDelMes("2027-02-10");
      expect(febrero).toHaveLength(4);
      expect(febrero[0]).toStrictEqual(["2027-02-01", "2027-02-02", "2027-02-03", "2027-02-04", "2027-02-05", "2027-02-06", "2027-02-07"]);
      expect(febrero[3][6]).toBe("2027-02-28");

      const noviembre = semanasDelMes("2026-11-11");
      expect(noviembre).toHaveLength(6);
      expect(noviembre.every((semana) => semana.length === 7)).toBe(true);
      expect(noviembre[0][0]).toBe("2026-10-26");
      expect(noviembre[5][6]).toBe("2026-12-06");
    }
  });

  it("tituloPeriodo: el periodo en palabras", () => {
    for (const zona of ZONAS) {
      entorno.TZ = zona;
      expect(tituloPeriodo("dia", "2026-11-17")).toBe("Martes 17 de noviembre de 2026");
      expect(tituloPeriodo("semana", "2026-11-17")).toBe("Semana del 16 al 22 de noviembre de 2026");
      expect(tituloPeriodo("semana", "2026-12-01")).toBe("Semana del 30 de noviembre al 6 de diciembre de 2026");
      expect(tituloPeriodo("semana", "2027-01-01")).toBe("Semana del 28 de diciembre de 2026 al 3 de enero de 2027");
      expect(tituloPeriodo("mes", "2026-11-17")).toBe("Noviembre de 2026");
      expect(tituloPeriodo("mes", "2027-01-31")).toBe("Enero de 2027");
    }
  });
});
