import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FestivoAdmin, ListaFestivos } from "../../api/festivos";
import { fechaLargaConAnio, hoyEnOficina } from "../../fechas";
import { HOY_VACIO } from "../../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";

const RUTA = "/api/administracion/festivos";
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "error_interno", mensaje: "Algo falló" } } };
const NO_ENCONTRADO: Simulada = { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No se encontró lo que buscas" } } };
// Sin @types/node: lo único que se usa de `process` es `env`.
const entorno = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const TZ_ORIGINAL = entorno.TZ;

function festivo(parcial: Partial<FestivoAdmin> = {}): FestivoAdmin {
  return { fecha: "2099-12-25", nombre: "Navidad", agregado_por_nombre: "Raúl Pérez", se_puede_quitar: true, ...parcial };
}
const NAVIDAD = festivo();
const PUENTE = festivo({ fecha: "2099-11-02", nombre: "Puente" });
const VIEJO = festivo({ fecha: "2020-01-01", nombre: "Año Nuevo", se_puede_quitar: false });
const PROPUESTOS = [
  { fecha: "2099-05-01", nombre: "Día del Trabajo" },
  { fecha: "2099-09-16", nombre: "Día de la Independencia" },
];
const lista = (festivos: FestivoAdmin[], propuestos: ListaFestivos["propuestos"] = []): Simulada => ({ estado: 200, cuerpo: { festivos, propuestos } });

async function comoAdmin(rutas: Record<string, Manejador | Manejador[]> = {}, ruta = "/administracion") {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/equipos": { estado: 200, cuerpo: [] },
    "GET /api/usuarios": { estado: 200, cuerpo: [] },
    "GET /api/respaldo": { estado: 200, cuerpo: { ultimo: null } },
    "GET /api/administracion/avisos/estado": { estado: 200, cuerpo: { activos: false, ultima_pasada_en: null, alerta: null, dias: [] } },
    [`GET ${RUTA}`]: lista([PUENTE, NAVIDAD]),
    ...rutas,
  });
  const app = renderizarApp(ruta);
  const seccion = await screen.findByRole("region", { name: "Festivos" });
  const de = (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);
  return { ...api, ...app, seccion, de };
}

const encabezado = (s: HTMLElement) => within(s).getByRole("heading", { level: 2, name: "Festivos" });
const fila = async (s: HTMLElement, nombre: string) => (await within(s).findByText(nombre)).closest("li") as HTMLElement;
const botonDescansos = (s: HTMLElement) => within(s).findByRole("button", { name: "Agregar descansos obligatorios" });
const campoFecha = (s: HTMLElement) => within(s).getByLabelText("Fecha");
const campoNombre = (s: HTMLElement) => within(s).getByLabelText("Nombre del festivo");

async function confirmarQuitar(usuario: Awaited<ReturnType<typeof comoAdmin>>["usuario"], s: HTMLElement, nombre: string) {
  await usuario.click(await within(s).findByRole("button", { name: `Quitar el festivo ${nombre}` }));
  await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Quitar festivo" }));
}

async function agregarUno(usuario: Awaited<ReturnType<typeof comoAdmin>>["usuario"], s: HTMLElement, fecha: string, nombre: string) {
  await usuario.type(campoFecha(s), fecha);
  await usuario.type(campoNombre(s), nombre);
  await usuario.click(within(s).getByRole("button", { name: "Agregar festivo" }));
}

