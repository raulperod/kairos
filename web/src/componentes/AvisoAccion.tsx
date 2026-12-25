import { type ReactNode, useCallback, useState } from "react";
import { Boton } from "./Boton";
import { Icono } from "./Icono";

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
 * Lo que acaba de pasar, a la vista y sin autocierre: se queda hasta que se cierra o lo reemplaza
 * otro. Las acciones no lo cierran solas; si hace falta, que llamen a `cerrar`.
 */
export function AvisoAccion({ texto, acciones = [], alCerrar }: Props) {
  return (
    <div role="status">
      {texto && (
        <div className="nota aviso-accion">
          <Icono nombre="info" />
          <span className="aviso-accion__texto">{texto}</span>
          <span className="aviso-accion__botones">
            {acciones.map((accion) => (
              <Boton key={accion.texto} variante="texto" onClick={accion.alActivar}>
                {accion.texto}
              </Boton>
            ))}
            <button type="button" className="boton-icono" aria-label="Cerrar" onClick={alCerrar}>
              <Icono nombre="quitar" />
            </button>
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
