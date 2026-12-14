// El nombre de la categoría se resuelve aquí (decisión R4): la IA dice «Soporte» y Kairos recibe
// el id. Kairos valida después que la categoría sea del equipo de la actividad.
import { ErrorDeHerramienta, pedirKairos } from "./kairos";
import type { Env, PropsMcp } from "./tipos";

export interface Categoria {
  id: number;
  nombre: string;
}

/** Minúsculas, sin acentos ni diéresis (ñ → n) y con los espacios juntados. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

/**
 * La categoría llamada `nombre` (sin distinguir mayúsculas ni acentos) entre las de
 * `GET /api/categorias` (las del equipo del usuario). Ninguna o varias → error que lista los
 * nombres válidos.
 */
export async function buscarCategoria(
  env: Env,
  props: PropsMcp,
  nombre: string,
  herramienta: string,
): Promise<Categoria> {
  const { cuerpo } = await pedirKairos(env, props, herramienta, "GET", "/api/categorias");
  const categorias = (Array.isArray(cuerpo) ? cuerpo : []) as Categoria[];
  const buscado = normalizar(nombre);
  const coincidencias = categorias.filter((c) => normalizar(c.nombre) === buscado);
  if (coincidencias.length === 1) return { id: coincidencias[0].id, nombre: coincidencias[0].nombre };
  if (categorias.length === 0) throw new ErrorDeHerramienta("No hay categorías en tu equipo");
  const validas = [...new Set(categorias.map((c) => c.nombre))].join(", ");
  const motivo =
    coincidencias.length === 0 ? `No hay una categoría «${nombre}»` : `Hay varias categorías «${nombre}»`;
  throw new ErrorDeHerramienta(`${motivo}. Las categorías válidas son: ${validas}`);
}

/** Id de la categoría llamada `nombre` (ver [`buscarCategoria`]). */
export async function resolverCategoria(
  env: Env,
  props: PropsMcp,
  nombre: string,
  herramienta: string,
): Promise<number> {
  return (await buscarCategoria(env, props, nombre, herramienta)).id;
}
