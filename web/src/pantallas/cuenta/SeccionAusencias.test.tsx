// "Mis ausencias" de Mi cuenta: la lista de las propias, pedir una y retirar una solicitada.
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sumarDias } from "../../fechas";
import { CONFLICTO_VERSION, type Manejador, simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { ausencia, HOY, HOY_DE_HOY } from "../../pruebas/ausencias";
import { periodoAusencia } from "../../api/ausencias";
// «Avisos», arriba de esta sección, se carga con `lazy()`: importarla aquí evita que la primera prueba
// pague la transformación del módulo mientras usa la pantalla.
import "./SeccionAvisos";

/**
 * La región viva de Mi cuenta, donde se anuncia lo hecho. No sirve `getByRole("status")` en toda la
 * página: las secciones que aún cargan («Avisos», «Apps conectadas») también tienen ese rol.
 */
const anuncio = () => document.querySelector(".cuenta > [role='status']");

/** Lo de Ana (la de la sesión). */
const mia = (parcial: Parameters<typeof ausencia>[0] = {}) => ausencia({ usuario_id: YO.id, nombre: YO.nombre, creada_por: YO.id, creada_por_nombre: YO.nombre, ...parcial });

async function enCuenta(rutas: Record<string, Manejador | Manejador[]>, ruta = "/cuenta") {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO },
    "GET /api/hoy": HOY_DE_HOY,
    "GET /api/yo/avisos": { estado: 200, cuerpo: { resumen_activo: false, resumen_hora: "07:30", previo_activo: false, previo_minutos: 15, asignacion_activo: false, semanal_equipo_activo: false, semanal_disponible: false, correo: YO.correo } },
    "GET /api/conexiones": { estado: 200, cuerpo: [] },
    ...rutas,
  });
  const app = renderizarApp(ruta);
  const seccion = await screen.findByRole("region", { name: "Mis ausencias" });
  return { ...api, ...app, seccion, de: (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave) };
}

const filaDe = (seccion: HTMLElement, periodo: string) => within(within(seccion).getByRole("list", { name: "Tus ausencias" })).getByText(periodo).closest("li") as HTMLElement;

