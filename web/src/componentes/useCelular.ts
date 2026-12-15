import { useSyncExternalStore } from "react";

/** El corte de celular de los estilos (`@container app (max-width: 47.99rem)`). */
export const CONSULTA_CELULAR = "(max-width: 47.99rem)";

function consulta(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(CONSULTA_CELULAR) : null;
}

function suscribir(avisar: () => void): () => void {
  const lista = consulta();
  lista?.addEventListener("change", avisar);
  return () => lista?.removeEventListener("change", avisar);
}

/**
 * `true` en pantallas angostas (celular), para lo que el CSS no puede resolver solo: una vista que
 * cambia de estructura, no solo de acomodo. Se actualiza al girar el teléfono o cambiar el ancho.
 */
export function useCelular(): boolean {
  return useSyncExternalStore(suscribir, () => consulta()?.matches ?? false, () => false);
}
