import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { type Volver, volverDe } from "../componentes/volver";
import { type DetalleSerie, fechaDeHoy, type Item, type SerieDetalle } from "../api/actividades";
import type { ErrorApi } from "../api/cliente";
import { rutaEditar } from "../componentes/AccionesFila";
import { Boton } from "../componentes/Boton";
import { ComentarioEvidencia } from "../componentes/ComentarioEvidencia";
import { DialogoOmitir } from "../componentes/DialogoOmitir";
import { DialogoPosponer } from "../componentes/DialogoPosponer";
import { Fallo, Vacio } from "../componentes/EstadoVista";
import { Icono } from "../componentes/Icono";
import { claseCategoria } from "../componentes/Jinete";
import { Nota } from "../componentes/Nota";
import { reglaEnPalabras } from "../componentes/regla";
import { useFoco } from "../componentes/useFoco";
import { duracionTexto, fechaCorta, fechaValida } from "../fechas";
import { useSesion } from "../sesion/ProveedorSesion";
import { DialogoEliminar } from "./detalle/DialogoEliminar";
import { Historial } from "./detalle/Historial";
import { fechaLegible, textoMovida } from "./detalle/fechasEnTexto";
import { SeccionPausas } from "./detalle/SeccionPausas";
import { ID_OCURRENCIA, SinOcurrencia, TarjetaOcurrencia, textoDeCobertura } from "./detalle/TarjetaOcurrencia";
import { useDetalle } from "./detalle/useDetalle";
import { useAvisoDeLlegada } from "./Hoy";
import { useMarcado } from "./useMarcado";
import { claveDe } from "./useVistaHoy";
import { nombreDeEquipo, nombresACargo, soloQuienMira } from "../componentes/aCargo";

const PRIORIDADES: Record<string, string> = { alta: "Alta", media: "Media", baja: "Baja" };

/** El cuadro abierto sobre la ocurrencia o la serie. */
type Cuadro = "posponer" | "omitir" | "eliminar" | null;

/**
 * Quién cubre una próxima fecha, con la regla de la ocurrencia (`textoDeCobertura`): "La cubre
 * Ana" para los demás y "Cubre a Diego" para la suplente. `null` si nadie la cubre o si la API no
 * sabe de quién es (`cubre_a` nulo: la cuenta de la titular ya no existe).
 */
function coberturaDeProxima(detalle: DetalleSerie, original: string): string | null {
  const cubierta = detalle.proximas_cubiertas.find((c) => c.original === original);
  if (!cubierta?.cubre_a) return null;
  return textoDeCobertura(cubierta.cubre_a, cubierta.cubierta_por_nombre, cubierta.cubierta_por_mi);
}

/**
 * `/actividad/:id[?fecha=]`: los datos de la actividad, la ocurrencia de `fecha` con sus
 * subtareas y acciones, la descripción, las próximas fechas, el historial y las pausas. Lo que
 * se puede hacer depende de `permisos`; una serie eliminada no ofrece acciones (salvo, a la
 * administración, borrarla definitivamente).
 */
export function DetalleActividad() {
  const { id } = useParams();
  const [parametros] = useSearchParams();
  const serieId = Number(id);
  const fecha = parametros.get("fecha");
  const lista = useDetalle(serieId, fecha);
  const { carga, cargar } = lista;
  const aviso = useAvisoDeLlegada(carga.estado === "error");

  if (carga.estado === "cargando") return <DetalleCargando />;
  if (carga.estado === "error") return <DetalleFallo error={carga.error} alReintentar={() => void cargar(false)} />;
  return <Detalle detalle={carga.detalle} fecha={fecha} aviso={aviso} lista={lista} />;
}

interface PropsDetalle {
  detalle: DetalleSerie;
  fecha: string | null;
  aviso: string | null;
  lista: Pick<ReturnType<typeof useDetalle>, "cargar" | "fijarOcurrencia" | "ocurrenciaDelServidor" | "generacion" | "vigente">;
}

