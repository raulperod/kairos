import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useEstadoHaciaDetalle } from "../../componentes/volver";
import type { CategoriaItem, QuienCompleto, Situacion } from "../../api/actividades";
import type { Busqueda, FilaSeguimiento, FiltrosSeguimiento } from "../../api/seguimiento";
import { rutaDetalle } from "../../componentes/AccionesFila";
import { Boton } from "../../componentes/Boton";
import { motivoDelFallo } from "../../componentes/EstadoVista";
import { type EstadoGlifo, Glifo } from "../../componentes/Glifo";
import { Icono } from "../../componentes/Icono";
import { claseColor } from "../../componentes/Jinete";
import { Nota } from "../../componentes/Nota";
import { diaSemanaCorto, fechaLarga, fechaSinAnio, textoVence } from "../../fechas";
import { cifra } from "../../cifras";
import { capital, nombreEstado } from "./textos";
import type { ResultadoSeguimiento } from "./useSeguimiento";
import { conQuien, cubreDiceQuien, marcadaPorOtra, soloQuienMira, textoACargo, textoCubre } from "../../componentes/aCargo";
import { DatoACargo, PorQuien } from "../../componentes/QuienLaLleva";

interface Props {
  resultado: ResultadoSeguimiento<Busqueda>;
  filtros: FiltrosSeguimiento;
  /** Las categorías del equipo del alcance (para nombrar la del filtro en el vacío). */
  categorias: CategoriaItem[];
  /** El alcance es "Mis actividades": los renglones no repiten el responsable. */
  esPropio: boolean;
  /** Quien mira: sus renglones dicen "Tú". */
  yoId?: number;
  /** "del lunes 2 al domingo 8 de febrero" y "no te tocó nada", para el vacío sin filtros. */
  periodo: string;
  nada: string;
  /** El periodo no es el de los últimos 30 días: el vacío ofrece volver a ellos. */
  alVerUltimos30?: () => void;
  alQuitarFiltros(): void;
}

/**
 * La pestaña Historial (dentro de la charola): la lista agrupada por fecha efectiva, de lo más
 * reciente a lo más antiguo, con el aviso de "más de 500", o su carga, vacío o fallo.
 */
export function Historial({ resultado, filtros, categorias, esPropio, yoId, periodo, nada, alVerUltimos30, alQuitarFiltros }: Props) {
  const { estado, datos, error, recargar } = resultado;
  // El periodo o un filtro no se pueden pedir: el error está en su campo.
  if (estado === "inactiva" || (estado === "error" && error?.estado === 422)) {
    return (
      <Charola>
        <div className="vacio seg-vacio">
          <p className="vacio__titulo">Revisa el periodo o los filtros</p>
          <p className="vacio__texto">El historial aparece en cuanto el campo marcado sea válido.</p>
        </div>
      </Charola>
    );
  }
  if (estado === "error" && error) {
    return (
      <div className="fallo cal-fallo" role="alert">
        <p className="fallo__titulo">
          <Icono nombre="alerta" />
          No se pudo cargar el historial
        </p>
        <p className="fallo__texto">{motivoDelFallo(error)}</p>
        <Boton onClick={recargar}>
          <Icono nombre="reintentar" />
          Reintentar
        </Boton>
      </div>
    );
  }
  if (estado !== "lista" || !datos) return <HistorialCargando />;
  if (datos.filas.length === 0) {
    const hayFiltros = filtros.texto !== undefined || filtros.categoria !== undefined || filtros.estado !== undefined;
    return <Charola>{hayFiltros ? <VacioConFiltros filtros={filtros} categorias={categorias} alQuitar={alQuitarFiltros} /> : <VacioSinFiltros periodo={periodo} nada={nada} alVerUltimos30={alVerUltimos30} />}</Charola>;
  }

  const dias = agrupar(datos.filas);
  const ultima = datos.filas[datos.filas.length - 1];
  return (
    <Charola>
      {datos.truncada && (
        <div className="seg-aviso">
          <Nota>
            Se muestran las <strong>{cifra(datos.filas.length)}</strong> más recientes de <strong>{cifra(datos.total)}</strong>. Para ver las demás, acota el periodo o los filtros. El
            Excel y el PDF sí llevan todas.
          </Nota>
        </div>
      )}
      {dias.map(([fecha, filas]) => (
        <section key={fecha} className="hist-dia" aria-labelledby={`hist-${fecha}`}>
          <h2 className="hist-dia__cabeza" id={`hist-${fecha}`}>
            <span>{fechaLarga(fecha)}</span>
            {fecha === datos.hoy && (
              <>
                {" "}
                <span className="hist-dia__hoy">· Hoy</span>
              </>
            )}
            <span className="hist-dia__cuenta">
              <span aria-hidden="true">{filas.length}</span>
              <span className="solo-lector">, {filas.length === 1 ? "1 fecha" : `${filas.length} fechas`}</span>
            </span>
          </h2>
          <ul className="hist-lista">
            {filas.map((f) => (
              <Renglon key={`${f.serie_id}-${f.fecha_original}`} fila={f} texto={filtros.texto} conResponsable={!esPropio} yoId={yoId} />
            ))}
          </ul>
        </section>
      ))}
      {datos.truncada && (
        <p className="hist-fin">
          Hasta aquí las {cifra(datos.filas.length)} más recientes (desde el {fechaLarga(ultima.fecha_efectiva).toLowerCase()}). Acota el periodo para ver las anteriores.
        </p>
      )}
    </Charola>
  );
}

