// Datos de ejemplo de Administración > Ausencias (forma exacta del contrato de la API). Las fechas
// van respecto al día real del navegador, que es el "hoy" de la pantalla en las pruebas.
import type { ActividadDeAusencia, ActividadesDeAusencia, Ausencia } from "../api/ausencias";
import { hoyLocal, sumarDias } from "../fechas";
import { vistaHoy } from "./actividades";
import type { Simulada } from "./api";
import { ANA, DIEGO, LAURA, persona } from "./cuentas";

export const HOY = hoyLocal();
/** `GET /api/hoy` con la fecha de hoy, para que la pantalla y las pruebas coincidan. */
export const HOY_DE_HOY = vistaHoy([], [], HOY);

/** Marta Ruiz, de Operaciones: la que se ausenta en los ejemplos. */
export const MARTA = persona({ id: 12, nombre: "Marta Ruiz" });
/** Lo que `GET /api/personas` da a la jefa de Operaciones (Laura): su equipo, por nombre. */
export const EQUIPO_JEFE: Simulada = { estado: 200, cuerpo: [ANA, DIEGO, LAURA, MARTA] };

/** Una ausencia (por omisión, la solicitud de Marta para dentro de 3 a 7 días). */
export function ausencia(parcial: Partial<Ausencia> = {}): Ausencia {
  return {
    id: 30,
    usuario_id: MARTA.id,
    nombre: MARTA.nombre,
    desde: sumarDias(HOY, 3),
    hasta: sumarDias(HOY, 7),
    estado: "solicitada",
    nota: null,
    motivo_rechazo: null,
    creada_por: MARTA.id,
    creada_por_nombre: MARTA.nombre,
    creada_en: "2026-11-10T15:00:00Z",
    decidida_por: null,
    decidida_por_nombre: null,
    decidida_en: null,
    version: 3,
    cubiertas: 0,
    pausadas: 0,
    ...parcial,
  };
}

/** Una actividad de la ausencia (por omisión, pausada). */
export function actividad(parcial: Partial<ActividadDeAusencia> = {}): ActividadDeAusencia {
  return { serie_id: 101, titulo: "Reporte diario de caja", categoria: null, fechas: 5, suplente_id: null, suplencia_no_aplica: false, ...parcial };
}

export const CAJA = actividad();
export const CONCILIACION = actividad({ serie_id: 102, titulo: "Conciliación semanal", fechas: 1 });
export const CIERRE = actividad({ serie_id: 103, titulo: "Cierre de mes", fechas: 1 });

/** Respuesta 200 de `GET /api/ausencias/:id/actividades`. */
export function actividadesDe(a: Ausencia, actividades: ActividadDeAusencia[] = [CAJA, CONCILIACION, CIERRE], sin_fechas = 0): Simulada {
  const cuerpo: ActividadesDeAusencia = { ausencia: a, actividades, sin_fechas };
  return { estado: 200, cuerpo };
}
