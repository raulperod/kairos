import { Link } from "react-router-dom";
import type { EntradaHistorial } from "../../api/actividades";
import { Icono } from "../../componentes/Icono";
import { nombreDePila } from "../../componentes/aCargo";
import type { Volver } from "../../componentes/volver";
import { fechaSinAnio } from "../../fechas";
import { fechaLegible, textoMovida } from "./fechasEnTexto";

/** Cuántos registros trae como máximo la API. */
const MAXIMO = 50;

/**
 * El historial como bitácora: la fecha tecleada al margen (la efectiva; la original, tachada,
 * si se pospuso) y, en el cuerpo, desde cuándo se pospuso, el sello o el estado, "A tiempo" o
 * "Tarde" en palabra, quién la completó, el comentario y el motivo. Cada renglón abre su fecha.
 * Lo más reciente primero (como lo da la API).
 */
export function Historial({ historial, ...contexto }: { historial: EntradaHistorial[] } & Contexto) {
  return (
    <section className="detalle__seccion" aria-labelledby="detalle-historial">
      <div className="detalle__seccion-cabeza">
        <h2 className="detalle__subtitulo" id="detalle-historial">
          Historial
        </h2>
        {historial.length >= MAXIMO && <p className="detalle__nota">Los {MAXIMO} registros más recientes</p>}
      </div>
      {historial.length === 0 ? (
        <p className="detalle__nota">Todavía no hay nada registrado.</p>
      ) : (
        <ol className="bitacora" aria-labelledby="detalle-historial">
          {historial.map((entrada) => (
            <Registro key={entrada.fecha_original} entrada={entrada} {...contexto} />
          ))}
        </ol>
      )}
    </section>
  );
}

interface Contexto {
  serieId: number;
  fechaHoy: string;
  /** A dónde vuelve el detalle: se conserva al abrir otra fecha. */
  volver: Volver;
}

function Registro({ entrada, serieId, fechaHoy, volver }: { entrada: EntradaHistorial } & Contexto) {
  const omitida = entrada.situacion === "omitida";
  const movida = textoMovida(entrada);
  return (
    <li className="bitacora__fila">
      <div className="bitacora__fecha">
        <Link className="bitacora__enlace" to={`/actividad/${serieId}?fecha=${entrada.fecha_original}`} state={{ volver }}>
          <time dateTime={entrada.fecha_efectiva}>{fechaLegible(entrada.fecha_efectiva, fechaHoy)}</time>
        </Link>
        {entrada.pospuesta && <s className="bitacora__antes">{fechaLegible(entrada.fecha_original, fechaHoy)}</s>}
      </div>
      <div className="bitacora__cuerpo">
        {entrada.pospuesta && (
          <p className="anotacion">
            <Icono nombre="pospuesta" />
            <span className="anotacion__titulo">
              <strong>Pospuesta</strong> desde <time dateTime={entrada.fecha_original}>{fechaLegible(entrada.fecha_original, fechaHoy)}</time>
            </span>
            {/* Si además se omitió, el motivo es el de omitir y va abajo. */}
            {!omitida && entrada.motivo && <span>{entrada.motivo}</span>}
          </p>
        )}
        {movida && <p className="bitacora__quien">{movida}</p>}
        <div className="bitacora__estado">
          <Estado entrada={entrada} />
        </div>
        {entrada.situacion === "completada" && entrada.completada_por_nombre && <p className="bitacora__quien">Completó {entrada.completada_por_nombre}</p>}
        {/* Quien la cubrió no lee su propio nombre: lee a quién cubrió. */}
        {entrada.cubre_a && entrada.cubierta_por_mi && <p className="bitacora__quien">Cubre a {nombreDePila(entrada.cubre_a)}</p>}
        {entrada.cubierta_por_nombre && !entrada.cubierta_por_mi && <p className="bitacora__quien">La cubre {nombreDePila(entrada.cubierta_por_nombre)}</p>}
        {entrada.comentario && (
          <p className="tira__comentario">
            <Icono nombre="comentario" chico />
            <span>
              <span className="solo-lector">Comentario: </span>
              {entrada.comentario}
            </span>
          </p>
        )}
        {omitida && entrada.motivo && (
          <p className="tira__comentario">
            <Icono nombre="omitir" chico />
            <span>
              <span className="solo-lector">Motivo: </span>
              {entrada.motivo}
            </span>
          </p>
        )}
      </div>
    </li>
  );
}

/** Sello de hecha (con "A tiempo" o "Tarde"), sello de omitida, o el estado en palabra. */
function Estado({ entrada }: { entrada: EntradaHistorial }) {
  switch (entrada.situacion) {
    case "completada":
      return (
        <>
          <p className="sello">
            <Icono nombre="check" chico />
            Hecha
            {entrada.completada_el && <time dateTime={entrada.completada_el}> {fechaSinAnio(entrada.completada_el)}</time>}
            {entrada.completada_hora && <time> {entrada.completada_hora}</time>}
          </p>
          {entrada.a_tiempo !== null &&
            (entrada.a_tiempo ? (
              <span className="etiqueta">A tiempo</span>
            ) : (
              // "Tarde" lleva el reloj pero no ámbar: ya está resuelta, no es "atrasada".
              <span className="etiqueta">
                <Icono nombre="atraso" chico />
                Tarde
              </span>
            ))}
        </>
      );
    case "omitida":
      return (
        <p className="sello sello--omitida">
          <Icono nombre="omitir" chico />
          Omitida
        </p>
      );
    case "atrasada":
      return (
        <span className="marca-atraso">
          <Icono nombre="atraso" chico />
          Atrasada
        </span>
      );
    case "sin_resolver":
      return (
        <span className="marca-sin-resolver">
          <Icono nombre="sinResolver" chico />
          Sin resolver
        </span>
      );
    default:
      return <span className="etiqueta">Pendiente</span>;
  }
}
