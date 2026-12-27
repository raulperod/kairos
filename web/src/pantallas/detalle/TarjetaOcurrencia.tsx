import type { ReactNode, Ref } from "react";
import { estaAbierta, type Item } from "../../api/actividades";
import { nombreDePila, textoCubre } from "../../componentes/aCargo";
import { Boton } from "../../componentes/Boton";
import { Icono } from "../../componentes/Icono";
import { Vacio } from "../../componentes/EstadoVista";
import { ListaSubtareas } from "../../componentes/ListaSubtareas";
import { fechaLarga, textoPlazo } from "../../fechas";
import { fechaLegible, textoMovida } from "./fechasEnTexto";
import { useRecienHecha } from "../../componentes/useRecienHecha";

interface Props {
  item: Item;
  fechaHoy: string;
  /** Se pueden usar las acciones (permiso de resolver y la serie no está eliminada). */
  puedeResolver: boolean;
  guardando: boolean;
  /** Mensaje del último fallo (se ve aquí; se anuncia en la región de la pantalla). */
  mensaje?: string;
  /** El primer botón de las acciones: el foco vuelve a él tras marcar o reabrir. */
  refFoco: Ref<HTMLButtonElement>;
  alAlternar(marcar: boolean): void;
  alReabrir(): void;
  alMarcarSubtarea(subtareaId: number, hecha: boolean): void;
  alPosponer(): void;
  alOmitir(): void;
  alComentar(): void;
  /** El comentario abierto (evidencia o desde "Comentar"). */
  children?: ReactNode;
}

const ID = "detalle-ocurrencia";

/**
 * La ocurrencia de la fecha pedida: la tarjeta sacada de la charola, en un separador con
 * pestaña. Estado en palabra o sello, la hora, el plazo si es de varios días, las subtareas con
 * su casilla y las acciones (completar, posponer, omitir, comentar o reabrir). La lógica es la de "Hoy" (`useMarcado`).
 */
export function TarjetaOcurrencia({ item, fechaHoy, puedeResolver, guardando, mensaje, refFoco, alAlternar, alReabrir, alMarcarSubtarea, alPosponer, alOmitir, alComentar, children }: Props) {
  const fecha = item.fecha_efectiva;
  const titulo = tituloDeFecha(fecha, fechaHoy);
  const hechas = item.subtareas.filter((s) => s.hecha).length;
  const abierta = estaAbierta(item.situacion);
  const movida = textoMovida(item);
  // Mientras guarda no se deshabilita (el foco se perdería): se ignora el clic.
  const si = (accion: () => void) => () => !guardando && accion();
  const idMensaje = mensaje ? `${ID}-mensaje` : undefined;

  return (
    <section className="separador" aria-labelledby={`${ID}-titulo`}>
      <div className="separador__cabeza">
        <h2 className="separador__pestana" id={`${ID}-titulo`}>
          <Icono nombre="hoy" chico />
          {titulo}
        </h2>
      </div>
      <div className="charola ocurrencia" aria-busy={guardando || undefined}>
        <div className="ocurrencia__estado">
          {/* La clave por fecha: cambiar de `?fecha=` no es "marcar", no anima el sello. */}
          <Estado key={item.fecha_original} item={item} />
          <span>
            {item.hora ? (
              <>
                {/* Pasada, hecha u omitida ya no "le toca". */}
                {abierta && fecha >= fechaHoy ? "Le toca a las " : "Hora: "}
                <time className="registro">{item.hora}</time>
              </>
            ) : (
              "Sin hora"
            )}
          </span>
          {movida && <span>{movida}</span>}
          {item.plazo_dias > 1 && <span>Plazo: {textoPlazo(fecha, item.vence)}</span>}
          {item.cubre_a && <span>{textoDeCobertura(item.cubre_a, item.cubierta_por_nombre, item.cubierta_por_mi)}</span>}
          {guardando && <span>Guardando…</span>}
        </div>
        {item.pospuesta && (
          <p className="anotacion">
            <Icono nombre="pospuesta" />
            <span className="anotacion__titulo">
              <strong>Pospuesta</strong> desde <time dateTime={item.fecha_original}>{fechaLegible(item.fecha_original, fechaHoy)}</time>
            </span>
            {item.situacion !== "omitida" && item.motivo && <span>{item.motivo}</span>}
          </p>
        )}
        {item.subtareas.length > 0 && (
          <div>
            <p className="ocurrencia__subtitulo">
              Subtareas · {hechas} de {item.subtareas.length}
            </p>
            <ListaSubtareas id={`${ID}-subtareas`} subtareas={item.subtareas} soloLectura={!puedeResolver} guardando={guardando} alMarcar={alMarcarSubtarea} />
          </div>
        )}
        {item.comentario && !children && (
          <p className="tira__comentario">
            <Icono nombre="comentario" chico />
            <span>
              <span className="solo-lector">Comentario: </span>
              {item.comentario}
            </span>
          </p>
        )}
        {item.situacion === "omitida" && item.motivo && (
          <p className="tira__comentario">
            <Icono nombre="omitir" chico />
            <span>
              <span className="solo-lector">Motivo: </span>
              {item.motivo}
            </span>
          </p>
        )}
        {puedeResolver && (
          <div className="botonera">
            {abierta ? (
              <>
                <Boton ref={refFoco} aria-disabled={guardando || undefined} aria-describedby={idMensaje} onClick={si(() => alAlternar(true))}>
                  <Icono nombre="check" />
                  Marcar como hecha
                </Boton>
                <Boton variante="secundario" onClick={alPosponer}>
                  <Icono nombre="pospuesta" />
                  Posponer…
                </Boton>
                <Boton variante="secundario" onClick={alOmitir}>
                  <Icono nombre="omitir" />
                  Omitir…
                </Boton>
              </>
            ) : (
              <Boton variante="secundario" ref={refFoco} aria-disabled={guardando || undefined} aria-describedby={idMensaje} onClick={si(item.situacion === "omitida" ? alReabrir : () => alAlternar(false))}>
                <Icono nombre="reintentar" />
                Reabrir
              </Boton>
            )}
            {/* En cualquier estado, como el menú de las filas: una nota no cambia el estado. */}
            <Boton variante="secundario" onClick={alComentar}>
              <Icono nombre="comentario" />
              Comentar
            </Boton>
          </div>
        )}
        {mensaje && (
          <p className="error-en-linea" id={idMensaje}>
            <Icono nombre="alerta" chico />
            {mensaje}
          </p>
        )}
        {children}
      </div>
    </section>
  );
}

