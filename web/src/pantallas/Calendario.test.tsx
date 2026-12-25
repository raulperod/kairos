// Calendario: navegación por fechas en la URL y la vista de Día (agenda por horas y "Sin hora").
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../api/actividades";
import { aCargoDe, aCargoDelEquipo, aCargoDeVarias, atrasada, completado, detalleSerie, item, serieDetalle, sinResolver, vistaCalendario } from "../pruebas/actividades";
import { diferida, type Llamada, type Simulada, simularApi, YO } from "../pruebas/api";
import { renderizarApp } from "../pruebas/aplicacion";
import { CONSULTA_CELULAR } from "../componentes/useCelular";
import { PERSONAS_JEFE, YO_JEFE } from "../pruebas/cuentas";
import type { Yo } from "../sesion/ProveedorSesion";

const HOY = "2026-11-10";
const cal = (desde: string, hasta = desde) => `GET /api/calendario?desde=${desde}&hasta=${hasta}`;
const PUT = (i: Pick<Item, "serie_id" | "fecha_original">) => `PUT /api/series/${i.serie_id}/ocurrencias/${i.fecha_original}`;
const llamadasA = (llamadas: Llamada[], clave: string) => llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } };

/** Con MemoryRouter no hay barra de direcciones: la sonda muestra la cadena de consulta. */
function Consulta() {
  return <span data-testid="consulta">{useLocation().search}</span>;
}
const consulta = () => screen.getByTestId("consulta").textContent;

/** Abre `ruta` con el reloj del navegador el martes 10 de noviembre de 2026 a las 9:30. */
async function abrir(ruta: string, rutas: Parameters<typeof simularApi>[0], yo: Yo = YO) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, ...rutas });
  const app = renderizarApp(ruta, <Consulta />);
  await screen.findByRole("heading", { level: 1 });
  return { ...api, ...app };
}

const agenda = () => screen.getByRole("list", { name: "Por hora" });
const sinHora = () => screen.getByRole("region", { name: /^Sin hora/ });
const periodo = () => screen.getByRole("group", { name: "Periodo" });
/** La región que anuncia la pantalla (el aviso de una acción es otra, siempre montada). */
const anuncio = () => document.querySelector('p[role="status"]') as HTMLElement;

