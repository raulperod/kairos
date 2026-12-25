import { Dialogo } from "./Dialogo";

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
  return <Dialogo titulo={titulo} texto={texto} cancelar={quedarse} confirmar={descartar} alResponder={(si) => (si ? alDescartar() : alQuedarse())} />;
}
