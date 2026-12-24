// Opciones de ECharts para las gráficas de Estadísticas. Funciones puras: reciben los datos de la
// API y los colores del tema ya leídos (`ColoresTema`), y no tocan ECharts ni el DOM; por eso se
// prueban sin lienzo.
//
// The Filled Is The Percent Rule (DESIGN.md): cada renglón mide lo que contaba (esperadas menos
// omitidas) y lo lleno es lo completado, así que lo lleno ES el porcentaje. Tres formas, no tres
// colores: a tiempo, lleno en tinta de sello; tarde, rayado (decal) en la misma tinta con borde;
// sin resolver, hueco sobre `campo` con borde `tinta-3`. Ni ámbar ni rojo.
import type { EChartsOption } from "echarts";
import type { GrupoEstadisticas, GrupoPersona, Resumen, Tramo } from "../../api/seguimiento";
import { diasDelMes, fechaSinAnio } from "../../fechas";

/** Los tokens del tema que usan las gráficas, leídos de CSS (`leerColoresTema` en Grafica.tsx). */
export interface ColoresTema {
  exito: string;
  tinta: string;
  tinta2: string;
  tinta3: string;
  campo: string;
  tarjeta: string;
  impresa: string;
  reglaFuerte: string;
  fuenteTexto: string;
  fuenteRegistro: string;
  /** `--cat-azul`, `--cat-petroleo`… por nombre de color ("azul", "petroleo"…). */
  categorias: Record<string, string>;
}

/** Medidas en px, las mismas de la maqueta (y de `.grafica__lienzo` en seguimiento.css). */
export const MEDIDAS = {
  /** Paso de un renglón: 32 px de renglón y 8 de separación. */
  renglon: 40,
  /** Paso de un renglón con el nombre arriba de la barra (gráfica angosta). */
  renglonNombreArriba: 64,
  /** Por debajo de este ancho de la gráfica, el nombre sube arriba de la barra. */
  angosta: 500,
  barra: 24,
  cinta: 32,
  /** Columna de la etiqueta tecleada (6.75rem) y la del nombre (9.5rem). */
  etiquetaTramo: 108,
  etiquetaNombre: 152,
  /** Columna de la cifra (4.25rem). */
  cifra: 68,
  hueco: 12,
} as const;

const T_REGISTRO = 13;
const T_DATO = 14;
const NBSP = " ";

/**
 * El porcentaje en palabras: 0.8 → "80 %" (con espacio que no se parte), `null` → "Sin datos"
 * (nunca "0 %"). Redondea sin mentir: algo pendiente no llega a "100 %" y algo hecho no se
 * queda en "0 %".
 */
export function porcentajeTexto(p: number | null): string {
  if (p === null) return "Sin datos";
  let n = Math.round(p * 100);
  if (n === 100 && p < 1) n = 99;
  if (n === 0 && p > 0) n = 1;
  return `${n}${NBSP}%`;
}

/** Lo que contaba: esperadas menos omitidas (el largo de la barra). */
export const contaba = (r: Resumen) => r.esperadas - r.omitidas;

/** "429/481": completadas de lo que contaba. */
export const fraccion = (r: Resumen) => `${r.completadas}/${contaba(r)}`;

export type TipoTramo = "semana" | "mes";

const mesCorto = (fecha: string) => fechaSinAnio(fecha).split(" ")[1];

/**
 * La etiqueta tecleada de un tramo: "1–6 sep", "28 sep–4 oct", "22 nov"; un mes completo, por su
 * nombre ("sep", o "dic 2025" si es de otro año); el tramo en curso termina en "hoy" ("16 nov–hoy").
 */
export function etiquetaTramo({ desde, hasta }: Pick<Tramo, "desde" | "hasta">, tipo: TipoTramo, hoy?: string): string {
  if (hoy !== undefined && desde <= hoy && hoy <= hasta) return desde === hoy ? "hoy" : `${fechaSinAnio(desde)}–hoy`;
  const anio = Number(desde.slice(0, 4));
  const mesCompleto = desde.slice(0, 7) === hasta.slice(0, 7) && desde.endsWith("-01") && Number(hasta.slice(8)) === diasDelMes(anio, Number(desde.slice(5, 7)));
  if (tipo === "mes" && mesCompleto) return hoy !== undefined && hoy.slice(0, 4) !== desde.slice(0, 4) ? `${mesCorto(desde)} ${anio}` : mesCorto(desde);
  if (desde === hasta) return fechaSinAnio(desde);
  if (desde.slice(0, 7) === hasta.slice(0, 7)) return `${Number(desde.slice(8))}–${fechaSinAnio(hasta)}`;
  return `${fechaSinAnio(desde)}–${fechaSinAnio(hasta)}`;
}

