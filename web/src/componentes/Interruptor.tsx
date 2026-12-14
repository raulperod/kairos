import type { InputHTMLAttributes, Ref } from "react";
import { Icono } from "./Icono";

interface Comunes extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role" | "id" | "className" | "aria-label" | "aria-labelledby"> {
  id: string;
  /** Id del texto que lo explica (la ayuda del renglón). */
  descritoPor?: string;
  /** Clase extra de la caja (p. ej. para colocarlo en una rejilla). */
  clase?: string;
  ref?: Ref<HTMLInputElement>;
}

/** Siempre con nombre accesible: por un texto visible o, si ninguno lo dice entero, uno propio. */
type Props = Comunes &
  (
    | {
        /** Ids (separados por espacio) del texto que lo nombra: el nombre del renglón que lo lleva. */
        nombradoPor: string;
        nombre?: never;
      }
    | {
        /** Nombre propio cuando ningún texto visible lo dice entero (p. ej. "Resumen del día, Correo"). */
        nombre: string;
        nombradoPor?: never;
      }
  );

/**
 * Interruptor de encendido y apagado: una pestaña que se corre sobre su pista (no una píldora).
 * Es una casilla nativa con `role="switch"`, invisible sobre toda la caja de 44 px, así que el
 * teclado, el clic y el lector de pantalla funcionan como en cualquier casilla. Encendido, la
 * pestaña va a la derecha y la pista lleva la palomita: el estado no se dice solo con color.
 */
export function Interruptor({ id, nombradoPor, nombre, descritoPor, clase, ref, ...resto }: Props) {
  return (
    <label className={["interruptor", clase].filter(Boolean).join(" ")}>
      <input
        {...resto}
        ref={ref}
        id={id}
        className="interruptor__control"
        type="checkbox"
        role="switch"
        aria-labelledby={nombradoPor}
        aria-label={nombre}
        aria-describedby={descritoPor}
      />
      <span className="interruptor__pista" aria-hidden="true">
        <Icono nombre="check" />
      </span>
    </label>
  );
}
