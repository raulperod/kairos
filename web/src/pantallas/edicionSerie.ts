// Del formulario de "Editar actividad" a los cuerpos exactos de `PATCH /api/series/:id` y de
// `POST /api/series/:id/cortar`: solo lo que cambió. Funciones puras.
import type { ACargo, ACargoPedido, DetalleSerie, EdicionSerie, PedidoCorte, Prioridad, SerieDetalle } from "../api/actividades";
import type { Persona } from "../api/personas";
import { aCargoEnFrase, unirNombres } from "../componentes/aCargo";
import { subtareaNueva } from "../componentes/EditorSubtareas";
import { camposRegla, estadoDeSerie } from "../componentes/regla";
import { sumarDias } from "../fechas";
import { aCargoPedido, ordenados, plazoDe, type Valores } from "./nuevaSerie";

/**
 * Los valores con que arranca el formulario de edición. `idsServidor` lleva, de cada fila del
 * editor de subtareas, el `id` de la subtarea en la API (las filas nuevas no están).
 */
export function valoresDeSerie({ serie, subtareas }: Pick<DetalleSerie, "serie" | "subtareas">): { valores: Valores; idsServidor: Map<number, number> } {
  const idsServidor = new Map<number, number>();
  const filas = [...subtareas]
    .sort((a, b) => a.orden - b.orden)
    .map((s) => {
      const fila = subtareaNueva(s.titulo);
      idsServidor.set(fila.id, s.id);
      return fila;
    });
  return {
    valores: {
      titulo: serie.titulo,
      descripcion: serie.descripcion ?? "",
      // Del equipo entero no hay marcadas: si se pasa a "Personas", se empieza de cero.
      responsables: serie.a_cargo.tipo === "personas" ? ordenados(serie.a_cargo.personas.map((p) => p.id)) : [],
      paraEquipo: serie.a_cargo.tipo === "equipo",
      equipo: serie.a_cargo.tipo === "equipo" ? serie.a_cargo.equipo.id : serie.equipo_id,
      categoria: serie.categoria ? String(serie.categoria.id) : "",
      prioridad: serie.prioridad as Prioridad,
      subtareas: filas,
      hora: serie.hora ?? "",
      duracion: serie.duracion_min === null ? "" : String(serie.duracion_min),
      regla: estadoDeSerie(serie),
      fechas: { inicio: serie.fecha_inicio, fin: serie.fecha_fin ?? "" },
      arrastrar: serie.arrastrar,
      // Lo que ya tiene la serie se respeta: cambiar el tipo no mueve la casilla por su cuenta.
      arrastreTocado: true,
      plazoDias: String(serie.plazo_dias),
      // De una sola vez el plazo se escribe como fecha límite (con un día no hay ninguna).
      fechaLimite: serie.regla_tipo === "unica" && serie.plazo_dias > 1 ? sumarDias(serie.fecha_inicio, serie.plazo_dias - 1) : "",
    },
    idsServidor,
  };
}

/** "Toda la actividad": título, descripción, prioridad, categoría y subtareas que cambiaron. */
export function cambiosToda({ serie, subtareas }: Pick<DetalleSerie, "serie" | "subtareas">, v: Valores, idsServidor: Map<number, number>): EdicionSerie {
  const cambios: EdicionSerie = {};
  const titulo = v.titulo.trim();
  if (titulo !== serie.titulo) cambios.titulo = titulo;
  const descripcion = v.descripcion.trim() || null;
  if (descripcion !== (serie.descripcion || null)) cambios.descripcion = descripcion;
  if (v.prioridad !== serie.prioridad) cambios.prioridad = v.prioridad;
  const categoria = v.categoria ? Number(v.categoria) : null;
  if (categoria !== (serie.categoria?.id ?? null)) cambios.categoria_id = categoria;
  // Con `id` se conserva (con sus marcas); sin `id` se crea; la que falta se borra.
  const nuevas = v.subtareas
    .filter((s) => s.texto.trim() !== "")
    .map((s) => {
      const id = idsServidor.get(s.id);
      return id === undefined ? { titulo: s.texto.trim() } : { id, titulo: s.texto.trim() };
    });
  const antes = [...subtareas].sort((a, b) => a.orden - b.orden).map(({ id, titulo: t }) => ({ id, titulo: t }));
  if (JSON.stringify(nuevas) !== JSON.stringify(antes)) cambios.subtareas = nuevas;
  return cambios;
}

/**
 * "Desde una fecha en adelante": `desde` y lo que cambió de regla, fin, hora, duración,
 * quién la lleva (`a_cargo`; la misma lista en otro orden no es un cambio), arrastre y plazo. Una regla distinta va completa (con su tipo); quitar la hora quita
 * también la duración. Sin `plazo_dias` la API hereda el de la serie y lo revisa contra la regla.
 */
