// Seguimiento › Historial: filtros en la URL, periodo por defecto, alcance, lista por fecha,
// aviso de más de 500, vacíos, error, respuestas tardías y errores de rango en su campo.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { conConsulta } from "../../api/actividades";
import type { Categoria } from "../../api/categorias";
import type { Busqueda, FilaSeguimiento } from "../../api/seguimiento";
import { CLAVE_ALCANCE } from "../../alcance/ProveedorAlcance";
import { aCargoDe, aCargoDelEquipo, aCargoDeVarias } from "../../pruebas/actividades";
import { diferida, type Llamada, type Simulada, simularApi, validacion, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { ANA, PERSONAS_JEFE, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";

const navegador = vi.hoisted(() => ({ guardarArchivo: vi.fn() }));
vi.mock("../../navegador", async (original) => ({ ...(await original<typeof import("../../navegador")>()), guardarArchivo: navegador.guardarArchivo }));

const HOY = "2026-11-17";
const DESDE_30 = "2026-10-19";
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } };

const RESPALDOS: Categoria = { id: 3, equipo_id: 1, nombre: "Respaldos", color: "petroleo" };
const COMPRAS: Categoria = { id: 4, equipo_id: 1, nombre: "Compras", color: "ocre" };
const CATEGORIAS: Simulada = { estado: 200, cuerpo: [COMPRAS, RESPALDOS] };

/** `GET /api/busqueda` con los parámetros en el orden en que los arma el cliente. */
const busq = (parametros: [string, string][]) => `GET ${conConsulta("/api/busqueda", parametros)}`;
const BUSQ_30 = busq([
  ["desde", DESDE_30],
  ["hasta", HOY],
]);
const rutasBusqueda = (llamadas: Llamada[]) => llamadas.filter((l) => l.ruta.startsWith("/api/busqueda")).map((l) => l.ruta);

/** Una fecha de actividad (por omisión, pendiente hoy, propia de Ana, sin categoría). */
function fila(parcial: Partial<FilaSeguimiento> = {}): FilaSeguimiento {
  return {
    serie_id: 1,
    titulo: "Revisar el correo del turno",
    fecha_original: HOY,
    fecha_efectiva: HOY,
    vence: parcial.fecha_efectiva ?? HOY,
    plazo_dias: 1,
    hora: null,
    situacion: "pendiente",
    a_tiempo: null,
    pospuesta: false,
    movida_por: null,
    a_cargo: aCargoDe(YO.id, YO.nombre),
    equipo_nombre: "Operaciones",
    categoria: null,
    prioridad: "media",
    completada_el: null,
    completada_hora: null,
    completada_por: null,
    motivo: null,
    comentario: null,
    serie_eliminada: false,
    cubre_a: null,
    cubierta_por_nombre: null,
    cubierta_por_mi: false,
    ...parcial,
  };
}

function busqueda(filas: FilaSeguimiento[], parcial: Partial<Busqueda> = {}): Simulada {
  const cuerpo: Busqueda = { desde: DESDE_30, hasta: HOY, hoy: HOY, total: filas.length, truncada: false, filas, ...parcial };
  return { estado: 200, cuerpo };
}

/** Con MemoryRouter no hay barra de direcciones: la sonda muestra la cadena de consulta. */
function Consulta() {
  return <span data-testid="consulta">{useLocation().search}</span>;
}
const consulta = () => new URLSearchParams(screen.getByTestId("consulta").textContent ?? "");

/** Abre `ruta` con el reloj del navegador el martes 17 de noviembre de 2026 a las 9:30. */
async function abrir(ruta: string, rutas: Parameters<typeof simularApi>[0], yo: Yo = YO) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 17, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, "GET /api/categorias?equipo=1": CATEGORIAS, ...rutas });
  const app = renderizarApp(ruta, <Consulta />);
  await screen.findByRole("heading", { level: 1, name: "Seguimiento" });
  return { ...api, ...app };
}

/** En celular, periodo, categoría y estado están plegados tras "Periodo y filtros". */
async function abrirFiltros(usuario: ReturnType<typeof renderizarApp>["usuario"]) {
  await usuario.click(screen.getByRole("button", { name: /^Periodo y filtros/ }));
}

