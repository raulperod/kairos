// Calendario, vista de Semana: siete columnas de lunes a domingo con mini tarjetas que abren el detalle.
import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aCargoDe, aCargoDelEquipo, aCargoDeVarias, atrasada, completado, item, sinResolver, vistaCalendario } from "../../pruebas/actividades";
import { simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { PERSONAS_JEFE, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";

const LUNES = "2026-11-09";
const DOMINGO = "2026-11-15";
const cal = (desde: string, hasta: string) => `GET /api/calendario?desde=${desde}&hasta=${hasta}`;

/** Abre `ruta` con el reloj del navegador el martes 10 de noviembre de 2026. */
async function abrir(ruta: string, rutas: Parameters<typeof simularApi>[0], yo: Yo = YO) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, ...rutas });
  const app = renderizarApp(ruta);
  await screen.findByRole("heading", { level: 1 });
  return { ...api, ...app };
}

const del = (fecha: string, parcial: Parameters<typeof item>[0] = {}) => item({ fecha_original: fecha, fecha_efectiva: fecha, ...parcial });

describe("Calendario: Semana", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pide de lunes a domingo y coloca cada actividad en la columna de su día, en el orden recibido", async () => {
    const items = [
      atrasada(LUNES, { serie_id: 1, titulo: "Conciliar la caja" }),
      del("2026-11-10", { serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", duracion_min: 15 }),
      del("2026-11-10", { serie_id: 3, titulo: "Revisar el correo del turno" }),
      del("2026-11-12", { serie_id: 4, titulo: "Llamar al proveedor", hora: "12:30" }),
    ];
    const { llamadas } = await abrir("/calendario?vista=semana&fecha=2026-11-10", { [cal(LUNES, DOMINGO)]: vistaCalendario(items, LUNES, DOMINGO) });
    expect(await screen.findByRole("link", { name: /Conciliar la caja/ })).toBeInTheDocument();
    expect(llamadas.filter((l) => l.ruta.startsWith("/api/calendario")).map((l) => l.ruta)).toStrictEqual([`/api/calendario?desde=${LUNES}&hasta=${DOMINGO}`]);

    const lunes = screen.getByRole("region", { name: "Lunes 9 de noviembre" });
    expect(within(lunes).getAllByRole("link").map((a) => a.getAttribute("href"))).toStrictEqual([`/actividad/1?fecha=${LUNES}`]);
    const martes = screen.getByRole("region", { name: "Martes 10 de noviembre, hoy" });
    const enlaces = within(martes).getAllByRole("link");
    expect(enlaces).toHaveLength(2);
    expect(enlaces[0]).toHaveAccessibleName(/^08:00, Respaldo de la base/);
    expect(enlaces[1]).toHaveAccessibleName(/^Sin hora, Revisar el correo del turno/);
    expect(within(screen.getByRole("region", { name: "Jueves 12 de noviembre" })).getByRole("link", { name: /Llamar al proveedor/ })).toBeInTheDocument();
  });

  it("el encabezado de cada columna dice día y fecha, de lunes a domingo; un día sin nada dice «Nada»", async () => {
    await abrir("/calendario?vista=semana&fecha=2026-11-12", { [cal(LUNES, DOMINGO)]: vistaCalendario([], LUNES, DOMINGO) });
    await screen.findByRole("region", { name: "Lunes 9 de noviembre" });
    const nombres = [
      "Lunes 9 de noviembre",
      "Martes 10 de noviembre, hoy",
      "Miércoles 11 de noviembre",
      "Jueves 12 de noviembre",
      "Viernes 13 de noviembre",
      "Sábado 14 de noviembre",
      "Domingo 15 de noviembre",
    ];
    const encabezados = screen.getAllByRole("heading", { level: 2 });
    expect(encabezados).toHaveLength(7);
    encabezados.forEach((encabezado, i) => expect(encabezado).toHaveAccessibleName(nombres[i]));
    expect(within(screen.getByRole("region", { name: "Sábado 14 de noviembre" })).getByText("Nada")).toBeInTheDocument();
  });

  it("cada tarjeta dice su hora, título, categoría y situación con palabras, y abre el detalle en su fecha original", async () => {
    const respaldos = { id: 3, nombre: "Respaldos", color: "petroleo" as const };
    const items = [
      completado(del("2026-11-11", { serie_id: 5, titulo: "Verificar el respaldo", hora: "08:00", categoria: respaldos }), { completada_hora: "08:05" }),
      del("2026-11-11", { serie_id: 6, titulo: "Respaldo semanal", hora: "16:00", situacion: "omitida" }),
      item({ serie_id: 7, titulo: "Preparar el reporte", fecha_original: "2026-11-10", fecha_efectiva: "2026-11-11", pospuesta: true }),
      atrasada("2026-11-10", { serie_id: 8, titulo: "Renovar la licencia" }),
    ];
    await abrir("/calendario?vista=semana&fecha=2026-11-11", { [cal(LUNES, DOMINGO)]: vistaCalendario(items, LUNES, DOMINGO) });
    const hecha = await screen.findByRole("link", { name: /Verificar el respaldo/ });
    expect(hecha).toHaveAccessibleName("08:00, Verificar el respaldo, categoría Respaldos, hecha a las 08:05");
    expect(screen.getByRole("link", { name: /Respaldo semanal/ })).toHaveAccessibleName("16:00, Respaldo semanal, omitida");
    const pospuesta = screen.getByRole("link", { name: /Preparar el reporte/ });
    expect(pospuesta).toHaveAccessibleName("Sin hora, Preparar el reporte, pospuesta");
    expect(pospuesta).toHaveAttribute("href", "/actividad/7?fecha=2026-11-10");
    expect(within(screen.getByRole("region", { name: "Martes 10 de noviembre, hoy" })).getByRole("link", { name: /Renovar la licencia/ })).toHaveAccessibleName(
      "Sin hora, Renovar la licencia, atrasada",
    );
    // Se ve con palabras, no solo con color.
    expect(within(hecha).getByText(/Hecha/)).toBeInTheDocument();
    expect(screen.getByText("Omitida")).toBeInTheDocument();
    expect(screen.getByText("Pospuesta")).toBeInTheDocument();
    expect(screen.getByText("Atrasada")).toBeInTheDocument();
    // En la Semana no se marca: se abre el detalle.
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("una sin resolver lo dice en tinta, con su palabra, y la cabeza la cuenta aparte de las atrasadas", async () => {
    const items = [
      completado(del("2026-11-09", { serie_id: 1, titulo: "Revisar alertas del firewall", hora: "10:30" })),
      atrasada("2026-11-09", { serie_id: 2, titulo: "Conciliar accesos" }),
      sinResolver("2026-11-09", { serie_id: 3, titulo: "Verificar respaldo nocturno", hora: "08:00" }),
      sinResolver("2026-11-09", { serie_id: 4, titulo: "Reporte semanal" }),
    ];
    await abrir("/calendario?vista=semana&fecha=2026-11-11", { [cal(LUNES, DOMINGO)]: vistaCalendario(items, LUNES, DOMINGO) });
    const mini = within(await screen.findByRole("region", { name: /^Lunes 9 de noviembre/ })).getByRole("link", { name: /Verificar respaldo nocturno/ });
    expect(mini).toHaveAccessibleName("08:00, Verificar respaldo nocturno, sin resolver");
    expect(mini).toHaveClass("mini--sin-resolver");
    expect(mini).not.toHaveClass("mini--atrasada");
    const marca = within(mini).getByText("Sin resolver");
    expect(marca).toHaveClass("marca-sin-resolver");
    expect(marca).not.toHaveClass("marca-atraso");
    expect(screen.getByText("4 actividades: 1 hecha, 1 atrasada, 2 sin resolver")).toBeInTheDocument();
  });

  it("tocar una tarjeta abre el detalle de esa actividad", async () => {
    const { usuario } = await abrir("/calendario?vista=semana&fecha=2026-11-10", {
      [cal(LUNES, DOMINGO)]: vistaCalendario([del("2026-11-12", { serie_id: 4, titulo: "Llamar al proveedor" })], LUNES, DOMINGO),
      "GET /api/series/4?fecha=2026-11-12": { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No existe" } } },
    });
    await usuario.click(await screen.findByRole("link", { name: /Llamar al proveedor/ }));
    await waitFor(() => expect(screen.getByTestId("ruta")).toHaveTextContent("/actividad/4"));
  });

  it("viendo al equipo, cada tarjeta muestra las iniciales del responsable y lo dice en su nombre; en lo propio, no", async () => {
    const items = [
      del("2026-11-10", { serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", a_cargo: aCargoDe(30, "Diego Robles") }),
      del("2026-11-11", { serie_id: 3, titulo: "Revisar el correo del turno", a_cargo: aCargoDe(31, "Sofía Camacho") }),
    ];
    const { usuario } = await abrir(
      "/calendario?vista=semana&fecha=2026-11-10",
      {
        "GET /api/personas": PERSONAS_JEFE,
        // En lo propio, lo lleva solo la jefa.
        [cal(LUNES, DOMINGO)]: vistaCalendario(items.map((i) => ({ ...i, a_cargo: aCargoDe(YO_JEFE.id, YO_JEFE.nombre) })), LUNES, DOMINGO),
        [`${cal(LUNES, DOMINGO)}&equipo=1`]: vistaCalendario(items, LUNES, DOMINGO),
      },
      YO_JEFE,
    );
    const propia = await screen.findByRole("link", { name: /Respaldo de la base/ });
    expect(propia).toHaveAccessibleName("08:00, Respaldo de la base");
    expect(within(propia).queryByText("DR")).not.toBeInTheDocument();

    const viendo = await screen.findByRole("combobox", { name: "Viendo" });
    await within(viendo).findByRole("option", { name: "Diego Robles" });
    await usuario.selectOptions(viendo, "Todo el equipo");
    await waitFor(() => expect(screen.getByRole("link", { name: /Respaldo de la base/ })).toHaveAccessibleName("08:00, Respaldo de la base, a cargo de Diego Robles"));
    const deDiego = screen.getByRole("link", { name: /Respaldo de la base/ });
    expect(within(deDiego).getByText("DR")).toBeInTheDocument();
    const deSofia = screen.getByRole("link", { name: /Revisar el correo del turno/ });
    expect(deSofia).toHaveAccessibleName("Sin hora, Revisar el correo del turno, a cargo de Sofía Camacho");
    expect(within(deSofia).getByText("SC")).toBeInTheDocument();
  });

  it("viendo al equipo, una compartida lleva «AL +1» y dice «a cargo de Ana López e Iván Soto»; la del equipo, su icono", async () => {
    const items = [
      del("2026-11-10", { serie_id: 2, titulo: "Revisar alertas", hora: "12:00", a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 8, nombre: "Iván Soto" }) }),
      del("2026-11-10", { serie_id: 3, titulo: "Revisar la cola", hora: "08:00", a_cargo: aCargoDelEquipo(1, "Operaciones") }),
    ];
    const { usuario } = await abrir(
      "/calendario?vista=semana&fecha=2026-11-10",
      {
        "GET /api/personas": PERSONAS_JEFE,
        [cal(LUNES, DOMINGO)]: vistaCalendario([], LUNES, DOMINGO),
        [`${cal(LUNES, DOMINGO)}&equipo=1`]: vistaCalendario(items, LUNES, DOMINGO),
      },
      YO_JEFE,
    );
    const viendo = await screen.findByRole("combobox", { name: "Viendo" });
    await within(viendo).findByRole("option", { name: "Diego Robles" });
    await usuario.selectOptions(viendo, "Todo el equipo");
    const alertas = await screen.findByRole("link", { name: /Revisar alertas/ });
    expect(alertas).toHaveAccessibleName("12:00, Revisar alertas, a cargo de Ana López e Iván Soto");
    const grupo = alertas.querySelector(".mini__ficha-grupo") as HTMLElement;
    expect(grupo).toHaveAttribute("title", "Ana López e Iván Soto");
    expect(grupo).toHaveTextContent(/^AL\+1$/);
    const cola = screen.getByRole("link", { name: /Revisar la cola/ });
    expect(cola).toHaveAccessibleName("08:00, Revisar la cola, a cargo de todo el equipo: Equipo Operaciones");
    const ficha = cola.querySelector(".mini__ficha") as HTMLElement;
    expect(ficha).toHaveClass("ficha__iniciales--equipo");
    expect(ficha.querySelector("svg")).not.toBeNull();
    expect(ficha.closest("[title]")).toHaveAttribute("title", "Todo el equipo: Equipo Operaciones");
  });

  it("hecha por otra persona: la mini tarjeta lleva solo el sello; «por Iván Soto» va en su nombre", async () => {
    const hecha = completado(del("2026-11-10", { serie_id: 6, titulo: "Revisar alertas", hora: "12:00", a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 8, nombre: "Iván Soto" }) }), {
      completada_hora: "12:20",
      completada_por: { id: 8, nombre: "Iván Soto" },
    });
    await abrir("/calendario?vista=semana&fecha=2026-11-10", { [cal(LUNES, DOMINGO)]: vistaCalendario([hecha], LUNES, DOMINGO) });
    const mini = await screen.findByRole("link", { name: /Revisar alertas/ });
    expect(mini).toHaveAccessibleName("12:00, Revisar alertas, a cargo de Ana López (tú) e Iván Soto, hecha a las 12:20 por Iván Soto");
    expect(mini.querySelector(".mini__estado .sello")).toHaveTextContent("Hecha 12:20");
    // La aprobación pone "por Iván" a la vista solo en Hoy y en Seguimiento.
    expect(mini.querySelector(".sello-firma__por")).toBeNull();
    expect(mini).not.toHaveTextContent("por Iván");
  });

  it("Semana siguiente conserva la vista y pide la semana que sigue", async () => {
    const { usuario, llamadas } = await abrir("/calendario?vista=semana&fecha=2026-11-10", {
      [cal(LUNES, DOMINGO)]: vistaCalendario([], LUNES, DOMINGO),
      [cal("2026-11-16", "2026-11-22")]: vistaCalendario([], "2026-11-16", "2026-11-22"),
    });
    await screen.findByRole("region", { name: "Lunes 9 de noviembre" });
    await usuario.click(within(screen.getByRole("group", { name: "Periodo" })).getByRole("link", { name: "Semana siguiente" }));
    expect(await screen.findByRole("region", { name: "Lunes 16 de noviembre" })).toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === "/api/calendario?desde=2026-11-16&hasta=2026-11-22")).toBe(true);
  });

  describe("fechas cubiertas por una suplente", () => {
    const cubierta = del("2026-11-11", { serie_id: 30, titulo: "Reporte diario de caja", hora: "09:00", a_cargo: aCargoDe(2, "Laura Méndez"), cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López" });

    it("mini_tarjeta_dice_cubre_a", async () => {
      await abrir("/calendario?vista=semana&fecha=2026-11-11", { [cal(LUNES, DOMINGO)]: vistaCalendario([cubierta], LUNES, DOMINGO) });
      const mini = await screen.findByRole("link", { name: /Reporte diario de caja/ });
      expect(within(mini).getByText("Cubre a Laura")).toBeInTheDocument();
      // El nombre accesible lo dice en lugar de quién la lleva.
      expect(mini).toHaveAccessibleName("09:00, Reporte diario de caja, cubre a Laura");
    });

    it("viendo al equipo, la mini tarjeta dice «Ana cubre a Laura»", async () => {
      const { usuario } = await abrir(
        "/calendario?vista=semana&fecha=2026-11-11",
        {
          "GET /api/personas": PERSONAS_JEFE,
          [cal(LUNES, DOMINGO)]: vistaCalendario([], LUNES, DOMINGO),
          [`${cal(LUNES, DOMINGO)}&equipo=1`]: vistaCalendario([cubierta], LUNES, DOMINGO),
        },
        YO_JEFE,
      );
      const viendo = await screen.findByRole("combobox", { name: "Viendo" });
      await within(viendo).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(viendo, "Todo el equipo");
      const mini = await screen.findByRole("link", { name: /Reporte diario de caja/ });
      expect(within(mini).getByText("Ana cubre a Laura")).toBeInTheDocument();
      expect(mini).toHaveAccessibleName("09:00, Reporte diario de caja, Ana cubre a Laura");
    });
  });
});

