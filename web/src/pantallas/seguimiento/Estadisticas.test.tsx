// Seguimiento › Estadísticas: resumen en frase, gráficas con su tabla de cifras, por persona solo
// con alcance de equipo, rachas, carga, vacío y error. En jsdom no hay lienzo: ECharts se simula.
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conConsulta } from "../../api/actividades";
import type { Estadisticas, GrupoPersona, Resumen } from "../../api/seguimiento";
import { CLAVE_ALCANCE } from "../../alcance/ProveedorAlcance";
import { diferida, type Llamada, type Simulada, simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { PERSONAS_JEFE, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";
// La pestaña se carga con `lazy()`. Importarla aquí evita que la primera prueba del archivo pague la
// transformación del módulo dentro del segundo que espera `findBy…` (fallaba con la máquina cargada).
import "./Estadisticas";

const echarts = vi.hoisted(() => ({ init: vi.fn(), setOption: vi.fn(), dispose: vi.fn(), resize: vi.fn() }));
vi.mock("./bibliotecas", () => ({
  cargarECharts: () => Promise.resolve({ init: echarts.init }),
  cargarJsPdf: () => Promise.reject(new Error("no se usa aquí")),
}));

const HOY = "2026-11-17";
const DESDE_30 = "2026-10-19";
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } };
const SIN_CATEGORIAS: Simulada = { estado: 200, cuerpo: [] };

const est = (parametros: [string, string][]) => `GET ${conConsulta("/api/estadisticas", parametros)}`;
const EST_30 = est([
  ["desde", DESDE_30],
  ["hasta", HOY],
]);
const EST_EQUIPO = est([
  ["desde", DESDE_30],
  ["hasta", HOY],
  ["equipo", "1"],
]);
const rutasEst = (llamadas: Llamada[]) => llamadas.filter((l) => l.ruta.startsWith("/api/estadisticas")).map((l) => l.ruta);

function resumen(parcial: Partial<Resumen> = {}): Resumen {
  return { esperadas: 504, completadas: 429, a_tiempo: 393, tarde: 36, omitidas: 23, sin_resolver: 52, porcentaje: 429 / 481, ...parcial };
}
const NADA = resumen({ esperadas: 0, completadas: 0, a_tiempo: 0, tarde: 0, omitidas: 0, sin_resolver: 0, porcentaje: null });

const persona = (id: number, nombre: string, r: Partial<Resumen> = {}, como_suplente: Resumen | null = null): GrupoPersona => ({ id, nombre, color: null, resumen: resumen(r), como_suplente });

function estadisticas(parcial: Partial<Estadisticas> = {}): Simulada {
  const cuerpo: Estadisticas = {
    desde: DESDE_30,
    hasta: HOY,
    hoy: HOY,
    total: resumen(),
    por_semana: [
      { desde: "2026-10-19", hasta: "2026-10-25", resumen: resumen({ esperadas: 46, omitidas: 2, a_tiempo: 36, tarde: 4, completadas: 40, sin_resolver: 4, porcentaje: 40 / 44 }) },
      { desde: "2026-11-16", hasta: "2026-11-22", resumen: resumen({ esperadas: 14, omitidas: 0, a_tiempo: 9, tarde: 0, completadas: 9, sin_resolver: 5, porcentaje: 9 / 14 }) },
    ],
    por_mes: [
      { desde: "2026-10-19", hasta: "2026-10-31", resumen: resumen({ esperadas: 60 }) },
      { desde: "2026-11-01", hasta: "2026-11-30", resumen: resumen({ esperadas: 106 }) },
    ],
    por_persona: [persona(7, "Ana López"), persona(9, "Diego Robles")],
    por_categoria: [{ id: 3, nombre: "Respaldos", color: "petroleo", resumen: resumen() }],
    rachas: [
      { serie_id: 2, titulo: "Verificar el respaldo nocturno", responsable_nombre: "Ana López", dias: 366, tope: true },
      { serie_id: 4, titulo: "Revisar las solicitudes de soporte", responsable_nombre: "Diego Robles", dias: 58, tope: false },
      { serie_id: 5, titulo: "Registrar la temperatura", responsable_nombre: "Diego Robles", dias: 1, tope: false },
    ],
    ...parcial,
  };
  return { estado: 200, cuerpo };
}

