// Descargar Excel y PDF: el nombre que da el servidor, el estado "Generando…" en el mismo botón
// (con su foco) y el error junto a los botones. jsPDF no corre en jsdom: `./pdf` se simula.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reporte } from "../../api/seguimiento";
import { diferida, type Simulada, simularApi, validacion } from "../../pruebas/api";
import { Exportar } from "./Exportar";

const navegador = vi.hoisted(() => ({ guardarArchivo: vi.fn() }));
vi.mock("../../navegador", async (original) => ({ ...(await original<typeof import("../../navegador")>()), guardarArchivo: navegador.guardarArchivo }));

const pdf = vi.hoisted(() => ({ generarPdf: vi.fn() }));
vi.mock("./pdf", () => ({ generarPdf: pdf.generarPdf }));

const FILTROS = { desde: "2026-09-01", hasta: "2026-11-17", texto: "respaldo" };
const CONSULTA = "desde=2026-09-01&hasta=2026-11-17&texto=respaldo&equipo=1";
const XLSX = `GET /api/reportes/xlsx?${CONSULTA}`;
const REPORTE = `GET /api/reporte?${CONSULTA}`;
const LIBRO: Simulada = {
  estado: 200,
  texto: "PK",
  tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  encabezados: { "Content-Disposition": 'attachment; filename="kairos-2026-09-01-a-2026-11-17.xlsx"' },
};
const CUERPO_REPORTE = { encabezado: { de_quien: "Equipo Sistemas" }, estadisticas: {}, filas: [] } as unknown as Reporte;

/** Los botones con la región viva que les da la pantalla. */
function Banco({ filtros }: { filtros: typeof FILTROS | null }) {
  const [anuncio, setAnuncio] = useState("");
  return (
    <>
      <p role="status">{anuncio}</p>
      <Exportar filtros={filtros} alcance={{ tipo: "equipo", id: 1 }} anunciar={setAnuncio} />
    </>
  );
}

function montar(filtros: typeof FILTROS | null = FILTROS) {
  const usuario = userEvent.setup();
  render(<Banco filtros={filtros} />);
  return usuario;
}

const boton = (nombre: string | RegExp) => screen.getByRole("button", { name: nombre });

