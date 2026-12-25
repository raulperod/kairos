import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Ausencia } from "../../api/ausencias";
import { sumarDias } from "../../fechas";
import { CONFLICTO_VERSION, type Manejador, simularApi } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { actividad, actividadesDe, ausencia, CAJA, CIERRE, CONCILIACION, EQUIPO_JEFE, HOY, HOY_DE_HOY, MARTA } from "../../pruebas/ausencias";
import { ANA, DIEGO, LAURA, PAOLA, YO_JEFE } from "../../pruebas/cuentas";

const SOLICITUD = ausencia();
/** Diego tiene una ausencia aprobada que se encima con la de Marta: no puede cubrirla. */
const DE_DIEGO = ausencia({ id: 35, usuario_id: DIEGO.id, nombre: DIEGO.nombre, estado: "aprobada", desde: sumarDias(HOY, 5), hasta: sumarDias(HOY, 9) });

/** Entra como jefa y abre la pantalla de suplencias de `a` desde su fila ("Revisar" o "Suplencias"). */
async function abrir(a: Ausencia, rutas: Record<string, Manejador | Manejador[]> = {}, otras: Ausencia[] = []) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
    "GET /api/hoy": HOY_DE_HOY,
    "GET /api/personas": EQUIPO_JEFE,
    "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
    "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [a, ...otras] },
    [`GET /api/ausencias/${a.id}/actividades`]: actividadesDe(a),
    ...rutas,
  });
  const app = renderizarApp("/administracion");
  const seccion = await screen.findByRole("region", { name: "Ausencias" });
  const accion = a.estado === "solicitada" ? "Revisar" : "Suplencias de";
  await app.usuario.click(await within(seccion).findByRole("button", { name: `${accion} la ausencia de ${a.nombre}` }));
  await within(seccion).findByRole("heading", { name: new RegExp(`^Ausencia de ${a.nombre}`) });
  return { ...api, ...app, seccion, de: (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave) };
}

const selector = (seccion: HTMLElement, titulo: string) => within(seccion).getByRole("combobox", { name: titulo }) as HTMLSelectElement;
const elegido = (s: HTMLSelectElement) => s.selectedOptions[0]?.textContent;

