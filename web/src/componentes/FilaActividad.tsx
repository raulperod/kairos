import { type ReactNode, type Ref, useState } from "react";
import type { Item } from "../api/actividades";
import { diasEntre, diaSemanaCorto, duracionTexto, fechaSinAnio, hastaEnPalabras, textoAtraso, textoHasta, textoVence, venceEnPalabras } from "../fechas";
import { Link } from "react-router-dom";
import { AccionesFila, type ManejadoresAcciones, rutaDetalle } from "./AccionesFila";
import { Boton } from "./Boton";
import { Icono } from "./Icono";
import { claseCategoria, DatoCategoria, Jinete } from "./Jinete";
import { AvanceSubtareas, ListaSubtareas } from "./ListaSubtareas";
import { useRecienHecha } from "./useRecienHecha";
import { useRetrasado } from "./useRetrasado";
import { useEstadoHaciaDetalle } from "./volver";
import { conQuien, cubreDiceQuien, marcadaPorOtra, soloQuienMira, textoACargo, textoCubre } from "./aCargo";
import { DatoACargo, FichaSoloLectura, hechaPor, PorQuien } from "./QuienLaLleva";

const PRIORIDADES: Record<string, string> = { alta: "Alta", media: "Media", baja: "Baja" };

/**
 * El registro de la fila en palabras: "desde 3 nov · 7 días", "08:30 · 15 min" o "sin hora".
 * Junto con el título, distingue filas del mismo título (una serie con varias atrasadas).
 */
export function registroTexto(item: Item, atrasada: boolean, fechaHoy: string): string {
  if (atrasada) {
    // Resuelta, ya no va "desde": es la fecha que se hizo (u omitió).
    if (resuelta(item)) return `del ${fechaSinAnio(item.fecha_efectiva)}`;
    const desde = desdeAtraso(item);
    return `desde ${fechaSinAnio(desde)} · ${textoAtraso(diasEntre(desde, fechaHoy))}`;
  }
  if (!item.hora) return "sin hora";
  return item.duracion_min === null ? item.hora : `${item.hora} · ${duracionTexto(item.duracion_min)}`;
}

/**
 * Pendiente dentro de su plazo y pasado su día de inicio: el registro dice "vence mié 16" (o
 * "vence hoy") en lugar de la hora. El día que empieza, la hora como siempre. En el calendario
 * (`enCalendario`) la fila va en su día de inicio: siempre la hora, y el plazo en "hasta mié 16".
 */
function venceEnRegistro(item: Item, atrasada: boolean, fechaHoy: string, enCalendario: boolean): boolean {
  return !enCalendario && !atrasada && item.situacion === "pendiente" && item.plazo_dias > 1 && item.fecha_efectiva < fechaHoy && fechaHoy <= item.vence;
}

/**
 * Con plazo de varios días, el vencimiento para el lector: ", vence el miércoles 16" o ", vence
 * hoy"; en el calendario, como se ve, ", hasta el miércoles 16".
 */
function venceLector(item: Item, atrasada: boolean, fechaHoy: string, enCalendario: boolean): string {
  if (atrasada || item.plazo_dias <= 1) return "";
  if (enCalendario) return `, ${hastaEnPalabras(item.vence)}`;
  return `, ${item.vence === fechaHoy ? "vence hoy" : venceEnPalabras(item.vence)}`;
}

const resuelta = (item: Item) => item.situacion === "completada" || item.situacion === "omitida";

/**
 * En la fila de una serie con racha, marcar solo salda esta fecha: las demás quedan sin resolver.
 * `null` si no hay nada que avisar.
 */
function soloSaldaEsta(item: Item, atrasada: boolean, fechaHoy: string): string | null {
  const restantes = item.atraso ? item.atraso.fechas - (atrasada ? 1 : 0) : 0;
  if (restantes < 1 || resuelta(item) || !item.puede_resolver) return null;
  const cual = item.fecha_efectiva === fechaHoy ? "de hoy" : `del ${diaSemanaCorto(item.fecha_efectiva)} ${fechaSinAnio(item.fecha_efectiva)}`;
  return `Marcar salda solo la ${cual}`;
}

/** Desde cuándo va atrasada la fila: el de la racha de su serie o, sin racha, su fecha. */
function desdeAtraso(item: Item): string {
  return item.atraso?.desde ?? item.fecha_efectiva;
}

/** "fecha sin hacer" o "fechas sin hacer": se cuentan ocurrencias, no días. */
function sinHacer(fechas: number): string {
  return fechas === 1 ? "fecha sin hacer" : "fechas sin hacer";
}

