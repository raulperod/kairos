// Cuántas actividades hay de cada estado en cada día del rango (los contadores del Mes).
import type { Item, Situacion } from "../../api/actividades";
import type { EstadoGlifo } from "../../componentes/Glifo";
import { sumarDias } from "../../fechas";

export interface ResumenDia {
  fecha: string;
  hechas: number;
  pendientes: number;
  atrasadas: number;
  sinResolver: number;
  omitidas: number;
}

type Contador = keyof Omit<ResumenDia, "fecha">;

/** El contador de cada situación. */
export const CONTADOR: Record<Situacion, Contador> = {
  completada: "hechas",
  pendiente: "pendientes",
  atrasada: "atrasadas",
  sin_resolver: "sinResolver",
  omitida: "omitidas",
};

/** Un día con todo en cero. */
export const diaEnCero = (fecha: string): ResumenDia => ({ fecha, hechas: 0, pendientes: 0, atrasadas: 0, sinResolver: 0, omitidas: 0 });

/**
 * Un elemento por día de `desde` a `hasta` (también los días sin nada, en cero), contando cada
 * actividad en su fecha efectiva (una pospuesta cuenta en su fecha nueva). Lo de fuera del rango
 * no se cuenta.
 */
export function resumir(items: Item[], desde: string, hasta: string): ResumenDia[] {
  const dias = new Map<string, ResumenDia>();
  for (let fecha = desde; fecha <= hasta; fecha = sumarDias(fecha, 1)) {
    dias.set(fecha, diaEnCero(fecha));
  }
  for (const item of items) {
    const dia = dias.get(item.fecha_efectiva);
    if (dia) dia[CONTADOR[item.situacion]] += 1;
  }
  return [...dias.values()];
}

/** Cómo se dice y se dibuja cada contador. */
export interface Palabra {
  clave: Contador;
  uno: string;
  varios: string;
  /** El nombre en la leyenda del Mes. */
  leyenda: string;
  /** Su glifo, que también nombra su clase (`cuenta-dia--…`). */
  glifo: EstadoGlifo;
}

/**
 * Cada contador en el orden en que se dice: de lo más vivo a lo cerrado. "Sin resolver" no
 * cambia en plural ("2 sin resolver").
 */
export const PALABRAS: readonly Palabra[] = [
  { clave: "hechas", uno: "hecha", varios: "hechas", leyenda: "Hechas", glifo: "hecha" },
  { clave: "pendientes", uno: "pendiente", varios: "pendientes", leyenda: "Pendientes", glifo: "pendiente" },
  { clave: "atrasadas", uno: "atrasada", varios: "atrasadas", leyenda: "Atrasadas", glifo: "atrasada" },
  { clave: "sinResolver", uno: "sin resolver", varios: "sin resolver", leyenda: "Sin resolver", glifo: "sin-resolver" },
  { clave: "omitidas", uno: "omitida", varios: "omitidas", leyenda: "Omitidas", glifo: "omitida" },
];

/** "2 hechas, 1 pendiente, 1 atrasada, 1 sin resolver" (solo los estados que hay) o "sin actividades". */
export function resumenEnPalabras(dia: ResumenDia): string {
  const partes = PALABRAS.filter(({ clave }) => dia[clave] > 0).map(({ clave, uno, varios }) => `${dia[clave]} ${dia[clave] === 1 ? uno : varios}`);
  return partes.length > 0 ? partes.join(", ") : "sin actividades";
}

/** "9 actividades: 2 hechas, 6 pendientes, 1 omitida" (el resumen del Día y la Semana). */
export function resumenDeActividades(items: Item[]): string {
  const cuenta = diaEnCero("");
  for (const item of items) cuenta[CONTADOR[item.situacion]] += 1;
  return `${items.length} ${items.length === 1 ? "actividad" : "actividades"}: ${resumenEnPalabras(cuenta)}`;
}