function Detalle({ detalle, fecha, aviso, lista }: PropsDetalle) {
  // A donde se estaba (calendario, seguimiento…, con su vista y filtros), o a Hoy.
  const ubicacion = useLocation();
  const volver = volverDe(ubicacion.state);
  const { cargar, fijarOcurrencia, ocurrenciaDelServidor, generacion, vigente } = lista;
  const { serie, permisos, ocurrencia } = detalle;
  const { yo } = useSesion();
  const navegar = useNavigate();
  const fechaHoy = fechaDeHoy();
  const [cuadro, setCuadro] = useState<Cuadro>(null);
  const { refs, enfocar } = useFoco<string>();
  const enVuelo = useRef(new Set<string>());
  const eliminada = serie.eliminada;
  const editable = permisos.editar && !eliminada;

  const recargar = useCallback(() => void cargar(true), [cargar]);
  // Tras un cambio guardado de la ocurrencia, el historial y las próximas fechas también
  // cambian: se piden de nuevo, sin pisar la ocurrencia si ya tiene otro cambio en vuelo.
  const recargarResto = useCallback(() => void cargar({ silencioso: true, conservarOcurrencia: () => enVuelo.current.size > 0 }), [cargar]);

  // La "lista" de useMarcado es aquí una sola ocurrencia: la del detalle. `useDetalle` descarta
  // lo que no sea de la ocurrencia en pantalla y lo que llegue de una carga anterior.
  const modificar = useCallback(
    (clave: string, item: Item, origen: "local" | "servidor") => {
      fijarOcurrencia(clave, item, origen === "servidor");
      if (origen === "servidor") recargarResto();
    },
    [fijarOcurrencia, recargarResto],
  );
  const colocar = useCallback(
    (clave: string, item: Item) => {
      fijarOcurrencia(clave, item, true);
      recargarResto();
    },
    [fijarOcurrencia, recargarResto],
  );
  const ocupada = useCallback((clave: string) => enVuelo.current.has(clave), []);
  const empezar = useCallback((clave: string) => void enVuelo.current.add(clave), []);
  const terminar = useCallback((clave: string) => void enVuelo.current.delete(clave), []);
  const enfocarSiLibre = useCallback(
    (clave: string) => {
      const activo = document.activeElement;
      const formulario = document.getElementById(`${ID_OCURRENCIA}-comentario`)?.closest("form");
      if (!activo || activo === document.body || formulario?.contains(activo)) enfocar(clave);
    },
    [enfocar],
  );
  const marcado = useMarcado({ modificar, colocar, generacion, vigente, delServidor: ocurrenciaDelServidor, ocupada, empezar, terminar, recargar, enfocar, enfocarSiLibre });
  const { anunciar } = marcado;

  useEffect(() => {
    if (aviso) anunciar(aviso);
  }, [aviso, anunciar]);

  const puedeResolver = Boolean(ocurrencia && permisos.resolver && ocurrencia.puede_resolver && !eliminada);
  const clave = ocurrencia ? claveDe(ocurrencia) : "";
  const comentario = marcado.comentarios[clave];

  // Se llega desde "Agregar comentario" del calendario: la caja se abre sola, una vez.
  const pideComentar = (ubicacion.state as { comentar?: boolean } | null)?.comentar === true;
  const { abrirComentario } = marcado;
  useEffect(() => {
    if (!pideComentar || !puedeResolver) return;
    abrirComentario(clave);
    const { comentar: _comentar, ...resto } = ubicacion.state as Record<string, unknown>;
    navegar(`${ubicacion.pathname}${ubicacion.search}`, { replace: true, state: resto });
  }, [pideComentar, puedeResolver, clave]);
  const comentarioAbierto = ocurrencia && comentario && (comentario.modo === "comentar" || ocurrencia.situacion === "completada");
  const etiqueta = serie.titulo;

  return (
    <>
      <EnlaceVolver volver={volver} />
      {/* La única región viva de la pantalla: cambios, errores y avisos. */}
      <p className="solo-lector" role="status">
        {marcado.anuncio}
      </p>
      {aviso && <Nota>{aviso}</Nota>}
      <article>
        <Cabeza serie={serie} subtareas={detalle.subtareas.length}>
          {/* "Desde" se propone en el día en que toca la fecha que se ve; `state.fecha`, la original, es a la que se vuelve. */}
          {editable && (
            <Link className="boton boton--texto" to={ocurrencia ? rutaEditar(ocurrencia) : `/actividad/${serie.id}/editar`} state={{ fecha: fecha ?? undefined, volver }}>
              <Icono nombre="editar" />
              Editar
            </Link>
          )}
        </Cabeza>

        {ocurrencia && (
          <TarjetaOcurrencia
            item={ocurrencia}
            fechaHoy={fechaHoy}
            puedeResolver={puedeResolver}
            guardando={Boolean(marcado.guardando[clave])}
            mensaje={marcado.mensajes[clave]}
            refFoco={refs(clave)}
            alAlternar={(marcar) => {
              void marcado.alternar(ocurrencia, marcar, ocurrencia.vence < fechaHoy ? "sin_resolver" : "pendiente", etiqueta).then(() => enfocar(clave));
              // El botón cambia al instante (Marcar ↔ Reabrir): el foco pasa al nuevo.
              enfocar(clave);
            }}
            alReabrir={() => void marcado.reabrirOmitida(ocurrencia, fechaHoy, etiqueta, "sin_resolver")}
            alMarcarSubtarea={(subtarea, hecha) => void marcado.alternarSubtarea(ocurrencia, subtarea, hecha, etiqueta)}
            alPosponer={() => setCuadro("posponer")}
            alOmitir={() => setCuadro("omitir")}
            alComentar={() => marcado.abrirComentario(clave)}
          >
            {comentarioAbierto && (
              <ComentarioEvidencia
                id={ID_OCURRENCIA}
                modo={comentario.modo}
                inicial={ocurrencia.comentario ?? ""}
                guardando={comentario.guardando}
                alCambiarSucio={(sucio) => marcado.marcarSucio(clave, sucio)}
                alGuardar={(texto) => void marcado.guardarComentario(ocurrencia, texto, etiqueta, comentario.modo)}
                alOmitir={() => marcado.cerrarComentario(clave)}
              />
            )}
          </TarjetaOcurrencia>
        )}
        {/* Con `?fecha=` y nada ese día (p. ej. recién pausada): el detalle sigue, con una nota en su lugar. */}
        {!ocurrencia && fecha && fechaValida(fecha) && <SinOcurrencia fecha={fecha} fechaHoy={fechaHoy} />}

        {/* La ficha va después de la fecha: en celular, lo principal (marcarla) queda arriba. */}
        <FichaDatos serie={serie} personasDelEquipo={detalle.personas_del_equipo ?? null} yoId={yo?.id} />

        {serie.descripcion && (
          <section className="detalle__seccion" aria-labelledby="detalle-descripcion">
            <h2 className="detalle__subtitulo" id="detalle-descripcion">
              Descripción
            </h2>
            <p className="descripcion">{serie.descripcion}</p>
          </section>
        )}

        {/* De una sola vez y sin nada por venir, la sección no dice nada. */}
        {(detalle.proximas.length > 0 || eliminada || serie.regla_tipo !== "unica") && (
          <section className="detalle__seccion" aria-labelledby="detalle-proximas">
            <h2 className="detalle__subtitulo" id="detalle-proximas">
              Próximas fechas
            </h2>
            {detalle.proximas.length === 0 ? (
              <p className="detalle__nota">{eliminada ? "Está eliminada: ya no tiene fechas próximas." : "No tiene fechas próximas."}</p>
            ) : (
              <ul className="previa__lista" aria-labelledby="detalle-proximas">
                {/* Cada una se abre con su fecha original y se muestra en el día en que toca. */}
                {detalle.proximas_detalle.map((proxima) => {
                  const movida = textoMovida({ fecha_original: proxima.original, fecha_efectiva: proxima.fecha, pospuesta: false, movida_por: proxima.movida_por });
                  const cubierta = coberturaDeProxima(detalle, proxima.original);
                  // Movida: su porqué (y quién la cubre) va en otro renglón, dentro del mismo enlace.
                  const nota = movida && [movida, cubierta].filter(Boolean).join(" · ");
                  return (
                    <li key={proxima.original} className={movida ? "previa__aparte" : undefined}>
                      <Link className={nota ? "detalle__fecha detalle__fecha--movida" : "detalle__fecha"} to={`/actividad/${serie.id}?fecha=${proxima.original}`} state={{ volver }}>
                        <time dateTime={proxima.fecha}>{fechaLegible(proxima.fecha, fechaHoy)}</time>
                        {nota && <span className="detalle__nota-fecha">{nota}</span>}
                      </Link>
                      {!nota && cubierta && ` · ${cubierta}`}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        <Historial historial={detalle.historial} serieId={serie.id} fechaHoy={fechaHoy} volver={volver} />

        <SeccionPausas serieId={serie.id} pausas={detalle.pausas} fechaHoy={fechaHoy} editable={editable} anunciar={anunciar} alCambiar={recargarResto} />

        {(editable || (eliminada && permisos.borrar_definitivo)) && (
          <div className="detalle__acciones">
            <Boton variante="secundario" className="boton--apartado" onClick={() => setCuadro("eliminar")}>
              <Icono nombre="eliminar" />
              {eliminada ? "Borrar definitivamente" : "Eliminar"}
            </Boton>
          </div>
        )}
      </article>

      {cuadro === "posponer" && ocurrencia && (
        <DialogoPosponer
          item={ocurrencia}
          fechaHoy={fechaHoy}
          filaGuardando={Boolean(marcado.guardando[clave])}
          alCerrar={() => setCuadro(null)}
          alPosponer={(nueva, motivo) => marcado.posponer(ocurrencia, nueva, motivo, etiqueta)}
        />
      )}
      {cuadro === "omitir" && ocurrencia && (
        <DialogoOmitir item={ocurrencia} filaGuardando={Boolean(marcado.guardando[clave])} alCerrar={() => setCuadro(null)} alOmitir={(motivo) => marcado.omitir(ocurrencia, motivo, etiqueta)} />
      )}
      {cuadro === "eliminar" && (
        <DialogoEliminar
          serieId={serie.id}
          titulo={serie.titulo}
          conHistorial={detalle.historial.length > 0}
          puedeBorrarHistorial={permisos.borrar_definitivo}
          soloDefinitivo={eliminada}
          alCerrar={() => setCuadro(null)}
          alEliminar={() => navegar(volver.a, { state: { aviso: "Actividad eliminada" } })}
        />
      )}
    </>
  );
}

/**
 * "A cargo de" en la ficha de datos (docs/maqueta/varios-responsables, detalle y detalle-equipo):
 * los nombres completos ("Ana Ruiz (tú), Iván Soto y Luis Mora") o "Todo el equipo", con el
 * equipo de la serie (lo manda la API, así lo ve también un miembro), y bajo ellos qué quiere
 * decir compartirla. Lo que lleva solo quien mira no dice el equipo: es lo suyo de siempre.
 */
function ACargoEnFicha({ serie, personasDelEquipo, yoId }: { serie: SerieDetalle; personasDelEquipo: number | null; yoId?: number }) {
  const a = serie.a_cargo;
  const nombreEquipo = a.tipo === "equipo" ? a.equipo.nombre : soloQuienMira(a, yoId) ? null : serie.equipo_nombre;
  const quien = a.tipo === "equipo" ? "Todo el equipo" : nombresACargo(a, yoId);
  let nota: string | null = null;
  if (a.tipo === "equipo") {
    nota =
      personasDelEquipo === null || personasDelEquipo < 1
        ? "La ve cada día quien esté en el equipo. Cualquiera la marca y queda hecha para todo el equipo."
        : `Quien esté en el equipo cada día; ${personasDelEquipo === 1 ? "hoy es 1 persona" : `hoy son ${personasDelEquipo} personas`}. Cualquiera la marca y queda hecha para todo el equipo.`;
  } else if (a.personas.length > 1) {
    nota = `Cualquiera de las ${a.personas.length} personas la marca y queda hecha para todas.`;
  }
  return (
    <>
      {nombreEquipo ? `${quien} · ${nombreDeEquipo(nombreEquipo)}` : quien}
      {nota && <span className="ficha-datos__nota">{nota}</span>}
    </>
  );
}

/** El "Volver" a donde se estaba. */
function EnlaceVolver({ volver }: { volver: Volver }) {
  return (
    <Link className="volver" to={volver.a}>
      <Icono nombre="izquierda" />
      {volver.texto}
    </Link>
  );
}

/** Marbete de categoría, título (con "Editar" al lado), prioridad y subtareas. */
function Cabeza({ serie, subtareas, children }: { serie: SerieDetalle; subtareas: number; children?: ReactNode }) {
  return (
    <header className="detalle__cabeza">
      {serie.categoria && (
        <p className={`marbete ${claseCategoria(serie.categoria)}`}>
          <span className="solo-lector">Categoría: </span>
          {serie.categoria.nombre}
        </p>
      )}
      <div className="detalle__titulo-fila">
        <h1 className="detalle__titulo">{serie.titulo}</h1>
        {children}
      </div>
      <ul className="tira__datos">
        {serie.eliminada && (
          <li>
            <span className="etiqueta etiqueta--apagada">Eliminada</span>
          </li>
        )}
        <li className={`prioridad prioridad--${serie.prioridad}`}>
          <span className="prioridad__barras" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="solo-lector">Prioridad: </span>
          {PRIORIDADES[serie.prioridad] ?? serie.prioridad}
        </li>
        {subtareas > 0 && (
          <li>
            <Icono nombre="subtareas" chico />
            <span>
              <span className="solo-lector">Subtareas: </span>
              {subtareas === 1 ? "1 subtarea" : `${subtareas} subtareas`}
            </span>
          </li>
        )}
      </ul>
    </header>
  );
}

/** La ficha de datos: cada cuánto, quién, desde cuándo y qué pasa si se atrasa. */
function FichaDatos({ serie, personasDelEquipo, yoId }: { serie: SerieDetalle; personasDelEquipo: number | null; yoId?: number }) {
  const unica = serie.regla_tipo === "unica";
  return (
      <dl className="ficha-datos detalle__ficha">
        <dt>Se repite</dt>
        <dd>
          {reglaEnPalabras(serie)}
          {serie.hora && (
            <>
              , a las <span className="registro">{serie.hora}</span>
              {serie.duracion_min !== null && (
                <>
                  {" "}
                  durante <span className="registro">{duracionTexto(serie.duracion_min)}</span>
                </>
              )}
            </>
          )}
        </dd>
        <dt>A cargo de</dt>
        <dd>
          <ACargoEnFicha serie={serie} personasDelEquipo={personasDelEquipo} yoId={yoId} />
        </dd>
        {serie.asignada && (
          <>
            <dt>Asignada por</dt>
            <dd>{serie.creador_id === yoId ? `${serie.creador_nombre} (tú)` : serie.creador_nombre}</dd>
          </>
        )}
        {!unica && (
          <>
            <dt>Desde</dt>
            <dd>
              <time className="registro" dateTime={serie.fecha_inicio}>
                {fechaCorta(serie.fecha_inicio)}
              </time>
              {serie.fecha_fin ? (
                <>
                  {" "}
                  al{" "}
                  <time className="registro" dateTime={serie.fecha_fin}>
                    {fechaCorta(serie.fecha_fin)}
                  </time>
                </>
              ) : (
                ", sin fecha de fin"
              )}
            </dd>
          </>
        )}
        <dt>Si se atrasa</dt>
        <dd>{serie.arrastrar ? "Sigue en Hoy hasta resolverla" : "Deja de aparecer al pasar su día"}</dd>
      </dl>
  );
}

function DetalleCargando() {
  const volver = volverDe(useLocation().state);
  return (
    <>
      <EnlaceVolver volver={volver} />
      <p className="solo-lector" role="status">
        Cargando la actividad…
      </p>
      <div className="detalle__cabeza esqueleto" aria-hidden="true">
        <span className="esqueleto__barra esqueleto__barra--titulo" />
        <span className="esqueleto__barra esqueleto__barra--corta" />
      </div>
      <div className="separador esqueleto" aria-hidden="true">
        <div className="separador__cabeza">
          <span className="separador__pestana">
            <span className="esqueleto__barra esqueleto__barra--registro" />
          </span>
        </div>
        <div className="charola ocurrencia">
          <span className="esqueleto__barra esqueleto__barra--corta" />
          <span className="esqueleto__barra esqueleto__barra--titulo" />
        </div>
      </div>
    </>
  );
}

/** 404: no existe o no se alcanza. Otro fallo: el motivo y "Reintentar". */
function DetalleFallo({ error, alReintentar }: { error: ErrorApi; alReintentar(): void }) {
  const volver = volverDe(useLocation().state);
  if (error.estado === 404) return <NoEncontrada />;
  return (
    <>
      <EnlaceVolver volver={volver} />
      <Fallo titulo="No se pudo cargar la actividad." error={error} alReintentar={alReintentar} />
    </>
  );
}

/** La actividad no existe o quien mira no la alcanza (la API responde igual: 404). */
export function NoEncontrada() {
  const volver = volverDe(useLocation().state);
  return (
    <Vacio
      nivel={1}
      titulo="No se encontró la actividad"
      texto="Puede que se haya eliminado o que no tengas acceso a ella."
      accion={
        <Link className="boton boton--secundario" to={volver.a}>
          <Icono nombre="izquierda" />
          {volver.texto}
        </Link>
      }
    />
  );
}
