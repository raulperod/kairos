import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Boton } from "./Boton";
import { Icono } from "./Icono";
import { BotonIcono } from "./BotonIcono";

/** Una acción de texto del aviso (p. ej. "Deshacer" o "Ver"). */
export type AccionAviso = { texto: string; alActivar(): void };
/** Hasta dos. */
export type AccionesAviso = [] | [AccionAviso] | [AccionAviso, AccionAviso];

interface Props {
  /** Sin texto no se ve nada, pero la región sigue montada: así el siguiente aviso se anuncia. */
  texto?: ReactNode;
  acciones?: AccionesAviso;
  alCerrar(): void;
}

/**
 * Lleva el foco al encabezado de la sección (o de la página) donde estaba el aviso; sin
 * encabezado, a la propia región. Sin desplazar la página.
 */
function enfocarCerca(region: HTMLElement | null) {
  if (!region) return;
  let destino: HTMLElement | null = null;
  for (let nodo = region.parentElement; nodo && !destino; nodo = nodo.parentElement) {
    if (nodo.matches("section, main, body")) destino = nodo.querySelector<HTMLElement>("h1, h2");
  }
  destino ??= region;
  if (!destino.hasAttribute("tabindex")) destino.setAttribute("tabindex", "-1");
  destino.focus({ preventScroll: true });
}

/**
 * Lo que acaba de pasar, a la vista y sin autocierre: se queda hasta que se cierra o lo reemplaza
 * otro. Las acciones no lo cierran solas; si hace falta, que llamen a `cerrar`. Si al quitarse
 * tenía el foco, este no se queda en el documento (ver `enfocarCerca`); quien quiera llevarlo a
 * otro lado lo hace después y gana.
 */
export function AvisoAccion({ texto, acciones = [], alCerrar }: Props) {
  const region = useRef<HTMLDivElement>(null);
  const perdioElFoco = useRef(false);
  // La limpieza corre con la nota todavía en el documento: ahí se sabe si tenía el foco.
  const nota = useCallback((elemento: HTMLDivElement | null) => {
    if (!elemento) return;
    return () => {
      perdioElFoco.current = elemento.contains(document.activeElement);
    };
  }, []);
  useEffect(() => {
    if (!perdioElFoco.current) return;
    perdioElFoco.current = false;
    if (!document.activeElement || document.activeElement === document.body) enfocarCerca(region.current);
  });
  return (
    <div role="status" ref={region}>
      {texto && (
        <div className="nota aviso-accion" ref={nota}>
          <Icono nombre="info" />
          <span className="aviso-accion__texto">{texto}</span>
          <span className="aviso-accion__botones">
            {acciones.map((accion) => (
              <Boton key={accion.texto} variante="texto" onClick={accion.alActivar}>
                {accion.texto}
              </Boton>
            ))}
            <BotonIcono icono="quitar" nombre="Cerrar" onClick={alCerrar} />
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Un aviso por pantalla: `mostrar(texto, acciones?)` reemplaza al anterior. `aviso` se pinta siempre
 * donde deba verse (aunque no haya nada que decir, para que el lector lo anuncie).
 */
export function useAvisoAccion() {
  const [actual, setActual] = useState<{ texto: ReactNode; acciones?: AccionesAviso } | null>(null);
  const mostrar = useCallback((texto: ReactNode, acciones?: AccionesAviso) => setActual({ texto, acciones }), []);
  const cerrar = useCallback(() => setActual(null), []);
  const aviso = <AvisoAccion texto={actual?.texto} acciones={actual?.acciones} alCerrar={cerrar} />;
  return { aviso, mostrar, cerrar };
}
