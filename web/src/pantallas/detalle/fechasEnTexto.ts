// Fechas de la API (`AAAA-MM-DD`) en la forma corta de la interfaz. Funciones puras.
import { fechaTecleada } from "../../componentes/DialogoPosponer";
import { fechaCorta, fechaValida } from "../../fechas";

/** "mar 24 nov"; si no es del año de `hoy`, "mar 5 ene 2027". */
export const fechaLegible = (fecha: string, hoy: string) => (fecha.slice(0, 4) === hoy.slice(0, 4) ? fechaTecleada(fecha) : fechaCorta(fecha));

/** Un mensaje de la API con cada fecha `AAAA-MM-DD` (válida y suelta) en su forma corta. */
export const fechasEnTexto = (mensaje: string, hoy: string) =>
  mensaje.replace(/(?<![\d-])\d{4}-\d{2}-\d{2}(?![\d-])/g, (fecha) => (fechaValida(fecha) ? fechaLegible(fecha, hoy) : fecha));
