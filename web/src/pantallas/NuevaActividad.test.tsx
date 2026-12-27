import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { item, previa, SERIE_CREADA, vistaHoy } from "../pruebas/actividades";
import { diferida, type Simulada, simularApi, validacion, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { ANA, DIEGO, LAURA, PAOLA, PERSONAS_ADMIN, PERSONAS_JEFE, YO_ADMIN, YO_JEFE } from "../pruebas/cuentas";

const YO_OK: Simulada = { estado: 200, cuerpo: YO };
const PREVIA = previa(["2026-11-10"]);
const CREAR = "POST /api/series";
const COMPRAS = { id: 21, equipo_id: 1, nombre: "Compras", color: "verde" };
const FINANZAS = { id: 22, equipo_id: 1, nombre: "Finanzas", color: "azul" };
const CATEGORIAS_EQUIPO_1: Simulada = { estado: 200, cuerpo: [COMPRAS, FINANZAS] };

/** Abre el formulario directamente, con el reloj del navegador en el 10 de noviembre (local). */
function abrir(rutas: Parameters<typeof simularApi>[0] = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({ "GET /api/yo": YO_OK, "POST /api/series/vista-previa": PREVIA, "GET /api/categorias?equipo=1": CATEGORIAS_EQUIPO_1, ...rutas });
  return { ...api, ...renderizarApp("/nueva") };
}

const cuerpos = (llamadas: { metodo: string; ruta: string; cuerpo: unknown }[]) =>
  llamadas.filter((l) => `${l.metodo} ${l.ruta}` === CREAR).map((l) => l.cuerpo);

const guardar = () => screen.getByRole("button", { name: "Guardar actividad" });
const arrastre = () => screen.getByRole("checkbox", { name: "Si se atrasa, que siga en Hoy hasta resolverla" });

describe("NuevaActividad", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lleva el aviso de datos sensibles", async () => {
    abrir();
    expect(await screen.findByText("Lo verá tu jefe de equipo y queda en el historial: no captures datos sensibles.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Nueva actividad" })).toBeInTheDocument();
  });

  it("cuerpo mínimo: solo título, regla única y fecha (la del navegador si la API aún no la dijo)", async () => {
    const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
    await usuario.type(await screen.findByLabelText("Título"), "  Revisar correo  ");
    await usuario.click(guardar());
    await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
    expect(cuerpos(llamadas)[0]).toStrictEqual({ titulo: "Revisar correo", prioridad: "media", regla_tipo: "unica", fecha_inicio: "2026-11-10" });
  });

  it("la fecha de inicio por defecto es la de la API si ya se conoce", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": YO_OK, "GET /api/hoy": vistaHoy([item()], [], "2026-11-12"), "POST /api/series/vista-previa": PREVIA });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("heading", { level: 1, name: "Jueves 12 de noviembre" });
    await usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
    expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-12");
    // La vista previa también parte de esa fecha (y no se pidió otra vez "Hoy" para saberla).
    await vi.waitFor(() => expect(llamadas.filter((l) => l.ruta === "/api/series/vista-previa")).toHaveLength(1));
    expect(llamadas.find((l) => l.ruta === "/api/series/vista-previa")?.cuerpo).toStrictEqual({ regla_tipo: "unica", fecha_inicio: "2026-11-12" });
    expect(llamadas.filter((l) => l.ruta === "/api/hoy")).toHaveLength(1);
  });

  it("si el navegador ya cruzó la medianoche, la fecha recordada se descarta y se usa la local (sin pedir Hoy)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 10, 23, 59));
    const { llamadas } = simularApi({ "GET /api/yo": YO_OK, "GET /api/hoy": [vistaHoy([item()], [], "2026-11-10"), "red"], "POST /api/series/vista-previa": PREVIA });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("heading", { level: 1, name: "Martes 10 de noviembre" });
    await usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
    expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-10");
    vi.setSystemTime(new Date(2026, 10, 11, 0, 1));
    await usuario.click(screen.getByRole("link", { name: "Hoy" }));
    // El encabezado del error usa la misma regla: ya es miércoles.
    expect(await screen.findByRole("heading", { level: 1, name: "Miércoles 11 de noviembre" })).toBeInTheDocument();
    await usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
    expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-11");
    expect(llamadas.filter((l) => l.ruta === "/api/hoy")).toHaveLength(2);
  });

  it("el encabezado del error usa la fecha del servidor si sigue vigente", async () => {
    simularApi({ "GET /api/yo": YO_OK, "GET /api/hoy": [vistaHoy([item()], [], "2026-11-12"), "red"], "POST /api/series/vista-previa": PREVIA });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("heading", { level: 1, name: "Jueves 12 de noviembre" });
    await usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
    await usuario.click(screen.getByRole("link", { name: "Hoy" }));
    expect(await screen.findByText("No se pudo cargar tu lista.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Jueves 12 de noviembre");
  });

  it("cuerpo completo, con los campos exactos del contrato", async () => {
    const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
    await usuario.type(await screen.findByLabelText("Título"), "Conciliar pagos");
    await usuario.type(screen.getByLabelText("Descripción (opcional)"), "Con el reporte del banco");
    fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "07:30" } });
    await usuario.type(screen.getByLabelText("Duración en minutos (opcional)"), "30");
    await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada semana");
    await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
    await usuario.click(screen.getByRole("checkbox", { name: "Jueves" }));
    await usuario.clear(screen.getByLabelText("Repetir cada"));
    await usuario.type(screen.getByLabelText("Repetir cada"), "2");
    fireEvent.change(screen.getByLabelText("Fecha de inicio"), { target: { value: "2026-11-02" } });
    fireEvent.change(screen.getByLabelText("Fecha de fin (opcional)"), { target: { value: "2027-06-30" } });
    await usuario.click(arrastre());
    await usuario.click(guardar());
    await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
    expect(cuerpos(llamadas)[0]).toStrictEqual({
      titulo: "Conciliar pagos",
      descripcion: "Con el reporte del banco",
      hora: "07:30",
      duracion_min: 30,
      prioridad: "media",
      regla_tipo: "semanal",
      regla_intervalo: 2,
      regla_dias_semana: 9,
      fecha_inicio: "2026-11-02",
      fecha_fin: "2027-06-30",
      arrastrar: false,
    });
  });

  it("los opcionales vacíos se omiten (descripción en blanco, sin hora)", async () => {
    const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
    await usuario.type(await screen.findByLabelText("Título"), "Archivar");
    await usuario.type(screen.getByLabelText("Descripción (opcional)"), "   ");
    await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada día");
    await usuario.click(guardar());
    await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
    expect(cuerpos(llamadas)[0]).toStrictEqual({ titulo: "Archivar", prioridad: "media", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-10" });
  });

  it("la duración solo aparece con hora; al borrar la hora se limpia", async () => {
    const { usuario } = abrir();
    await screen.findByLabelText("Título");
    expect(screen.queryByLabelText("Duración en minutos (opcional)")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "09:00" } });
    await usuario.type(screen.getByLabelText("Duración en minutos (opcional)"), "45");
    fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "" } });
    expect(screen.queryByLabelText("Duración en minutos (opcional)")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "09:00" } });
    expect(screen.getByLabelText("Duración en minutos (opcional)")).toHaveValue(null);
  });

  it("el arrastre toma el valor del tipo, salvo que se haya tocado a mano", async () => {
    const { usuario } = abrir();
    const tipo = await screen.findByLabelText("Se repite");
    expect(arrastre()).toBeChecked();
    await usuario.selectOptions(tipo, "Cada día");
    expect(arrastre()).not.toBeChecked();
    await usuario.selectOptions(tipo, "Cada semana");
    expect(arrastre()).toBeChecked();
    await usuario.click(arrastre());
    await usuario.selectOptions(tipo, "Cada año");
    expect(arrastre()).not.toBeChecked();
    await usuario.selectOptions(tipo, "Cada día");
    await usuario.click(arrastre());
    await usuario.selectOptions(tipo, "Cada mes, un día fijo");
    expect(arrastre()).toBeChecked();
  });

  describe("validación local (sin llamar)", () => {
    it("título vacío", async () => {
      const { usuario, llamadas } = abrir();
      await usuario.click(await screen.findByRole("button", { name: "Guardar actividad" }));
      expect(screen.getByLabelText("Título")).toHaveFocus();
      expect(screen.getByLabelText("Título")).toHaveAccessibleDescription(/El título es obligatorio/);
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("semanal sin días y fin anterior al inicio", async () => {
      const { usuario, llamadas } = abrir();
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada semana");
      fireEvent.change(screen.getByLabelText("Fecha de fin (opcional)"), { target: { value: "2026-11-01" } });
      await usuario.click(guardar());
      expect(screen.getByText("Elige al menos un día de la semana.")).toBeInTheDocument();
      expect(screen.getByLabelText("Fecha de fin (opcional)")).toHaveAccessibleDescription(/La fecha de fin no puede ser anterior a la de inicio\./);
      expect(screen.getByRole("checkbox", { name: "Lunes" })).toHaveFocus();
      expect(cuerpos(llamadas)).toHaveLength(0);
    });
  });

  describe("números que no sirven (sin llamar)", () => {
    it("«Repetir cada» vacío o no entero", async () => {
      const { usuario, llamadas } = abrir();
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada día");
      const intervalo = screen.getByLabelText("Repetir cada");
      await usuario.clear(intervalo);
      await usuario.click(guardar());
      expect(intervalo).toHaveFocus();
      expect(intervalo).toHaveAccessibleDescription(/Escribe un número entero mayor o igual a 1\./);
      await usuario.type(intervalo, "1.5");
      await usuario.click(guardar());
      expect(intervalo).toHaveAccessibleDescription(/Escribe un número entero mayor o igual a 1\./);
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("duración no entera, o con texto que el navegador no pudo leer", async () => {
      const { usuario, llamadas } = abrir();
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      fireEvent.change(screen.getByLabelText("Hora (opcional)"), { target: { value: "09:00" } });
      const duracion = screen.getByLabelText("Duración en minutos (opcional)");
      await usuario.type(duracion, "0");
      await usuario.click(guardar());
      expect(duracion).toHaveFocus();
      expect(duracion).toHaveAccessibleDescription(/La duración debe ser un número entero de minutos mayor o igual a 1\./);
      // "abc" en un campo numérico vacío: el navegador deja value="" con validity.badInput y
      // React no recibe ningún cambio (el valor no cambió). Se lee al enviar.
      await usuario.clear(duracion);
      Object.defineProperty(duracion, "validity", { configurable: true, value: { badInput: true } });
      await usuario.click(guardar());
      expect(duracion).toHaveAccessibleDescription(/La duración debe ser un número entero de minutos mayor o igual a 1\./);
      expect(cuerpos(llamadas)).toHaveLength(0);
    });
  });

  describe("plazo", () => {
    const SEMANAL_7: Simulada = previa(["2026-12-14", "2026-12-21"], { plazo_maximo: 7 });
    const UNICA_31: Simulada = previa(["2026-11-10"]);
    const dias = () => screen.getByLabelText("Días para terminarla (opcional)");

    it("con «Cada semana» se ve «Días para terminarla» con la ayuda del máximo, y las fechas con su plazo", async () => {
      const { usuario } = abrir({ "POST /api/series/vista-previa": SEMANAL_7 });
      await usuario.selectOptions(await screen.findByLabelText("Se repite"), "Cada semana");
      expect(screen.queryByLabelText("Fecha límite (opcional)")).not.toBeInTheDocument();
      await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
      expect(await screen.findByText(/Hasta 7 días\./)).toBeInTheDocument();
      expect(dias()).toHaveAccessibleDescription(/Hasta 7 días\./);
      const lista = screen.getByRole("list", { name: "Próximas fechas" });
      expect(within(lista).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["lun 14 dic 2026", "lun 21 dic 2026"]);
      await usuario.type(dias(), "3");
      expect(within(lista).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["lun 14 dic → mié 16 dic 2026", "lun 21 dic → mié 23 dic 2026"]);
    });

    it("«Una sola vez» muestra «Fecha límite (opcional)» y manda plazo_dias", async () => {
      const { usuario, llamadas } = abrir({ "POST /api/series/vista-previa": UNICA_31, [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Entregar el informe");
      expect(screen.queryByLabelText("Días para terminarla (opcional)")).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Fecha límite (opcional)"), { target: { value: "2026-11-12" } });
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toStrictEqual({ titulo: "Entregar el informe", prioridad: "media", regla_tipo: "unica", fecha_inicio: "2026-11-10", plazo_dias: 3 });
    });

    it("una fecha límite anterior al inicio no se envía y recibe el foco", async () => {
      const { usuario, llamadas } = abrir({ "POST /api/series/vista-previa": UNICA_31 });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      const limite = screen.getByLabelText("Fecha límite (opcional)");
      fireEvent.change(limite, { target: { value: "2026-11-09" } });
      await usuario.click(guardar());
      expect(limite).toHaveFocus();
      expect(limite).toHaveAccessibleDescription(/La fecha límite no puede ser anterior a la de inicio\./);
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("un plazo por encima del máximo no se envía: el error va junto al campo y recibe el foco", async () => {
      const { usuario, llamadas } = abrir({ "POST /api/series/vista-previa": SEMANAL_7 });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada semana");
      await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
      await screen.findByText(/Hasta 7 días\./);
      await usuario.type(dias(), "8");
      await usuario.click(guardar());
      expect(dias()).toHaveFocus();
      expect(dias()).toHaveAttribute("aria-invalid", "true");
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("días con texto que el navegador no pudo leer: no se guarda como 1, el error va junto al campo", async () => {
      const { usuario, llamadas } = abrir({ "POST /api/series/vista-previa": SEMANAL_7 });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada semana");
      await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
      await screen.findByText(/Hasta 7 días\./);
      // "3 días" en un campo numérico: el navegador deja value="" con validity.badInput. Se lee al enviar.
      Object.defineProperty(dias(), "validity", { configurable: true, value: { badInput: true } });
      await usuario.click(guardar());
      expect(dias()).toHaveFocus();
      expect(dias()).toHaveAccessibleDescription(/El plazo es de 1 a 31 días/);
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("422 en plazo_dias: el mensaje de la API va junto al campo y recibe el foco", async () => {
      const mensaje = "Hasta 7 días: la siguiente es el lunes 21";
      const { usuario } = abrir({ "POST /api/series/vista-previa": previa(["2026-12-14"]), [CREAR]: validacion(mensaje, "plazo_dias") });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada semana");
      await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
      await usuario.type(dias(), "9");
      await usuario.click(guardar());
      await vi.waitFor(() => expect(dias()).toHaveFocus());
      expect(dias()).toHaveAccessibleDescription(new RegExp(mensaje));
    });

    it("cambiar de regla conserva los días; al pasar a «Una sola vez» la fecha límite arranca vacía", async () => {
      const { usuario } = abrir({ "POST /api/series/vista-previa": SEMANAL_7 });
      const tipo = await screen.findByLabelText("Se repite");
      fireEvent.change(screen.getByLabelText("Fecha límite (opcional)"), { target: { value: "2026-11-12" } });
      await usuario.selectOptions(tipo, "Cada semana");
      await usuario.type(dias(), "3");
      await usuario.selectOptions(tipo, "Cada mes, un día fijo");
      expect(dias()).toHaveValue(3);
      await usuario.selectOptions(tipo, "Una sola vez");
      expect(screen.getByLabelText("Fecha límite (opcional)")).toHaveValue("");
    });
  });

  it("422 con campo: el mensaje va junto a ese campo y recibe el foco", async () => {
    const { usuario } = abrir({ [CREAR]: validacion("El intervalo debe estar entre 1 y 1000.", "regla_intervalo") });
    await usuario.type(await screen.findByLabelText("Título"), "Algo");
    await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada día");
    await usuario.click(guardar());
    const intervalo = screen.getByLabelText("Repetir cada");
    await vi.waitFor(() => expect(intervalo).toHaveFocus());
    expect(intervalo).toHaveAttribute("aria-invalid", "true");
    expect(intervalo).toHaveAccessibleDescription(/El intervalo debe estar entre 1 y 1000\./);
  });

  it("403 o red: aviso general y no se pierde lo escrito", async () => {
    const { usuario } = abrir({ [CREAR]: "red" });
    await usuario.type(await screen.findByLabelText("Título"), "Algo importante");
    await usuario.click(guardar());
    const aviso = await screen.findByRole("alert");
    expect(aviso).toHaveTextContent("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    expect(aviso).toHaveFocus();
    expect(screen.getByLabelText("Título")).toHaveValue("Algo importante");
    expect(rutaActual()).toBe("/nueva");
  });

  it("sin doble envío", async () => {
    const respuesta = diferida<Simulada>();
    const { usuario, llamadas } = abrir({ [CREAR]: () => respuesta.promesa, "GET /api/hoy": vistaHoy() });
    await usuario.type(await screen.findByLabelText("Título"), "Algo");
    const boton = guardar();
    await usuario.click(boton);
    await usuario.click(boton);
    await usuario.type(screen.getByLabelText("Título"), "{Enter}");
    expect(cuerpos(llamadas)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Guardando…" })).toHaveAttribute("aria-disabled", "true");
    respuesta.resolver(SERIE_CREADA);
    await vi.waitFor(() => expect(rutaActual()).toBe("/"));
  });

  it("con éxito vuelve a Hoy, recarga la lista y avisa «Actividad creada»", async () => {
    const nueva = item({ titulo: "Revisar correo" });
    const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy([nueva]) });
    await usuario.type(await screen.findByLabelText("Título"), "Revisar correo");
    await usuario.click(guardar());
    // Visible en la nota (y, aparte, anunciado en la región viva de la pantalla).
    expect(await screen.findByText("Actividad creada", { selector: ".nota span" })).toBeInTheDocument();
    expect(screen.getAllByRole("status").some((r) => r.textContent?.includes("Actividad creada"))).toBe(true);
    expect(rutaActual()).toBe("/");
    expect(await screen.findByRole("checkbox", { name: "Revisar correo sin hora" })).toBeInTheDocument();
    expect(llamadas.filter((l) => l.ruta === "/api/hoy")).toHaveLength(1);
  });

  it("«Actividad creada» se ve también si la carga de Hoy falla", async () => {
    const { usuario } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": "red" });
    await usuario.type(await screen.findByLabelText("Título"), "Revisar correo");
    await usuario.click(guardar());
    expect(await screen.findByText("No se pudo cargar tu lista.")).toBeInTheDocument();
    expect(screen.getByText("Actividad creada")).toBeInTheDocument();
  });

  describe("estructura de la maqueta", () => {
    it("Hora, Duración y «Se repite» están en un solo grupo «Cuándo», con la casilla de arrastre", async () => {
      abrir();
      const cuando = await screen.findByRole("group", { name: "Cuándo" });
      expect(screen.queryByRole("group", { name: "Horario" })).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Repetición" })).not.toBeInTheDocument();
      expect(within(cuando).getByLabelText("Hora (opcional)")).toBeInTheDocument();
      expect(within(cuando).getByLabelText("Se repite")).toBeInTheDocument();
      expect(within(cuando).getByRole("checkbox", { name: "Si se atrasa, que siga en Hoy hasta resolverla" })).toBeInTheDocument();
    });

    it("la duración muestra «Duración (opcional)» con «min» junto al campo, y su nombre dice minutos", async () => {
      abrir();
      fireEvent.change(await screen.findByLabelText("Hora (opcional)"), { target: { value: "09:00" } });
      const duracion = screen.getByLabelText("Duración en minutos (opcional)");
      const campo = duracion.closest(".campo") as HTMLElement;
      // Lo que se ve es «Duración (opcional)»: «en minutos» es solo para lectores de pantalla.
      expect(campo.querySelector(".solo-lector")).toHaveTextContent("en minutos");
      expect(campo.querySelector(".campo__sufijo")).toHaveTextContent("min");
      expect(duracion).toHaveAccessibleDescription(/min/);
    });

    it("la ayuda de «A cargo de» va bajo el bloque y lo describe; la de Categoría es para lector", async () => {
      const { usuario } = abrir({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE });
      await usuario.click(await screen.findByRole("checkbox", { name: "Diego Robles" }));
      await usuario.click(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` }));
      const ayuda = screen.getByText("Diego podrá completarla, posponerla u omitirla; editarla o eliminarla, solo tú.");
      expect(ayuda.closest(".campo")).toBeNull();
      expect(screen.getByRole("group", { name: "A cargo de" })).toHaveAccessibleDescription(ayuda.textContent ?? "");
      await within(screen.getByLabelText("Categoría")).findByRole("option", { name: "Compras" });
      expect(screen.getByLabelText("Categoría")).toHaveAccessibleDescription("Las categorías de Operaciones.");
      expect(screen.getByText("Las categorías de Operaciones.")).toHaveClass("solo-lector");
    });
  });

  describe("responsable, categoría, prioridad y subtareas", () => {
    const abrirJefe = (rutas: Parameters<typeof simularApi>[0] = {}) =>
      abrir({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE, ...rutas });
    const abrirAdmin = (rutas: Parameters<typeof simularApi>[0] = {}) =>
      abrir({
        "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
        "GET /api/personas": PERSONAS_ADMIN,
        "GET /api/categorias?equipo=5": { estado: 200, cuerpo: [{ id: 31, equipo_id: 5, nombre: "Soporte", color: "ocre" }] },
        ...rutas,
      });
    const opcionDeCategoria = (nombre: string) => within(screen.getByLabelText("Categoría")).findByRole("option", { name: nombre });

    it("un miembro no ve el bloque «A cargo de»", async () => {
      abrir();
      await screen.findByLabelText("Título");
      expect(screen.queryByRole("group", { name: "A cargo de" })).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox", { name: /Tú/ })).not.toBeInTheDocument();
      expect(screen.getByLabelText("Categoría")).toBeInTheDocument();
    });

    it("la prioridad es Media por defecto y se envía siempre", async () => {
      const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      expect(screen.getByRole("radio", { name: "Media" })).toBeChecked();
      await usuario.click(screen.getByRole("radio", { name: "Alta" }));
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toMatchObject({ prioridad: "alta" });
    });

    it("el jefe ve a su equipo con «Tú» primero y marcado, y la cuenta de elegidas", async () => {
      abrirJefe();
      const personas = await screen.findByRole("group", { name: "Personas de Equipo Operaciones" });
      const casillas = within(personas).getAllByRole("checkbox");
      expect(casillas.map((c) => c.closest("li")?.textContent)).toEqual([`Tú (${YO_JEFE.nombre})`, "Ana López", "Diego Robles"]);
      expect(casillas.map((c) => (c as HTMLInputElement).checked)).toEqual([true, false, false]);
      expect(screen.getByRole("radio", { name: "Personas" })).toBeChecked();
      expect(screen.getByRole("radio", { name: "Todo Equipo Operaciones" })).not.toBeChecked();
      expect(screen.getByText("Hoy son 3 personas.")).toBeInTheDocument();
      expect(screen.getByText("1 elegida", { selector: ".a-cargo__cuenta" })).toBeInTheDocument();
      expect(screen.getByText("1 elegida", { selector: "[role=status]" })).toBeInTheDocument();
    });

    it("el jefe elige dos personas: el cuerpo lleva a_cargo.personas, el botón dice «Asignar actividad» y el aviso las nombra", async () => {
      const { usuario, llamadas } = abrirJefe({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.click(await screen.findByRole("checkbox", { name: "Diego Robles" }));
      await usuario.click(screen.getByRole("checkbox", { name: "Ana López" }));
      await usuario.click(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` }));
      expect(screen.getByText("2 elegidas", { selector: ".a-cargo__cuenta" })).toBeInTheDocument();
      expect(screen.getByText("Cualquiera de las 2 personas puede marcarla y queda hecha para todas. Editarla o eliminarla, solo tú.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Guardar actividad" })).not.toBeInTheDocument();
      await usuario.type(screen.getByLabelText("Título"), "Conciliar");
      await usuario.click(screen.getByRole("button", { name: "Asignar actividad" }));
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toMatchObject({ a_cargo: { personas: [ANA.id, DIEGO.id] } });
      expect(cuerpos(llamadas)[0]).not.toHaveProperty("responsable_id");
      expect(await screen.findByText("Actividad asignada a Ana y Diego", { selector: ".nota span" })).toBeInTheDocument();
    });

    it("con la jefa en la lista, el aviso repite la «a» ante cada nombre: «a ti y a Ana»", async () => {
      const { usuario } = abrirJefe({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.click(await screen.findByRole("checkbox", { name: "Ana López" }));
      await usuario.type(screen.getByLabelText("Título"), "Conciliar");
      await usuario.click(screen.getByRole("button", { name: "Asignar actividad" }));
      expect(await screen.findByText("Actividad asignada a ti y a Ana", { selector: ".nota span" })).toBeInTheDocument();
    });

    it("un equipo que ya se llama «Equipo …» no repite el prefijo", async () => {
      const yo = { ...YO_JEFE, equipo_nombre: "Equipo Operaciones" };
      const personas = [ANA, DIEGO, LAURA].map((p) => ({ ...p, equipo_nombre: "Equipo Operaciones" }));
      abrir({ "GET /api/yo": { estado: 200, cuerpo: yo }, "GET /api/personas": { estado: 200, cuerpo: personas } });
      expect(await screen.findByRole("radio", { name: "Todo Equipo Operaciones" })).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Personas de Equipo Operaciones" })).toBeInTheDocument();
      expect(screen.getByText("Tú, una o varias personas de Equipo Operaciones.")).toBeInTheDocument();
    });

    it("«Todo Equipo Operaciones» esconde la lista y envía a_cargo.equipo", async () => {
      const { usuario, llamadas } = abrirJefe({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.click(await screen.findByRole("radio", { name: "Todo Equipo Operaciones" }));
      expect(screen.queryByRole("group", { name: "Personas de Equipo Operaciones" })).not.toBeInTheDocument();
      expect(screen.getByText("La verá cada día quien esté en el equipo, también quien entre después. Cualquiera puede marcarla y queda hecha para todo el equipo.")).toBeInTheDocument();
      await usuario.type(screen.getByLabelText("Título"), "Revisar la cola");
      await usuario.click(screen.getByRole("button", { name: "Asignar actividad" }));
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toMatchObject({ a_cargo: { equipo: 1 } });
      expect(await screen.findByText("Actividad asignada a todo Equipo Operaciones", { selector: ".nota span" })).toBeInTheDocument();
    });

    it("sin nadie marcado no envía: el error va en la lista y la primera casilla recibe el foco", async () => {
      const { usuario, llamadas } = abrirJefe({ [CREAR]: SERIE_CREADA });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.click(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` }));
      await usuario.click(screen.getByRole("button", { name: "Asignar actividad" }));
      expect(await screen.findByText("Elige al menos una persona.")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Personas de Equipo Operaciones" })).toHaveAccessibleDescription(/Elige al menos una persona\./);
      expect(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` })).toHaveFocus();
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("422 en a_cargo: el mensaje va en la lista", async () => {
      const { usuario } = abrirJefe({ [CREAR]: validacion("Elige al menos un responsable", "a_cargo") });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.click(guardar());
      expect(await screen.findByText("Elige al menos un responsable")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Personas de Equipo Operaciones" })).toHaveAccessibleDescription(/Elige al menos un responsable/);
    });

    it("sin cambiar a nadie, el cuerpo no lleva a_cargo", async () => {
      const { usuario, llamadas } = abrirJefe({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Propia");
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).not.toHaveProperty("a_cargo");
      expect(cuerpos(llamadas)[0]).not.toHaveProperty("responsable_id");
    });

    it("el administrador elige primero el equipo; «Ninguno: solo tú» no muestra el bloque", async () => {
      abrirAdmin();
      const equipo = await screen.findByLabelText("Equipo");
      expect(within(equipo).getAllByRole("option").map((o) => o.textContent)).toEqual([`Ninguno: solo tú (${YO_ADMIN.nombre})`, "Equipo Operaciones", "Equipo Sistemas"]);
      expect(equipo).toHaveDisplayValue(`Ninguno: solo tú (${YO_ADMIN.nombre})`);
      expect(equipo).toHaveAccessibleDescription("Al cambiar de equipo se quitan las personas marcadas y la categoría.");
      expect(screen.queryByRole("group", { name: "A cargo de" })).not.toBeInTheDocument();
    });

    it("sin equipo (administrador), la categoría queda deshabilitada y lo explica", async () => {
      const { llamadas } = abrirAdmin();
      const categoria = await screen.findByLabelText("Categoría");
      expect(categoria).toBeDisabled();
      expect(categoria).toHaveAccessibleDescription("Sin categorías: esta persona no tiene equipo");
      expect(llamadas.filter((l) => l.ruta.startsWith("/api/categorias"))).toHaveLength(0);
    });

    it("cambiar de equipo quita a las personas marcadas, recarga las categorías y limpia la elegida", async () => {
      const { usuario, llamadas } = abrirAdmin({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      const equipo = await screen.findByLabelText("Equipo");
      await usuario.selectOptions(equipo, "Equipo Operaciones");
      expect(screen.getByText("Una o varias personas de Equipo Operaciones.")).toBeInTheDocument();
      await usuario.click(screen.getByRole("checkbox", { name: "Diego Robles" }));
      await opcionDeCategoria("Compras");
      await usuario.selectOptions(screen.getByLabelText("Categoría"), "Compras");
      expect(PAOLA.equipo_id).toBe(5);
      await usuario.selectOptions(equipo, "Equipo Sistemas");
      await opcionDeCategoria("Soporte");
      expect(screen.getByLabelText("Categoría")).toHaveDisplayValue("Sin categoría");
      expect(screen.getByRole("checkbox", { name: "Paola Encinas" })).not.toBeChecked();
      expect(screen.getByText("0 elegidas", { selector: ".a-cargo__cuenta" })).toBeInTheDocument();
      expect(llamadas.filter((l) => l.ruta.startsWith("/api/categorias")).map((l) => l.ruta)).toEqual(["/api/categorias?equipo=1", "/api/categorias?equipo=5"]);
      await usuario.click(screen.getByRole("checkbox", { name: "Paola Encinas" }));
      await usuario.type(screen.getByLabelText("Título"), "Revisar");
      await usuario.click(screen.getByRole("button", { name: "Asignar actividad" }));
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toMatchObject({ a_cargo: { personas: [PAOLA.id] } });
      expect(await screen.findByText("Actividad asignada a Paola Encinas", { selector: ".nota span" })).toBeInTheDocument();
    });

    it("el cuerpo lleva categoria_id y las subtareas sin las vacías, en orden", async () => {
      const { usuario, llamadas } = abrirJefe({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Con detalle");
      await opcionDeCategoria("Finanzas");
      await usuario.selectOptions(screen.getByLabelText("Categoría"), "Finanzas");
      await usuario.click(screen.getByRole("button", { name: "Agregar subtarea" }));
      await usuario.type(screen.getByLabelText("Subtarea 1"), "  Primero  ");
      await usuario.click(screen.getByRole("button", { name: "Agregar subtarea" }));
      await usuario.click(screen.getByRole("button", { name: "Agregar subtarea" }));
      await usuario.type(screen.getByLabelText("Subtarea 3"), "Tercero");
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toMatchObject({ categoria_id: 22, subtareas: ["Primero", "Tercero"] });
    });

    it("si las categorías no cargan, el formulario sigue usable sin categoría y lo dice", async () => {
      const { usuario, llamadas } = abrir({ "GET /api/categorias?equipo=1": "red", [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      expect(await screen.findByText("No se pudieron cargar las categorías. Puedes guardar sin categoría.")).toBeInTheDocument();
      await usuario.type(screen.getByLabelText("Título"), "Igual");
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).not.toHaveProperty("categoria_id");
    });

    it("422 de categoria_id: el mensaje va en su campo", async () => {
      const { usuario } = abrir({ [CREAR]: validacion("La categoría no pertenece al equipo del responsable.", "categoria_id") });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await opcionDeCategoria("Compras");
      await usuario.selectOptions(screen.getByLabelText("Categoría"), "Compras");
      await usuario.click(guardar());
      const categoria = screen.getByLabelText("Categoría");
      await vi.waitFor(() => expect(categoria).toHaveFocus());
      expect(categoria).toHaveAttribute("aria-invalid", "true");
      expect(categoria).toHaveAccessibleDescription(/La categoría no pertenece al equipo del responsable\./);
    });

    describe("editor de subtareas", () => {
      it("Enter agrega la siguiente y le pasa el foco, sin enviar el formulario", async () => {
        const { usuario, llamadas } = abrir();
        await usuario.click(await screen.findByRole("button", { name: "Agregar subtarea" }));
        expect(screen.getByLabelText("Subtarea 1")).toHaveFocus();
        await usuario.type(screen.getByLabelText("Subtarea 1"), "Uno{Enter}");
        expect(screen.getByLabelText("Subtarea 2")).toHaveFocus();
        expect(cuerpos(llamadas)).toHaveLength(0);
      });

      it("subir y bajar cambian el orden; sus botones llevan el título en el nombre", async () => {
        const { usuario } = abrir();
        await usuario.click(await screen.findByRole("button", { name: "Agregar subtarea" }));
        await usuario.type(screen.getByLabelText("Subtarea 1"), "Uno{Enter}Dos");
        await usuario.click(screen.getByRole("button", { name: "Subir Dos" }));
        expect(screen.getByLabelText("Subtarea 1")).toHaveValue("Dos");
        expect(screen.getByLabelText("Subtarea 2")).toHaveValue("Uno");
        expect(screen.getByRole("button", { name: "Subir Dos" })).toBeDisabled();
        await usuario.click(screen.getByRole("button", { name: "Bajar Dos" }));
        expect(screen.getByLabelText("Subtarea 1")).toHaveValue("Uno");
      });

      it("quitar una subtarea mueve el foco a la anterior; sin ninguna, al botón de agregar", async () => {
        const { usuario } = abrir();
        await usuario.click(await screen.findByRole("button", { name: "Agregar subtarea" }));
        await usuario.type(screen.getByLabelText("Subtarea 1"), "Uno{Enter}Dos{Enter}Tres");
        await usuario.click(screen.getByRole("button", { name: "Quitar Dos" }));
        expect(screen.getByLabelText("Subtarea 1")).toHaveFocus();
        expect(screen.getByLabelText("Subtarea 2")).toHaveValue("Tres");
        await usuario.click(screen.getByRole("button", { name: "Quitar Uno" }));
        await usuario.click(screen.getByRole("button", { name: "Quitar Tres" }));
        expect(screen.getByRole("button", { name: "Agregar subtarea" })).toHaveFocus();
      });

      it("la subtarea 21 no se puede agregar y el texto lo explica", async () => {
        const { usuario } = abrir();
        const agregar = await screen.findByRole("button", { name: "Agregar subtarea" });
        for (let i = 0; i < 20; i++) await usuario.click(agregar);
        expect(screen.getAllByLabelText(/^Subtarea \d+$/)).toHaveLength(20);
        expect(agregar).toBeDisabled();
        expect(agregar).toHaveAccessibleDescription(/Máximo 20 subtareas/);
        expect(screen.getByText("Máximo 20 subtareas")).toBeInTheDocument();
      });
    });
  });

  it("«Cancelar» vuelve a Hoy sin guardar", async () => {
    const { usuario, llamadas } = abrir({ "GET /api/hoy": vistaHoy() });
    await usuario.type(await screen.findByLabelText("Título"), "Algo");
    const formulario = screen.getByRole("form", { name: "Nueva actividad" });
    await usuario.click(within(formulario).getByRole("button", { name: "Cancelar" }));
    // Con algo escrito, «Cancelar» también pregunta.
    const cuadro = screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" });
    await usuario.click(within(cuadro).getByRole("button", { name: "Salir sin guardar" }));
    await vi.waitFor(() => expect(rutaActual()).toBe("/"));
    expect(sessionStorage).toHaveLength(0);
    expect(cuerpos(llamadas)).toHaveLength(0);
  });

  describe("lo que llega por la URL y el borrador", () => {
    const conRuta = (ruta: string, rutas: Parameters<typeof simularApi>[0] = {}) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
      simularApi({ "GET /api/yo": YO_OK, "POST /api/series/vista-previa": PREVIA, "GET /api/categorias?equipo=1": CATEGORIAS_EQUIPO_1, ...rutas });
      return renderizarApp(ruta);
    };
    const jefe = { "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE } as const;

    const borradores = () => Object.keys(sessionStorage).filter((c) => c.startsWith("kairos-borrador-nueva-"));

    it("«Nueva actividad» desde /nueva?fecha= pregunta si hay cambios y arranca un formulario limpio", async () => {
      const app = conRuta("/nueva?fecha=2026-11-20");
      await app.usuario.type(await screen.findByLabelText("Título"), "Cierre");
      await app.usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
      const cuadro = await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" });
      await app.usuario.click(within(cuadro).getByRole("button", { name: "Salir sin guardar" }));
      expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-10");
      expect(screen.getByLabelText("Título")).toHaveValue("");
      expect(borradores()).toEqual([]);
    });

    it("sin cambios, otra consulta también reinicia el formulario", async () => {
      const app = conRuta("/nueva?fecha=2026-11-20");
      expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-20");
      await app.usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
      await vi.waitFor(() => expect(screen.getByLabelText("Fecha de inicio")).toHaveValue("2026-11-10"));
    });

    it("al guardar se borran también los borradores de alta que quedaron con otra consulta", async () => {
      sessionStorage.setItem(`kairos-borrador-nueva-${YO.id}?fecha=2026-11-20`, JSON.stringify({ titulo: "Vieja" }));
      sessionStorage.setItem(`kairos-borrador-nueva-${YO.id}0`, "{}");
      const app = conRuta("/nueva", { [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await app.usuario.type(await screen.findByLabelText("Título"), "Cierre");
      await app.usuario.click(guardar());
      await vi.waitFor(() => expect(borradores()).toEqual([`kairos-borrador-nueva-${YO.id}0`]));
    });

    it("un borrador recuperado con un inicio que ya pasó se lleva a hoy y lo dice", async () => {
      sessionStorage.setItem(`kairos-borrador-nueva-${YO.id}`, JSON.stringify({ titulo: "A medias", fechas: { inicio: "2026-11-09", fin: "" } }));
      conRuta("/nueva");
      expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-10");
      expect(screen.getByLabelText("Título")).toHaveValue("A medias");
      expect(screen.getByText(/La fecha de inicio ya pasó: ahora empieza hoy/)).toBeInTheDocument();
    });

    it("?fecha= es la fecha de inicio", async () => {
      conRuta("/nueva?fecha=2026-11-20");
      expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-20");
    });

    it("?fecha= pasada usa hoy y lo dice", async () => {
      conRuta("/nueva?fecha=2026-11-01");
      expect(await screen.findByLabelText("Fecha de inicio")).toHaveValue("2026-11-10");
      expect(screen.getByText("La fecha que elegiste ya pasó: la actividad empieza hoy.")).toBeInTheDocument();
    });

    it("?para= deja marcada a esa persona", async () => {
      conRuta(`/nueva?para=${DIEGO.id}`, jefe);
      expect(await screen.findByRole("checkbox", { name: "Diego Robles" })).toBeChecked();
      expect(screen.getByRole("checkbox", { name: `Tú (${YO_JEFE.nombre})` })).not.toBeChecked();
      expect(screen.getByRole("button", { name: "Asignar actividad" })).toBeInTheDocument();
    });

    it("lo escrito se recupera al volver a montar y se puede descartar", async () => {
      const primera = conRuta("/nueva");
      await primera.usuario.type(await screen.findByLabelText("Título"), "A medias");
      primera.unmount();
      const { usuario } = conRuta("/nueva");
      expect(await screen.findByLabelText("Título")).toHaveValue("A medias");
      await usuario.click(screen.getByRole("button", { name: "Empezar de cero" }));
      expect(screen.getByLabelText("Título")).toHaveValue("");
      expect(sessionStorage).toHaveLength(0);
    });

    it("sin personas cargadas, «A cargo de» lo dice y ofrece reintentar", async () => {
      conRuta("/nueva", { "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": "red" });
      expect(await screen.findByRole("button", { name: "Reintentar cargar las personas" })).toBeInTheDocument();
      expect(screen.getByText(/Si guardas así, queda a tu cargo\./)).toBeInTheDocument();
    });
  });

  it("quitar una subtarea con texto se puede deshacer", async () => {
    const { usuario } = abrir();
    await usuario.click(await screen.findByRole("button", { name: "Agregar subtarea" }));
    await usuario.type(screen.getByLabelText("Subtarea 1"), "Descargar");
    await usuario.click(screen.getByRole("button", { name: "Quitar Descargar" }));
    await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(screen.getByLabelText("Subtarea 1")).toHaveValue("Descargar");
    expect(screen.getByLabelText("Subtarea 1")).toHaveFocus();
  });

  describe("salir con lo capturado sin guardar", () => {
    const dialogo = () => screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" });

    it("tocar la barra pregunta antes de perderlo; «Seguir aquí» lo conserva", async () => {
      const { usuario, llamadas } = abrir({ "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Revisar bitácora");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));

      expect(dialogo()).toHaveAccessibleDescription("Lo que capturaste aquí todavía no se guardó. Si sales, se pierde.");
      expect(within(dialogo()).getByRole("button", { name: "Seguir aquí" })).toHaveFocus();
      expect(rutaActual()).toBe("/nueva");

      await usuario.click(within(dialogo()).getByRole("button", { name: "Seguir aquí" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(rutaActual()).toBe("/nueva");
      expect(screen.getByLabelText("Título")).toHaveValue("Revisar bitácora");

      // La segunda vez se decide salir.
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      await usuario.click(within(dialogo()).getByRole("button", { name: "Salir sin guardar" }));
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
      expect(cuerpos(llamadas)).toHaveLength(0);
    });

    it("Escape también se queda", async () => {
      const { usuario } = abrir({ "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      await usuario.keyboard("{Escape}");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(rutaActual()).toBe("/nueva");
    });

    it("sin nada capturado sale sin preguntar", async () => {
      const { usuario } = abrir({ "GET /api/hoy": vistaHoy() });
      await screen.findByLabelText("Título");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("al guardar con éxito no pregunta", async () => {
      const { usuario } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Revisar correo");
      await usuario.click(guardar());
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("si guardar falla, sigue protegido", async () => {
      const { usuario } = abrir({ [CREAR]: "red", "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Algo");
      await usuario.click(guardar());
      await screen.findByRole("alert");
      await usuario.click(screen.getByRole("link", { name: "Hoy" }));
      expect(dialogo()).toBeInTheDocument();
      expect(rutaActual()).toBe("/nueva");
    });

    it("cerrar o recargar la pestaña con algo capturado lo advierte el navegador", async () => {
      const { usuario } = abrir();
      await screen.findByLabelText("Título");
      const limpio = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(limpio);
      expect(limpio.defaultPrevented).toBe(false);
      await usuario.type(screen.getByLabelText("Título"), "Algo");
      const sucio = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(sucio);
      expect(sucio.defaultPrevented).toBe(true);
    });
  });

  describe("días hábiles y festivos", () => {
    const FESTIVO = "GET /api/festivos?desde=2026-12-25&hasta=2026-12-25";
    const ponerInicio = (value: string) => fireEvent.change(screen.getByLabelText("Fecha de inicio"), { target: { value } });

    it("«Cada día hábil» crea una semanal de lunes a viernes que se salta los festivos, sin arrastre forzado", async () => {
      const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy() });
      await usuario.type(await screen.findByLabelText("Título"), "Abrir caja");
      await usuario.selectOptions(screen.getByLabelText("Se repite"), "Cada día hábil");
      expect(arrastre()).not.toBeChecked();
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
      expect(cuerpos(llamadas)[0]).toStrictEqual({ titulo: "Abrir caja", prioridad: "media", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 31, si_no_habil: "saltar", fecha_inicio: "2026-11-10" });
    });

    it("una sola vez en festivo lo avisa y deja guardar", async () => {
      const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy(), [FESTIVO]: { estado: 200, cuerpo: [{ fecha: "2026-12-25", nombre: "Navidad" }] } });
      await usuario.type(await screen.findByLabelText("Título"), "Guardia");
      ponerInicio("2026-12-25");
      expect(await screen.findByText("Ese día es festivo: Navidad")).toBeInTheDocument();
      ponerInicio("2026-12-24");
      expect(screen.queryByText("Ese día es festivo: Navidad")).not.toBeInTheDocument();
      ponerInicio("2026-12-25");
      expect(await screen.findByText("Ese día es festivo: Navidad")).toBeInTheDocument();
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
    });

    it("si no se pueden consultar los festivos, no dice nada ni bloquea", async () => {
      const { usuario, llamadas } = abrir({ [CREAR]: SERIE_CREADA, "GET /api/hoy": vistaHoy(), [FESTIVO]: "red" });
      await usuario.type(await screen.findByLabelText("Título"), "Guardia");
      ponerInicio("2026-12-25");
      await vi.waitFor(() => expect(llamadas.some((l) => l.ruta.startsWith("/api/festivos?desde=2026-12-25"))).toBe(true));
      expect(screen.queryByText(/Ese día es festivo/)).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      await usuario.click(guardar());
      await vi.waitFor(() => expect(cuerpos(llamadas)).toHaveLength(1));
    });
  });

  it("un borrador guardado sin «si_no_habil» toma el de su repetición", async () => {
    sessionStorage.setItem(
      "kairos-borrador-nueva-7",
      JSON.stringify({ titulo: "Cerrar el mes", regla: { tipo: "mensual_dia", intervalo: "1", dias: 0, diaMes: "15", posicion: "3", diaPosicion: 1, mes: "11" } }),
    );
    abrir();
    expect(await screen.findByLabelText("Si cae en fin de semana o festivo")).toHaveValue("siguiente");
    expect(screen.getByLabelText("Título")).toHaveValue("Cerrar el mes");
  });

  it("la respuesta tardía del festivo de otra fecha no pisa la de la actual", async () => {
    const tardia = diferida<Simulada>();
    const { llamadas } = abrir({
      "GET /api/festivos?desde=2026-12-25&hasta=2026-12-25": () => tardia.promesa,
      "GET /api/festivos?desde=2027-01-01&hasta=2027-01-01": { estado: 200, cuerpo: [{ fecha: "2027-01-01", nombre: "Año Nuevo" }] },
    });
    const inicio = await screen.findByLabelText("Fecha de inicio");
    fireEvent.change(inicio, { target: { value: "2026-12-25" } });
    await vi.waitFor(() => expect(llamadas.some((l) => l.ruta.includes("2026-12-25&"))).toBe(true));
    fireEvent.change(inicio, { target: { value: "2027-01-01" } });
    expect(await screen.findByText("Ese día es festivo: Año Nuevo")).toBeInTheDocument();
    await act(async () => tardia.resolver({ estado: 200, cuerpo: [{ fecha: "2026-12-25", nombre: "Navidad" }] }));
    expect(screen.getByText("Ese día es festivo: Año Nuevo")).toBeInTheDocument();
    expect(screen.queryByText(/Navidad/)).not.toBeInTheDocument();
  });
});
