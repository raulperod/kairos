import { useState } from "react";
import { Boton } from "./Boton";
import { Icono } from "./Icono";

export const FALLO_AL_COPIAR = "No se pudo copiar; selecciónalo y cópialo a mano";

interface Props {
  /** Lo que se copia. */
  texto: string;
  /** Texto del botón: "Copiar códigos", "Copiar clave"… */
  etiqueta: string;
  /**
   * Anuncia el resultado en la región viva de la pantalla. Sin él (dentro de un cuadro modal,
   * donde la región de la pantalla queda oculta), el resultado junto al botón es la región viva.
   */
  anunciar?(mensaje: string): void;
}

/**
 * Copia `texto` al portapapeles. El resultado se ve junto al botón y se anuncia; si el
 * navegador no lo permite, se pide copiarlo a mano (el texto está a la vista y es seleccionable).
 */
export function BotonCopiar({ texto, etiqueta, anunciar }: Props) {
  const [resultado, setResultado] = useState<"copiado" | "fallo" | null>(null);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setResultado("copiado");
      anunciar?.("Copiado al portapapeles.");
    } catch {
      // Sin permiso, sin contexto seguro o sin `navigator.clipboard`.
      setResultado("fallo");
      anunciar?.("No se pudo copiar al portapapeles; selecciónalo y cópialo a mano.");
    }
  }

  return (
    <span className="copiar">
      <Boton variante="secundario" onClick={() => void copiar()}>
        {etiqueta}
      </Boton>
      {/* Sin `anunciar`, este contenedor (siempre presente) es la región viva. */}
      <span className="copiar__lugar" role={anunciar ? undefined : "status"}>
        {resultado === "copiado" && (
          <span className="copiar__resultado">
            <Icono nombre="check" chico />
            Copiado
          </span>
        )}
        {resultado === "fallo" && (
          <span className="copiar__resultado copiar__resultado--fallo">
            <Icono nombre="alerta" chico />
            {FALLO_AL_COPIAR}
          </span>
        )}
      </span>
    </span>
  );
}
