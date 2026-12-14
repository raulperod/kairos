import type { ButtonHTMLAttributes, Ref } from "react";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: "primario" | "secundario" | "texto";
  /** Ocupa todo el ancho de su contenedor. */
  ancho?: boolean;
  /** Hay una operación en curso: se deshabilita y muestra un giro junto al texto. */
  ocupado?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Botón de la aplicación (44 px de alto como mínimo). `type` es `button` salvo que se indique. */
export function Boton({ variante = "primario", ancho = false, ocupado = false, className, children, disabled, type = "button", ...resto }: Props) {
  const clases = ["boton", `boton--${variante}`, ancho && "boton--ancho", className].filter(Boolean).join(" ");
  return (
    <button {...resto} type={type} className={clases} disabled={disabled || ocupado} aria-busy={ocupado || undefined}>
      {ocupado && <span className="boton__giro" aria-hidden="true" />}
      {children}
    </button>
  );
}
