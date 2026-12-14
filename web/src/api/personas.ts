// Personas que el actor alcanza (`GET /api/personas`). Reflejan exactamente el contrato de la API.
import { pedir } from "./cliente";

/** Una cuenta activa, con su equipo actual. */
export interface Persona {
  id: number;
  nombre: string;
  equipo_id: number | null;
  equipo_nombre: string | null;
}

/**
 * `GET /api/personas`, por nombre: el miembro se ve a sí mismo; el jefe, a su equipo (él
 * incluido); el administrador, todas las cuentas activas.
 */
export function personas(): Promise<Persona[]> {
  return pedir<Persona[]>("GET", "/api/personas");
}