/** Un tramo contiene hoy (la semana o el mes en curso). */
export const enCurso = ({ desde, hasta }: Pick<Tramo, "desde" | "hasta">, hoy: string) => desde <= hoy && hoy <= hasta;

// ---------------------------------------------------------------------------------------------
// Piezas comunes

/** Sin textura: `aria.decal` pondría una a cada serie; estas la anulan con un trazo transparente. */
const SIN_TEXTURA = { color: "transparent" };

/** El rayado a 135° de "tarde", en la tinta del sello. */
const rayado = (color: string) => ({
  symbol: "rect",
  symbolSize: 1,
  dashArrayX: [1, 0],
  dashArrayY: [1.5, 3.5],
  // Hacia la derecha y arriba ("////"), como el `repeating-linear-gradient(135deg)` de la clave.
  rotation: -Math.PI / 4,
  color,
});

/** Lo común a toda serie: sin animación (sobriedad) ni respuesta al ratón (la tabla dice las cifras). */
const SERIE = { type: "bar", stack: "cumplimiento", silent: true, emphasis: { disabled: true }, cursor: "default" } as const;

/** Las tres formas; "-" deja el hueco sin dibujar (un 0 dibujaría un borde suelto). */
function seriesDeCumplimiento(c: ColoresTema, ancho: number, datos: { aTiempo: (number | "-")[]; tarde: (number | "-")[]; sinResolver?: (number | "-")[] }) {
  const series: object[] = [
    { ...SERIE, id: "a_tiempo", name: "A tiempo", barWidth: ancho, data: datos.aTiempo, itemStyle: { color: c.exito, decal: SIN_TEXTURA } },
    { ...SERIE, id: "tarde", name: "Tarde", barWidth: ancho, data: datos.tarde, itemStyle: { color: c.tarjeta, borderColor: c.exito, borderWidth: 1, decal: rayado(c.exito) } },
  ];
  if (datos.sinResolver) {
    series.push({ ...SERIE, id: "sin_resolver", name: "Sin resolver", barWidth: ancho, data: datos.sinResolver, itemStyle: { color: c.campo, borderColor: c.tinta3, borderWidth: 1, decal: SIN_TEXTURA } });
  }
  return series;
}

/** Caja punteada "Sin datos" de largo completo, para lo que no tuvo nada que contar. */
function serieSinDatos(c: ColoresTema, ancho: number, data: (number | "-")[]) {
  return {
    ...SERIE,
    id: "sin_datos",
    name: "Sin datos",
    barWidth: ancho,
    data,
    itemStyle: { color: "transparent", borderColor: c.reglaFuerte, borderWidth: 1, borderType: "dashed", decal: SIN_TEXTURA },
    label: { show: true, position: "insideLeft", formatter: "Sin datos", color: c.tinta2, fontFamily: c.fuenteRegistro, fontSize: T_REGISTRO },
  };
}

/** `aria`: descripción para el lector de pantalla y texturas en las series. */
const aria = (descripcion: string) => ({ enabled: true, label: { enabled: true, description: descripcion }, decal: { show: true } });

const EJE_SIN_TRAZOS = { axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } };

/** Un renglón de cumplimiento: su etiqueta, sus cifras y, en las categorías, su muestra de color. */
interface Renglon {
  etiqueta: string;
  resumen: Resumen;
  /** Tramo en curso: etiqueta en tinta impresa. */
  curso?: boolean;
  /** Color de la muestra (categorías); `null`: "Sin categoría" (muestra hueca); sin la clave, ninguna. */
  muestra?: string | null;
}

type Forma = "tramos" | "nombres";