describe("Pantalla de suplencias", () => {
  it("pausada_es_lo_de_omision: cada actividad arranca en «Pausada» y ofrece a quien puede suplir", async () => {
    const { seccion } = await abrir(SOLICITUD, {}, [DE_DIEGO]);
    for (const a of [CAJA, CONCILIACION, CIERRE]) expect(elegido(selector(seccion, a.titulo))).toBe("Pausada");
    const opciones = within(selector(seccion, CAJA.titulo))
      .getAllByRole("option")
      .map((o) => o.textContent);
    // Ni la ausente ni quien también se ausenta en esos días.
    expect(opciones).toEqual(["Pausada", ANA.nombre, LAURA.nombre]);
    expect(within(seccion).getByText("5 fechas")).toBeInTheDocument();
    expect(within(seccion).getAllByText("1 fecha")).toHaveLength(2);
    expect(within(seccion).getByRole("button", { name: "Aprobar ausencia" })).toBeInTheDocument();
  });

  it("atajo_pone_a_la_misma_en_todas", async () => {
    const { seccion, usuario } = await abrir(SOLICITUD);
    await usuario.selectOptions(within(seccion).getByRole("combobox", { name: "Poner a" }), ANA.nombre);
    await usuario.click(within(seccion).getByRole("button", { name: "Poner en todas" }));
    for (const a of [CAJA, CONCILIACION, CIERRE]) expect(elegido(selector(seccion, a.titulo))).toBe(ANA.nombre);
    await usuario.selectOptions(within(seccion).getByRole("combobox", { name: "Poner a" }), "Pausada");
    await usuario.click(within(seccion).getByRole("button", { name: "Poner en todas" }));
    for (const a of [CAJA, CONCILIACION, CIERRE]) expect(elegido(selector(seccion, a.titulo))).toBe("Pausada");
  });

  it("aprobar_manda_la_lista_completa: las suplencias elegidas, con la versión y `aprobar`", async () => {
    const aprobada: Ausencia = { ...SOLICITUD, estado: "aprobada", version: 4, cubiertas: 2, pausadas: 1 };
    const { seccion, usuario, de } = await abrir(SOLICITUD, { "PUT /api/ausencias/30": { estado: 200, cuerpo: aprobada } });
    await usuario.selectOptions(selector(seccion, CAJA.titulo), ANA.nombre);
    await usuario.selectOptions(selector(seccion, CIERRE.titulo), DIEGO.nombre);
    await usuario.click(within(seccion).getByRole("button", { name: "Aprobar ausencia" }));

    await waitFor(() => expect(de("PUT /api/ausencias/30")).toHaveLength(1));
    expect(de("PUT /api/ausencias/30")[0].cuerpo).toEqual({
      version: 3,
      suplencias: [
        { serie_id: CAJA.serie_id, suplente_id: ANA.id },
        { serie_id: CIERRE.serie_id, suplente_id: DIEGO.id },
      ],
      aprobar: true,
    });
    // De vuelta en la lista: ya está en "Próximas y en curso", con su resumen.
    const proximas = await within(seccion).findByRole("list", { name: "Próximas y en curso" });
    expect(proximas).toHaveTextContent("1 pausada · 2 cubiertas");
    expect(within(screen.getByRole("region", { name: "Ausencias" })).getAllByRole("status")[0]).toHaveTextContent(`Ausencia de ${MARTA.nombre} aprobada.`);
  });

  it("en una aprobada el botón dice «Guardar», arranca con las suplentes actuales y no manda `aprobar`", async () => {
    const aprobada = ausencia({ estado: "aprobada", version: 7 });
    const { seccion, usuario, de } = await abrir(aprobada, {
      [`GET /api/ausencias/30/actividades`]: actividadesDe(aprobada, [actividad({ suplente_id: ANA.id }), CONCILIACION], 5),
      "PUT /api/ausencias/30": { estado: 200, cuerpo: { ...aprobada, version: 8 } },
    });
    expect(elegido(selector(seccion, CAJA.titulo))).toBe(ANA.nombre);
    expect(within(seccion).getByText("Otras 5 actividades no tienen fechas en estos días.")).toBeInTheDocument();
    await usuario.click(within(seccion).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(de("PUT /api/ausencias/30")).toHaveLength(1));
    expect(de("PUT /api/ausencias/30")[0].cuerpo).toEqual({ version: 7, suplencias: [{ serie_id: CAJA.serie_id, suplente_id: ANA.id }] });
  });

  it("suplencia_que_ya_no_aplica_se_senala en su fila y queda en «Pausada»", async () => {
    const aprobada = ausencia({ estado: "aprobada" });
    const { seccion } = await abrir(aprobada, {
      [`GET /api/ausencias/30/actividades`]: actividadesDe(aprobada, [actividad({ suplente_id: DIEGO.id, suplencia_no_aplica: true }), CONCILIACION]),
    });
    const caja = selector(seccion, CAJA.titulo);
    expect(caja).toHaveAccessibleDescription(new RegExp(`${DIEGO.nombre} la cubría, pero también se ausenta`));
    expect(elegido(caja)).toBe("Pausada");
    expect(selector(seccion, CONCILIACION.titulo)).not.toHaveAccessibleDescription(/se ausenta/);
  });

  it("suplente_que_ya_no_es_candidata_se_senala: cambió de equipo o se desactivó, y queda en «Pausada»", async () => {
    const aprobada = ausencia({ estado: "aprobada", version: 7 });
    const { seccion, usuario, de } = await abrir(aprobada, {
      // Paola ya no es del equipo: la API la rechazaría.
      [`GET /api/ausencias/30/actividades`]: actividadesDe(aprobada, [actividad({ suplente_id: PAOLA.id }), CONCILIACION]),
      "PUT /api/ausencias/30": { estado: 200, cuerpo: { ...aprobada, version: 8 } },
    });
    const caja = selector(seccion, CAJA.titulo);
    expect(caja).toHaveAccessibleDescription(/ya no puede suplir/);
    expect(elegido(caja)).toBe("Pausada");
    expect(selector(seccion, CONCILIACION.titulo)).not.toHaveAccessibleDescription(/ya no puede suplir/);
    await usuario.click(within(seccion).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(de("PUT /api/ausencias/30")).toHaveLength(1));
    expect(de("PUT /api/ausencias/30")[0].cuerpo).toEqual({ version: 7, suplencias: [] });
  });

  it("volver sin cambios sale de inmediato; con cambios pregunta antes de perderlos", async () => {
    const { seccion, usuario } = await abrir(SOLICITUD);
    await usuario.selectOptions(selector(seccion, CAJA.titulo), ANA.nombre);
    const volver = within(seccion).getByRole("button", { name: "Volver a las ausencias" });
    await usuario.click(volver);
    const cuadro = await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" });
    await usuario.click(within(cuadro).getByRole("button", { name: "Seguir aquí" }));
    expect(elegido(selector(seccion, CAJA.titulo))).toBe(ANA.nombre);
    await usuario.click(volver);
    await usuario.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Salir sin guardar" }));
    expect(await within(seccion).findByRole("list", { name: "Por revisar" })).toBeInTheDocument();
  });

  it("una solicitada se puede rechazar desde sus suplencias, y «Poner en todas» lo anuncia", async () => {
    const { seccion, usuario } = await abrir(SOLICITUD);
    expect(within(seccion).getByText("Pausada: no corre ni cuenta como atraso.")).toBeInTheDocument();
    await usuario.selectOptions(within(seccion).getByRole("combobox", { name: "Poner a" }), ANA.nombre);
    await usuario.click(within(seccion).getByRole("button", { name: "Poner en todas" }));
    expect(within(seccion).getByText(`3 actividades quedan con ${ANA.nombre}.`)).toHaveAttribute("role", "status");
    await usuario.click(within(seccion).getByRole("button", { name: "Rechazar" }));
    expect(await screen.findByRole("dialog", { name: `Rechazar la ausencia de ${MARTA.nombre}` })).toBeInTheDocument();
  });

  it("conflicto_muestra_volver_a_cargar: el 409 dice el mensaje de la API y vuelve a pedir las actividades", async () => {
    const { seccion, usuario, de } = await abrir(SOLICITUD, {
      "PUT /api/ausencias/30": CONFLICTO_VERSION,
      [`GET /api/ausencias/30/actividades`]: [actividadesDe(SOLICITUD), actividadesDe({ ...SOLICITUD, version: 4 })],
    });
    await usuario.click(within(seccion).getByRole("button", { name: "Aprobar ausencia" }));
    const alerta = await within(seccion).findByRole("alert");
    expect(alerta).toHaveTextContent("Alguien más modificó esto; recarga e inténtalo de nuevo");
    await usuario.click(within(alerta).getByRole("button", { name: "Volver a cargar" }));
    await waitFor(() => expect(de("GET /api/ausencias/30/actividades")).toHaveLength(2));
    await waitFor(() => expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument());
    await usuario.click(within(seccion).getByRole("button", { name: "Aprobar ausencia" }));
    await waitFor(() => expect(de("PUT /api/ausencias/30")).toHaveLength(2));
    expect((de("PUT /api/ausencias/30")[1].cuerpo as { version: number }).version).toBe(4);
  });

  it("«Volver» regresa a la lista sin guardar", async () => {
    const { seccion, usuario, de } = await abrir(SOLICITUD);
    await usuario.click(within(seccion).getByRole("button", { name: "Volver a las ausencias" }));
    expect(await within(seccion).findByRole("list", { name: "Por revisar" })).toBeInTheDocument();
    expect(de("PUT /api/ausencias/30")).toHaveLength(0);
  });
});
