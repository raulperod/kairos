import { useId, useRef, useState } from "react";
import { eliminarSerie } from "../../api/actividades";
import { aErrorApi } from "../../api/cliente";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Icono } from "../../componentes/Icono";
import { Modal } from "../../componentes/Modal";

interface Props {
  serieId: number;
  titulo: string;
  /** Tiene ocurrencias registradas: no se borra, se termina y conserva su historial. */
  conHistorial: boolean;
  /** Quien mira puede borrar también el historial (la administración). */
  puedeBorrarHistorial: boolean;
  /** La serie ya está eliminada: lo único que queda es borrarla definitivamente. */
  soloDefinitivo: boolean;
  alCerrar(): void;
  alEliminar(): void;
}

/**
 * Confirmación de eliminar (un `alertdialog`): dice exactamente qué pasará según tenga
 * historial o no. A la administración le ofrece además "Borrar también el historial", sin
 * marcar. El foco empieza en "Cancelar"; al cerrar vuelve al botón que lo abrió. El botón que
 * confirma va en la tinta de acción, con icono y palabra: el rojo es solo para errores.
 */
export function DialogoEliminar({ serieId, titulo, conHistorial, puedeBorrarHistorial, soloDefinitivo, alCerrar, alEliminar }: Props) {
  const id = useId();
  const cancelar = useRef<HTMLButtonElement>(null);
  const [borrarHistorial, setBorrarHistorial] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const conCasilla = !soloDefinitivo && conHistorial && puedeBorrarHistorial;
  const conTodo = conCasilla && borrarHistorial;
  const boton = soloDefinitivo ? "Borrar definitivamente" : conTodo ? "Eliminar y borrar historial" : "Eliminar";

  async function confirmar() {
    if (enviando) return;
    setEnviando(true);
    setError(null);
    try {
      await eliminarSerie(serieId, soloDefinitivo || conTodo);
      alEliminar();
    } catch (causa) {
      const fallo = aErrorApi(causa);
      setEnviando(false);
      if (fallo.estado === 401) return alCerrar();
      setError(fallo.estado === 404 ? "Esta actividad ya no está disponible." : fallo.mensaje);
    }
  }

  return (
    <Modal rol="alertdialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-texto`} focoInicial={cancelar} alCancelar={() => !enviando && alCerrar()}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        {soloDefinitivo ? "¿Borrar definitivamente?" : "¿Eliminar la actividad?"}
      </h2>
      {soloDefinitivo ? (
        <p className="dialogo__texto" id={`${id}-texto`}>
          «{titulo}» y todo su historial se borrarán. No se puede deshacer.
        </p>
      ) : conHistorial ? (
        <div className="dialogo__texto" id={`${id}-texto`}>
          <p>«{titulo}» ya tiene historial.</p>
          <ul className="dialogo__lista">
            <li>Dejará de aparecer en Hoy y en el calendario, también lo atrasado.</li>
            <li>Lo ya completado u omitido se conserva en el calendario y en los reportes.</li>
          </ul>
        </div>
      ) : (
        <p className="dialogo__texto" id={`${id}-texto`}>
          «{titulo}» todavía no tiene nada registrado. Se borrará por completo.
        </p>
      )}
      {conCasilla && (
        <div className="opcion">
          <span className="casilla casilla--opcion">
            <input
              id={`${id}-borrar`}
              className="casilla__control"
              type="checkbox"
              checked={borrarHistorial}
              disabled={enviando}
              aria-describedby={`${id}-borrar-ayuda`}
              onChange={(e) => setBorrarHistorial(e.target.checked)}
            />
            <span className="casilla__caja">
              <Icono nombre="check" />
            </span>
          </span>
          <div className="opcion__texto">
            <label htmlFor={`${id}-borrar`}>Borrar también el historial</label>
            <p className="campo__ayuda" id={`${id}-borrar-ayuda`}>
              Solo la administración puede hacerlo. No se puede deshacer.
            </p>
          </div>
        </div>
      )}
      {error && <Alerta id={`${id}-error`} titulo={error} />}
      <div className="dialogo__acciones">
        <Boton variante="secundario" ref={cancelar} disabled={enviando} onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton ocupado={enviando} onClick={() => void confirmar()}>
          <Icono nombre="eliminar" />
          {enviando ? (conTodo ? "Borrando…" : "Eliminando…") : boton}
        </Boton>
      </div>
    </Modal>
  );
}
