import { type ComponentType, useCallback, useEffect, useRef, useState } from "react";
import { Link, useBlocker, useNavigate, useSearchParams } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { fechaDeHoy, type Item } from "../api/actividades";
import { useAvisoAccion } from "../componentes/AvisoAccion";
import { ComentarioEvidencia } from "../componentes/ComentarioEvidencia";
import { DialogoDescartar } from "../componentes/DialogoDescartar";
import { DialogoOmitir } from "../componentes/DialogoOmitir";
import { DialogoPosponer } from "../componentes/DialogoPosponer";
import { Fallo } from "../componentes/EstadoVista";
import { FilaActividad, registroTexto } from "../componentes/FilaActividad";
import { rutaDetalle } from "../componentes/AccionesFila";
import { Icono } from "../componentes/Icono";
import { useCelular } from "../componentes/useCelular";
import { useFoco } from "../componentes/useFoco";
import { useEstadoHaciaDetalle } from "../componentes/volver";
import { fechaValida } from "../fechas";
import { useSesion } from "../sesion/ProveedorSesion";
import { mover, rangoDe, tituloPeriodo, type Vista, VISTAS } from "./calendario/rango";
import { resumenDeActividades } from "./calendario/resumen";
import { useCalendario } from "./calendario/useCalendario";
import { MarcaFestivo } from "./calendario/MarcaFestivo";
import { useDiasAusente } from "./calendario/useDiasAusente";
import { type CasillaCompacta, enTiras, type PropsVista, VistaDia } from "./calendario/VistaDia";
import { VistaMes } from "./calendario/VistaMes";
import { VistaSemana } from "./calendario/VistaSemana";
import { fechaLegible } from "./detalle/fechasEnTexto";
import { useAvisoDeLlegada } from "./Hoy";
import { cierraElCuadro, useMarcado } from "./useMarcado";
import { claveDe } from "./useVistaHoy";
import { Alerta } from "../componentes/Alerta";

/** El foco del título del periodo (cuando la fila que lo tenía se fue del periodo). */
const ENCABEZADO = "encabezado";
/** El título de la lista del día elegido en el Mes (`VistaMes`). */
const ID_LISTA_MES = "mes-lista";

const NOMBRES: Record<Vista, string> = { dia: "Día", semana: "Semana", mes: "Mes" };

/**
 * El contenido de cada vista: recibe las actividades, el rango, la fecha y cómo pintar y marcar
 * una actividad.
 */
const CONTENIDO: Record<Vista, ComponentType<PropsVista>> = { dia: VistaDia, semana: VistaSemana, mes: VistaMes };

/** El cuadro abierto: posponer u omitir una actividad. */
type Cuadro = { tipo: "posponer" | "omitir"; item: Item; etiqueta: string } | null;

/** `?vista=dia|semana|mes&fecha=YYYY-MM-DD`: sin vista, Día; sin fecha (o inválida), hoy. */
function leerUrl(parametros: URLSearchParams): { vista: Vista; fecha: string } {
  const vista = VISTAS.find((v) => v === parametros.get("vista")) ?? "dia";
  const fecha = parametros.get("fecha");
  return { vista, fecha: fecha && fechaValida(fecha) ? fecha : fechaDeHoy() };
}

/** La ruta del calendario en esa vista y fecha (cambiarla agrega una entrada al historial). */
const rutaCalendario = (vista: Vista, fecha: string) => `/calendario?vista=${vista}&fecha=${fecha}`;

/**
 * `/calendario`: el periodo en palabras, Anterior / Hoy / Siguiente, las pestañas Día, Semana y
 * Mes, y el contenido de la vista. El estado vive en la URL (el botón Atrás vuelve a la vista
 * anterior). Se marca como en Hoy, con el alcance elegido.
 */
