// Las cuatro herramientas de escritura (scope `pendientes:escribir`). Kairos decide qué se puede:
// crear y editar solo lo personal, completar y reabrir lo que el usuario tiene a cargo.
import { z } from "zod";
import { compactarItem, compactarSerie, hoyEnZona, sumarDias } from "../compacto";
import { ErrorDeHerramienta } from "../kairos";
import type { Herramienta } from "../tipos";
import {
  actividadId,
  comentario,
  definir,
  fecha,
  hora,
  nombreDeCategoria,
  notas,
  prioridad,
  recurrencia,
  titulo,
} from "./esquemas";

type Objeto = Record<string, unknown>;

/** Tipos de repetición que exigen `regla_intervalo`. */
const CON_INTERVALO = new Set(["diaria", "semanal", "mensual_dia", "mensual_posicion"]);

const ANOTACIONES_IDEMPOTENTE = { destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

const crearPendiente = definir({
  nombre: "crear_pendiente",
  titulo: "Crear pendiente",
  descripcion:
    "Crea una actividad personal del usuario (él es el único responsable). Sin `recurrencia` es de una " +
    "sola vez en `fecha`; con ella, `fecha` es el inicio de la repetición. La categoría va por nombre.",
  tipo: "escritura",
  anotaciones: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  entrada: z.strictObject({
    titulo,
    fecha: fecha.describe("Fecha (AAAA-MM-DD); en una que se repite, la de inicio"),
    categoria: nombreDeCategoria.optional().describe("Nombre de la categoría"),
    notas: notas.optional(),
    prioridad: prioridad.optional().describe("media por omisión"),
    hora: hora.optional().describe("Hora (HH:MM, 24 h)"),
    recurrencia: recurrencia.optional(),
  }),
  async ejecutar(kairos, args) {
    const categoria = args.categoria === undefined ? undefined : await kairos.categoria(args.categoria);
    const regla = args.recurrencia;
    const tipo = regla?.tipo ?? "unica";
    const cuerpo: Objeto = {
      titulo: args.titulo,
      fecha_inicio: args.fecha,
      regla_tipo: tipo,
      regla_intervalo: regla?.intervalo ?? (CON_INTERVALO.has(tipo) ? 1 : undefined),
      regla_dias_semana: regla?.dias_semana,
      regla_dia_mes: regla?.dia_mes,
      regla_posicion: regla?.posicion,
      regla_mes: regla?.mes,
      fecha_fin: regla?.fecha_fin,
      descripcion: args.notas,
      prioridad: args.prioridad,
      hora: args.hora,
      categoria_id: categoria?.id,
    };
    const serie = (await kairos.pedir("POST", "/api/series", cuerpo)).cuerpo as Objeto;
    // El alta responde la serie sin su categoría: va la que se resolvió.
    return compactarSerie(categoria ? { ...serie, categoria } : serie);
  },
});

const editarPendiente = definir({
  nombre: "editar_pendiente",
  titulo: "Editar pendiente",
  descripcion:
    "Cambia solo los campos enviados de una actividad personal del usuario. La hora y la fecha de fin " +
    "solo cambian en actividades de una sola vez o que aún no empiezan; la repetición no se cambia aquí.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    titulo: titulo.optional(),
    notas: notas.nullable().optional().describe("null las quita"),
    prioridad: prioridad.optional(),
    categoria: nombreDeCategoria.nullable().optional().describe("Nombre de la categoría; null la quita"),
    hora: hora.nullable().optional().describe("HH:MM; null la quita"),
    fecha_fin: fecha.nullable().optional().describe("AAAA-MM-DD; null quita el fin"),
  }),
  async ejecutar(kairos, args) {
    const parche: Objeto = {};
    if (args.titulo !== undefined) parche.titulo = args.titulo;
    if (args.notas !== undefined) parche.descripcion = args.notas;
    if (args.prioridad !== undefined) parche.prioridad = args.prioridad;
    const corte: Objeto = {};
    if (args.hora !== undefined) corte.hora = args.hora;
    if (args.fecha_fin !== undefined) corte.fecha_fin = args.fecha_fin;
    if (args.categoria === undefined && Object.keys(parche).length === 0 && Object.keys(corte).length === 0) {
      throw new ErrorDeHerramienta("Indica al menos un campo para cambiar");
    }
    // La categoría se resuelve antes de escribir nada: un nombre equivocado no deja nada a medias.
    if (args.categoria !== undefined) {
      parche.categoria_id = args.categoria === null ? null : (await kairos.categoria(args.categoria)).id;
    }
    const ruta = `/api/series/${args.actividad_id}`;
    const hayCorte = Object.keys(corte).length > 0;
    const hayParche = Object.keys(parche).length > 0;
    let desde: string | undefined;
    if (hayCorte) {
      const respuesta = await kairos.pedir("GET", ruta);
      const detalle = respuesta.cuerpo as { serie: Objeto; historial?: Objeto[] };
      desde = desdeDelCorte(detalle.serie, respuesta.hoy ?? hoyEnZona());
      // Con los dos cambios va primero el PATCH: si el corte fuera a dar un 422 previsible («tiene
      // historial» o los de `planear_corte`, con las mismas reglas que Kairos), se avisa antes de
      // escribir nada. Solo con el corte, lo responde Kairos.
      if (hayParche) {
        if (!corteSinHistorial(detalle.serie, desde)) throw new ErrorDeHerramienta(MENSAJE_HISTORIAL);
        const error = errorDelCorteEnSitio(detalle.serie, detalle.historial ?? [], corte);
        if (error) throw new ErrorDeHerramienta(error);
      }
    }
    let serie: Objeto | undefined;
    if (hayParche) serie = (await kairos.pedir("PATCH", ruta, parche)).cuerpo as Objeto;
    if (hayCorte) serie = (await kairos.pedir("POST", `${ruta}/cortar`, { desde, ...corte })).cuerpo as Objeto;
    return compactarSerie(serie as Objeto);
  },
});

