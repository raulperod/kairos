import type { ReactNode, Ref } from "react";
import { BotonIcono } from "./BotonIcono";
import { Icono, type NombreIcono } from "./Icono";

interface Props {
  id: string;
  titulo: string;
  texto?: string;
  icono?: NombreIcono;
  ref?: Ref<HTMLDivElement>;
  /**
   * Fuera de un formulario, sobre una lista: sin `role` (la pantalla ya lo anuncia en su región
   * viva) y con su margen.
   */
  suelta?: boolean;
  /** `false` si lo que dice ya lo anuncia otra región viva: sin `role`. */
  anunciar?: boolean;
  /** Debajo del título: la salida del fallo (p. ej. "Volver a cargar"). */
  children?: ReactNode;
  /** Botón "quitar" a la derecha (la rejilla de `clase` debe dejarle su columna). */
  cerrar?: { nombre: string; alCerrar(): void };
  /** Clase extra. */
  clase?: string;
}

/** Aviso de error de un formulario (no de un campo). Se anuncia al aparecer y puede recibir el foco. */
export function Alerta({ id, titulo, texto, icono = "alerta", ref, suelta = false, anunciar = !suelta, children, cerrar, clase }: Props) {
  return (
    <div className={["alerta", suelta && "alerta--suelta", clase].filter(Boolean).join(" ")} role={anunciar ? "alert" : undefined} id={id} tabIndex={-1} ref={ref}>
      <Icono nombre={icono} />
      <p className="alerta__titulo">{titulo}</p>
      {texto && <p className="alerta__texto">{texto}</p>}
      {children && <div className="alerta__texto">{children}</div>}
      {cerrar && <BotonIcono icono="quitar" nombre={cerrar.nombre} onClick={cerrar.alCerrar} />}
    </div>
  );
}
