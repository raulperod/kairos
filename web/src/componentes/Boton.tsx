import type { ButtonHTMLAttributes, Ref } from "react";
import { Giro } from "./Giro";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: "primario" | "secundario" | "texto";
  /** Ocupa todo el ancho de su contenedor. */
  ancho?: boolean;
  /**
   * Hay una operación en curso: muestra un giro junto al texto, conserva el foco (`aria-busy` y
   * `aria-disabled`, nunca `disabled`) e ignora el clic y el envío del formulario.
   */
  ocupado?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Botón de la aplicación (44 px de alto como mínimo). `type` es `button` salvo que se indique. */
export function Boton({ variante = "primario", ancho = false, ocupado = false, className, children, disabled, type = "button", onClick, ...resto }: Props) {
  const clases = ["boton", `boton--${variante}`, ancho && "boton--ancho", className].filter(Boolean).join(" ");
  return (
    <button
      {...resto}
      type={type}
      className={clases}
      // Ocupado manda sobre `disabled`: deshabilitarlo le quitaría el foco.
      disabled={disabled && !ocupado}
      aria-busy={ocupado || resto["aria-busy"]}
      aria-disabled={ocupado || resto["aria-disabled"]}
      onClick={(evento) => {
        // `preventDefault` detiene también el envío (con clic o con Enter en un campo).
        if (ocupado) return evento.preventDefault();
        onClick?.(evento);
      }}
    >
      {ocupado && <Giro tamano="chico" />}
      {children}
    </button>
  );
}
