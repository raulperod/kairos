import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { ErrorApi } from "../api/cliente";
import { Boton } from "./Boton";
import { Giro } from "./Giro";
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

interface PropsVacio {
  titulo: string;
  texto?: string;
  accion?: ReactNode;
  plano?: boolean;
  /** Si el título es un encabezado de la pantalla, su nivel; sin él, es un párrafo. */
  nivel?: 1 | 2 | 3;
}

/**
 * No hay nada que mostrar: título y, si se quiere, una línea y una acción. `plano` es para dentro de
 * una charola o una tarjeta (sin marco propio).
 */
export function Vacio({ titulo, texto, accion, plano = false, nivel }: PropsVacio) {
  const Titulo = nivel ? (`h${nivel}` as const) : "p";
  return (
    <div className={plano ? "vacio vacio--plano" : "vacio"}>
      <Titulo className="vacio__titulo">{titulo}</Titulo>
      {texto && <p className="vacio__texto">{texto}</p>}
      {accion}
    </div>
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
    <Vacio
      titulo={titulo}
      texto={texto}
      accion={
        <Link className="boton boton--secundario" to="/nueva">
          <Icono nombre="mas" />
          Nueva actividad
        </Link>
      }
    />
  );
}

/** Cargando algo: giro y texto, que solo se ven si tarda más de `--espera-lenta`. */
export function Cargando({ texto }: { texto: string }) {
  return (
    <p className="cargando cargando--tarde" role="status">
      <Giro />
      <span>{texto}</span>
    </p>
  );
}

/** Qué decir de un fallo al cargar: el motivo del servidor, o revisar la conexión si fue la red. */
export function motivoDelFallo(error: ErrorApi): string {
  return error.codigo === "red" ? "Revisa tu conexión a la red de la oficina e inténtalo de nuevo." : error.mensaje;
}

type PropsFallo = {
  /** Qué no se pudo hacer, con punto final. */
  titulo: string;
  /** El botón que sale del paso: por omisión "Reintentar", que repite la petición (no recarga). */
  alReintentar(): void;
  textoAccion?: string;
  /** Si el título es un encabezado de la pantalla, su nivel; sin él, es un párrafo. */
  nivel?: 1 | 2 | 3;
  /** Dentro de una `.hoja__tarjeta`: sin caja propia. */
  plano?: boolean;
  /** Clase extra de la caja. */
  clase?: string;
} & ({ error: ErrorApi; texto?: never } | { texto: string; error?: never });

/** No se pudo hacer algo: título con icono, el motivo (del error de la API, o `texto`) y un botón. */
export function Fallo({ titulo, error, texto, alReintentar, textoAccion = "Reintentar", nivel, plano = false, clase }: PropsFallo) {
  const Titulo = nivel ? (`h${nivel}` as const) : "p";
  return (
    <div className={["fallo", plano && "fallo--plano", clase].filter(Boolean).join(" ")} role="alert">
      <Titulo className="fallo__titulo">
        <Icono nombre="alerta" />
        {titulo}
      </Titulo>
      <p className="fallo__texto">{error ? motivoDelFallo(error) : texto}</p>
      <Boton onClick={alReintentar}>
        <Icono nombre="reintentar" />
        {textoAccion}
      </Boton>
    </div>
  );
}

/** No se pudo cargar la lista de "Hoy". */
export function VistaFallo({ error, alReintentar }: { error: ErrorApi; alReintentar(): void }) {
  return <Fallo titulo="No se pudo cargar tu lista." error={error} alReintentar={alReintentar} />;
}
