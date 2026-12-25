import { Link } from "react-router-dom";
import { Vacio } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { useEstadoHaciaDetalle } from "../../componentes/volver";
import { fechaLarga } from "../../fechas";

/** La ruta de "Nueva actividad" para ese día (y, viendo a una persona, para ella). */
export const rutaNueva = (fecha: string, para?: number) => `/nueva?fecha=${fecha}${para === undefined ? "" : `&para=${para}`}`;

/** Un día sin nada (Día y Mes): lo dice y ofrece crear una actividad para ese día. */
export function NadaEnElDia({ fecha, para }: { fecha: string; para?: number }) {
  const dia = fechaLarga(fecha);
  // Al guardar o cancelar, el formulario vuelve a este día del calendario.
  const volver = useEstadoHaciaDetalle();
  return (
    <Vacio
      plano
      titulo="Nada para este día"
      texto={`No hay actividades el ${dia[0].toLowerCase()}${dia.slice(1)}.`}
      accion={
        <Link className="boton boton--secundario" to={rutaNueva(fecha, para)} state={volver}>
          <Icono nombre="mas" />
          Nueva actividad
        </Link>
      }
    />
  );
}