describe("Calendario: Semana con festivos y fechas movidas", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const festivos = [{ fecha: "2026-11-09", nombre: "Puente de prueba" }];
  const movida = item({ serie_id: 7, titulo: "Cerrar la nómina", fecha_original: "2026-11-08", fecha_efectiva: "2026-11-10", movida_por: "domingo" });

  it("el encabezado del festivo dice su nombre y el día sin actividades sigue diciendo «Nada»", async () => {
    await abrir("/calendario?vista=semana&fecha=2026-11-10", { [cal(LUNES, DOMINGO)]: vistaCalendario([movida], LUNES, DOMINGO, "2026-11-10", festivos) });
    const lunes = await screen.findByRole("region", { name: "Lunes 9 de noviembre, festivo: Puente de prueba" });
    expect(within(lunes).getByText("Puente de prueba")).toHaveAttribute("title", "Puente de prueba");
    expect(within(lunes).getByText("Nada")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Miércoles 11 de noviembre" })).not.toHaveTextContent("Puente de prueba");
  });

  it("la mini tarjeta de una movida dice por qué, también para el lector", async () => {
    await abrir("/calendario?vista=semana&fecha=2026-11-10", { [cal(LUNES, DOMINGO)]: vistaCalendario([movida], LUNES, DOMINGO) });
    const mini = await screen.findByRole("link", { name: /pasó del 8 de noviembre por ser domingo/ });
    expect(within(mini).getByText("Pasó del 8 de noviembre por ser domingo")).toBeInTheDocument();
    expect(mini).not.toHaveTextContent("Pospuesta");
  });
});
