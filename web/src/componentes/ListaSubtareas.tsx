import type { Subtarea } from "../api/actividades";
import { Icono } from "./Icono";

/** El avance ("2 de 4"): un botón que despliega u oculta la lista dentro de la tira. */
export function AvanceSubtareas({ subtareas, idLista, abierta, alAlternar }: { subtareas: Subtarea[]; idLista: string; abierta: boolean; alAlternar(): void }) {
  const hechas = subtareas.filter((s) => s.hecha).length;
  return (
    <li>
      <button className="subtareas__boton" type="button" aria-expanded={abierta} aria-controls={idLista} onClick={alAlternar}>
        <Icono nombre="subtareas" chico />
        <span>
          {/* El espacio va fuera del texto oculto: dentro, el nombre accesible lo pierde. */}
          <span className="solo-lector">Subtareas:</span> {hechas} de {subtareas.length}
        </span>
        <Icono nombre="abajo" chico clase="icono--chevron" />
      </button>
    </li>
  );
}

interface Props {
  id: string;
  subtareas: Subtarea[];
  /** Sin permiso para resolver: se ven, sin casillas activas. */
  soloLectura: boolean;
  /** La fila está guardando: los cambios se ignoran (sin deshabilitar, para no perder el foco). */
  guardando: boolean;
  alMarcar(subtareaId: number, hecha: boolean): void;
}

/** Las subtareas de la ocurrencia, cada una con su casilla de 44 px. */
export function ListaSubtareas({ id, subtareas, soloLectura, guardando, alMarcar }: Props) {
  return (
    <ul className="subtareas" id={id} aria-label="Subtareas">
      {subtareas.map((s) => {
        const idTexto = `${id}-${s.id}`;
        return (
          <li key={s.id} className="subtareas__fila">
            <label className="casilla">
              <input
                id={`${idTexto}-casilla`}
                className="casilla__control"
                type="checkbox"
                checked={s.hecha}
                disabled={soloLectura}
                aria-labelledby={idTexto}
                aria-disabled={guardando || undefined}
                onChange={(e) => !guardando && alMarcar(s.id, e.target.checked)}
              />
              <span className="casilla__caja">
                <Icono nombre="check" />
              </span>
            </label>
            <label className="subtareas__texto" id={idTexto} htmlFor={`${idTexto}-casilla`}>
              {s.titulo}
            </label>
          </li>
        );
      })}
    </ul>
  );
}
