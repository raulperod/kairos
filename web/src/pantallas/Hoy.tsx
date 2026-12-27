import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { type Alcance, fechaDeHoy, type Item, type VistaHoy } from "../api/actividades";
import type { AlertaAvisos } from "../api/estadoAvisos";
import type { Persona } from "../api/personas";
import { rutaDetalle } from "../componentes/AccionesFila";
import { Alerta } from "../componentes/Alerta";
import { useAvisoAccion } from "../componentes/AvisoAccion";
import { Boton } from "../componentes/Boton";
import { ComentarioEvidencia } from "../componentes/ComentarioEvidencia";
import { DialogoOmitir } from "../componentes/DialogoOmitir";
import { DialogoPosponer } from "../componentes/DialogoPosponer";
import { contar, EncabezadoHoy, SUJETO_PROPIO, type Sujeto, sujetoDe } from "../componentes/EncabezadoHoy";
import { VistaCargando, VistaFallo, VistaVacia } from "../componentes/EstadoVista";
import { FilaActividad, registroTexto } from "../componentes/FilaActividad";
import { Icono } from "../componentes/Icono";
import { Nota } from "../componentes/Nota";
import { SeccionHoy } from "../componentes/SeccionHoy";
import { useFoco } from "../componentes/useFoco";
import { useEstadoHaciaDetalle } from "../componentes/volver";
import { diaCorto, diaSemanaCorto, fechaSinAnio, sumarDias, ZONA_OFICINA } from "../fechas";
import { useSesion } from "../sesion/ProveedorSesion";
import { cierraElCuadro, useMarcado } from "./useMarcado";
import { claveDe, useVistaHoy } from "./useVistaHoy";

/** Cuánto dura a la vista el aviso de llegada donde no se queda hasta cerrarlo (el detalle). */
const AVISO_MS = 6000;

/** El foco del encabezado (cuando la fila que lo tenía se fue de Hoy). */
const ENCABEZADO = "encabezado";

/** "08:10", en la hora de la oficina. */
const HORA = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ZONA_OFICINA });

/** "de hoy" o "del vie 13 nov". */
const cualFecha = (fecha: string, fechaHoy: string) => (fecha === fechaHoy ? "de hoy" : `del ${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)}`);

/** Seguimiento filtrado a las fechas de la racha que quedaron sin resolver. */
function rutaSinResolver(item: Item, desde: string): string {
  const consulta = new URLSearchParams({
    // `desde` es el vencimiento de la más vieja: con plazo, empezó antes.
    desde: sumarDias(desde, 1 - item.plazo_dias),
    // La víspera del día en que toca (una movida); si la pospusieron, la de su fecha original.
    hasta: sumarDias(item.pospuesta ? item.fecha_original : item.fecha_efectiva, -1),
    texto: item.titulo,
    estado: "sin_resolver",
  });
  return `/seguimiento?${consulta}`;
}

/** La fila a la que pasa el foco cuando otra sale de Hoy: la que sigue o, si no hay, la anterior. */
function filaVecina(vista: VistaHoy, clave: string): string | null {
  const filas = [...vista.atrasadas, ...vista.del_dia];
  const i = filas.findIndex((f) => claveDe(f) === clave);
  const vecina = [...filas.slice(i + 1), ...filas.slice(0, Math.max(i, 0)).reverse()].find((f) => f.puede_resolver);
  return vecina ? claveDe(vecina) : null;
}

/** El cuadro abierto: posponer u omitir una fila. */
type Cuadro = { tipo: "posponer" | "omitir"; item: Item; etiqueta: string } | null;

