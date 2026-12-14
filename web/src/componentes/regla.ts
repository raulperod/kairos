// Estado del constructor de reglas (lo que muestran los controles) y su traducción a los
// campos `regla_*` del contrato. Funciones puras.
import type { CamposRegla, Serie, TipoRegla } from "../api/actividades";
import { diaDeLaSemana, diaYMes, NOMBRES_MESES } from "../fechas";

/** Lo que muestran los controles. Los números van como texto, tal como se escriben. */
export interface EstadoRegla {
  tipo: TipoRegla;
  intervalo: string;
  /** Máscara de bits de los días marcados (semanal). */
  dias: number;
  /** "1"…"31" o "ultimo" (que se envía como 31). */
  diaMes: string;
  /** "1"…"4" o "-1". */
  posicion: string;
  /** Bit del día de la semana (mensual por posición). */
  diaPosicion: number;
  /** "1"…"12". */
  mes: string;
}

export const TIPOS: { valor: TipoRegla; texto: string }[] = [
  { valor: "unica", texto: "Una sola vez" },
  { valor: "diaria", texto: "Cada día" },
  { valor: "semanal", texto: "Cada semana" },
  { valor: "mensual_dia", texto: "Cada mes, un día fijo" },
  { valor: "mensual_posicion", texto: "Cada mes, por posición" },
  { valor: "anual", texto: "Cada año" },
];

/** Días de la semana con su bit del contrato: lunes = 1 … domingo = 64. */
export const DIAS_SEMANA = [
  { bit: 1, corto: "Lun", nombre: "Lunes" },
  { bit: 2, corto: "Mar", nombre: "Martes" },
  { bit: 4, corto: "Mié", nombre: "Miércoles" },
  { bit: 8, corto: "Jue", nombre: "Jueves" },
  { bit: 16, corto: "Vie", nombre: "Viernes" },
  { bit: 32, corto: "Sáb", nombre: "Sábado" },
  { bit: 64, corto: "Dom", nombre: "Domingo" },
];

export const POSICIONES = [
  { valor: "1", texto: "Primer" },
  { valor: "2", texto: "Segundo" },
  { valor: "3", texto: "Tercer" },
  { valor: "4", texto: "Cuarto" },
  { valor: "-1", texto: "Último" },
];

/** Bit del día de la semana de una fecha (`diaDeLaSemana`: 0 = domingo). */
function bitDe(fecha: string): number {
  const dia = diaDeLaSemana(fecha);
  return dia === 0 ? 64 : 1 << (dia - 1);
}

/** Valores de partida de todos los controles, tomados de la fecha de inicio cuando aplica. */
export function reglaInicial(fechaInicio: string, tipo: TipoRegla = "unica"): EstadoRegla {
  const valida = /^\d{4}-\d{2}-\d{2}$/.test(fechaInicio);
  const { dia, mes } = valida ? diaYMes(fechaInicio) : { dia: 1, mes: 1 };
  return {
    tipo,
    intervalo: "1",
    dias: 0,
    diaMes: String(dia),
    posicion: String(Math.min(4, Math.ceil(dia / 7))),
    diaPosicion: valida ? bitDe(fechaInicio) : 1,
    mes: String(mes),
  };
}

/** Cambiar de tipo deja todo en sus valores de partida: nada del tipo anterior se arrastra. */
export function cambiarTipo(tipo: TipoRegla, fechaInicio: string): EstadoRegla {
  return reglaInicial(fechaInicio, tipo);
}

/** Valor por defecto del arrastre según el tipo (sí para todos menos "Cada día"). */
export function arrastrePorDefecto(tipo: TipoRegla): boolean {
  return tipo !== "diaria";
}

/** Texto a número; vacío o no numérico → `undefined` (se omite y lo decide el servidor). */
function numero(texto: string): number | undefined {
  if (texto.trim() === "") return undefined;
  const valor = Number(texto);
  return Number.isFinite(valor) ? valor : undefined;
}

/** Solo los campos `regla_*` que usa el tipo, con los tipos JSON del contrato. */
export function camposRegla(r: EstadoRegla): CamposRegla {
  const intervalo = numero(r.intervalo);
  const conIntervalo = intervalo === undefined ? {} : { regla_intervalo: intervalo };
  switch (r.tipo) {
    case "unica":
      return { regla_tipo: "unica" };
    case "diaria":
      return { regla_tipo: "diaria", ...conIntervalo };
    case "semanal":
      return { regla_tipo: "semanal", ...conIntervalo, ...(r.dias ? { regla_dias_semana: r.dias } : {}) };
    case "mensual_dia":
      return { regla_tipo: "mensual_dia", ...conIntervalo, regla_dia_mes: r.diaMes === "ultimo" ? 31 : Number(r.diaMes) };
    case "mensual_posicion":
      return { regla_tipo: "mensual_posicion", ...conIntervalo, regla_posicion: Number(r.posicion), regla_dias_semana: r.diaPosicion };
    case "anual":
      return { regla_tipo: "anual", regla_mes: Number(r.mes), regla_dia_mes: Number(r.diaMes) };
  }
}

