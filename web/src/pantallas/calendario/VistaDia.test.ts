import { describe, expect, it } from "vitest";
import { item } from "../../pruebas/actividades";
import { repartir } from "./VistaDia";

const bloque = (serie_id: number, hora: string, duracion_min: number | null) => item({ serie_id, hora, duracion_min });
/** [carril, carriles] de cada bloque, en el orden de lectura (por hora). */
const reparto = (items: ReturnType<typeof bloque>[]) => repartir(items).colocados.map((c) => [c.item.serie_id, c.carril, c.carriles]);

describe("repartir", () => {
  it("tres que se encadenan (10:00–11:00, 10:30–11:30, 11:00–12:00) van en los carriles 0, 1, 0 de 2", () => {
    expect(reparto([bloque(1, "10:00", 60), bloque(2, "10:30", 60), bloque(3, "11:00", 60)])).toStrictEqual([
      [1, 0, 2],
      [2, 1, 2],
      [3, 0, 2],
    ]);
  });

  it("uno largo con dos cortos dentro: el largo en el carril 0 y los dos cortos en el 1, de 2", () => {
    expect(reparto([bloque(1, "10:00", 120), bloque(2, "10:00", 30), bloque(3, "11:00", 30)])).toStrictEqual([
      [1, 0, 2],
      [2, 1, 2],
      [3, 1, 2],
    ]);
  });

  it("dos que solo se tocan (uno termina a las 11:00 y otro empieza a las 11:00) no se traslapan: un solo carril", () => {
    expect(reparto([bloque(1, "10:00", 60), bloque(2, "11:00", 60)])).toStrictEqual([
      [1, 0, 1],
      [2, 0, 1],
    ]);
  });

  it("uno sin duración junto a otro a la misma hora: cada uno en su carril (el sin duración mide media hora)", () => {
    expect(reparto([bloque(1, "09:00", null), bloque(2, "09:00", 60)])).toStrictEqual([
      [1, 0, 2],
      [2, 1, 2],
    ]);
  });

  it("no depende del orden en que llegan: se ordena por hora y, a igual hora, conserva el recibido", () => {
    expect(reparto([bloque(3, "11:00", 60), bloque(1, "10:00", 60), bloque(2, "10:30", 60)]).map(([id]) => id)).toStrictEqual([1, 2, 3]);
    expect(reparto([bloque(5, "09:00", 30), bloque(4, "09:00", 30)]).map(([id]) => id)).toStrictEqual([5, 4]);
  });

  it("lo que cruza la medianoche se recorta al final del día y la agenda crece hasta las 24:00", () => {
    const { colocados, horaFin } = repartir([bloque(1, "23:45", 60), bloque(2, "23:00", 180)]);
    expect(colocados.map((c) => c.inicio + c.alto)).toStrictEqual([24 * 60, 24 * 60]);
    expect(horaFin).toBe(24);
  });

  it("un bloque que arranca a las 23:45 deja cola para que sus 44 px quepan en el lienzo", () => {
    expect(repartir([bloque(1, "23:45", 15)]).cola).toBe(15);
    expect(repartir([bloque(1, "10:00", 60)]).cola).toBe(0);
  });
});
