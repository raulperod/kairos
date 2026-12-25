// Los formularios que se abren dentro de una sección de Administración: uno a la vez, Escape
// equivale a "Cancelar" y, con algo escrito, cancelar o abrir otro pregunta antes.
import { createElement, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { useConfirmacion } from "../../componentes/Dialogo";
import { DialogoDescartar } from "../../componentes/DialogoDescartar";

const PREGUNTA = { titulo: "¿Salir sin guardar?", texto: "Lo que escribiste en el formulario abierto se perderá.", descartar: "Salir sin guardar", quedarse: "Seguir aquí" };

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
      void confirmar({ titulo: PREGUNTA.titulo, texto: PREGUNTA.texto, confirmar: PREGUNTA.descartar, cancelar: PREGUNTA.quedarse }).then((si) => {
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

/**
 * Para el formulario: `cancelar` (su botón "Cancelar") y `alTeclear` (su `onKeyDown`: Escape, salvo
 * mientras se envía) cierran de inmediato si no hay nada escrito y, si lo hay, preguntan antes.
 * `dialogo` se pinta junto al formulario.
 */
export function useCancelar(sucio: Sucio, alCancelar: () => void, ocupado: boolean) {
  const [preguntando, setPreguntando] = useState(false);
  const cancelar = () => (sucio.current ? setPreguntando(true) : alCancelar());
  const alTeclear = (evento: KeyboardEvent) => {
    // La tecla que ya atendió otro control (o que cierra una composición del teclado) no cancela.
    if (evento.key !== "Escape" || ocupado || evento.defaultPrevented || evento.nativeEvent.isComposing) return;
    evento.preventDefault();
    cancelar();
  };
  const dialogo = preguntando
    ? createElement(DialogoDescartar, {
        ...PREGUNTA,
        alQuedarse: () => setPreguntando(false),
        alDescartar: () => {
          setPreguntando(false);
          alCancelar();
        },
      })
    : null;
  return { cancelar, alTeclear, dialogo };
}
