// Fechas `YYYY-MM-DD` en español, con aritmética propia sobre la cadena: nada pasa por la zona
// horaria del navegador (`new Date("2026-11-10")` se lee en UTC y, mostrada en local, puede
// dar el día anterior). Solo `hoyLocal` (en la zona del navegador) y `hoyEnOficina` leen el reloj.

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/**
 * Zona horaria de la oficina: la misma que `ZONA_HORARIA` de `wrangler.toml`, con la que el Worker
 * calcula "hoy". Si cambia allí, cambia aquí. Solo para lo que la API da como instante UTC.
 */
export const ZONA_OFICINA = "America/Hermosillo";

const DIA_OFICINA = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: ZONA_OFICINA });

/** El día `YYYY-MM-DD` que es en la oficina (con el que el Worker calcula "hoy"). */
export function hoyEnOficina(ahora = new Date()): string {
  return DIA_OFICINA.format(ahora);
}

const HORA_OFICINA = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ZONA_OFICINA });

/** "08:15": la hora de un instante en la oficina. */
export function horaEnOficina(instante: Date): string {
  return HORA_OFICINA.format(instante);
}

/** Nombres de los meses ("enero"…), para los selectores. */
export const NOMBRES_MESES: readonly string[] = MESES;

type Partes = { anio: number; mes: number; dia: number };

function partes(fecha: string): Partes {
  const [anio, mes, dia] = fecha.split("-").map(Number);
  return { anio, mes, dia };
}

/** Días desde 1970-01-01 (algoritmo de calendario civil de H. Hinnant, sin `Date`). */
function diaJuliano({ anio, mes, dia }: Partes): number {
  const a = mes <= 2 ? anio - 1 : anio;
  const era = Math.floor(a / 400);
  const aDeEra = a - era * 400;
  const diaDelAnio = Math.floor((153 * (mes + (mes > 2 ? -3 : 9)) + 2) / 5) + dia - 1;
  const diaDeEra = aDeEra * 365 + Math.floor(aDeEra / 4) - Math.floor(aDeEra / 100) + diaDelAnio;
  return era * 146097 + diaDeEra - 719468;
}

/** La fecha de un número de días desde 1970-01-01 (inverso de `diaJuliano`, mismo algoritmo). */
function deDiaJuliano(dias: number): string {
  const z = dias + 719468;
  const era = Math.floor(z / 146097);
  const diaDeEra = z - era * 146097;
  const aDeEra = Math.floor((diaDeEra - Math.floor(diaDeEra / 1460) + Math.floor(diaDeEra / 36524) - Math.floor(diaDeEra / 146096)) / 365);
  const diaDelAnio = diaDeEra - (365 * aDeEra + Math.floor(aDeEra / 4) - Math.floor(aDeEra / 100));
  const mp = Math.floor((5 * diaDelAnio + 2) / 153);
  const dia = diaDelAnio - Math.floor((153 * mp + 2) / 5) + 1;
  const mes = mp < 10 ? mp + 3 : mp - 9;
  const anio = aDeEra + era * 400 + (mes <= 2 ? 1 : 0);
  return `${anio}-${dos(mes)}-${dos(dia)}`;
}

/** `fecha` más `dias` días (negativo: antes). */
export function sumarDias(fecha: string, dias: number): string {
  return deDiaJuliano(diaJuliano(partes(fecha)) + dias);
}

/** 0 = domingo … 6 = sábado. El 1970-01-01 fue jueves. */
export function diaDeLaSemana(fecha: string): number {
  return (((diaJuliano(partes(fecha)) + 4) % 7) + 7) % 7;
}

/** "Martes 10 de noviembre". */
export function fechaLarga(fecha: string): string {
  const { mes, dia } = partes(fecha);
  const nombre = DIAS[diaDeLaSemana(fecha)];
  return `${nombre[0].toUpperCase()}${nombre.slice(1)} ${dia} de ${MESES[mes - 1]}`;
}

/** "Martes 17 de noviembre de 2026". */
export function fechaLargaConAnio(fecha: string): string {
  return `${fechaLarga(fecha)} de ${partes(fecha).anio}`;
}

/** Cuántos días tiene el mes (1–12) de ese año: 28 a 31. */
export function diasDelMes(anio: number, mes: number): number {
  const primeroDelSiguiente = mes === 12 ? `${anio + 1}-01-01` : `${anio}-${dos(mes + 1)}-01`;
  return partes(sumarDias(primeroDelSiguiente, -1)).dia;
}

