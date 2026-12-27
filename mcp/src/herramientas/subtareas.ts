// Las cuatro herramientas de subtareas (scope `pendientes:escribir`). Los ids salen de
// `detalle_pendiente`. Kairos aplica las reglas (solo lo personal, máximo 20, títulos válidos).
import { z } from "zod";
import { compactarItem } from "../compacto";
import { ErrorDeHerramienta } from "../kairos";
import type { Herramienta } from "../tipos";
import { actividadId, definir, fecha, subtareaId, tituloDeSubtarea, titulosDeSubtareas } from "./esquemas";

type Objeto = Record<string, unknown>;

const NO_EXISTE_SUBTAREA = "Esa subtarea no existe (o no la puedes ver); vuelve a leer detalle_pendiente";
const NO_EXISTE_MARCADO = "Esa subtarea no existe o la actividad no tiene ese día; vuelve a leer detalle_pendiente";

/** `{id, titulo, orden}` de Kairos → `{subtarea_id, titulo}`. */
function compactarSubtarea(s: Objeto): Objeto {
  return { subtarea_id: s.id, titulo: s.titulo };
}

const agregarSubtareas = definir({
  nombre: "agregar_subtareas",
  titulo: "Agregar subtareas",
  descripcion:
    "Agrega subtareas, al final y en el orden dado, a una actividad personal del usuario (solo las " +
    "personales). Una actividad tiene como máximo 20: las que no caben se omiten y el resultado trae un " +
    "`aviso`. El `actividad_id` lo dan las otras herramientas; la respuesta trae los `subtarea_id` nuevos. Los ids leídos antes de cambiar la hora o la fecha de fin " +
    "de la actividad pueden ser de una versión anterior: vuelve a leer `detalle_pendiente`.",
  tipo: "escritura",
  anotaciones: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  entrada: z.strictObject({
    actividad_id: actividadId,
    titulos: titulosDeSubtareas.describe("Títulos de las subtareas nuevas, en orden (hasta 20)"),
  }),
  async ejecutar(kairos, args) {
    const r = (await kairos.pedir("POST", `/api/series/${args.actividad_id}/subtareas`, { titulos: args.titulos }))
      .cuerpo as { agregadas?: Objeto[]; omitidas?: number; subtareas?: Objeto[] };
    const salida: Objeto = {
      actividad_id: args.actividad_id,
      agregadas: (r.agregadas ?? []).map(compactarSubtarea),
      total: (r.subtareas ?? []).length,
    };
    if ((r.omitidas ?? 0) > 0) salida.aviso = `No cupieron ${r.omitidas}: el máximo es 20 por actividad`;
    return salida;
  },
});