/** "Hoy": lo atrasado arriba, lo del día después, y marcar como terminado con un toque. */
export function Hoy() {
  // De quién es la lista: lo propio, una persona o un equipo (solo jefes y administración).
  const { alcance, listo, esPropio, personas } = useAlcance();
  const { yo } = useSesion();
  const lista = useVistaHoy(listo ? alcance : null);
  const { carga, cargar, cargadaA, falloAlActualizar } = lista;
  const { refs, enfocar } = useFoco<string>();
  const [cuadro, setCuadro] = useState<Cuadro>(null);
  const recargar = useCallback(() => void cargar(true), [cargar]);
  // Al terminar de guardar un comentario, el foco vuelve a su fila solo si la persona no se fue
  // a otro control mientras tanto (sigue en ese formulario o el foco quedó en el documento).
  const enfocarSiLibre = useCallback(
    (clave: string) => {
      const activo = document.activeElement;
      const formulario = document.getElementById(`fila-${clave}-comentario`)?.closest("form");
      if (!activo || activo === document.body || formulario?.contains(activo)) enfocar(clave);
    },
    [enfocar],
  );
  const marcado = useMarcado({ ...lista, recargar, enfocar, enfocarSiLibre, ofertasPlegadas: true });
  const enError = carga.estado === "error";
  // Lo que acaba de pasar (llegada, posponer, racha saldada): se queda hasta cerrarlo y flota, así
  // la lista no se mueve.
  const { aviso: avisoAccion, mostrar: mostrarAviso, cerrar: cerrarAviso } = useAvisoAccion();
  const aviso = useAvisoDeLlegada(enError, null);
  const navegar = useNavigate();
  const haciaDetalle = useEstadoHaciaDetalle();
  const [actualizando, setActualizando] = useState(false);
  const { comentarios, descartarComentario, limpiarMensajes } = marcado;
  // La fila que vuelve con un "Deshacer": recibe el foco en cuanto llega.
  const porEnfocar = useRef<string | null>(null);

  // Al cambiar de alcance, lo abierto (cuadro, comentarios) y los avisos eran de la vista anterior.
  const claveAlcance = JSON.stringify(alcance);
  const alcancePrevio = useRef(claveAlcance);
  useEffect(() => {
    if (alcancePrevio.current !== claveAlcance) cerrarAviso();
    alcancePrevio.current = claveAlcance;
    setCuadro(null);
    Object.keys(comentarios).forEach(descartarComentario);
    limpiarMensajes();
    // Solo al cambiar de alcance.
  }, [claveAlcance]);

  useEffect(() => {
    if (aviso) mostrarAviso(aviso);
  }, [aviso, mostrarAviso]);

  useEffect(() => {
    const clave = porEnfocar.current;
    if (!clave || carga.estado !== "lista") return;
    if (![...carga.vista.atrasadas, ...carga.vista.del_dia].some((i) => claveDe(i) === clave)) return;
    porEnfocar.current = null;
    enfocar(clave);
  }, [carga, enfocar]);

  // Un comentario abierto se cierra si su fila desapareció o ya no lo admite (la evidencia, si
  // ya no está completada; el del menú, si ya no se puede resolver).
  useEffect(() => {
    if (carga.estado !== "lista") return;
    const filas = new Map([...carga.vista.atrasadas, ...carga.vista.del_dia].map((i) => [claveDe(i), i]));
    Object.entries(comentarios).forEach(([clave, { modo }]) => {
      const fila = filas.get(clave);
      const admite = modo === "evidencia" ? fila?.situacion === "completada" : fila?.puede_resolver === true;
      if (!admite) descartarComentario(clave);
    });
  }, [carga, comentarios, descartarComentario]);

  const sujeto = sujetoDelAlcance(alcance, personas);

  function contenido(): ReactNode {
    if (carga.estado === "cargando") return <VistaCargando />;
    if (carga.estado === "error") {
      return (
        <>
          <EncabezadoHoy fecha={fechaDeHoy()} />
          <VistaFallo error={carga.error} alReintentar={() => void cargar(false)} />
        </>
      );
    }
    return lectura(carga.vista);
  }

  function actualizar() {
    setActualizando(true);
    void cargar(true).finally(() => setActualizando(false));
  }

  /** Tras marcar una fila con racha: las demás fechas quedaron sin resolver. */
  function avisarRacha(item: Item, atrasada: boolean, fechaHoy: string) {
    const { atraso } = item;
    const restan = atraso ? atraso.fechas - (atrasada ? 1 : 0) : 0;
    if (!atraso || restan < 1) return;
    const quedaron = restan === 1 ? "1 fecha quedó" : `${restan} fechas quedaron`;
    // Lo dice el aviso: que la región de filas no anuncie otra cosa a la vez.
    marcado.anunciar("");
    mostrarAviso(`«${item.titulo}»: hecha la ${cualFecha(item.fecha_efectiva, fechaHoy)}. ${quedaron} sin resolver.`, [
      { texto: restan === 1 ? "Verla" : "Verlas", alActivar: () => navegar(rutaSinResolver(item, atraso.desde)) },
    ]);
  }

  /** La fila se fue a otra fecha: a cuál, con cómo deshacerlo y verla. */
  function avisarPospuesta(respuesta: Item, etiqueta: string, fechaHoy: string) {
    const destino = `${diaSemanaCorto(respuesta.fecha_efectiva)} ${fechaSinAnio(respuesta.fecha_efectiva)}`;
    if (respuesta.fecha_efectiva <= fechaHoy) return marcado.anunciar(`${etiqueta}: pospuesta al ${destino}.`);
    let enCurso = false;
    async function deshacer() {
      if (enCurso) return;
      enCurso = true;
      porEnfocar.current = claveDe(respuesta);
      const error = await marcado.deshacerPosponer(respuesta, etiqueta);
      enCurso = false;
      if (error) porEnfocar.current = null;
      if (!error || cierraElCuadro(error)) cerrarAviso();
    }
    mostrarAviso(`«${respuesta.titulo}» pospuesta al ${destino}.`, [
      { texto: "Deshacer", alActivar: () => void deshacer() },
      { texto: "Ver", alActivar: () => navegar(rutaDetalle(respuesta), { state: haciaDetalle }) },
    ]);
  }

  function lectura(vista: VistaHoy): ReactNode {
    const presentes = new Set([...vista.atrasadas, ...vista.del_dia].map(claveDe));
    // Avisos de filas que ya no están (p. ej. la serie se borró): se ven arriba.
    const huerfanos = Object.entries(marcado.mensajes).filter(([clave]) => !presentes.has(clave));

    const guardando = (clave: string) => Boolean(marcado.guardando[clave]);
    const fila = (item: Item, atrasada: boolean) => {
      const clave = claveDe(item);
      const comentario = comentarios[clave];
      const abierto = comentario && (comentario.modo === "comentar" || item.situacion === "completada");
      // La oferta de evidencia es una línea hasta que se toca: no empuja la lista.
      const plegado = abierto && comentario.modo === "evidencia" && !comentario.abierto && !comentario.sucio && !comentario.guardando;
      const etiqueta = `${item.titulo}, ${registroTexto(item, atrasada, vista.fecha)}`;
      return (
        <FilaActividad
          key={clave}
          id={`fila-${clave}`}
          item={item}
          atrasada={atrasada}
          fechaHoy={vista.fecha}
          guardando={guardando(clave)}
          mensaje={marcado.mensajes[clave]}
          refFoco={refs(clave)}
          conResponsable={!esPropio}
          yoId={yo?.id}
          ocultarComentario={Boolean(abierto && !plegado)}
          alAlternar={(marcar) =>
            void marcado.alternar(item, marcar, atrasada ? "atrasada" : "pendiente", etiqueta, true, marcar ? () => avisarRacha(item, atrasada, vista.fecha) : undefined)
          }
          alReabrir={() => void marcado.reabrirOmitida(item, vista.fecha, etiqueta)}
          alMarcarSubtarea={(id, hecha) => void marcado.alternarSubtarea(item, id, hecha, etiqueta)}
          alComentar={() => marcado.abrirComentario(clave)}
          alPosponer={() => setCuadro({ tipo: "posponer", item, etiqueta })}
          alOmitir={() => setCuadro({ tipo: "omitir", item, etiqueta })}
          alDeshacerPosponer={() => void marcado.deshacerPosponer(item, etiqueta)}
        >
          {abierto &&
            (plegado ? (
              <p className="tira__oferta">
                <Boton variante="texto" aria-describedby={`fila-${clave}-titulo`} onClick={() => marcado.abrirEvidencia(clave)}>
                  <Icono nombre="comentario" chico />
                  {item.comentario ? "Editar comentario" : "Agregar comentario"}
                </Boton>
              </p>
            ) : (
              <ComentarioEvidencia
                id={`fila-${clave}`}
                modo={comentario.modo}
                inicial={item.comentario ?? ""}
                guardando={comentario.guardando}
                enfocar={comentario.abierto}
                alCambiarSucio={(sucio) => marcado.marcarSucio(clave, sucio)}
                alGuardar={(texto) => void marcado.guardarComentario(item, texto, etiqueta, comentario.modo)}
                alOmitir={() => marcado.cerrarComentario(clave)}
              />
            ))}
        </FilaActividad>
      );
    };

    // El cuadro trabaja con la fila tal como está ahora en pantalla (su versión al día).
    const enPantalla = cuadro && [...vista.atrasadas, ...vista.del_dia].find((i) => claveDe(i) === claveDe(cuadro.item));
    const cerrarCuadro = () => setCuadro(null);

    return (
      <>
        <EncabezadoHoy fecha={vista.fecha} vista={vista} sujeto={sujeto} refFecha={refs(ENCABEZADO)}>
          {cargadaA !== null && (
            <p className="dia__lista">
              <span>Lista de las {HORA.format(cargadaA)}</span>
              {falloAlActualizar && <span className="dia__lista-fallo">No se pudo actualizar</span>}
              <Boton variante="texto" ocupado={actualizando} onClick={actualizar}>
                Actualizar
              </Boton>
            </p>
          )}
        </EncabezadoHoy>
        {/* Cambios de estado y errores de fila (lo que se ve en el aviso lo anuncia el aviso). */}
        <p className="solo-lector" role="status">
          {marcado.anuncio}
        </p>
        {esPropio && vista.ausente_hasta && <Nota>Estás ausente hasta el {diaCorto(vista.ausente_hasta)}. Tus actividades están pausadas o las cubre alguien más.</Nota>}
        {vista.avisos_alerta && <FranjaAvisos alerta={vista.avisos_alerta} />}
        {huerfanos.map(([clave, texto]) => (
          <Alerta key={clave} id={`huerfano-${clave}`} titulo={texto} suelta />
        ))}
        {vista.atrasadas.length === 0 && vista.del_dia.length === 0 ? (
          <SinNada propio={esPropio} />
        ) : (
          <Secciones vista={vista} fila={fila} />
        )}
        <Recordatorios ausencias={vista.ausencias_por_revisar} atraso={vista.respaldo_atrasado} />
        {cuadro && enPantalla && cuadro.tipo === "posponer" && (
          <DialogoPosponer
            item={enPantalla}
            fechaHoy={vista.fecha}
            filaGuardando={guardando(claveDe(enPantalla))}
            alCerrar={cerrarCuadro}
            alPosponer={async (fecha, motivo) => {
              const vecina = filaVecina(vista, claveDe(enPantalla));
              const error = await marcado.posponer(enPantalla, fecha, motivo, cuadro.etiqueta, (respuesta) => avisarPospuesta(respuesta, cuadro.etiqueta, vista.fecha));
              // La fila se va de Hoy: el foco pasa a la vecina, sin mandar la página arriba.
              if (!error && fecha > vista.fecha) enfocar(vecina ?? ENCABEZADO);
              return error;
            }}
          />
        )}
        {cuadro && enPantalla && cuadro.tipo === "omitir" && (
          <DialogoOmitir item={enPantalla} filaGuardando={guardando(claveDe(enPantalla))} alCerrar={cerrarCuadro} alOmitir={(motivo) => marcado.omitir(enPantalla, motivo, cuadro.etiqueta)} />
        )}
      </>
    );
  }

  return (
    <>
      {contenido()}
      {/* Siempre montado (también mientras carga): así el lector anuncia lo que llegue. */}
      <div className="aviso-flotante">{avisoAccion}</div>
    </>
  );
}

