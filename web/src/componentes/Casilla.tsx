import type { InputHTMLAttributes, Ref } from "react";
import { Giro } from "./Giro";
import { Icono } from "./Icono";

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> {
  /**
   * La caja que la envuelve. `label` (por omisión) hace tocable toda la caja de 44 px; `span` es
   * para cuando el texto ya lleva su propio `<label htmlFor>` al lado.
   */
  como?: "label" | "span";
  /** Clase extra de la caja (p. ej. `casilla--opcion`, junto a su texto en un formulario). */
  clase?: string;
  /** Lleva el giro que aparece en lugar de la caja si guardar tarda (filas de actividad). */
  conGiro?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** Casilla de 44 px: la casilla nativa, invisible, sobre la caja dibujada con su palomita. */
export function Casilla({ como: Caja = "label", clase, conGiro = false, ref, ...resto }: Props) {
  return (
    <Caja className={clase ? `casilla ${clase}` : "casilla"}>
      <input {...resto} ref={ref} className="casilla__control" type="checkbox" />
      <span className="casilla__caja">
        <Icono nombre="check" />
      </span>
      {conGiro && <Giro tamano="casilla" />}
    </Caja>
  );
}
