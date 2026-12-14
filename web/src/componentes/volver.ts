// A dónde regresa el "Volver" del detalle de una actividad: al lugar desde el que se abrió, con su
// vista, fecha y filtros (la URL completa), y si no se sabe, a Hoy. Viaja en el `state` de la
// navegación, así que no ensucia la dirección ni sobrevive a una recarga (entonces es Hoy).
import { useLocation } from "react-router-dom";

export interface Volver {
  /** Ruta con su consulta (`/calendario?vista=mes&fecha=…`). */
  a: string;
  texto: string;
}

/** El `state` con que se navega al detalle (y del detalle a Editar, y de vuelta). */
export interface EstadoDetalle {
  volver?: Volver;
}

export const VOLVER_A_HOY: Volver = { a: "/", texto: "Volver a Hoy" };

/** Las pantallas que abren el detalle y no son Hoy (Hoy es lo que se usa sin origen). */
const ORIGENES: readonly [RegExp, string][] = [
  [/^\/calendario$/, "Volver al calendario"],
  [/^\/seguimiento(\/.*)?$/, "Volver al seguimiento"],
  [/^\/administracion\/bitacora$/, "Volver a la bitácora"],
];

/** El `state` para un enlace al detalle desde la pantalla actual. */
export function useEstadoHaciaDetalle(): EstadoDetalle | undefined {
  const { pathname, search } = useLocation();
  const origen = ORIGENES.find(([ruta]) => ruta.test(pathname));
  return origen ? { volver: { a: `${pathname}${search}`, texto: origen[1] } } : undefined;
}

/** El "Volver" que trae un `state` (solo rutas internas), o Hoy. */
export function volverDe(estado: unknown): Volver {
  const volver = (estado as EstadoDetalle | null)?.volver;
  if (volver && typeof volver.a === "string" && typeof volver.texto === "string" && volver.a.startsWith("/") && !volver.a.startsWith("//")) return volver;
  return VOLVER_A_HOY;
}
