import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sumarDias } from "../../fechas";
import { CONFLICTO_VERSION, type Manejador, simularApi, YO } from "../../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../../pruebas/aplicacion";
import { actividadesDe, ausencia, EQUIPO_JEFE, HOY, HOY_DE_HOY, MARTA } from "../../pruebas/ausencias";
import { DIEGO, PAOLA, persona, SOPORTE, VENTAS, YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";
import { periodoAusencia } from "./useAusencias";

const SOLICITUD = ausencia({ nota: "Vacaciones de fin de año" });
const EN_CURSO = ausencia({
  id: 31,
  usuario_id: DIEGO.id,
  nombre: DIEGO.nombre,
  desde: sumarDias(HOY, -2),
  hasta: sumarDias(HOY, 4),
  estado: "aprobada",
  pausadas: 8,
  cubiertas: 3,
  version: 5,
});
const CANCELADA = ausencia({ id: 29, desde: sumarDias(HOY, -20), hasta: sumarDias(HOY, -18), estado: "cancelada" });

async function comoJefe(rutas: Record<string, Manejador | Manejador[]> = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
    "GET /api/hoy": HOY_DE_HOY,
    "GET /api/personas": EQUIPO_JEFE,
    "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
    "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [SOLICITUD, EN_CURSO, CANCELADA] },
    ...rutas,
  });
  const app = renderizarApp("/administracion");
  const seccion = await screen.findByRole("region", { name: "Ausencias" });
  return { ...api, ...app, seccion, de: (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave) };
}

const lista = (seccion: HTMLElement, nombre: string) => within(seccion).findByRole("list", { name: nombre });
const fila = (l: HTMLElement, nombre: string) => within(l).getByText(nombre).closest("li") as HTMLElement;

