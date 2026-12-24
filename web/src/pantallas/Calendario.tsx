import { type ComponentType, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { fechaDeHoy, type Item } from "../api/actividades";
import type { ErrorApi } from "../api/cliente";
import { Boton } from "../componentes/Boton";
import { ComentarioEvidencia } from "../componentes/ComentarioEvidencia";
import { DialogoOmitir } from "../componentes/DialogoOmitir";
import { DialogoPosponer } from "../componentes/DialogoPosponer";
import { motivoDelFallo } from "../componentes/EstadoVista";
import { FilaActividad, registroTexto } from "../componentes/FilaActividad";
import { Icono } from "../componentes/Icono";
import { useFoco } from "../componentes/useFoco";
import { fechaValida } from "../fechas";
import { useSesion } from "../sesion/ProveedorSesion";
import { mover, tituloPeriodo, type Vista, VISTAS } from "./calendario/rango";
import { resumenDeActividades } from "./calendario/resumen";
import { useCalendario } from "./calendario/useCalendario";
import { useDiasAusente } from "./calendario/useDiasAusente";
import { type CasillaCompacta, type PropsVista, VistaDia } from "./calendario/VistaDia";
import { VistaMes } from "./calendario/VistaMes";
import { VistaSemana } from "./calendario/VistaSemana";
import { useMarcado } from "./useMarcado";
import { claveDe } from "./useVistaHoy";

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
  useEffect(() => {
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
        // En la lista del día del Mes, como en la maqueta (H1), la atrasada lleva además la casilla ámbar.
        casillaAtraso={vista === "mes"}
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
            alGuardar={(texto) => void marcado.guardarComentario(item, texto, etiqueta, comentario.modo)}
            alOmitir={() => marcado.cerrarComentario(clave)}
          />
        )}
      </FilaActividad>
    );
  };

  const casilla: CasillaCompacta = {
    guardando,
    refFoco: (item) => refs(claveDe(item)),
    alAlternar: (item, marcar) => {
      // La casilla compacta no tiene dónde ofrecer el comentario de evidencia: no se ofrece (se agrega en el detalle).
      void marcado.alternar(item, marcar, situacionAbierta(item), `${item.titulo}, ${item.hora ?? "sin hora"}`, false);
    },
  };

  // Los avisos de fallo de lo que no tiene tira propia en la vista (bloques, o lo que ya no
  // está) se ven arriba, con su título; los de las tiras ("Sin hora" del Día, la lista del día
  // elegido en el Mes), junto a ellas.
  const tiras = vista === "dia" ? cal.items.filter((i) => !i.hora) : vista === "mes" ? cal.items.filter((i) => i.fecha_efectiva === fecha) : [];
  const conTira = new Set(tiras.map(claveDe));
  const titulos = new Map(cal.items.map((i) => [claveDe(i), i.titulo]));
  const sueltos = Object.entries(marcado.mensajes).filter(([clave]) => !conTira.has(clave));

  // El cuadro trabaja con la actividad tal como está ahora en pantalla (su versión al día).
  const enPantalla = cuadro && cal.items.find((i) => claveDe(i) === claveDe(cuadro.item));
  const cerrarCuadro = () => setCuadro(null);
  const Contenido = CONTENIDO[vista];

  return (
    <>
      <Cabeza vista={vista} fecha={fecha} hoy={hoy} items={cal.estado === "lista" && vista !== "mes" ? cal.items : null} refTitulo={refs(ENCABEZADO)} />
      {/* La única región viva de la pantalla: carga, cambios de estado, errores y avisos. */}
      <p className="solo-lector" role="status">
        {cal.estado === "cargando" ? "Cargando el calendario…" : marcado.anuncio}
      </p>
      {sueltos.map(([clave, texto]) => (
        <p key={clave} className="alerta alerta--suelta">
          <Icono nombre="alerta" />
          <span className="alerta__titulo">{titulos.has(clave) ? `${titulos.get(clave)}: ${texto}` : texto}</span>
        </p>
      ))}
      <nav className="pestanas" aria-label="Vista del calendario">
        {VISTAS.map((v) => (
          <Link key={v} className="pestanas__pestana" to={rutaCalendario(v, fecha)} aria-current={v === vista ? "page" : undefined}>
            {NOMBRES[v]}
          </Link>
        ))}
      </nav>
      {cal.estado === "cargando" && <CalendarioCargando />}
      {cal.estado === "error" && cal.error && <CalendarioFallo error={cal.error} alReintentar={() => void recargar(false)} />}
      {cal.estado === "lista" && <Contenido items={cal.items} desde={cal.desde} hasta={cal.hasta} fecha={fecha} hoy={hoy} fila={fila} casilla={casilla} conResponsable={!esPropio} yoId={yo?.id} ausente={ausente} />}
      {cuadro && enPantalla && cuadro.tipo === "posponer" && (
        <DialogoPosponer
          item={enPantalla}
          fechaHoy={hoy}
          filaGuardando={guardando(enPantalla)}
          alCerrar={cerrarCuadro}
          alPosponer={async (nueva, motivo) => {
            const error = await marcado.posponer(enPantalla, nueva, motivo, cuadro.etiqueta);
            // La actividad se va del periodo: el foco, que estaba en ella, pasa al título.
            if (!error && (nueva < cal.desde || nueva > cal.hasta)) enfocar(ENCABEZADO);
            // En el Mes, a otro día del periodo: sale de la lista del día elegido y el foco pasa al título de esa lista.
            else if (!error && vista === "mes" && nueva !== fecha) document.getElementById(ID_LISTA_MES)?.focus();
            return error;
          }}
        />
      )}
      {cuadro && enPantalla && cuadro.tipo === "omitir" && (
        <DialogoOmitir item={enPantalla} filaGuardando={guardando(enPantalla)} alCerrar={cerrarCuadro} alOmitir={(motivo) => marcado.omitir(enPantalla, motivo, cuadro.etiqueta)} />
      )}
    </>
  );
}

