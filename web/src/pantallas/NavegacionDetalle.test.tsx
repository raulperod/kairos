// Llegar al detalle de una actividad y volver de él (crítica del 2026-11-27, P2): el título de
// una fila abre el detalle, el "Volver" regresa a donde se estaba (con su vista y filtros) y el
// botón de acciones de cada fila dice de qué actividad es.
import { screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detalleSerie, FECHA, item, serieDetalle, vistaCalendario, vistaHoy } from "../pruebas/actividades";
import { type Llamada, simularApi, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";

const CORREO = item({ serie_id: 1, titulo: "Revisar el correo del turno" });
const DETALLE = { estado: 200, cuerpo: detalleSerie() };
const CALENDARIO_HOY = `GET /api/calendario?desde=${FECHA}&hasta=${FECHA}`;

/** La aplicación en `ruta`, con el reloj del navegador el martes 10 de noviembre a las 9:30. */
function abrir(ruta: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO },
    "GET /api/hoy": vistaHoy([CORREO]),
    [CALENDARIO_HOY]: vistaCalendario([CORREO]),
    "GET /api/series/1": DETALLE,
    [`GET /api/series/1?fecha=${FECHA}`]: DETALLE,
    "POST /api/series/vista-previa": { estado: 200, cuerpo: { fechas: [FECHA] } },
    "PATCH /api/series/1": { estado: 200, cuerpo: { ...serieDetalle(), titulo: "Revisar el correo del turno y cobros", subtareas: [] } },
  });
  return { ...api, ...renderizarApp(ruta) };
}

const lecturasSinFecha = (llamadas: Llamada[]) => llamadas.filter((l) => l.metodo === "GET" && l.ruta === "/api/series/1");

afterEach(() => {
  vi.useRealTimers();
});

describe("llegar al detalle", () => {
  it("en Hoy, el título de la fila abre el detalle de esa fecha", async () => {
    const { usuario } = abrir("/");
    const titulo = await screen.findByRole("link", { name: "Revisar el correo del turno" });
    expect(titulo).toHaveAttribute("href", `/actividad/1?fecha=${FECHA}`);
    await usuario.click(titulo);
    // El detalle cargado (no la pantalla de error, que también ofrece volver a Hoy).
    expect(await screen.findByRole("link", { name: "Editar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver a Hoy" })).toHaveAttribute("href", "/");
    expect(rutaActual()).toBe("/actividad/1");
  });

  it("el botón de acciones dice de qué actividad es", async () => {
    abrir("/");
    expect(await screen.findByRole("button", { name: "Acciones de «Revisar el correo del turno»" })).toBeInTheDocument();
  });
});

describe("volver del detalle", () => {
  it("desde el calendario, «Volver al calendario» regresa a la misma vista y fecha", async () => {
    const { usuario } = abrir(`/calendario?vista=dia&fecha=${FECHA}`);
    await usuario.click(await screen.findByRole("link", { name: /^Revisar el correo del turno/ }));
    const volver = await screen.findByRole("link", { name: "Volver al calendario" });
    expect(volver).toHaveAttribute("href", `/calendario?vista=dia&fecha=${FECHA}`);
    await usuario.click(volver);
    expect(rutaActual()).toBe("/calendario");
  });

  it("al ir a Editar y cancelar, el detalle sigue sabiendo a dónde volver", async () => {
    const { usuario } = abrir(`/calendario?vista=dia&fecha=${FECHA}`);
    await usuario.click(await screen.findByRole("link", { name: /^Revisar el correo del turno/ }));
    await usuario.click(await screen.findByRole("link", { name: "Editar" }));
    await usuario.click(await screen.findByRole("radio", { name: "Toda la actividad" }));
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    const formulario = await screen.findByRole("form", { name: "Editar actividad" });
    await usuario.click(within(formulario).getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByRole("link", { name: "Volver al calendario" })).toBeInTheDocument();
  });

  it("tras guardar una edición, el detalle sigue en su fecha y sabe a dónde volver", async () => {
      const { usuario, llamadas } = abrir(`/calendario?vista=dia&fecha=${FECHA}`);
      await usuario.click(await screen.findByRole("link", { name: /^Revisar el correo del turno/ }));
      await usuario.click(await screen.findByRole("link", { name: "Editar" }));
      await usuario.click(await screen.findByRole("radio", { name: "Toda la actividad" }));
      await usuario.click(screen.getByRole("button", { name: "Continuar" }));
      await usuario.type(await screen.findByLabelText("Título"), " y cobros");
      // Editar lee la serie sin fecha; lo que cuenta es lo que pasa después de guardar.
      const antes = lecturasSinFecha(llamadas).length;
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      expect(await screen.findByRole("link", { name: "Volver al calendario" })).toBeInTheDocument();
      // Quitar el aviso de la dirección no le quita `?fecha=`: no se vuelve a pedir sin fecha.
      await new Promise((listo) => setTimeout(listo, 50));
      expect(lecturasSinFecha(llamadas)).toHaveLength(antes);
    });

  it("al entrar directo (sin origen) vuelve a Hoy", async () => {
    abrir("/actividad/1");
    expect(await screen.findByRole("link", { name: "Volver a Hoy" })).toHaveAttribute("href", "/");
  });
});
