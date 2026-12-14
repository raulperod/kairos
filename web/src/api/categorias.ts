// Categorías por equipo (`/api/categorias`). Reflejan exactamente el contrato de la API.
import { pedir } from "./cliente";

/** Los ocho colores con nombre que admite la API; cada uno se pinta con su token. */
export type ColorCategoria = "azul" | "verde" | "ocre" | "ladrillo" | "ciruela" | "petroleo" | "rosa" | "grafito";

/** Una categoría de un equipo (hasta 30 por equipo; nombre de 1 a 40 caracteres). */
export interface Categoria {
  id: number;
  equipo_id: number;
  nombre: string;
  color: ColorCategoria;
}

/**
 * `GET /api/categorias[?equipo=ID]`, por nombre. Sin `equipoId`, las del equipo propio (el
 * administrador sin equipo: todas).
 */
export function categorias(equipoId?: number): Promise<Categoria[]> {
  return pedir<Categoria[]>("GET", equipoId === undefined ? "/api/categorias" : `/api/categorias?equipo=${equipoId}`);
}

/** `POST /api/categorias` → 201. Sin `equipo_id`, en el equipo propio. */
export function crearCategoria(c: { nombre: string; color: ColorCategoria; equipo_id?: number }): Promise<Categoria> {
  return pedir<Categoria>("POST", "/api/categorias", c);
}

/** `PATCH /api/categorias/:id`: solo lo que cambia. */
export function editarCategoria(id: number, c: { nombre?: string; color?: ColorCategoria }): Promise<Categoria> {
  return pedir<Categoria>("PATCH", `/api/categorias/${id}`, c);
}

/** `DELETE /api/categorias/:id`: sus actividades quedan sin categoría. */
export async function eliminarCategoria(id: number): Promise<void> {
  await pedir<{ ok: true }>("DELETE", `/api/categorias/${id}`);
}