/**
 * Los avisos tienen un problema (solo administración; la API da `null` a los demás). Va arriba de
 * las listas y no se puede cerrar: se quita cuando el problema se resuelve.
 */
function FranjaAvisos({ alerta }: { alerta: AlertaAvisos }) {
  return (
    <Nota icono="alerta" clase="nota--enlace franja-avisos">
      Los avisos tienen un problema: {alerta.mensaje}. <Link to="/administracion#avisos">Ver estado</Link>
    </Nota>
  );
}

/**
 * Los recordatorios de administración, juntos y bajo las listas: solicitudes de ausencia sin
 * revisar (jefes y administración) y respaldo atrasado (administración). La API da `null` a los
 * demás.
 */
function Recordatorios({ ausencias, atraso }: { ausencias: number | null; atraso: VistaHoy["respaldo_atrasado"] }) {
  if (!ausencias && !atraso) return null;
  return (
    <div className="nota nota--enlace recordatorios">
      <Icono nombre="info" />
      <span className="recordatorios__lista">
        {Boolean(ausencias) && <Link to="/administracion#ausencias">{ausencias === 1 ? "1 solicitud de ausencia por revisar" : `${ausencias} solicitudes de ausencia por revisar`}</Link>}
        {atraso && <Link to="/administracion#respaldo">{atraso === "nunca" ? "Todavía no se ha bajado ningún respaldo" : "Hace más de 30 días que no se baja un respaldo"}</Link>}
      </span>
    </div>
  );
}