/** El de Kairos (`MENSAJE_HISTORIAL` en `api/src/auth/mcp.rs`) para un corte que deja historial. */
const MENSAJE_HISTORIAL = "Esta actividad tiene historial; cambia la hora o la fecha de fin desde Kairos";

/** Como `corte_sin_historial` de Kairos: el corte va en una única o en su fecha de inicio. */
function corteSinHistorial(serie: Objeto, desde: string): boolean {
  return serie.regla_tipo === "unica" || desde === serie.fecha_inicio;
}

/** Mensajes de `planear_corte` (`api/src/actividades/edicion.rs`) y de `ErrorRegla::RangoInvalido`. */
const MENSAJE_DURACION_SIN_HORA = "Para indicar la duración, indica también la hora";
const MENSAJE_FIN_ANTES_DEL_INICIO = "La fecha de fin no puede ser anterior a la de inicio.";

/**
 * El 422 que daría Kairos a un corte en sitio (desde su `fecha_inicio`) de `serie` con `corte`
 * (`hora` y `fecha_fin`; lo que no viene se hereda), en el orden de `planear_corte`; `null` si no
 * daría ninguno. Las fechas del historial desde el inicio son de esta serie (las anteriores, de
 * la cadena que la precede).
 */
function errorDelCorteEnSitio(serie: Objeto, historial: Objeto[], corte: Objeto): string | null {
  const inicio = serie.fecha_inicio as string;
  const resueltas = historial.map((h) => h.fecha_original as string).filter((f) => f >= inicio);
  if (resueltas.length > 0) {
    const ultima = resueltas.reduce((a, b) => (a > b ? a : b));
    return `Ya hay fechas resueltas desde ese día. La primera fecha posible es el ${sumarDias(ultima, 1)}`;
  }
  const hora = "hora" in corte ? corte.hora : serie.hora;
  if (serie.duracion_min != null && hora == null) return MENSAJE_DURACION_SIN_HORA;
  const fin = "fecha_fin" in corte ? corte.fecha_fin : serie.fecha_fin;
  // Como en el alta, una `unica` no usa `fecha_fin`.
  if (serie.regla_tipo !== "unica" && typeof fin === "string" && fin < inicio) return MENSAJE_FIN_ANTES_DEL_INICIO;
  return null;
}

/**
 * Desde cuándo aplica el cambio de hora o fin. Editar nunca parte una serie: en una única o en
 * una que aún no empieza, desde su inicio (en sitio); en una que ya empezó, desde `hoy` (el de
 * Kairos), y Kairos responde que tiene historial.
 */
function desdeDelCorte(serie: Objeto, hoy: string): string {
  const inicio = serie.fecha_inicio as string;
  if (serie.regla_tipo === "unica") return inicio;
  return hoy > inicio ? hoy : inicio;
}

const completarPendiente = definir({
  nombre: "completar_pendiente",
  titulo: "Completar pendiente",
  descripcion:
    "Marca como completada la ocurrencia de una fecha (en las que se repiten, solo esa), con un " +
    "comentario opcional. Sirve para lo que el usuario tiene a cargo.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fecha.describe("Fecha de la ocurrencia (AAAA-MM-DD), la que dan las otras herramientas"),
    comentario: comentario.optional(),
  }),
  async ejecutar(kairos, args) {
    const cuerpo: Objeto = { accion: "completar", comentario: args.comentario };
    const item = await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, cuerpo);
    return compactarItem(item.cuerpo as Objeto);
  },
});

const reabrirPendiente = definir({
  nombre: "reabrir_pendiente",
  titulo: "Reabrir pendiente",
  descripcion: "Deshace el completar de la ocurrencia de esa fecha: vuelve a quedar pendiente.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fecha.describe("Fecha de la ocurrencia (AAAA-MM-DD)"),
  }),
  async ejecutar(kairos, args) {
    const item = await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, {
      accion: "reabrir",
    });
    return compactarItem(item.cuerpo as Objeto);
  },
});

export const HERRAMIENTAS_ESCRITURA: Herramienta[] = [
  crearPendiente,
  editarPendiente,
  completarPendiente,
  reabrirPendiente,
];
