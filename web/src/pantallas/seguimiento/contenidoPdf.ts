// Lo que dice el reporte en PDF, armado del `Reporte` de la API (`GET /api/reporte`). Función
// pura: no toca jsPDF, ECharts ni el DOM (eso es `pdf.ts`), así que se prueba sin lienzo. Los
// textos siguen a la pantalla de Estadísticas y a la muestra F1 de `docs/maqueta/fase-3`.
import type { FilaSeguimiento, GrupoPersona, Reporte, Resumen, Tramo } from "../../api/seguimiento";
import { COMO_SUPLENTE, contaba, porcentajeTexto, type TipoTramo } from "./opcionesGraficas";
import { cifra } from "../../cifras";
import { nombresACargo } from "../../componentes/aCargo";

/** Un trozo de la frase de resumen; los de `negrita` son las cifras. */
export interface TrozoFrase {
  texto: string;
  negrita?: boolean;
}

/** Una tabla corta: encabezados y renglones ya en texto. */
export interface TablaPdf {
  columnas: string[];
  filas: string[][];
}

export interface ContenidoPdf {
  /** "Reporte de actividades" */
  titulo: string;
  /** "Equipo Sistemas · del 01/09/2026 al 17/11/2026" */
  subtitulo: string;
  /** Los filtros de la lista tal como los da la API ("Texto: revisión"…); vacía si no hay. */
  filtros: string[];
  /** "17/11/2026 13:45" */
  generado: string;
  /** "El equipo cumplió el 89 %: completó 429 de 481 fechas, 36 de ellas tarde." */
  frase: TrozoFrase[];
  /** Las cuatro casillas: etiqueta y cifra. */
  resumen: [string, string][];
  /** La gráfica de renglones: por semana, o por mes si las semanas no caben en la hoja. */
  tramos: { titulo: string; tipo: TipoTramo; lista: Tramo[] };
  /** Pie de la cinta "A tiempo contra tarde"; `null` si no se completó nada (la cinta dice "Sin datos"). */
  pieCinta: [string, string][] | null;
  /**
   * La tabla corta "Por persona", solo con el alcance de equipo. Debajo de quien cubrió a alguien,
   * su renglón "como suplente"; `suplente` dice cuáles son (van en cursiva y sangrados).
   */
  porPersona: (TablaPdf & { suplente: number[] }) | null;
  /** La tabla de actividades. */
  columnas: string[];
  filas: string[][];
  /** Lo que se escribe en lugar de la tabla cuando no hay filas. */
  vacio: string | null;
}

/** Más semanas que estas no caben en la columna de la hoja: la gráfica pasa a meses. */
export const SEMANAS_MAXIMAS = 16;

const NADA = "—";