/** Renglones de cumplimiento: barras horizontales apiladas, etiqueta a la izquierda y cifra a la derecha. */
function opcionesRenglones(renglones: Renglon[], c: ColoresTema, forma: Forma, descripcion: string): EChartsOption {
  const izquierda = (forma === "tramos" ? MEDIDAS.etiquetaTramo : MEDIDAS.etiquetaNombre) + MEDIDAS.hueco;
  const derecha = MEDIDAS.cifra + MEDIDAS.hueco;
  const parte = (n: number, r: Resumen) => (contaba(r) > 0 && n > 0 ? n / contaba(r) : "-");
  const vacio = (r: Resumen) => contaba(r) <= 0;
  const series = seriesDeCumplimiento(c, MEDIDAS.barra, {
    aTiempo: renglones.map(({ resumen: r }) => parte(r.a_tiempo, r)),
    tarde: renglones.map(({ resumen: r }) => parte(r.tarde, r)),
    sinResolver: renglones.map(({ resumen: r }) => parte(r.sin_resolver, r)),
  });
  if (renglones.some(({ resumen: r }) => vacio(r))) series.push(serieSinDatos(c, MEDIDAS.barra, renglones.map(({ resumen: r }) => (vacio(r) ? 1 : "-"))));

  const rich: Record<string, object> = {
    curso: { color: c.impresa, fontWeight: "bold", fontFamily: c.fuenteRegistro, fontSize: T_REGISTRO },
    nombre: { color: c.tinta, fontWeight: 500, fontFamily: c.fuenteTexto, fontSize: T_DATO },
  };
  renglones.forEach(({ muestra }, i) => {
    if (muestra === undefined) return;
    rich[`m${i}`] =
      muestra === null
        ? { width: 12, height: 12, backgroundColor: "transparent", borderColor: c.tinta3, borderWidth: 1, borderType: "dashed", borderRadius: 2 }
        : { width: 12, height: 12, backgroundColor: muestra, borderRadius: 2 };
  });
  const etiqueta = (valor: string, i: number) => {
    const r = renglones[i];
    if (forma === "tramos") return r?.curso ? `{curso|${valor}}` : valor;
    return r?.muestra !== undefined ? `{m${i}|}{nombre| ${valor}}` : `{nombre|${valor}}`;
  };
  const cifra = (_: string, i: number) => {
    const r = renglones[i]?.resumen;
    if (!r || vacio(r)) return "{p|—}";
    return `{p|${porcentajeTexto(r.porcentaje)}}\n{n|${fraccion(r)}}`;
  };

  const base = {
    animation: false,
    aria: aria(descripcion),
    textStyle: { fontFamily: c.fuenteTexto },
    grid: { left: izquierda, right: derecha, top: 0, bottom: 0, outerBoundsMode: "none" },
    xAxis: { type: "value", min: 0, max: 1, show: false },
    yAxis: [
      {
        type: "category",
        inverse: true,
        data: renglones.map((r) => r.etiqueta),
        ...EJE_SIN_TRAZOS,
        axisLabel: {
          align: "left",
          margin: izquierda,
          width: izquierda - MEDIDAS.hueco,
          overflow: "truncate",
          color: c.tinta2,
          fontFamily: c.fuenteRegistro,
          fontSize: T_REGISTRO,
          formatter: etiqueta,
          rich,
        },
      },
      {
        type: "category",
        inverse: true,
        position: "right",
        data: renglones.map((_, i) => String(i)),
        ...EJE_SIN_TRAZOS,
        axisLabel: {
          align: "right",
          margin: derecha,
          formatter: cifra,
          rich: {
            p: { color: c.tinta, fontWeight: "bold", fontFamily: c.fuenteRegistro, fontSize: T_DATO, lineHeight: 16, align: "right" },
            n: { color: c.tinta2, fontFamily: c.fuenteRegistro, fontSize: T_REGISTRO, lineHeight: 16, align: "right" },
          },
        },
      },
    ],
    series,
  };
  if (forma === "tramos") return base as EChartsOption;
  // Gráfica angosta: el nombre sube arriba de su barra y la barra toma todo el ancho.
  return {
    baseOption: base,
    media: [
      {
        query: { maxWidth: MEDIDAS.angosta },
        option: {
          grid: { left: 0 },
          yAxis: [{ axisLabel: { inside: true, align: "left", verticalAlign: "bottom", margin: 0, width: 320, padding: [0, 0, MEDIDAS.barra / 2 + 4, 0] } }, {}],
        },
      },
    ],
  } as EChartsOption;
}

