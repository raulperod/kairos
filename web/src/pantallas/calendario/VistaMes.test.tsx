// Calendario, vista de Mes: cuadrícula de días con contadores, navegación con flechas y la lista del día elegido.
import { act, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../api/actividades";
import { atrasada, completado, item, sinResolver, vistaCalendario } from "../../pruebas/actividades";
import { simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { ausencia } from "../../pruebas/ausencias";
import { PERSONAS_JEFE, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";

// Noviembre de 2026 en semanas completas: del lunes 26 de octubre al domingo 6 de diciembre (42 días).
const DESDE = "2026-10-26";
const HASTA = "2026-12-06";
const cal = (desde: string, hasta: string) => `GET /api/calendario?desde=${desde}&hasta=${hasta}`;
const PUT = (i: Pick<Item, "serie_id" | "fecha_original">) => `PUT /api/series/${i.serie_id}/ocurrencias/${i.fecha_original}`;

function Consulta() {
  return <span data-testid="consulta">{useLocation().search}</span>;
}
const consulta = () => screen.getByTestId("consulta").textContent;

/** Abre `ruta` con el reloj del navegador el martes 10 de noviembre de 2026. */
async function abrir(ruta: string, rutas: Parameters<typeof simularApi>[0], yo: Yo = YO) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, ...rutas });
  const app = renderizarApp(ruta, <Consulta />);
  await screen.findByRole("heading", { level: 1 });
  return { ...api, ...app };
}

const del = (fecha: string, parcial: Partial<Item> = {}) => item({ fecha_original: fecha, fecha_efectiva: fecha, ...parcial });
const cuadricula = () => screen.getByRole("table", { name: /^Noviembre de 2026/ });
const celda = (nombre: string | RegExp) => within(cuadricula()).getByRole("button", { name: nombre });
const llamadasCalendario = (llamadas: { ruta: string }[]) => llamadas.filter((l) => l.ruta.startsWith("/api/calendario")).map((l) => l.ruta);

/** Las del miércoles 11: dos hechas, una pendiente y una atrasada. */
const DEL_11 = [
  completado(del("2026-11-11", { serie_id: 1, titulo: "Verificar el respaldo", hora: "08:00" })),
  completado(del("2026-11-11", { serie_id: 2, titulo: "Reunión de seguimiento", hora: "09:00" })),
  del("2026-11-11", { serie_id: 3, titulo: "Revisar el correo del turno" }),
  atrasada("2026-11-11", { serie_id: 4, titulo: "Renovar la licencia" }),
];

