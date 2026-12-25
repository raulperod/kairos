import { type FormEvent, useState } from "react";
import { Boton } from "./Boton";
import { CampoArea } from "./Campo";
import { AYUDA_SENSIBLE } from "./textos";

/** Máximo de la API (`COMENTARIO_MAXIMO`). */
export const COMENTARIO_MAXIMO = 1000;
/** El contador aparece cuando quedan estos caracteres o menos. */
const AVISAR_DESDE = 100;

interface Props {
  id: string;
  /**
   * `evidencia`: el que se ofrece al completar (opcional; "Sin comentario" lo cierra). `comentar`: el que
   * se abre desde el menú en cualquier estado ("Cancelar"). Los dos empiezan con el comentario
   * actual, y guardarlo vacío lo borra.
   */
  modo?: "evidencia" | "comentar";
  /** El comentario que ya tiene la ocurrencia. */
  inicial?: string;
  guardando: boolean;
  alGuardar(texto: string): void;
  alOmitir(): void;
  /** Avisa si lo escrito difiere de lo guardado (para no cerrar el cuadro y perderlo). */
  alCambiarSucio?(sucio: boolean): void;
  /** La evidencia se abrió a mano: el foco va al campo. */
  enfocar?: boolean;
}

/**
 * Comentario de evidencia opcional que se ofrece en la fila recién marcada como hecha; la misma
 * caja sirve para comentar desde el menú de la fila.
 */
export function ComentarioEvidencia({ id, modo = "evidencia", inicial = "", guardando, alGuardar, alOmitir, alCambiarSucio, enfocar = false }: Props) {
  const [texto, setTexto] = useState(inicial);
  const evidencia = modo === "evidencia";
  const nombre = evidencia ? "Comentario de evidencia" : "Comentario";
  const quedan = COMENTARIO_MAXIMO - texto.length;

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (!guardando) alGuardar(texto);
  }

  return (
    <form className="evidencia" aria-label={nombre} noValidate onSubmit={enviar}>
      <CampoArea
        id={`${id}-comentario`}
        etiqueta={evidencia ? "Comentario de evidencia (opcional)" : "Comentario"}
        // Desde el menú se abre para escribir: el foco va al campo.
        autoFocus={!evidencia || enfocar}
        rows={2}
        maxLength={COMENTARIO_MAXIMO}
        placeholder="Por ejemplo: respaldo verificado"
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value);
          alCambiarSucio?.(e.target.value !== inicial);
        }}
        ayuda={
          <>
            {AYUDA_SENSIBLE}
            {quedan <= AVISAR_DESDE && <span className="evidencia__cuenta">{quedan === 1 ? "Queda 1 carácter" : `Quedan ${quedan} caracteres`}</span>}
          </>
        }
      />
      <div className="evidencia__acciones">
        <Boton type="submit" ocupado={guardando}>
          {guardando ? "Guardando…" : "Guardar comentario"}
        </Boton>
        <Boton variante="texto" disabled={guardando} onClick={alOmitir}>
          {/* Con un comentario ya guardado, cerrar lo conserva: no se promete "Sin comentario". */}
          {!evidencia ? "Cancelar" : inicial ? "Cerrar" : "Sin comentario"}
        </Boton>
      </div>
    </form>
  );
}
