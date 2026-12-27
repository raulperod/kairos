import { fireEvent, screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetalleSerie, SerieEditada } from "../api/actividades";
import { aCargoDe, aCargoDeVarias, CONFLICTO, detalleSerie, FECHA, previa, serieDetalle, vistaHoy } from "../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { PERSONAS_ADMIN, PERSONAS_JEFE, YO_ADMIN, YO_JEFE } from "../pruebas/cuentas";

const PREVIA = previa(["2026-11-20"]);
const COMPRAS = { id: 21, equipo_id: 1, nombre: "Compras", color: "verde" };
const CONFLICTO_TEXTO = "Alguien más cambió esta actividad mientras la editabas y tus cambios no se guardaron. Se cargó lo más reciente y lo que escribiste sigue aquí: revisa y vuelve a guardar.";
const CONFLICTO_SIN_RECARGA = "Alguien más cambió esta actividad mientras la editabas y tus cambios no se guardaron. No se pudo cargar lo más reciente; lo que escribiste sigue aquí.";

const DETALLE = detalleSerie({
  serie: serieDetalle({ titulo: "Conciliar pagos", descripcion: "Con el banco", hora: "09:00", categoria: { id: 21, nombre: "Compras", color: "verde" } }),
  subtareas: [
    { id: 40, titulo: "Descargar", orden: 1 },
    { id: 41, titulo: "Cruzar", orden: 2 },
  ],
});

const editada = (parcial: Partial<SerieEditada> = {}): Simulada => ({ estado: 200, cuerpo: { ...DETALLE.serie, subtareas: [], ...parcial } });

function abrir(ruta = "/actividad/1/editar", rutas: Parameters<typeof simularApi>[0] = {}, detalle: DetalleSerie | Manejador[] = DETALLE) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO },
    "GET /api/series/1": Array.isArray(detalle) ? detalle : { estado: 200, cuerpo: detalle },
    "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS] },
    "POST /api/series/vista-previa": PREVIA,
    ...rutas,
  });
  return { ...api, ...renderizarApp(ruta) };
}

/** Primer paso: elige qué se cambia y continúa. */
async function elegir(usuario: UserEvent, modo: "Toda la actividad" | "Desde una fecha en adelante") {
  await usuario.click(await screen.findByRole("radio", { name: modo }));
  await usuario.click(screen.getByRole("button", { name: "Continuar" }));
}

const enviados = (llamadas: { metodo: string; ruta: string; cuerpo: unknown }[], metodo: string) => llamadas.filter((l) => l.metodo === metodo).map((l) => l.cuerpo);
const corte = (llamadas: { ruta: string; cuerpo: unknown }[]) => llamadas.filter((l) => l.ruta === "/api/series/1/cortar").map((l) => l.cuerpo);

