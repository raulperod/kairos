import { type CSSProperties, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useEstadoHaciaDetalle } from "../../componentes/volver";
import type { Item } from "../../api/actividades";
import { rutaDetalle } from "../../componentes/AccionesFila";
import { Icono } from "../../componentes/Icono";
import { useCelular } from "../../componentes/useCelular";
import { claseCategoria } from "../../componentes/Jinete";
import { duracionTexto, hastaEnPalabras, textoHasta, ZONA_OFICINA } from "../../fechas";
import { claveDe } from "../useVistaHoy";
import { conQuien, cubreDiceQuien, fraseACargo, fraseCubre, marcadaPorOtra, soloQuienMira, textoACargo, textoCubre } from "../../componentes/aCargo";
import { FichaSoloLectura, hechaPor, iconoACargo, InicialesACargo, tituloFicha } from "../../componentes/QuienLaLleva";
import { NadaEnElDia } from "./NadaEnElDia";
import { Casilla } from "../../componentes/Casilla";
import { textoMovida, textoMovidaEnFrase } from "../detalle/fechasEnTexto";

/**
 * Lo que recibe el contenido de cada vista del calendario (Día, Semana, Mes): las actividades
 * del periodo, su rango, la fecha elegida y la de hoy, y cómo pintar y marcar una actividad
 * (la pantalla lleva el marcado, igual que en Hoy).
 */
export interface PropsVista {
  items: Item[];
  desde: string;
  hasta: string;
  fecha: string;
  hoy: string;
  /** La tira de una actividad, con su casilla, subtareas y menú, como en Hoy. */
  fila(item: Item): ReactNode;
  /** La casilla compacta (bloques de la agenda, mini tarjetas). */
  casilla: CasillaCompacta;
  /** Se ve lo de otra persona o de un equipo: cada actividad dice de quién es. */
  conResponsable: boolean;
  /** Quien mira: lo suyo dice "Tú" o, si es compartido, "con …". */
  yoId?: number;
  /** Los días en que la persona del calendario está ausente (llevan la marca "Ausente"). */
  ausente?: ReadonlySet<string>;
  /** Nombre de los festivos del rango, por fecha: va en el encabezado de su día. */
  festivos?: ReadonlyMap<string, string>;
  /** Viendo a una persona: a quién se le crea la "Nueva actividad" de un día vacío. */
  para?: number;
}

export interface CasillaCompacta {
  guardando(item: Item): boolean;
  refFoco(item: Item): Ref<HTMLElement>;
  alAlternar(item: Item, marcar: boolean): void;
}

/** La agenda por defecto: de las 07:00 a las 19:00; se extiende si algo cae fuera. */
const HORA_INICIO = 7;
const HORA_FIN = 19;
/** Lo que mide un bloque sin duración (o más corto): 44 px, media hora de la agenda. */
const MINUTOS_MINIMOS = 30;
const MINUTOS_DEL_DIA = 24 * 60;

const dos = (n: number) => String(n).padStart(2, "0");
const minutosDe = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const horaDe = (minutos: number) => `${dos(Math.floor(minutos / 60) % 24)}:${dos(minutos % 60)}`;

/** Un bloque en la agenda: su inicio en minutos desde las 00:00, su alto en minutos (recortado al fin del día) y su carril. */
export interface Colocado {
  item: Item;
  inicio: number;
  alto: number;
  carril: number;
  carriles: number;
}

/**
 * Reparte los bloques: cada uno empieza en su hora y mide su duración (mínimo media hora). Los
 * que se traslapan forman un grupo y cada uno toma el primer carril libre; todos los del grupo
 * se reparten el ancho entre los carriles que el grupo necesitó. Los da por hora de inicio (a igual
 * hora, en el orden recibido), sin importar cómo lleguen. Lo que cruza las 24:00 se recorta al
 * final del día. Da también las horas que cubre la agenda y la `cola`: los minutos que un bloque
 * muy tardío (su alto mínimo de media hora) pasa del final del día, para que quepa en el lienzo.
 */
