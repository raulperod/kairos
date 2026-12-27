import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiaAvisos, EstadoAvisos } from "../../api/estadoAvisos";
import { HOY_VACIO } from "../../pruebas/actividades";
import { type Manejador, simularApi } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { HOY_DE_HOY, EQUIPO_JEFE } from "../../pruebas/ausencias";
import { YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";

const RUTA = "GET /api/administracion/avisos/estado";

/** Jueves 24 de diciembre de 2026, 10:08 en Hermosillo. */
const AHORA = new Date("2026-12-24T17:08:00Z");

function dia(fecha: string, cambios: Partial<DiaAvisos> = {}): DiaAvisos {
  return {
    fecha,
    pasadas: 120,
    correos_enviados: 0,
    correos_fallidos: 0,
    correos_permanentes: 0,
    push_enviados: 0,
    push_fallidos: 0,
    push_borradas: 0,
    errores_bd: 0,
    por_tope: false,
    por_cuota: false,
    ultimo_problema: null,
    ultimo_problema_en: null,
    ultimo_problema_mensaje: null,
    ...cambios,
  };
}

const ESTADO: EstadoAvisos = {
  activos: true,
  ultima_pasada_en: "2026-12-24T17:05:00Z",
  alerta: null,
  dias: [
    dia("2026-12-24", { correos_enviados: 4, correos_fallidos: 1, correos_permanentes: 2, push_enviados: 6, push_fallidos: 3, errores_bd: 5 }),
    dia("2026-12-22", {
      pasadas: 96,
      correos_enviados: 7,
      ultimo_problema: "base_de_datos:previos",
      ultimo_problema_en: "2026-12-22T17:00:00Z",
      ultimo_problema_mensaje: "La base de datos falló en previos",
    }),
    // Con pasadas y sin nada que contar.
    dia("2026-12-21"),
  ],
};

const estado = (cambios: Partial<EstadoAvisos> = {}): Manejador => ({ estado: 200, cuerpo: { ...ESTADO, ...cambios } });

async function abrir(respuesta: Manejador | Manejador[] = estado(), ruta = "/administracion") {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/equipos": { estado: 200, cuerpo: [] },
    "GET /api/usuarios": { estado: 200, cuerpo: [] },
    "GET /api/respaldo": { estado: 200, cuerpo: { ultimo: null } },
    [RUTA]: respuesta,
  });
  const app = renderizarApp(ruta);
  const seccion = await screen.findByRole("region", { name: "Avisos" });
  return { ...api, ...app, seccion };
}

const renglones = (s: HTMLElement) => within(within(s).getByRole("table")).getAllByRole("row").slice(1);
const celdas = (renglon: HTMLElement) => Array.from(renglon.querySelectorAll("th, td")).map((c) => c.textContent);