export function Calendario() {
  const [parametros] = useSearchParams();
  const { vista, fecha } = leerUrl(parametros);
  const { alcance, esPropio } = useAlcance();
  const { yo } = useSesion();
  const cal = useCalendario(vista, fecha);
  const ausente = useDiasAusente();
  const { refs, enfocar } = useFoco<string>();
  const [cuadro, setCuadro] = useState<Cuadro>(null);
  const hoy = cal.hoy ?? fechaDeHoy();
  const { recargar } = cal;
  const celular = useCelular();
  const navegar = useNavigate();
  const haciaDetalle = useEstadoHaciaDetalle();
  const { aviso, mostrar: mostrarAviso, cerrar: cerrarAviso } = useAvisoAccion();
  // Se llega con un aviso (p. ej. "Actividad eliminada" desde el detalle).
  const llegada = useAvisoDeLlegada(cal.estado === "error", null);
  useEffect(() => {
    if (llegada) mostrarAviso(llegada);
  }, [llegada, mostrarAviso]);
  const enfocarSiLibre = useCallback(
    (clave: string) => {
      const activo = document.activeElement;
      const formulario = document.getElementById(`cal-${clave}-comentario`)?.closest("form");
      if (!activo || activo === document.body || formulario?.contains(activo)) enfocar(clave);
    },
    [enfocar],
  );
  const recargarEnSilencio = useCallback(() => void recargar(true), [recargar]);
  const marcado = useMarcado({ ...cal, recargar: recargarEnSilencio, enfocar, enfocarSiLibre });
  const { comentarios, descartarComentario, limpiarMensajes, anunciar } = marcado;

  // Otro periodo u otro alcance: lo abierto (cuadro, comentarios) y los avisos eran de la vista anterior.
  const claveConsulta = `${cal.desde}|${cal.hasta}|${JSON.stringify(alcance)}`;
  const consultaAnterior = useRef(claveConsulta);
  useEffect(() => {
    // El aviso de la acción era de la consulta anterior (el de llegada, al montar, se queda).
    if (consultaAnterior.current !== claveConsulta) cerrarAviso();
    consultaAnterior.current = claveConsulta;
    setCuadro(null);
    Object.keys(comentarios).forEach(descartarComentario);
    limpiarMensajes();
    // El último anuncio era de la vista anterior: al terminar de cargar no se vuelve a leer.
    anunciar("");
    // Solo al cambiar de consulta.
  }, [claveConsulta]);

  // Un comentario abierto se cierra si su fila desapareció o ya no lo admite.
  useEffect(() => {
    const filas = new Map(cal.items.map((i) => [claveDe(i), i]));
    Object.entries(comentarios).forEach(([clave, { modo }]) => {
      const fila = filas.get(clave);
      const admite = modo === "evidencia" ? fila?.situacion === "completada" : fila?.puede_resolver === true;
      if (!admite) descartarComentario(clave);
    });
  }, [cal.items, comentarios, descartarComentario]);

  // Cambiar de día, vista o pantalla con un comentario a medio escribir: se pregunta antes.
  const sinGuardar = Object.values(comentarios).some((c) => c.sucio);
  const bloqueo = useBlocker(({ currentLocation: a, nextLocation: b }) => sinGuardar && (a.pathname !== b.pathname || a.search !== b.search));

  const guardando = (item: Item) => Boolean(marcado.guardando[claveDe(item)]);
  // Reabrir algo ya vencido (`vence`, no su fecha: dentro del plazo sigue pendiente): no se sabe
  // si cae en la racha actual de su serie. Se supone "sin resolver" (en tinta) y la recarga que
  // sigue al PUT pone el ámbar solo donde toca.
  const situacionAbierta = (item: Item): Item["situacion"] => (item.vence < hoy ? "sin_resolver" : "pendiente");

  const fila = (item: Item) => {
    const clave = claveDe(item);
    const comentario = comentarios[clave];
    const abierto = comentario && (comentario.modo === "comentar" || item.situacion === "completada");
    const etiqueta = `${item.titulo}, ${registroTexto(item, false, hoy)}`;
    return (
      <FilaActividad
        key={clave}
        id={`cal-${clave}`}
        item={item}
        atrasada={false}
        marcaAtraso
        // Como en la maqueta (H1): la atrasada lleva además la casilla ámbar, en el Día y en el Mes.
        casillaAtraso
        fechaHoy={hoy}
        guardando={guardando(item)}
        mensaje={marcado.mensajes[clave]}
        refFoco={refs(clave)}
        conResponsable={!esPropio}
        yoId={yo?.id}
        alAlternar={(marcar) => void marcado.alternar(item, marcar, situacionAbierta(item), etiqueta)}
        alReabrir={() => void marcado.reabrirOmitida(item, hoy, etiqueta, "sin_resolver")}
        alMarcarSubtarea={(id, hecha) => void marcado.alternarSubtarea(item, id, hecha, etiqueta)}
        alComentar={() => marcado.abrirComentario(clave)}
        alPosponer={() => setCuadro({ tipo: "posponer", item, etiqueta })}
        alOmitir={() => setCuadro({ tipo: "omitir", item, etiqueta })}
        alDeshacerPosponer={() => void marcado.deshacerPosponer(item, etiqueta)}
      >
        {abierto && (
          <ComentarioEvidencia
            id={`cal-${clave}`}
            modo={comentario.modo}
            inicial={item.comentario ?? ""}
            guardando={comentario.guardando}
            alCambiarSucio={(sucio) => marcado.marcarSucio(clave, sucio)}
            alGuardar={(texto) => void marcado.guardarComentario(item, texto, etiqueta, comentario.modo)}
            alOmitir={() => marcado.cerrarComentario(clave)}
          />
        )}
      </FilaActividad>
    );
  };

  /**
   * Marcar desde un bloque: no hay dónde escribir el comentario de evidencia, así que el aviso
   * ofrece abrirlo en el detalle.
   */
  const marcarBloque = (item: Item, marcar: boolean) => {
    cerrarAviso();
    const alGuardarse = () => {
      anunciar(""); // Lo dice el aviso.
      mostrarAviso(`«${item.titulo}» marcada como hecha.`, [
        { texto: "Agregar comentario", alActivar: () => navegar(rutaDetalle(item), { state: { ...haciaDetalle, comentar: true } }) },
      ]);
    };
    void marcado.alternar(item, marcar, situacionAbierta(item), `${item.titulo}, ${item.hora ?? "sin hora"}`, false, marcar ? alGuardarse : undefined);
  };

  const casilla: CasillaCompacta = {
    guardando,
    refFoco: (item) => refs(claveDe(item)),
    alAlternar: marcarBloque,
  };

  /** Tras posponer: a dónde se fue, con "Deshacer" y "Ver". */
  const avisarPospuesta = (respuesta: Item, etiqueta: string) => {
    const nueva = respuesta.fecha_efectiva;
    // El botón usado desaparece con el aviso: el foco pasa al título.
    const alTerminar = () => {
      cerrarAviso();
      enfocar(ENCABEZADO);
    };
    let enCurso = false;
    const deshacer = async () => {
      if (enCurso) return;
      enCurso = true;
      const error = await marcado.deshacerPosponer(respuesta, etiqueta);
      enCurso = false;
      // Si falló y se puede reintentar, el aviso se queda.
      if (!error || cierraElCuadro(error)) alTerminar();
    };
    mostrarAviso(`«${respuesta.titulo}» pospuesta al ${fechaLegible(nueva, hoy)}.`, [
      { texto: "Deshacer", alActivar: () => void deshacer() },
      {
        texto: "Ver",
        alActivar: () => {
          alTerminar();
          navegar(rutaCalendario(vista, nueva));
        },
      },
    ]);
  };

  // Los avisos de fallo de lo que no tiene tira propia en la vista (bloques, o lo que ya no
  // está) se ven arriba, con su título; los de las tiras ("Sin hora" del Día, la lista del día
  // elegido en el Mes), junto a ellas.
  const tiras = vista === "dia" ? cal.items.filter((i) => !i.hora || enTiras(cal.items, celular)) : vista === "mes" ? cal.items.filter((i) => i.fecha_efectiva === fecha) : [];
  const conTira = new Set(tiras.map(claveDe));
  const titulos = new Map(cal.items.map((i) => [claveDe(i), i.titulo]));
  const sueltos = Object.entries(marcado.mensajes).filter(([clave]) => !conTira.has(clave));

  // El cuadro trabaja con la actividad tal como está ahora en pantalla (su versión al día).
  const enPantalla = cuadro && cal.items.find((i) => claveDe(i) === claveDe(cuadro.item));
  const cerrarCuadro = () => setCuadro(null);
  const Contenido = CONTENIDO[vista];

  return (
    <>
      <Cabeza
        vista={vista}
        fecha={fecha}
        hoy={hoy}
        items={cal.estado === "lista" && vista !== "mes" ? cal.items : null}
        cargando={cal.estado === "cargando" && vista !== "mes"}
        ausente={vista === "dia" && (ausente?.has(fecha) ?? false)}
        festivo={vista === "dia" && cal.estado === "lista" ? cal.festivos.get(fecha) : undefined}
        refTitulo={refs(ENCABEZADO)}
      />
      {/* La única región viva de la pantalla: carga, cambios de estado, errores y avisos. */}
      <p className="solo-lector" role="status">
        {cal.estado === "cargando" ? "Cargando el calendario…" : marcado.anuncio}
      </p>
      {sueltos.map(([clave, texto]) => (
        <Alerta
          key={clave}
          id={`cal-alerta-${clave}`}
          suelta
          clase="cal-alerta"
          titulo={titulos.has(clave) ? `${titulos.get(clave)}: ${texto}` : texto}
          cerrar={{ nombre: "Cerrar el aviso de fallo", alCerrar: limpiarMensajes }}
        />
      ))}
      <nav className="pestanas" aria-label="Vista del calendario">
        {VISTAS.map((v) => (
          <Link key={v} className="pestanas__pestana" to={rutaCalendario(v, fecha)} aria-current={v === vista ? "page" : undefined}>
            {NOMBRES[v]}
          </Link>
        ))}
      </nav>
      {cal.estado === "cargando" && <CalendarioCargando vista={vista} />}
      {cal.estado === "error" && cal.error && <Fallo titulo="No se pudo cargar el calendario." error={cal.error} alReintentar={() => void recargar(false)} />}
      {cal.estado === "lista" && <Contenido items={cal.items} desde={cal.desde} hasta={cal.hasta} fecha={fecha} hoy={hoy} fila={fila} casilla={casilla} conResponsable={!esPropio} yoId={yo?.id} ausente={ausente} festivos={cal.festivos} para={alcance.tipo === "persona" ? alcance.id : undefined} />}
      {cuadro && enPantalla && cuadro.tipo === "posponer" && (
        <DialogoPosponer
          item={enPantalla}
          fechaHoy={hoy}
          filaGuardando={guardando(enPantalla)}
          alCerrar={cerrarCuadro}
          alPosponer={async (nueva, motivo) => {
            const error = await marcado.posponer(enPantalla, nueva, motivo, cuadro.etiqueta, (respuesta) => avisarPospuesta(respuesta, cuadro.etiqueta));
            // La actividad se va del periodo: el foco, que estaba en ella, pasa al título.
            if (!error && (nueva < cal.desde || nueva > cal.hasta)) enfocar(ENCABEZADO);
            // En el Mes, a otro día del periodo: sale de la lista del día elegido y el foco pasa al título de esa lista.
            else if (!error && vista === "mes" && nueva !== fecha) document.getElementById(ID_LISTA_MES)?.focus();
            return error;
          }}
        />
      )}
      {bloqueo.state === "blocked" && (
        <DialogoDescartar
          titulo="¿Descartar el comentario?"
          texto="Lo que escribiste no se ha guardado."
          quedarse="Seguir escribiendo"
          descartar="Descartar"
          alQuedarse={() => bloqueo.reset()}
          alDescartar={() => {
            Object.keys(comentarios).forEach(descartarComentario);
            bloqueo.proceed();
          }}
        />
      )}
      {cuadro && enPantalla && cuadro.tipo === "omitir" && (
        <DialogoOmitir item={enPantalla} filaGuardando={guardando(enPantalla)} alCerrar={cerrarCuadro} alOmitir={(motivo) => marcado.omitir(enPantalla, motivo, cuadro.etiqueta)} />
      )}
      {/* Flota al pie, como en Hoy: se ve aunque se haya desplazado. Siempre montado: así se anuncia. */}
      <div className="aviso-flotante">{aviso}</div>
    </>
  );
}

