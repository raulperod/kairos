import type { ReactNode } from "react";
import { Icono } from "./Icono";

interface Props {
  id: string;
  titulo: string;
  /** Número junto al título de la pestaña. */
  cuenta: number;
  /** Cómo va ordenada la charola. */
  nota: string;
  atrasadas?: boolean;
  /** Las filas (`<li>`). */
  children: ReactNode;
}

/** Separador con pestaña y su charola de filas. */
export function SeccionHoy({ id, titulo, cuenta, nota, atrasadas = false, children }: Props) {
  return (
    <section className={atrasadas ? "separador separador--atrasadas" : "separador"} aria-labelledby={id}>
      <div className="separador__cabeza">
        <h2 className="separador__pestana" id={id}>
          <Icono nombre={atrasadas ? "atraso" : "hoy"} chico />
          {titulo} <span className="separador__cuenta">{cuenta}</span>
        </h2>
        <p className="separador__nota">{nota}</p>
      </div>
      <ul className="charola">{children}</ul>
    </section>
  );
}