/** El texto es una fecha `YYYY-MM-DD` que existe (no "2026-02-30" ni "17/11/2026"). */
export function fechaValida(texto: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
  const { anio, mes, dia } = partes(texto);
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasDelMes(anio, mes);
}

/**
 * Una fecha que ya se terminó de teclear: válida y con año de 2000 en adelante. Al escribir el año
 * en un `<input type="date">`, cada dígito da una fecha válida (0002, 0020, 0202).
 */
export function fechaCompleta(texto: string): boolean {
  return fechaValida(texto) && partes(texto).anio >= 2000;
}

/** "vie 27 nov 2026". */
export function fechaCorta(fecha: string): string {
  const { anio } = partes(fecha);
  return `${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)} ${anio}`;
}

/** "jueves 27 nov": el día de la semana completo, sin año. */
export function fechaConDia(fecha: string): string {
  return `${DIAS[diaDeLaSemana(fecha)]} ${fechaSinAnio(fecha)}`;
}

/** Con minúscula inicial, para ir a media frase. */
export const enMinuscula = (texto: string) => `${texto[0].toLocaleLowerCase("es")}${texto.slice(1)}`;

/** "lun". */
export function diaSemanaCorto(fecha: string): string {
  return DIAS_CORTOS[diaDeLaSemana(fecha)];
}

/** "2 nov". */
export function fechaSinAnio(fecha: string): string {
  const { mes, dia } = partes(fecha);
  return `${dia} ${MESES_CORTOS[mes - 1]}`;
}

/** "mié 11": el día de la semana corto y el número, sin mes. */
export function diaCorto(fecha: string): string {
  return `${diaSemanaCorto(fecha)} ${partes(fecha).dia}`;
}

/**
 * El vencimiento del plazo: "vence hoy" si es hoy y, si no, "vence mié 11". Sin `hoy` (el
 * historial, que no habla de hoy) siempre con la fecha.
 */
export function textoVence(vence: string, hoy?: string): string {
  return vence === hoy ? "vence hoy" : `vence ${diaCorto(vence)}`;
}

/** "hasta mié 11": el plazo en el calendario, que la muestra solo en su día de inicio. */
export function textoHasta(vence: string): string {
  return `hasta ${diaCorto(vence)}`;
}

/** "miércoles 11": el día de la semana completo y el número, sin mes. */
function diaLargo(fecha: string): string {
  return `${DIAS[diaDeLaSemana(fecha)]} ${partes(fecha).dia}`;
}

/** "vence el miércoles 11": el vencimiento para el lector. */
export function venceEnPalabras(vence: string): string {
  return `vence el ${diaLargo(vence)}`;
}

/** "hasta el miércoles 11": el "hasta mié 11" del calendario para el lector. */
export function hastaEnPalabras(vence: string): string {
  return `hasta el ${diaLargo(vence)}`;
}

/** "lun 9 → mié 11 nov": el mes solo al final, o en las dos si cambia ("lun 30 nov → mié 2 dic"). */
export function textoPlazo(inicio: string, vence: string): string {
  const mismoMes = inicio.slice(0, 7) === vence.slice(0, 7);
  const desde = mismoMes ? diaCorto(inicio) : `${diaSemanaCorto(inicio)} ${fechaSinAnio(inicio)}`;
  return `${desde} → ${diaSemanaCorto(vence)} ${fechaSinAnio(vence)}`;
}

/** Día del mes (1–31) y mes (1–12) de la fecha. */
export function diaYMes(fecha: string): { dia: number; mes: number } {
  const { dia, mes } = partes(fecha);
  return { dia, mes };
}

/** Días de `desde` a `hasta` (positivo si `hasta` es posterior). */
export function diasEntre(desde: string, hasta: string): number {
  return diaJuliano(partes(hasta)) - diaJuliano(partes(desde));
}

/** "ayer" o "N días". */
export function textoAtraso(dias: number): string {
  return dias === 1 ? "ayer" : `${dias} días`;
}

/** "15 min", "1 h", "1 h 30 min". */
export function duracionTexto(minutos: number): string {
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  if (horas === 0) return `${resto} min`;
  return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`;
}

const dos = (n: number) => String(n).padStart(2, "0");

/** Fecha local del navegador `YYYY-MM-DD` (solo como respaldo cuando la API no la ha dicho). */
export function hoyLocal(ahora = new Date()): string {
  return `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
}
