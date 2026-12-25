// El reporte en PDF, armado en el navegador con jsPDF (y su complemento de tablas). Este módulo
// lo carga `Exportar` con `import()` y él carga jsPDF y ECharts igual (`bibliotecas.ts`): nada de
// esto va en el archivo principal. Sigue la muestra F1 de `docs/maqueta/fase-3`: carta vertical,
// márgenes de 0.6 in, Helvetica (jsPDF no lee woff2) y la tinta del tema claro como tinta de
// impresión sobre papel blanco (jsPDF no lee variables CSS).
import type { jsPDF as JsPdf } from "jspdf";
import marcaSvg from "../../../../docs/marca/horizontal.svg?raw";
import type { Reporte } from "../../api/seguimiento";
import { cargarECharts, cargarJsPdf } from "./bibliotecas";
import { type ContenidoPdf, contenidoPdf, nombrePdf, type TrozoFrase } from "./contenidoPdf";
import { imprimible } from "./imprimible";
import { type ColoresTema, MEDIDAS, opcionesATiempo, opcionesPorTramo } from "./opcionesGraficas";

// Tinta de impresión: los valores del tema claro (`tokens.css`), sobre blanco de papel.
const TINTA = "#16201c";
const TINTA_2 = "#3c4a44";
const REGLA = "#d2d9d5";
/** Renglones alternos de la tabla: un tinte apenas verde. */
const TINTE = "#eef2ef";
const SELLO = "#33388f";
const PAPEL = "#ffffff";

/** Los colores que reciben las opciones de las gráficas de la pantalla, en tinta de impresión. */
const COLORES_IMPRESION: ColoresTema = {
  exito: SELLO,
  tinta: TINTA,
  tinta2: TINTA_2,
  tinta3: TINTA_2,
  campo: PAPEL,
  tarjeta: PAPEL,
  impresa: "#1b5a51",
  reglaFuerte: "#9aa69f",
  fuenteTexto: "Helvetica, Arial, sans-serif",
  fuenteRegistro: "Helvetica, Arial, sans-serif",
  categorias: {},
};

// Medidas de la hoja, en puntos (carta: 8.5 × 11 in).
const ANCHO = 612;
const ALTO = 792;
const MARGEN = 43.2; // 0.6 in
const UTIL = ANCHO - 2 * MARGEN;
const HUECO_GRAFICAS = 18;
/** Columnas de las gráficas: 1.6 a 1, como la muestra. */
const ANCHO_IZQ = ((UTIL - HUECO_GRAFICAS) * 1.6) / 2.6;
const ANCHO_DER = UTIL - HUECO_GRAFICAS - ANCHO_IZQ;
/** Ancho en px con que ECharts dibuja cada gráfica antes de escalarla a su columna. */
const PX_RENGLONES = 600;
const PX_CINTA = 400;
/** Resolución del PNG de las gráficas y de la marca (nítidas al imprimir). */
const DENSIDAD = 3;