describe("Exportar", () => {
  beforeEach(() => {
    navegador.guardarArchivo.mockReset();
    pdf.generarPdf.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("excel_descarga_con_el_nombre_del_servidor", async () => {
    const { llamadas } = simularApi({ [XLSX]: LIBRO });
    const usuario = montar();
    await usuario.click(boton("Descargar Excel"));
    await waitFor(() => expect(navegador.guardarArchivo).toHaveBeenCalledTimes(1));
    const [blob, nombre] = navegador.guardarArchivo.mock.calls[0];
    expect(nombre).toBe("kairos-2026-09-01-a-2026-11-17.xlsx");
    expect(await (blob as Blob).text()).toBe("PK");
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual([XLSX]);
    expect(screen.getByRole("status")).toHaveTextContent("Excel listo: kairos-2026-09-01-a-2026-11-17.xlsx.");
  });

  it("pdf_se_genera_con_el_reporte_y_su_nombre", async () => {
    simularApi({ [REPORTE]: { estado: 200, cuerpo: CUERPO_REPORTE } });
    const archivo = new Blob(["%PDF"], { type: "application/pdf" });
    pdf.generarPdf.mockResolvedValue({ blob: archivo, nombre: "kairos-2026-09-01-a-2026-11-17.pdf" });
    const usuario = montar();
    await usuario.click(boton("Descargar PDF"));
    await waitFor(() => expect(navegador.guardarArchivo).toHaveBeenCalledWith(archivo, "kairos-2026-09-01-a-2026-11-17.pdf"));
    expect(pdf.generarPdf).toHaveBeenCalledWith(CUERPO_REPORTE);
    expect(screen.getByRole("status")).toHaveTextContent("PDF listo: kairos-2026-09-01-a-2026-11-17.pdf.");
  });

  it("boton_muestra_generando_y_vuelve", async () => {
    const respuesta = diferida<Simulada>();
    const { llamadas } = simularApi({ [XLSX]: () => respuesta.promesa });
    const usuario = montar();
    const excel = boton("Descargar Excel");
    await usuario.click(excel);

    // El mismo botón, con su foco: ocupado y "deshabilitado" sin `disabled` (no pierde el foco).
    expect(excel).toHaveAccessibleName("Generando el Excel…");
    expect(excel).toHaveFocus();
    expect(excel).toHaveAttribute("aria-busy", "true");
    expect(excel).toHaveAttribute("aria-disabled", "true");
    expect(excel).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("Generando el Excel…");
    // El PDF sigue disponible.
    expect(boton("Descargar PDF")).not.toHaveAttribute("aria-busy");
    // Otro clic mientras genera no pide otra vez.
    await usuario.click(excel);
    expect(llamadas).toHaveLength(1);

    respuesta.resolver(LIBRO);
    await waitFor(() => expect(excel).toHaveAccessibleName("Descargar Excel"));
    expect(excel).toHaveFocus();
    expect(excel).not.toHaveAttribute("aria-busy");
    expect(excel).not.toHaveAttribute("aria-disabled");

    // El PDF: "Generando el PDF…" mientras se arma.
    const listo = diferida<{ blob: Blob; nombre: string }>();
    simularApi({ [REPORTE]: { estado: 200, cuerpo: CUERPO_REPORTE } });
    pdf.generarPdf.mockReturnValue(listo.promesa);
    const botonPdf = boton("Descargar PDF");
    await usuario.click(botonPdf);
    await waitFor(() => expect(botonPdf).toHaveAccessibleName("Generando el PDF…"));
    expect(botonPdf).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Generando el PDF…");
    listo.resolver({ blob: new Blob(["%PDF"]), nombre: "kairos.pdf" });
    await waitFor(() => expect(botonPdf).toHaveAccessibleName("Descargar PDF"));
  });

  it("error_de_excel_se_muestra_junto_al_boton", async () => {
    simularApi({ [XLSX]: [validacion("Acota el periodo o los filtros: el reporte pasa de 20 000 filas"), LIBRO] });
    const usuario = montar();
    const excel = boton("Descargar Excel");
    await usuario.click(excel);

    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se generó el Excel. Acota el periodo o los filtros: el reporte pasa de 20 000 filas.");
    expect(excel).toHaveAccessibleDescription("No se generó el Excel. Acota el periodo o los filtros: el reporte pasa de 20 000 filas.");
    expect(excel).toHaveAccessibleName("Descargar Excel");
    expect(excel).toHaveFocus();
    expect(boton("Descargar PDF")).not.toHaveAccessibleDescription();
    expect(navegador.guardarArchivo).not.toHaveBeenCalled();

    // Al reintentar con éxito, el error se va.
    await usuario.click(excel);
    await waitFor(() => expect(navegador.guardarArchivo).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(excel).not.toHaveAccessibleDescription();
  });

  it("error_del_pdf_y_periodo_invalido", async () => {
    simularApi({ [REPORTE]: { estado: 200, cuerpo: CUERPO_REPORTE } });
    pdf.generarPdf.mockRejectedValue(new Error("lienzo"));
    const usuario = montar();
    await usuario.click(boton("Descargar PDF"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se generó el PDF. Algo falló al armarlo; inténtalo de nuevo.");
    expect(boton("Descargar PDF")).toHaveAccessibleDescription(/No se generó el PDF/);
  });

  it("con_el_periodo_invalido_no_pide", async () => {
    const { llamadas } = simularApi({});
    const usuario = montar(null);
    await usuario.click(boton("Descargar Excel"));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se generó el Excel. Corrige el periodo de los filtros.");
    expect(llamadas).toHaveLength(0);
  });
});
