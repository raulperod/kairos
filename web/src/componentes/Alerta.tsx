import type { Ref } from "react";
import { Icono, type NombreIcono } from "./Icono";

interface Props {
  id: string;
  titulo: string;
  texto?: string;
  icono?: NombreIcono;
  ref?: Ref<HTMLDivElement>;
}

/** Aviso de error de un formulario (no de un campo). Se anuncia al aparecer y puede recibir el foco. */
export function Alerta({ id, titulo, texto, icono = "alerta", ref }: Props) {
  return (
    <div className="alerta" role="alert" id={id} tabIndex={-1} ref={ref}>
      <Icono nombre={icono} />
      <p className="alerta__titulo">{titulo}</p>
      {texto && <p className="alerta__texto">{texto}</p>}
    </div>
  );
}
