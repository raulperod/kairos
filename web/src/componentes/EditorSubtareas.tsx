import { useEffect, useRef, useState } from "react";
import type { SubtareaEditable } from "../pantallas/nuevaSerie";
import { AvisoAccion } from "./AvisoAccion";
import { Boton } from "./Boton";
import { Icono } from "./Icono";

/** Máximo de subtareas por actividad (lo fija la API). */
export const MAX_SUBTAREAS = 20;
const MAX_TEXTO = 200;

let ultimoId = 0;
/** Una subtarea nueva con su propio `id` (la clave estable de su fila). */
export const subtareaNueva = (texto = ""): SubtareaEditable => ({ id: ++ultimoId, texto });

type Parte = "campo" | "subir" | "bajar" | "quitar";
/** Qué recibe el foco tras el siguiente render: una parte de una fila o el botón de agregar. */
type Enfoque = { id: number; parte: Parte } | "agregar";

interface Props {
  subtareas: SubtareaEditable[];
  alCambiar(subtareas: SubtareaEditable[]): void;
}

/**
 * Lista editable de subtareas: un campo por subtarea, subir, bajar y quitar, y "Agregar
 * subtarea" hasta el máximo. Enter en un campo agrega la siguiente justo debajo. El foco se
 * lleva a donde la persona seguiría: al campo nuevo, a la fila anterior al quitar, o al botón
 * de agregar si no queda ninguna.
 */
export function EditorSubtareas({ subtareas, alCambiar }: Props) {
  const elementos = useRef(new Map<string, HTMLElement | null>());
  // Objeto nuevo en cada petición: pedir dos veces el mismo foco también funciona.
  const [enfoque, setEnfoque] = useState<{ a: Enfoque } | null>(null);
  const lleno = subtareas.length >= MAX_SUBTAREAS;
  // La última quitada que tenía texto, para poder devolverla a su lugar.
  const [quitada, setQuitada] = useState<{ fila: SubtareaEditable; indice: number } | null>(null);

  useEffect(() => {
    if (!enfoque) return;
    const { a } = enfoque;
    if (a === "agregar") return void elementos.current.get("agregar")?.focus();
    const preferido = elementos.current.get(`${a.id}:${a.parte}`);
    // Un botón de mover que ya no puede usarse (llegó al borde) cede el foco a su pareja.
    const alterno = elementos.current.get(`${a.id}:${a.parte === "subir" ? "bajar" : "subir"}`);
    const destino = preferido && !(preferido as HTMLButtonElement).disabled ? preferido : alterno && !(alterno as HTMLButtonElement).disabled ? alterno : elementos.current.get(`${a.id}:campo`);
    destino?.focus();
  }, [enfoque]);

  const ref = (clave: string) => (el: HTMLElement | null) => {
    if (el) elementos.current.set(clave, el);
    else elementos.current.delete(clave);
  };

  const agregarDespuesDe = (indice: number) => {
    if (lleno) return;
    const nueva = subtareaNueva();
    alCambiar([...subtareas.slice(0, indice + 1), nueva, ...subtareas.slice(indice + 1)]);
    setEnfoque({ a: { id: nueva.id, parte: "campo" } });
  };

  const mover = (indice: number, hacia: -1 | 1) => {
    const copia = [...subtareas];
    [copia[indice], copia[indice + hacia]] = [copia[indice + hacia], copia[indice]];
    alCambiar(copia);
    setEnfoque({ a: { id: subtareas[indice].id, parte: hacia === -1 ? "subir" : "bajar" } });
  };

  const deshacer = () => {
    if (!quitada || lleno) return;
    alCambiar([...subtareas.slice(0, quitada.indice), quitada.fila, ...subtareas.slice(quitada.indice)]);
    setEnfoque({ a: { id: quitada.fila.id, parte: "campo" } });
    setQuitada(null);
  };

  const quitar = (indice: number) => {
    if (subtareas[indice].texto.trim()) setQuitada({ fila: subtareas[indice], indice });
    alCambiar(subtareas.filter((_, i) => i !== indice));
    const vecina = subtareas[indice - 1] ?? subtareas[indice + 1];
    setEnfoque({ a: vecina ? { id: vecina.id, parte: "campo" } : "agregar" });
  };

  return (
    <>
      {subtareas.length > 0 && (
        <ol className="editor-sub">
          {subtareas.map((subtarea, i) => {
            const nombre = subtarea.texto.trim() || `subtarea ${i + 1}`;
            return (
              <li className="editor-sub__fila" key={subtarea.id}>
                <span className="editor-sub__num" aria-hidden="true">
                  {i + 1}
                </span>
                <input
                  ref={ref(`${subtarea.id}:campo`)}
                  className="campo__control"
                  type="text"
                  maxLength={MAX_TEXTO}
                  autoComplete="off"
                  aria-label={`Subtarea ${i + 1}`}
                  value={subtarea.texto}
                  onChange={(e) => alCambiar(subtareas.map((s) => (s.id === subtarea.id ? { ...s, texto: e.target.value } : s)))}
                  onKeyDown={(e) => {
                    // Enter agrega la siguiente en vez de enviar el formulario.
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    agregarDespuesDe(i);
                  }}
                />
                <span className="editor-sub__botones">
                  <button ref={ref(`${subtarea.id}:subir`)} className="boton-icono" type="button" aria-label={`Subir ${nombre}`} disabled={i === 0} onClick={() => mover(i, -1)}>
                    <Icono nombre="subir" />
                  </button>
                  <button ref={ref(`${subtarea.id}:bajar`)} className="boton-icono" type="button" aria-label={`Bajar ${nombre}`} disabled={i === subtareas.length - 1} onClick={() => mover(i, 1)}>
                    <Icono nombre="bajar" />
                  </button>
                  <button ref={ref(`${subtarea.id}:quitar`)} className="boton-icono editor-sub__quitar" type="button" aria-label={`Quitar ${nombre}`} onClick={() => quitar(i)}>
                    <Icono nombre="quitar" />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <AvisoAccion
        texto={quitada ? `Quitaste «${quitada.fila.texto.trim()}».` : undefined}
        acciones={quitada && !lleno ? [{ texto: "Deshacer", alActivar: deshacer }] : []}
        alCerrar={() => {
          setQuitada(null);
          setEnfoque({ a: "agregar" });
        }}
      />
      <div className="editor-sub__pie">
        <Boton ref={ref("agregar")} variante="secundario" disabled={lleno} aria-describedby="subtareas-cuenta" onClick={() => agregarDespuesDe(subtareas.length - 1)}>
          <Icono nombre="mas" />
          Agregar subtarea
        </Boton>
        <p className="editor-sub__cuenta" id="subtareas-cuenta">
          {lleno ? `Máximo ${MAX_SUBTAREAS} subtareas` : `${subtareas.length} de ${MAX_SUBTAREAS}`}
        </p>
      </div>
    </>
  );
}
