import type { CategoriaItem } from "../api/actividades";

/**
 * Clase que pone un color de categoría en `--cat` (jinete, señal del dato, muestras).
 * Por clase y no por `style`: así no hace falta permitir estilos en línea en la CSP.
 */
export const claseColor = (color: CategoriaItem["color"]) => `cat--${color}`;

/** La clase del color de la categoría de una tira; sin categoría, la que quita el jinete. */
export const claseCategoria = (categoria: CategoriaItem | null) => (categoria ? claseColor(categoria.color) : "tira--sin-categoria");

/** Señal de categoría montada en el canto de la tarjeta (decorativa: el nombre va en `DatoCategoria`). */
export function Jinete() {
  return <span className="tira__jinete" aria-hidden="true" />;
}

/** El nombre de la categoría en los datos de la fila, con su señal de color. Sin categoría, nada. */
export function DatoCategoria({ categoria }: { categoria: CategoriaItem | null }) {
  if (!categoria) return null;
  return (
    <li className="categoria">
      <span className="solo-lector">Categoría: </span>
      {categoria.nombre}
    </li>
  );
}
