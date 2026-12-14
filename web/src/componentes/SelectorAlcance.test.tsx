import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HOY_VACIO, item, vistaHoy } from "../pruebas/actividades";
import { diferida, type Simulada, simularApi, YO } from "../pruebas/api";
import { esperarHoy, renderizarApp } from "../pruebas/aplicacion";
import { DIEGO, PERSONAS_ADMIN, PERSONAS_JEFE, YO_ADMIN, YO_JEFE } from "../pruebas/cuentas";

const selector = () => screen.findByRole("combobox", { name: "Viendo" });
const opciones = (lista: HTMLElement) => within(lista).getAllByRole("option").map((o) => o.textContent);

describe("SelectorAlcance", () => {
  it("no aparece para un miembro, ni se piden las personas", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
    renderizarApp("/");
    await esperarHoy();
    expect(screen.queryByRole("combobox", { name: "Viendo" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === "/api/personas")).toBe(false);
  });

  it("la jefa ve «Mis actividades», «Todo el equipo» y a cada persona de su equipo (sin ella)", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    renderizarApp("/");
    const lista = await selector();
    await within(lista).findByRole("option", { name: "Diego Robles" });
    expect(opciones(lista)).toEqual(["Mis actividades", "Todo el equipo", "Ana López", "Diego Robles"]);
    expect(within(lista).getByRole("group", { name: "Operaciones" })).toBeInTheDocument();
    expect(lista).toHaveValue("yo");
  });

  it("el administrador ve cada equipo con sus personas, y las que no tienen equipo aparte", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": PERSONAS_ADMIN });
    renderizarApp("/");
    const lista = await selector();
    await within(lista).findByRole("option", { name: "Paola Encinas" });
    // Como en la maqueta: "Todo el equipo" dentro del grupo que ya lleva el nombre del equipo.
    expect(opciones(lista)).toEqual(["Mis actividades", "Todo el equipo", "Ana López", "Diego Robles", "Laura Méndez", "Todo el equipo", "Paola Encinas"]);
    expect(within(lista).getByRole("group", { name: "Sistemas" })).toBeInTheDocument();
    // Cada una con su nombre accesible propio.
    expect(within(lista).getByRole("option", { name: "Todo el equipo: Operaciones" })).toHaveValue("equipo:1");
    expect(within(lista).getByRole("option", { name: "Todo el equipo: Sistemas" })).toHaveValue("equipo:5");
  });

  it("mientras llegan las personas lo dice; si fallan, lo avisa, ofrece reintentar y Hoy sigue con lo propio", async () => {
    const personas = diferida<Simulada>();
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": vistaHoy([item({ titulo: "Revisar el correo del turno" })]),
      "GET /api/personas": [() => personas.promesa, PERSONAS_JEFE],
    });
    const { usuario } = renderizarApp("/");
    expect(await screen.findByText("Cargando personas…")).toBeInTheDocument();
    await act(async () => personas.resolver("red"));
    expect(await screen.findByText("No se pudieron cargar las personas")).toBeInTheDocument();
    // Hoy no se rompe: sigue mostrando lo propio.
    expect(await screen.findByRole("checkbox", { name: /^Revisar el correo del turno/ })).toBeInTheDocument();
    expect(await selector()).toHaveValue("yo");

    await usuario.click(screen.getByRole("button", { name: "Reintentar cargar las personas" }));
    const lista = await selector();
    await within(lista).findByRole("option", { name: "Diego Robles" });
    expect(screen.queryByText("No se pudieron cargar las personas")).not.toBeInTheDocument();
    expect(screen.queryByText("Cargando personas…")).not.toBeInTheDocument();
    expect(llamadas.filter((l) => l.ruta === "/api/personas")).toHaveLength(2);
  });

  it("elegir una persona pide «Hoy» con ?usuario=; «Volver a mis actividades» lo regresa", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_VACIO,
      "GET /api/hoy?usuario=9": HOY_VACIO,
      "GET /api/hoy?equipo=1": HOY_VACIO,
      "GET /api/personas": PERSONAS_JEFE,
    });
    const { usuario } = renderizarApp("/");
    const lista = await selector();
    await within(lista).findByRole("option", { name: "Diego Robles" });
    expect(screen.queryByRole("button", { name: "Volver a mis actividades" })).not.toBeInTheDocument();

    const ultimaHoy = () => llamadas.filter((l) => l.ruta.startsWith("/api/hoy")).at(-1)?.ruta;
    await usuario.selectOptions(lista, "Diego Robles");
    expect(lista).toHaveValue(`persona:${DIEGO.id}`);
    await waitFor(() => expect(ultimaHoy()).toBe("/api/hoy?usuario=9"));

    await usuario.selectOptions(lista, "Todo el equipo");
    await waitFor(() => expect(ultimaHoy()).toBe("/api/hoy?equipo=1"));

    await usuario.click(screen.getByRole("button", { name: "Volver a mis actividades" }));
    expect(lista).toHaveValue("yo");
    expect(lista).toHaveFocus();
    await waitFor(() => expect(ultimaHoy()).toBe("/api/hoy"));
    expect(screen.queryByRole("button", { name: "Volver a mis actividades" })).not.toBeInTheDocument();
  });

  it("solo aparece en Hoy y en Calendario", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    const { usuario } = renderizarApp("/");
    await selector();
    const nav = screen.getByRole("navigation", { name: "Principal" });
    await usuario.click(within(nav).getByRole("link", { name: "Calendario" }));
    expect(await selector()).toBeInTheDocument();
    await usuario.click(within(nav).getByRole("link", { name: "Cuenta" }));
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    expect(screen.queryByRole("combobox", { name: "Viendo" })).not.toBeInTheDocument();
    await usuario.click(within(nav).getByRole("link", { name: "Nueva actividad" }));
    expect(screen.queryByRole("combobox", { name: "Viendo" })).not.toBeInTheDocument();
  });
});
