import { useEffect, useSyncExternalStore } from "react";
import { aplicarTema, elegirTema, suscribirTema, type Tema, temaActual } from "../tema";
import { Icono } from "./Icono";

/**
 * Botón que alterna claro y oscuro. Su nombre dice lo que hará al pulsarlo. Todos los que haya
 * en pantalla leen el mismo tema (`tema.ts`), así que no se desfasan entre sí.
 */
export function InterruptorTema() {
  const tema = useSyncExternalStore(suscribirTema, temaActual);

  useEffect(() => {
    aplicarTema(tema);
  }, [tema]);

  const otro: Tema = tema === "oscuro" ? "claro" : "oscuro";
  return (
    <button className="tema" type="button" aria-label={`Usar tema ${otro}`} onClick={() => elegirTema(otro)}>
      <Icono nombre={tema === "oscuro" ? "luna" : "sol"} />
    </button>
  );
}
