// "Desde" y "Hasta", para Seguimiento y la Bitácora.
import { useState } from "react";
import { Campo } from "../../componentes/Campo";
import { fechaCompleta } from "../../fechas";

interface Props {
  /** Prefijo de los ids: "seg", "bita". */
  prefijo: string;
  desde: string;
  hasta: string;
  errores: { desde?: string; hasta?: string };
  alCambiar(cambio: { desde?: string; hasta?: string }): void;
}

export function CamposPeriodo({ prefijo, desde, hasta, errores, alCambiar }: Props) {
  return (
    <div className="filtros__fechas">
      <CampoFecha id={`${prefijo}-desde`} etiqueta="Desde" valor={desde} error={errores.desde} alCambiar={(v) => alCambiar({ desde: v })} />
      <CampoFecha id={`${prefijo}-hasta`} etiqueta="Hasta" valor={hasta} error={errores.hasta} alCambiar={(v) => alCambiar({ hasta: v })} />
    </div>
  );
}

/**
 * Un campo de fecha con borrador: solo se aplica una fecha completa (ver `fechaCompleta`), así
 * teclear el año no pide nada a medias. Al salir del campo con algo incompleto o vacío, vuelve la
 * fecha que está puesta.
 */
function CampoFecha({ id, etiqueta, valor, error, alCambiar }: { id: string; etiqueta: string; valor: string; error?: string; alCambiar(valor: string): void }) {
  const [borrador, setBorrador] = useState(valor);
  const [recibido, setRecibido] = useState(valor);
  if (valor !== recibido) {
    setRecibido(valor);
    setBorrador(valor);
  }
  return (
    <Campo
      id={id}
      etiqueta={etiqueta}
      type="date"
      value={borrador}
      error={error}
      onChange={(e) => {
        setBorrador(e.target.value);
        if (fechaCompleta(e.target.value) && e.target.value !== valor) alCambiar(e.target.value);
      }}
      onBlur={() => {
        if (!fechaCompleta(borrador)) setBorrador(valor);
      }}
    />
  );
}