/** Abre `ruta` con el reloj del navegador el martes 17 de noviembre de 2026 a las 9:30. */
async function abrir(ruta: string, rutas: Parameters<typeof simularApi>[0], yo: Yo = YO) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 17, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, "GET /api/categorias?equipo=1": SIN_CATEGORIAS, ...rutas });
  const app = renderizarApp(ruta);
  await screen.findByRole("heading", { level: 1, name: "Seguimiento" });
  return { ...api, ...app };
}

const charola = () => screen.getByTestId("seg-charola");
const figura = (nombre: string) => screen.getByRole("figure", { name: nombre });

describe("Seguimiento › Estadísticas", () => {
  beforeEach(() => {
    echarts.init.mockImplementation(() => ({ setOption: echarts.setOption, dispose: echarts.dispose, resize: echarts.resize }));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("resumen_en_frase_y_cuenta_de_fechas", async () => {
    await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    const frase = await screen.findByText(/cumpliste el/i);
    expect(frase).toHaveTextContent("Cumpliste el 89 %: completaste 429 de 481 fechas, 36 de ellas tarde.");
    expect(screen.getByText(/siguen sin resolver/).closest("p")).toHaveTextContent("Del lunes 19 de octubre a hoy. 52 siguen sin resolver; 23 se omitieron y no cuentan.");
    expect(screen.getByRole("status")).toHaveTextContent("504 fechas esperadas hasta hoy");
    // La semana en curso explica por qué baja.
    expect(screen.getByText("La semana en curso cuenta lo de hoy aunque todavía esté a tiempo.")).toBeInTheDocument();
  });

  it("tabla_de_datos_acompania_cada_grafica", async () => {
    const { usuario } = await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    await screen.findByRole("figure", { name: "Por semana" });
    for (const nombre of ["A tiempo contra tarde", "Por semana", "Por mes", "Por categoría"]) {
      const f = figura(nombre);
      // La tabla está siempre en el documento (para lector de pantalla), con su título.
      expect(within(f).getByRole("table")).toBeInTheDocument();
      // "Ver cifras" la muestra; empieza oculta.
      const boton = within(f).getByRole("button", { name: /^Ver cifras/ });
      expect(boton).toHaveAttribute("aria-expanded", "false");
    }
    // Cada gráfica se dibujó con ECharts (cinta, semana, mes y categoría).
    await waitFor(() => expect(echarts.init).toHaveBeenCalledTimes(4));
    expect(echarts.setOption).toHaveBeenCalled();
    // El lienzo es decorativo frente a su tabla, que dice lo mismo.
    const semana = figura("Por semana");
    const tabla = within(semana).getByRole("table", { name: /Cumplimiento por semana/ });
    expect(within(tabla).getByRole("rowheader", { name: "16 nov–hoy" })).toBeInTheDocument();
    const enCurso = within(tabla).getByRole("rowheader", { name: "16 nov–hoy" }).closest("tr") as HTMLElement;
    expect(within(enCurso).getAllByRole("cell").map((c) => c.textContent)).toStrictEqual(["14", "0", "9", "0", "5", "64 %"]);
    expect(within(tabla).getByRole("rowheader", { name: "Total" })).toBeInTheDocument();

    await usuario.click(within(semana).getByRole("button", { name: /^Ver cifras/ }));
    const ocultar = within(semana).getByRole("button", { name: /^Ocultar cifras/ });
    expect(ocultar).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(ocultar.getAttribute("aria-controls") ?? "")).toContainElement(tabla);

    // La cinta: a tiempo y tarde del total con su parte.
    const cinta = within(figura("A tiempo contra tarde")).getByRole("table");
    expect(within(cinta).getByRole("rowheader", { name: "Tarde" }).closest("tr")).toHaveTextContent("Tarde368 %");
  });

  it("tabla_oculta_no_es_region", async () => {
    const { usuario } = await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    const semana = await screen.findByRole("figure", { name: "Por semana" });
    // Ocultas, las tablas no suman puntos de referencia al lector de pantalla.
    expect(screen.queryAllByRole("region", { name: /^Cifras/ })).toStrictEqual([]);
    await usuario.click(within(semana).getByRole("button", { name: /^Ver cifras/ }));
    const region = within(semana).getByRole("region", { name: "Cifras por semana" });
    expect(region).toContainElement(within(semana).getByRole("table"));
    expect(screen.getAllByRole("region", { name: /^Cifras/ })).toStrictEqual([region]);
    await usuario.click(within(semana).getByRole("button", { name: /^Ocultar cifras/ }));
    expect(screen.queryAllByRole("region", { name: /^Cifras/ })).toStrictEqual([]);
  });

  it("lo sin resolver lleva al historial filtrado; en la tabla oculta no entra al teclado", async () => {
    const { usuario } = await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    const enlace = await screen.findByRole("link", { name: "Ver las «Sin resolver» en el historial" });
    expect(enlace).toHaveAttribute("href", expect.stringMatching(/^\/seguimiento\?desde=.+&hasta=.+&estado=sin_resolver$/));
    const figuraCategoria = screen.getByRole("figure", { name: "Por categoría" });
    const [cifraEnlace] = within(figuraCategoria).getAllByRole("link", { name: /ver en el historial/ });
    expect(cifraEnlace).toHaveAttribute("href", expect.stringMatching(/categoria=.+&estado=sin_resolver$/));
    expect(cifraEnlace).toHaveAttribute("tabindex", "-1");
    await usuario.click(within(figuraCategoria).getByRole("button", { name: /^Ver cifras/ }));
    expect(cifraEnlace).not.toHaveAttribute("tabindex");
  });

  it("por_persona_solo_con_alcance_de_equipo", async () => {
    // "Mis actividades": no hay gráfica por persona.
    await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    await screen.findByRole("figure", { name: "Por semana" });
    expect(screen.queryByRole("figure", { name: "Por persona" })).not.toBeInTheDocument();
  });

  it("por_persona_con_alcance_de_equipo", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: YO_JEFE.id, alcance: { tipo: "equipo", id: 1 } }));
    const { llamadas } = await abrir("/seguimiento/estadisticas", { "GET /api/personas": PERSONAS_JEFE, [EST_EQUIPO]: estadisticas() }, YO_JEFE);
    const porPersona = await screen.findByRole("figure", { name: "Por persona" });
    expect(within(porPersona).getByRole("rowheader", { name: "Diego Robles" })).toBeInTheDocument();
    expect(rutasEst(llamadas)).toStrictEqual([`/api/estadisticas?desde=${DESDE_30}&hasta=${HOY}&equipo=1`]);
    expect(screen.getByText(/cumplió el/)).toHaveTextContent(/^El equipo cumplió el 89 %: completó 429 de 481 fechas/);
  });

  it("estadisticas_linea_como_suplente", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: YO_JEFE.id, alcance: { tipo: "equipo", id: 1 } }));
    const cubrio = resumen({ esperadas: 4, completadas: 2, a_tiempo: 2, tarde: 0, omitidas: 0, sin_resolver: 2, porcentaje: 0.5 });
    await abrir(
      "/seguimiento/estadisticas",
      { "GET /api/personas": PERSONAS_JEFE, [EST_EQUIPO]: estadisticas({ por_persona: [persona(7, "Ana López", {}, cubrio), persona(9, "Diego Robles")] }) },
      YO_JEFE,
    );
    const porPersona = await screen.findByRole("figure", { name: "Por persona" });
    const tabla = within(porPersona).getByRole("table");
    // Debajo de Ana, su línea "como suplente" con sus conteos; Diego no cubrió a nadie.
    expect(within(tabla).getAllByRole("rowheader").map((c) => c.textContent)).toStrictEqual(["Ana López", "Ana López, como suplente", "Diego Robles"]);
    const linea = within(tabla).getByRole("rowheader", { name: "Ana López, como suplente" });
    expect(within(linea).getByText("como suplente")).toBeVisible();
    expect(within(linea.closest("tr") as HTMLElement).getAllByRole("cell").map((c) => c.textContent)).toStrictEqual(["4", "0", "2", "0", "2", "50 %"]);
  });

  it("rachas_con_tope_dicen_mas_de_un_ano", async () => {
    await abrir("/seguimiento/estadisticas", { [EST_30]: estadisticas() });
    const rachas = await screen.findByRole("region", { name: "Rachas de actividades diarias" });
    const renglones = within(rachas).getAllByRole("listitem");
    expect(renglones[0]).toHaveTextContent("Verificar el respaldo nocturnoAna Lópezmás de un año");
    expect(renglones[0]).not.toHaveTextContent("366");
    expect(renglones[1]).toHaveTextContent("58 días");
    expect(renglones[2]).toHaveTextContent("1 día");
    expect(within(rachas).getByRole("link", { name: "Verificar el respaldo nocturno" })).toHaveAttribute("href", "/actividad/2");
  });

  it("texto_o_estado_no_cambian_las_estadisticas", async () => {
    const consulta: [string, string][] = [
      ["desde", DESDE_30],
      ["hasta", HOY],
      ["texto", "respaldo"],
      ["estado", "tarde"],
    ];
    const { llamadas } = await abrir(`/seguimiento/estadisticas?${new URLSearchParams(consulta)}`, { [EST_30]: estadisticas() });
    await screen.findByRole("figure", { name: "Por semana" });
    // La API usa solo periodo, alcance y categoría.
    expect(rutasEst(llamadas)).toStrictEqual([`/api/estadisticas?desde=${DESDE_30}&hasta=${HOY}`]);
    expect(within(charola()).getByText(/solo filtran el historial/)).toHaveTextContent(
      "Las estadísticas usan el periodo, de quién y la categoría. El texto («respaldo») y el estado («Tarde») solo filtran el historial y los reportes.",
    );
  });

  it("carga_vacio_y_error", async () => {
    const pendiente = diferida<Simulada>();
    const { llamadas, usuario } = await abrir("/seguimiento/estadisticas", {
      [EST_30]: [() => pendiente.promesa, FALLO, estadisticas({ total: NADA, por_semana: [{ desde: "2026-11-16", hasta: "2026-11-22", resumen: NADA }], por_mes: [], por_persona: [], por_categoria: [], rachas: [] })],
    });
    // Carga.
    expect(charola()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Cargando las estadísticas…");

    // Error, con reintento.
    await act(async () => pendiente.resolver(FALLO));
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudieron cargar las estadísticas");
    await usuario.click(within(alerta).getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(rutasEst(llamadas)).toHaveLength(2));
    // Sigue fallando (la segunda respuesta de la lista).
    await screen.findByRole("alert");
    await usuario.click(screen.getByRole("button", { name: "Reintentar" }));

    // Vacío: "Sin datos", nunca 0 %.
    const frase = await screen.findByText(/^Sin datos/, { selector: "p" });
    expect(frase).toHaveTextContent("Sin datos: en este periodo no te tocó nada todavía.");
    expect(screen.queryByText(/(^|\D)0\s%/)).not.toBeInTheDocument();
    expect(screen.queryByRole("figure", { name: "A tiempo contra tarde" })).not.toBeInTheDocument();
    const semana = within(figura("Por semana")).getByRole("table");
    expect(within(semana).getByRole("rowheader", { name: "16 nov–hoy" }).closest("tr")).toHaveTextContent("Sin datos");
    expect(within(charola()).getByText(/Ninguna actividad diaria/)).toBeInTheDocument();
  });

  it("periodo_invalido_no_pide", async () => {
    const { llamadas } = await abrir("/seguimiento/estadisticas?desde=2026-11-17&hasta=2026-11-01", {});
    expect(await screen.findByText("Revisa el periodo o los filtros")).toBeInTheDocument();
    expect(rutasEst(llamadas)).toStrictEqual([]);
  });
});
