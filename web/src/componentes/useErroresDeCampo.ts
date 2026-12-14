import { useCallback, useState } from "react";
import type { NombreIcono } from "./Icono";

/** Aviso general de un formulario. `campos` quedan marcados inválidos y descritos por él. */
export type Aviso<Campo extends string> = { titulo: string; texto?: string; icono?: NombreIcono; campos?: Campo[] };

/**
 * Errores de un formulario: uno por campo o un aviso general (nunca los dos a la vez).
 * Al cambiar un campo (`alCambiar`) se borra su error y el aviso general.
 * `deCampo(nombre)` da `error`, `invalido` y `descritoPor` para pasar a `<Campo>`.
 */
export function useErroresDeCampo<Campo extends string>(idAviso: string) {
  const [errores, setErrores] = useState<Partial<Record<Campo, string>>>({});
  const [aviso, setAviso] = useState<Aviso<Campo> | null>(null);

  const mostrarErrores = useCallback((nuevos: Partial<Record<Campo, string>>) => {
    setErrores(nuevos);
    setAviso(null);
  }, []);

  const mostrarAviso = useCallback((nuevo: Aviso<Campo>) => {
    setErrores({});
    setAviso(nuevo);
  }, []);

  const alCambiar = useCallback((campo: Campo) => {
    setErrores((actuales) => {
      if (!(campo in actuales)) return actuales;
      const resto = { ...actuales };
      delete resto[campo];
      return resto;
    });
    setAviso(null);
  }, []);

  const limpiar = useCallback(() => {
    setErrores({});
    setAviso(null);
  }, []);

  const deCampo = (campo: Campo) => {
    const porAviso = aviso?.campos?.includes(campo) ?? false;
    return { error: errores[campo], invalido: porAviso || undefined, descritoPor: porAviso ? idAviso : undefined };
  };

  return { errores, aviso, mostrarErrores, mostrarAviso, alCambiar, limpiar, deCampo };
}
