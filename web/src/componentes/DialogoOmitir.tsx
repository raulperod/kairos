import type { Item } from "../api/actividades";
import type { ErrorApi } from "../api/cliente";
import { CuadroConMotivo, fechaTecleada, useCuadroConMotivo } from "./DialogoPosponer";
import { AYUDA_SENSIBLE } from "./textos";

interface Props {
  item: Item;
  /** Envía; da `null` si terminó o el error para mostrar aquí. */
  alOmitir(motivo: string): Promise<ErrorApi | null>;
  alCerrar(): void;
  /** La fila tiene otro cambio en vuelo: aún no se puede enviar. */
  filaGuardando: boolean;
}

/** Omitir esta fecha de la actividad: solo pide el motivo (obligatorio). */
export function DialogoOmitir({ item, alOmitir, alCerrar, filaGuardando }: Props) {
  const cuadro = useCuadroConMotivo<never>(alCerrar);
  return (
    <CuadroConMotivo
      titulo="Omitir esta fecha"
      item={item}
      fechaTexto={
        <>
          No se hará el{" "}
          <time className="registro" dateTime={item.fecha_efectiva}>
            {fechaTecleada(item.fecha_efectiva)}
          </time>
          . Las demás fechas siguen igual.
        </>
      }
      ayudaMotivo={`Obligatorio. ${AYUDA_SENSIBLE}`}
      placeholder="Por ejemplo: el servidor está en mantenimiento"
      boton="Omitir"
      icono="omitir"
      cuadro={cuadro}
      filaGuardando={filaGuardando}
      enviar={alOmitir}
    />
  );
}