/**
 * Lo que el lector oye tras el título (la anotación visible va oculta para no oírla dos veces):
 * en Atrasadas, "atrasada desde 17 nov · 14 fechas sin hacer"; en la fila de hoy, su registro y
 * "; atrasada desde 26 nov · 4 fechas sin hacer". Sin atraso, el registro de siempre. Con plazo
 * de varios días, tras el registro, cuándo vence ("09:00, vence el miércoles 16").
 */
function registroLector(item: Item, atrasada: boolean, fechaHoy: string, enCalendario: boolean): string {
  const { atraso } = item;
  const registro = `${registroTexto(item, atrasada, fechaHoy)}${venceLector(item, atrasada, fechaHoy, enCalendario)}`;
  if (!atraso) return registro;
  const frase = `atrasada desde ${fechaSinAnio(atraso.desde)} · ${atraso.fechas} ${sinHacer(atraso.fechas)}`;
  return atrasada ? frase : `${registro}; ${frase}`;
}

/**
 * Fuera de Hoy (el calendario, `marcaAtraso`), el estado tras el registro del lector: ", atrasada"
 * o ", sin resolver", para que con Tab no suenen igual que una pendiente. En Hoy no se agrega: el
 * separador y la frase del atraso ya lo dicen.
 */
function estadoLector(item: Item, marcaAtraso: boolean, atrasada: boolean): string {
  if (!marcaAtraso || atrasada || item.atraso) return "";
  if (item.situacion === "atrasada") return ", atrasada";
  if (item.situacion === "sin_resolver") return ", sin resolver";
  return "";
}

interface Props extends ManejadoresAcciones {
  item: Item;
  /** Prefijo único para los id (serie y fecha). */
  id: string;
  /** Va en el separador "Atrasadas": su registro es "desde … · N días". */
  atrasada: boolean;
  /** Fecha de hoy según la API (para contar los días de atraso). */
  fechaHoy: string;
  guardando: boolean;
  /** Mensaje del último fallo de esta fila (se ve aquí; se anuncia en la región de la pantalla). */
  mensaje?: string;
  /** El control principal: la casilla o, si la fila no tiene (omitida), el botón de acciones. */
  refFoco?: Ref<HTMLElement>;
  /**
   * Se ve lo de otra persona o de un equipo: cada fila dice de quién es ("Tú y Rosa"). Si no,
   * solo lo compartido lo dice, sin "Tú" ("con Iván y Luis", "Equipo Soporte").
   */
  conResponsable: boolean;
  /** Quien mira: sus filas dicen "Tú". */
  yoId?: number;
  /** Fuera de Hoy (el calendario), una atrasada lo dice con la palabra "Atrasada" en sus datos, y una sin resolver con "Sin resolver". */
  marcaAtraso?: boolean;
  /** Fuera del separador "Atrasadas" (la lista del día del Mes), una atrasada lleva igual la casilla ámbar; su registro sigue siendo la hora. */
  casillaAtraso?: boolean;
  alAlternar(marcar: boolean): void;
  alReabrir(): void;
  alMarcarSubtarea(subtareaId: number, hecha: boolean): void;
  /** El comentario (de evidencia o desde el menú), cuando está abierto en esta fila. */
  children?: ReactNode;
  /** El cuadro abierto ocupa el lugar del comentario guardado. Por omisión, si hay `children`. */
  ocultarComentario?: boolean;
}

/**
 * La orilla visible de una tarjeta: jinete de categoría, casilla (o casilla anulada si está
 * omitida, o la ficha con iniciales si es de solo lectura), registro (hora o atraso) y cuerpo
 * con título, anotaciones, datos, acciones y subtareas.
 */