describe("EditarActividad", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("primero pregunta qué se cambia, sin ninguna opción elegida; «Continuar» sin elegir lo pide", async () => {
    const { usuario } = abrir();
    const grupo = await screen.findByRole("group", { name: "¿Qué quieres cambiar?" });
    expect(screen.getByRole("heading", { level: 1, name: "Editar actividad" })).toBeInTheDocument();
    expect(within(grupo).getByRole("radio", { name: "Toda la actividad" })).not.toBeChecked();
    expect(within(grupo).getByRole("radio", { name: "Desde una fecha en adelante" })).not.toBeChecked();
    expect(screen.queryByLabelText("Título")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    expect(grupo).toHaveAccessibleDescription("Elige qué quieres cambiar.");
    expect(within(grupo).getByRole("radio", { name: "Toda la actividad" })).toHaveFocus();
  });

  it("«Toda la actividad» muestra título, descripción, categoría, prioridad y subtareas; ni responsable ni regla", async () => {
    const { usuario } = abrir();
    await elegir(usuario, "Toda la actividad");
    expect(screen.getByLabelText("Título")).toHaveValue("Conciliar pagos");
    expect(screen.getByRole("group", { name: "Subtareas" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Se repite")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Toda la actividad" })).not.toBeInTheDocument();
    expect(screen.getByText("Al quitar una subtarea se pierden sus marcas de hecha.")).toBeInTheDocument();
  });

  it("«Toda la actividad» envía PATCH solo con lo cambiado y vuelve al detalle", async () => {
    const { usuario, llamadas } = abrir("/actividad/1/editar", { "PATCH /api/series/1": editada({ titulo: "Conciliar cobros" }) });
    await elegir(usuario, "Toda la actividad");
    const titulo = screen.getByLabelText("Título");
    await usuario.clear(titulo);
    await usuario.type(titulo, "Conciliar cobros");
    await usuario.click(screen.getByRole("button", { name: "Quitar Descargar" }));
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(enviados(llamadas, "PATCH")).toHaveLength(1));
    expect(enviados(llamadas, "PATCH")[0]).toStrictEqual({ titulo: "Conciliar cobros", subtareas: [{ id: 41, titulo: "Cruzar" }] });
    await vi.waitFor(() => expect(rutaActual()).toBe("/actividad/1"));
  });

  it("sin cambios no envía nada y lo dice como aviso informativo, no como error", async () => {
    const { usuario, llamadas } = abrir();
    await elegir(usuario, "Toda la actividad");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("No hay cambios que guardar.", { selector: ".nota span" })).toBeInTheDocument();
    expect(screen.getByText("No hay cambios que guardar.", { selector: "[role=status]" })).toBeInTheDocument();
    // Junto a los botones, donde se ve al pulsar «Guardar».
    expect(screen.getByText("No hay cambios que guardar.", { selector: ".nota span" }).closest(".formulario__acciones")).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(enviados(llamadas, "PATCH")).toHaveLength(0);
  });

  it("«Desde una fecha» en el primer paso pide la fecha (hoy por defecto) y luego muestra la regla con su vista previa", async () => {
    const { usuario } = abrir();
    await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
    expect(screen.getByLabelText("Desde")).toHaveValue(FECHA);
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    expect(screen.getByLabelText("Desde")).toHaveValue(FECHA);
    expect(screen.getByLabelText("Se repite")).toBeInTheDocument();
    expect(screen.queryByLabelText("Título")).not.toBeInTheDocument();
    expect(await screen.findByText("Próximas fechas")).toBeInTheDocument();
  });

  it("?desde= (el menú de las filas) muestra primero la pregunta sin modo elegido; al elegir «Desde una fecha» propone esa fecha", async () => {
    const { usuario } = abrir("/actividad/1/editar?desde=2026-11-20");
    const grupo = await screen.findByRole("group", { name: "¿Qué quieres cambiar?" });
    expect(within(grupo).getByRole("radio", { name: "Toda la actividad" })).not.toBeChecked();
    expect(within(grupo).getByRole("radio", { name: "Desde una fecha en adelante" })).not.toBeChecked();
    expect(screen.queryByLabelText("Hora (opcional)")).not.toBeInTheDocument();
    await usuario.click(within(grupo).getByRole("radio", { name: "Desde una fecha en adelante" }));
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-20");
    await usuario.click(screen.getByRole("button", { name: "Continuar" }));
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-20");
    expect(screen.getByLabelText("Hora (opcional)")).toHaveValue("09:00");
    expect(screen.queryByLabelText("Título")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Fecha de inicio")).not.toBeInTheDocument();
  });

  it("«Desde una fecha» envía POST …/cortar con desde y lo cambiado, y navega al detalle de la serie nueva", async () => {
    const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...DETALLE.serie, id: 8, subtareas: [] } } });
    await elegir(usuario, "Desde una fecha en adelante");
    fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", hora: "10:30" });
    await vi.waitFor(() => expect(rutaActual()).toBe("/actividad/8"));
  });

  it("una serie con plazo_dias: 3 abre con 3 en «Días para terminarla»; cambiarlo lo manda en el corte", async () => {
    const semanal = detalleSerie({ serie: serieDetalle({ ...DETALLE.serie, regla_tipo: "semanal", regla_dias_semana: 1, plazo_dias: 3 }) });
    const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...semanal.serie, id: 8, subtareas: [] } } }, semanal);
    await elegir(usuario, "Desde una fecha en adelante");
    const dias = await screen.findByLabelText("Días para terminarla (opcional)");
    expect(dias).toHaveValue(3);
    await usuario.clear(dias);
    await usuario.type(dias, "5");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", plazo_dias: 5 });
  });

  it("una de una sola vez con plazo abre con su fecha límite", async () => {
    const unica = detalleSerie({ serie: serieDetalle({ ...DETALLE.serie, regla_tipo: "unica", regla_intervalo: null, plazo_dias: 3 }) });
    const { usuario } = abrir("/actividad/1/editar", {}, unica);
    await elegir(usuario, "Desde una fecha en adelante");
    expect(await screen.findByLabelText("Fecha límite (opcional)")).toHaveValue("2026-11-12");
  });

  it("un corte que responde 200 (desde era su inicio) vuelve al detalle de la misma serie", async () => {
    const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-10", { "POST /api/series/1/cortar": { estado: 200, cuerpo: { ...DETALLE.serie, subtareas: [] } } });
    await elegir(usuario, "Desde una fecha en adelante");
    fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    await vi.waitFor(() => expect(rutaActual()).toBe("/actividad/1"));
    expect(await screen.findAllByText("Cambios guardados")).not.toHaveLength(0);
  });

  it("el paso de elegir dice que «Desde una fecha» cambia quién la lleva", async () => {
    abrir();
    expect(await screen.findByText("Quién la lleva, regla, hora, duración y arrastre. Lo anterior a esa fecha queda como estaba.")).toBeInTheDocument();
  });

  it("el administrador pasa la actividad a otro equipo en el corte: manda a_cargo y no toca la categoría", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
      "GET /api/personas": PERSONAS_ADMIN,
      "GET /api/series/1": { estado: 200, cuerpo: DETALLE },
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS] },
      "GET /api/categorias?equipo=5": { estado: 200, cuerpo: [] },
      "POST /api/series/vista-previa": PREVIA,
      "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...DETALLE.serie, id: 8, a_cargo: aCargoDe(11, "Paola Encinas"), categoria: null, subtareas: [] } },
    });
    const { usuario } = renderizarApp("/actividad/1/editar?desde=2026-11-20");
    await elegir(usuario, "Desde una fecha en adelante");
    expect(await screen.findByRole("checkbox", { name: "Ana López" })).toBeChecked();
    await usuario.selectOptions(screen.getByLabelText("Equipo"), "Equipo Sistemas");
    await usuario.click(screen.getByRole("checkbox", { name: "Paola Encinas" }));
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", a_cargo: { personas: [11] } });
  });

  it("la jefa suma a alguien: la nota dice desde cuándo, cómo queda lo anterior y a quién se avisa; el corte lleva la lista", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
    const compartida = detalleSerie({ serie: serieDetalle({ titulo: "Conciliar pagos", creador_id: YO_JEFE.id, a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 9, nombre: "Diego Robles" }) }) });
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/personas": PERSONAS_JEFE,
      "GET /api/series/1": { estado: 200, cuerpo: compartida },
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS] },
      "POST /api/series/vista-previa": PREVIA,
      "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...compartida.serie, id: 8, subtareas: [] } },
    });
    const { usuario } = renderizarApp("/actividad/1/editar?desde=2026-11-20");
    await elegir(usuario, "Desde una fecha en adelante");
    expect(await screen.findByRole("checkbox", { name: "Ana López" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Diego Robles" })).toBeChecked();
    expect(screen.queryByText(/le llega un aviso/)).not.toBeInTheDocument();
    // La región viva ya está montada (vacía) antes de que aparezca la nota: así se anuncia.
    const vivo = screen.getByTestId("nota-corte-vivo");
    expect(vivo).toHaveAttribute("aria-live", "polite");
    expect(vivo).toBeEmptyDOMElement();
    await usuario.click(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` }));
    expect(screen.getByTestId("nota-corte-vivo")).toBe(vivo);
    expect(vivo).toContainElement(screen.getByText(/le llega un aviso|Nadie recibe aviso/).closest(".nota") as HTMLElement);
    expect(screen.getByText(/le llega un aviso|Nadie recibe aviso/).closest(".nota")).toHaveTextContent(
      "Desde el vie 20 nov la llevan tú, Ana y Diego. Hasta el jue 19 nov queda como estaba: Ana y Diego. Nadie recibe aviso.",
    );
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", a_cargo: { personas: [YO_JEFE.id, 7, 9] } });
  });

  it("quien ya no está en el equipo (desactivado o movido) sigue marcado aparte, se puede quitar y no se vuelve a ofrecer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
    // Rosa (30) no viene en las personas de la jefa: se fue del equipo o la desactivaron.
    const compartida = detalleSerie({
      serie: serieDetalle({ titulo: "Conciliar pagos", creador_id: YO_JEFE.id, a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 30, nombre: "Rosa Díaz" }) }),
    });
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/personas": PERSONAS_JEFE,
      "GET /api/series/1": { estado: 200, cuerpo: compartida },
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS] },
      "POST /api/series/vista-previa": PREVIA,
      "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...compartida.serie, id: 8, subtareas: [] } },
    });
    const { usuario } = renderizarApp("/actividad/1/editar?desde=2026-11-20");
    await elegir(usuario, "Desde una fecha en adelante");
    const rosa = await screen.findByRole("checkbox", { name: "Rosa Díaz (ya no está en el equipo)" });
    expect(rosa).toBeChecked();
    // Se ve y se cuenta: lo marcado es lo que se ve.
    const lista = screen.getByRole("group", { name: /^Personas de/ });
    expect(within(lista).getByRole("status")).toHaveTextContent("2 elegidas");
    await usuario.click(rosa);
    // Al quitarla desaparece (no es una opción nueva) y el foco no se pierde.
    expect(screen.queryByRole("checkbox", { name: /Rosa Díaz/ })).not.toBeInTheDocument();
    expect(within(lista).getByRole("status")).toHaveTextContent("1 elegida");
    await vi.waitFor(() => expect(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` })).toHaveFocus());
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
    expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", a_cargo: { personas: [7] } });
  });

  it("el error de fechas ya resueltas aparece junto a la fecha, con las fechas en la forma corta", async () => {
    const mensaje = "Desde el 2026-11-17 ya hay fechas resueltas. La primera fecha posible es el 2026-11-24.";
    const { usuario } = abrir("/actividad/1/editar?desde=2026-11-17", { "POST /api/series/1/cortar": validacion(mensaje, "desde") });
    await elegir(usuario, "Desde una fecha en adelante");
    fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    const desde = screen.getByLabelText("Desde");
    await vi.waitFor(() => expect(desde).toHaveAttribute("aria-invalid", "true"));
    expect(desde).toHaveAccessibleDescription(expect.stringContaining("Desde el mar 17 nov ya hay fechas resueltas. La primera fecha posible es el mar 24 nov."));
    expect(desde).toHaveFocus();
    // Lo escrito sigue ahí para corregir la fecha y volver a guardar.
    expect(screen.getByLabelText("Hora (opcional)")).toHaveValue("10:30");
  });

  it("un 409 al editar avisa una vez (se puede cerrar), carga lo más reciente y sigue en el mismo modo", async () => {
    const reciente = detalleSerie({ ...DETALLE, serie: { ...DETALLE.serie, titulo: "Conciliar pagos y cobros" } });
    const { usuario } = abrir("/actividad/1/editar", { "PATCH /api/series/1": CONFLICTO }, [
      { estado: 200, cuerpo: DETALLE },
      { estado: 200, cuerpo: reciente },
    ]);
    await elegir(usuario, "Toda la actividad");
    await usuario.type(screen.getByLabelText("Descripción (opcional)"), " y la caja");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    const aviso = await screen.findByText(CONFLICTO_TEXTO, { selector: ".alerta__titulo" });
    expect(screen.getByText(CONFLICTO_TEXTO, { selector: "[role=status]" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Título")).toHaveValue("Conciliar pagos y cobros");
    // Lo escrito no se pierde, y se dice qué cambió la otra persona.
    expect(screen.getByLabelText("Descripción (opcional)")).toHaveValue("Con el banco y la caja");
    expect(screen.getByText("Mientras tanto cambiaron el título.")).toBeInTheDocument();
    // El foco va al aviso (no se queda en body).
    await vi.waitFor(() => expect(aviso.closest(".editar__conflicto")).toHaveFocus());
    await usuario.click(screen.getByRole("button", { name: "Cerrar aviso" }));
    expect(screen.queryByText(CONFLICTO_TEXTO, { selector: ".alerta__titulo" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Título")).toBeInTheDocument();
  });

  it("un 409 en el corte conserva el modo y la fecha elegida", async () => {
    const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "POST /api/series/1/cortar": CONFLICTO });
    await elegir(usuario, "Desde una fecha en adelante");
    fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText(CONFLICTO_TEXTO, { selector: ".alerta__titulo" })).toBeInTheDocument();
    await vi.waitFor(() => expect(llamadas.filter((l) => l.ruta === "/api/series/1")).toHaveLength(2));
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-20");
    expect(screen.getByLabelText("Se repite")).toBeInTheDocument();
  });

  it("un 409 cuya recarga falla no dice que se cargó lo más reciente, y el foco va al aviso", async () => {
    const { usuario } = abrir("/actividad/1/editar", { "PATCH /api/series/1": CONFLICTO }, [
      { estado: 200, cuerpo: DETALLE },
      { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } },
    ]);
    await elegir(usuario, "Toda la actividad");
    await usuario.type(screen.getByLabelText("Descripción (opcional)"), " y la caja");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    const aviso = await screen.findByText(CONFLICTO_SIN_RECARGA, { selector: ".alerta__titulo" });
    expect(screen.queryByText(CONFLICTO_TEXTO)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Descripción (opcional)")).toHaveValue("Con el banco y la caja");
    expect(screen.getByRole("button", { name: "Volver a cargar" })).toBeInTheDocument();
    expect(screen.getByText(CONFLICTO_SIN_RECARGA, { selector: "[role=status]" })).toBeInTheDocument();
    // Se anuncia una sola vez: el aviso visible no es además una alerta.
    expect(aviso.closest("[role=alert]")).toBeNull();
    await vi.waitFor(() => expect(aviso.closest(".editar__conflicto")).toHaveFocus());
  });

  it("con una categoría que ya no es del equipo del responsable, la muestra «(de otro equipo)» y guardar otro cambio no la envía", async () => {
    const deOtro = detalleSerie({ ...DETALLE, serie: { ...DETALLE.serie, categoria: { id: 33, nombre: "Viajes", color: "azul" } } });
    const { usuario, llamadas } = abrir("/actividad/1/editar", { "PATCH /api/series/1": editada({ titulo: "Conciliar cobros" }) }, deOtro);
    await elegir(usuario, "Toda la actividad");
    const categoria = screen.getByLabelText("Categoría");
    await within(categoria).findByRole("option", { name: "Compras" });
    expect(categoria).toHaveDisplayValue("Viajes (de otro equipo)");
    const titulo = screen.getByLabelText("Título");
    await usuario.clear(titulo);
    await usuario.type(titulo, "Conciliar cobros");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(enviados(llamadas, "PATCH")).toHaveLength(1));
    expect(enviados(llamadas, "PATCH")[0]).toStrictEqual({ titulo: "Conciliar cobros" });
  });

  it("con una categoría de otro equipo, elegir «Sin categoría» sí la quita", async () => {
    const deOtro = detalleSerie({ ...DETALLE, serie: { ...DETALLE.serie, categoria: { id: 33, nombre: "Viajes", color: "azul" } } });
    const { usuario, llamadas } = abrir("/actividad/1/editar", { "PATCH /api/series/1": editada({ categoria: null }) }, deOtro);
    await elegir(usuario, "Toda la actividad");
    const categoria = screen.getByLabelText("Categoría");
    await within(categoria).findByRole("option", { name: "Compras" });
    await usuario.selectOptions(categoria, "Sin categoría");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(enviados(llamadas, "PATCH")).toHaveLength(1));
    expect(enviados(llamadas, "PATCH")[0]).toStrictEqual({ categoria_id: null });
  });

  describe("«Cambiar» el modo", () => {
    it("sin cambios vuelve directo al primer paso", async () => {
      const { usuario } = abrir();
      await elegir(usuario, "Toda la actividad");
      await usuario.click(screen.getByRole("button", { name: "Cambiar" }));
      expect(screen.getByRole("group", { name: "¿Qué quieres cambiar?" })).toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("con cambios avisa antes de descartarlos; cancelar los conserva", async () => {
      const { usuario } = abrir("/actividad/1/editar?desde=2026-11-20");
      await elegir(usuario, "Desde una fecha en adelante");
      fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
      const cambiar = screen.getByRole("button", { name: "Cambiar" });
      await usuario.click(cambiar);
      const cuadro = screen.getByRole("alertdialog", { name: "¿Descartar los cambios?" });
      expect(within(cuadro).getByRole("button", { name: "Seguir aquí" })).toHaveFocus();
      await usuario.click(within(cuadro).getByRole("button", { name: "Seguir aquí" }));
      expect(screen.getByLabelText("Hora (opcional)")).toHaveValue("10:30");
      expect(cambiar).toHaveFocus();
    });

    it("tras «No hay cambios que guardar», lo que se capture después sigue protegido", async () => {
      const { usuario } = abrir("/actividad/1/editar", { "GET /api/hoy": vistaHoy() });
      await elegir(usuario, "Toda la actividad");
      await usuario.click(await screen.findByRole("button", { name: "Guardar cambios" }));
      expect(await screen.findByText("No hay cambios que guardar.", { selector: ".nota span" })).toBeInTheDocument();
      await usuario.type(screen.getByLabelText("Título"), " y cobros");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      expect(screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" })).toBeInTheDocument();
      expect(rutaActual()).toBe("/actividad/1/editar");
    });

    it("cambiar solo «Se repite» también se protege", async () => {
      const { usuario } = abrir("/actividad/1/editar?desde=2026-11-20", { "GET /api/hoy": vistaHoy() });
      await elegir(usuario, "Desde una fecha en adelante");
      await usuario.selectOptions(await screen.findByLabelText("Se repite"), "semanal");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      expect(screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" })).toBeInTheDocument();
    });

    it("con cambios, salir por la barra pregunta; «Salir sin guardar» sale", async () => {
      const { usuario } = abrir("/actividad/1/editar", { "GET /api/hoy": vistaHoy() });
      await elegir(usuario, "Toda la actividad");
      await usuario.type(await screen.findByLabelText("Título"), " y cobros");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      const cuadro = screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" });
      expect(rutaActual()).toBe("/actividad/1/editar");
      await usuario.click(within(cuadro).getByRole("button", { name: "Salir sin guardar" }));
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
    });

    it("lo descartado en un modo no se cuela en el otro: solo se envía lo del modo que se guarda", async () => {
      const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "PATCH /api/series/1": editada({ titulo: "Conciliar cobros" }) });
      await elegir(usuario, "Desde una fecha en adelante");
      fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
      await usuario.click(screen.getByRole("button", { name: "Cambiar" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Descartar cambios" }));
      await elegir(usuario, "Toda la actividad");
      const titulo = screen.getByLabelText("Título");
      await usuario.clear(titulo);
      await usuario.type(titulo, "Conciliar cobros");
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(enviados(llamadas, "PATCH")).toHaveLength(1));
      expect(enviados(llamadas, "PATCH")[0]).toStrictEqual({ titulo: "Conciliar cobros" });
      expect(corte(llamadas)).toHaveLength(0);
    });
  });

  it("valida solo lo que el modo muestra: un título vacío no impide guardar el corte", async () => {
    const sinTitulo = detalleSerie({ ...DETALLE, serie: { ...DETALLE.serie, titulo: "" } });
    const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...DETALLE.serie, id: 8, subtareas: [] } } }, sinTitulo);
    await elegir(usuario, "Desde una fecha en adelante");
    fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
  });

  it("si se llegó con una fecha, «Volver al detalle» y el guardado vuelven a esa fecha", async () => {
    const { usuario, llamadas } = abrir(`/actividad/1?fecha=${FECHA}`, {
      [`GET /api/series/1?fecha=${FECHA}`]: { estado: 200, cuerpo: DETALLE },
      "PATCH /api/series/1": editada({ titulo: "Conciliar cobros" }),
    });
    await usuario.click(await screen.findByRole("link", { name: "Editar" }));
    expect(await screen.findByRole("link", { name: "Volver al detalle" })).toHaveAttribute("href", `/actividad/1?fecha=${FECHA}`);
    await elegir(usuario, "Toda la actividad");
    const titulo = screen.getByLabelText("Título");
    await usuario.clear(titulo);
    await usuario.type(titulo, "Conciliar cobros");
    await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await vi.waitFor(() => expect(rutaActual()).toBe("/actividad/1"));
    await vi.waitFor(() => expect(llamadas.filter((l) => l.ruta === `/api/series/1?fecha=${FECHA}`)).toHaveLength(2));
  });

  it("mientras carga lo muestra en pantalla; si falla ofrece reintentar y volver", async () => {
    const pendiente = diferida<Simulada>();
    abrir("/actividad/1/editar", {}, [() => pendiente.promesa]);
    const cargando = await screen.findByText("Cargando la actividad…");
    expect(cargando).not.toHaveClass("solo-lector");
    pendiente.resolver({ estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } });
    expect(await screen.findByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver al detalle" })).toHaveAttribute("href", "/actividad/1");
  });

  it("una actividad de una sola vez fija «Desde» en su fecha", async () => {
    const { usuario } = abrir("/actividad/1/editar?desde=2026-11-20", {}, detalleSerie({ serie: serieDetalle({ regla_tipo: "unica", regla_intervalo: null, fecha_inicio: "2026-11-12" }) }));
    await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
    const desde = screen.getByLabelText("Desde");
    expect(desde).toHaveValue("2026-11-12");
    expect(desde).toHaveAttribute("readonly");
  });

  it("sin permiso para editar no muestra el formulario", async () => {
    abrir("/actividad/1/editar", {}, detalleSerie({ permisos: { editar: false, resolver: true, borrar_definitivo: false } }));
    expect(await screen.findByText("No puedes editar esta actividad.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar cambios" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continuar" })).not.toBeInTheDocument();
  });

  describe("días hábiles y festivos", () => {
    const creada = (parcial: Partial<SerieEditada>): Simulada => ({ estado: 201, cuerpo: { ...DETALLE.serie, id: 8, subtareas: [], ...parcial } });
    /** Cada día 15, termina el 15 de noviembre (domingo): la última toca el lunes 16. */
    const MENSUAL = detalleSerie({ serie: serieDetalle({ titulo: "Conciliar pagos", regla_tipo: "mensual_dia", regla_dia_mes: 15, fecha_inicio: "2026-09-15", fecha_fin: "2026-11-15" }) });

    it("cambiar solo «Si cae en festivo» manda el corte con la regla completa", async () => {
      const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-20", { "POST /api/series/1/cortar": creada({}) });
      await elegir(usuario, "Desde una fecha en adelante");
      await usuario.selectOptions(await screen.findByLabelText("Si cae en festivo"), "Se hace ese día");
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
      expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-20", regla_tipo: "diaria", regla_intervalo: 1, si_no_habil: "igual" });
    });

    it("«Desde» admite el día al que se movió la última fecha, y la vista previa y el guardado no lo toman como fin anterior al inicio", async () => {
      const { usuario, llamadas } = abrir("/actividad/1/editar?desde=2026-11-16", { "POST /api/series/1/cortar": creada({ fecha_inicio: "2026-11-15" }) }, MENSUAL);
      await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
      expect(screen.getByLabelText("Desde")).toHaveAttribute("max", "2026-12-16");
      await usuario.click(screen.getByRole("button", { name: "Continuar" }));
      const previas = () => llamadas.filter((l) => l.ruta === "/api/series/vista-previa").map((l) => l.cuerpo);
      await vi.waitFor(() => expect(previas()).toHaveLength(1));
      expect(previas()[0]).toStrictEqual({ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15, fecha_inicio: "2026-11-15", fecha_fin: "2026-11-15" });
      fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
      expect(corte(llamadas)[0]).toStrictEqual({ desde: "2026-11-16", hora: "10:30" });
    });

    it("sin fechas que se muevan, «Desde» no pasa del fin", async () => {
      const { usuario } = abrir("/actividad/1/editar", {}, detalleSerie({ serie: serieDetalle({ fecha_fin: "2026-11-30" }) }));
      await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
      expect(screen.getByLabelText("Desde")).toHaveAttribute("max", "2026-11-30");
    });

    it.each([
      // La fecha del detalle (original 15, toca 16) se queda en la serie nueva: empieza el 15.
      ["2026-11-15", "/api/series/8?fecha=2026-11-15"],
      // La nueva empieza después de esa fecha: se quedó en la anterior.
      ["2026-12-15", "/api/series/8"],
    ])("tras cortar desde el 16 con la nueva iniciando el %s, pide %s", async (inicioNueva, ruta) => {
      const FECHADA = "/api/series/1?fecha=2026-11-15";
      const { usuario, llamadas } = abrir(
        "/actividad/1?fecha=2026-11-15",
        {
          [`GET ${FECHADA}`]: { estado: 200, cuerpo: MENSUAL },
          "POST /api/series/1/cortar": creada({ fecha_inicio: inicioNueva }),
        },
        MENSUAL,
      );
      await usuario.click(await screen.findByRole("link", { name: "Editar" }));
      await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
      fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-16" } });
      await usuario.click(screen.getByRole("button", { name: "Continuar" }));
      fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "10:30" } });
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(llamadas.filter((l) => l.ruta.startsWith("/api/series/8")).map((l) => l.ruta)).toEqual([ruta]));
    });
  });

  describe("la vista previa al cortar junto a una fecha movida", () => {
    // Cada día 15 con «siguiente»; hoy lun 17 may 2027 toca la del sáb 15.
    const serie = serieDetalle({ titulo: "Conciliar pagos", creador_id: YO_JEFE.id, regla_tipo: "mensual_dia", regla_dia_mes: 15, fecha_inicio: "2027-01-15" });
    const movida = detalleSerie({
      serie,
      proximas: ["2027-05-17", "2027-06-15"],
      proximas_detalle: [
        { fecha: "2027-05-17", original: "2027-05-15", movida_por: "sábado" },
        { fecha: "2027-06-15", original: "2027-06-15", movida_por: null },
      ],
    });

    async function abrirCorte(detalle = movida, dia = 17) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2027, 4, dia, 9, 30));
      const api = simularApi({
        "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
        "GET /api/personas": PERSONAS_JEFE,
        "GET /api/series/1": { estado: 200, cuerpo: detalle },
        "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS] },
        "POST /api/series/vista-previa": PREVIA,
        "POST /api/series/1/cortar": { estado: 201, cuerpo: { ...serie, id: 8, subtareas: [] } },
      });
      const app = renderizarApp("/actividad/1/editar?desde=2027-05-17");
      await elegir(app.usuario, "Desde una fecha en adelante");
      await app.usuario.click(await screen.findByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` }));
      const inicios = () => api.llamadas.filter((l) => l.ruta === "/api/series/vista-previa").map((l) => (l.cuerpo as { fecha_inicio: string }).fecha_inicio);
      return { ...api, ...app, inicios };
    }

    it("sin cambiar la regla empieza en la original de la movida, y se guarda con la fecha elegida", async () => {
      const { usuario, llamadas, inicios } = await abrirCorte();
      await vi.waitFor(() => expect(inicios()).toEqual(["2027-05-15"]));
      expect(screen.getByLabelText("Desde")).toHaveValue("2027-05-17");
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
      expect(corte(llamadas)[0]).toMatchObject({ desde: "2027-05-17" });
    });

    it("viernes y sábado: no empieza en el viernes festivo si el sábado, posterior a él, se queda antes del corte", async () => {
      const semanal = serieDetalle({ titulo: "Cerrar caja", creador_id: YO_JEFE.id, regla_tipo: "semanal", regla_dias_semana: 48, si_no_habil: "siguiente", fecha_inicio: "2027-01-01" });
      // Hoy lun 10 may; el vie 14 es festivo y pasa al lun 17, que es donde se corta.
      const detalle = detalleSerie({
        serie: semanal,
        proximas: ["2027-05-15", "2027-05-17", "2027-05-21"],
        proximas_detalle: [
          { fecha: "2027-05-15", original: "2027-05-15", movida_por: null },
          { fecha: "2027-05-17", original: "2027-05-14", movida_por: "Día de prueba" },
          { fecha: "2027-05-21", original: "2027-05-21", movida_por: null },
        ],
      });
      const { inicios } = await abrirCorte(detalle, 10);
      await vi.waitFor(() => expect(inicios()).toEqual(["2027-05-17"]));
    });

    it("al cambiar además la repetición vuelve a la fecha elegida", async () => {
      const { usuario, llamadas, inicios } = await abrirCorte();
      await vi.waitFor(() => expect(inicios()).toEqual(["2027-05-15"]));
      fireEvent.change(screen.getByLabelText("Repetir cada"), { target: { value: "2" } });
      await vi.waitFor(() => expect(inicios()).toEqual(["2027-05-15", "2027-05-17"]));
      await usuario.click(screen.getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(corte(llamadas)).toHaveLength(1));
      expect(corte(llamadas)[0]).toMatchObject({ desde: "2027-05-17", regla_intervalo: 2 });
    });
  });

  describe("máximo de «Desde» cuando se sabe cuál es la última fecha", () => {
    const serie = serieDetalle({ regla_tipo: "mensual_dia", regla_dia_mes: 15, fecha_inicio: "2026-09-15", fecha_fin: "2026-11-15" });
    it.each([
      // La última de la regla cae en el fin y no se movió.
      ["2026-11-15", "2026-11-15"],
      // Se movió: hasta el día en que toca.
      ["2026-11-16", "2026-11-16"],
      // Se adelantó: el fin de la regla se sigue pudiendo elegir (la API lo acepta).
      ["2026-11-14", "2026-11-15"],
    ])("si la última toca el %s, el máximo es %s", async (toca, maximo) => {
      const detalle = detalleSerie({ serie, proximas: [toca], proximas_detalle: [{ fecha: toca, original: "2026-11-15", movida_por: null }] });
      const { usuario } = abrir("/actividad/1/editar", {}, detalle);
      await usuario.click(await screen.findByRole("radio", { name: "Desde una fecha en adelante" }));
      expect(screen.getByLabelText("Desde")).toHaveAttribute("max", maximo);
    });
  });
});
