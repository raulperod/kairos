// Una gráfica de Estadísticas con su tabla de cifras, y los colores del tema que reciben sus
// opciones. ECharts se baja aparte (`cargarECharts`) la primera vez que se abre la pestaña.
import type { EChartsOption } from "echarts";
import { type CSSProperties, createContext, type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ColorCategoria } from "../../api/categorias";
import { Icono } from "../../componentes/Icono";
import { suscribirTema, temaActual } from "../../tema";
import { cargarECharts } from "./bibliotecas";
import type { ColoresTema } from "./opcionesGraficas";
import { Boton } from "../../componentes/Boton";

const COLORES_CATEGORIA: readonly ColorCategoria[] = ["azul", "verde", "ocre", "ladrillo", "ciruela", "petroleo", "rosa", "grafito"];

/**
 * Lee de CSS los tokens que usan las gráficas. ECharts dibuja en un lienzo y no entiende
 * `var(--exito)`: hay que darle el valor ya resuelto, que cambia con el tema.
 */
export function leerColoresTema(raiz: Element = document.documentElement): ColoresTema {
  const css = getComputedStyle(raiz);
  const token = (nombre: string, respaldo: string) => css.getPropertyValue(`--${nombre}`).trim() || respaldo;
  return {
    exito: token("exito", "#33388f"),
    tinta: token("tinta", "#16201c"),
    tinta2: token("tinta-2", "#3c4a44"),
    tinta3: token("tinta-3", "#4f5d57"),
    campo: token("campo", "#edf1ee"),
    tarjeta: token("tarjeta", "#f5f8f5"),
    impresa: token("impresa", "#1b5a51"),
    reglaFuerte: token("regla-fuerte", "rgba(24, 52, 44, 0.3)"),
    fuenteTexto: token("fuente-texto", "system-ui, sans-serif"),
    fuenteRegistro: token("fuente-registro", "ui-monospace, monospace"),
    categorias: Object.fromEntries(COLORES_CATEGORIA.map((c) => [c, token(`cat-${c}`, "#646e69")])),
  };
}

/**
 * Los colores del tema en pantalla. Al cambiar el tema (interruptor o sistema) se vuelven a leer,
 * y las opciones que dependen de ellos cambian: cada `Grafica` se vuelve a dibujar.
 */
export function useColoresTema(): ColoresTema {
  const tema = useSyncExternalStore(suscribirTema, temaActual);
  // `tema` solo dispara la nueva lectura: los valores salen de CSS, ya con `data-theme` aplicado.
  return useMemo(() => leerColoresTema(), [tema]);
}

const CifrasVisibles = createContext(false);
/** Para lo tocable dentro de una tabla de cifras: está a la vista (o solo la lee el lector). */
export const useCifrasVisibles = () => useContext(CifrasVisibles);

type Instancia = ReturnType<(typeof import("./echarts"))["init"]>;

interface PropsGrafica {
  titulo: string;
  opciones: EChartsOption;
  /** La tabla de cifras: siempre en el documento (para lector de pantalla); "Ver cifras" la muestra. */
  tabla: ReactNode;
  /** Cuántos renglones dibuja (fija el alto del lienzo). Sin él, la cinta de una barra. */
  renglones?: number;
  /** Renglones con nombre (personas, categorías): en una gráfica angosta el nombre va arriba de la barra. */
  nombres?: boolean;
  /** La clave (muestra y palabra de cada serie), arriba del lienzo. */
  clave?: ReactNode;
  /** Debajo del lienzo: una nota o el pie de la cinta. */
  pie?: ReactNode;
}

/**
 * `figure` con el título, el botón "Ver cifras"/"Ocultar cifras", la gráfica de ECharts y su
 * tabla. El lienzo lleva su descripción (`aria`); las cifras exactas están en la tabla.
 */
export function Grafica({ titulo, opciones, tabla, renglones, nombres = false, clave, pie }: PropsGrafica) {
  const id = useId();
  const [verCifras, setVerCifras] = useState(false);
  const [fallo, setFallo] = useState(false);
  const lienzo = useRef<HTMLDivElement>(null);
  const instancia = useRef<Instancia | null>(null);
  const ultimas = useRef(opciones);
  ultimas.current = opciones;

  // Se crea una vez (cuando ECharts y las fuentes están listos) y se suelta al salir.
  useEffect(() => {
    const nodo = lienzo.current;
    if (!nodo) return;
    let vigente = true;
    let observador: ResizeObserver | null = null;
    Promise.all([cargarECharts(), document.fonts?.ready]).then(
      ([{ init }]) => {
        if (!vigente) return;
        const grafica = init(nodo, null, { renderer: "canvas" });
        instancia.current = grafica;
        grafica.setOption(ultimas.current, { notMerge: true });
        if (typeof ResizeObserver === "function") {
          observador = new ResizeObserver(() => grafica.resize());
          observador.observe(nodo);
        }
      },
      () => {
        if (vigente) setFallo(true);
      },
    );
    return () => {
      vigente = false;
      observador?.disconnect();
      instancia.current?.dispose();
      instancia.current = null;
    };
  }, []);

  // Datos o tema nuevos: se vuelve a dibujar con las opciones nuevas.
  useEffect(() => {
    instancia.current?.setOption(opciones, { notMerge: true });
  }, [opciones]);

  const clases = ["grafica__lienzo", renglones === undefined ? "grafica__lienzo--cinta" : "grafica__lienzo--renglones", nombres && "grafica__lienzo--nombres"].filter(Boolean).join(" ");
  const estilo = renglones === undefined ? undefined : ({ "--renglones": renglones } as CSSProperties);
  const nombreCifras = titulo.startsWith("Por ") ? `Cifras ${titulo.toLowerCase()}` : `Cifras: ${titulo.toLowerCase()}`;
  return (
    <figure className="grafica" aria-labelledby={`${id}-titulo`}>
      <div className="grafica__cabeza">
        <h3 className="grafica__titulo" id={`${id}-titulo`}>
          {titulo}
        </h3>
        <Boton variante="texto" className="grafica__cifras-boton" aria-expanded={verCifras} aria-controls={`${id}-cifras`} onClick={() => setVerCifras((v) => !v)}>
          <Icono nombre="tabla" />
          {verCifras ? "Ocultar cifras" : "Ver cifras"}
          {/* Para distinguirlos en la lista de botones del lector. */}
          <span className="solo-lector"> {titulo}</span>
        </Boton>
      </div>
      {clave}
      {fallo ? (
        <p className="grafica__nota">No se pudo dibujar la gráfica. Las cifras siguen en «Ver cifras».</p>
      ) : (
        <div ref={lienzo} className={clases} style={estilo} />
      )}
      {pie}
      {/* Solo visible es región: ocultas, cuatro o cinco tablas serían puntos de referencia de más. */}
      <div className={verCifras ? "cifras cifras--visible" : "cifras"} id={`${id}-cifras`} role={verCifras ? "region" : undefined} aria-label={verCifras ? nombreCifras : undefined} tabIndex={verCifras ? 0 : -1}>
        <CifrasVisibles.Provider value={verCifras}>{tabla}</CifrasVisibles.Provider>
      </div>
    </figure>
  );
}
