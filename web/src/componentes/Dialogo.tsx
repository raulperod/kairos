import { useCallback, useId, useRef, useState } from "react";
import { Boton } from "./Boton";
import { Icono, type NombreIcono } from "./Icono";
import { Modal } from "./Modal";

/**
 * Lo que se pregunta: título (una pregunta), consecuencia, el texto del botón que confirma (con
 * icono si se quiere) y el del botón que no hace nada (`cancelar`, por omisión "Cancelar").
 */
export type Pregunta = { titulo: string; texto: string; confirmar: string; icono?: NombreIcono; cancelar?: string };

interface Props extends Pregunta {
  alResponder(confirmado: boolean): void;
}

/**
 * Confirmación de una acción delicada: un `alertdialog` modal (`Modal`). El foco empieza en
 * el botón que no hace nada; Escape y un clic en el velo cancelan; al cerrarse, el foco vuelve a donde estaba.
 */
export function Dialogo({ titulo, texto, confirmar, icono, cancelar = "Cancelar", alResponder }: Props) {
  const id = useId();
  const quedarse = useRef<HTMLButtonElement>(null);

  return (
    <Modal rol="alertdialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-texto`} focoInicial={quedarse} alCancelar={() => alResponder(false)}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        {titulo}
      </h2>
      <p className="dialogo__texto" id={`${id}-texto`}>
        {texto}
      </p>
      <div className="dialogo__acciones">
        <Boton variante="secundario" ref={quedarse} onClick={() => alResponder(false)}>
          {cancelar}
        </Boton>
        <Boton onClick={() => alResponder(true)}>
          {icono && <Icono nombre={icono} />}
          {confirmar}
        </Boton>
      </div>
    </Modal>
  );
}

/**
 * Un diálogo de confirmación por pantalla: `await confirmar({...})` da `true` si se confirmó.
 * `dialogo` se pinta donde la pantalla quiera (sale en un portal, por encima de todo).
 */
export function useConfirmacion() {
  const [pendiente, setPendiente] = useState<(Pregunta & { resolver(confirmado: boolean): void }) | null>(null);
  const confirmar = useCallback((pregunta: Pregunta) => new Promise<boolean>((resolver) => setPendiente({ ...pregunta, resolver })), []);
  const dialogo = pendiente && (
    <Dialogo
      titulo={pendiente.titulo}
      texto={pendiente.texto}
      confirmar={pendiente.confirmar}
      icono={pendiente.icono}
      cancelar={pendiente.cancelar}
      alResponder={(confirmado) => {
        setPendiente(null);
        pendiente.resolver(confirmado);
      }}
    />
  );
  return { confirmar, dialogo };
}
