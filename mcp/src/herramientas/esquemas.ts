// Piezas de los esquemas de entrada (zod). Solo validan la forma; Kairos repite la validación
// con sus reglas (`api/src/actividades/cuerpo.rs`, `api/src/entrada.rs`). Las entradas de las
// herramientas de escritura son `z.strictObject`: un campo que no existe (`a_cargo`, `usuario`…)
// es un error de validación en vez de perderse sin aviso.
import { z } from "zod";
import type { Herramienta } from "../tipos";

/** `true` si `AAAA-MM-DD` existe en el calendario (sin 2026-13-01 ni 2026-02-30). */
function existe(texto: string): boolean {
  const [anio, mes, dia] = texto.split("-").map(Number);
  const instante = new Date(Date.UTC(anio, mes - 1, dia));
  return instante.getUTCFullYear() === anio && instante.getUTCMonth() === mes - 1 && instante.getUTCDate() === dia;
}

export const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe tener el formato AAAA-MM-DD")
  .refine(existe, "Esa fecha no existe en el calendario");

export const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "La hora debe tener el formato HH:MM (de 00:00 a 23:59)");

export const actividadId = z.number().int().positive().describe("El actividad_id que dan las otras herramientas");

export const subtareaId = z.number().int().positive().describe("El subtarea_id que da detalle_pendiente");

/** El largo del título de una subtarea lo valida Kairos (`cuerpo.rs`); aquí solo la forma. */
export const tituloDeSubtarea = z.string().min(1, "El título de la subtarea es obligatorio");

export const titulosDeSubtareas = z.array(tituloDeSubtarea).min(1).max(20, "Máximo 20 subtareas");

export const titulo = z.string().min(1, "El título es obligatorio").max(120, "El título no puede pasar de 120 caracteres");

export const notas = z.string().max(2000, "Las notas no pueden pasar de 2000 caracteres");

export const prioridad = z.enum(["alta", "media", "baja"]);

export const nombreDeCategoria = z.string().min(1).max(100);

const MENSAJE_PLAZO = "El plazo es de 1 a 31 días";

export const plazoDias = z
  .number()
  .int(MENSAJE_PLAZO)
  .min(1, MENSAJE_PLAZO)
  .max(31, MENSAJE_PLAZO)
  .describe("Días para terminarla, contando el de inicio (1 a 31); 1 por omisión");

/**
 * Recortado, de 1 a 1000 caracteres, como en la app (`COMENTARIO_MAXIMO` de
 * `api/src/actividades/cuerpo_ocurrencia.rs`). Puros espacios es vacío: desde la IA no se borra.
 */
export const comentario = z
  .string()
  .trim()
  .min(1, "Escribe el comentario; desde la IA no se puede borrar")
  .max(1000, "El comentario no puede tener más de 1000 caracteres");

/**
 * El comentario opcional de completar: recortado, hasta 1000 caracteres. Vacío o puros espacios
 * es como no mandarlo (las IA suelen mandar `""` en un campo opcional): no borra el que hay.
 */
export const comentarioOpcional = z
  .string()
  .trim()
  .max(1000, "El comentario no puede tener más de 1000 caracteres");

/** Recortado, de 1 a 500 caracteres (`MOTIVO_MAXIMO` de `cuerpo_ocurrencia.rs`). */
export const motivo = z
  .string()
  .trim()
  .min(1, "El motivo es obligatorio")
  .max(500, "El motivo no puede tener más de 500 caracteres");

/** La fecha a la que se pospone; el rango (de hoy a 366 días) lo valida Kairos con su «hoy». */
export const fechaNueva = fecha.describe(
  "Fecha nueva (AAAA-MM-DD, día de America/Hermosillo), de hoy a 366 días, distinta de la fecha vigente",
);

/** Tipos de repetición de Kairos. */
export const TIPOS_DE_REPETICION = ["unica", "diaria", "semanal", "mensual_dia", "mensual_posicion", "anual"] as const;

/**
 * Los campos de la regla de `cuerpo.rs` (sin el prefijo `regla_`) y la fecha de fin. Estricto, como
 * las entradas de escritura: un campo desconocido es un error, no se descarta en silencio.
 */
export const recurrencia = z.strictObject({
  tipo: z.enum(TIPOS_DE_REPETICION),
  intervalo: z.number().int().min(1).max(1000).optional().describe("Cada cuántos días, semanas o meses; 1 por omisión"),
  dias_semana: z
    .number()
    .int()
    .min(1)
    .max(127)
    .optional()
    .describe("Semanal y mensual_posicion: suma de lunes=1, martes=2, miércoles=4, jueves=8, viernes=16, sábado=32, domingo=64"),
  dia_mes: z.number().int().min(1).max(31).optional().describe("mensual_dia y anual: día del mes"),
  posicion: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)])
    .optional()
    .describe("mensual_posicion: 1 primero, 2 segundo, 3 tercero, 4 cuarto, -1 último"),
  mes: z.number().int().min(1).max(12).optional().describe("anual: mes (1 a 12)"),
  fecha_fin: fecha.optional().describe("Última fecha posible (AAAA-MM-DD); sin ella no termina"),
  si_no_habil: z
    .enum(["igual", "saltar", "siguiente", "anterior"])
    .optional()
    .describe(
      "Si la fecha cae en día no hábil: igual (se hace ese día), saltar, siguiente o anterior (día hábil). " +
        "Por omisión, saltar en diaria y semanal, siguiente en mensual y anual. Para “cada día hábil”: " +
        "semanal con dias_semana 31 y saltar. En una sola vez (unica) solo vale igual",
    ),
});

/** Una herramienta con su tipo de entrada concreto, guardada junto a las demás. */
export function definir<E extends z.ZodObject>(herramienta: Herramienta<E>): Herramienta {
  return herramienta as unknown as Herramienta;
}
