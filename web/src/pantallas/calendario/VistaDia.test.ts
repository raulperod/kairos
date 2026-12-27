import { screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { item, vistaCalendario } from "../../pruebas/actividades";
import { simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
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

describe("Calendario: Día con festivos y fechas movidas", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const DIA = "2026-11-16";

  function abrir(items: ReturnType<typeof item>[]) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO },
      [`GET /api/calendario?desde=${DIA}&hasta=${DIA}`]: vistaCalendario(items, DIA, DIA, "2026-11-10", [{ fecha: DIA, nombre: "Día de la Revolución" }]),
    });
    renderizarApp(`/calendario?vista=dia&fecha=${DIA}`);
  }

  it("el encabezado dice el festivo y sin actividades sigue el estado vacío", async () => {
    abrir([]);
    expect(await screen.findByText("Festivo: Día de la Revolución")).toBeInTheDocument();
    expect(screen.getByText("Nada para este día")).toBeInTheDocument();
  });

  it("el bloque de una movida lo dice en su nombre accesible", async () => {
    abrir([item({ titulo: "Cerrar la nómina", hora: "10:00", duracion_min: 90, fecha_original: "2026-11-15", fecha_efectiva: DIA, movida_por: "domingo" })]);
    expect(await screen.findByRole("link", { name: /^Cerrar la nómina, de 10:00 a 11:30.*pasó del 15 de noviembre por ser domingo/ })).toBeInTheDocument();
  });

  const movidaDe = (extra: Parameters<typeof item>[0]) => item({ fecha_original: "2026-11-15", fecha_efectiva: DIA, movida_por: "domingo", ...extra });
  const marcaDe = async (titulo: string) => (await screen.findByRole("link", { name: new RegExp(`^${titulo}`) })).querySelector(".bloque__movida");

  it.each([
    ["sin duración", null],
    ["de 30 min", 30],
    ["de 50 min", 50],
  ])("una movida %s lo marca con un icono y no con texto que no cabe", async (_, duracion_min) => {
    abrir([movidaDe({ titulo: "Cerrar", hora: "10:00", duracion_min })]);
    const marca = await marcaDe("Cerrar");
    expect(marca).toHaveAttribute("title", "Pasó del 15 de noviembre por ser domingo");
    expect(marca?.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("Pasó del 15 de noviembre por ser domingo")).not.toBeInTheDocument();
  });

  it("con varios carriles, la movida larga también se marca con el icono", async () => {
    abrir([movidaDe({ serie_id: 1, titulo: "Uno", hora: "10:00", duracion_min: 90 }), movidaDe({ serie_id: 2, titulo: "Dos", hora: "10:00", duracion_min: 90 })]);
    expect(await marcaDe("Uno")).not.toBeNull();
    expect(await marcaDe("Dos")).not.toBeNull();
  });

  it("un bloque largo y solo lo dice en texto, sin icono", async () => {
    abrir([movidaDe({ titulo: "Cerrar", hora: "10:00", duracion_min: 90 })]);
    expect(await marcaDe("Cerrar")).toBeNull();
    expect(screen.getByText("Pasó del 15 de noviembre por ser domingo")).toBeInTheDocument();
  });
});