/**
 * Una fecha cubierta: la suplente lee a quién cubre ("Cubre a Laura"); los demás (la titular, el
 * jefe, la administración, aunque pueda resolverla), quién la cubre ("La cubre Ana"). Quién es la
 * suplente lo dice la API (`cubierta_por_mi`), no el permiso de resolver. Sin el nombre de la
 * suplente, "Cubre a Laura".
 */
export function textoDeCobertura(cubreA: string, cubiertaPor: string | null, suplente: boolean): string {
  return !suplente && cubiertaPor ? `La cubre ${nombreDePila(cubiertaPor)}` : textoCubre(cubreA, null, false);
}

/** "Hoy, martes 10 de noviembre" o "Miércoles 11 de noviembre" (de otro año, con el año). */
function tituloDeFecha(fecha: string, fechaHoy: string): string {
  const larga = fechaLarga(fecha);
  if (fecha === fechaHoy) return `Hoy, ${enMinuscula(larga)}`;
  return fecha.slice(0, 4) === fechaHoy.slice(0, 4) ? larga : `${larga} de ${fecha.slice(0, 4)}`;
}

const enMinuscula = (texto: string) => `${texto[0].toLocaleLowerCase("es")}${texto.slice(1)}`;

/**
 * La fecha pedida no tiene nada (una pausa, un corte o la regla la dejan vacía): en el lugar
 * de la ocurrencia, con la misma pestaña, una nota sin acciones.
 */
export function SinOcurrencia({ fecha, fechaHoy }: { fecha: string; fechaHoy: string }) {
  return (
    <section className="separador" aria-labelledby={`${ID}-titulo`}>
      <div className="separador__cabeza">
        <h2 className="separador__pestana" id={`${ID}-titulo`}>
          <Icono nombre="hoy" chico />
          {tituloDeFecha(fecha, fechaHoy)}
        </h2>
      </div>
      <div className="charola">
        <Vacio plano titulo="Nada para este día" texto={`Esta actividad no tiene nada el ${enMinuscula(fechaLarga(fecha))}.`} />
      </div>
    </section>
  );
}

/** Pendiente, Atrasada (ámbar) o Sin resolver (tinta) en palabra; Hecha u Omitida con su sello. */
function Estado({ item }: { item: Item }) {
  const recienHecha = useRecienHecha(item.situacion === "completada");
  switch (item.situacion) {
    case "completada":
      return (
        <p className={recienHecha ? "sello sello--puesto" : "sello"}>
          <Icono nombre="check" chico />
          Hecha{item.completada_hora && <time> {item.completada_hora}</time>}
        </p>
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

export { ID as ID_OCURRENCIA };
