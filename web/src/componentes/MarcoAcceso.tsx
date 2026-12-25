import { type ReactNode, useEffect } from "react";
import { Marca } from "./Marca";
import { InterruptorTema } from "./InterruptorTema";

interface Props {
  /** Texto de la pestaña de la hoja (el encabezado de la pantalla). Sin él, el contenido va suelto. */
  titulo?: string;
  children: ReactNode;
}

/**
 * Marco de las pantallas sin navegación (inicio de sesión, cambio de contraseña y estados de
 * arranque): marca, interruptor de tema y una hoja con pestaña. El marco con barras de
 * navegación es otro componente.
 */
export function MarcoAcceso({ titulo, children }: Props) {
  useEffect(() => {
    document.title = titulo ? `${titulo} · Kairos` : "Kairos";
  }, [titulo]);
  return (
    <div className="app app--pagina">
      <main className="acceso">
        <div className="acceso__tema">
          <InterruptorTema />
        </div>
        <p className="acceso__marca">
          <Marca />
        </p>
        {titulo === undefined ? (
          children
        ) : (
          <div className="acceso__hoja">
            <h1 className="separador__pestana">{titulo}</h1>
            {children}
          </div>
        )}
      </main>
    </div>
  );
}