/** De quién habla el resumen según el alcance. */
function sujetoDelAlcance(alcance: Alcance, personas: Persona[]): Sujeto {
  if (alcance.tipo === "yo") return SUJETO_PROPIO;
  if (alcance.tipo === "equipo") return sujetoDe("El equipo");
  return sujetoDe(personas.find((p) => p.id === alcance.id)?.nombre ?? "Esta persona");
}

function SinNada({ propio }: { propio: boolean }) {
  return (
    <section className="separador" aria-labelledby="hoy-del-dia">
      <div className="separador__cabeza">
        <h2 className="separador__pestana" id="hoy-del-dia">
          <Icono nombre="hoy" chico />
          Hoy <span className="separador__cuenta">0</span>
        </h2>
      </div>
      {propio ? (
        <VistaVacia />
      ) : (
        <VistaVacia titulo="No hay nada para hoy en esta vista" texto="Aquí aparece lo atrasado y lo de hoy de quien estás viendo." />
      )}
    </section>
  );
}

function Secciones({ vista, fila }: { vista: VistaHoy; fila: (item: Item, atrasada: boolean) => ReactNode }) {
  // Las dos pestañas cuentan lo mismo: lo que sigue abierto.
  const { atrasadas, pendientes } = contar(vista);
  // "Sin hora" separa lo que no tiene hora; el orden es el de la API, sin tocarlo.
  const primeraSinHora = vista.del_dia.findIndex((i) => i.hora === null);
  return (
    <>
      {vista.atrasadas.length > 0 && (
        <SeccionHoy id="hoy-atrasadas" titulo="Atrasadas" cuenta={atrasadas} nota="La más antigua primero" atrasadas={atrasadas > 0}>
          {vista.atrasadas.map((item) => fila(item, true))}
        </SeccionHoy>
      )}
      {vista.del_dia.length > 0 && (
        <SeccionHoy id="hoy-del-dia" titulo="Hoy" cuenta={pendientes} nota="Por hora">
          {vista.del_dia.flatMap((item, i) => [
            i === primeraSinHora && i > 0 ? (
              <li key="sin-hora" className="subgrupo" aria-hidden="true">
                Sin hora
              </li>
            ) : null,
            fila(item, false),
          ])}
        </SeccionHoy>
      )}
    </>
  );
}