describe("Administración > Ausencias", () => {
  it("muestra_por_revisar_y_en_curso: solicitudes, próximas y en curso, y las anteriores plegadas", async () => {
    const { seccion, llamadas } = await comoJefe();
    const revisar = await lista(seccion, "Por revisar");
    const solicitud = fila(revisar, MARTA.nombre);
    expect(solicitud).toHaveTextContent(periodoAusencia(SOLICITUD.desde, SOLICITUD.hasta));
    expect(solicitud).toHaveTextContent("Vacaciones de fin de año");
    expect(within(solicitud).getByRole("button", { name: `Revisar la ausencia de ${MARTA.nombre}` })).toBeInTheDocument();
    expect(within(solicitud).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` })).toBeInTheDocument();

    const proximas = await lista(seccion, "Próximas y en curso");
    const enCurso = fila(proximas, DIEGO.nombre);
    expect(enCurso).toHaveTextContent("8 pausadas · 3 cubiertas");
    expect(enCurso).toHaveTextContent("En curso");
    expect(within(enCurso).getByRole("button", { name: `Editar la ausencia de ${DIEGO.nombre}` })).toBeInTheDocument();
    expect(within(enCurso).getByRole("button", { name: `Cancelar la ausencia de ${DIEGO.nombre}` })).toBeInTheDocument();

    // Anteriores, plegado: el resumen dice cuántas hay y la lista no se ve hasta abrirlo.
    const anteriores = within(seccion).getByText("Anteriores").closest("details") as HTMLDetailsElement;
    expect(anteriores.open).toBe(false);
    expect(within(anteriores).getByText("Cancelada")).toBeInTheDocument();
    // El jefe pide las de su equipo, nunca "las propias".
    expect(llamadas.some((l) => l.ruta === "/api/ausencias")).toBe(false);
  });

  it("rechazar_pide_motivo_opcional: se puede rechazar sin motivo o con él, y pasa a Anteriores", async () => {
    const { seccion, usuario, de } = await comoJefe({
      "POST /api/ausencias/30/rechazar": ({ cuerpo }) => ({
        estado: 200,
        cuerpo: { ...SOLICITUD, estado: "rechazada", version: 4, motivo_rechazo: (cuerpo as { motivo?: string }).motivo ?? null },
      }),
    });
    const revisar = await lista(seccion, "Por revisar");
    await usuario.click(within(revisar).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` }));
    const dialogo = await screen.findByRole("dialog", { name: `Rechazar la ausencia de ${MARTA.nombre}` });
    const motivo = within(dialogo).getByRole("textbox", { name: "Motivo (opcional)" });
    expect(motivo).toHaveAttribute("maxlength", "500");
    expect(motivo).toHaveAccessibleDescription(/no captures datos sensibles/i);
    const boton = within(dialogo).getByRole("button", { name: "Rechazar" });
    expect(boton).toBeEnabled();
    await usuario.type(motivo, "Ese periodo hay cierre");
    await usuario.click(boton);

    await waitFor(() => expect(de("POST /api/ausencias/30/rechazar")).toHaveLength(1));
    expect(de("POST /api/ausencias/30/rechazar")[0].cuerpo).toEqual({ version: 3, motivo: "Ese periodo hay cierre" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(within(seccion).queryByRole("list", { name: "Por revisar" })).not.toBeInTheDocument();
    const anteriores = within(seccion).getByText("Anteriores").closest("details") as HTMLElement;
    expect(within(anteriores).getByText("Rechazada")).toBeInTheDocument();
    expect(anteriores).toHaveTextContent("Ese periodo hay cierre");
  });

  it("rechazar sin motivo no manda el campo", async () => {
    const { seccion, usuario, de } = await comoJefe({
      "POST /api/ausencias/30/rechazar": { estado: 200, cuerpo: { ...SOLICITUD, estado: "rechazada", version: 4 } },
    });
    await usuario.click(within(await lista(seccion, "Por revisar")).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` }));
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Rechazar" }));
    await waitFor(() => expect(de("POST /api/ausencias/30/rechazar")).toHaveLength(1));
    expect(de("POST /api/ausencias/30/rechazar")[0].cuerpo).toEqual({ version: 3 });
  });

  it("un rechazo con versión vieja dice el mensaje de la API y ofrece volver a cargar", async () => {
    const { seccion, usuario, de } = await comoJefe({ "POST /api/ausencias/30/rechazar": CONFLICTO_VERSION });
    await usuario.click(within(await lista(seccion, "Por revisar")).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` }));
    const dialogo = await screen.findByRole("dialog");
    await usuario.click(within(dialogo).getByRole("button", { name: "Rechazar" }));
    expect(await within(dialogo).findByText("Alguien más modificó esto; recarga e inténtalo de nuevo")).toBeInTheDocument();
    await usuario.click(within(dialogo).getByRole("button", { name: "Volver a cargar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(de("GET /api/ausencias?equipo=1")).toHaveLength(2));
  });

  it("cancelar pide confirmación y manda la versión", async () => {
    const { seccion, usuario, de } = await comoJefe({
      "POST /api/ausencias/31/cancelar": { estado: 200, cuerpo: { ...EN_CURSO, hasta: sumarDias(HOY, -1), version: 6 } },
    });
    await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Cancelar la ausencia de ${DIEGO.nombre}` }));
    const confirmacion = await screen.findByRole("alertdialog");
    expect(confirmacion).toHaveTextContent(/hasta ayer/);
    await usuario.click(within(confirmacion).getByRole("button", { name: "Cancelar la ausencia" }));
    await waitFor(() => expect(de("POST /api/ausencias/31/cancelar")).toHaveLength(1));
    expect(de("POST /api/ausencias/31/cancelar")[0].cuerpo).toEqual({ version: 5 });
    await waitFor(() => expect(within(seccion).queryByRole("list", { name: "Próximas y en curso" })).not.toBeInTheDocument());
  });

  it("registrar_lleva_a_suplencias: persona, fechas y nota; la nueva abre su pantalla de suplencias", async () => {
    const nueva = ausencia({ id: 40, estado: "aprobada", creada_por: YO_JEFE.id, nota: "Incapacidad", desde: sumarDias(HOY, 1), hasta: sumarDias(HOY, 5), version: 0 });
    const { seccion, usuario, de } = await comoJefe({
      "POST /api/ausencias": { estado: 201, cuerpo: nueva },
      "GET /api/ausencias/40/actividades": actividadesDe(nueva),
    });
    await usuario.click(await within(seccion).findByRole("button", { name: "Registrar ausencia" }));
    const formulario = within(seccion).getByRole("form", { name: "Registrar ausencia" });
    const quien = within(formulario).getByRole("combobox", { name: "Persona" });
    // La jefa no se registra a sí misma aquí: la suya la pide en Mi cuenta.
    expect(within(quien).queryByRole("option", { name: YO_JEFE.nombre })).not.toBeInTheDocument();
    await usuario.selectOptions(quien, MARTA.nombre);
    await usuario.type(within(formulario).getByLabelText("Desde"), sumarDias(HOY, 1));
    await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 5));
    const nota = within(formulario).getByRole("textbox", { name: "Nota (opcional)" });
    expect(nota).toHaveAttribute("maxlength", "500");
    expect(nota).toHaveAccessibleDescription(/no captures datos sensibles/i);
    await usuario.type(nota, "Incapacidad");
    await usuario.click(within(formulario).getByRole("button", { name: "Registrar" }));

    await waitFor(() => expect(de("POST /api/ausencias")).toHaveLength(1));
    expect(de("POST /api/ausencias")[0].cuerpo).toEqual({ usuario_id: MARTA.id, desde: sumarDias(HOY, 1), hasta: sumarDias(HOY, 5), nota: "Incapacidad" });
    expect(await within(seccion).findByRole("heading", { name: `Ausencia de ${MARTA.nombre} · ${periodoAusencia(nueva.desde, nueva.hasta)}` })).toBeInTheDocument();
    expect(within(seccion).getByRole("button", { name: "Guardar" })).toBeInTheDocument();
  });

  it("registrar sin persona o con fechas al revés no llama a la API", async () => {
    const { seccion, usuario, de } = await comoJefe();
    await usuario.click(await within(seccion).findByRole("button", { name: "Registrar ausencia" }));
    const formulario = within(seccion).getByRole("form", { name: "Registrar ausencia" });
    await usuario.click(within(formulario).getByRole("button", { name: "Registrar" }));
    expect(await within(formulario).findByText("Elige a la persona.")).toBeInTheDocument();
    await usuario.selectOptions(within(formulario).getByRole("combobox", { name: "Persona" }), MARTA.nombre);
    await usuario.type(within(formulario).getByLabelText("Desde"), sumarDias(HOY, 5));
    await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 1));
    await usuario.click(within(formulario).getByRole("button", { name: "Registrar" }));
    expect(await within(formulario).findByText("«Hasta» no puede ser anterior a «Desde».")).toBeInTheDocument();
    expect(de("POST /api/ausencias")).toHaveLength(0);
  });

  it("el enlace de los avisos (`#ausencias`) lleva el foco al título de la sección", async () => {
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_DE_HOY,
      "GET /api/personas": EQUIPO_JEFE,
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
      "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [SOLICITUD] },
    });
    renderizarApp("/administracion#ausencias");
    const titulo = await screen.findByRole("heading", { level: 2, name: "Ausencias" });
    await waitFor(() => expect(titulo).toHaveFocus());
    expect(titulo.closest("section")).toHaveAttribute("id", "ausencias");
  });

  describe("administración", () => {
    const MARTA_VENTAS = persona({ ...MARTA, equipo_id: VENTAS.id, equipo_nombre: VENTAS.nombre });
    const DE_VENTAS = ausencia({ id: 50 });

    async function comoAdmin(ventas: unknown[]) {
      const api = simularApi({
        "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
        "GET /api/hoy": HOY_DE_HOY,
        "GET /api/equipos": { estado: 200, cuerpo: [SOPORTE, VENTAS] },
        "GET /api/usuarios": { estado: 200, cuerpo: [] },
        "GET /api/personas": { estado: 200, cuerpo: [MARTA_VENTAS, PAOLA] },
        [`GET /api/categorias?equipo=${SOPORTE.id}`]: { estado: 200, cuerpo: [] },
        [`GET /api/categorias?equipo=${VENTAS.id}`]: { estado: 200, cuerpo: [] },
        [`GET /api/ausencias?equipo=${SOPORTE.id}`]: { estado: 200, cuerpo: [] },
        [`GET /api/ausencias?equipo=${VENTAS.id}`]: { estado: 200, cuerpo: ventas },
        [`POST /api/ausencias/${DE_VENTAS.id}/rechazar`]: { estado: 200, cuerpo: { ...DE_VENTAS, estado: "rechazada", version: 4 } },
      });
      const app = renderizarApp("/administracion#ausencias");
      const seccion = await screen.findByRole("region", { name: "Ausencias" });
      return { ...api, ...app, seccion };
    }

    it("admin_abre_en_el_equipo_con_solicitudes y el selector dice cuántas tiene", async () => {
      const { seccion, usuario } = await comoAdmin([DE_VENTAS]);
      const revisar = await lista(seccion, "Por revisar");
      expect(fila(revisar, MARTA.nombre)).toBeInTheDocument();
      const equipo = within(seccion).getByRole("combobox", { name: "Equipo" }) as HTMLSelectElement;
      expect(equipo.value).toBe(String(VENTAS.id));
      expect(within(equipo).getAllByRole("option").map((o) => o.textContent)).toEqual([SOPORTE.nombre, `${VENTAS.nombre} (1 por revisar)`]);

      // Al rechazarla, la cuenta del selector se pone al día.
      await usuario.click(within(revisar).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` }));
      await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Rechazar" }));
      await waitFor(() => expect(within(equipo).getAllByRole("option").map((o) => o.textContent)).toEqual([SOPORTE.nombre, VENTAS.nombre]));
    });

    it("sin solicitudes en ningún equipo arranca en el primero", async () => {
      const { seccion } = await comoAdmin([]);
      await within(seccion).findByText("No hay solicitudes por revisar.");
      expect((within(seccion).getByRole("combobox", { name: "Equipo" }) as HTMLSelectElement).value).toBe(String(SOPORTE.id));
    });
  });

  it("miembro_no_ve_la_seccion: no tiene Administración ni pide ausencias de nadie", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_DE_HOY });
    renderizarApp("/administracion");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
    expect(screen.queryByRole("region", { name: "Ausencias" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta.startsWith("/api/ausencias"))).toBe(false);
  });
});