export function repartir(items: Item[]): { horaInicio: number; horaFin: number; cola: number; colocados: Colocado[] } {
  const colocados: Colocado[] = items
    .filter((i) => i.hora)
    .map((item) => {
      const inicio = minutosDe(item.hora as string);
      const alto = Math.min(Math.max(item.duracion_min ?? 0, MINUTOS_MINIMOS), MINUTOS_DEL_DIA - inicio);
      return { item, inicio, alto, carril: 0, carriles: 1 };
    })
    .sort((a, b) => a.inicio - b.inicio); // El orden es estable: a igual hora, el recibido.
  let grupo: Colocado[] = [];
  let finDelGrupo = -1;
  let carriles: number[] = []; // Minuto en que se libera cada carril del grupo.
  const cerrarGrupo = () => grupo.forEach((c) => (c.carriles = carriles.length));
  for (const c of colocados) {
    if (c.inicio >= finDelGrupo) {
      cerrarGrupo();
      grupo = [];
      carriles = [];
    }
    const libre = carriles.findIndex((fin) => fin <= c.inicio);
    c.carril = libre >= 0 ? libre : carriles.length;
    carriles[c.carril] = c.inicio + c.alto;
    grupo.push(c);
    finDelGrupo = Math.max(finDelGrupo, c.inicio + c.alto);
  }
  cerrarGrupo();
  const primera = Math.min(HORA_INICIO, ...colocados.map((c) => Math.floor(c.inicio / 60)));
  const ultima = Math.max(HORA_FIN, ...colocados.map((c) => Math.ceil((c.inicio + c.alto) / 60)));
  const horaFin = Math.min(ultima, 24);
  const cola = Math.max(0, ...colocados.map((c) => c.inicio + MINUTOS_MINIMOS - horaFin * 60));
  return { horaInicio: primera, horaFin, cola, colocados };
}

/** Más actividades a la vez que estas y los carriles de la agenda ya no dejan leer los títulos. */
const CARRILES_LEGIBLES = 3;

/** El Día pinta en tiras también lo que tiene hora: en celular, o con demasiados traslapes. */
export function enTiras(items: Item[], celular: boolean): boolean {
  return celular || repartir(items).colocados.some((c) => c.carriles > CARRILES_LEGIBLES);
}

/**
 * Día: la agenda por horas para lo que tiene hora y, aparte, "Sin hora" con las tiras de Hoy. En
 * celular, o cuando más de tres se traslapan, lo que tiene hora va también en tiras, en orden: en
 * la agenda se partían en columnas que cortaban sus títulos. Con agenda, "Sin hora" va primero
 * (arriba en pantallas angostas; en anchas, el CSS la pone a la derecha).
 */
export function VistaDia({ items, fecha, hoy, fila, casilla, conResponsable, yoId, para }: PropsVista) {
  const celular = useCelular();
  if (items.length === 0)
    return (
      <div className="cal-charola">
        <NadaEnElDia fecha={fecha} para={para} />
      </div>
    );
  const conHora = items.filter((i) => i.hora);
  const sinHora = items.filter((i) => !i.hora);
  const tiras = enTiras(items, celular);
  const seccionSinHora = sinHora.length > 0 && (
    <section className="dia-cal__sin-hora" aria-labelledby="dia-sin-hora">
      <h2 className="subgrupo" id="dia-sin-hora">
        Sin hora · {sinHora.length}
      </h2>
      <ul>{sinHora.map(fila)}</ul>
    </section>
  );
  return (
    <div className={`cal-charola dia-cal${conHora.length === 0 || tiras ? " dia-cal--sin-agenda" : ""}`}>
      {conHora.length > 0 && tiras ? (
        <>
          <section className="dia-cal__sin-hora" aria-labelledby="dia-por-hora">
            <h2 className="subgrupo" id="dia-por-hora">
              Por hora · {conHora.length}
            </h2>
            <ul>{[...conHora].sort((a, b) => (a.hora ?? "").localeCompare(b.hora ?? "")).map(fila)}</ul>
          </section>
          {seccionSinHora}
        </>
      ) : (
        <>
          {seccionSinHora}
          {conHora.length > 0 && <Agenda items={conHora} esHoy={fecha === hoy} casilla={casilla} quien={{ conResponsable, yoId }} />}
        </>
      )}
    </div>
  );
}