/**
 * El aviso con que se llega (p. ej. "Actividad creada"): se borra del historial y se apaga tras
 * `duracion` ms (con `null`, se queda), salvo mientras la pantalla esté en error.
 */
export function useAvisoDeLlegada(enError: boolean, duracion: number | null = AVISO_MS) {
  const ubicacion = useLocation();
  const navegar = useNavigate();
  const [aviso, setAviso] = useState<string | null>(() => (ubicacion.state as { aviso?: string } | null)?.aviso ?? null);
  useEffect(() => {
    // Que recargar la página no lo vuelva a mostrar (solo al llegar: dependencias vacías). Se
    // quita solo el aviso: el resto del `state` (p. ej. a dónde vuelve el detalle) se queda.
    if (!aviso) return;
    const { aviso: _aviso, ...resto } = (ubicacion.state ?? {}) as Record<string, unknown>;
    // Con su consulta (p. ej. el `?fecha=` del detalle) y su ancla: solo se va el aviso.
    navegar(`${ubicacion.pathname}${ubicacion.search}${ubicacion.hash}`, { replace: true, state: Object.keys(resto).length > 0 ? resto : null });
  }, []);
  useEffect(() => {
    if (!aviso || enError || duracion === null) return;
    const reloj = setTimeout(() => setAviso(null), duracion);
    return () => clearTimeout(reloj);
  }, [aviso, enError, duracion]);
  return aviso;
}
