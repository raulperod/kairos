import { useEffect, useState } from "react";

/**
 * Espera antes de mostrar un "guardando…": si el servidor responde antes, no se ve nada y la fila
 * no cambia de alto. Es la misma que `--espera-lenta` de `estilos/tokens.css`, con la que aparece
 * el giro de la casilla.
 */
export const ESPERA_LENTA_MS = 400;

/** `true` cuando `activo` lleva `ms` sin apagarse; vuelve a `false` en cuanto se apaga. */
export function useRetrasado(activo: boolean, ms = ESPERA_LENTA_MS): boolean {
  const [vencido, setVencido] = useState(false);
  useEffect(() => {
    if (!activo) {
      setVencido(false);
      return;
    }
    const temporizador = setTimeout(() => setVencido(true), ms);
    return () => clearTimeout(temporizador);
  }, [activo, ms]);
  return activo && vencido;
}