describe("Mi cuenta: Mis ausencias", () => {
  it("mis_ausencias_pide_y_retira", async () => {
    const desde = sumarDias(HOY, 2);
    const hasta = sumarDias(HOY, 4);
    const pedida = mia({ desde, hasta, nota: "Curso de capacitación" });
    const { seccion, usuario, de } = await enCuenta({
      "GET /api/ausencias": { estado: 200, cuerpo: [] },
      "POST /api/ausencias": { estado: 201, cuerpo: pedida },
      [`POST /api/ausencias/${pedida.id}/cancelar`]: { estado: 200, cuerpo: { ...pedida, estado: "cancelada", version: pedida.version + 1 } },
    });
    expect(await within(seccion).findByText("No has pedido ausencias.")).toBeInTheDocument();

    await usuario.click(within(seccion).getByRole("button", { name: "Pedir ausencia" }));
    const formulario = within(seccion).getByRole("form", { name: "Pedir ausencia" });
    await usuario.type(within(formulario).getByLabelText("Desde"), desde);
    await usuario.type(within(formulario).getByLabelText("Hasta"), hasta);
    const nota = within(formulario).getByRole("textbox", { name: "Nota (opcional)" });
    expect(nota).toHaveAttribute("maxlength", "500");
    expect(nota).toHaveAccessibleDescription(/no captures datos sensibles/);
    await usuario.type(nota, "Curso de capacitación");
    await usuario.click(within(formulario).getByRole("button", { name: "Pedir" }));

    expect(await within(seccion).findByText(periodoAusencia(desde, hasta))).toBeInTheDocument();
    expect(de("POST /api/ausencias")[0].cuerpo).toEqual({ usuario_id: YO.id, desde, hasta, nota: "Curso de capacitación" });
    expect(within(seccion).queryByRole("form", { name: "Pedir ausencia" })).not.toBeInTheDocument();
    const fila = filaDe(seccion, periodoAusencia(desde, hasta));
    expect(within(fila).getByText("Solicitada")).toBeInTheDocument();
    expect(fila).toHaveTextContent("Nota: Curso de capacitación");
    expect(anuncio()).toHaveTextContent("Pediste una ausencia");

    await usuario.click(within(fila).getByRole("button", { name: `Retirar la solicitud del ${periodoAusencia(desde, hasta)}` }));
    const confirmacion = await screen.findByRole("alertdialog");
    await usuario.click(within(confirmacion).getByRole("button", { name: "Retirar" }));
    expect(await within(fila).findByText("Cancelada")).toBeInTheDocument();
    expect(de(`POST /api/ausencias/${pedida.id}/cancelar`)[0].cuerpo).toEqual({ version: pedida.version });
    expect(within(fila).queryByRole("button", { name: /Retirar/ })).not.toBeInTheDocument();
  });

  it("solo las solicitadas se retiran; un 409 al retirar se dice con «Volver a cargar»", async () => {
    const solicitada = mia({ id: 40 });
    const aprobada = mia({ id: 41, desde: sumarDias(HOY, 10), hasta: sumarDias(HOY, 12), estado: "aprobada", decidida_por: 3, decidida_por_nombre: "Laura" });
    const { seccion, usuario, de } = await enCuenta({
      "GET /api/ausencias": [
        { estado: 200, cuerpo: [aprobada, solicitada] },
        { estado: 200, cuerpo: [aprobada, { ...solicitada, version: 9 }] },
      ],
      "POST /api/ausencias/40/cancelar": CONFLICTO_VERSION,
    });
    await within(seccion).findByRole("list", { name: "Tus ausencias" });
    const deAprobada = filaDe(seccion, periodoAusencia(aprobada.desde, aprobada.hasta));
    expect(within(deAprobada).getByText("Aprobada")).toBeInTheDocument();
    expect(within(deAprobada).queryByRole("button")).not.toBeInTheDocument();

    const fila = filaDe(seccion, periodoAusencia(solicitada.desde, solicitada.hasta));
    await usuario.click(within(fila).getByRole("button", { name: /^Retirar/ }));
    await usuario.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Retirar" }));
    const alerta = await within(seccion).findByRole("alert");
    expect(alerta).toHaveTextContent("Alguien más modificó esto; recarga e inténtalo de nuevo");
    await usuario.click(within(alerta).getByRole("button", { name: "Volver a cargar" }));
    await within(seccion).findByRole("list", { name: "Tus ausencias" });
    expect(de("GET /api/ausencias")).toHaveLength(2);
    expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mis_ausencias_muestra_motivo_de_rechazo", async () => {
    const rechazada = mia({ estado: "rechazada", motivo_rechazo: "Es semana de cierre", decidida_por: 3, decidida_por_nombre: "Laura" });
    const { seccion } = await enCuenta({ "GET /api/ausencias": { estado: 200, cuerpo: [rechazada] } });
    await within(seccion).findByRole("list", { name: "Tus ausencias" });
    const fila = filaDe(seccion, periodoAusencia(rechazada.desde, rechazada.hasta));
    expect(within(fila).getByText("Rechazada")).toBeInTheDocument();
    expect(fila).toHaveTextContent("Motivo: Es semana de cierre");
    expect(within(fila).queryByRole("button")).not.toBeInTheDocument();
  });

  it("al llegar con #ausencias (el enlace de los avisos), el foco va al título de la sección", async () => {
    const { seccion } = await enCuenta({ "GET /api/ausencias": { estado: 200, cuerpo: [] } }, "/cuenta#ausencias");
    expect(seccion).toHaveAttribute("id", "ausencias");
    // El foco lo pone un efecto, que puede correr después de que la sección ya se ve.
    await waitFor(() => expect(within(seccion).getByRole("heading", { level: 2, name: "Mis ausencias" })).toHaveFocus());
  });

  it("valida las fechas antes de pedir", async () => {
    const { seccion, usuario, de } = await enCuenta({ "GET /api/ausencias": { estado: 200, cuerpo: [] } });
    await within(seccion).findByText("No has pedido ausencias.");
    await usuario.click(within(seccion).getByRole("button", { name: "Pedir ausencia" }));
    const formulario = within(seccion).getByRole("form", { name: "Pedir ausencia" });
    await usuario.type(within(formulario).getByLabelText("Desde"), sumarDias(HOY, 5));
    await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 1));
    await usuario.click(within(formulario).getByRole("button", { name: "Pedir" }));
    expect(await within(formulario).findByText("«Hasta» no puede ser anterior a «Desde».")).toBeInTheDocument();
    expect(de("POST /api/ausencias")).toHaveLength(0);
  });
});