const charola = () => screen.getByTestId("seg-charola");
const dia = (nombre: RegExp) => screen.getByRole("region", { name: nombre });
/** El renglón de una actividad: el de su enlace o, si se eliminó, el de su título. */
const renglon = (titulo: string) => (screen.queryByRole("link", { name: titulo }) ?? screen.getByText(titulo)).closest("li") as HTMLElement;

describe("Seguimiento › Historial", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("anuncio_de_la_descarga_se_borra_al_cambiar_los_filtros", async () => {
    const pendientes: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["estado", "pendiente"],
    ];
    const libro: Simulada = {
      estado: 200,
      texto: "PK",
      tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      encabezados: { "Content-Disposition": 'attachment; filename="kairos.xlsx"' },
    };
    const { usuario } = await abrir("/seguimiento", {
      [BUSQ_30]: busqueda([fila()]),
      [busq(pendientes)]: busqueda([fila()]),
      [`GET /api/reportes/xlsx?desde=${DESDE_30}&hasta=${HOY}`]: libro,
    });
    const estado = screen.getByRole("status");
    await waitFor(() => expect(estado).toHaveTextContent("1 fecha de actividad"));
    await usuario.click(screen.getByRole("button", { name: "Descargar Excel" }));
    await waitFor(() => expect(estado).toHaveTextContent("Excel listo: kairos.xlsx."));
    // Otros filtros: la región viva no vuelve a leer la descarga anterior con la nueva cuenta.
    await abrirFiltros(usuario);
    await usuario.selectOptions(screen.getByRole("combobox", { name: "Estado" }), "Pendiente");
    await waitFor(() => expect(estado).toHaveTextContent("1 fecha de actividad"));
    expect(estado).not.toHaveTextContent(/Excel listo/);
  });

  it("una fecha movida por el calendario dice «Pasó del…», sin marcarla como pospuesta", async () => {
    await abrir("/seguimiento", {
      [BUSQ_30]: busqueda([fila({ titulo: "Cerrar la nómina", fecha_original: "2026-11-15", fecha_efectiva: "2026-11-16", movida_por: "domingo" })]),
    });
    await screen.findByRole("link", { name: "Cerrar la nómina" });
    expect(within(renglon("Cerrar la nómina")).getByText("Pasó del 15 de noviembre por ser domingo")).toBeInTheDocument();
    expect(within(renglon("Cerrar la nómina")).queryByText("Pospuesta")).not.toBeInTheDocument();
  });

  it("con plazo de varios días el renglón dice «vence mié 11»; con plazo 1, nada", async () => {
    const conPlazo = fila({ serie_id: 2, titulo: "Cerrar el inventario", fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", vence: "2026-11-11", plazo_dias: 3, situacion: "completada", a_tiempo: true });
    const sinPlazo = fila({ serie_id: 3, titulo: "Revisar el correo del turno", fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09" });
    await abrir("/seguimiento", { [BUSQ_30]: busqueda([conPlazo, sinPlazo]) });
    await waitFor(() => expect(renglon("Cerrar el inventario")).toBeInTheDocument());
    expect(within(renglon("Cerrar el inventario")).getByText("vence mié 11")).toBeInTheDocument();
    expect(within(renglon("Revisar el correo del turno")).queryByText(/vence/)).not.toBeInTheDocument();
  });

  it("filtro_sin_resolver_manda_el_estado_y_el_renglon_lo_dice_en_tinta", async () => {
    const sinResolver: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["estado", "sin_resolver"],
    ];
    const perdida = fila({ serie_id: 3, titulo: "Conciliar accesos", fecha_original: "2026-11-13", fecha_efectiva: "2026-11-13", situacion: "sin_resolver" });
    const { usuario, llamadas } = await abrir("/seguimiento", { [BUSQ_30]: busqueda([fila()]), [busq(sinResolver)]: busqueda([perdida]) });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 fecha de actividad"));
    await abrirFiltros(usuario);
    const estado = screen.getByRole("combobox", { name: "Estado" });
    // "Sin resolver" va justo después de "Atrasada".
    const opciones = within(estado).getAllByRole("option").map((o) => o.textContent);
    expect(opciones.slice(opciones.indexOf("Atrasada"), opciones.indexOf("Atrasada") + 2)).toStrictEqual(["Atrasada", "Sin resolver"]);
    await usuario.selectOptions(estado, "Sin resolver");
    expect(consulta().get("estado")).toBe("sin_resolver");
    await waitFor(() => expect(rutasBusqueda(llamadas).at(-1)).toContain("estado=sin_resolver"));
    await screen.findByRole("link", { name: "Conciliar accesos" });
    const r = renglon("Conciliar accesos");
    expect(r).toHaveClass("hist--sin-resolver");
    expect(r).not.toHaveClass("hist--atrasada");
    const marca = within(r).getByText("Sin resolver");
    expect(marca).toHaveClass("marca-sin-resolver");
    expect(marca).not.toHaveClass("marca-atraso");
  });

  it("estado_sin_resolver_desde_la_url_se_respeta", async () => {
    const desdeUrl: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["estado", "sin_resolver"],
    ];
    const { llamadas, usuario } = await abrir(`/seguimiento?${new URLSearchParams(desdeUrl)}`, { [busq(desdeUrl)]: busqueda([]) });
    await waitFor(() => expect(rutasBusqueda(llamadas)).toContain(conConsulta("/api/busqueda", desdeUrl)));
    await abrirFiltros(usuario);
    expect(screen.getByRole("combobox", { name: "Estado" })).toHaveValue("sin_resolver");
  });

  it("lee_y_escribe_los_filtros_en_la_url", async () => {
    const desdeUrl: [string, string][] = [
      ["desde", "2026-11-01"],
      ["hasta", HOY],
      ["texto", "respaldo"],
      ["categoria", "3"],
      ["estado", "tarde"],
    ];
    const { llamadas, usuario } = await abrir(`/seguimiento?${new URLSearchParams(desdeUrl)}`, { [busq(desdeUrl)]: busqueda([]) });
    await waitFor(() => expect(rutasBusqueda(llamadas)).toContain(conConsulta("/api/busqueda", desdeUrl)));

    await abrirFiltros(usuario);
    expect(screen.getByRole("searchbox", { name: "Buscar" })).toHaveValue("respaldo");
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-01");
    expect(screen.getByLabelText("Hasta")).toHaveValue(HOY);
    expect(screen.getByRole("button", { name: "Este mes" })).toHaveAttribute("aria-pressed", "true");
    await screen.findByRole("option", { name: "Respaldos" });
    expect(screen.getByRole("combobox", { name: "Categoría" })).toHaveValue("3");
    expect(screen.getByRole("combobox", { name: "Estado" })).toHaveValue("tarde");
    // Las pestañas conservan la búsqueda.
    expect(screen.getByRole("link", { name: "Estadísticas" })).toHaveAttribute("href", `/seguimiento/estadisticas?${new URLSearchParams(desdeUrl)}`);

    // Una lista cambia la URL y vuelve a pedir.
    await usuario.selectOptions(screen.getByRole("combobox", { name: "Estado" }), "Pendiente");
    expect(consulta().get("estado")).toBe("pendiente");
    await waitFor(() => expect(rutasBusqueda(llamadas).at(-1)).toContain("estado=pendiente"));

    // Con Enter el texto se manda en seguida.
    const buscar = screen.getByRole("searchbox", { name: "Buscar" });
    await usuario.clear(buscar);
    await usuario.type(buscar, "disco{Enter}");
    expect(consulta().get("texto")).toBe("disco");

    // Sin Enter, al dejar de escribir 300 ms. Que aún no cambió solo se puede afirmar si teclear
    // tardó menos que la espera; con la máquina cargada puede tardar más.
    const antesDeTeclear = performance.now();
    await usuario.type(buscar, "s");
    if (performance.now() - antesDeTeclear < 250) expect(consulta().get("texto")).toBe("disco");
    await waitFor(() => expect(consulta().get("texto")).toBe("discos"));

    // Un atajo pone el periodo.
    await usuario.click(screen.getByRole("button", { name: "Mes pasado" }));
    expect(consulta().get("desde")).toBe("2026-10-01");
    expect(consulta().get("hasta")).toBe("2026-10-31");
    expect(screen.getByRole("button", { name: "Mes pasado" })).toHaveAttribute("aria-pressed", "true");

    // Las fechas a mano.
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-10-05" } });
    expect(consulta().get("desde")).toBe("2026-10-05");
    expect(consulta().get("categoria")).toBe("3");
  });

  it("periodo_por_defecto_30_dias", async () => {
    const { llamadas, usuario } = await abrir("/seguimiento", { [BUSQ_30]: busqueda([]) });
    await waitFor(() => expect(rutasBusqueda(llamadas)).toStrictEqual([`/api/busqueda?desde=${DESDE_30}&hasta=${HOY}`]));
    expect(screen.getByText("Tus actividades, del lunes 19 de octubre al martes 17 de noviembre")).toBeInTheDocument();
    await abrirFiltros(usuario);
    expect(screen.getByRole("button", { name: "Últimos 30 días" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Desde")).toHaveValue(DESDE_30);
    expect(screen.getByLabelText("Hasta")).toHaveValue(HOY);
    // El resumen en texto (el de celular) lo dice.
    expect(screen.getByText("Últimos 30 días", { selector: "strong" })).toBeInTheDocument();
  });

  it("espera_el_alcance_listo_antes_de_pedir", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: YO_JEFE.id, alcance: { tipo: "persona", id: ANA.id } }));
    const personas = diferida<Simulada>();
    const deAna = fila({ serie_id: 2, titulo: "Conciliar la caja chica", a_cargo: aCargoDe(ANA.id, ANA.nombre) });
    const { llamadas } = await abrir(
      "/seguimiento",
      {
        "GET /api/personas": () => personas.promesa,
        [busq([
          ["desde", DESDE_30],
          ["hasta", HOY],
          ["usuario", String(ANA.id)],
        ])]: busqueda([deAna]),
      },
      YO_JEFE,
    );
    // Mientras se comprueba que Ana siga en las personas, no se pide nada de ella.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(rutasBusqueda(llamadas)).toStrictEqual([]);

    await act(async () => personas.resolver(PERSONAS_JEFE));
    await waitFor(() => expect(rutasBusqueda(llamadas)).toStrictEqual([`/api/busqueda?desde=${DESDE_30}&hasta=${HOY}&usuario=${ANA.id}`]));
    expect(await screen.findByRole("link", { name: "Conciliar la caja chica" })).toBeInTheDocument();
    // Otro alcance: cada renglón dice de quién es.
    expect(renglon("Conciliar la caja chica")).toHaveTextContent("A cargo de Ana López");
    expect(screen.getByText(/^Actividades de Ana López, del /)).toBeInTheDocument();
  });

  it("agrupa_por_fecha_y_enlaza_al_detalle", async () => {
    const filas = [
      fila({ serie_id: 2, titulo: "Verificar el respaldo nocturno", hora: "08:00", situacion: "completada", a_tiempo: true, completada_el: HOY, completada_hora: "08:12", categoria: { id: 3, nombre: "Respaldos", color: "petroleo" } }),
      fila({ serie_id: 4, titulo: "Preparar el reporte mensual", hora: "11:00", fecha_original: "2026-11-12", pospuesta: true, motivo: "Faltaban los datos." }),
      fila({ serie_id: 5, titulo: "Cotizar cables de red", hora: "15:00", fecha_original: "2026-11-16", fecha_efectiva: "2026-11-16", situacion: "atrasada" }),
      fila({ serie_id: 6, titulo: "Revisar el registro de errores", hora: "12:00", fecha_original: "2026-11-16", fecha_efectiva: "2026-11-16", situacion: "completada", a_tiempo: false, completada_el: HOY, completada_hora: "10:20" }),
      fila({ serie_id: 7, titulo: "Revisar las licencias", fecha_original: "2026-11-16", fecha_efectiva: "2026-11-16", situacion: "completada", a_tiempo: true, completada_el: "2026-11-16", completada_hora: "09:50", serie_eliminada: true }),
      fila({ serie_id: 8, titulo: "Respaldo semanal del área", fecha_original: "2026-11-16", fecha_efectiva: "2026-11-16", situacion: "omitida", motivo: "El servidor está en mantenimiento." }),
    ];
    await abrir("/seguimiento", { [BUSQ_30]: busqueda(filas) });
    await screen.findByRole("link", { name: "Verificar el respaldo nocturno" });

    // Dos días, del más reciente al más antiguo, cada uno con su cuenta.
    const dias = within(charola()).getAllByRole("region");
    expect(dias).toHaveLength(2);
    expect(dias[0]).toHaveAccessibleName("Martes 17 de noviembre · Hoy, 2 fechas");
    expect(within(dias[0]).getByText("2 fechas")).toBeInTheDocument();
    expect(dias[1]).toHaveAccessibleName("Lunes 16 de noviembre, 4 fechas");
    expect(screen.getByRole("status")).toHaveTextContent("6 fechas de actividad");

    // El enlace abre el detalle en esa fecha (la original si se pospuso).
    const hoy = dia(/^Martes 17/);
    expect(within(hoy).getByRole("link", { name: "Verificar el respaldo nocturno" })).toHaveAttribute("href", "/actividad/2?fecha=2026-11-17");
    expect(within(hoy).getByRole("link", { name: "Preparar el reporte mensual" })).toHaveAttribute("href", "/actividad/4?fecha=2026-11-12");

    // El estado en palabra.
    expect(renglon("Verificar el respaldo nocturno")).toHaveTextContent(/Hecha 08:12/);
    expect(renglon("Verificar el respaldo nocturno")).toHaveTextContent(/A tiempo/);
    expect(renglon("Verificar el respaldo nocturno")).toHaveTextContent(/Categoría: Respaldos/);
    expect(renglon("Preparar el reporte mensual")).toHaveTextContent(/Pendiente/);
    expect(renglon("Preparar el reporte mensual")).toHaveTextContent(/Pospuesta desde jue 12 nov/);
    expect(renglon("Preparar el reporte mensual")).toHaveTextContent(/Faltaban los datos\./);
    expect(renglon("Cotizar cables de red")).toHaveTextContent(/Atrasada/);
    expect(renglon("Revisar el registro de errores")).toHaveTextContent(/Hecha 17 nov 10:20/);
    expect(renglon("Revisar el registro de errores")).toHaveTextContent(/Tarde/);
    expect(renglon("Respaldo semanal del área")).toHaveTextContent(/Omitida/);
    expect(renglon("Respaldo semanal del área")).toHaveTextContent(/El servidor está en mantenimiento\./);

    // Una actividad eliminada sigue, sin enlace.
    expect(screen.queryByRole("link", { name: "Revisar las licencias" })).not.toBeInTheDocument();
    expect(renglon("Revisar las licencias")).toHaveTextContent(/Actividad eliminada/);

    // Lo propio no repite el responsable.
    expect(charola()).not.toHaveTextContent("A cargo de");
  });

  it("lo compartido dice «con …» o el equipo con su icono; «por Diego» junto al sello si la marcó otra persona", async () => {
    const DIEGO = { id: 9, nombre: "Diego Robles" };
    const hecha = { situacion: "completada" as const, a_tiempo: true, completada_el: HOY, completada_hora: "08:12" };
    const filas = [
      fila({ serie_id: 2, titulo: "Revisar alertas", hora: "08:00", a_cargo: aCargoDeVarias({ id: YO.id, nombre: YO.nombre }, DIEGO), ...hecha, completada_por: DIEGO }),
      fila({ serie_id: 3, titulo: "Revisar la cola", hora: "09:00", a_cargo: aCargoDelEquipo(1, "Operaciones"), ...hecha, completada_por: { id: YO.id, nombre: YO.nombre } }),
      fila({ serie_id: 4, titulo: "Lo mío", hora: "10:00", ...hecha, completada_por: { id: YO.id, nombre: YO.nombre } }),
      // Otra persona con el mismo nombre que quien mira: se compara por id, así que sí dice «por».
      fila({ serie_id: 5, titulo: "Homónima", hora: "11:00", a_cargo: aCargoDeVarias({ id: YO.id, nombre: YO.nombre }, DIEGO), ...hecha, completada_por: { id: 99, nombre: YO.nombre } }),
    ];
    await abrir("/seguimiento", { [BUSQ_30]: busqueda(filas) });
    await screen.findByRole("link", { name: "Revisar alertas" });

    const alertas = renglon("Revisar alertas");
    const dato = alertas.querySelector("li.persona") as HTMLElement;
    expect(dato).toHaveClass("persona--varias");
    expect(within(dato).getByText("con Diego")).toHaveAttribute("aria-hidden", "true");
    expect(within(dato).getByText("A cargo de Ana López (tú) y Diego Robles")).toHaveClass("solo-lector");
    const por = alertas.querySelector(".sello-firma__por") as HTMLElement;
    expect(por).toHaveTextContent(/^por Diegopor Diego Robles$/);
    expect(within(por).getByText("por Diego")).toHaveAttribute("aria-hidden", "true");

    // La marcó quien mira: sin «por».
    const cola = renglon("Revisar la cola");
    expect(cola.querySelector("li.persona")).toHaveClass("persona--equipo");
    expect(cola).toHaveTextContent("Equipo Operaciones");
    expect(cola.querySelector(".sello-firma__por")).toBeNull();
    // Lo que lleva solo quien mira no dice quién.
    expect(renglon("Lo mío").querySelector("li.persona")).toBeNull();
    expect(renglon("Homónima").querySelector(".sello-firma__por")).toHaveTextContent(/^por Ana/);
  });

  it("viendo a otra persona, la que la lleva sola y la marcó no repite «por»; la que marcó otra, sí", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: YO_JEFE.id, alcance: { tipo: "persona", id: ANA.id } }));
    const hecha = { situacion: "completada" as const, a_tiempo: true, completada_el: HOY, completada_hora: "08:12" };
    const filas = [
      fila({ serie_id: 2, titulo: "Conciliar la caja chica", a_cargo: aCargoDe(ANA.id, ANA.nombre), ...hecha, completada_por: { id: ANA.id, nombre: ANA.nombre } }),
      fila({ serie_id: 3, titulo: "Revisar alertas", a_cargo: aCargoDeVarias({ id: ANA.id, nombre: ANA.nombre }, { id: 9, nombre: "Diego Robles" }), ...hecha, completada_por: { id: 9, nombre: "Diego Robles" } }),
    ];
    await abrir(
      "/seguimiento",
      {
        "GET /api/personas": PERSONAS_JEFE,
        [busq([
          ["desde", DESDE_30],
          ["hasta", HOY],
          ["usuario", String(ANA.id)],
        ])]: busqueda(filas),
      },
      YO_JEFE,
    );
    await screen.findByRole("link", { name: "Conciliar la caja chica" });
    expect(renglon("Conciliar la caja chica").querySelector(".sello-firma__por")).toBeNull();
    expect(renglon("Revisar alertas")).toHaveTextContent("Ana y Diego");
    expect(renglon("Revisar alertas").querySelector(".sello-firma__por")).toHaveTextContent(/^por Diego/);
  });

  it("historial_dice_cubre_a: lo propio «Cubre a Laura»; viendo al equipo, «Ana cubre a Laura»", async () => {
    const laura = aCargoDe(2, "Laura Méndez");
    const cubierta = fila({ serie_id: 2, titulo: "Reporte diario de caja", a_cargo: laura, cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López" });
    await abrir("/seguimiento", { [BUSQ_30]: busqueda([cubierta, fila({ serie_id: 3, titulo: "Lo mío" })]) });
    await screen.findByRole("link", { name: "Reporte diario de caja" });
    const deCaja = renglon("Reporte diario de caja");
    expect(within(deCaja).getByText("Cubre a Laura")).toBeInTheDocument();
    // El texto ya dice de quién es: sin el dato aparte de la titular.
    expect(deCaja.querySelector("li.persona")).toBeNull();
    expect(within(renglon("Lo mío")).queryByText(/[Cc]ubre a/)).not.toBeInTheDocument();
  });

  it("viendo al equipo, la fecha cubierta dice «Ana cubre a Laura»", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: YO_JEFE.id, alcance: { tipo: "equipo", id: 1 } }));
    const cubierta = fila({ serie_id: 2, titulo: "Reporte diario de caja", a_cargo: aCargoDe(2, "Laura Méndez"), cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López" });
    await abrir(
      "/seguimiento",
      {
        "GET /api/personas": PERSONAS_JEFE,
        [busq([
          ["desde", DESDE_30],
          ["hasta", HOY],
          ["equipo", "1"],
        ])]: busqueda([cubierta]),
      },
      YO_JEFE,
    );
    await screen.findByRole("link", { name: "Reporte diario de caja" });
    expect(within(renglon("Reporte diario de caja")).getByText("Ana cubre a Laura")).toBeInTheDocument();
  });

  it("marca lo encontrado por el texto, sin distinguir mayúsculas ni acentos", async () => {
    const consultaTexto: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["texto", "respaldo"],
    ];
    const encontrada = fila({ serie_id: 2, titulo: "Copiar el RESPALDO semanal", comentario: "Se dejó respáldo de la lista." });
    await abrir(`/seguimiento?texto=respaldo`, { [busq(consultaTexto)]: busqueda([encontrada]) });
    await screen.findByRole("link", { name: "Copiar el RESPALDO semanal" });
    const marcas = renglon("Copiar el RESPALDO semanal").querySelectorAll("mark");
    expect([...marcas].map((m) => m.textContent)).toStrictEqual(["RESPALDO", "respáldo"]);
  });

  it("aviso_de_truncada", async () => {
    const filas = [fila({ serie_id: 2, titulo: "Lo más reciente" }), fila({ serie_id: 3, titulo: "Lo más antiguo que cabe", fecha_original: "2026-09-03", fecha_efectiva: "2026-09-03" })];
    await abrir("/seguimiento", { [BUSQ_30]: busqueda(filas, { total: 1984, truncada: true }) });
    await screen.findByRole("link", { name: "Lo más reciente" });
    expect(within(charola()).getByText(/^Se muestran las/)).toHaveTextContent("Se muestran las 2 más recientes de 1 984. Para ver las demás, acota el periodo o los filtros. El Excel y el PDF sí llevan todas.");
    expect(within(charola()).getByText(/^Hasta aquí/)).toHaveTextContent("Hasta aquí las 2 más recientes (desde el jueves 3 de septiembre). Acota el periodo para ver las anteriores.");
    expect(screen.getByRole("status")).toHaveTextContent("1 984 fechas de actividad");
    // El separador de miles es un espacio que no se parte (toHaveTextContent lo normaliza).
    expect(screen.getByRole("status").textContent).toContain("1 984");
  });

  it("vacio_con_y_sin_filtros", async () => {
    const conFiltros: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["texto", "inventario"],
      ["categoria", "4"],
    ];
    const { usuario } = await abrir("/seguimiento?texto=inventario&categoria=4", {
      [busq(conFiltros)]: busqueda([]),
      [BUSQ_30]: busqueda([]),
    });
    expect(await screen.findByText("Nada coincide con «inventario» en Compras")).toBeInTheDocument();
    expect(within(charola()).getByText("Prueba con otra palabra, otra categoría o un periodo más largo.")).toBeInTheDocument();

    await usuario.click(within(charola()).getByRole("button", { name: "Quitar filtros" }));
    expect(consulta().get("texto")).toBeNull();
    expect(consulta().get("categoria")).toBeNull();
    expect(await screen.findByText("No hay actividades en este periodo")).toBeInTheDocument();
    expect(within(charola()).getByText("Del lunes 19 de octubre al martes 17 de noviembre no te tocó nada.")).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Buscar" })).toHaveValue("");
  });

  it("vacío sin filtros en otro periodo ofrece volver a los últimos 30 días", async () => {
    const febrero: [string, string][] = [
      ["desde", "2026-02-02"],
      ["hasta", "2026-02-08"],
    ];
    const { usuario } = await abrir(`/seguimiento?${new URLSearchParams(febrero)}`, { [busq(febrero)]: busqueda([], { desde: "2026-02-02", hasta: "2026-02-08" }), [BUSQ_30]: busqueda([]) });
    expect(await screen.findByText("Del lunes 2 al domingo 8 de febrero no te tocó nada.")).toBeInTheDocument();
    await usuario.click(within(charola()).getByRole("button", { name: "Ver los últimos 30 días" }));
    expect(consulta().get("desde")).toBe(DESDE_30);
    expect(consulta().get("hasta")).toBe(HOY);
  });

  it("error_con_reintentar", async () => {
    const { usuario } = await abrir("/seguimiento", { [BUSQ_30]: [FALLO, busqueda([fila({ titulo: "Ya cargó" })])] });
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudo cargar el historial");
    expect(alerta).toHaveTextContent("Algo falló");
    await usuario.click(within(alerta).getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("link", { name: "Ya cargó" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("respuesta_tardia_no_pisa_la_nueva", async () => {
    const lenta = diferida<Simulada>();
    const conEstado: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["estado", "omitida"],
    ];
    const { usuario } = await abrir("/seguimiento", {
      [BUSQ_30]: () => lenta.promesa,
      [busq(conEstado)]: busqueda([fila({ titulo: "La de ahora", situacion: "omitida" })]),
    });
    expect(screen.getByRole("status")).toHaveTextContent("Cargando el historial…");
    await abrirFiltros(usuario);
    await usuario.selectOptions(screen.getByRole("combobox", { name: "Estado" }), "Omitida");
    expect(await screen.findByRole("link", { name: "La de ahora" })).toBeInTheDocument();

    await act(async () => lenta.resolver(busqueda([fila({ titulo: "La de antes" })])));
    expect(screen.queryByRole("link", { name: "La de antes" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "La de ahora" })).toBeInTheDocument();
  });

  it("rango_invalido_muestra_el_error_en_el_campo", async () => {
    const { llamadas, usuario } = await abrir("/seguimiento?desde=2025-09-01&hasta=2026-11-17", {});
    // Los filtros se abren solos para que el error se vea en celular.
    const hasta = await screen.findByLabelText("Hasta");
    expect(hasta).toBeVisible();
    expect(hasta).toHaveAttribute("aria-invalid", "true");
    expect(hasta).toHaveAccessibleDescription("El periodo pasa de 366 días.");
    expect(rutasBusqueda(llamadas)).toStrictEqual([]);
    expect(within(charola()).getByText("Revisa el periodo o los filtros")).toBeInTheDocument();

    // "Hasta" antes que "Desde".
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-20" } });
    expect(screen.getByLabelText("Hasta")).toHaveAccessibleDescription("«Hasta» no puede ser anterior a «Desde».");
    expect(rutasBusqueda(llamadas)).toStrictEqual([]);

    // Corregido, se pide.
    await usuario.click(screen.getByRole("button", { name: "Últimos 30 días" }));
    expect(screen.getByLabelText("Hasta")).not.toHaveAttribute("aria-invalid");
    await waitFor(() => expect(rutasBusqueda(llamadas)).toStrictEqual([`/api/busqueda?desde=${DESDE_30}&hasta=${HOY}`]));
  });

  it("un 422 del servidor se ve en su campo", async () => {
    const conTexto: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["texto", "x"],
    ];
    await abrir("/seguimiento?texto=x", { [busq(conTexto)]: validacion("El texto no puede pasar de 100 caracteres", "texto") });
    const buscar = screen.getByRole("searchbox", { name: "Buscar" });
    await waitFor(() => expect(buscar).toHaveAttribute("aria-invalid", "true"));
    expect(buscar).toHaveAccessibleDescription(/El texto no puede pasar de 100 caracteres/);
    expect(within(charola()).getByText("Revisa el periodo o los filtros")).toBeInTheDocument();
  });
});