describe("Administración > Avisos", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AHORA);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("funcionando: el estado, la última pasada en hora de Hermosillo, las cifras de hoy y la nota", async () => {
    const { seccion } = await abrir();
    expect(seccion).toHaveAttribute("id", "avisos");
    expect(await within(seccion).findByText("Funcionando")).toBeInTheDocument();
    expect(within(seccion).getByText("Última pasada: hace 3 min (10:05)")).toBeInTheDocument();
    expect(within(seccion).getByText("Hoy: correos, 4 enviados y 3 fallidos; notificaciones, 6 enviadas y 3 fallidas; errores de la base: 5.")).toBeInTheDocument();
    expect(within(seccion).getByText("Los fallos pasajeros se reintentan solos en la pasada siguiente.")).toBeInTheDocument();
    expect(within(seccion).queryByText(/desde las/)).not.toBeInTheDocument();
  });

  it("con_problemas: «Con problemas», el mensaje de la API y desde qué hora", async () => {
    const { seccion } = await abrir(estado({ alerta: { codigo: "claves_vapid", mensaje: "Las claves de notificaciones no corresponden", desde: "2026-12-24T15:15:00Z" } }));
    expect(await within(seccion).findByText("Con problemas")).toBeInTheDocument();
    expect(within(seccion).getByText("Las claves de notificaciones no corresponden, desde las 08:15")).toBeInTheDocument();
    expect(within(seccion).queryByText("Funcionando")).not.toBeInTheDocument();
  });

  it("una alerta de otro día dice la fecha (el día es el de Hermosillo, no el UTC)", async () => {
    // Las 06:30 UTC del 24 son las 23:30 del 23 en la oficina.
    const { seccion } = await abrir(
      estado({
        ultima_pasada_en: "2026-12-24T06:30:00Z",
        alerta: { codigo: "sin_pasadas", mensaje: "Los avisos no han corrido en los últimos 30 minutos", desde: "2026-12-24T06:30:00Z" },
      }),
    );
    expect(await within(seccion).findByText("Los avisos no han corrido en los últimos 30 minutos, desde el 23 dic")).toBeInTheDocument();
    expect(within(seccion).getByText("Última pasada: hace 10 h 38 min (23 dic, 23:30)")).toBeInTheDocument();
  });

  it("apagados: sin alerta, aunque la respuesta traiga una", async () => {
    // La API no manda alerta con los avisos apagados; si llegara, la sección tampoco la muestra.
    const alerta = { codigo: "claves_vapid", mensaje: "Las claves de notificaciones no corresponden", desde: "2026-12-24T15:15:00Z" };
    const { seccion } = await abrir(estado({ activos: false, alerta }));
    expect(await within(seccion).findByText("Apagados")).toBeInTheDocument();
    expect(within(seccion).queryByText(/Las claves de notificaciones/)).not.toBeInTheDocument();
    expect(within(seccion).queryByText(/desde/)).not.toBeInTheDocument();
    expect(within(seccion).queryByText("Con problemas")).not.toBeInTheDocument();
    expect(within(seccion).queryByText("Funcionando")).not.toBeInTheDocument();
  });

  it("nunca_corrio: «Todavía no ha corrido»", async () => {
    const { seccion } = await abrir(
      estado({ ultima_pasada_en: null, dias: [], alerta: { codigo: "sin_pasadas", mensaje: "Los avisos no han corrido en los últimos 30 minutos", desde: null } }),
    );
    expect(await within(seccion).findByText("Todavía no ha corrido")).toBeInTheDocument();
    expect(within(seccion).getByText("Los avisos no han corrido en los últimos 30 minutos")).toBeInTheDocument();
    expect(within(seccion).getByText("Hoy: correos, 0 enviados y 0 fallidos; notificaciones, 0 enviadas y 0 fallidas; errores de la base: 0.")).toBeInTheDocument();
  });

  it("siete_dias: 7 renglones desde hoy; los días sin fila dicen «sin pasadas» y los vacíos se atenúan", async () => {
    const { seccion } = await abrir();
    await within(seccion).findByRole("table");
    const filas = renglones(seccion);
    expect(filas.map(celdas)).toEqual([
      ["jue 24 dic", "120", "4/3", "6/3", "—"],
      ["mié 23 dic", "sin pasadas"],
      ["mar 22 dic", "96", "7/0", "0/0", "La base de datos falló en previos"],
      ["lun 21 dic", "120", "0/0", "0/0", "—"],
      ["dom 20 dic", "sin pasadas"],
      ["sáb 19 dic", "sin pasadas"],
      ["vie 18 dic", "sin pasadas"],
    ]);
    expect(filas.map((f) => f.classList.contains("avisos-dias__vacio"))).toEqual([false, true, false, true, true, true, true]);
    // En una pantalla angosta se desliza la caja de la tabla, que se alcanza con el teclado.
    expect(within(seccion).getByRole("region", { name: "Avisos de los últimos 7 días" })).toHaveAttribute("tabindex", "0");
  });

  it("un día con solo errores de la base no se atenúa", async () => {
    const { seccion } = await abrir(estado({ dias: [dia("2026-12-24", { errores_bd: 2 })] }));
    await within(seccion).findByRole("table");
    expect(renglones(seccion)[0]).not.toHaveClass("avisos-dias__vacio");
  });

  it("de noche en Hermosillo la tabla empieza en el hoy local, no en el día UTC", async () => {
    // Las 03:00 UTC del 26 son las 20:00 del 25 en la oficina.
    vi.setSystemTime(new Date("2026-12-26T03:00:00Z"));
    const { seccion } = await abrir();
    await within(seccion).findByRole("table");
    const fechas = renglones(seccion).map((f) => celdas(f)[0]);
    expect(fechas[0]).toBe("vie 25 dic");
    expect(fechas.at(-1)).toBe("sáb 19 dic");
  });

  it("error_de_carga: el error con «Reintentar», que vuelve a pedir", async () => {
    const { seccion, usuario, llamadas } = await abrir(["red", estado()]);
    const fallo = await within(seccion).findByRole("alert");
    expect(fallo).toHaveTextContent("No se pudo consultar el estado de los avisos.");
    await usuario.click(within(fallo).getByRole("button", { name: "Reintentar" }));
    expect(await within(seccion).findByText("Funcionando")).toBeInTheDocument();
    expect(llamadas.filter((l) => l.ruta === "/api/administracion/avisos/estado")).toHaveLength(2);
  });

  it("con #avisos el foco va al título de la sección", async () => {
    const { seccion } = await abrir(estado(), "/administracion#avisos");
    await waitFor(() => expect(within(seccion).getByRole("heading", { level: 2, name: "Avisos" })).toHaveFocus());
  });

  it("jefe_no_ve_la_seccion: ni la sección ni la petición", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_DE_HOY,
      "GET /api/personas": EQUIPO_JEFE,
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
      "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [] },
    });
    renderizarApp("/administracion");
    await screen.findByRole("region", { name: "Ausencias" });
    expect(screen.queryByRole("region", { name: "Avisos" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === "/api/administracion/avisos/estado")).toBe(false);
  });
});