const editarSubtarea = definir({
  nombre: "editar_subtarea",
  titulo: "Editar o marcar subtarea",
  descripcion:
    "Renombra una subtarea (`titulo`; solo en actividades personales) y/o la marca o desmarca en un día " +
    "(`completada` con la `fecha` de ese día, AAAA-MM-DD; sirve para lo que el usuario tiene a cargo). " +
    "Indica al menos `titulo` o `completada`; con los dos primero se renombra y luego se marca. El " +
    "`subtarea_id` sale de `detalle_pendiente` (que también dice qué subtareas están hechas ese día). " +
    "Si después de leerlo se cambió la hora o la fecha de fin de la actividad, el id pudo quedar en una " +
    "versión anterior: vuelve a leer `detalle_pendiente` antes de editar.",
  tipo: "escritura",
  anotaciones: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  entrada: z.strictObject({
    subtarea_id: subtareaId,
    titulo: tituloDeSubtarea.optional().describe("El título nuevo"),
    completada: z.boolean().optional().describe("true la marca hecha ese día, false la desmarca"),
    fecha: fecha
      .optional()
      .describe("Día (AAAA-MM-DD) que se marca, la `fecha` que dan las otras herramientas (no `pasa_a`); obligatoria con `completada`"),
  }),
  async ejecutar(kairos, args) {
    if (args.titulo === undefined && args.completada === undefined) {
      throw new ErrorDeHerramienta("Indica titulo o completada");
    }
    if (args.completada !== undefined && args.fecha === undefined) {
      throw new ErrorDeHerramienta("Indica la fecha del día que quieres marcar");
    }
    if (args.completada === undefined && args.fecha !== undefined) {
      throw new ErrorDeHerramienta("Indica completada junto con la fecha, o quita la fecha");
    }
    const salida: Objeto = { subtarea_id: args.subtarea_id };
    if (args.titulo !== undefined) {
      const s = (
        await kairos.pedir("PATCH", `/api/subtareas/${args.subtarea_id}`, { titulo: args.titulo }, {
          noExiste: NO_EXISTE_SUBTAREA,
        })
      ).cuerpo as Objeto;
      salida.titulo = s.titulo;
    }
    if (args.completada !== undefined) {
      try {
        const item = await kairos.pedir(
          "PUT",
          `/api/subtareas/${args.subtarea_id}/ocurrencias/${args.fecha}`,
          { hecha: args.completada },
          { noExiste: NO_EXISTE_MARCADO },
        );
        const crudo = item.cuerpo as Objeto;
        // Lo que quedó según Kairos; lo pedido solo si el Item no trae la subtarea.
        const propia = (Array.isArray(crudo.subtareas) ? (crudo.subtareas as Objeto[]) : []).find(
          (s) => s.id === args.subtarea_id,
        );
        salida.hecha = typeof propia?.hecha === "boolean" ? propia.hecha : args.completada;
        salida.ocurrencia = compactarItem(crudo);
      } catch (error) {
        if (args.titulo !== undefined && error instanceof ErrorDeHerramienta) {
          throw new ErrorDeHerramienta(`El título se guardó, pero no se marcó: ${error.message}`);
        }
        throw error;
      }
    }
    return salida;
  },
});

const eliminarSubtarea = definir({
  nombre: "eliminar_subtarea",
  titulo: "Quitar subtarea",
  descripcion:
    "Quita una subtarea de una actividad personal del usuario (solo las personales) y con ella sus marcas " +
    "de hecha en todos los días; no se puede deshacer. El `subtarea_id` sale de `detalle_pendiente`; si " +
    "después se cambió la hora o la fecha de fin de la actividad, vuelve a leerlo antes de quitar.",
  tipo: "escritura",
  anotaciones: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  entrada: z.strictObject({ subtarea_id: subtareaId }),
  async ejecutar(kairos, args) {
    await kairos.pedir("DELETE", `/api/subtareas/${args.subtarea_id}`, undefined, { noExiste: NO_EXISTE_SUBTAREA });
    return { eliminada: args.subtarea_id };
  },
});

const reordenarSubtareas = definir({
  nombre: "reordenar_subtareas",
  titulo: "Reordenar subtareas",
  descripcion:
    "Cambia el orden de las subtareas de una actividad personal del usuario (solo las personales). " +
    "`subtarea_ids` debe traer todas las subtareas de la actividad, una vez cada una, en el orden nuevo " +
    "(hasta 20); los ids salen de `detalle_pendiente`; si después se cambió la hora o la fecha de fin de la " +
    "actividad, vuelve a leerlo antes de reordenar.",
  tipo: "escritura",
  anotaciones: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
  entrada: z.strictObject({
    actividad_id: actividadId,
    subtarea_ids: z.array(subtareaId).min(1).max(20, "Máximo 20 subtareas").describe("Todos los subtarea_id, en el orden nuevo"),
  }),
  async ejecutar(kairos, args) {
    const r = (await kairos.pedir("PUT", `/api/series/${args.actividad_id}/subtareas/orden`, { ids: args.subtarea_ids }))
      .cuerpo as { subtareas?: Objeto[] };
    return { actividad_id: args.actividad_id, subtareas: (r.subtareas ?? []).map(compactarSubtarea) };
  },
});

export const HERRAMIENTAS_SUBTAREAS: Herramienta[] = [
  agregarSubtareas,
  editarSubtarea,
  eliminarSubtarea,
  reordenarSubtareas,
];