/** La charola de la pestaña (la de Estadísticas usará la misma). */
function Charola({ children }: { children: ReactNode }) {
  return (
    <div className="cal-charola seg-charola" data-testid="seg-charola">
      {children}
    </div>
  );
}

/** Las filas por fecha efectiva, en el orden en que llegan (de lo más reciente a lo más antiguo). */
function agrupar(filas: FilaSeguimiento[]): [string, FilaSeguimiento[]][] {
  const dias: [string, FilaSeguimiento[]][] = [];
  for (const fila of filas) {
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo[0] === fila.fecha_efectiva) ultimo[1].push(fila);
    else dias.push([fila.fecha_efectiva, [fila]]);
  }
  return dias;
}

const GLIFOS: Record<Situacion, EstadoGlifo> = { completada: "hecha", pendiente: "pendiente", atrasada: "atrasada", sin_resolver: "sin-resolver", omitida: "omitida" };
const CLASES: Record<Situacion, string> = {
  completada: "hist--hecha",
  pendiente: "hist--pendiente",
  atrasada: "hist--atrasada",
  sin_resolver: "hist--sin-resolver",
  omitida: "hist--omitida",
};

/**
 * Un renglón: jinete de categoría, glifo del estado en la columna de la casilla (aquí no se
 * marca), hora al margen (con la fecha original tachada si se pospuso), título que abre el
 * detalle en esa fecha (todo el renglón responde), datos y el estado en palabra.
 */