/** Dibuja la marca (`docs/marca/horizontal.svg`, en tinta impresa) en un lienzo y la devuelve en PNG. */
async function marcaPng(): Promise<string> {
  const imagen = new Image();
  // La CSP deja cargar imágenes `data:` (no `blob:`).
  imagen.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(marcaSvg)}`;
  await imagen.decode();
  const lienzo = document.createElement("canvas");
  lienzo.width = 152 * DENSIDAD * 2;
  lienzo.height = 32 * DENSIDAD * 2;
  const ctx = lienzo.getContext("2d");
  if (!ctx) throw new Error("El navegador no dio un lienzo para la marca");
  ctx.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
  return lienzo.toDataURL("image/png");
}

/**
 * Dibuja unas opciones de ECharts en un `div` fuera de pantalla con el renderizador canvas y
 * devuelve la imagen en PNG sobre blanco.
 */
async function graficaPng(opciones: Parameters<ReturnType<(typeof import("./echarts"))["init"]>["setOption"]>[0], ancho: number, alto: number): Promise<string> {
  const { init } = await cargarECharts();
  const nodo = document.createElement("div");
  nodo.setAttribute("aria-hidden", "true");
  Object.assign(nodo.style, { position: "fixed", left: "-10000px", top: "0", width: `${ancho}px`, height: `${alto}px` });
  document.body.append(nodo);
  const grafica = init(nodo, null, { renderer: "canvas", width: ancho, height: alto, devicePixelRatio: DENSIDAD });
  try {
    grafica.setOption(opciones);
    return grafica.getDataURL({ type: "png", pixelRatio: DENSIDAD, backgroundColor: PAPEL });
  } finally {
    grafica.dispose();
    nodo.remove();
  }
}

/**
 * Escribe trozos de texto con su peso y color, partiendo renglones por palabras en `ancho`.
 * Devuelve la línea base del último renglón.
 */
function escribirTrozos(doc: JsPdf, trozos: (TrozoFrase & { color?: string })[], x: number, y: number, ancho: number, tamano: number, interlinea: number): number {
  doc.setFontSize(tamano);
  let cx = x;
  let cy = y;
  for (const trozo of trozos) {
    doc.setFont("helvetica", trozo.negrita ? "bold" : "normal");
    doc.setTextColor(trozo.color ?? TINTA);
    // Las cifras en negrita no se parten ("429 de 481", "89 %").
    const palabras = trozo.negrita ? [trozo.texto] : trozo.texto.split(/(?<= )/);
    for (const palabra of palabras) {
      const medida = doc.getTextWidth(palabra);
      if (cx > x && cx + medida > x + ancho && palabra.trim() !== "") {
        cx = x;
        cy += interlinea;
      }
      const texto = cx === x ? palabra.trimStart() : palabra;
      doc.text(texto, cx, cy);
      cx += doc.getTextWidth(texto);
    }
  }
  return cy;
}

type Muestra = "a" | "t" | "s";

/** La muestra de una serie en la clave: a tiempo lleno, tarde rayado, sin resolver hueco. */
function muestra(doc: JsPdf, forma: Muestra, x: number, y: number, w = 12, h = 5.5) {
  doc.setLineWidth(0.5);
  if (forma === "a") {
    doc.setFillColor(SELLO);
    doc.rect(x, y, w, h, "F");
    return;
  }
  doc.setDrawColor(forma === "t" ? SELLO : TINTA_2);
  doc.setFillColor(PAPEL);
  doc.rect(x, y, w, h, "FD");
  if (forma !== "t") return;
  // Rayas "////" (135°) recortadas al rectángulo.
  doc.setLineWidth(0.6);
  for (let c = -h; c < w; c += 2.2) {
    const desde = Math.max(0, -c);
    const hasta = Math.min(h, w - c);
    if (desde < hasta) doc.line(x + c + desde, y + h - desde, x + c + hasta, y + h - hasta);
  }
}

/** Una clave en una línea: muestra y palabra de cada serie. */
function clave(doc: JsPdf, series: [Muestra, string][], x: number, y: number) {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(TINTA_2);
  let cx = x;
  for (const [forma, palabra] of series) {
    muestra(doc, forma, cx, y - 5);
    doc.text(palabra, cx + 16, y);
    cx += 16 + doc.getTextWidth(palabra) + 14;
  }
}

function tituloGrafica(doc: JsPdf, texto: string, x: number, y: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(TINTA);
  doc.text(texto, x, y);
}

/** Lo común de las tablas: Helvetica de 6.5 pt, encabezado en tinta y renglones alternos. */
const ESTILO_TABLA = {
  theme: "plain",
  styles: { font: "helvetica", fontSize: 6.5, textColor: TINTA, cellPadding: 3.5, lineColor: REGLA, lineWidth: { bottom: 0.5 }, valign: "top" },
  headStyles: { fillColor: TINTA, textColor: PAPEL, fontStyle: "bold" },
  alternateRowStyles: { fillColor: TINTE },
} as const;

async function escribir(c: ContenidoPdf, reporte: Reporte): Promise<JsPdf> {
  const [{ jsPDF, autoTable }, marca, imgTramos, imgCinta] = await Promise.all([
    cargarJsPdf(),
    marcaPng(),
    graficaPng(opcionesPorTramo(c.tramos.lista, COLORES_IMPRESION, { tipo: c.tramos.tipo, hoy: reporte.estadisticas.hoy }), PX_RENGLONES, Math.max(1, c.tramos.lista.length) * MEDIDAS.renglon),
    graficaPng(opcionesATiempo(reporte.estadisticas.total, COLORES_IMPRESION), PX_CINTA, MEDIDAS.cinta),
  ]);
  // `compress` y "FAST" comprimen el texto y las imágenes (sin ellos, cada gráfica va en crudo: megas).
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: "portrait", compress: true });
  doc.setProperties({ title: `${c.titulo} · ${c.subtitulo}`, creator: "Kairos" });
  doc.setLanguage("es-MX");

  // Cabecera: la marca a la izquierda; título y de quién y periodo a la derecha; regla gruesa.
  doc.addImage(marca, "PNG", MARGEN, MARGEN, 22 * (152 / 32), 22, "marca", "FAST");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(TINTA);
  doc.text(c.titulo, ANCHO - MARGEN, MARGEN + 12, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(TINTA_2);
  doc.text(c.subtitulo, ANCHO - MARGEN, MARGEN + 26, { align: "right", maxWidth: UTIL - 130 });
  doc.setDrawColor(TINTA);
  doc.setLineWidth(1.1);
  doc.line(MARGEN, MARGEN + 36, ANCHO - MARGEN, MARGEN + 36);

  // Filtros y "Generado".
  let y = escribirTrozos(
    doc,
    [
      { texto: "Filtros: ", negrita: true },
      { texto: c.filtros.length > 0 ? c.filtros.join("; ") : "ninguno", color: TINTA_2 },
      { texto: "      " },
      { texto: "Generado: ", negrita: true },
      { texto: c.generado, color: TINTA_2 },
    ],
    MARGEN,
    MARGEN + 52,
    UTIL,
    7.5,
    10,
  );

  // La frase de resumen.
  y = escribirTrozos(doc, c.frase, MARGEN, y + 22, UTIL, 10, 13);

  // Cuatro casillas de cifras.
  y += 14;
  const casilla = UTIL / c.resumen.length;
  doc.setDrawColor(REGLA);
  doc.setLineWidth(0.6);
  doc.rect(MARGEN, y, UTIL, 34);
  c.resumen.forEach(([etiqueta, valor], i) => {
    const x = MARGEN + i * casilla;
    if (i > 0) doc.line(x, y, x, y + 34);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(TINTA_2);
    doc.text(etiqueta, x + 8, y + 12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(TINTA);
    doc.text(valor, x + 8, y + 26);
  });
  y += 34 + 24;

  // Izquierda: renglones de cumplimiento con su clave.
  const escalaIzq = ANCHO_IZQ / PX_RENGLONES;
  tituloGrafica(doc, c.tramos.titulo, MARGEN, y);
  const altoTramos = Math.max(1, c.tramos.lista.length) * MEDIDAS.renglon * escalaIzq;
  doc.addImage(imgTramos, "PNG", MARGEN, y + 7, ANCHO_IZQ, altoTramos, "tramos", "FAST");
  let finIzq = y + 7 + altoTramos + 12;
  clave(
    doc,
    [
      ["a", "A tiempo"],
      ["t", "Tarde"],
      ["s", "Sin resolver"],
    ],
    MARGEN,
    finIzq,
  );
  finIzq += 4;

  // Derecha: la cinta a tiempo contra tarde, su pie y la tabla corta por persona.
  const xDer = MARGEN + ANCHO_IZQ + HUECO_GRAFICAS;
  tituloGrafica(doc, "A tiempo contra tarde", xDer, y);
  const altoCinta = MEDIDAS.cinta * (ANCHO_DER / PX_CINTA);
  doc.addImage(imgCinta, "PNG", xDer, y + 7, ANCHO_DER, altoCinta, "cinta", "FAST");
  let finDer = y + 7 + altoCinta;
  for (const [i, [palabra, cifras]] of (c.pieCinta ?? []).entries()) {
    const linea = finDer + 12 + i * 10;
    muestra(doc, i === 0 ? "a" : "t", xDer, linea - 5);
    escribirTrozos(
      doc,
      [
        { texto: `${palabra} `, color: TINTA_2 },
        { texto: cifras, negrita: true },
      ],
      xDer + 16,
      linea,
      ANCHO_DER - 16,
      6.5,
      9,
    );
  }
  finDer += c.pieCinta ? 12 + c.pieCinta.length * 10 : 4;
  if (c.porPersona) {
    const suplente = new Set(c.porPersona.suplente);
    tituloGrafica(doc, "Por persona", xDer, finDer + 14);
    autoTable(doc, {
      ...ESTILO_TABLA,
      startY: finDer + 20,
      margin: { left: xDer, right: MARGEN, top: MARGEN, bottom: MARGEN + 14 },
      tableWidth: ANCHO_DER,
      head: [c.porPersona.columnas],
      body: c.porPersona.filas,
      columnStyles: { 1: { halign: "right", cellWidth: 40 }, 2: { halign: "right", cellWidth: 34 } },
      // "como suplente", en cursiva y sangrado bajo su persona.
      didParseCell: (celda) => {
        if (celda.section === "body" && celda.column.index === 0 && suplente.has(celda.row.index)) {
          celda.cell.styles.fontStyle = "italic";
          celda.cell.styles.cellPadding = { left: 12, top: 3.5, right: 3.5, bottom: 3.5 };
        }
      },
    });
    finDer = (doc as JsPdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  }
  y = Math.max(finIzq, finDer) + 22;

  // La tabla de actividades (repite el encabezado en cada hoja).
  if (c.vacio) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(TINTA_2);
    doc.text(c.vacio, MARGEN, y);
  } else {
    autoTable(doc, {
      ...ESTILO_TABLA,
      startY: y,
      margin: { left: MARGEN, right: MARGEN, top: MARGEN, bottom: MARGEN + 14 },
      head: [c.columnas],
      body: c.filas,
      columnStyles: {
        0: { cellWidth: 46 },
        2: { cellWidth: 58 },
        3: { cellWidth: 56 },
        4: { cellWidth: 74 },
        5: { cellWidth: 44 },
      },
    });
  }

  // Pie de cada hoja.
  const hojas = doc.getNumberOfPages();
  for (let i = 1; i <= hojas; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(TINTA_2);
    doc.text(`Página ${i} de ${hojas}`, ANCHO - MARGEN, ALTO - MARGEN / 2 - 4, { align: "right" });
  }
  return doc;
}

/** El reporte en PDF ("kairos-2026-09-01-a-2026-11-17.pdf"). */
export async function generarPdf(reporte: Reporte): Promise<{ blob: Blob; nombre: string }> {
  const doc = await escribir(imprimible(contenidoPdf(reporte)), reporte);
  return { blob: doc.output("blob"), nombre: nombrePdf(reporte) };
}
