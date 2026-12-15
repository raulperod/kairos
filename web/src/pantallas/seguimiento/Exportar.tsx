// "Descargar Excel" y "Descargar PDF" de Seguimiento, con los filtros y el alcance de la pantalla.
// El Excel lo arma la API (`GET /api/reportes/xlsx`); el PDF se arma aquí con jsPDF a partir de
// `GET /api/reporte` (`pdf.ts`, que se baja aparte la primera vez, con jsPDF y ECharts).
import { useId, useRef, useState } from "react";
import type { Alcance } from "../../api/actividades";
import { ErrorApi } from "../../api/cliente";
import { descargarXlsx, type FiltrosSeguimiento, reporte } from "../../api/seguimiento";
import { Icono } from "../../componentes/Icono";
import { guardarArchivo } from "../../navegador";

type Formato = "excel" | "pdf";

const NOMBRE: Record<Formato, string> = { excel: "Excel", pdf: "PDF" };

/** Arma el PDF: el reporte de la API y, aparte (con `import()`), jsPDF y las gráficas. */
async function armarPdf(filtros: FiltrosSeguimiento, alcance: Alcance): Promise<{ blob: Blob; nombre: string }> {
  const [datos, { generarPdf }] = await Promise.all([reporte(filtros, alcance), import("./pdf")]);
  return generarPdf(datos);
}

/** "No se generó el Excel. {lo que dijo la API}." */
function mensajeDeError(formato: Formato, causa: unknown): string {
  const motivo = causa instanceof ErrorApi ? causa.mensaje : "Algo falló al armarlo; inténtalo de nuevo";
  return `No se generó el ${NOMBRE[formato]}. ${motivo.replace(/\.?$/, ".")}`;
}

interface Props {
  /** Los filtros de la pantalla; `null` si el periodo no es válido (no se pide nada). */
  filtros: FiltrosSeguimiento | null;
  alcance: Alcance;
  /** Anuncia en la región viva de la pantalla ("Generando el PDF…", "PDF listo: …"). */
  anunciar(texto: string): void;
}

/**
 * Dos botones secundarios con icono. Mientras se genera, el mismo botón conserva el foco
 * (`aria-busy` y `aria-disabled`, no `disabled`), cambia el icono por un giro y dice "Generando
 * el Excel…" o "Generando el PDF…"; la región viva de la pantalla lo anuncia (`anunciar`), y
 * también cuando está listo. El error va justo debajo de los botones, como el de un campo,
 * enlazado al botón que falló (y se anuncia como alerta).
 */
export function Exportar({ filtros, alcance, anunciar }: Props) {
  const id = useId();
  const idError = `${id}-error`;
  const [ocupados, setOcupados] = useState<Formato[]>([]);
  const [error, setError] = useState<{ formato: Formato; mensaje: string } | null>(null);
  // Lo que está en curso, al día aunque el estado aún no se haya pintado (dos clics seguidos).
  const enCurso = useRef(new Set<Formato>());

  async function descargar(formato: Formato) {
    if (enCurso.current.has(formato)) return;
    setError(null);
    if (!filtros) {
      setError({ formato, mensaje: `No se generó el ${NOMBRE[formato]}. Corrige el periodo de los filtros.` });
      return;
    }
    enCurso.current.add(formato);
    setOcupados([...enCurso.current]);
    anunciar(`Generando el ${NOMBRE[formato]}…`);
    try {
      const { blob, nombre } = formato === "excel" ? await descargarXlsx(filtros, alcance) : await armarPdf(filtros, alcance);
      guardarArchivo(blob, nombre);
      anunciar(`${NOMBRE[formato]} listo: ${nombre}.`);
    } catch (causa) {
      anunciar("");
      setError({ formato, mensaje: mensajeDeError(formato, causa) });
    } finally {
      enCurso.current.delete(formato);
      setOcupados([...enCurso.current]);
    }
  }

  const boton = (formato: Formato, icono: "hoja-calculo" | "documento") => {
    const ocupado = ocupados.includes(formato);
    return (
      <button
        className="boton boton--secundario"
        type="button"
        aria-busy={ocupado || undefined}
        aria-disabled={ocupado || undefined}
        aria-describedby={error?.formato === formato ? idError : undefined}
        onClick={() => void descargar(formato)}
      >
        {ocupado ? <span className="giro" aria-hidden="true" /> : <Icono nombre={icono} />}
        {/* En celular solo se ve el formato ("Excel", "PDF"): el verbo se queda para el lector. */}
        <span className="exportar__verbo">{ocupado ? "Generando el" : "Descargar"}</span>{" "}
        {NOMBRE[formato]}
        {ocupado && "…"}
      </button>
    );
  };

  return (
    <div className="exportar">
      <div className="exportar__botones">
        {boton("excel", "hoja-calculo")}
        {boton("pdf", "documento")}
      </div>
      {error && (
        <p className="campo__error exportar__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          <span>{error.mensaje}</span>
        </p>
      )}
    </div>
  );
}