export function FilaActividad(props: Props) {
  const { item, id, atrasada, fechaHoy, guardando, mensaje, refFoco, conResponsable, yoId, marcaAtraso = false, casillaAtraso = false, alAlternar, alReabrir, alMarcarSubtarea, children, ocultarComentario = Boolean(props.children), ...acciones } = props;
  const [subtareasAbiertas, setSubtareasAbiertas] = useState(false);
  // "Guardando…" solo si el servidor tarda: si responde antes, la fila no cambia de alto.
  const guardandoLento = useRetrasado(guardando);
  const hecha = item.situacion === "completada";
  const omitida = item.situacion === "omitida";
  const recienHecha = useRecienHecha(hecha);
  const lectura = !item.puede_resolver;
  const idTitulo = `${id}-titulo`;
  const haciaDetalle = useEstadoHaciaDetalle();
  const idRegistro = `${id}-registro`;
  const idMensaje = `${id}-mensaje`;
  const idSubtareas = `${id}-subtareas`;
  const idSalda = `${id}-salda`;
  const salda = soloSaldaEsta(item, atrasada, fechaHoy);
  // "por Iván" junto al sello, si la marcó otra persona (por id).
  const por = hecha ? marcadaPorOtra(item.completada_por, item.a_cargo, yoId) : null;
  const clases = [
    "tira",
    claseCategoria(item.categoria),
    (atrasada || (casillaAtraso && item.situacion === "atrasada")) && "tira--atrasada",
    hecha && "tira--hecha",
    omitida && "tira--omitida",
    lectura && "tira--lectura",
    guardando && "tira--guardando",
  ]
    .filter(Boolean)
    .join(" ");

  const datos = (
    <ul className="tira__datos">
      {guardandoLento && <li className="tira__guardando">Guardando…</li>}
      {marcaAtraso && item.situacion === "atrasada" && (
        <li className="marca-atraso">
          <Icono nombre="atraso" chico />
          Atrasada
        </li>
      )}
      {marcaAtraso && item.situacion === "sin_resolver" && (
        <li className="marca-sin-resolver">
          <Icono nombre="sinResolver" chico />
          Sin resolver
        </li>
      )}
      {item.asignada && item.creador_nombre && (
        <li className="asignada">
          <span className="asignada__icono" role="img" aria-label={`Asignada por ${item.creador_nombre}`} title={`Asignada por ${item.creador_nombre}`}>
            <Icono nombre="asignada" chico />
          </span>
        </li>
      )}
      {/* La prioridad media no se muestra ni se anuncia: solo "Alta" y "Baja". */}
      {!omitida && item.prioridad !== "media" && <Prioridad prioridad={item.prioridad} />}
      {item.subtareas.length > 0 && (
        <AvanceSubtareas subtareas={item.subtareas} idLista={idSubtareas} abierta={subtareasAbiertas} alAlternar={() => setSubtareasAbiertas((a) => !a)} />
      )}
      <DatoCategoria categoria={item.categoria} />
      {/* Una fecha que cubre una suplente lo dice en texto ("Cubre a Laura", o viendo a otros "Ana cubre a Laura"), y eso ya dice de quién es. */}
      {item.cubre_a && <li className="tira__cubre">{textoCubre(item.cubre_a, item.cubierta_por_nombre, conResponsable)}</li>}
      {!(item.cubre_a && cubreDiceQuien(item.cubierta_por_nombre, conResponsable)) && (conResponsable || lectura || !soloQuienMira(item.a_cargo, yoId)) && (
        <DatoACargo aCargo={item.a_cargo} texto={conResponsable ? textoACargo(item.a_cargo, yoId ?? 0) : conQuien(item.a_cargo, yoId ?? 0)} yoId={yoId} />
      )}
      {/* En el calendario va solo en su día de inicio: hasta cuándo dura. El lector oye el vencimiento en la casilla. */}
      {marcaAtraso && item.plazo_dias > 1 && (
        <li className="tira__hasta" aria-hidden="true">
          {textoHasta(item.vence)}
        </li>
      )}
      <RegistroCorto item={item} atrasada={atrasada} fechaHoy={fechaHoy} enCalendario={marcaAtraso} />
    </ul>
  );

  return (
    <li className={clases} aria-busy={guardando || undefined}>
      <Jinete />
      {lectura ? (
        <FichaSoloLectura aCargo={item.a_cargo} yoId={yoId} />
      ) : omitida ? (
        <span className="anulada" aria-hidden="true">
          <span className="anulada__caja">
            <Icono nombre="anular" />
          </span>
        </span>
      ) : (
        <label className="casilla">
          <input
            ref={refFoco as Ref<HTMLInputElement>}
            className="casilla__control"
            type="checkbox"
            checked={hecha}
            aria-labelledby={`${idTitulo} ${idRegistro}`}
            aria-describedby={[salda && idSalda, mensaje && idMensaje].filter(Boolean).join(" ") || undefined}
            aria-disabled={guardando || undefined}
            // Mientras guarda no se deshabilita (el foco se perdería): se ignora el cambio.
            onChange={(e) => !guardando && alAlternar(e.target.checked)}
          />
          <span className="casilla__caja">
            <Icono nombre="check" />
          </span>
          <span className="casilla__giro" aria-hidden="true" />
        </label>
      )}
      {atrasada ? <RegistroAtraso item={item} fechaHoy={fechaHoy} /> : <RegistroHora item={item} fechaHoy={fechaHoy} enCalendario={marcaAtraso} />}
      <span className="solo-lector" id={idRegistro}>
        {registroLector(item, atrasada, fechaHoy, marcaAtraso)}
        {por && `; ${hechaPor(por, item.completada_hora)}`}
        {estadoLector(item, marcaAtraso, atrasada)}
      </span>
      <div className="tira__cuerpo">
        <p className="tira__titulo" id={idTitulo}>
          {/* El título abre el detalle (lo más hecho tras marcar); la casilla y "⋯" son aparte. */}
          <Link className="tira__enlace" to={rutaDetalle(item)} state={haciaDetalle} title={item.titulo}>
            {item.titulo}
          </Link>
        </p>
        {item.atraso && <AnotacionAtraso desde={item.atraso.desde} fechas={item.atraso.fechas} enAtrasadas={atrasada} />}
        {salda && (
          <p className="tira__salda" id={idSalda}>
            {salda}
          </p>
        )}
        {item.pospuesta && <Anotacion item={item} conMotivo={!omitida} />}
        <div className="tira__pie">
          {hecha || omitida ? (
            <div className="sello-grupo">
              {hecha ? (
                <span className="sello-firma">
                  <span className={recienHecha ? "sello sello--puesto" : "sello"}>
                    <Icono nombre="check" chico />
                    Hecha{item.completada_hora && <time> {item.completada_hora}</time>}
                  </span>
                  {/* Oculto al lector: lo oye en el registro de la casilla, con el nombre completo. */}
                  {por && <PorQuien por={por} />}
                </span>
              ) : (
                <p className="sello sello--omitida">
                  <Icono nombre="omitir" chico />
                  Omitida
                </p>
              )}
              {datos}
            </div>
          ) : (
            datos
          )}
          {omitida && !lectura && (
            <Boton variante="texto" className="tira__reabrir" aria-describedby={idTitulo} onClick={alReabrir}>
              Reabrir
            </Boton>
          )}
          <AccionesFila item={item} id={id} guardando={guardando} refBoton={omitida ? (refFoco as Ref<HTMLButtonElement>) : undefined} {...acciones} />
        </div>
        {item.comentario && !ocultarComentario && (
          <p className="tira__comentario">
            <Icono nombre="comentario" chico />
            <span>
              <span className="solo-lector">Comentario: </span>
              {item.comentario}
            </span>
          </p>
        )}
        {omitida && item.motivo && (
          <p className="tira__comentario">
            <Icono nombre="omitir" chico />
            <span>
              <span className="solo-lector">Motivo: </span>
              {item.motivo}
            </span>
          </p>
        )}
      </div>
      {subtareasAbiertas && item.subtareas.length > 0 && (
        <ListaSubtareas id={idSubtareas} subtareas={item.subtareas} soloLectura={lectura} guardando={guardando} alMarcar={alMarcarSubtarea} />
      )}
      {mensaje && (
        <p className="tira__aviso" id={idMensaje}>
          <Icono nombre="alerta" chico />
          {mensaje}
        </p>
      )}
      {children}
    </li>
  );
}

