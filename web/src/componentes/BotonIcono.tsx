import type { ButtonHTMLAttributes, Ref } from "react";
import { Icono, type NombreIcono } from "./Icono";

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> {
  icono: NombreIcono;
  /** Nombre accesible: el botón no lleva texto a la vista. */
  nombre: string;
  ref?: Ref<HTMLButtonElement>;
}

/** Botón de solo icono, de 44 px. `type` es `button` salvo que se indique. */
export function BotonIcono({ icono, nombre, className, type = "button", ref, ...resto }: Props) {
  return (
    <button {...resto} ref={ref} type={type} className={className ? `boton-icono ${className}` : "boton-icono"} aria-label={nombre}>
      <Icono nombre={icono} />
    </button>
  );
}
