// Datos de ejemplo del catálogo: los de las pruebas (nombres neutros), sin llamar a la API.
import type { CategoriaItem } from "../api/actividades";
import { ErrorApi } from "../api/cliente";
import { aCargoDeVarias } from "../pruebas/actividades";

export { atrasada, completado, FECHA, item } from "../pruebas/actividades";

export const COLORES_CATEGORIA: CategoriaItem["color"][] = ["azul", "verde", "ocre", "ladrillo", "ciruela", "petroleo", "rosa", "grafito"];

export const CATEGORIA: CategoriaItem = { id: 1, nombre: "Redes", color: "azul" };

export const DOS_PERSONAS = aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 8, nombre: "Diego Robles" });

export const ERROR_RED = new ErrorApi(0, "red", "No se pudo conectar con el servidor. Inténtalo de nuevo.");

export const nada = () => {};
