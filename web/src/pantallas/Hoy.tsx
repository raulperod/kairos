import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { type Alcance, fechaDeHoy, type Item, type VistaHoy } from "../api/actividades";
import type { Persona } from "../api/personas";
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
import { diaCorto } from "../fechas";
import { useSesion } from "../sesion/ProveedorSesion";
import { useMarcado } from "./useMarcado";
import { claveDe, useVistaHoy } from "./useVistaHoy";

/** Cuánto dura a la vista el aviso "Actividad creada". */
const AVISO_MS = 6000;

/** El foco del encabezado (cuando la fila que lo tenía se fue de Hoy). */
const ENCABEZADO = "encabezado";

/** El cuadro abierto: posponer u omitir una fila. */
type Cuadro = { tipo: "posponer" | "omitir"; item: Item; etiqueta: string } | null;

/** "Hoy": lo atrasado arriba, lo del día después, y marcar como terminado con un toque. */
export function Hoy() {
  // De quién es la lista: lo propio, una persona o un equipo (solo jefes y administración).
  const { alcance, listo, esPropio, personas } = useAlcance();
  const { yo } = useSesion();
  const lista = useVistaHoy(listo ? alcance : null);
  const { carga, cargar } = lista;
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
  const marcado = useMarcado({ ...lista, recargar, enfocar, enfocarSiLibre });
  const enError = carga.estado === "error";
  const aviso = useAvisoDeLlegada(enError);
  const { anunciar, comentarios, descartarComentario, limpiarMensajes } = marcado;

  useEffect(() => {
    if (aviso) anunciar(aviso);
  }, [aviso, anunciar]);

  // Al cambiar de alcance, lo abierto (cuadro, comentarios) y los avisos de fallo de las filas
  // eran de la vista anterior.
  const claveAlcance = JSON.stringify(alcance);
  useEffect(() => {
    setCuadro(null);
    Object.keys(comentarios).forEach(descartarComentario);
    limpiarMensajes();
    // Solo al cambiar de alcance.
  }, [claveAlcance]);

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

  const notaAviso = aviso && <Nota>{aviso}</Nota>;
  const sujeto = sujetoDelAlcance(alcance, personas);
  if (carga.estado === "cargando") return <VistaCargando />;
  if (carga.estado === "error") {
    return (
      <>
        <EncabezadoHoy fecha={fechaDeHoy()} />
        {notaAviso}
        <VistaFallo error={carga.error} alReintentar={() => void cargar(false)} />
      </>
    );
  }

  const { vista } = carga;
  const presentes = new Set([...vista.atrasadas, ...vista.del_dia].map(claveDe));
  // Avisos de filas que ya no están (p. ej. la serie se borró): se ven arriba.
  const huerfanos = Object.entries(marcado.mensajes).filter(([clave]) => !presentes.has(clave));

  const guardando = (clave: string) => Boolean(marcado.guardando[clave]);
  const fila = (item: Item, atrasada: boolean) => {
    const clave = claveDe(item);
    const comentario = comentarios[clave];
    const abierto = comentario && (comentario.modo === "comentar" || item.situacion === "completada");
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
        alAlternar={(marcar) => void marcado.alternar(item, marcar, atrasada ? "atrasada" : "pendiente", etiqueta)}
        alReabrir={() => void marcado.reabrirOmitida(item, vista.fecha, etiqueta)}
        alMarcarSubtarea={(id, hecha) => void marcado.alternarSubtarea(item, id, hecha, etiqueta)}
        alComentar={() => marcado.abrirComentario(clave)}
        alPosponer={() => setCuadro({ tipo: "posponer", item, etiqueta })}
        alOmitir={() => setCuadro({ tipo: "omitir", item, etiqueta })}
        alDeshacerPosponer={() => void marcado.deshacerPosponer(item, etiqueta)}
      >
        {abierto && (
          <ComentarioEvidencia
            id={`fila-${clave}`}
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

  // El cuadro trabaja con la fila tal como está ahora en pantalla (su versión al día).
  const enPantalla = cuadro && [...vista.atrasadas, ...vista.del_dia].find((i) => claveDe(i) === claveDe(cuadro.item));
  const cerrarCuadro = () => setCuadro(null);

  return (
    <>
      <EncabezadoHoy fecha={vista.fecha} vista={vista} sujeto={sujeto} refFecha={refs(ENCABEZADO)} />
      {/* La única región viva de la pantalla: cambios de estado, errores de fila y avisos. */}
      <p className="solo-lector" role="status">
        {marcado.anuncio}
      </p>
      {notaAviso}
      <PorRevisar cuantas={vista.ausencias_por_revisar} />
      <RespaldoAtrasado atraso={vista.respaldo_atrasado} />
      {esPropio && vista.ausente_hasta && <Nota>Estás ausente hasta el {diaCorto(vista.ausente_hasta)}. Tus actividades están pausadas o las cubre alguien más.</Nota>}
      {huerfanos.map(([clave, texto]) => (
        <p key={clave} className="alerta alerta--suelta">
          <Icono nombre="alerta" />
          <span className="alerta__titulo">{texto}</span>
        </p>
      ))}
      {vista.atrasadas.length === 0 && vista.del_dia.length === 0 ? (
        <SinNada propio={esPropio} />
      ) : (
        <Secciones vista={vista} fila={fila} />
      )}
      {cuadro && enPantalla && cuadro.tipo === "posponer" && (
        <DialogoPosponer
          item={enPantalla}
          fechaHoy={vista.fecha}
          filaGuardando={guardando(claveDe(enPantalla))}
          alCerrar={cerrarCuadro}
          alPosponer={async (fecha, motivo) => {
            const error = await marcado.posponer(enPantalla, fecha, motivo, cuadro.etiqueta);
            // La fila se va de Hoy: el foco, que estaba en ella, pasa al encabezado.
            if (!error && fecha > vista.fecha) enfocar(ENCABEZADO);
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

/**
 * Jefes y administración con solicitudes de ausencia sin revisar: una línea que lleva a
 * Administración > Ausencias (la API da `null` a los demás).
 */
function PorRevisar({ cuantas }: { cuantas: number | null }) {
  if (!cuantas) return null;
  return (
    <p className="nota nota--enlace">
      <Icono nombre="info" />
      <Link to="/administracion#ausencias">{cuantas === 1 ? "1 solicitud de ausencia por revisar" : `${cuantas} solicitudes de ausencia por revisar`}</Link>
    </p>
  );
}

/**
 * Administración sin un respaldo de los últimos 30 días (o sin ninguno): una línea que lleva a
 * Administración > Respaldo (la API da `null` a los demás).
 */
function RespaldoAtrasado({ atraso }: { atraso: VistaHoy["respaldo_atrasado"] }) {
  if (!atraso) return null;
  return (
    <p className="nota nota--enlace">
      <Icono nombre="info" />
      <Link to="/administracion#respaldo">{atraso === "nunca" ? "Todavía no se ha bajado ningún respaldo" : "Hace más de 30 días que no se baja un respaldo"}</Link>
    </p>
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
  const { atrasadas } = contar(vista);
  // "Sin hora" separa lo que no tiene hora; el orden es el de la API, sin tocarlo.
  const primeraSinHora = vista.del_dia.findIndex((i) => i.hora === null);
  return (
    <>
      {vista.atrasadas.length > 0 && (
        <SeccionHoy id="hoy-atrasadas" titulo="Atrasadas" cuenta={atrasadas} nota="La más antigua primero" atrasadas>
          {vista.atrasadas.map((item) => fila(item, true))}
        </SeccionHoy>
      )}
      {vista.del_dia.length > 0 && (
        <SeccionHoy id="hoy-del-dia" titulo="Hoy" cuenta={vista.del_dia.length} nota="Por hora">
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
 * El aviso con que se llega (p. ej. "Actividad creada"): se borra del historial y se apaga
 * solo, salvo mientras la pantalla esté en error (ahí sigue a la vista).
 */
export function useAvisoDeLlegada(enError: boolean) {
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
    if (!aviso || enError) return;
    const reloj = setTimeout(() => setAviso(null), AVISO_MS);
    return () => clearTimeout(reloj);
  }, [aviso, enError]);
  return aviso;
}
