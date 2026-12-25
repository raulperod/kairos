// Los formularios que se abren dentro de una sección de Administración: uno a la vez, Escape
// equivale a "Cancelar" y, con algo escrito, abrir otro pregunta antes.
import { type KeyboardEvent, useCallback, useEffect, useRef } from "react";
import { useConfirmacion } from "../../componentes/Dialogo";

/** Si el formulario abierto tiene cambios sin guardar. */
export type Sucio = { current: boolean };

/**
 * Para la sección: `salir(seguir)` llama a `seguir` de inmediato si no hay nada escrito y, si lo
 * hay, solo cuando la persona acepta perderlo. `dialogo` se pinta en la sección.
 */
export function useEnLinea() {
  const sucio = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();
  const salir = useCallback(
    (seguir: () => void) => {
      if (!sucio.current) return seguir();
      void confirmar({ titulo: "¿Salir sin guardar?", texto: "Lo que escribiste en el formulario abierto se perderá.", confirmar: "Salir sin guardar", cancelar: "Seguir aquí" }).then((si) => {
        if (si) seguir();
      });
    },
    [confirmar],
  );
  return { sucio, salir, dialogo };
}

/** Para el formulario: dice si tiene cambios; al desmontarse deja de tenerlos. */
export function useMarcarSucio(sucio: Sucio, cambiado: boolean) {
  useEffect(() => {
    sucio.current = cambiado;
    return () => {
      sucio.current = false;
    };
  }, [sucio, cambiado]);
}

/** `onKeyDown` del formulario: Escape cancela (salvo mientras se envía). */
export const alEscape = (cancelar: () => void, ocupado: boolean) => (evento: KeyboardEvent) => {
  if (evento.key !== "Escape" || ocupado) return;
  evento.preventDefault();
  cancelar();
};
