import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { sumarDias } from "../../fechas";
import { CONFLICTO_VERSION, type Manejador, simularApi, validacion, YO } from "../../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../../pruebas/aplicacion";
import { actividadesDe, ausencia, CAJA, CIERRE, CONCILIACION, EQUIPO_JEFE, HOY, HOY_DE_HOY, MARTA } from "../../pruebas/ausencias";
import { ANA, DIEGO, LAURA, PAOLA, persona, SOPORTE, VENTAS, YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";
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
    expect(within(enCurso).getByRole("button", { name: `Suplencias de la ausencia de ${DIEGO.nombre}` })).toBeInTheDocument();
    expect(within(enCurso).getByRole("button", { name: `Cancelar ausencia de ${DIEGO.nombre}` })).toBeInTheDocument();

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

  it("con fechas cambiadas, abrir otro formulario pregunta antes; Escape cancela", async () => {
    const { seccion, usuario } = await comoJefe();
    await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: /^Acortar la ausencia/ }));
    const form = within(seccion).getByRole("form", { name: /^Acortar la ausencia/ });
    fireEvent.change(within(form).getByLabelText("Hasta"), { target: { value: HOY } });
    await usuario.click(within(seccion).getByRole("button", { name: "Registrar ausencia" }));
    const cuadro = await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" });
    await usuario.click(within(cuadro).getByRole("button", { name: "Seguir aquí" }));
    expect(within(seccion).queryByRole("form", { name: "Registrar ausencia" })).not.toBeInTheDocument();
    within(form).getByLabelText("Hasta").focus();
    await usuario.keyboard("{Escape}");
    await usuario.click(within(await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Salir sin guardar" }));
    // El formulario se cierra al resolverse la confirmación, no en el mismo clic.
    await waitFor(() => expect(within(seccion).queryByRole("form")).not.toBeInTheDocument());
  });

  it("rechazar desde la lista con el alta escrita pregunta antes de cerrarla", async () => {
    const { seccion, usuario } = await comoJefe();
    await lista(seccion, "Por revisar");
    await usuario.click(within(seccion).getByRole("button", { name: "Registrar ausencia" }));
    const alta = within(seccion).getByRole("form", { name: "Registrar ausencia" });
    await usuario.type(within(alta).getByLabelText("Nota (opcional)"), "Curso");
    const rechazar = within(await lista(seccion, "Por revisar")).getByRole("button", { name: `Rechazar la ausencia de ${MARTA.nombre}` });
    await usuario.click(rechazar);
    await usuario.click(within(await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Seguir aquí" }));
    expect(within(alta).getByLabelText("Nota (opcional)")).toHaveValue("Curso");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await usuario.click(rechazar);
    await usuario.click(within(await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Salir sin guardar" }));
    expect(await screen.findByRole("dialog", { name: `Rechazar la ausencia de ${MARTA.nombre}` })).toBeInTheDocument();
    expect(within(seccion).queryByRole("form", { name: "Registrar ausencia", hidden: true })).not.toBeInTheDocument();
  });

  it("cancelar pide confirmación y manda la versión", async () => {
    const { seccion, usuario, de } = await comoJefe({
      "POST /api/ausencias/31/cancelar": { estado: 200, cuerpo: { ...EN_CURSO, hasta: sumarDias(HOY, -1), version: 6 } },
    });
    await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Cancelar ausencia de ${DIEGO.nombre}` }));
    const confirmacion = await screen.findByRole("alertdialog");
    expect(confirmacion).toHaveTextContent(/hasta ayer/);
    expect(within(confirmacion).getByRole("button", { name: "Conservar la ausencia" })).toHaveFocus();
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

  describe("cambiar las fechas", () => {
    const FUTURA = ausencia({
      id: 33,
      usuario_id: ANA.id,
      nombre: ANA.nombre,
      desde: sumarDias(HOY, 10),
      hasta: sumarDias(HOY, 14),
      estado: "aprobada",
      version: 2,
    });
    const TERMINADA = ausencia({ id: 27, desde: sumarDias(HOY, -9), hasta: sumarDias(HOY, -5), estado: "aprobada" });
    const RECHAZADA = ausencia({ id: 28, desde: sumarDias(HOY, 20), hasta: sumarDias(HOY, 22), estado: "rechazada", motivo_rechazo: "Cierre de mes" });
    const conFechas = (rutas: Record<string, Manejador | Manejador[]> = {}) =>
      comoJefe({ "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [SOLICITUD, EN_CURSO, FUTURA, TERMINADA, RECHAZADA, CANCELADA] }, ...rutas });
    /** Las actividades de Diego: una cubierta por Ana, una cuya suplente también se ausenta y una pausada. */
    const DE_DIEGO = actividadesDe(EN_CURSO, [
      { ...CAJA, suplente_id: ANA.id },
      { ...CONCILIACION, suplente_id: LAURA.id, suplencia_no_aplica: true },
      CIERRE,
    ]);

    it("acortar una en curso: solo cambia «Hasta» y conserva las suplencias de hoy en adelante", async () => {
      const nuevoHasta = sumarDias(HOY, 1);
      const { seccion, usuario, de } = await conFechas({
        "GET /api/ausencias/31/actividades": DE_DIEGO,
        "PUT /api/ausencias/31": { estado: 200, cuerpo: { ...EN_CURSO, hasta: nuevoHasta, version: 6, pausadas_por_fechas: [] } },
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      // Ya empezó: el inicio no se cambia.
      expect(within(formulario).queryByLabelText("Desde")).not.toBeInTheDocument();
      const hasta = within(formulario).getByLabelText("Hasta");
      expect(hasta).toHaveValue(EN_CURSO.hasta);
      expect(hasta).toHaveAttribute("min", HOY);
      expect(hasta).toHaveAttribute("max", EN_CURSO.hasta);
      await usuario.clear(hasta);
      await usuario.type(hasta, nuevoHasta);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));

      await waitFor(() => expect(de("PUT /api/ausencias/31")).toHaveLength(1));
      // La de Laura ya no aplica (también se ausenta): queda pausada, como en la pantalla de suplencias.
      expect(de("PUT /api/ausencias/31")[0].cuerpo).toEqual({ version: 5, hasta: nuevoHasta, suplencias: [{ serie_id: CAJA.serie_id, suplente_id: ANA.id }] });
      // Y el anuncio lo dice: la web no la mandó, así que la API no la cuenta.
      await waitFor(() =>
        expect(within(screen.getByRole("region", { name: "Ausencias" })).getAllByRole("status")[0]).toHaveTextContent(
          `La ausencia de ${DIEGO.nombre} ahora es del ${periodoAusencia(EN_CURSO.desde, nuevoHasta)}. Se quitó la suplencia de «${CONCILIACION.titulo}».`,
        ),
      );
      expect(within(seccion).queryByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` })).not.toBeInTheDocument();
      expect(fila(await lista(seccion, "Próximas y en curso"), DIEGO.nombre)).toHaveTextContent(periodoAusencia(EN_CURSO.desde, nuevoHasta));
    });

    it("una que no ha empezado cambia «Desde» y «Hasta»; si crece, recuerda revisar quién cubre", async () => {
      const desde = sumarDias(HOY, 8);
      const hasta = sumarDias(HOY, 16);
      const { seccion, usuario, de } = await conFechas({
        "GET /api/ausencias/33/actividades": actividadesDe(FUTURA, [CAJA]),
        "PUT /api/ausencias/33": { estado: 200, cuerpo: { ...FUTURA, desde, hasta, version: 3, pausadas_por_fechas: [] } },
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Cambiar las fechas de la ausencia de ${ANA.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Cambiar las fechas de la ausencia de ${ANA.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Desde"));
      await usuario.type(within(formulario).getByLabelText("Desde"), desde);
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), hasta);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));

      await waitFor(() => expect(de("PUT /api/ausencias/33")).toHaveLength(1));
      expect(de("PUT /api/ausencias/33")[0].cuerpo).toEqual({ version: 2, desde, hasta, suplencias: [] });
      await waitFor(() =>
        expect(within(screen.getByRole("region", { name: "Ausencias" })).getAllByRole("status")[0]).toHaveTextContent(`La ausencia de ${ANA.nombre} ahora es del ${periodoAusencia(desde, hasta)}. Revisa quién cubre los días nuevos.`),
      );
    });

    it("el anuncio cuenta lo que pausó la API y lo que la web ya no mandó, sin repetir", async () => {
      const nuevoHasta = sumarDias(HOY, 1);
      const { seccion, usuario } = await conFechas({
        "GET /api/ausencias/31/actividades": DE_DIEGO,
        "PUT /api/ausencias/31": {
          estado: 200,
          cuerpo: {
            ...EN_CURSO,
            hasta: nuevoHasta,
            version: 6,
            // La de Conciliación también la reporta la API: cuenta una vez.
            pausadas_por_fechas: [
              { serie_id: CAJA.serie_id, titulo: CAJA.titulo },
              { serie_id: CONCILIACION.serie_id, titulo: null },
              { serie_id: 104, titulo: null },
            ],
          },
        },
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), nuevoHasta);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      await waitFor(() =>
        expect(within(screen.getByRole("region", { name: "Ausencias" })).getAllByRole("status")[0]).toHaveTextContent(`La ausencia de ${DIEGO.nombre} ahora es del ${periodoAusencia(EN_CURSO.desde, nuevoHasta)}. Se quitaron 3 suplencias.`),
      );
    });

    it("una sola quitada sin título dice «Se quitó 1 suplencia»", async () => {
      const nuevoHasta = sumarDias(HOY, 1);
      const { seccion, usuario } = await conFechas({
        "GET /api/ausencias/31/actividades": actividadesDe(EN_CURSO, [{ ...CAJA, suplente_id: ANA.id }]),
        "PUT /api/ausencias/31": { estado: 200, cuerpo: { ...EN_CURSO, hasta: nuevoHasta, version: 6, pausadas_por_fechas: [{ serie_id: 104, titulo: null }] } },
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), nuevoHasta);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      await waitFor(() => expect(within(screen.getByRole("region", { name: "Ausencias" })).getAllByRole("status")[0]).toHaveTextContent(/del .+\. Se quitó 1 suplencia\.$/));
    });

    it("un 422 en «suplencias» dice qué hacer", async () => {
      const { seccion, usuario } = await conFechas({
        "GET /api/ausencias/31/actividades": DE_DIEGO,
        "PUT /api/ausencias/31": validacion("La suplente no puede cubrir en esas fechas", "suplencias"),
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 2));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      const alerta = await within(formulario).findByRole("alert");
      expect(alerta).toHaveTextContent("Una suplente ya no puede cubrir en las fechas nuevas: ajústalas en «Suplencias» y vuelve a intentarlo.");
    });

    it("un 422 de la API sale junto a su campo", async () => {
      const { seccion, usuario } = await conFechas({
        "GET /api/ausencias/31/actividades": DE_DIEGO,
        "PUT /api/ausencias/31": validacion("Una ausencia que ya empezó solo se puede acortar", "hasta"),
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 2));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      const hasta = within(formulario).getByLabelText("Hasta");
      await waitFor(() => expect(hasta).toHaveAccessibleDescription(/solo se puede acortar/));
      expect(hasta).toHaveAttribute("aria-invalid", "true");
      // El foco lo mueve un efecto, después del render que pinta el error.
      await waitFor(() => expect(hasta).toHaveFocus());
    });

    it("con «Hasta» después del fin actual no llama a la API", async () => {
      const { seccion, usuario, de } = await conFechas();
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 9));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      expect(await within(formulario).findByText(/Ya empezó: solo se puede acortar/)).toBeInTheDocument();
      expect(de("GET /api/ausencias/31/actividades")).toHaveLength(0);
      expect(de("PUT /api/ausencias/31")).toHaveLength(0);
    });

    it("un 409 dice el mensaje de la API y ofrece volver a cargar", async () => {
      const { seccion, usuario, de } = await conFechas({
        "GET /api/ausencias/31/actividades": DE_DIEGO,
        "PUT /api/ausencias/31": CONFLICTO_VERSION,
      });
      await usuario.click(within(await lista(seccion, "Próximas y en curso")).getByRole("button", { name: `Acortar la ausencia de ${DIEGO.nombre}` }));
      const formulario = within(seccion).getByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` });
      await usuario.clear(within(formulario).getByLabelText("Hasta"));
      await usuario.type(within(formulario).getByLabelText("Hasta"), sumarDias(HOY, 2));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar fechas" }));
      const alerta = await within(formulario).findByRole("alert");
      expect(alerta).toHaveTextContent("Alguien más modificó esto");
      await usuario.click(within(alerta).getByRole("button", { name: "Volver a cargar" }));
      await waitFor(() => expect(de("GET /api/ausencias?equipo=1")).toHaveLength(2));
      expect(within(seccion).queryByRole("form", { name: `Acortar la ausencia de ${DIEGO.nombre}` })).not.toBeInTheDocument();
    });

    it("no se ofrece en solicitudes ni en las terminadas, rechazadas o canceladas", async () => {
      const { seccion } = await conFechas();
      const nombre = /^(Acortar la ausencia|Cambiar las fechas)/;
      expect(within(await lista(seccion, "Por revisar")).queryByRole("button", { name: nombre })).not.toBeInTheDocument();
      const anteriores = within(seccion).getByText("Anteriores").closest("details") as HTMLElement;
      expect(within(anteriores).getAllByRole("listitem")).toHaveLength(3);
      expect(within(anteriores).queryByRole("button", { name: nombre, hidden: true })).not.toBeInTheDocument();
      expect(within(await lista(seccion, "Próximas y en curso")).getAllByRole("button", { name: nombre })).toHaveLength(2);
    });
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
        "GET /api/administracion/avisos/estado": { estado: 200, cuerpo: { activos: false, ultima_pasada_en: null, alerta: null, dias: [] } },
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
