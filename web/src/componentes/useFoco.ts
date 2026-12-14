import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Mover el foco a un elemento con nombre DESPUÉS del siguiente render (el elemento puede
 * aparecer en ese mismo render, como el campo del código). `refs(nombre)` va en `ref`.
 */
export function useFoco<Nombre extends string>() {
  const elementos = useRef(new Map<Nombre, HTMLElement | null>());
  const callbacks = useRef(new Map<Nombre, (elemento: HTMLElement | null) => void>());
  // Un objeto nuevo en cada petición, para que pedir dos veces el mismo foco también funcione.
  const [pendiente, setPendiente] = useState<{ nombre: Nombre } | null>(null);

  useEffect(() => {
    if (pendiente) elementos.current.get(pendiente.nombre)?.focus();
  }, [pendiente]);

  const refs = useCallback((nombre: Nombre) => {
    let callback = callbacks.current.get(nombre);
    if (!callback) {
      callback = (elemento) => {
        elementos.current.set(nombre, elemento);
      };
      callbacks.current.set(nombre, callback);
    }
    return callback;
  }, []);

  const enfocar = useCallback((nombre: Nombre) => setPendiente({ nombre }), []);

  return { refs, enfocar };
}