function Prioridad({ prioridad }: { prioridad: string }) {
  return (
    <li className={`prioridad prioridad--${prioridad}`}>
      <span className="prioridad__barras" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {PRIORIDADES[prioridad] ?? prioridad}
    </li>
  );
}

/** Pospuesta: "Pospuesta desde jue 12 nov" y el motivo (corrección tecleada, sin color). */
function Anotacion({ item, conMotivo }: { item: Item; conMotivo: boolean }) {
  return (
    <p className="anotacion">
      <Icono nombre="pospuesta" />
      <span className="anotacion__titulo">
        <strong>Pospuesta</strong> desde{" "}
        <time dateTime={item.fecha_original}>
          {diaSemanaCorto(item.fecha_original)} {fechaSinAnio(item.fecha_original)}
        </time>
      </span>
      {conMotivo && item.motivo && <span>{item.motivo}</span>}
    </p>
  );
}

/**
 * Atraso de la serie, con la forma de la de "Pospuesta" y en ámbar: "Atrasada desde jue 26 nov ·
 * 4 fechas sin hacer" en la fila de hoy; en Atrasadas el margen ya dice el "desde" y aquí va solo
 * "14 fechas sin hacer". Oculta al lector: la frase entera va en el registro de la casilla.
 */
function AnotacionAtraso({ desde, fechas, enAtrasadas }: { desde: string; fechas: number; enAtrasadas: boolean }) {
  const cifra = <span className="anotacion__cifra">{fechas}</span>;
  return (
    <p className="anotacion anotacion--atraso" aria-hidden="true">
      <Icono nombre="atraso" />
      {enAtrasadas ? (
        <span className="anotacion__titulo">
          {cifra} <strong>{sinHacer(fechas)}</strong>
        </span>
      ) : (
        <>
          <span className="anotacion__titulo">
            <strong>Atrasada</strong> desde{" "}
            <time dateTime={desde}>
              <span className="tira__dia-semana">{diaSemanaCorto(desde)} </span>
              {fechaSinAnio(desde)}
            </time>
          </span>
          <span className="anotacion__punto">·</span>
          <span>
            {cifra} {sinHacer(fechas)}
          </span>
        </>
      )}
    </p>
  );
}

