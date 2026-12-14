import { Link } from "react-router-dom";
import type { ErrorApi } from "../api/cliente";
import { Boton } from "./Boton";
import { Icono } from "./Icono";

/** Esqueleto mientras carga "Hoy" (sin pulso si se pide movimiento reducido). */
export function VistaCargando() {
  const tira = (
    <li className="tira esqueleto">
      <span />
      <span className="tira__registro">
        <span className="esqueleto__barra esqueleto__barra--registro" />
      </span>
      <span className="tira__cuerpo">
        <span className="esqueleto__barra esqueleto__barra--titulo" />
        <span className="esqueleto__barra esqueleto__barra--corta" />
      </span>
    </li>
  );
  return (
    <>
      <p className="solo-lector" role="status">
        Cargando tus actividades…
      </p>
      <div className="dia esqueleto" aria-hidden="true">
        <span className="esqueleto__barra esqueleto__barra--fecha" />
        <span className="esqueleto__barra esqueleto__barra--resumen" />
      </div>
      <div className="separador" aria-hidden="true">
        <div className="separador__cabeza">
          <span className="separador__pestana">Hoy</span>
        </div>
        <ul className="charola">
          {tira}
          {tira}
          {tira}
        </ul>
      </div>
    </>
  );
}

/** Sin nada atrasado ni para hoy: lo dice y ofrece crear una actividad. */
export function VistaVacia({
  titulo = "No tienes actividades para hoy",
  texto = "Lo que te asignen o captures para esta fecha aparecerá aquí.",
}: {
  titulo?: string;
  texto?: string;
}) {
  return (
    <div className="vacio">
      <p className="vacio__titulo">{titulo}</p>
      <p className="vacio__texto">{texto}</p>
      <Link className="boton boton--secundario" to="/nueva">
        <Icono nombre="mas" />
        Nueva actividad
      </Link>
    </div>
  );
}

/** Qué decir de un fallo al cargar: el motivo del servidor, o revisar la conexión si fue la red. */
export function motivoDelFallo(error: ErrorApi): string {
  return error.codigo === "red" ? "Revisa tu conexión a la red de la oficina e inténtalo de nuevo." : error.mensaje;
}

/** No se pudo cargar la lista. "Reintentar" repite la petición (no recarga la página). */
export function VistaFallo({ error, alReintentar }: { error: ErrorApi; alReintentar(): void }) {
  return (
    <div className="fallo" role="alert">
      <p className="fallo__titulo">
        <Icono nombre="alerta" />
        No se pudo cargar tu lista.
      </p>
      <p className="fallo__texto">{motivoDelFallo(error)}</p>
      <Boton onClick={alReintentar}>
        <Icono nombre="reintentar" />
        Reintentar
      </Boton>
    </div>
  );
}