describe("Calendario: Mes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pide el rango de la cuadrícula: 42 días, del 26 de octubre al 6 de diciembre", async () => {
    const { llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA) });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    expect(llamadasCalendario(llamadas)).toStrictEqual([`/api/calendario?desde=${DESDE}&hasta=${HASTA}`]);
    expect(within(cuadricula()).getAllByRole("row")).toHaveLength(7); // encabezado y seis semanas
    expect(within(cuadricula()).getAllByRole("button")).toHaveLength(42);
    expect(within(cuadricula()).getAllByRole("columnheader").map((c) => c.textContent)).toStrictEqual(["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]);
  });

  it("cada día dice su fecha y cuántas hay de cada estado; hoy lo dice con la palabra; los vecinos también se ofrecen", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-10", { [cal(DESDE, HASTA)]: vistaCalendario([...DEL_11, del("2026-12-01", { serie_id: 9 })], DESDE, HASTA) });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    expect(celda("miércoles 11 de noviembre: 2 hechas, 1 pendiente, 1 atrasada")).toBeInTheDocument();
    expect(celda("martes 10 de noviembre, hoy: sin actividades")).toHaveAttribute("aria-current", "date");
    expect(celda("lunes 26 de octubre: sin actividades")).toBeInTheDocument();
    expect(celda("martes 1 de diciembre: 1 pendiente")).toBeInTheDocument();
    // Las cifras se ven con su palabra, no solo con color.
    const once = celda(/^miércoles 11 de noviembre/);
    expect(within(once).getByText("hechas")).toBeInTheDocument();
    expect(within(once).getByText("pendiente")).toBeInTheDocument();
    expect(within(once).getByText("atrasada")).toBeInTheDocument();
  });

  it("la cuadrícula tiene un solo punto de tabulación (el día elegido) y las flechas, Inicio y Fin mueven entre días", async () => {
    const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-11", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA) });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    const tabulables = within(cuadricula())
      .getAllByRole("button")
      .filter((b) => b.tabIndex === 0);
    expect(tabulables).toHaveLength(1);
    expect(tabulables[0]).toHaveAccessibleName(/^miércoles 11 de noviembre/);
    expect(tabulables[0]).toHaveAttribute("aria-pressed", "true");

    act(() => tabulables[0].focus());
    await usuario.keyboard("{ArrowRight}");
    expect(celda(/^jueves 12 de noviembre/)).toHaveFocus();
    await usuario.keyboard("{ArrowDown}");
    expect(celda(/^jueves 19 de noviembre/)).toHaveFocus();
    await usuario.keyboard("{ArrowLeft}");
    expect(celda(/^miércoles 18 de noviembre/)).toHaveFocus();
    await usuario.keyboard("{ArrowUp}");
    expect(celda(/^miércoles 11 de noviembre/)).toHaveFocus();
    await usuario.keyboard("{End}");
    expect(celda(/^domingo 15 de noviembre/)).toHaveFocus();
    await usuario.keyboard("{Home}");
    expect(celda(/^lunes 9 de noviembre/)).toHaveFocus();
    // El punto de tabulación sigue al foco; mover no elige.
    expect(celda(/^lunes 9 de noviembre/)).toHaveAttribute("tabindex", "0");
    expect(celda(/^miércoles 11 de noviembre/)).toHaveAttribute("tabindex", "-1");
    expect(consulta()).toBe("?vista=mes&fecha=2026-11-11");
  });

  it("elegir un día con Enter muestra su lista debajo, lleva el foco a ella y lo guarda en la URL sin volver a pedir el mes", async () => {
    const { usuario, llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
      [cal(DESDE, HASTA)]: vistaCalendario([...DEL_11, del("2026-11-10", { serie_id: 9, titulo: "Lo del martes" })], DESDE, HASTA),
    });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    // Al abrir, la lista es la del día de la URL.
    expect(screen.getByRole("heading", { level: 2, name: /^Martes 10 de noviembre/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Lo del martes/ })).toBeInTheDocument();

    act(() => celda(/^martes 10 de noviembre/).focus());
    await usuario.keyboard("{ArrowRight}{Enter}");
    const titulo = await screen.findByRole("heading", { level: 2, name: /^Miércoles 11 de noviembre/ });
    expect(titulo).toHaveFocus();
    expect(consulta()).toBe("?vista=mes&fecha=2026-11-11");
    expect(celda(/^miércoles 11 de noviembre/)).toHaveAttribute("aria-pressed", "true");
    const lista = screen.getByRole("region", { name: /^Miércoles 11 de noviembre/ });
    expect(within(lista).getByRole("checkbox", { name: /Verificar el respaldo/ })).toBeChecked();
    expect(within(lista).getByRole("checkbox", { name: /Revisar el correo del turno/ })).not.toBeChecked();
    expect(within(lista).getByText("Atrasada")).toBeInTheDocument();
    expect(screen.queryByText("Lo del martes")).not.toBeInTheDocument();
    // La lista del día no lleva la agenda por horas.
    expect(screen.queryByRole("list", { name: "Por hora" })).not.toBeInTheDocument();
    expect(llamadasCalendario(llamadas)).toHaveLength(1);
  });

  it("marcar en la lista del día actualiza los contadores de su celda; si el servidor rechaza, revierte con aviso", async () => {
    const correo = DEL_11[2];
    const licencia = DEL_11[3];
    const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-11", {
      // Tras marcar se vuelve a pedir el periodo: ya con el correo hecho.
      [cal(DESDE, HASTA)]: [vistaCalendario(DEL_11, DESDE, HASTA), vistaCalendario(DEL_11.map((i) => (i === correo ? completado(correo) : i)), DESDE, HASTA)],
      [PUT(correo)]: { estado: 200, cuerpo: completado(correo) },
      [PUT(licencia)]: { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } },
    });
    const lista = await screen.findByRole("region", { name: /^Miércoles 11 de noviembre/ });
    await usuario.click(within(lista).getByRole("checkbox", { name: /Revisar el correo del turno/ }));
    await waitFor(() => expect(celda("miércoles 11 de noviembre: 3 hechas, 1 atrasada")).toBeInTheDocument());

    const casilla = within(lista).getByRole("checkbox", { name: /Renovar la licencia/ });
    await usuario.click(casilla);
    await waitFor(() => expect(casilla).not.toBeChecked());
    expect((document.querySelector('p[role="status"]') as HTMLElement)).toHaveTextContent("Algo falló");
    expect(within(lista).getByText(/Algo falló/)).toBeInTheDocument();
    expect(celda("miércoles 11 de noviembre: 3 hechas, 1 atrasada")).toBeInTheDocument();
  });

  it("las flechas con Alt, Ctrl o Meta no se interceptan (Alt+Flecha es «Atrás» del navegador)", async () => {
    const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-11", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA) });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    const once = celda(/^miércoles 11 de noviembre/);
    act(() => once.focus());
    for (const tecla of ["{Alt>}{ArrowLeft}{/Alt}", "{Control>}{ArrowRight}{/Control}", "{Meta>}{ArrowDown}{/Meta}", "{Alt>}{Home}{/Alt}"]) {
      await usuario.keyboard(tecla);
      expect(once).toHaveFocus();
    }
    // Con Alt el navegador conserva su gesto (no se cancela); la flecha sola mueve y sí se cancela.
    const sinModificador = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    const conAlt = new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true });
    act(() => void once.dispatchEvent(conAlt));
    expect(conAlt.defaultPrevented).toBe(false);
    expect(once).toHaveFocus();
    act(() => void once.dispatchEvent(sinModificador));
    expect(sinModificador.defaultPrevented).toBe(true);
    expect(celda(/^jueves 12 de noviembre/)).toHaveFocus();
  });

  it("la lista del día de hoy lo dice en su título", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-10", { [cal(DESDE, HASTA)]: vistaCalendario([del("2026-11-10", { serie_id: 9, titulo: "Lo del martes" })], DESDE, HASTA) });
    expect(await screen.findByRole("heading", { level: 2, name: /^Martes 10 de noviembre, hoy,\s*1\s*actividad$/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /^Martes 10 de noviembre, hoy,/ })).toBeInTheDocument();
  });

  it("otro día no lleva «hoy» en el título de su lista", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-11", { [cal(DESDE, HASTA)]: vistaCalendario(DEL_11, DESDE, HASTA) });
    expect(await screen.findByRole("heading", { level: 2, name: /^Miércoles 11 de noviembre,\s*4\s*actividades$/ })).toBeInTheDocument();
  });

  it("una atrasada en la lista del día dice «Atrasada» y conserva su hora (no «desde…»); su tira lleva la casilla ámbar", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-11", { [cal(DESDE, HASTA)]: vistaCalendario(DEL_11, DESDE, HASTA) });
    const lista = await screen.findByRole("region", { name: /^Miércoles 11 de noviembre/ });
    const casilla = within(lista).getByRole("checkbox", { name: /Renovar la licencia/ });
    // Fuera de Hoy, el estado va en el nombre de la casilla (una pendiente no lo lleva).
    expect(casilla).toHaveAccessibleName("Renovar la licencia sin hora, atrasada");
    expect(within(lista).getByRole("checkbox", { name: /Revisar el correo del turno/ })).toHaveAccessibleName("Revisar el correo del turno sin hora");
    const tira = casilla.closest("li") as HTMLElement;
    expect(within(tira).getByText("Atrasada")).toBeInTheDocument();
    // El borde ámbar de la casilla es solo visual (la palabra ya lo dice): lo da esta clase.
    expect(tira).toHaveClass("tira--atrasada");
    // Las que no están atrasadas no lo llevan.
    expect(within(lista).getByRole("checkbox", { name: /Revisar el correo del turno/ }).closest("li")).not.toHaveClass("tira--atrasada");
  });

  describe("sin resolver", () => {
    /** El domingo 8: tres atrasadas (la racha actual) y una sin resolver (una serie que no arrastra). */
    const DEL_8 = [
      atrasada("2026-11-08", { serie_id: 1, titulo: "Revisar alertas del firewall", hora: "10:30" }),
      atrasada("2026-11-08", { serie_id: 2, titulo: "Conciliar accesos" }),
      atrasada("2026-11-08", { serie_id: 3, titulo: "Renovar la licencia" }),
      sinResolver("2026-11-08", { serie_id: 4, titulo: "Verificar respaldo nocturno", hora: "08:00", duracion_min: 15 }),
    ];

    it("la celda la cuenta aparte, con su glifo en tinta (no ámbar) y su palabra en el nombre", async () => {
      await abrir("/calendario?vista=mes&fecha=2026-11-10", { [cal(DESDE, HASTA)]: vistaCalendario(DEL_8, DESDE, HASTA) });
      await screen.findByRole("table", { name: /^Noviembre de 2026/ });
      const ocho = celda("domingo 8 de noviembre: 3 atrasadas, 1 sin resolver");
      const cuenta = within(ocho).getByText("sin resolver").closest(".cuenta-dia") as HTMLElement;
      expect(cuenta).toHaveClass("cuenta-dia--sin-resolver");
      expect(cuenta).not.toHaveClass("cuenta-dia--atrasada");
      expect(cuenta).toHaveTextContent("1");
    });

    it("en la lista del día dice «Sin resolver» en tinta, sin la casilla ámbar, y se puede marcar", async () => {
      await abrir("/calendario?vista=mes&fecha=2026-11-08", { [cal(DESDE, HASTA)]: vistaCalendario(DEL_8, DESDE, HASTA) });
      const lista = await screen.findByRole("region", { name: /^Domingo 8 de noviembre/ });
      const casilla = within(lista).getByRole("checkbox", { name: /Verificar respaldo nocturno/ });
      expect(casilla).not.toBeChecked();
      // Con Tab, la atrasada y la sin resolver no suenan igual.
      expect(casilla).toHaveAccessibleName("Verificar respaldo nocturno 08:00 · 15 min, sin resolver");
      expect(within(lista).getByRole("checkbox", { name: /Revisar alertas del firewall/ })).toHaveAccessibleName("Revisar alertas del firewall 10:30, atrasada");
      const tira = casilla.closest("li") as HTMLElement;
      const marca = within(tira).getByText("Sin resolver");
      expect(marca).toHaveClass("marca-sin-resolver");
      expect(marca).not.toHaveClass("marca-atraso");
      expect(tira).not.toHaveClass("tira--atrasada");
      expect(within(tira).queryByText("Atrasada")).not.toBeInTheDocument();
      // Su menú ofrece lo mismo que a una atrasada.
      expect(within(tira).getByRole("button", { name: /^Acciones de «/ })).toBeInTheDocument();
    });
  });

  it("la leyenda se titula «Glifos», como en la maqueta", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-11", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA) });
    const leyenda = await screen.findByRole("list", { name: "Glifos" });
    expect(within(leyenda).getAllByRole("listitem").map((l) => l.textContent)).toStrictEqual(["Hechas", "Pendientes", "Atrasadas", "Sin resolver", "Omitidas"]);
  });

  it("un día elegido sin nada lo dice", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-14", { [cal(DESDE, HASTA)]: vistaCalendario(DEL_11, DESDE, HASTA) });
    const lista = await screen.findByRole("region", { name: /^Sábado 14 de noviembre/ });
    expect(within(lista).getByText("Nada para este día")).toBeInTheDocument();
  });

  it("elegir un día del mes vecino lleva a ese mes, con la lista de ese día y el foco en ella", async () => {
    const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
      [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA),
      [cal("2026-09-28", "2026-11-01")]: vistaCalendario([del("2026-10-26", { titulo: "Cierre de octubre" })], "2026-09-28", "2026-11-01"),
    });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    await usuario.click(celda(/^lunes 26 de octubre/));
    expect(consulta()).toBe("?vista=mes&fecha=2026-10-26");
    expect(await screen.findByRole("heading", { level: 1, name: "Octubre de 2026" })).toBeInTheDocument();
    const titulo = await screen.findByRole("heading", { level: 2, name: /^Lunes 26 de octubre/ });
    await waitFor(() => expect(titulo).toHaveFocus());
    expect(screen.getByRole("checkbox", { name: /Cierre de octubre/ })).toBeInTheDocument();
  });

  it("cambiar de mes conserva el alcance elegido y la vista", async () => {
    const { usuario, llamadas } = await abrir(
      "/calendario?vista=mes&fecha=2026-11-10",
      {
        "GET /api/personas": PERSONAS_JEFE,
        [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA),
        [`${cal(DESDE, HASTA)}&equipo=1`]: vistaCalendario([], DESDE, HASTA),
        [`${cal("2026-11-30", "2027-01-03")}&equipo=1`]: vistaCalendario([], "2026-11-30", "2027-01-03"),
      },
      YO_JEFE,
    );
    const viendo = await screen.findByRole("combobox", { name: "Viendo" });
    await within(viendo).findByRole("option", { name: "Diego Robles" });
    await usuario.selectOptions(viendo, "Todo el equipo");
    await waitFor(() => expect(llamadasCalendario(llamadas)).toContain(`/api/calendario?desde=${DESDE}&hasta=${HASTA}&equipo=1`));
    await usuario.click(within(screen.getByRole("group", { name: "Periodo" })).getByRole("link", { name: "Mes siguiente" }));
    expect(consulta()).toBe("?vista=mes&fecha=2026-12-10");
    expect(await screen.findByRole("table", { name: /^Diciembre de 2026/ })).toBeInTheDocument();
    expect(llamadasCalendario(llamadas)).toContain("/api/calendario?desde=2026-11-30&hasta=2027-01-03&equipo=1");
    expect(screen.getByRole("combobox", { name: "Viendo" })).toHaveDisplayValue("Todo el equipo");
  });

  describe("ausencias", () => {
    /** Las de Ana (la de la sesión): una aprobada del jueves 12 al viernes 13, una cancelada y una solicitada. */
    const DE_ANA = [
      ausencia({ id: 1, usuario_id: YO.id, desde: "2026-11-12", hasta: "2026-11-13", estado: "aprobada" }),
      ausencia({ id: 2, usuario_id: YO.id, desde: "2026-11-18", hasta: "2026-11-19", estado: "cancelada" }),
      ausencia({ id: 3, usuario_id: YO.id, desde: "2026-11-25", hasta: "2026-11-26", estado: "solicitada" }),
    ];

    it("mes_marca_dias_ausente", async () => {
      const { llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: vistaCalendario([del("2026-11-13", { serie_id: 5, titulo: "Reporte diario de caja", situacion: "sin_resolver" })], DESDE, HASTA),
        "GET /api/ausencias": { estado: 200, cuerpo: DE_ANA },
      });
      const jueves = await within(await screen.findByRole("table", { name: /^Noviembre de 2026/ })).findByRole("button", { name: "jueves 12 de noviembre, ausente: sin actividades" });
      expect(within(jueves).getByText("Ausente")).toBeInTheDocument();
      expect(celda("viernes 13 de noviembre, ausente: 1 sin resolver")).toBeInTheDocument();
      // Ni la cancelada ni la solicitada marcan nada.
      expect(within(celda(/^miércoles 18 de noviembre/)).queryByText("Ausente")).not.toBeInTheDocument();
      expect(celda("miércoles 25 de noviembre: sin actividades")).toBeInTheDocument();
      expect(llamadas.filter((l) => l.ruta.startsWith("/api/ausencias")).map((l) => l.ruta)).toStrictEqual(["/api/ausencias"]);
    });

    it("con alcance de una persona marca sus ausencias; con el equipo no se piden", async () => {
      const { usuario, llamadas } = await abrir(
        "/calendario?vista=mes&fecha=2026-11-10",
        {
          "GET /api/personas": PERSONAS_JEFE,
          "GET /api/ausencias": { estado: 200, cuerpo: [] },
          "GET /api/ausencias?usuario=9": { estado: 200, cuerpo: [ausencia({ usuario_id: 9, desde: "2026-11-16", hasta: "2026-11-16", estado: "aprobada" })] },
          [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA),
          [`${cal(DESDE, HASTA)}&usuario=9`]: vistaCalendario([], DESDE, HASTA),
          [`${cal(DESDE, HASTA)}&equipo=1`]: vistaCalendario([], DESDE, HASTA),
        },
        YO_JEFE,
      );
      const viendo = await screen.findByRole("combobox", { name: "Viendo" });
      await within(viendo).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(viendo, "Diego Robles");
      expect(await within(await screen.findByRole("table", { name: /^Noviembre de 2026/ })).findByRole("button", { name: "lunes 16 de noviembre, ausente: sin actividades" })).toBeInTheDocument();
      await usuario.selectOptions(viendo, "Todo el equipo");
      await waitFor(() => expect(llamadasCalendario(llamadas)).toContain(`/api/calendario?desde=${DESDE}&hasta=${HASTA}&equipo=1`));
      expect(await within(await screen.findByRole("table", { name: /^Noviembre de 2026/ })).findByRole("button", { name: "lunes 16 de noviembre: sin actividades" })).toBeInTheDocument();
      expect(llamadas.filter((l) => l.ruta.startsWith("/api/ausencias?equipo"))).toHaveLength(0);
    });

    it("si las ausencias no cargan, el calendario se ve igual, sin marcas", async () => {
      await abrir("/calendario?vista=mes&fecha=2026-11-10", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA), "GET /api/ausencias": "red" });
      expect(await within(await screen.findByRole("table", { name: /^Noviembre de 2026/ })).findByRole("button", { name: "jueves 12 de noviembre: sin actividades" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});

describe("Calendario: Mes con festivos", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const festivos = [{ fecha: "2026-11-16", nombre: "Día de la Revolución" }];

  it("la celda muestra el nombre, lo dice en su nombre accesible y en el título de la lista del día", async () => {
    await abrir("/calendario?vista=mes&fecha=2026-11-16", { [cal(DESDE, HASTA)]: vistaCalendario([], DESDE, HASTA, "2026-11-10", festivos) });
    await screen.findByRole("table", { name: /^Noviembre de 2026/ });
    const dia = celda("lunes 16 de noviembre, festivo: Día de la Revolución: sin actividades");
    expect(within(dia).getByText("Día de la Revolución")).toHaveClass("marca-festivo");
    expect(document.getElementById("mes-lista")).toHaveTextContent("Lunes 16 de noviembre, Festivo: Día de la Revolución");
    // El festivo no cambia el estado vacío del día.
    expect(screen.getByText("Nada para este día")).toBeInTheDocument();
  });
});