/** La fecha original tachada al margen, bajo el registro (pospuesta). */
function Antes({ item }: { item: Item }) {
  if (!item.pospuesta) return null;
  return <s className="tira__antes">{fechaSinAnio(item.fecha_original)}</s>;
}

/**
 * El registro visible (para el lector va en palabras, en el `solo-lector` de la fila). Dentro del
 * plazo, pasado el día de inicio, dice cuándo vence; el último día, "vence hoy" en negritas, sin
 * color de aviso: todavía no está atrasada.
 */
function RegistroHora({ item, fechaHoy, enCalendario }: { item: Item; fechaHoy: string; enCalendario: boolean }) {
  return (
    <p className="tira__registro" aria-hidden="true">
      {venceEnRegistro(item, false, fechaHoy, enCalendario) ? (
        <span className={item.vence === fechaHoy ? "tira__vence--hoy" : undefined}>{textoVence(item.vence, fechaHoy)}</span>
      ) : item.hora ? (
        <>
          <time className="tira__hora">{item.hora}</time>
          {item.duracion_min !== null && <span>{duracionTexto(item.duracion_min)}</span>}
        </>
      ) : (
        <span>—</span>
      )}
      <Antes item={item} />
    </p>
  );
}

/**
 * El registro en una línea, al inicio de los datos (va al final del DOM y el CSS lo adelanta con
 * `order`): lo que se ve en celular, donde la tira no tiene
 * margen de registro ("30 nov · 14 días" o "08:00 · 7 h"). El texto va en `data-registro` y lo
 * pinta el CSS: oculto al lector (lo oye en el registro de la casilla) y sin duplicar el texto de
 * la fila. Sin hora ni atraso no hay nada que decir y no se pinta. Dentro del plazo, pasado el día
 * de inicio, el vencimiento ("vence mié 16", "vence hoy").
 */
function RegistroCorto({ item, atrasada, fechaHoy, enCalendario }: { item: Item; atrasada: boolean; fechaHoy: string; enCalendario: boolean }) {
  if (venceEnRegistro(item, atrasada, fechaHoy, enCalendario)) return <li className="tira__registro-corto" data-registro={textoVence(item.vence, fechaHoy)} aria-hidden="true" />;
  if (!atrasada && !item.hora) return null;
  // Sin "desde": bajo "Atrasadas" ya se entiende, y así cabe en la línea junto a los datos. Con la
  // anotación de la racha, sin los días (se leían como el mismo dato); resuelta, solo su fecha.
  const atrasoAbierto = atrasada && !resuelta(item);
  let texto = registroTexto(item, false, fechaHoy);
  if (atrasada) {
    const desde = resuelta(item) ? item.fecha_efectiva : desdeAtraso(item);
    texto = fechaSinAnio(desde);
    if (atrasoAbierto && !item.atraso) texto += ` · ${textoAtraso(diasEntre(desde, fechaHoy))}`;
  }
  return <li className={atrasoAbierto ? "tira__registro-corto tira__registro-corto--atraso" : "tira__registro-corto"} data-registro={texto} aria-hidden="true" />;
}

/**
 * "desde 17 nov · 14 días"; con racha, desde su fecha más vieja (`atraso.desde`) y sin los días (la
 * anotación ya cuenta las fechas). Hecha u omitida, solo la fecha de la fila.
 */
function RegistroAtraso({ item, fechaHoy }: { item: Item; fechaHoy: string }) {
  const hecha = resuelta(item);
  const fecha = hecha ? item.fecha_efectiva : desdeAtraso(item);
  return (
    <p className="tira__registro tira__desde" aria-hidden="true">
      {!hecha && <span>desde</span>}
      <time className="tira__desde-fecha" dateTime={fecha}>
        <span className="tira__dia-semana">{diaSemanaCorto(fecha)} </span>
        <span>{fechaSinAnio(fecha)}</span>
      </time>
      {!hecha && !item.atraso && <span>{textoAtraso(diasEntre(fecha, fechaHoy))}</span>}
      <Antes item={item} />
    </p>
  );
}
