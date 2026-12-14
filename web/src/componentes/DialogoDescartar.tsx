import { useId, useRef } from "react";
import { Boton } from "./Boton";
import { Modal } from "./Modal";

interface Props {
  titulo: string;
  texto: string;
  /** El botón que se queda (secundario, con el foco al abrir). */
  quedarse: string;
  /** El botón que descarta lo capturado (primario). */
  descartar: string;
  alQuedarse(): void;
  alDescartar(): void;
}

/**
 * Antes de perder lo capturado sin guardar. El foco empieza en el botón que se queda, y Escape o
 * el velo también se quedan: perder lo escrito nunca es lo que pasa por omisión.
 */
export function DialogoDescartar({ titulo, texto, quedarse, descartar, alQuedarse, alDescartar }: Props) {
  const id = useId();
  const seguir = useRef<HTMLButtonElement>(null);
  return (
    <Modal rol="alertdialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-texto`} focoInicial={seguir} alCancelar={alQuedarse}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        {titulo}
      </h2>
      <p className="dialogo__texto" id={`${id}-texto`}>
        {texto}
      </p>
      <div className="dialogo__acciones">
        <Boton variante="secundario" ref={seguir} onClick={alQuedarse}>
          {quedarse}
        </Boton>
        <Boton onClick={alDescartar}>{descartar}</Boton>
      </div>
    </Modal>
  );
}
