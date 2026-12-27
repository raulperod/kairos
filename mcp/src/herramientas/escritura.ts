// Las herramientas de escritura (scope `pendientes:escribir`). Kairos decide qué se puede:
// crear y editar solo lo personal; completar, reabrir, posponer, omitir y comentar lo que el
// usuario tiene a cargo o cubre como suplente.
import { z } from "zod";
import { compactarDetalle, compactarItem, compactarSerie, hoyEnZona, sumarDias } from "../compacto";
import { ErrorDeHerramienta } from "../kairos";
import type { Herramienta } from "../tipos";
import {
  actividadId,
  comentario,
  comentarioOpcional,
  definir,
  fecha,
  fechaNueva,
  hora,
  motivo,
  nombreDeCategoria,
  notas,
  plazoDias,
  prioridad,
  recurrencia,
  titulo,
  titulosDeSubtareas,
} from "./esquemas";
import { HERRAMIENTAS_SUBTAREAS } from "./subtareas";

type Objeto = Record<string, unknown>;

/** Tipos de repetición que exigen `regla_intervalo`. */
const CON_INTERVALO = new Set(["diaria", "semanal", "mensual_dia", "mensual_posicion"]);

const ANOTACIONES_IDEMPOTENTE = { destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** Para posponer y omitir: repetirlas no cambia nada, pero la segunda vez Kairos responde con error. */
const ANOTACIONES_REPETIR_ES_ERROR = { destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Días de `inicio` a `limite`, contando los dos (`plazo_dias`); error si no cabe en 1 a 31. */
function plazoHasta(inicio: string, limite: string): number {
  const dias = Math.round((Date.parse(`${limite}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86_400_000);
  if (dias < 0) throw new ErrorDeHerramienta("La fecha límite no puede ser anterior a la fecha de inicio");
  if (dias + 1 > 31) throw new ErrorDeHerramienta("El plazo es de 1 a 31 días");
  return dias + 1;
}

const crearPendiente = definir({
  nombre: "crear_pendiente",
  titulo: "Crear pendiente",
  descripcion:
    "Crea una actividad personal del usuario (él es el único responsable). Sin `recurrencia` es de una " +
    "sola vez en `fecha`; con ella, `fecha` es el inicio de la repetición. La categoría va por nombre. " +
    "Si tiene varios días para terminarse, `plazo_dias`, o `fecha_limite` en las de una sola vez (no los dos).",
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
    plazo_dias: plazoDias.optional(),
    fecha_limite: fecha.optional().describe("Solo en las de una sola vez: último día para terminarla (AAAA-MM-DD), no anterior a `fecha`"),
    subtareas: titulosDeSubtareas
      .optional()
      .describe("Títulos de las subtareas, en orden (hasta 20). La respuesta trae sus subtarea_id"),
  }),
  async ejecutar(kairos, args) {
    const regla = args.recurrencia;
    const tipo = regla?.tipo ?? "unica";
    // Se valida antes de tocar Kairos: un plazo inválido no deja nada a medias.
    if (args.plazo_dias !== undefined && args.fecha_limite !== undefined) {
      throw new ErrorDeHerramienta("Indica plazo_dias o fecha_limite, no los dos");
    }
    if (args.fecha_limite !== undefined && tipo !== "unica") {
      throw new ErrorDeHerramienta("fecha_limite solo sirve en actividades de una sola vez; usa plazo_dias");
    }
    const plazo = args.fecha_limite === undefined ? args.plazo_dias : plazoHasta(args.fecha, args.fecha_limite);
    const categoria = args.categoria === undefined ? undefined : await kairos.categoria(args.categoria);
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
      si_no_habil: regla?.si_no_habil,
      plazo_dias: plazo,
      descripcion: args.notas,
      prioridad: args.prioridad,
      hora: args.hora,
      categoria_id: categoria?.id,
      subtareas: args.subtareas,
    };
    const serie = (await kairos.pedir("POST", "/api/series", cuerpo)).cuerpo as Objeto;
    // El alta responde la serie sin su categoría: va la que se resolvió.
    const compacta = compactarSerie(categoria ? { ...serie, categoria } : serie);
    if (args.subtareas === undefined) return compacta;
    // El alta tampoco trae las subtareas: se leen para devolver sus ids.
    // Si esa lectura falla la actividad ya existe: no se hace fallar la herramienta.
    try {
      const detalle = (await kairos.pedir("GET", `/api/series/${serie.id}`)).cuerpo as Objeto;
      return { ...compacta, subtareas: compactarDetalle(detalle).subtareas };
    } catch {
      return {
        ...compacta,
        aviso: "La actividad se creó, pero no se pudieron leer sus subtareas; usa detalle_pendiente para verlas",
      };
    }
  },
});

const editarPendiente = definir({
  nombre: "editar_pendiente",
  titulo: "Editar pendiente",
  descripcion:
    "Cambia solo los campos enviados de una actividad personal del usuario. La hora y la fecha de fin " +
    "solo cambian en actividades de una sola vez o que aún no empiezan; la repetición no se cambia aquí. " +
    "El plazo se da en `plazo_dias` o, en las de una sola vez, en `fecha_limite` (no los dos).",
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
    plazo_dias: plazoDias.optional(),
    fecha_limite: fecha
      .optional()
      .describe("Solo en las de una sola vez: último día para terminarla (AAAA-MM-DD), no anterior a su fecha"),
  }),
  async ejecutar(kairos, args) {
    const parche: Objeto = {};
    if (args.titulo !== undefined) parche.titulo = args.titulo;
    if (args.notas !== undefined) parche.descripcion = args.notas;
    if (args.prioridad !== undefined) parche.prioridad = args.prioridad;
    const corte: Objeto = {};
    if (args.hora !== undefined) corte.hora = args.hora;
    if (args.fecha_fin !== undefined) corte.fecha_fin = args.fecha_fin;
    if (args.plazo_dias !== undefined && args.fecha_limite !== undefined) {
      throw new ErrorDeHerramienta("Indica plazo_dias o fecha_limite, no los dos");
    }
    if (args.plazo_dias !== undefined) parche.plazo_dias = args.plazo_dias;
    const hayLimite = args.fecha_limite !== undefined;
    if (
      args.categoria === undefined &&
      !hayLimite &&
      Object.keys(parche).length === 0 &&
      Object.keys(corte).length === 0
    ) {
      throw new ErrorDeHerramienta("Indica al menos un campo para cambiar");
    }
    // La categoría se resuelve antes de escribir nada: un nombre equivocado no deja nada a medias.
    if (args.categoria !== undefined) {
      parche.categoria_id = args.categoria === null ? null : (await kairos.categoria(args.categoria)).id;
    }
    const ruta = `/api/series/${args.actividad_id}`;
    const hayCorte = Object.keys(corte).length > 0;
    let desde: string | undefined;
    let detalle: { serie: Objeto; historial?: Objeto[] } | undefined;
    let hoy = "";
    // La serie se lee solo si hace falta: para el corte o para la fecha de inicio de `fecha_limite`.
    if (hayCorte || hayLimite) {
      const respuesta = await kairos.pedir("GET", ruta);
      detalle = respuesta.cuerpo as { serie: Objeto; historial?: Objeto[] };
      hoy = respuesta.hoy ?? hoyEnZona();
    }
    if (hayLimite && detalle) {
      if (detalle.serie.regla_tipo !== "unica") {
        throw new ErrorDeHerramienta("fecha_limite solo sirve en actividades de una sola vez; usa plazo_dias");
      }
      parche.plazo_dias = plazoHasta(detalle.serie.fecha_inicio as string, args.fecha_limite as string);
    }
    const hayParche = Object.keys(parche).length > 0;
    if (hayCorte && detalle) {
      desde = desdeDelCorte(detalle.serie, hoy);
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
    "comentario opcional. Sirve para lo que el usuario tiene a cargo. Cada fecha tiene un solo " +
    "comentario: si ya hay un comentario, lo reemplaza; léelo antes con detalle_pendiente. Con " +
    "comentario, la respuesta trae `comentario_anterior` (el texto reemplazado, o null). Un " +
    "comentario vacío se ignora y deja el que había.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fecha.describe("Fecha de la ocurrencia (AAAA-MM-DD), la `fecha` que dan las otras herramientas, no `pasa_a`"),
    comentario: comentarioOpcional
      .optional()
      .describe("Comentario (hasta 1000 caracteres); reemplaza al que haya. Vacío se ignora"),
  }),
  async ejecutar(kairos, args) {
    // Vacío es como no mandarlo: nunca borra el comentario que hay.
    const conComentario = args.comentario !== undefined && args.comentario !== "";
    const cuerpo: Objeto = { accion: "completar" };
    if (conComentario) cuerpo.comentario = args.comentario;
    const item = (await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, cuerpo))
      .cuerpo as Objeto;
    if (!conComentario) return compactarItem(item);
    return { ...compactarItem(item), comentario_anterior: anteriorDe(item) };
  },
});

const reabrirPendiente = definir({
  nombre: "reabrir_pendiente",
  titulo: "Reabrir pendiente",
  descripcion:
    "Deshace el completar o el omitir de la ocurrencia de esa fecha: vuelve a quedar pendiente (o " +
    "pospuesta, si lo estaba). En una pospuesta sin resolver, la regresa a la fecha que le toca.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fecha.describe("Fecha de la ocurrencia (AAAA-MM-DD), la `fecha` que dan las otras herramientas, no `pasa_a`"),
  }),
  async ejecutar(kairos, args) {
    const item = await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, {
      accion: "reabrir",
    });
    return compactarItem(item.cuerpo as Objeto);
  },
});

/** La `fecha` de posponer, omitir y comentar: siempre la original, también ya pospuesta. */
const fechaOriginal = fecha.describe(
  "Fecha ORIGINAL de la ocurrencia (AAAA-MM-DD), la `fecha` que dan las otras herramientas; " +
    "aunque ya esté pospuesta o movida, no el día al que pasó (`pospuesta_a` o `pasa_a`)",
);

/** El aviso de posponer y omitir en una actividad del equipo. */
const AVISO_EQUIPO = "En una actividad del equipo aplica para todos sus integrantes, como en la app.";

const posponerPendiente = definir({
  nombre: "posponer_pendiente",
  titulo: "Posponer pendiente",
  descripcion:
    "Mueve la ocurrencia de una fecha a `fecha_nueva` (AAAA-MM-DD, días de America/Hermosillo, de hoy " +
    "a 366 días), con un motivo obligatorio. `fecha` es siempre la fecha original de la ocurrencia, " +
    "también si ya se pospuso antes (para moverla otra vez). No se pospone algo completado u omitido. " +
    `${AVISO_EQUIPO} Para volver a la fecha que le toca, usa reabrir_pendiente.`,
  tipo: "escritura",
  anotaciones: ANOTACIONES_REPETIR_ES_ERROR,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fechaOriginal,
    fecha_nueva: fechaNueva,
    motivo: motivo.describe("Por qué se pospone (1 a 500 caracteres)"),
  }),
  async ejecutar(kairos, args) {
    const cuerpo: Objeto = { accion: "posponer", fecha_nueva: args.fecha_nueva, motivo: args.motivo };
    const item = await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, cuerpo);
    return compactarItem(item.cuerpo as Objeto);
  },
});

const omitirPendiente = definir({
  nombre: "omitir_pendiente",
  titulo: "Omitir pendiente",
  descripcion:
    "Marca como omitida la ocurrencia de una fecha (no se hará), con un motivo obligatorio. `fecha` es " +
    "siempre la fecha original de la ocurrencia (AAAA-MM-DD, día de America/Hermosillo), también si ya " +
    `se pospuso. No se omite algo completado ni algo ya omitido. ${AVISO_EQUIPO} Para deshacerlo, ` +
    "usa reabrir_pendiente.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_REPETIR_ES_ERROR,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fechaOriginal,
    motivo: motivo.describe("Por qué se omite (1 a 500 caracteres)"),
  }),
  async ejecutar(kairos, args) {
    const cuerpo: Objeto = { accion: "omitir", motivo: args.motivo };
    const item = await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, cuerpo);
    return compactarItem(item.cuerpo as Objeto);
  },
});

const comentarPendiente = definir({
  nombre: "comentar_pendiente",
  titulo: "Comentar pendiente",
  descripcion:
    "Guarda el comentario de la ocurrencia de una fecha, en cualquier estado. Cada fecha tiene un solo " +
    "comentario y este REEMPLAZA al anterior: antes, lee el actual con detalle_pendiente (con esa " +
    "`fecha`) y, si quieres conservarlo, inclúyelo en el texto nuevo. La respuesta trae " +
    "`comentario_anterior` (el texto reemplazado, o null). `fecha` es la fecha original de la " +
    "ocurrencia (AAAA-MM-DD, día de America/Hermosillo). El comentario no puede quedar vacío. En una " +
    "actividad del equipo, la fecha y su comentario son los mismos para todos sus integrantes: lo ven y " +
    "lo reemplazan todos, como en la app.",
  tipo: "escritura",
  anotaciones: ANOTACIONES_IDEMPOTENTE,
  entrada: z.strictObject({
    actividad_id: actividadId,
    fecha: fechaOriginal,
    comentario: comentario.describe("El comentario completo (1 a 1000 caracteres); reemplaza al anterior"),
  }),
  async ejecutar(kairos, args) {
    const cuerpo: Objeto = { accion: "comentar", comentario: args.comentario };
    const item = (await kairos.pedir("PUT", `/api/series/${args.actividad_id}/ocurrencias/${args.fecha}`, cuerpo))
      .cuerpo as Objeto;
    return { ...compactarItem(item), comentario_anterior: anteriorDe(item) };
  },
});

/** El `comentario_anterior` que devuelve Kairos al reemplazar un comentario: el texto, o null. */
function anteriorDe(item: Objeto): string | null {
  return typeof item.comentario_anterior === "string" ? item.comentario_anterior : null;
}

export const HERRAMIENTAS_ESCRITURA: Herramienta[] = [
  crearPendiente,
  editarPendiente,
  completarPendiente,
  reabrirPendiente,
  posponerPendiente,
  omitirPendiente,
  comentarPendiente,
  ...HERRAMIENTAS_SUBTAREAS,
];