// ---------------------------------------------------------------------------------------------
// Las gráficas

/**
 * Renglones de cumplimiento por semana o por mes: barras horizontales apiladas (a tiempo, tarde
 * rayado y sin resolver) con su porcentaje y su "n/m" al lado. El tramo en curso lleva la
 * etiqueta en tinta impresa; uno sin nada que contar, la caja "Sin datos".
 */
export function opcionesPorTramo(tramos: Tramo[], colores: ColoresTema, como: { tipo: TipoTramo; hoy?: string } = { tipo: "semana" }): EChartsOption {
  const renglones = tramos.map((t) => ({ etiqueta: etiquetaTramo(t, como.tipo, como.hoy), resumen: t.resumen, curso: como.hoy !== undefined && enCurso(t, como.hoy) }));
  const de = como.tipo === "semana" ? "por semana" : "por mes";
  return opcionesRenglones(renglones, colores, "tramos", `Cumplimiento ${de}: barras de lo completado a tiempo, tarde y sin resolver. Las cifras están en la tabla.`);
}

/** La línea de lo que una persona cubrió como suplente, debajo de la suya (pantalla y PDF). */
export const COMO_SUPLENTE = "como suplente";

/** Cuántos renglones lleva "por persona": cada persona y, si cubrió a alguien, su línea "como suplente". */
export const renglonesPorPersona = (grupos: GrupoPersona[]) => grupos.reduce((n, g) => n + (g.como_suplente ? 2 : 1), 0);

/** Renglones de cumplimiento por persona, con el nombre de cada una (y debajo, si cubrió a alguien, "como suplente"). */
export function opcionesPorPersona(grupos: GrupoPersona[], colores: ColoresTema): EChartsOption {
  const renglones = grupos.flatMap((g) => [{ etiqueta: g.nombre, resumen: g.resumen }, ...(g.como_suplente ? [{ etiqueta: COMO_SUPLENTE, resumen: g.como_suplente }] : [])]);
  return opcionesRenglones(renglones, colores, "nombres", "Cumplimiento por persona: barras de lo completado a tiempo, tarde y sin resolver. Las cifras están en la tabla.");
}

/** Renglones de cumplimiento por categoría, con su muestra de color (hueca en "Sin categoría"). */
export function opcionesPorCategoria(grupos: GrupoEstadisticas[], colores: ColoresTema): EChartsOption {
  const renglones = grupos.map((g) => ({ etiqueta: g.nombre, resumen: g.resumen, muestra: g.color === null ? null : (colores.categorias[g.color] ?? colores.tinta3) }));
  return opcionesRenglones(renglones, colores, "nombres", "Cumplimiento por categoría: barras de lo completado a tiempo, tarde y sin resolver. Las cifras están en la tabla.");
}

/**
 * La cinta "A tiempo contra tarde": una sola barra del total completado, a tiempo lleno y tarde
 * rayado. Sin nada completado, la caja "Sin datos".
 */
export function opcionesATiempo(total: Resumen, colores: ColoresTema): EChartsOption {
  const hay = total.completadas > 0;
  const series = hay
    ? seriesDeCumplimiento(colores, MEDIDAS.cinta, { aTiempo: [total.a_tiempo > 0 ? total.a_tiempo : "-"], tarde: [total.tarde > 0 ? total.tarde : "-"] })
    : [serieSinDatos(colores, MEDIDAS.cinta, [1])];
  return {
    animation: false,
    aria: aria("A tiempo contra tarde: una barra de lo completado, lleno lo que fue a tiempo y rayado lo que fue tarde. Las cifras están en la tabla."),
    textStyle: { fontFamily: colores.fuenteTexto },
    grid: { left: 0, right: 0, top: 0, bottom: 0, outerBoundsMode: "none" },
    xAxis: { type: "value", min: 0, max: hay ? total.completadas : 1, show: false },
    yAxis: { type: "category", data: ["total"], show: false },
    series,
  } as EChartsOption;
}
