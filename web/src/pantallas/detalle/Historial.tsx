import type { EntradaHistorial } from "../../api/actividades";
import { Icono } from "../../componentes/Icono";
import { fechaTecleada } from "../../componentes/DialogoPosponer";
import { nombreDePila } from "../../componentes/aCargo";
import { fechaSinAnio } from "../../fechas";

/** Cuántos registros trae como máximo la API. */
const MAXIMO = 50;

/**
 * El historial como bitácora: la fecha tecleada al margen y, en el cuerpo, si se pospuso, el
 * sello o el estado, "A tiempo" o "Tarde" en palabra, quién la completó, el comentario y el
 * motivo. Lo más reciente primero (como lo da la API).
 */
export function Historial({ historial }: { historial: EntradaHistorial[] }) {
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
            <Registro key={entrada.fecha_original} entrada={entrada} />
          ))}
        </ol>
      )}
    </section>
  );
}

function Registro({ entrada }: { entrada: EntradaHistorial }) {
  const omitida = entrada.situacion === "omitida";
  return (
    <li className="bitacora__fila">
      <time className="bitacora__fecha" dateTime={entrada.fecha_original}>
        {fechaTecleada(entrada.fecha_original)}
      </time>
      <div className="bitacora__cuerpo">
        {entrada.pospuesta && (
          <p className="anotacion">
            <Icono nombre="pospuesta" />
            <span className="anotacion__titulo">
              <strong>Pospuesta</strong> al <time dateTime={entrada.fecha_efectiva}>{fechaTecleada(entrada.fecha_efectiva)}</time>
            </span>
            {/* Si además se omitió, el motivo es el de omitir y va abajo. */}
            {!omitida && entrada.motivo && <span>{entrada.motivo}</span>}
          </p>
        )}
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