/** "2026-09-01" → "01/09/2026" */
const ddMmAaaa = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
/** "2026-09-01" → "01/09" */
const ddMm = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`;

/**
 * De quién es el reporte, según `de_quien` de la API, que tiene exactamente tres formas:
 * "Mis actividades", "Equipo {nombre}" o el nombre de la persona.
 */
type Sujeto = { tipo: "yo" } | { tipo: "equipo" } | { tipo: "persona"; nombre: string };

function sujetoDe(deQuien: string): Sujeto {
  if (deQuien === "Mis actividades") return { tipo: "yo" };
  // "Equipo …" sin distinguir mayúsculas: la API usa `nombre_de_equipo`, que respeta el nombre si ya empieza así.
  if (/^equipo\s/i.test(deQuien)) return { tipo: "equipo" };
  return { tipo: "persona", nombre: deQuien };
}

/** La frase de resumen, como la de la pantalla (sin datos, nunca "0 %"). */
function frase(total: Resumen, sujeto: Sujeto): TrozoFrase[] {
  if (total.porcentaje === null) {
    const nada = sujeto.tipo === "yo" ? "no te tocó nada" : sujeto.tipo === "equipo" ? "al equipo no le tocó nada" : `a ${sujeto.nombre} no le tocó nada`;
    return [{ texto: total.esperadas > 0 ? "Sin datos: todo lo de este periodo se omitió." : `Sin datos: en este periodo ${nada}.` }];
  }
  const yo = sujeto.tipo === "yo";
  const quien = sujeto.tipo === "equipo" ? "El equipo" : sujeto.tipo === "persona" ? sujeto.nombre : "";
  const cuenta = contaba(total);
  const tarde = total.tarde === 0 ? ", ninguna tarde." : `, ${cifra(total.tarde)} de ellas tarde.`;
  return [
    { texto: yo ? "Cumpliste el " : `${quien} cumplió el ` },
    { texto: porcentajeTexto(total.porcentaje), negrita: true },
    { texto: yo ? ": completaste " : ": completó " },
    { texto: `${cifra(total.completadas)} de ${cifra(cuenta)}`, negrita: true },
    { texto: ` ${cuenta === 1 ? "fecha" : "fechas"}${tarde}` },
  ];
}

/** Completada (a tiempo o tarde), Omitida, Atrasada, Sin resolver o Pendiente; con la fecha original si se pospuso o la movió el calendario. */
function estado(f: FilaSeguimiento): string {
  let base: string;
  if (f.situacion === "completada") base = `Completada, ${f.a_tiempo ? "a tiempo" : "tarde"}`;
  else if (f.situacion === "omitida") base = "Omitida";
  else if (f.situacion === "atrasada") base = "Atrasada";
  else if (f.situacion === "sin_resolver") base = "Sin resolver";
  else base = "Pendiente";
  if (f.fecha_original === f.fecha_efectiva) return base;
  // En la columna no cabe el porqué: basta de qué día viene (una movida no está pospuesta).
  return `${base} (${f.pospuesta ? "pospuesta" : "pasó"} del ${ddMm(f.fecha_original)})`;
}

function filaDeTabla(f: FilaSeguimiento): string[] {
  const notas = [f.motivo && `Motivo: ${f.motivo}`, f.comentario && `Comentario: ${f.comentario}`].filter(Boolean);
  const terminada = f.completada_el ? `${ddMm(f.completada_el)}${f.completada_hora ? ` ${f.completada_hora}` : ""}` : NADA;
  return [
    ddMmAaaa(f.fecha_efectiva),
    f.serie_eliminada ? `${f.titulo} (eliminada)` : f.titulo,
    nombresACargo(f.a_cargo),
    f.categoria?.nombre ?? "Sin categoría",
    estado(f),
    terminada,
    notas.length > 0 ? notas.join(" ") : NADA,
  ];
}

/** "Por persona": cumplimiento y tarde de cada una y, debajo de quien cubrió a alguien, "como suplente" (como el Excel). */
function porPersona(personas: GrupoPersona[]): TablaPdf & { suplente: number[] } {
  const filas: string[][] = [];
  const suplente: number[] = [];
  const renglon = (nombre: string, r: Resumen) => [nombre, porcentajeTexto(r.porcentaje), cifra(r.tarde)];
  for (const p of personas) {
    filas.push(renglon(p.nombre, p.resumen));
    if (p.como_suplente) {
      suplente.push(filas.length);
      filas.push(renglon(COMO_SUPLENTE, p.como_suplente));
    }
  }
  return { columnas: ["Persona", "Cumpl.", "Tarde"], filas, suplente };
}

/** Todo lo que se escribe en el PDF del reporte. */
export function contenidoPdf(reporte: Reporte): ContenidoPdf {
  const { encabezado: e, estadisticas: est } = reporte;
  const sujeto = sujetoDe(e.de_quien);
  const total = est.total;
  const semanas = est.por_semana.length <= SEMANAS_MAXIMAS;
  return {
    titulo: "Reporte de actividades",
    subtitulo: `${e.de_quien} · del ${ddMmAaaa(e.desde)} al ${ddMmAaaa(e.hasta)}`,
    filtros: e.filtros,
    generado: e.generado,
    frase: frase(total, sujeto),
    resumen: [
      ["Esperadas", cifra(total.esperadas)],
      ["Completadas", cifra(total.completadas)],
      ["Omitidas (no cuentan)", cifra(total.omitidas)],
      ["Sin resolver", cifra(total.sin_resolver)],
    ],
    tramos: semanas ? { titulo: "Cumplimiento por semana", tipo: "semana", lista: est.por_semana } : { titulo: "Cumplimiento por mes", tipo: "mes", lista: est.por_mes },
    pieCinta:
      total.completadas > 0
        ? [
            ["A tiempo", `${cifra(total.a_tiempo)} · ${porcentajeTexto(total.a_tiempo / total.completadas)}`],
            ["Tarde", `${cifra(total.tarde)} · ${porcentajeTexto(total.tarde / total.completadas)}`],
          ]
        : null,
    porPersona: sujeto.tipo === "equipo" ? porPersona(est.por_persona) : null,
    columnas: ["Fecha", "Actividad", "A cargo de", "Categoría", "Estado", "Terminada", "Motivo o comentario"],
    filas: reporte.filas.map(filaDeTabla),
    vacio: reporte.filas.length === 0 ? "Sin actividades en este periodo con estos filtros." : null,
  };
}

/** "kairos-2026-09-01-a-2026-11-17.pdf", como el nombre del Excel que da el servidor. */
export function nombrePdf(reporte: Reporte): string {
  return `kairos-${reporte.encabezado.desde}-a-${reporte.encabezado.hasta}.pdf`;
}