function Renglon({ fila, texto, conResponsable, yoId }: { fila: FilaSeguimiento; texto?: string; conResponsable: boolean; yoId?: number }) {
  const haciaDetalle = useEstadoHaciaDetalle();
  const omitida = fila.situacion === "omitida";
  const clases = ["hist", CLASES[fila.situacion], fila.categoria ? claseColor(fila.categoria.color) : "hist--sin-categoria"].join(" ");
  const titulo = resaltar(fila.titulo, texto);
  return (
    <li className={clases}>
      <span className="hist__jinete" aria-hidden="true" />
      <span className="hist__glifo" aria-hidden="true">
        <Glifo estado={GLIFOS[fila.situacion]} />
      </span>
      <p className="hist__registro">
        {fila.hora ? <time className="hist__hora">{fila.hora}</time> : <span>Sin hora</span>}
        {fila.pospuesta && (
          <s className="tira__antes">
            <span className="solo-lector">fecha original </span>
            {fechaSinAnio(fila.fecha_original)}
          </s>
        )}
      </p>
      <div className="hist__cuerpo">
        {fila.serie_eliminada ? (
          <span className="hist__titulo">{titulo}</span>
        ) : (
          <Link className="hist__titulo" to={rutaDetalle(fila)} state={haciaDetalle}>
            {titulo}
          </Link>
        )}
        {fila.pospuesta && (
          <p className="anotacion">
            <Icono nombre="pospuesta" />
            <span className="anotacion__titulo">
              <strong>Pospuesta</strong> desde{" "}
              <time dateTime={fila.fecha_original}>
                {diaSemanaCorto(fila.fecha_original)} {fechaSinAnio(fila.fecha_original)}
              </time>
            </span>
            {!omitida && fila.motivo && <span>{resaltar(fila.motivo, texto)}</span>}
          </p>
        )}
        {fila.comentario && (
          <p className="tira__comentario">
            <Icono nombre="comentario" chico />
            <span>
              <span className="solo-lector">Comentario: </span>
              {resaltar(fila.comentario, texto)}
            </span>
          </p>
        )}
        {omitida && fila.motivo && (
          <p className="tira__comentario">
            <Icono nombre="omitir" chico />
            <span>
              <span className="solo-lector">Motivo: </span>
              {resaltar(fila.motivo, texto)}
            </span>
          </p>
        )}
        <ul className="tira__datos">
          {/* Con la fecha siempre, aunque sea hoy: el historial no habla de hoy. */}
          {fila.plazo_dias > 1 && <li>{textoVence(fila.vence)}</li>}
          {fila.categoria && (
            <li className="categoria">
              <span className="solo-lector">Categoría: </span>
              {fila.categoria.nombre}
            </li>
          )}
          {fila.cubre_a && <li className="tira__cubre">{textoCubre(fila.cubre_a, fila.cubierta_por_nombre, conResponsable)}</li>}
          {!(fila.cubre_a && cubreDiceQuien(fila.cubierta_por_nombre, conResponsable)) && (conResponsable || !soloQuienMira(fila.a_cargo, yoId)) && (
            <DatoACargo aCargo={fila.a_cargo} texto={conResponsable ? textoACargo(fila.a_cargo, yoId ?? 0) : conQuien(fila.a_cargo, yoId ?? 0)} yoId={yoId} />
          )}
          {fila.serie_eliminada && (
            <li>
              <span className="etiqueta etiqueta--apagada">
                <Icono nombre="eliminar" chico />
                Actividad eliminada
              </span>
            </li>
          )}
        </ul>
      </div>
      <div className="hist__estado">
        <Estado fila={fila} por={fila.situacion === "completada" ? marcadaPorOtra(fila.completada_por, fila.a_cargo, yoId) : null} />
      </div>
    </li>
  );
}

/** El estado en palabra: sello "Hecha hh:mm" (con fecha si fue otro día) y "A tiempo" o "Tarde"; "Pendiente"; "Atrasada" (ámbar); "Sin resolver" (tinta); "Omitida". */
function Estado({ fila, por }: { fila: FilaSeguimiento; por: QuienCompleto | null }) {
  if (fila.situacion === "completada") {
    const otroDia = fila.completada_el !== null && fila.completada_el !== fila.fecha_efectiva;
    const cuando = [otroDia && fila.completada_el ? fechaSinAnio(fila.completada_el) : null, fila.completada_hora].filter(Boolean).join(" ");
    return (
      <>
        <p className="sello">
          <Icono nombre="check" chico />
          Hecha{cuando && <time> {cuando}</time>}
        </p>
        {por && <PorQuien por={por} lector />}
        {fila.a_tiempo === true && <span className="etiqueta">A tiempo</span>}
        {fila.a_tiempo === false && (
          <span className="etiqueta">
            <Icono nombre="atraso" chico />
            Tarde
          </span>
        )}
      </>
    );
  }
  if (fila.situacion === "atrasada") {
    return (
      <span className="marca-atraso">
        <Icono nombre="atraso" chico />
        Atrasada
      </span>
    );
  }
  if (fila.situacion === "sin_resolver") {
    return (
      <span className="marca-sin-resolver">
        <Icono nombre="sinResolver" chico />
        Sin resolver
      </span>
    );
  }
  if (fila.situacion === "omitida") {
    return (
      <p className="sello sello--omitida">
        <Icono nombre="omitir" chico />
        Omitida
      </p>
    );
  }
  return <span className="etiqueta">Pendiente</span>;
}

