import { type ReactNode, useId, useRef } from "react";
import { useRetenerRecargas } from "../sesion/ProveedorSesion";
import { Boton } from "./Boton";
import { BotonCopiar } from "./BotonCopiar";
import { Modal } from "./Modal";
import { Nota } from "./Nota";

interface Props {
  /** "Códigos de recuperación", "Contraseña temporal de Ana López"… (también nombra la lista). */
  titulo: string;
  /** Uno o varios valores; varios se muestran como lista numerada. */
  valores: string[];
  /** Qué es y qué hacer con él; la advertencia de que no se volverá a mostrar va aparte. */
  explicacion: ReactNode;
  /** "No se volverán a mostrar." / "No se volverá a mostrar." */
  advertencia: string;
  etiquetaCopiar: string;
  /** La acción explícita que lo cierra: "Ya los guardé", "Ya la copié". */
  etiquetaConfirmar: string;
  alConfirmar(): void;
}

/**
 * Un secreto que la API entrega una sola vez (códigos de recuperación, contraseña temporal),
 * en el mismo cuadro modal que las confirmaciones pero sin sus salidas implícitas: ni Escape
 * ni el velo lo cierran; solo `etiquetaConfirmar`. Vive solo en el estado de quien lo muestra.
 * El foco empieza en su título para que se lea lo que es. Mientras está abierto, la sesión no se
 * recarga por un 403 (eso podría cambiar de pantalla y perder el secreto).
 */
export function SecretoUnaVez({ titulo, valores, explicacion, advertencia, etiquetaCopiar, etiquetaConfirmar, alConfirmar }: Props) {
  const id = useId();
  const encabezado = useRef<HTMLHeadingElement>(null);
  useRetenerRecargas();

  return (
    <Modal rol="dialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-explicacion`} focoInicial={encabezado}>
      <div className="secreto">
        <h2 className="secreto__titulo dialogo__titulo" id={`${id}-titulo`} ref={encabezado} tabIndex={-1}>
          {titulo}
        </h2>
        <div id={`${id}-explicacion`}>
          <Nota icono="candado">
            {explicacion} <strong>{advertencia}</strong>
          </Nota>
        </div>
        {valores.length > 1 ? (
          <ol className="secreto__lista" aria-label={titulo}>
            {valores.map((valor) => (
              <li key={valor}>{valor}</li>
            ))}
          </ol>
        ) : (
          <p className="secreto__valor">{valores[0]}</p>
        )}
        <div className="secreto__acciones dialogo__acciones">
          <BotonCopiar texto={valores.join("\n")} etiqueta={etiquetaCopiar} />
          <Boton onClick={alConfirmar}>{etiquetaConfirmar}</Boton>
        </div>
      </div>
    </Modal>
  );
}