/** El periodo en palabras (con su resumen en el Día y la Semana; el Mes lo dice por día) y Anterior, Hoy y Siguiente. */
function Cabeza({ vista, fecha, hoy, items, refTitulo }: { vista: Vista; fecha: string; hoy: string; items: Item[] | null; refTitulo: (e: HTMLElement | null) => void }) {
  const resumen = [vista === "dia" && fecha === hoy && "Hoy", items && items.length > 0 && resumenDeActividades(items)].filter(Boolean).join(" · ");
  const nombre = NOMBRES[vista];
  return (
    <header className="cal-cabeza">
      <div className="cal-cabeza__titulo">
        <h1 ref={refTitulo} tabIndex={-1}>
          {tituloPeriodo(vista, fecha)}
        </h1>
        {resumen && <p className="cal-cabeza__resumen">{resumen}</p>}
      </div>
      <div className="cal-mover" role="group" aria-label="Periodo">
        <Link className="boton boton--secundario boton--cuadrado" to={rutaCalendario(vista, mover(vista, fecha, -1))} aria-label={`${nombre} anterior`}>
          <Icono nombre="izquierda" />
        </Link>
        <Link className="boton boton--secundario" to={rutaCalendario(vista, hoy)}>
          Hoy
        </Link>
        <Link className="boton boton--secundario boton--cuadrado" to={rutaCalendario(vista, mover(vista, fecha, 1))} aria-label={`${nombre} siguiente`}>
          <Icono nombre="derecha" />
        </Link>
      </div>
    </header>
  );
}

/** Esqueleto mientras carga el periodo (sin pulso si se pide movimiento reducido). */
function CalendarioCargando() {
  return (
    <div className="cal-charola cal-cargando esqueleto" aria-hidden="true">
      <span className="esqueleto__barra esqueleto__barra--titulo" />
      <span className="esqueleto__barra esqueleto__barra--corta" />
      <span className="esqueleto__barra esqueleto__barra--titulo" />
      <span className="esqueleto__barra esqueleto__barra--corta" />
    </div>
  );
}

/** No se pudo cargar el periodo: el motivo y "Reintentar" (repite la petición). */
function CalendarioFallo({ error, alReintentar }: { error: ErrorApi; alReintentar(): void }) {
  return (
    <div className="fallo cal-fallo" role="alert">
      <p className="fallo__titulo">
        <Icono nombre="alerta" />
        No se pudo cargar el calendario
      </p>
      <p className="fallo__texto">{motivoDelFallo(error)}</p>
      <Boton onClick={alReintentar}>
        <Icono nombre="reintentar" />
        Reintentar
      </Boton>
    </div>
  );
}
