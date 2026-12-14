import { useCallback, useEffect, useState } from "react";
import { type Categoria, categorias as pedirCategorias } from "../api/categorias";

export type CargaCategorias = "sin-equipo" | "cargando" | "lista" | "error";

interface Resultado {
  equipoId: number;
  intento: number;
  lista: Categoria[] | null;
}

/**
 * Las categorías de un equipo (`GET /api/categorias?equipo=ID`); se vuelven a pedir cuando
 * cambia el equipo. Sin equipo no hay nada que pedir. Mientras llega la respuesta del equipo
 * actual, el estado es `cargando` (nunca se ofrecen las de otro equipo).
 */
export function useCategoriasEquipo(equipoId: number | null) {
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (equipoId === null) return;
    let vigente = true;
    pedirCategorias(equipoId)
      .then((lista) => vigente && setResultado({ equipoId, intento, lista }))
      .catch(() => vigente && setResultado({ equipoId, intento, lista: null }));
    return () => {
      vigente = false;
    };
  }, [equipoId, intento]);

  const reintentar = useCallback(() => setIntento((n) => n + 1), []);

  let estado: CargaCategorias = "cargando";
  let lista: Categoria[] = [];
  if (equipoId === null) estado = "sin-equipo";
  else if (resultado && resultado.equipoId === equipoId && resultado.intento === intento) {
    estado = resultado.lista ? "lista" : "error";
    lista = resultado.lista ?? [];
  }
  return { estado, lista, reintentar };
}