export function pedidoCorte(serie: SerieDetalle, v: Valores, desde: string): PedidoCorte {
  const pedido: PedidoCorte = { desde };
  const regla = camposRegla(v.regla);
  if (JSON.stringify(regla) !== JSON.stringify(camposRegla(estadoDeSerie(serie)))) Object.assign(pedido, regla);
  if (v.regla.tipo !== "unica") {
    const fin = v.fechas.fin || null;
    if (fin !== serie.fecha_fin) pedido.fecha_fin = fin;
  }
  const hora = v.hora || null;
  if (hora !== serie.hora) pedido.hora = hora;
  if (hora === null) {
    if (serie.hora !== null) pedido.duracion_min = null;
  } else {
    const duracion = v.duracion.trim() === "" ? null : Number(v.duracion);
    if (duracion !== serie.duracion_min) pedido.duracion_min = duracion;
  }
  const aCargo = aCargoPedido(v);
  if (!mismoACargo(aCargo, pedidoDe(serie.a_cargo))) pedido.a_cargo = aCargo;
  if (v.arrastrar !== serie.arrastrar) pedido.arrastrar = v.arrastrar;
  // El inicio de lo que se corta es `desde`: es el que ve y valida el formulario (`inicioFijo`).
  const plazo = plazoDe({ ...v, fechas: { ...v.fechas, inicio: desde } });
  if (Number.isInteger(plazo) && plazo !== serie.plazo_dias) pedido.plazo_dias = plazo;
  return pedido;
}

/** El pedido de corte no trae nada además de `desde`. */
export const corteSinCambios = (pedido: PedidoCorte) => Object.keys(pedido).every((clave) => clave === "desde");

/** El `a_cargo` de una serie como pedido (ids en orden). */
const pedidoDe = (a: ACargo): ACargoPedido => (a.tipo === "equipo" ? { equipo: a.equipo.id } : { personas: ordenados(a.personas.map((p) => p.id)) });

const mismoACargo = (a: ACargoPedido, b: ACargoPedido) => JSON.stringify(a) === JSON.stringify(b);

/**
 * La nota de Editar cuando cambia quién la lleva (decisión 12 de la maqueta): desde cuándo la
 * lleva quién, cómo queda lo anterior (sin `hasta` si el corte es en su inicio) y a quién le
 * llega el aviso de asignación. Se avisa solo a quien se agrega, nunca a quien edita: de una
 * lista al equipo, a quien del equipo no estaba; del equipo a una lista, a quien de la lista no
 * es miembro de ese equipo (`api/src/avisos/asignaciones.rs`, `Para::PersonaFueraDe`). `null`
 * si no cambia quién la lleva.
 */
export function notaCorteACargo(
  serie: SerieDetalle,
  v: Valores,
  desde: string,
  yoId: number,
  personas: Persona[],
): { desde: string; ahora: string; hasta: string | null; antes: string; aviso: string } | null {
  const pedido = aCargoPedido(v);
  if (mismoACargo(pedido, pedidoDe(serie.a_cargo))) return null;
  const nombre = (id: number) => personas.find((p) => p.id === id)?.nombre ?? `la cuenta n.º ${id}`;
  let nuevo: ACargo;
  let nuevos: number[];
  if ("equipo" in pedido) {
    const equipo = personas.find((p) => p.equipo_id === pedido.equipo)?.equipo_nombre ?? (serie.a_cargo.tipo === "equipo" ? serie.a_cargo.equipo.nombre : `n.º ${pedido.equipo}`);
    nuevo = { tipo: "equipo", equipo: { id: pedido.equipo, nombre: equipo } };
    nuevos = personas.filter((p) => p.equipo_id === pedido.equipo).map((p) => p.id);
  } else {
    nuevo = { tipo: "personas", personas: pedido.personas.map((id) => ({ id, nombre: nombre(id) })) };
    nuevos = pedido.personas;
  }
  const anterior = serie.a_cargo;
  // Del equipo entero, sus miembros ya la tenían: al mismo equipo no se avisa a nadie; a otro
  // equipo, a todos los de ese; a una lista, a quien de ella no es miembro hoy.
  const esDelEquipo = (id: number, equipo: number) => personas.some((p) => p.id === id && p.equipo_id === equipo);
  const agregados =
    anterior.tipo === "equipo"
      ? "equipo" in pedido
        ? pedido.equipo !== anterior.equipo.id
          ? nuevos
          : []
        : nuevos.filter((id) => !esDelEquipo(id, anterior.equipo.id))
      : nuevos.filter((id) => !anterior.personas.some((p) => p.id === id));
  const avisados = agregados.filter((id) => id !== yoId);
  const ahora = aCargoEnFrase(nuevo, yoId);
  const verbo = ahora.texto === "tú" ? "la llevas" : ahora.varias ? "la llevan" : "la lleva";
  return {
    desde,
    ahora: `${verbo} ${ahora.texto}`,
    hasta: desde > serie.fecha_inicio ? sumarDias(desde, -1) : null,
    antes: aCargoEnFrase(serie.a_cargo, yoId).texto,
    aviso: textoAviso(avisados.map(nombre)),
  };
}

/** "A Luis Mora le llega un aviso.", "A Luis Mora y Rosa Díaz les llega un aviso." */
function textoAviso(nombres: string[]): string {
  if (nombres.length === 0) return "Nadie recibe aviso.";
  if (nombres.length > 3) return `A ${nombres.length} personas les llega un aviso.`;
  return `A ${unirNombres(nombres)} ${nombres.length === 1 ? "le" : "les"} llega un aviso.`;
}
