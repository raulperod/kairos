import { useState } from "react";

/**
 * `true` cuando la fila pasó a hecha a la vista de la persona (el sello se anima); `false` si ya
 * llegó hecha al pintarse.
 */
export function useRecienHecha(hecha: boolean): boolean {
  const [vistaSinHacer, setVistaSinHacer] = useState(!hecha);
  if (!hecha && !vistaSinHacer) setVistaSinHacer(true);
  return hecha && vistaSinHacer;
}