describe("Calendario", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sin parámetros abre el Día de hoy y lo pide con desde = hasta = hoy", async () => {
    const { llamadas } = await abrir("/calendario", { [cal(HOY)]: vistaCalendario([]) });
    expect(screen.getByRole("heading", { level: 1, name: "Martes 10 de noviembre de 2026" })).toBeInTheDocument();
    expect(within(screen.getByRole("navigation", { name: "Vista del calendario" })).getByRole("link", { name: "Día" })).toHaveAttribute("aria-current", "page");
    await screen.findByText("Nada para este día");
    expect(llamadas.filter((l) => l.ruta.startsWith("/api/calendario")).map((l) => l.ruta)).toStrictEqual([`/api/calendario?desde=${HOY}&hasta=${HOY}`]);
  });

  it("el Día de la URL se pide con desde = hasta = esa fecha", async () => {
    const { llamadas } = await abrir("/calendario?vista=dia&fecha=2026-11-17", { [cal("2026-11-17")]: vistaCalendario([], "2026-11-17", "2026-11-17") });
    expect(screen.getByRole("heading", { level: 1, name: "Martes 17 de noviembre de 2026" })).toBeInTheDocument();
    await screen.findByText("Nada para este día");
    expect(llamadas.some((l) => l.ruta === "/api/calendario?desde=2026-11-17&hasta=2026-11-17")).toBe(true);
  });

  it("una fecha inválida en la URL usa la de hoy", async () => {
    const { llamadas } = await abrir("/calendario?vista=dia&fecha=2026-02-30", { [cal(HOY)]: vistaCalendario([]) });
    expect(screen.getByRole("heading", { level: 1, name: "Martes 10 de noviembre de 2026" })).toBeInTheDocument();
    await screen.findByText("Nada para este día");
    expect(llamadas.some((l) => l.ruta === `/api/calendario?desde=${HOY}&hasta=${HOY}`)).toBe(true);
  });

  it("una vista desconocida en la URL cae en Día", async () => {
    const { llamadas } = await abrir("/calendario?vista=xyz", { [cal(HOY)]: vistaCalendario([]) });
    expect(within(screen.getByRole("navigation", { name: "Vista del calendario" })).getByRole("link", { name: "Día" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1, name: "Martes 10 de noviembre de 2026" })).toBeInTheDocument();
    await screen.findByText("Nada para este día");
    expect(llamadas.some((l) => l.ruta === `/api/calendario?desde=${HOY}&hasta=${HOY}`)).toBe(true);
  });

  it("una fecha que no es fecha (?fecha=hola) usa la de hoy", async () => {
    const { llamadas } = await abrir("/calendario?vista=dia&fecha=hola", { [cal(HOY)]: vistaCalendario([]) });
    expect(screen.getByRole("heading", { level: 1, name: "Martes 10 de noviembre de 2026" })).toBeInTheDocument();
    await screen.findByText("Nada para este día");
    expect(llamadas.some((l) => l.ruta === `/api/calendario?desde=${HOY}&hasta=${HOY}`)).toBe(true);
  });

  it("al cambiar de día no se pintan las actividades del anterior bajo el título nuevo", async () => {
    const respaldo = item({ serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", duracion_min: 15 });
    const manana = diferida<Simulada>();
    const { usuario } = await abrir("/calendario", {
      [cal(HOY)]: vistaCalendario([respaldo]),
      [cal("2026-11-11")]: () => manana.promesa,
    });
    await screen.findByRole("list", { name: "Por hora" });
    await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
    expect(screen.getByRole("heading", { level: 1, name: "Miércoles 11 de noviembre de 2026" })).toBeInTheDocument();
    expect(screen.queryByText(/Respaldo de la base/)).not.toBeInTheDocument();
    await act(async () => manana.resolver(vistaCalendario([], "2026-11-11", "2026-11-11")));
  });

  it("lo que tiene hora va en la agenda y lo que no, en «Sin hora»", async () => {
    const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno" });
    const respaldo = item({ serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", duracion_min: 15 });
    await abrir("/calendario", { [cal(HOY)]: vistaCalendario([respaldo, correo]) });
    await screen.findByRole("list", { name: "Por hora" });
    expect(within(agenda()).getByRole("checkbox", { name: /Respaldo de la base/ })).toBeInTheDocument();
    expect(within(agenda()).queryByText("Revisar el correo del turno")).not.toBeInTheDocument();
    expect(within(sinHora()).getByRole("checkbox", { name: /Revisar el correo del turno/ })).toBeInTheDocument();
    expect(within(sinHora()).queryByText("Respaldo de la base")).not.toBeInTheDocument();
  });

  it("cada bloque dice su hora, duración y título, en orden de hora, y abre el detalle", async () => {
    const temprano = item({ serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", duracion_min: 15 });
    const largo = item({ serie_id: 3, titulo: "Actualizar el inventario", hora: "10:00", duracion_min: 60 });
    const sinDuracion = item({ serie_id: 4, titulo: "Llamar al proveedor", hora: "12:30" });
    await abrir("/calendario", { [cal(HOY)]: vistaCalendario([temprano, largo, sinDuracion]) });
    await screen.findByRole("list", { name: "Por hora" });
    const enlaces = within(agenda()).getAllByRole("link");
    expect(enlaces.map((a) => a.textContent)).toStrictEqual([
      "Respaldo de la base, de 08:00 a 08:15, 15 min",
      "Actualizar el inventario, de 10:00 a 11:00, 1 h",
      "Llamar al proveedor, a las 12:30",
    ]);
    expect(enlaces[1]).toHaveAttribute("href", `/actividad/3?fecha=${HOY}`);
    expect(within(agenda()).getAllByRole("listitem")).toHaveLength(3);
  });

  it("el nombre accesible de cada bloque no lleva espacio antes de la coma, con o sin prefijo de estado", async () => {
    const pospuesta = item({ serie_id: 2, titulo: "Respaldo de la base", hora: "08:00", duracion_min: 15, pospuesta: true, fecha_original: "2026-11-09", motivo: "Sin red" });
    const omitida = item({ serie_id: 3, titulo: "Actualizar el inventario", hora: "10:00", duracion_min: 60, situacion: "omitida", motivo: "Feriado" });
    const sola = item({ serie_id: 4, titulo: "Llamar al proveedor", hora: "12:30" });
    await abrir("/calendario", { [cal(HOY)]: vistaCalendario([pospuesta, omitida, sola]) });
    await screen.findByRole("list", { name: "Por hora" });
    expect(within(agenda()).getAllByRole("link").map((a) => a.getAttribute("aria-label"))).toStrictEqual([
      "Pospuesta: Respaldo de la base, de 08:00 a 08:15, 15 min",
      "Omitida: Actualizar el inventario, de 10:00 a 11:00, 1 h",
      "Llamar al proveedor, a las 12:30",
    ]);
  });

  it("dos actividades que se traslapan en hora se ven las dos", async () => {
    const inventario = item({ serie_id: 3, titulo: "Actualizar el inventario", hora: "10:00", duracion_min: 60 });
    const llamada = item({ serie_id: 4, titulo: "Llamada con el proveedor", hora: "10:30", duracion_min: 30 });
    await abrir("/calendario", { [cal(HOY)]: vistaCalendario([inventario, llamada]) });
    await screen.findByRole("list", { name: "Por hora" });
    expect(within(agenda()).getByRole("checkbox", { name: /Actualizar el inventario/ })).toBeVisible();
    expect(within(agenda()).getByRole("checkbox", { name: /Llamada con el proveedor/ })).toBeVisible();
  });

  it("Anterior y Siguiente cambian la fecha de la URL y piden ese día", async () => {
    const { usuario, llamadas } = await abrir("/calendario", {
      [cal(HOY)]: vistaCalendario([]),
      [cal("2026-11-11")]: vistaCalendario([], "2026-11-11", "2026-11-11"),
      [cal("2026-11-09")]: vistaCalendario([], "2026-11-09", "2026-11-09"),
    });
    await screen.findByText("Nada para este día");
    await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
    expect(consulta()).toBe("?vista=dia&fecha=2026-11-11");
    expect(await screen.findByRole("heading", { level: 1, name: "Miércoles 11 de noviembre de 2026" })).toBeInTheDocument();
    await waitFor(() => expect(llamadas.some((l) => l.ruta === "/api/calendario?desde=2026-11-11&hasta=2026-11-11")).toBe(true));

    await usuario.click(within(periodo()).getByRole("link", { name: "Día anterior" }));
    await usuario.click(within(periodo()).getByRole("link", { name: "Día anterior" }));
    expect(consulta()).toBe("?vista=dia&fecha=2026-11-09");
    expect(screen.getByRole("heading", { level: 1, name: "Lunes 9 de noviembre de 2026" })).toBeInTheDocument();
  });

  it("Hoy vuelve a la fecha de hoy que dio la API", async () => {
    // El servidor ya está en el 11 aunque el navegador diga 10.
    const { usuario } = await abrir("/calendario?vista=dia&fecha=2026-11-20", {
      [cal("2026-11-20")]: vistaCalendario([], "2026-11-20", "2026-11-20", "2026-11-11"),
      [cal("2026-11-11")]: vistaCalendario([], "2026-11-11", "2026-11-11", "2026-11-11"),
    });
    await screen.findByText("Nada para este día");
    await usuario.click(within(periodo()).getByRole("link", { name: "Ir a hoy" }));
    expect(consulta()).toBe("?vista=dia&fecha=2026-11-11");
    expect(await screen.findByRole("heading", { level: 1, name: "Miércoles 11 de noviembre de 2026" })).toBeInTheDocument();
  });

  it("las pestañas Semana y Mes cambian la vista en la URL y piden su rango", async () => {
    const { usuario, llamadas } = await abrir("/calendario", {
      [cal(HOY)]: vistaCalendario([]),
      [cal("2026-11-09", "2026-11-15")]: vistaCalendario([], "2026-11-09", "2026-11-15"),
      [cal("2026-10-26", "2026-12-06")]: vistaCalendario([], "2026-10-26", "2026-12-06"),
    });
    const pestanas = screen.getByRole("navigation", { name: "Vista del calendario" });
    await usuario.click(within(pestanas).getByRole("link", { name: "Semana" }));
    expect(consulta()).toBe(`?vista=semana&fecha=${HOY}`);
    expect(within(pestanas).getByRole("link", { name: "Semana" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1, name: "Semana del 9 al 15 de noviembre de 2026" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Lunes 9 de noviembre" })).toBeInTheDocument();
    expect(within(periodo()).getByRole("link", { name: "Semana siguiente" })).toHaveAttribute("href", "/calendario?vista=semana&fecha=2026-11-17");

    await usuario.click(within(pestanas).getByRole("link", { name: "Mes" }));
    expect(consulta()).toBe(`?vista=mes&fecha=${HOY}`);
    expect(screen.getByRole("heading", { level: 1, name: "Noviembre de 2026" })).toBeInTheDocument();
    await waitFor(() => expect(llamadas.some((l) => l.ruta === "/api/calendario?desde=2026-10-26&hasta=2026-12-06")).toBe(true));
    expect(llamadas.some((l) => l.ruta === "/api/calendario?desde=2026-11-09&hasta=2026-11-15")).toBe(true);
  });

  describe("fechas cubiertas por una suplente", () => {
    const cubierta = item({ serie_id: 30, titulo: "Reporte diario de caja", hora: "09:00", duracion_min: 30, a_cargo: aCargoDe(2, "Laura Méndez"), cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López" });

    it("bloque_dice_cubre_a", async () => {
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([cubierta]) });
      const enAgenda = await screen.findByRole("list", { name: "Por hora" });
      const bloque = within(enAgenda).getByRole("link", { name: /^Reporte diario de caja/ });
      // Visible en el bloque y en su nombre accesible, en lugar de quién la lleva.
      expect(within(enAgenda).getByText("Cubre a Laura")).toBeInTheDocument();
      expect(within(enAgenda).queryByText("Laura Méndez")).not.toBeInTheDocument();
      expect(bloque).toHaveAccessibleName("Reporte diario de caja, de 09:00 a 09:30, 30 min, cubre a Laura");
    });

    it("viendo al equipo, el bloque dice «Ana cubre a Laura»", async () => {
      const { usuario } = await abrir(
        "/calendario",
        {
          "GET /api/personas": PERSONAS_JEFE,
          [cal(HOY)]: vistaCalendario([]),
          [`${cal(HOY)}&equipo=1`]: vistaCalendario([{ ...cubierta, puede_resolver: false }]),
        },
        YO_JEFE,
      );
      const lista = await screen.findByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      const enAgenda = await screen.findByRole("list", { name: "Por hora" });
      expect(within(enAgenda).getByText("Ana cubre a Laura")).toBeInTheDocument();
      expect(within(enAgenda).getByRole("link", { name: /^Reporte diario de caja/ })).toHaveAccessibleName("Reporte diario de caja, de 09:00 a 09:30, 30 min, Ana cubre a Laura");
    });
  });

  describe("plazo de varios días", () => {
    // Del lunes 9 al miércoles 11: el calendario la trae solo en su día de inicio.
    const cierre = item({ serie_id: 30, titulo: "Cerrar el inventario", hora: "09:00", duracion_min: 60, fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", plazo_dias: 3, vence: "2026-11-11" });

    it("en la Semana, la mini tarjeta dice «hasta mié 11» y solo va el lunes", async () => {
      await abrir(`/calendario?vista=semana&fecha=${HOY}`, { [cal("2026-11-09", "2026-11-15")]: vistaCalendario([cierre], "2026-11-09", "2026-11-15") });
      const lunes = await screen.findByRole("region", { name: "Lunes 9 de noviembre" });
      expect(within(lunes).getByText("hasta mié 11")).toBeInTheDocument();
      expect(within(lunes).getByRole("link", { name: /Cerrar el inventario, hasta el miércoles 11/ })).toBeInTheDocument();
      for (const dia of ["Martes 10 de noviembre, hoy", "Miércoles 11 de noviembre"]) {
        expect(within(screen.getByRole("region", { name: dia })).queryByText("Cerrar el inventario")).not.toBeInTheDocument();
      }
    });

    it("en el Mes, la lista del lunes dice «hasta mié 11» y la del martes no la trae", async () => {
      const DESDE = "2026-10-26";
      const HASTA = "2026-12-06";
      const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-09", { [cal(DESDE, HASTA)]: vistaCalendario([cierre], DESDE, HASTA) });
      const lunes = await screen.findByRole("region", { name: /^Lunes 9 de noviembre/ });
      expect(within(lunes).getByText("hasta mié 11")).toBeInTheDocument();
      // Visto el martes, la fila del lunes conserva su hora (no "vence mié 11"), también en celular.
      const tira = within(lunes).getByRole("checkbox", { name: "Cerrar el inventario 09:00 · 1 h, hasta el miércoles 11" }).closest("li") as HTMLElement;
      expect(tira.querySelector(".tira > .tira__registro")).toHaveTextContent(/^09:001 h$/);
      expect(tira.querySelector(".tira__registro-corto")).toHaveAttribute("data-registro", "09:00 · 1 h");
      await usuario.click(screen.getByRole("button", { name: /^martes 10 de noviembre, hoy/ }));
      expect(await screen.findByText("Nada para este día")).toBeInTheDocument();
    });

    it("en el Día, el bloque de la agenda dice «hasta mié 11»", async () => {
      await abrir("/calendario?vista=dia&fecha=2026-11-09", { [cal("2026-11-09")]: vistaCalendario([cierre], "2026-11-09", "2026-11-09") });
      // La agenda aparece al llegar el periodo (el título ya está mientras carga).
      expect(await within(await screen.findByRole("list", { name: "Por hora" })).findByText("hasta mié 11")).toBeInTheDocument();
      expect(within(agenda()).getByRole("link", { name: /^Cerrar el inventario, de 09:00 a 10:00, 1 h, hasta el miércoles 11$/ })).toBeInTheDocument();
    });

    it("en el Día en celular, visto en su último día, la tira conserva la hora y dice «hasta», no «vence hoy»", async () => {
      vi.stubGlobal("matchMedia", (consulta: string) => ({
        matches: consulta === CONSULTA_CELULAR,
        media: consulta,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const corto = { ...cierre, vence: HOY, plazo_dias: 2 };
      await abrir("/calendario?vista=dia&fecha=2026-11-09", { [cal("2026-11-09")]: vistaCalendario([corto], "2026-11-09", "2026-11-09") });
      const casilla = await screen.findByRole("checkbox", { name: "Cerrar el inventario 09:00 · 1 h, hasta el martes 10" });
      const tira = casilla.closest("li") as HTMLElement;
      expect(tira.querySelector(".tira > .tira__registro")).toHaveTextContent(/^09:001 h$/);
      expect(tira.querySelector(".tira__registro-corto")).toHaveAttribute("data-registro", "09:00 · 1 h");
      expect(within(tira).getByText("hasta mar 10")).toBeInTheDocument();
      expect(within(tira).queryByText("vence hoy")).not.toBeInTheDocument();
    });
  });

  it("un día sin nada muestra «Nada para este día»", async () => {
    await abrir("/calendario?vista=dia&fecha=2026-11-22", { [cal("2026-11-22")]: vistaCalendario([], "2026-11-22", "2026-11-22") });
    expect(await screen.findByText("Nada para este día")).toBeInTheDocument();
    expect(screen.getByText("No hay actividades el domingo 22 de noviembre.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Por hora" })).not.toBeInTheDocument();
  });

  it("un fallo de carga ofrece Reintentar, que vuelve a pedir el día", async () => {
    const { usuario } = await abrir("/calendario", { [cal(HOY)]: [FALLO, vistaCalendario([item({ titulo: "Revisar el correo del turno" })])] });
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudo cargar el calendario");
    // El encabezado y la navegación siguen a la mano.
    expect(within(periodo()).getByRole("link", { name: "Día anterior" })).toBeInTheDocument();
    await usuario.click(within(alerta).getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("checkbox", { name: /Revisar el correo del turno/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("una respuesta tardía de otra fecha no pisa la del día mostrado", async () => {
    const lenta = diferida<Simulada>();
    const { usuario } = await abrir("/calendario", {
      [cal(HOY)]: () => lenta.promesa,
      [cal("2026-11-11")]: vistaCalendario([item({ titulo: "Lo del miércoles", fecha_original: "2026-11-11", fecha_efectiva: "2026-11-11" })], "2026-11-11", "2026-11-11"),
    });
    await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
    expect(await screen.findByRole("checkbox", { name: /Lo del miércoles/ })).toBeInTheDocument();
    await act(async () => lenta.resolver(vistaCalendario([item({ titulo: "Lo del martes" })])));
    expect(screen.queryByText("Lo del martes")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Lo del miércoles/ })).toBeInTheDocument();
  });

  it("en celular, lo que tiene hora va en tiras por orden de hora, sin la agenda", async () => {
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: consulta === CONSULTA_CELULAR,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const tarde = item({ serie_id: 2, titulo: "Cerrar la caja", hora: "18:00", duracion_min: 30 });
    const temprano = item({ serie_id: 3, titulo: "Abrir la caja", hora: "08:00", duracion_min: 15 });
    await abrir(`/calendario?vista=dia&fecha=${HOY}`, { [cal(HOY)]: vistaCalendario([tarde, temprano]) });
    const porHora = await screen.findByRole("region", { name: /^Por hora · 2/ });
    expect(screen.queryByRole("list", { name: "Por hora" })).not.toBeInTheDocument();
    const casillas = within(porHora).getAllByRole("checkbox");
    expect(casillas.map((c) => c.getAttribute("aria-labelledby") && document.getElementById(c.getAttribute("aria-labelledby")!.split(" ")[0])?.textContent)).toEqual(["Abrir la caja", "Cerrar la caja"]);
  });

  it("las atrasadas de ese día dicen «Atrasada», en la agenda y en «Sin hora»", async () => {
    const fecha = "2026-11-05";
    const conHora = atrasada(fecha, { serie_id: 2, titulo: "Conciliar la caja", hora: "09:00", duracion_min: 60 });
    const sinHoraAtrasada = atrasada(fecha, { serie_id: 3, titulo: "Archivar facturas" });
    await abrir(`/calendario?vista=dia&fecha=${fecha}`, { [cal(fecha)]: vistaCalendario([conHora, sinHoraAtrasada], fecha, fecha) });
    await screen.findByRole("list", { name: "Por hora" });
    expect(within(agenda()).getByText("Atrasada")).toBeInTheDocument();
    expect(within(sinHora()).getByText("Atrasada")).toBeInTheDocument();
  });

  it("las sin resolver de ese día dicen «Sin resolver» en tinta, en la agenda y en «Sin hora»", async () => {
    const fecha = "2026-11-05";
    const conHora = sinResolver(fecha, { serie_id: 2, titulo: "Verificar respaldo nocturno", hora: "08:00", duracion_min: 15 });
    const sinHoraPerdida = sinResolver(fecha, { serie_id: 3, titulo: "Archivar facturas" });
    await abrir(`/calendario?vista=dia&fecha=${fecha}`, { [cal(fecha)]: vistaCalendario([conHora, sinHoraPerdida], fecha, fecha) });
    await screen.findByRole("list", { name: "Por hora" });
    expect(within(agenda()).getByRole("link", { name: /Verificar respaldo nocturno/ })).toHaveAccessibleName("Sin resolver: Verificar respaldo nocturno, de 08:00 a 08:15, 15 min");
    for (const marca of [within(agenda()).getByText("Sin resolver"), within(sinHora()).getByText("Sin resolver")]) {
      expect(marca).toHaveClass("marca-sin-resolver");
      expect(marca).not.toHaveClass("marca-atraso");
    }
    expect(screen.queryByText("Atrasada")).not.toBeInTheDocument();
    // Se marca como cualquier otra.
    expect(within(agenda()).getByRole("checkbox", { name: /Verificar respaldo nocturno/ })).not.toBeChecked();
    expect(screen.getByText("2 actividades: 2 sin resolver")).toBeInTheDocument();
  });

  describe("marcar desde el Día", () => {
    it("en «Sin hora», marcar completa y, si el servidor rechaza, revierte con aviso", async () => {
      const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno" });
      const archivo = item({ serie_id: 6, titulo: "Archivar facturas", version: 2 });
      const { usuario, llamadas } = await abrir("/calendario", {
        // Tras marcar se vuelve a pedir el día: ya con el correo hecho.
        [cal(HOY)]: [vistaCalendario([correo, archivo]), vistaCalendario([completado(correo), archivo])],
        [PUT(correo)]: { estado: 200, cuerpo: completado(correo) },
        [PUT(archivo)]: FALLO,
      });
      await screen.findByRole("region", { name: /^Sin hora/ });
      await usuario.click(within(sinHora()).getByRole("checkbox", { name: /Revisar el correo del turno/ }));
      expect(llamadasA(llamadas, PUT(correo))[0].cuerpo).toStrictEqual({ accion: "completar", version: 0 });
      expect(await within(sinHora()).findByText(/^Hecha/)).toBeInTheDocument();
      expect(screen.getByRole("form", { name: "Comentario de evidencia" })).toBeInTheDocument();

      const casilla = within(sinHora()).getByRole("checkbox", { name: /Archivar facturas/ });
      await usuario.click(casilla);
      await waitFor(() => expect(casilla).not.toBeChecked());
      expect(llamadasA(llamadas, PUT(archivo))[0].cuerpo).toStrictEqual({ accion: "completar", version: 2 });
      expect(anuncio()).toHaveTextContent("Archivar facturas, sin hora: Algo falló");
    });

    it("un bloque de la agenda se completa y se reabre con su casilla; si falla, revierte con aviso", async () => {
      const inventario = item({ serie_id: 3, titulo: "Actualizar el inventario", hora: "10:00", duracion_min: 60, version: 1 });
      const hecho = completado(inventario);
      const { usuario, llamadas } = await abrir("/calendario", {
        [cal(HOY)]: [vistaCalendario([inventario]), vistaCalendario([hecho])],
        [PUT(inventario)]: [{ estado: 200, cuerpo: hecho }, FALLO],
      });
      const casilla = await within(await screen.findByRole("list", { name: "Por hora" })).findByRole("checkbox", { name: /Actualizar el inventario/ });
      await usuario.click(casilla);
      await waitFor(() => expect(llamadasA(llamadas, PUT(inventario))).toHaveLength(1));
      expect(casilla).toBeChecked();
      expect(llamadasA(llamadas, PUT(inventario))[0].cuerpo).toStrictEqual({ accion: "completar", version: 1 });
      expect(await screen.findByText("«Actualizar el inventario» marcada como hecha.")).toBeInTheDocument();
      // El bloque no tiene dónde escribir evidencia: no se abre la caja; el aviso ofrece el comentario.
      expect(screen.getByRole("button", { name: "Agregar comentario" })).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Comentario de evidencia" })).not.toBeInTheDocument();

      await usuario.click(casilla);
      await waitFor(() => expect(llamadasA(llamadas, PUT(inventario))).toHaveLength(2));
      expect(llamadasA(llamadas, PUT(inventario))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 2 });
      await waitFor(() => expect(casilla).toBeChecked());
      expect(anuncio()).toHaveTextContent("Algo falló");
      expect(screen.getByText(/Actualizar el inventario: Algo falló/)).toBeInTheDocument();
    });

    it("una compartida y una del equipo: el icono encabeza el título, «con Iván» o el equipo en la línea de la hora y la lista entera en el nombre", async () => {
      const compartida = item({ serie_id: 40, titulo: "Revisar alertas", hora: "12:00", duracion_min: 60, a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 8, nombre: "Iván Soto" }) });
      const delEquipo = item({ serie_id: 41, titulo: "Revisar la cola", hora: "08:00", duracion_min: 30, a_cargo: aCargoDelEquipo(1, "Operaciones") });
      const propia = item({ serie_id: 42, titulo: "Lo mío", hora: "10:00", duracion_min: 60 });
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([compartida, delEquipo, propia]) });
      await screen.findByRole("list", { name: "Por hora" });
      const alertas = within(agenda()).getByRole("link", { name: /Revisar alertas/ });
      expect(alertas).toHaveAccessibleName("Revisar alertas, de 12:00 a 13:00, 1 h, a cargo de Ana López (tú) e Iván Soto");
      expect(alertas.querySelector("svg")).not.toBeNull();
      const bloque = alertas.closest("li") as HTMLElement;
      expect(bloque.querySelector(".bloque__quien")).toHaveTextContent("con Iván");
      const cola = within(agenda()).getByRole("link", { name: /Revisar la cola/ });
      expect(cola).toHaveAccessibleName("Revisar la cola, de 08:00 a 08:30, 30 min, a cargo de todo el equipo: Equipo Operaciones");
      expect(cola.querySelector("svg")).not.toBeNull();
      const mia = within(agenda()).getByRole("link", { name: /Lo mío/ });
      expect(mia).toHaveAccessibleName("Lo mío, de 10:00 a 11:00, 1 h");
      expect(mia.closest("li")?.querySelector(".bloque__quien")).toBeNull();
    });

    it("hecha por otra persona: el bloque lleva el sello con palomita; «por Iván Soto» solo en su nombre", async () => {
      const hecha = completado(
        item({ serie_id: 44, titulo: "Verificar respaldo", hora: "12:00", duracion_min: 60, a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 8, nombre: "Iván Soto" }) }),
        { completada_hora: "12:20", completada_por: { id: 8, nombre: "Iván Soto" } },
      );
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([hecha]) });
      await screen.findByRole("list", { name: "Por hora" });
      const enlace = within(agenda()).getByRole("link", { name: /Verificar respaldo/ });
      expect(enlace).toHaveAccessibleName("Verificar respaldo, de 12:00 a 13:00, 1 h, a cargo de Ana López (tú) e Iván Soto, hecha a las 12:20 por Iván Soto");
      const hora = enlace.closest("li")?.querySelector(".bloque__hora") as HTMLElement;
      expect(hora.querySelector(".sello")).toHaveTextContent("Hecha 12:20");
      expect(hora.querySelector(".sello svg")).not.toBeNull();
      // La aprobación pone "por Iván" a la vista solo en Hoy y en Seguimiento: aquí no se repite el nombre.
      expect(hora.querySelector(".sello-firma__por")).toBeNull();
      expect(hora).not.toHaveTextContent("por Iván");
      expect(hora.querySelector(".bloque__quien")).toHaveTextContent("con Iván");
    });

    it("solo lectura de varias: la ficha del bloque dice «DR +1»", async () => {
      const ajena = item({ serie_id: 43, titulo: "Conciliar", hora: "11:00", duracion_min: 60, puede_resolver: false, a_cargo: aCargoDeVarias({ id: 9, nombre: "Diego Robles" }, { id: 8, nombre: "Iván Soto" }) });
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([ajena]) });
      await screen.findByRole("list", { name: "Por hora" });
      const ficha = within(agenda()).getByText("Solo lectura, a cargo de Diego Robles e Iván Soto").closest(".ficha") as HTMLElement;
      expect(ficha).toHaveClass("ficha--varias");
      expect(ficha).toHaveTextContent(/^DR\+1/);
    });

    it("con puede_resolver: false no hay casilla, ni en la agenda ni en «Sin hora»", async () => {
      const ajeno = item({ serie_id: 8, titulo: "Revisar la caja chica", hora: "11:00", duracion_min: 30, puede_resolver: false, a_cargo: aCargoDe(9, "Diego Robles") });
      const ajenoSinHora = item({ serie_id: 9, titulo: "Pedir papelería", puede_resolver: false, a_cargo: aCargoDe(9, "Diego Robles") });
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([ajeno, ajenoSinHora]) });
      await screen.findByRole("list", { name: "Por hora" });
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(within(agenda()).getByRole("link", { name: /Revisar la caja chica/ })).toBeInTheDocument();
      expect(within(sinHora()).getByRole("link", { name: /^Ver detalle/ })).toBeInTheDocument();
    });

    it("en «Sin hora», el menú de acciones permite posponer; la actividad sale del día", async () => {
      const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno", version: 3 });
      const pospuesta = { ...correo, fecha_efectiva: "2026-11-11", pospuesta: true, motivo: "Sin sistema", version: 4 };
      const { usuario, llamadas } = await abrir("/calendario", {
        // Tras posponer se vuelve a pedir el día: ya sin el correo.
        [cal(HOY)]: [vistaCalendario([correo]), vistaCalendario([])],
        [PUT(correo)]: { estado: 200, cuerpo: pospuesta },
      });
      await screen.findByRole("region", { name: /^Sin hora/ });
      await usuario.click(within(sinHora()).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(screen.getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Sin sistema");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      await waitFor(() => expect(screen.queryByText("Revisar el correo del turno", { selector: ".tira__enlace" })).not.toBeInTheDocument());
      expect(llamadasA(llamadas, PUT(correo))[0].cuerpo).toMatchObject({ accion: "posponer", motivo: "Sin sistema", version: 3 });
      expect(await screen.findByText("Nada para este día")).toBeInTheDocument();
      expect(screen.getByText("«Revisar el correo del turno» pospuesta al mié 11 nov.")).toBeInTheDocument();
      // Lo dice solo el aviso, no también la región oculta.
      expect(anuncio().textContent).toBe("");
    });
  });

  it("posponer una actividad de la semana próxima propone el día siguiente a su fecha, con hoy como mínimo", async () => {
    const fecha = "2026-11-17";
    const futura = item({ serie_id: 5, titulo: "Cerrar el mes", fecha_original: fecha, fecha_efectiva: fecha });
    const { usuario } = await abrir(`/calendario?vista=dia&fecha=${fecha}`, { [cal(fecha)]: vistaCalendario([futura], fecha, fecha) });
    await screen.findByRole("region", { name: /^Sin hora/ });
    await usuario.click(within(sinHora()).getByRole("button", { name: /^Acciones de «/ }));
    await usuario.click(screen.getByRole("menuitem", { name: "Posponer…" }));
    const campo = within(screen.getByRole("dialog", { name: "Posponer" })).getByLabelText("Nueva fecha");
    expect(campo).toHaveValue("2026-11-18");
    expect(campo).toHaveAttribute("min", HOY);
  });

  it("al cambiar de periodo la región viva no repite el último anuncio", async () => {
    const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno" });
    const { usuario } = await abrir("/calendario", {
      [cal(HOY)]: vistaCalendario([correo]),
      [cal("2026-11-11")]: vistaCalendario([], "2026-11-11", "2026-11-11"),
      [PUT(correo)]: { estado: 200, cuerpo: completado(correo) },
    });
    await screen.findByRole("region", { name: /^Sin hora/ });
    await usuario.click(within(sinHora()).getByRole("checkbox", { name: /Revisar el correo del turno/ }));
    await waitFor(() => expect(anuncio()).toHaveTextContent("marcada como hecha"));
    await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
    await screen.findByText("Nada para este día");
    expect(anuncio().textContent).toBe("");
  });

  describe("marcar desde el Mes", () => {
    const DESDE = "2026-10-26";
    const HASTA = "2026-12-06";
    const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno", version: 3 });
    const facturas = item({ serie_id: 6, titulo: "Archivar facturas", version: 2 });
    const pospuesta = { ...correo, fecha_efectiva: "2026-11-20", pospuesta: true, motivo: "Sin sistema", version: 4 };
    const lista = () => screen.getByRole("region", { name: /^Martes 10 de noviembre/ });

    /** Pospone el correo al viernes 20 (mismo mes: dispara una recarga silenciosa). */
    async function posponerAl20(usuario: Awaited<ReturnType<typeof abrir>>["usuario"]) {
      await usuario.click(within(lista()).getAllByRole("button", { name: /^Acciones de «/ })[0]);
      await usuario.click(screen.getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      const fecha = within(cuadro).getByLabelText("Nueva fecha");
      fireEvent.change(fecha, { target: { value: "2026-11-20" } });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Sin sistema");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
    }

    it("posponer a otro día del mismo mes lleva el foco al título de la lista (no a body)", async () => {
      const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: [vistaCalendario([correo, facturas], DESDE, HASTA), vistaCalendario([pospuesta, facturas], DESDE, HASTA)],
        [PUT(correo)]: { estado: 200, cuerpo: pospuesta },
      });
      await within(await screen.findByRole("region", { name: /^Martes 10 de noviembre/ })).findByRole("checkbox", { name: /Archivar facturas/ });
      await posponerAl20(usuario);
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      await waitFor(() => expect(within(lista()).queryByText("Revisar el correo del turno")).not.toBeInTheDocument());
      expect(screen.getByRole("heading", { level: 2, name: /^Martes 10 de noviembre/ })).toHaveFocus();
    });

    it("al completar la fecha de hoy se vuelve a pedir el periodo: las atrasadas de la serie pasan a «sin resolver»", async () => {
      // La racha de la serie: el lunes 9 atrasado. Al completar hoy, el servidor ya no lo pide.
      const deHoy = item({ serie_id: 1, titulo: "Revisar alertas del firewall", version: 3 });
      const delLunes = atrasada("2026-11-09", { serie_id: 1, titulo: "Revisar alertas del firewall" });
      const { usuario, llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: [vistaCalendario([delLunes, deHoy], DESDE, HASTA), vistaCalendario([sinResolver("2026-11-09", { serie_id: 1, titulo: "Revisar alertas del firewall" }), completado(deHoy)], DESDE, HASTA)],
        [PUT(deHoy)]: { estado: 200, cuerpo: completado(deHoy) },
      });
      const cuadricula = await screen.findByRole("table", { name: /^Noviembre de 2026/ });
      expect(within(cuadricula).getByRole("button", { name: "lunes 9 de noviembre: 1 atrasada" })).toBeInTheDocument();
      await usuario.click(within(lista()).getByRole("checkbox", { name: /Revisar alertas del firewall/ }));
      await waitFor(() => expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(2));
      expect(await within(cuadricula).findByRole("button", { name: "lunes 9 de noviembre: 1 sin resolver" })).toBeInTheDocument();
      expect(within(lista()).getByRole("checkbox", { name: /Revisar alertas del firewall/ })).toBeChecked();
    });

    it("también se vuelve a pedir tras omitir o guardar un comentario", async () => {
      const deHoy = item({ serie_id: 1, titulo: "Revisar alertas del firewall", version: 3 });
      const omitida = { ...deHoy, situacion: "omitida" as const, motivo: "Feriado", version: 4 };
      const { usuario, llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: [vistaCalendario([deHoy], DESDE, HASTA), vistaCalendario([omitida], DESDE, HASTA), vistaCalendario([{ ...omitida, comentario: "Visto", version: 5 }], DESDE, HASTA)],
        [PUT(deHoy)]: [
          { estado: 200, cuerpo: omitida },
          { estado: 200, cuerpo: { ...omitida, comentario: "Visto", version: 5 } },
        ],
      });
      await within(await screen.findByRole("region", { name: /^Martes 10 de noviembre/ })).findByRole("checkbox", { name: /Revisar alertas del firewall/ });
      await usuario.click(within(lista()).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(screen.getByRole("menuitem", { name: "Omitir…" }));
      const cuadro = screen.getByRole("dialog", { name: "Omitir esta fecha" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Feriado");
      await usuario.click(within(cuadro).getByRole("button", { name: "Omitir" }));
      await waitFor(() => expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(2));

      await usuario.click(within(lista()).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Comentar" }));
      const formulario = within(lista()).getByRole("form", { name: "Comentario" });
      await usuario.type(within(formulario).getByLabelText("Comentario"), "Visto");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar comentario" }));
      await waitFor(() => expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(3));
    });

    it("reabrir una fecha pasada no la pinta de ámbar mientras se guarda (la recarga dice si es atrasada)", async () => {
      const pasada = completado(item({ serie_id: 2, titulo: "Verificar respaldo nocturno", fecha_original: "2026-11-08", fecha_efectiva: "2026-11-08", version: 1 }));
      const enVuelo = diferida<Simulada>();
      const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-08", {
        [cal(DESDE, HASTA)]: vistaCalendario([pasada], DESDE, HASTA),
        [PUT(pasada)]: () => enVuelo.promesa,
      });
      const listaDel8 = await screen.findByRole("region", { name: /^Domingo 8 de noviembre/ });
      await usuario.click(within(listaDel8).getByRole("checkbox", { name: /Verificar respaldo nocturno/ }));
      const tira = within(listaDel8).getByRole("checkbox", { name: /Verificar respaldo nocturno/ }).closest("li") as HTMLElement;
      expect(tira).toHaveAttribute("aria-busy", "true");
      expect(await within(tira).findByText("Guardando…")).toBeInTheDocument();
      expect(tira).not.toHaveClass("tira--atrasada");
      expect(within(tira).queryByText("Atrasada")).not.toBeInTheDocument();
      expect(within(tira).getByText("Sin resolver")).toHaveClass("marca-sin-resolver");
      await act(async () => enVuelo.resolver({ estado: 200, cuerpo: { ...pasada, situacion: "sin_resolver", a_tiempo: null, completada_hora: null, version: 2 } }));
    });

    it("reabrir una omitida pasada tampoco la pinta de ámbar mientras se guarda", async () => {
      const omitida = item({ serie_id: 2, titulo: "Verificar respaldo nocturno", fecha_original: "2026-11-08", fecha_efectiva: "2026-11-08", situacion: "omitida", motivo: "Feriado", version: 1 });
      const enVuelo = diferida<Simulada>();
      const { usuario } = await abrir("/calendario?vista=mes&fecha=2026-11-08", {
        [cal(DESDE, HASTA)]: vistaCalendario([omitida], DESDE, HASTA),
        [PUT(omitida)]: () => enVuelo.promesa,
      });
      const listaDel8 = await screen.findByRole("region", { name: /^Domingo 8 de noviembre/ });
      await usuario.click(within(listaDel8).getByRole("button", { name: "Reabrir" }));
      const tira = within(listaDel8).getByRole("checkbox", { name: /Verificar respaldo nocturno/ }).closest("li") as HTMLElement;
      expect(tira).not.toHaveClass("tira--atrasada");
      expect(within(tira).queryByText("Atrasada")).not.toBeInTheDocument();
      expect(within(tira).getByText("Sin resolver")).toBeInTheDocument();
      await act(async () => enVuelo.resolver({ estado: 200, cuerpo: { ...omitida, situacion: "sin_resolver", motivo: null, version: 2 } }));
    });

    it("marcar una subtarea no vuelve a pedir el periodo (no cambia otras fechas)", async () => {
      const conSubtarea = item({ serie_id: 1, titulo: "Revisar alertas del firewall", subtareas: [{ id: 61, titulo: "Revisar los registros", hecha: false }] });
      const { usuario, llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: vistaCalendario([conSubtarea], DESDE, HASTA),
        [`${PUT(conSubtarea)}/subtareas/61`]: { estado: 200, cuerpo: { ...conSubtarea, version: 1, subtareas: [{ id: 61, titulo: "Revisar los registros", hecha: true }] } },
      });
      await within(await screen.findByRole("region", { name: /^Martes 10 de noviembre/ })).findByRole("checkbox", { name: /Revisar alertas del firewall/ });
      await usuario.click(within(lista()).getByRole("button", { name: "Subtareas: 0 de 1" }));
      await usuario.click(screen.getByRole("checkbox", { name: "Revisar los registros" }));
      await waitFor(() => expect(within(lista()).getByRole("button", { name: "Subtareas: 1 de 1" })).toBeInTheDocument());
      await waitFor(() => expect(within(lista()).queryByText("Guardando…")).not.toBeInTheDocument());
      expect(llamadasA(llamadas, `${PUT(conSubtarea)}/subtareas/61`)).toHaveLength(1);
      expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(1);
    });

    it("una recarga silenciosa que llega tarde no desmarca la fila marcada mientras tanto", async () => {
      const lenta = diferida<Simulada>();
      const { usuario, llamadas } = await abrir("/calendario?vista=mes&fecha=2026-11-10", {
        [cal(DESDE, HASTA)]: [
          vistaCalendario([correo, facturas], DESDE, HASTA),
          // La recarga tras posponer: el servidor la leyó ANTES de que se marcaran las facturas.
          () => lenta.promesa,
          // La de convergencia: ya con todo.
          vistaCalendario([pospuesta, completado(facturas)], DESDE, HASTA),
        ],
        [PUT(correo)]: { estado: 200, cuerpo: pospuesta },
        [PUT(facturas)]: { estado: 200, cuerpo: completado(facturas) },
      });
      await within(await screen.findByRole("region", { name: /^Martes 10 de noviembre/ })).findByRole("checkbox", { name: /Archivar facturas/ });
      await posponerAl20(usuario);
      await waitFor(() => expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(2));
      const casilla = within(lista()).getByRole("checkbox", { name: /Archivar facturas/ });
      await usuario.click(casilla);
      await waitFor(() => expect(llamadasA(llamadas, PUT(facturas))).toHaveLength(1));
      await waitFor(() => expect(anuncio()).toHaveTextContent("marcada como hecha"));
      // Llega la recarga vieja: las facturas sin marcar y con la versión anterior.
      await act(async () => lenta.resolver(vistaCalendario([pospuesta, facturas], DESDE, HASTA)));
      expect(within(lista()).getByRole("checkbox", { name: /Archivar facturas/ })).toBeChecked();
      // Y converge con una recarga más, que ya la trae marcada.
      await waitFor(() => expect(llamadasA(llamadas, cal(DESDE, HASTA))).toHaveLength(3));
      expect(within(lista()).getByRole("checkbox", { name: /Archivar facturas/ })).toBeChecked();
    });
  });

  it("respeta el alcance elegido: lo de todo el equipo se pide con ?equipo=", async () => {
    const { usuario, llamadas } = await abrir(
      "/calendario",
      {
        "GET /api/personas": PERSONAS_JEFE,
        [cal(HOY)]: vistaCalendario([]),
        [`${cal(HOY)}&equipo=1`]: vistaCalendario([item({ titulo: "Lo del equipo", a_cargo: aCargoDe(9, "Diego Robles"), puede_resolver: false })]),
      },
      YO_JEFE,
    );
    const lista = await screen.findByRole("combobox", { name: "Viendo" });
    await within(lista).findByRole("option", { name: "Diego Robles" });
    await usuario.selectOptions(lista, "Todo el equipo");
    expect(await screen.findByText("Lo del equipo")).toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === `/api/calendario?desde=${HOY}&hasta=${HOY}&equipo=1`)).toBe(true);
  });

  describe("crítica 3", () => {
    const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno", version: 3 });
    const pospuesta = { ...correo, fecha_efectiva: "2026-11-11", pospuesta: true, motivo: "Sin sistema", version: 4 };

    async function posponer(usuario: Awaited<ReturnType<typeof abrir>>["usuario"]) {
      await screen.findByRole("region", { name: /^Sin hora/ });
      await usuario.click(within(sinHora()).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(screen.getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Sin sistema");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      await screen.findByText("«Revisar el correo del turno» pospuesta al mié 11 nov.");
    }

    it("un día vacío enlaza «Nueva actividad» con su fecha", async () => {
      await abrir("/calendario?vista=dia&fecha=2026-11-22", { [cal("2026-11-22")]: vistaCalendario([], "2026-11-22", "2026-11-22") });
      await screen.findByText("Nada para este día");
      expect(screen.getAllByRole("link", { name: "Nueva actividad" }).map((a) => a.getAttribute("href"))).toContain("/nueva?fecha=2026-11-22");
    });

    it("tras posponer, «Deshacer» la reabre con la versión nueva y vuelve a verse", async () => {
      const { usuario, llamadas } = await abrir("/calendario", {
        [cal(HOY)]: [vistaCalendario([correo]), vistaCalendario([]), vistaCalendario([{ ...correo, version: 5 }])],
        [PUT(correo)]: [
          { estado: 200, cuerpo: pospuesta },
          { estado: 200, cuerpo: { ...correo, version: 5 } },
        ],
      });
      await posponer(usuario);
      await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
      expect(await screen.findByRole("checkbox", { name: /Revisar el correo del turno/ })).toBeInTheDocument();
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 4 });
      expect(screen.queryByRole("button", { name: "Deshacer" })).not.toBeInTheDocument();
    });

    it("tras posponer, «Ver» lleva al día al que se fue", async () => {
      const { usuario } = await abrir("/calendario", {
        [cal(HOY)]: [vistaCalendario([correo]), vistaCalendario([])],
        [cal("2026-11-11")]: vistaCalendario([pospuesta], "2026-11-11", "2026-11-11"),
        [PUT(correo)]: { estado: 200, cuerpo: pospuesta },
      });
      await posponer(usuario);
      await usuario.click(screen.getByRole("button", { name: "Ver" }));
      expect(consulta()).toBe("?vista=dia&fecha=2026-11-11");
      expect(screen.queryByRole("button", { name: "Deshacer" })).not.toBeInTheDocument();
    });

    it("con un comentario a medio escribir, cambiar de día pregunta antes", async () => {
      const { usuario } = await abrir("/calendario", {
        [cal(HOY)]: vistaCalendario([correo]),
        [cal("2026-11-11")]: vistaCalendario([], "2026-11-11", "2026-11-11"),
      });
      await screen.findByRole("region", { name: /^Sin hora/ });
      await usuario.click(within(sinHora()).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(screen.getByRole("menuitem", { name: "Comentar" }));
      await usuario.type(screen.getByRole("textbox", { name: "Comentario" }), "A medias");
      await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Seguir escribiendo" }));
      expect(screen.getByRole("textbox", { name: "Comentario" })).toHaveValue("A medias");
      expect(consulta()).toBe("");
      await usuario.click(within(periodo()).getByRole("link", { name: "Día siguiente" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Descartar" }));
      expect(consulta()).toBe("?vista=dia&fecha=2026-11-11");
    });

    it("elegir una fecha en el selector del título lleva a ese día; un año a medias, no", async () => {
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([]), [cal("2026-08-03")]: vistaCalendario([], "2026-08-03", "2026-08-03") });
      const campo = screen.getByLabelText("Ir a una fecha");
      fireEvent.change(campo, { target: { value: "0002-08-03" } });
      expect(consulta()).toBe("");
      fireEvent.change(campo, { target: { value: "2026-08-03" } });
      expect(consulta()).toBe("?vista=dia&fecha=2026-08-03");
    });

    it("con más de tres a la misma hora, el Día pasa de la agenda a tiras", async () => {
      const cuatro = [1, 2, 3, 4].map((n) => item({ serie_id: n, titulo: `Diaria ${n}`, hora: "09:00" }));
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario(cuatro) });
      expect(await screen.findByRole("region", { name: /^Por hora · 4/ })).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Por hora" })).not.toBeInTheDocument();
    });

    it("el bloque corto dice «Omitida» a la vista", async () => {
      const omitida = item({ serie_id: 3, titulo: "Inventario", hora: "10:00", situacion: "omitida", motivo: "Feriado" });
      await abrir("/calendario", { [cal(HOY)]: vistaCalendario([omitida]) });
      await screen.findByRole("list", { name: "Por hora" });
      expect(agenda().querySelector(".bloque__margen .sello--omitida")).toHaveTextContent("Omitida");
    });

    it("tras marcar un bloque, «Agregar comentario» abre el detalle con la caja de comentario", async () => {
      const inventario = item({ serie_id: 3, titulo: "Actualizar el inventario", hora: "10:00", duracion_min: 60, version: 1 });
      const hecho = completado(inventario);
      const { usuario } = await abrir("/calendario", {
        [cal(HOY)]: vistaCalendario([inventario]),
        [PUT(inventario)]: { estado: 200, cuerpo: hecho },
        [`GET /api/series/3?fecha=${HOY}`]: { estado: 200, cuerpo: detalleSerie({ serie: serieDetalle({ id: 3 }), ocurrencia: hecho }) },
      });
      await usuario.click(await within(await screen.findByRole("list", { name: "Por hora" })).findByRole("checkbox", { name: /Actualizar el inventario/ }));
      await usuario.click(await screen.findByRole("button", { name: "Agregar comentario" }));
      expect(await screen.findByRole("textbox", { name: "Comentario" })).toHaveFocus();
      expect(screen.getByRole("link", { name: "Volver al calendario" })).toBeInTheDocument();
    });
  });
});