/** Los campos de la regla de una serie tal como los da la API (`null` = no aplica a su tipo). */
export type ReglaDeSerie = Pick<Serie, "regla_tipo" | "regla_intervalo" | "regla_dias_semana" | "regla_dia_mes" | "regla_posicion" | "regla_mes" | "fecha_inicio">;

/** Lo que muestran los controles para la regla de una serie (inverso de `camposRegla`). */
export function estadoDeSerie(s: ReglaDeSerie): EstadoRegla {
  const base = reglaInicial(s.fecha_inicio, s.regla_tipo);
  const intervalo = s.regla_intervalo === null ? base.intervalo : String(s.regla_intervalo);
  switch (s.regla_tipo) {
    case "unica":
      return base;
    case "diaria":
      return { ...base, intervalo };
    case "semanal":
      return { ...base, intervalo, dias: s.regla_dias_semana ?? 0 };
    case "mensual_dia":
      return { ...base, intervalo, diaMes: s.regla_dia_mes === 31 ? "ultimo" : String(s.regla_dia_mes ?? base.diaMes) };
    case "mensual_posicion":
      return { ...base, intervalo, posicion: String(s.regla_posicion ?? base.posicion), diaPosicion: s.regla_dias_semana ?? base.diaPosicion };
    case "anual":
      return { ...base, mes: String(s.regla_mes ?? base.mes), diaMes: String(s.regla_dia_mes ?? base.diaMes) };
  }
}

/** Nombre del día en plural ("los lunes", "los sábados"), por bit. */
const PLURAL_DIA: Record<number, string> = { 1: "lunes", 2: "martes", 4: "miércoles", 8: "jueves", 16: "viernes", 32: "sábados", 64: "domingos" };
const POSICION_EN_PALABRAS: Record<string, string> = { "1": "primer", "2": "segundo", "3": "tercer", "4": "cuarto", "-1": "último" };

/** "a, b y c". */
function enumerar(partes: string[]): string {
  return partes.length <= 1 ? (partes[0] ?? "") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

/** "Cada mes" o "Cada 3 meses". */
const cada = (n: number, uno: string, varios: string) => (n === 1 ? `Cada ${uno}` : `Cada ${n} ${varios}`);

/**
 * La regla de una serie en palabras: "Cada semana, los lunes y jueves", "El último viernes de
 * cada mes", "Cada 3 días", "Una sola vez, el 17 de noviembre de 2026".
 */
export function reglaEnPalabras(s: ReglaDeSerie): string {
  const n = s.regla_intervalo ?? 1;
  switch (s.regla_tipo) {
    case "unica": {
      const { dia, mes } = diaYMes(s.fecha_inicio);
      return `Una sola vez, el ${dia} de ${NOMBRES_MESES[mes - 1]} de ${s.fecha_inicio.slice(0, 4)}`;
    }
    case "diaria":
      return cada(n, "día", "días");
    case "semanal": {
      const mascara = s.regla_dias_semana ?? 0;
      const dias = mascara === 127 ? "todos los días" : `los ${enumerar(DIAS_SEMANA.filter((d) => mascara & d.bit).map((d) => PLURAL_DIA[d.bit]))}`;
      return `${cada(n, "semana", "semanas")}, ${dias}`;
    }
    case "mensual_dia":
      return `${cada(n, "mes", "meses")}, ${s.regla_dia_mes === 31 ? "el último día" : `el día ${s.regla_dia_mes}`}`;
    case "mensual_posicion": {
      const dia = DIAS_SEMANA.find((d) => d.bit === s.regla_dias_semana)?.nombre.toLocaleLowerCase("es") ?? "";
      const posicion = POSICION_EN_PALABRAS[String(s.regla_posicion)] ?? "";
      return `El ${posicion} ${dia} de ${n === 1 ? "cada mes" : `cada ${n} meses`}`;
    }
    case "anual":
      return `Cada año, el ${s.regla_dia_mes} de ${NOMBRES_MESES[(s.regla_mes ?? 1) - 1]}`;
  }
}

/** Lo evidente que falta para pedir la vista previa (o `null` si no falta nada). */
export function faltante(r: EstadoRegla, fechaInicio: string): string | null {
  if (!fechaInicio) return "Indica la fecha de inicio para ver las próximas fechas.";
  if (r.tipo !== "unica" && r.tipo !== "anual" && r.intervalo.trim() === "") return "Indica cada cuánto se repite para ver las próximas fechas.";
  if (r.tipo === "semanal" && r.dias === 0) return "Marca al menos un día de la semana para ver las próximas fechas.";
  return null;
}