const RELOJ_OFICINA = new Intl.DateTimeFormat("en-GB", { timeZone: ZONA_OFICINA, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Minutos desde las 00:00 en la hora de la oficina; se actualiza cada minuto mientras `activo`. */
function useAhora(activo: boolean): number {
  const leer = () => minutosDe(RELOJ_OFICINA.format(new Date()));
  const [minutos, setMinutos] = useState(leer);
  useEffect(() => {
    if (!activo) return;
    setMinutos(leer());
    const reloj = setInterval(() => setMinutos(leer()), 60_000);
    return () => clearInterval(reloj);
  }, [activo]);
  return minutos;
}

/** Variables de posición del bloque (la CSP permite estilos en línea; el resto va por clase). */
const posicion = (variables: Record<string, number>) => variables as CSSProperties;

/**
 * La agenda: el riel de horas (decorativo) y una lista ordenada por hora, cada bloque con su
 * nombre accesible completo. La línea de "ahora" solo en el día de hoy, detrás de los bloques.
 */
function Agenda({ items, esHoy, casilla, quien }: { items: Item[]; esHoy: boolean; casilla: CasillaCompacta; quien: Quien }) {
  const { horaInicio, horaFin, cola, colocados } = repartir(items);
  const ahora = useAhora(esHoy);
  const desdeInicio = ahora - horaInicio * 60;
  const conAhora = esHoy && desdeInicio >= 0 && desdeInicio <= (horaFin - horaInicio) * 60;
  const horas = Array.from({ length: horaFin - horaInicio + 1 }, (_, i) => horaInicio + i);
  const linea = useRef<HTMLLIElement>(null);
  // Al abrir el día de hoy, si la línea de ahora quedó fuera de la vista, se desplaza hasta una
  // hora antes (solo al montar: después, la página es de quien la mira).
  useEffect(() => {
    const elemento = linea.current;
    const lienzo = elemento?.parentElement;
    if (!elemento || !lienzo) return;
    const { top } = elemento.getBoundingClientRect();
    if (top >= 0 && top <= window.innerHeight) return;
    const altoDeHora = (lienzo.offsetHeight * 60) / ((horaFin - horaInicio) * 60 + cola);
    window.scrollBy({ top: top - altoDeHora });
  }, []);
  return (
    <div className="agenda" style={posicion({ "--horas": horaFin - horaInicio, "--cola": cola })}>
      <ol className="agenda__horas" aria-hidden="true">
        {conAhora && (
          <li className="agenda__ahora-hora" style={posicion({ "--inicio": desdeInicio })}>
            {horaDe(ahora)}
          </li>
        )}
        {horas.map((h) => (
          <li key={h}>{dos(h)}:00</li>
        ))}
      </ol>
      <ol className="agenda__lienzo" aria-label="Por hora">
        {colocados.map((c) => (
          <Bloque key={claveDe(c.item)} colocado={c} horaInicio={horaInicio} casilla={casilla} quien={quien} />
        ))}
        {conAhora && <li ref={linea} className="agenda__ahora" style={posicion({ "--inicio": desdeInicio })} aria-hidden="true" />}
      </ol>
    </div>
  );
}

/** De quién es lo que se ve: viendo a otros, cada bloque lo dice; en lo propio, solo lo compartido. */
interface Quien {
  conResponsable: boolean;
  yoId?: number;
}

/**
 * El bloque dice quién la lleva: viendo a otros, de solo lectura, o compartida o del equipo. Una
 * fecha cubierta lo dice con su "Cubre a Laura" (o "Ana cubre a Laura").
 */
function diceQuien(item: Item, { conResponsable, yoId }: Quien): boolean {
  if (item.cubre_a && cubreDiceQuien(item.cubierta_por_nombre, conResponsable)) return false;
  return conResponsable || !item.puede_resolver || !soloQuienMira(item.a_cargo, yoId);
}

/**
 * "Atrasada Pospuesta: Respaldo, de 10:00 a 11:00, 1 h, hasta el miércoles 16, a cargo de Ana
 * López (tú) e Iván Soto": lo que dice el bloque, en el orden en que se ve (una fecha cubierta,
 * ", cubre a Laura" tras el plazo).
 */
function nombreDelBloque(item: Item, atrasada: boolean, omitida: boolean, quien: Quien): string {
  const sinResolver = item.situacion === "sin_resolver";
  const prefijos = [atrasada && "Atrasada ", sinResolver && "Sin resolver: ", item.pospuesta && "Pospuesta: ", omitida && "Omitida: "].filter(Boolean).join("");
  const aCargo = diceQuien(item, quien) ? `, ${fraseACargo(item.a_cargo, quien.yoId)}` : "";
  const cubre = item.cubre_a ? `, ${fraseCubre(item.cubre_a, item.cubierta_por_nombre, quien.conResponsable)}` : "";
  const por = item.situacion === "completada" ? marcadaPorOtra(item.completada_por, item.a_cargo, quien.yoId) : null;
  const hechaPorOtra = por ? `, ${hechaPor(por, item.completada_hora)}` : "";
  const plazo = item.plazo_dias > 1 ? `, ${hastaEnPalabras(item.vence)}` : "";
  const movida = textoMovidaEnFrase(item);
  const paso = movida ? `, ${movida}` : "";
  return `${prefijos}${item.titulo}, ${horarioEnPalabras(item)}${paso}${plazo}${cubre}${aCargo}${hechaPorOtra}`;
}

/** "de 10:00 a 11:00, 1 h" o, sin duración, "a las 12:30". */
function horarioEnPalabras(item: Item): string {
  const inicio = minutosDe(item.hora as string);
  if (item.duracion_min === null) return `a las ${item.hora}`;
  return `de ${item.hora} a ${horaDe(inicio + item.duracion_min)}, ${duracionTexto(item.duracion_min)}`;
}

/**
 * Un bloque: arranca en su hora y su alto es su duración. La casilla marca como en Hoy (o, si no
 * se puede, la ficha con iniciales; si está omitida, la casilla anulada) y el resto del bloque
 * abre el detalle.
 */
function Bloque({ colocado, horaInicio, casilla, quien }: { colocado: Colocado; horaInicio: number; casilla: CasillaCompacta; quien: Quien }) {
  const haciaDetalle = useEstadoHaciaDetalle();
  const { item, inicio, alto, carril, carriles } = colocado;
  const hecha = item.situacion === "completada";
  const omitida = item.situacion === "omitida";
  const atrasada = item.situacion === "atrasada";
  const sinResolver = item.situacion === "sin_resolver";
  const lectura = !item.puede_resolver;
  const guardando = casilla.guardando(item);
  const duracion = item.duracion_min ?? 0;
  const corto = duracion < 45;
  const idTitulo = `bloque-${claveDe(item)}`;
  const movida = textoMovida(item);
  // Bajo una hora o repartido en carriles, "Pasó del…" no cabe en la línea de la hora: va un icono.
  const movidaEnIcono = movida !== null && (duracion < 60 || carriles > 1);
  const movidaEnTexto = movidaEnIcono ? null : movida;
  const por = hecha ? marcadaPorOtra(item.completada_por, item.a_cargo, quien.yoId) : null;
  const quienVisible = diceQuien(item, quien) ? (quien.conResponsable ? textoACargo(item.a_cargo, quien.yoId ?? 0) : conQuien(item.a_cargo, quien.yoId ?? 0)) : null;
  const cubreVisible = item.cubre_a ? textoCubre(item.cubre_a, item.cubierta_por_nombre, quien.conResponsable) : null;
  // El bloque corto no tiene línea de hora: el estado y las iniciales van al final del título.
  const conIniciales = corto && !lectura && (quienVisible !== null || cubreVisible !== null);
  const conMargen = conIniciales || (corto && (omitida || item.pospuesta));
  const clases = [
    "bloque",
    item.categoria ? claseCategoria(item.categoria) : "bloque--sin-categoria",
    corto ? "bloque--corto" : duracion < 60 && "bloque--medio",
    conMargen && "bloque--con-margen",
    atrasada && "bloque--atrasada",
    hecha && "bloque--hecha",
    omitida && "bloque--omitida",
    guardando && "tira--guardando",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <li
      className={clases}
      aria-busy={guardando || undefined}
      style={posicion({ "--inicio": inicio - horaInicio * 60, "--duracion": alto, "--carril": carril, "--carriles": carriles })}
    >
      {lectura ? (
        <FichaSoloLectura aCargo={item.a_cargo} yoId={quien.yoId} />
      ) : omitida ? (
        <span className="anulada" aria-hidden="true">
          <span className="anulada__caja">
            <Icono nombre="anular" />
          </span>
        </span>
      ) : (
        <Casilla
          conGiro
          ref={casilla.refFoco(item) as Ref<HTMLInputElement>}
          checked={hecha}
          aria-labelledby={idTitulo}
          aria-disabled={guardando || undefined}
          // Mientras guarda no se deshabilita (el foco se perdería): se ignora el cambio.
          onChange={(e) => !guardando && casilla.alAlternar(item, e.target.checked)}
        />
      )}
      <div className="bloque__cuerpo">
        {/* El nombre se da entero: los `solo-lector` (posición absoluta) le metían a Chromium un espacio antes de la coma. */}
        <Link className="bloque__titulo" id={idTitulo} to={rutaDetalle(item)} state={haciaDetalle} aria-label={nombreDelBloque(item, atrasada, omitida, quien)}>
          {atrasada && (
            <span className="marca-atraso bloque__atraso">
              <Icono nombre="atraso" chico />
              Atrasada
            </span>
          )}
          {sinResolver && (
            <span className="marca-sin-resolver bloque__atraso">
              <Icono nombre="sinResolver" chico />
              Sin resolver
            </span>
          )}
          {(atrasada || sinResolver) && " "}
          {/* Varias o el equipo: el icono encabeza el título (se ve también en el bloque corto). */}
          {iconoACargo(item.a_cargo) !== "cuenta" && <Icono nombre={iconoACargo(item.a_cargo)} chico />}
          {item.pospuesta && <Icono nombre="pospuesta" chico />}
          {item.pospuesta && <span className="solo-lector">Pospuesta: </span>}
          {/* El nombre del enlace ya lo dice; el `title` lo da al pasar el puntero. */}
          {movidaEnIcono && (
            <span className="bloque__movida" title={movida ?? undefined}>
              <Icono nombre="movida" chico />
            </span>
          )}
          {omitida && <span className="solo-lector">Omitida: </span>}
          {item.titulo}
          <span className="solo-lector">, {horarioEnPalabras(item)}</span>
        </Link>
        {(item.duracion_min !== null || item.plazo_dias > 1 || cubreVisible || omitida || item.pospuesta || movidaEnTexto) && (
          <p className="bloque__hora" aria-hidden="true">
            {item.duracion_min !== null && (
              <span>
                {item.hora}–{horaDe(inicio + item.duracion_min)}
              </span>
            )}
            {item.plazo_dias > 1 && <span>{textoHasta(item.vence)}</span>}
            {omitida && <span className="sello sello--omitida">Omitida</span>}
            {item.pospuesta && <span className="bloque__quien">Pospuesta</span>}
            {movidaEnTexto && <span className="bloque__quien">{movidaEnTexto}</span>}
            {/* Hecha por otra persona: solo el sello, como la maqueta del Día; "por Iván Soto" lo oye
                el lector en el nombre del bloque (la aprobación lo pone a la vista solo en Hoy y en
                Seguimiento, y así el nombre no se repite junto a "con Iván, Luis +1"). */}
            {por && (
              <span className="sello">
                <Icono nombre="check" chico />
                Hecha{item.completada_hora && <time> {item.completada_hora}</time>}
              </span>
            )}
            {cubreVisible && <span className="bloque__quien">{cubreVisible}</span>}
            {quienVisible && <span className="bloque__quien">{quienVisible}</span>}
          </p>
        )}
      </div>
      {conMargen && (
        <span className="bloque__margen" aria-hidden="true">
          {omitida && <span className="sello sello--omitida">Omitida</span>}
          {item.pospuesta && !omitida && <span className="bloque__quien">Pospuesta</span>}
          {conIniciales && (
            <span className="mini__ficha-grupo" title={tituloFicha(item.a_cargo)}>
              <InicialesACargo aCargo={item.a_cargo} mini />
            </span>
          )}
        </span>
      )}
    </li>
  );
}
