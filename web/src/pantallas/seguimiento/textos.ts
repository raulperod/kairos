// Textos de Seguimiento que comparten el historial y las estadísticas: periodos en
// palabras, de quién se habla y los nombres de los estados del filtro.
import type { Alcance } from "../../api/actividades";
import type { Persona } from "../../api/personas";
import type { EstadoFiltro } from "../../api/seguimiento";
import { fechaLarga, fechaLargaConAnio } from "../../fechas";

/** Los estados del filtro, en el orden de la lista, con su nombre. */
export const ESTADOS: readonly [EstadoFiltro, string][] = [
  ["pendiente", "Pendiente"],
  ["atrasada", "Atrasada"],
  ["sin_resolver", "Sin resolver"],
  ["completada", "Completada"],
  ["a_tiempo", "A tiempo"],
  ["tarde", "Tarde"],
  ["pospuesta", "Pospuesta"],
  ["omitida", "Omitida"],
];

/** El nombre de un estado del filtro ("a_tiempo" → "A tiempo"). */
export const nombreEstado = (estado: EstadoFiltro): string => ESTADOS.find(([e]) => e === estado)?.[1] ?? estado;

const minuscula = (texto: string) => `${texto[0].toLowerCase()}${texto.slice(1)}`;
const anio = (fecha: string) => fecha.slice(0, 4);

/**
 * El periodo en palabras, en minúscula para ir dentro de una frase: "del lunes 19 de octubre al
 * martes 17 de noviembre", "del lunes 2 al domingo 8 de febrero" (mismo mes) o "el martes 17 de
 * noviembre" (un día). El año se dice solo si no es el de hoy; si cambia, en las dos fechas.
 */
export function periodoEnPalabras(desde: string, hasta: string, hoy: string): string {
  const largaDesde = minuscula(fechaLarga(desde));
  const largaHasta = minuscula(fechaLarga(hasta));
  if (anio(desde) !== anio(hasta)) return `del ${largaDesde} de ${anio(desde)} al ${largaHasta} de ${anio(hasta)}`;
  const deAnio = anio(hasta) === anio(hoy) ? "" : ` de ${anio(hasta)}`;
  if (desde === hasta) return `el ${largaDesde}${deAnio}`;
  // Mismo mes: "lunes 2" (lo que va antes de " de febrero").
  const inicio = desde.slice(0, 7) === hasta.slice(0, 7) ? largaDesde.split(" de ")[0] : largaDesde;
  return `del ${inicio} al ${largaHasta}${deAnio}`;
}

/** La cabeza de un día en una lista: "Martes 17 de noviembre", con el año si no es el de hoy. */
export function fechaDeDia(fecha: string, hoy: string): string {
  return anio(fecha) === anio(hoy) ? fechaLarga(fecha) : fechaLargaConAnio(fecha);
}

/** Agrupa por fecha lo que ya viene ordenado, sin cambiar el orden. */
export function agruparPorDia<T>(lista: T[], fechaDe: (elemento: T) => string): [string, T[]][] {
  const dias: [string, T[]][] = [];
  for (const elemento of lista) {
    const fecha = fechaDe(elemento);
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo[0] === fecha) ultimo[1].push(elemento);
    else dias.push([fecha, [elemento]]);
  }
  return dias;
}

/** Con mayúscula inicial (para empezar una oración). */
export const capital = (texto: string) => `${texto[0].toUpperCase()}${texto.slice(1)}`;

/** De quién se ve el seguimiento, para el encabezado: "Tus actividades", "Actividades de Ana López"… */
export function sujetoDelAlcance(alcance: Alcance, personas: Persona[]): string {
  if (alcance.tipo === "yo") return "Tus actividades";
  if (alcance.tipo === "persona") {
    const nombre = personas.find((p) => p.id === alcance.id)?.nombre;
    return nombre ? `Actividades de ${nombre}` : "Actividades de esta persona";
  }
  const equipo = personas.find((p) => p.equipo_id === alcance.id)?.equipo_nombre;
  return equipo ? `Todo el Equipo ${equipo}` : "Todo el equipo";
}

/** "no te tocó nada", "a Ana López no le tocó nada", "al equipo no le tocó nada". */
export function nadaParaElAlcance(alcance: Alcance, personas: Persona[]): string {
  if (alcance.tipo === "yo") return "no te tocó nada";
  if (alcance.tipo === "equipo") return "al equipo no le tocó nada";
  const nombre = personas.find((p) => p.id === alcance.id)?.nombre;
  return nombre ? `a ${nombre} no le tocó nada` : "a esta persona no le tocó nada";
}