interface PropsCabeza {
  vista: Vista;
  fecha: string;
  hoy: string;
  items: Item[] | null;
  /** El resumen aún no se sabe: se guarda su renglón para que la página no salte. */
  cargando: boolean;
  /** Vista de Día y la persona está ausente ese día. */
  ausente: boolean;
  /** Vista de Día: el nombre del festivo de ese día. */
  festivo?: string;
  refTitulo(e: HTMLElement | null): void;
}

/**
 * El periodo en palabras (con su resumen en el Día y la Semana; el Mes lo dice por día) y Anterior,
 * Hoy y Siguiente. El título abre el selector de fecha del sistema. Anterior, Siguiente y la fecha
 * elegida reemplazan la entrada del historial: "Atrás" no recorre cada día visitado.
 */
function Cabeza({ vista, fecha, hoy, items, cargando, ausente, festivo, refTitulo }: PropsCabeza) {
  const resumen = [vista === "dia" && fecha === hoy && "Hoy", items && items.length > 0 && resumenDeActividades(items)].filter(Boolean).join(" · ");
  const nombre = NOMBRES[vista];
  const navegar = useNavigate();
  const entrada = useRef<HTMLInputElement>(null);
  const { desde, hasta } = rangoDe(vista, fecha);
  const conHoy = vista === "mes" ? fecha.slice(0, 7) === hoy.slice(0, 7) : desde <= hoy && hoy <= hasta;
  const elegirFecha = () => {
    try {
      entrada.current?.showPicker();
    } catch {
      // Sin selector que abrir: el campo, que se ve al tener el foco.
      entrada.current?.focus();
    }
  };
  return (
    <header className="cal-cabeza">
      <div className="cal-cabeza__titulo">
        <h1 ref={refTitulo} tabIndex={-1}>
          <button type="button" className="cal-cabeza__fecha" title="Ir a otra fecha" onClick={elegirFecha}>
            {tituloPeriodo(vista, fecha)}
            <Icono nombre="abajo" />
          </button>
        </h1>
        <input
          ref={entrada}
          className="cal-cabeza__entrada campo__control"
          type="date"
          aria-label="Ir a una fecha"
          tabIndex={-1}
          value={fecha}
          onChange={(e) => {
            // Al teclear el año llegan fechas a medias ("0002-…"): no se navega a ellas.
            const elegida = e.target.value;
            if (fechaValida(elegida) && elegida >= "2000-01-01") navegar(rutaCalendario(vista, elegida), { replace: true });
          }}
        />
        {festivo && <MarcaFestivo nombre={festivo} conPalabra />}
        {ausente && <span className="marca-ausente">Ausente</span>}
        {resumen ? (
          <p className="cal-cabeza__resumen">{resumen}</p>
        ) : (
          cargando && (
            <p className="cal-cabeza__resumen" aria-hidden="true">
              {"\u00a0"}
            </p>
          )
        )}
      </div>
      <div className="cal-mover" role="group" aria-label="Periodo">
        <Link className="boton boton--secundario boton--cuadrado" to={rutaCalendario(vista, mover(vista, fecha, -1))} replace aria-label={`${nombre} anterior`}>
          <Icono nombre="izquierda" />
        </Link>
        <Link className="boton boton--secundario" to={rutaCalendario(vista, hoy)} aria-label="Ir a hoy" aria-current={conHoy ? "date" : undefined}>
          Hoy
        </Link>
        <Link className="boton boton--secundario boton--cuadrado" to={rutaCalendario(vista, mover(vista, fecha, 1))} replace aria-label={`${nombre} siguiente`}>
          <Icono nombre="derecha" />
        </Link>
      </div>
    </header>
  );
}

/** Cuántas piezas pinta el esqueleto de cada vista (en el Mes, cinco semanas). */
const PIEZAS: Record<Vista, number> = { dia: 6, semana: 7, mes: 35 };

/** Esqueleto mientras carga el periodo, con la forma de su vista (sin pulso si se pide movimiento reducido). */
function CalendarioCargando({ vista }: { vista: Vista }) {
  return (
    <div className={`cal-charola cal-cargando cal-cargando--${vista} esqueleto`} aria-hidden="true">
      {Array.from({ length: PIEZAS[vista] }, (_, i) => (
        <span key={i} className="cal-cargando__pieza">
          <span className="esqueleto__barra esqueleto__barra--corta" />
        </span>
      ))}
    </div>
  );
}