/** Sin acentos y en minúscula, letra por letra (para encontrar el texto como lo hace la API). */
function plano(letra: string): string {
  return letra.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * El texto con lo encontrado en `<mark>`, sin distinguir mayúsculas ni acentos ("respaldo"
 * marca "RESPALDO" y "respáldo"). Sin texto de búsqueda, el texto tal cual.
 */
export function resaltar(texto: string, busca?: string): ReactNode {
  const aguja = busca ? [...busca.trim()].map(plano).join("") : "";
  if (!aguja) return texto;
  // Cada letra del original con su forma plana; el índice de cada letra plana apunta a su letra original.
  const letras = [...texto];
  let pajar = "";
  const origen: number[] = [];
  letras.forEach((letra, i) => {
    const p = plano(letra);
    pajar += p;
    for (let k = 0; k < p.length; k++) origen.push(i);
  });
  const partes: ReactNode[] = [];
  let desde = 0;
  let pos = pajar.indexOf(aguja);
  while (pos !== -1) {
    const inicio = origen[pos];
    const fin = origen[pos + aguja.length - 1] + 1;
    if (inicio > desde) partes.push(letras.slice(desde, inicio).join(""));
    partes.push(<mark key={pos}>{letras.slice(inicio, fin).join("")}</mark>);
    desde = fin;
    pos = pajar.indexOf(aguja, pos + aguja.length);
  }
  if (partes.length === 0) return texto;
  if (desde < letras.length) partes.push(letras.slice(desde).join(""));
  return partes;
}

/** Sin nada en el periodo, sin filtros: lo dice y, si el periodo es otro, ofrece los últimos 30 días. */
function VacioSinFiltros({ periodo, nada, alVerUltimos30 }: { periodo: string; nada: string; alVerUltimos30?: () => void }) {
  return (
    <div className="vacio seg-vacio">
      <p className="vacio__titulo">No hay actividades en este periodo</p>
      <p className="vacio__texto">
        {capital(periodo)} {nada}.
      </p>
      {alVerUltimos30 && (
        <Boton variante="secundario" onClick={alVerUltimos30}>
          Ver los últimos 30 días
        </Boton>
      )}
    </div>
  );
}

/** Nada pasa los filtros: dice cuáles ("Nada coincide con «inventario» en Compras") y ofrece quitarlos. */
function VacioConFiltros({ filtros, categorias, alQuitar }: { filtros: FiltrosSeguimiento; categorias: CategoriaItem[]; alQuitar(): void }) {
  let titulo = `Nada coincide con ${filtros.texto ? `«${filtros.texto.trim()}»` : "los filtros"}`;
  if (filtros.categoria === "ninguna") titulo += " sin categoría";
  else if (filtros.categoria !== undefined) titulo += ` en ${categorias.find((c) => c.id === filtros.categoria)?.nombre ?? `la categoría n.º ${filtros.categoria}`}`;
  if (filtros.estado) titulo += ` con estado «${nombreEstado(filtros.estado)}»`;
  return (
    <div className="vacio seg-vacio">
      <p className="vacio__titulo">{titulo}</p>
      <p className="vacio__texto">Prueba con otra palabra, otra categoría o un periodo más largo.</p>
      <Boton variante="secundario" onClick={alQuitar}>
        <Icono nombre="quitar" />
        Quitar filtros
      </Boton>
    </div>
  );
}

/** Esqueleto de la lista mientras carga (sin pulso si se pide movimiento reducido). */
function HistorialCargando() {
  const renglon = (
    <div className="esqueleto__renglon">
      <span className="esqueleto__glifo" />
      <span className="esqueleto__barra esqueleto__barra--registro" />
      <div>
        <span className="esqueleto__barra esqueleto__barra--titulo" />
        <span className="esqueleto__barra esqueleto__barra--corta" />
      </div>
    </div>
  );
  return (
    <div className="cal-charola seg-charola" data-testid="seg-charola" aria-busy="true">
      <div className="esqueleto esqueleto--hist" aria-hidden="true">
        <span className="esqueleto__barra esqueleto__barra--fecha" />
        {renglon}
        {renglon}
        {renglon}
      </div>
    </div>
  );
}
