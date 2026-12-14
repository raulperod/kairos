// Rangos de fechas del calendario. Las fechas son texto `YYYY-MM-DD` y toda la aritmética pasa
// por `fechas.ts`, que no usa la zona horaria del navegador: el día no se corre en ningún huso.
// La semana va de lunes a domingo.
import { diaDeLaSemana, diasDelMes, fechaLargaConAnio, NOMBRES_MESES, sumarDias } from "../../fechas";

export type Vista = "dia" | "semana" | "mes";

export const VISTAS: readonly Vista[] = ["dia", "semana", "mes"];

const dos = (n: number) => String(n).padStart(2, "0");
const anioDe = (fecha: string) => Number(fecha.slice(0, 4));
const mesDe = (fecha: string) => Number(fecha.slice(5, 7));
const diaDe = (fecha: string) => Number(fecha.slice(8, 10));

/** El lunes de la semana de `fecha` (domingo = 0, así que el domingo retrocede 6). */
function lunesDe(fecha: string): string {
  return sumarDias(fecha, -((diaDeLaSemana(fecha) + 6) % 7));
}

function primeroDelMes(fecha: string): string {
  return `${fecha.slice(0, 8)}01`;
}

function ultimoDelMes(fecha: string): string {
  return `${fecha.slice(0, 8)}${dos(diasDelMes(anioDe(fecha), mesDe(fecha)))}`;
}

/**
 * Las fechas que pide cada vista: el día; la semana de lunes a domingo; el mes en semanas
 * completas (del lunes de la semana del día 1 al domingo de la del último), como la cuadrícula.
 */
export function rangoDe(vista: Vista, fecha: string): { desde: string; hasta: string } {
  if (vista === "dia") return { desde: fecha, hasta: fecha };
  if (vista === "semana") {
    const lunes = lunesDe(fecha);
    return { desde: lunes, hasta: sumarDias(lunes, 6) };
  }
  return { desde: lunesDe(primeroDelMes(fecha)), hasta: sumarDias(lunesDe(ultimoDelMes(fecha)), 6) };
}

/**
 * La fecha `pasos` periodos antes (negativo) o después. El mes conserva el día cuando existe
 * y, si no, usa el último del mes destino (31 de enero + 1 mes = 28 de febrero).
 */
export function mover(vista: Vista, fecha: string, pasos: number): string {
  if (vista === "dia") return sumarDias(fecha, pasos);
  if (vista === "semana") return sumarDias(fecha, 7 * pasos);
  const meses = anioDe(fecha) * 12 + (mesDe(fecha) - 1) + pasos;
  const anio = Math.floor(meses / 12);
  const mes = meses - anio * 12 + 1;
  const dia = Math.min(diaDe(fecha), diasDelMes(anio, mes));
  return `${anio}-${dos(mes)}-${dos(dia)}`;
}

/** Las semanas de la cuadrícula del mes: filas de lunes a domingo, con los días de los meses vecinos. */
export function semanasDelMes(fecha: string): string[][] {
  const { desde, hasta } = rangoDe("mes", fecha);
  const semanas: string[][] = [];
  for (let lunes = desde; lunes <= hasta; lunes = sumarDias(lunes, 7)) {
    semanas.push(Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i)));
  }
  return semanas;
}

/** "17 de noviembre" (sin día de la semana ni año). */
function diaYNombreDelMes(fecha: string): string {
  return `${diaDe(fecha)} de ${NOMBRES_MESES[mesDe(fecha) - 1]}`;
}

/**
 * El periodo en palabras: "Martes 17 de noviembre de 2026", "Semana del 16 al 22 de noviembre
 * de 2026" (cruzando mes o año, con ambos meses y, si hace falta, ambos años) y "Noviembre de 2026".
 */
export function tituloPeriodo(vista: Vista, fecha: string): string {
  if (vista === "dia") return fechaLargaConAnio(fecha);
  if (vista === "mes") {
    const nombre = NOMBRES_MESES[mesDe(fecha) - 1];
    return `${nombre[0].toUpperCase()}${nombre.slice(1)} de ${anioDe(fecha)}`;
  }
  const { desde, hasta } = rangoDe("semana", fecha);
  if (anioDe(desde) !== anioDe(hasta)) return `Semana del ${diaYNombreDelMes(desde)} de ${anioDe(desde)} al ${diaYNombreDelMes(hasta)} de ${anioDe(hasta)}`;
  if (mesDe(desde) !== mesDe(hasta)) return `Semana del ${diaYNombreDelMes(desde)} al ${diaYNombreDelMes(hasta)} de ${anioDe(hasta)}`;
  return `Semana del ${diaDe(desde)} al ${diaYNombreDelMes(hasta)} de ${anioDe(hasta)}`;
}