describe("Administración > Festivos", () => {
  it("va entre Categorías y Respaldo, con su salto, y solo la ve la administración", async () => {
    const { seccion } = await comoAdmin();
    expect(seccion).toHaveAttribute("id", "festivos");
    const ids = screen.getAllByRole("region").filter((r) => r.classList.contains("admin__seccion")).map((r) => r.id);
    expect(ids.slice(ids.indexOf("categorias"), ids.indexOf("respaldo") + 1)).toEqual(["categorias", "festivos", "respaldo"]);
    const indice = screen.getByRole("navigation", { name: "En esta página" });
    expect(within(indice).getByRole("link", { name: "Festivos" })).toHaveAttribute("href", "#festivos");
  });

  it("la jefatura no la ve ni la pide", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_VACIO,
      "GET /api/personas": { estado: 200, cuerpo: [] },
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
    });
    renderizarApp("/administracion");
    await screen.findByRole("region", { name: "Categorías de Operaciones" });
    expect(screen.queryByRole("region", { name: "Festivos" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === RUTA)).toBe(false);
  });

  it("con #festivos el foco va al encabezado", async () => {
    const { seccion } = await comoAdmin({}, "/administracion#festivos");
    await waitFor(() => expect(encabezado(seccion)).toHaveFocus());
  });

  it("mientras carga lo dice; un fallo ofrece «Reintentar»", async () => {
    const lenta = diferida<Simulada>();
    const { usuario, seccion, de } = await comoAdmin({ [`GET ${RUTA}`]: [() => lenta.promesa, lista([NAVIDAD])] });
    expect(within(seccion).getByText("Cargando festivos…")).toBeInTheDocument();
    lenta.resolver("red");
    expect(await within(seccion).findByText("No se pudieron cargar los festivos.")).toBeInTheDocument();
    await usuario.click(within(seccion).getByRole("button", { name: "Reintentar" }));
    expect(await within(seccion).findByText("Navidad")).toBeInTheDocument();
    expect(de(`GET ${RUTA}`)).toHaveLength(2);
  });

  it("los próximos van con fecha larga y nombre (hoy incluido); los pasados, plegados", async () => {
    const hoy = festivo({ fecha: hoyEnOficina(), nombre: "El de hoy", se_puede_quitar: false });
    const { seccion } = await comoAdmin({ [`GET ${RUTA}`]: lista([VIEJO, hoy, NAVIDAD]) });
    const proximos = await within(seccion).findByRole("list", { name: "Próximos" });
    expect(within(proximos).getAllByRole("listitem")).toHaveLength(2);
    expect(within(proximos).getByText(fechaLargaConAnio("2099-12-25"))).toBeInTheDocument();
    expect(within(proximos).getByText("El de hoy")).toBeInTheDocument();
    const pasados = within(seccion).getByText("Pasados").closest("details") as HTMLDetailsElement;
    expect(pasados.open).toBe(false);
    expect(within(pasados).getByText("Año Nuevo")).toBeInTheDocument();
    expect(within(pasados).getByText(fechaLargaConAnio("2020-01-01"))).toBeInTheDocument();
  });

  it("«Quitar» no sale si no se puede quitar; «Cambiar nombre» sí", async () => {
    const { seccion } = await comoAdmin({ [`GET ${RUTA}`]: lista([{ ...PUENTE, se_puede_quitar: false }, NAVIDAD]) });
    const puente = await fila(seccion, "Puente");
    expect(within(puente).queryByRole("button", { name: /Quitar/ })).not.toBeInTheDocument();
    expect(within(puente).getByRole("button", { name: "Cambiar nombre de Puente" })).toBeInTheDocument();
    expect(within(await fila(seccion, "Navidad")).getByRole("button", { name: "Quitar el festivo Navidad" })).toBeInTheDocument();
  });

  describe("alta", () => {
    it("manda {festivos: [{fecha, nombre}]}, recarga la lista, anuncia y limpia los campos", async () => {
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([]), lista([NAVIDAD])],
        [`POST ${RUTA}`]: { estado: 201, cuerpo: [{ fecha: "2099-12-25", nombre: "Navidad" }] },
      });
      await within(seccion).findByText("Aún no hay festivos.");
      await usuario.type(campoFecha(seccion), "2099-12-25");
      await usuario.type(campoNombre(seccion), "  Navidad ");
      await usuario.click(within(seccion).getByRole("button", { name: "Agregar festivo" }));
      expect(await within(seccion).findByRole("list", { name: "Próximos" })).toBeInTheDocument();
      expect(de(`POST ${RUTA}`)[0].cuerpo).toStrictEqual({ festivos: [{ fecha: "2099-12-25", nombre: "Navidad" }] });
      expect(within(seccion).getByText("Festivo «Navidad» agregado.")).toBeInTheDocument();
      expect(campoFecha(seccion)).toHaveValue("");
      expect(campoNombre(seccion)).toHaveValue("");
    });

    it("sin fecha o sin nombre lo dice en su campo, sin pedir nada", async () => {
      const { usuario, seccion, de } = await comoAdmin();
      await within(seccion).findByText("Puente");
      await usuario.click(within(seccion).getByRole("button", { name: "Agregar festivo" }));
      expect(campoFecha(seccion)).toHaveAccessibleDescription("Elige la fecha.");
      expect(campoNombre(seccion)).toHaveAccessibleDescription("Escribe el nombre del festivo.");
      expect(campoFecha(seccion)).toHaveFocus();
      expect(de(`POST ${RUTA}`)).toHaveLength(0);
    });

    it.each([
      ["fecha", "No se puede agregar un festivo pasado", campoFecha],
      ["nombre", "El nombre no puede tener más de 80 caracteres", campoNombre],
    ])("el 422 de %s sale en su campo, con el foco", async (campo, mensaje, control) => {
      const { usuario, seccion } = await comoAdmin({ [`POST ${RUTA}`]: validacion(mensaje, campo) });
      await within(seccion).findByText("Puente");
      await usuario.type(campoFecha(seccion), "2099-12-25");
      await usuario.type(campoNombre(seccion), "Otra vez");
      await usuario.click(within(seccion).getByRole("button", { name: "Agregar festivo" }));
      await waitFor(() => expect(control(seccion)).toHaveAccessibleDescription(mensaje));
      expect(control(seccion)).toHaveFocus();
    });
  });

  describe("descansos obligatorios", () => {
    it("abre la lista con todos marcados; el desmarcado no se envía", async () => {
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([NAVIDAD], PROPUESTOS), lista([NAVIDAD], [PROPUESTOS[1]])],
        [`POST ${RUTA}`]: { estado: 201, cuerpo: [PROPUESTOS[0]] },
      });
      await usuario.click(await botonDescansos(seccion));
      const formulario = within(seccion).getByRole("form", { name: "Descansos obligatorios" });
      const casillas = within(formulario).getAllByRole("checkbox");
      expect(casillas).toHaveLength(2);
      casillas.forEach((c) => expect(c).toBeChecked());
      expect(casillas[0]).toHaveFocus();
      await usuario.click(within(formulario).getByRole("checkbox", { name: /Día de la Independencia/ }));
      await usuario.click(within(formulario).getByRole("button", { name: "Agregar los marcados" }));
      await waitFor(() => expect(within(seccion).queryByRole("form", { name: "Descansos obligatorios" })).not.toBeInTheDocument());
      expect(de(`POST ${RUTA}`)[0].cuerpo).toStrictEqual({ festivos: [PROPUESTOS[0]] });
      expect(within(seccion).getByText("Se agregó 1 festivo.")).toBeInTheDocument();
    });

    it("sin ninguno marcado no envía; el 422 sale junto a la lista", async () => {
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: lista([NAVIDAD], [PROPUESTOS[0]]),
        [`POST ${RUTA}`]: validacion("El 2099-05-01 ya es festivo", "fecha"),
      });
      await usuario.click(await botonDescansos(seccion));
      const formulario = within(seccion).getByRole("form", { name: "Descansos obligatorios" });
      const casilla = within(formulario).getByRole("checkbox");
      await usuario.click(casilla);
      await usuario.click(within(formulario).getByRole("button", { name: "Agregar los marcados" }));
      expect(within(formulario).getByRole("alert")).toHaveTextContent("Marca al menos un festivo.");
      expect(de(`POST ${RUTA}`)).toHaveLength(0);
      await usuario.click(casilla);
      await usuario.click(within(formulario).getByRole("button", { name: "Agregar los marcados" }));
      expect(await within(formulario).findByText("El vie 1 may 2099 ya es festivo")).toBeInTheDocument();
      expect(campoFecha(seccion)).not.toHaveAttribute("aria-invalid");
    });

    it("sin propuestos no hay botón", async () => {
      const { seccion } = await comoAdmin();
      await within(seccion).findByText("Navidad");
      expect(within(seccion).queryByRole("button", { name: "Agregar descansos obligatorios" })).not.toBeInTheDocument();
    });

    it("sin festivos, el vacío explica para qué sirven y ofrece el botón (uno solo)", async () => {
      const { seccion } = await comoAdmin({ [`GET ${RUTA}`]: lista([], PROPUESTOS) });
      const vacio = (await within(seccion).findByText("Aún no hay festivos.")).closest(".vacio") as HTMLElement;
      expect(vacio).toHaveTextContent("las actividades se saltan o pasan a un día hábil");
      expect(within(vacio).getByRole("button", { name: "Agregar descansos obligatorios" })).toBeInTheDocument();
      expect(within(seccion).getAllByRole("button", { name: "Agregar descansos obligatorios" })).toHaveLength(1);
    });
  });

  describe("quitar", () => {
    it("pide confirmación con el nombre y qué pasa; al quitar, el foco va al encabezado", async () => {
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE, NAVIDAD]), lista([PUENTE])],
        [`DELETE ${RUTA}/2099-12-25`]: { estado: 200, cuerpo: { ok: true } },
      });
      await usuario.click(await within(seccion).findByRole("button", { name: "Quitar el festivo Navidad" }));
      const dialogo = screen.getByRole("alertdialog", { name: "¿Quitar el festivo Navidad?" });
      expect(dialogo).toHaveTextContent("Las actividades que se saltaban o se movían por este festivo regresan a su día.");
      expect(de(`DELETE ${RUTA}/2099-12-25`)).toHaveLength(0);
      await usuario.click(within(dialogo).getByRole("button", { name: "Quitar festivo" }));
      await waitFor(() => expect(within(seccion).queryByText("Navidad")).not.toBeInTheDocument());
      expect(de(`DELETE ${RUTA}/2099-12-25`)).toHaveLength(1);
      expect(within(seccion).getByText("Festivo «Navidad» quitado.")).toBeInTheDocument();
      expect(encabezado(seccion)).toHaveFocus();
    });

    it("cancelar no quita nada", async () => {
      const { usuario, seccion, llamadas } = await comoAdmin();
      await usuario.click(await within(seccion).findByRole("button", { name: "Quitar el festivo Puente" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
      expect(llamadas.some((l) => l.metodo === "DELETE")).toBe(false);
    });

    it("un 422 (ya no se puede) lo dice y recarga la lista", async () => {
      const mensaje = "Solo se puede quitar un festivo posterior a hoy";
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE]), lista([{ ...PUENTE, se_puede_quitar: false }])],
        [`DELETE ${RUTA}/2099-11-02`]: validacion(mensaje, "fecha"),
      });
      await usuario.click(await within(seccion).findByRole("button", { name: "Quitar el festivo Puente" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Quitar festivo" }));
      expect(await within(seccion).findByRole("alert")).toHaveTextContent(mensaje);
      await waitFor(() => expect(within(seccion).queryByRole("button", { name: "Quitar el festivo Puente" })).not.toBeInTheDocument());
      expect(de(`GET ${RUTA}`)).toHaveLength(2);
      expect(within(seccion).getByRole("alert")).toHaveFocus();
    });

    it("un 404 dice que otra persona ya lo quitó, recarga y lleva el foco al encabezado", async () => {
      const { usuario, seccion } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE]), lista([])],
        [`DELETE ${RUTA}/2099-11-02`]: NO_ENCONTRADO,
      });
      await confirmarQuitar(usuario, seccion, "Puente");
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Otra persona ya había quitado el festivo «Puente».");
      expect(await within(seccion).findByText("Aún no hay festivos.")).toBeInTheDocument();
      expect(encabezado(seccion)).toHaveFocus();
    });

    it.each([
      ["2099-12-26", "Las actividades regresan a su día, salvo las que ya se mueven o se saltan por caer en fin de semana."],
      ["2099-12-27", "Las actividades regresan a su día, salvo las que ya se mueven o se saltan por caer en fin de semana."],
      ["2099-12-25", "Las actividades que se saltaban o se movían por este festivo regresan a su día."],
    ])("la confirmación del %s dice lo que pasa", async (fecha, texto) => {
      const { usuario, seccion } = await comoAdmin({ [`GET ${RUTA}`]: lista([festivo({ fecha })]) });
      await usuario.click(await within(seccion).findByRole("button", { name: "Quitar el festivo Navidad" }));
      expect(screen.getByRole("alertdialog")).toHaveTextContent(`${fechaLargaConAnio(fecha)} deja de ser festivo. ${texto}`);
    });
  });

  describe("cambiar nombre", () => {
    it("en línea, con PATCH; el foco vuelve a su botón", async () => {
      const nuevo = { ...PUENTE, nombre: "Día de muertos" };
      const { usuario, seccion, de } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE]), lista([nuevo])],
        [`PATCH ${RUTA}/2099-11-02`]: { estado: 200, cuerpo: { fecha: nuevo.fecha, nombre: nuevo.nombre } },
      });
      await usuario.click(await within(seccion).findByRole("button", { name: "Cambiar nombre de Puente" }));
      const campo = within(seccion).getByLabelText("Nuevo nombre para Puente");
      expect(campo).toHaveFocus();
      await usuario.clear(campo);
      await usuario.type(campo, "Día de muertos");
      await usuario.click(within(seccion).getByRole("button", { name: "Guardar nombre" }));
      const boton = await within(seccion).findByRole("button", { name: "Cambiar nombre de Día de muertos" });
      expect(de(`PATCH ${RUTA}/2099-11-02`)[0].cuerpo).toStrictEqual({ nombre: "Día de muertos" });
      await waitFor(() => expect(boton).toHaveFocus());
    });

    it("el 422 sale en el campo; Escape cancela", async () => {
      const { usuario, seccion } = await comoAdmin({ [`PATCH ${RUTA}/2099-11-02`]: validacion("El nombre es obligatorio", "nombre") });
      await usuario.click(await within(seccion).findByRole("button", { name: "Cambiar nombre de Puente" }));
      const campo = within(seccion).getByLabelText("Nuevo nombre para Puente");
      await usuario.clear(campo);
      await usuario.click(within(seccion).getByRole("button", { name: "Guardar nombre" }));
      await waitFor(() => expect(campo).toHaveAccessibleDescription("El nombre es obligatorio"));
      await usuario.type(campo, "Puente{Escape}");
      expect(within(seccion).queryByLabelText("Nuevo nombre para Puente")).not.toBeInTheDocument();
    });

    it("un 404 dice que otra persona ya lo quitó y recarga", async () => {
      const { usuario, seccion } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE]), lista([])],
        [`PATCH ${RUTA}/2099-11-02`]: NO_ENCONTRADO,
      });
      await usuario.click(await within(seccion).findByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.type(within(seccion).getByLabelText("Nuevo nombre para Puente"), " largo{Enter}");
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Otra persona ya había quitado el festivo «Puente».");
      expect(await within(seccion).findByText("Aún no hay festivos.")).toBeInTheDocument();
    });

    it("al renombrar con éxito se quita el fallo anterior", async () => {
      const { usuario, seccion } = await comoAdmin({
        [`DELETE ${RUTA}/2099-11-02`]: FALLO,
        [`PATCH ${RUTA}/2099-11-02`]: { estado: 200, cuerpo: { fecha: "2099-11-02", nombre: "Puente largo" } },
      });
      await confirmarQuitar(usuario, seccion, "Puente");
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Algo falló");
      await usuario.click(within(seccion).getByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.type(within(seccion).getByLabelText("Nuevo nombre para Puente"), " largo{Enter}");
      await within(seccion).findByText("Festivo renombrado a «Puente largo».");
      expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("si la recarga falla", () => {
    it("conserva la lista y lo escrito, lo dice y «Reintentar» la trae", async () => {
      const { usuario, seccion } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([PUENTE, NAVIDAD]), FALLO, lista([PUENTE])],
        [`DELETE ${RUTA}/2099-12-25`]: { estado: 200, cuerpo: { ok: true } },
      });
      await within(seccion).findByText("Puente");
      await usuario.type(campoNombre(seccion), "A medias");
      await confirmarQuitar(usuario, seccion, "Navidad");
      const alerta = await within(seccion).findByRole("alert");
      expect(alerta).toHaveTextContent("No se pudo actualizar la lista de festivos.");
      expect(within(seccion).getByText("Puente")).toBeInTheDocument();
      expect(campoNombre(seccion)).toHaveValue("A medias");
      await usuario.click(within(alerta).getByRole("button", { name: "Reintentar" }));
      await waitFor(() => expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument());
      expect(encabezado(seccion)).toHaveFocus();
    });
  });

  describe("festivo repetido (422)", () => {
    const repetido = validacion("El 2099-05-01 ya es festivo", "fecha");
    const DEL_TRABAJO = festivo({ ...PROPUESTOS[0] });

    it("en el alta de uno recarga la lista y la fecha sale como en el resto de la web", async () => {
      const { usuario, seccion } = await comoAdmin({ [`GET ${RUTA}`]: [lista([PUENTE]), lista([DEL_TRABAJO, PUENTE])], [`POST ${RUTA}`]: repetido });
      await within(seccion).findByText("Puente");
      await agregarUno(usuario, seccion, "2099-05-01", "Trabajo");
      expect(await within(seccion).findByText("Día del Trabajo")).toBeInTheDocument();
      expect(campoFecha(seccion)).toHaveAccessibleDescription("El vie 1 may 2099 ya es festivo");
    });

    it("en el lote deja de proponerse y conserva las marcas de los demás", async () => {
      const tercero = { fecha: "2099-12-25", nombre: "Navidad" };
      const { usuario, seccion } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([], [...PROPUESTOS, tercero]), lista([DEL_TRABAJO], [PROPUESTOS[1], tercero])],
        [`POST ${RUTA}`]: repetido,
      });
      await usuario.click(await botonDescansos(seccion));
      const formulario = within(seccion).getByRole("form", { name: "Descansos obligatorios" });
      await usuario.click(within(formulario).getByRole("checkbox", { name: /Navidad/ }));
      await usuario.click(within(formulario).getByRole("button", { name: "Agregar los marcados" }));
      expect(await within(seccion).findByRole("list", { name: "Próximos" })).toHaveTextContent("Día del Trabajo");
      await waitFor(() => expect(within(formulario).getAllByRole("checkbox")).toHaveLength(2));
      expect(within(formulario).getByRole("checkbox", { name: /Navidad/ })).not.toBeChecked();
      expect(within(formulario).getByRole("checkbox", { name: /Independencia/ })).toBeChecked();
      expect(formulario).toHaveTextContent("El vie 1 may 2099 ya es festivo");
    });

    it("si ya no queda nada que proponer, la lista se cierra, lo dice y no se vuelve a abrir sola", async () => {
      const { usuario, seccion } = await comoAdmin({
        [`GET ${RUTA}`]: [lista([], [PROPUESTOS[0]]), lista([DEL_TRABAJO]), lista([], [PROPUESTOS[0]])],
        [`POST ${RUTA}`]: repetido,
        [`DELETE ${RUTA}/2099-05-01`]: { estado: 200, cuerpo: { ok: true } },
      });
      await usuario.click(await botonDescansos(seccion));
      await usuario.click(within(seccion).getByRole("button", { name: "Agregar los marcados" }));
      const alerta = await within(seccion).findByRole("alert");
      expect(alerta).toHaveTextContent("El vie 1 may 2099 ya es festivo");
      await waitFor(() => expect(alerta).toHaveFocus());
      expect(within(seccion).queryByRole("form", { name: "Descansos obligatorios" })).not.toBeInTheDocument();
      await confirmarQuitar(usuario, seccion, "Día del Trabajo");
      expect(await botonDescansos(seccion)).toBeEnabled();
      expect(within(seccion).queryByRole("form", { name: "Descansos obligatorios" })).not.toBeInTheDocument();
      expect(encabezado(seccion)).toHaveFocus();
    });
  });

  describe("«¿Salir sin guardar?»", () => {
    it("con algo en el alta, «Cambiar nombre» pregunta; al salir se vacía", async () => {
      const { usuario, seccion } = await comoAdmin();
      await within(seccion).findByText("Puente");
      await usuario.type(campoNombre(seccion), "A medias");
      await usuario.click(within(seccion).getByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.click(within(screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Seguir aquí" }));
      expect(campoNombre(seccion)).toHaveValue("A medias");
      expect(within(seccion).queryByLabelText("Nuevo nombre para Puente")).not.toBeInTheDocument();
      await usuario.click(within(seccion).getByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Salir sin guardar" }));
      expect(within(seccion).getByLabelText("Nuevo nombre para Puente")).toBeInTheDocument();
      expect(campoNombre(seccion)).toHaveValue("");
    });

    it("con un nombre a medio cambiar, abrir otro pregunta", async () => {
      const { usuario, seccion } = await comoAdmin();
      await usuario.click(await within(seccion).findByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.type(within(seccion).getByLabelText("Nuevo nombre para Puente"), " largo");
      await usuario.click(within(seccion).getByRole("button", { name: "Cambiar nombre de Navidad" }));
      expect(screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" })).toBeInTheDocument();
    });

    it("con algo en el alta y además un nombre a medio cambiar, pregunta una sola vez", async () => {
      const { usuario, seccion } = await comoAdmin();
      await usuario.click(await within(seccion).findByRole("button", { name: "Cambiar nombre de Puente" }));
      await usuario.type(within(seccion).getByLabelText("Nuevo nombre para Puente"), " largo");
      await usuario.type(campoNombre(seccion), "A medias");
      await usuario.click(within(seccion).getByRole("button", { name: "Cambiar nombre de Navidad" }));
      await usuario.click(within(screen.getByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Salir sin guardar" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(within(seccion).getByLabelText("Nuevo nombre para Navidad")).toBeInTheDocument();
      expect(campoNombre(seccion)).toHaveValue("");
    });
  });

  it("los pasados van del más reciente al más antiguo", async () => {
    const { seccion } = await comoAdmin({
      [`GET ${RUTA}`]: lista([VIEJO, festivo({ fecha: "2021-01-01", nombre: "El de 2021" }), festivo({ fecha: "2022-01-01", nombre: "El de 2022" })]),
    });
    const pasados = await within(seccion).findByRole("list", { name: "Pasados", hidden: true });
    expect([...pasados.querySelectorAll(".lista__nombre")].map((n) => n.textContent)).toEqual(["El de 2022", "El de 2021", "Año Nuevo"]);
  });

  describe("«hoy» es el de la oficina", () => {
    afterEach(() => {
      entorno.TZ = TZ_ORIGINAL;
      vi.useRealTimers();
    });

    it("en Tokio, donde ya es 1 de enero, el 31 de diciembre de Hermosillo sigue siendo próximo y la fecha mínima", async () => {
      entorno.TZ = "Asia/Tokyo";
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-01-01T03:00:00Z"));
      expect(new Date().getDate()).toBe(1);
      const { seccion } = await comoAdmin({ [`GET ${RUTA}`]: lista([festivo({ fecha: "2026-12-31", nombre: "Fin de año" })]) });
      expect(await within(seccion).findByRole("list", { name: "Próximos" })).toHaveTextContent("Fin de año");
      expect(campoFecha(seccion)).toHaveAttribute("min", "2026-12-31");
    });
  });
});
