// Fechas de la API (`AAAA-MM-DD`) en la forma corta de la interfaz. Funciones puras.
import type { Item } from "../../api/actividades";
import { fechaTecleada } from "../../componentes/DialogoPosponer";
import { diaYMes, fechaCorta, fechaValida, NOMBRES_MESES } from "../../fechas";

/** "mar 24 nov"; si no es del año de `hoy`, "mar 5 ene 2027". */
export const fechaLegible = (fecha: string, hoy: string) => (fecha.slice(0, 4) === hoy.slice(0, 4) ? fechaTecleada(fecha) : fechaCorta(fecha));

/** Un mensaje de la API con cada fecha `AAAA-MM-DD` (válida y suelta) en su forma corta. */
export const fechasEnTexto = (mensaje: string, hoy: string) =>
  mensaje.replace(/(?<![\d-])\d{4}-\d{2}-\d{2}(?![\d-])/g, (fecha) => (fechaValida(fecha) ? fechaLegible(fecha, hoy) : fecha));

/**
 * Por qué una fecha no está en su día: "Pasó del 15 de mayo por ser sábado", "… por Día del Trabajo"
 * o, si ya no se sabe el motivo, "Pasó del 15 de mayo". `null` si el calendario no la movió o si la
 * pospusieron a mano (eso lo dice "Pospuesta").
 */
export function textoMovida(item: Pick<Item, "fecha_original" | "fecha_efectiva" | "pospuesta" | "movida_por">): string | null {
  if (item.pospuesta || item.fecha_efectiva === item.fecha_original) return null;
  const { dia, mes } = diaYMes(item.fecha_original);
  const paso = `Pasó del ${dia} de ${NOMBRES_MESES[mes - 1]}`;
  const motivo = item.movida_por;
  if (motivo === null) return paso;
  return `${paso} por ${motivo === "sábado" || motivo === "domingo" ? `ser ${motivo}` : motivo}`;
}

/** `textoMovida` para ir a media frase (un nombre accesible): con minúscula inicial. */
export function textoMovidaEnFrase(item: Parameters<typeof textoMovida>[0]): string | null {
  const texto = textoMovida(item);
  return texto && `${texto[0].toLocaleLowerCase("es")}${texto.slice(1)}`;
}
