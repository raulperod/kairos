import { useCallback, useEffect, useRef, useState } from "react";
import type { PreferenciasAvisos } from "../api/avisos";
import { activar as activarEquipo, desactivar as desactivarEquipo, estado as leerEstado, type EstadoNotificaciones } from "./registro";

/** El estado de este equipo; `"cargando"` mientras se pregunta y `"error"` si no se pudo saber. */
export type EstadoVisible = EstadoNotificaciones | "cargando" | "error";

/**
 * Las notificaciones de este equipo para una pantalla (Mi cuenta, Tarea 9): lee el estado al
 * montarse y lo vuelve a leer tras activar o desactivar, haya salido bien o no. Los errores de
 * `activar` y `desactivar` suben a quien llamó, que decide cómo mostrarlos.
 */
export function useNotificaciones() {
  const [estado, setEstado] = useState<EstadoVisible>("cargando");
  const montado = useRef(true);

  const refrescar = useCallback(async () => {
    try {
      const nuevo = await leerEstado();
      if (montado.current) setEstado(nuevo);
    } catch {
      if (montado.current) setEstado("error");
    }
  }, []);

  useEffect(() => {
    montado.current = true;
    void refrescar();
    return () => {
      montado.current = false;
    };
  }, [refrescar]);

  /** Activa este equipo y devuelve las preferencias que respondió la API (el 201). */
  const activar = useCallback(
    async (vapidPublica: string | null): Promise<PreferenciasAvisos> => {
      try {
        return await activarEquipo(vapidPublica);
      } finally {
        await refrescar();
      }
    },
    [refrescar],
  );

  const desactivar = useCallback(async () => {
    try {
      await desactivarEquipo();
    } finally {
      await refrescar();
    }
  }, [refrescar]);

  /** "Reintentar" tras un error: vuelve a `"cargando"` mientras pregunta. */
  const reintentar = useCallback(async () => {
    setEstado("cargando");
    await refrescar();
  }, [refrescar]);

  return { estado, activar, desactivar, refrescar, reintentar };
}
