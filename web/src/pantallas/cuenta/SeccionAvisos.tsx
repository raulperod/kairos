import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  type AvisosAGuardar,
  type AvisosEditables,
  guardarAvisos,
  type InterruptoresNotificacion,
  leerAvisos,
  MINUTOS_PREVIO,
  type MinutosPrevio,
  type PreferenciasAvisos,
} from "../../api/avisos";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { Cargando, Fallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Interruptor } from "../../componentes/Interruptor";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { ErrorNotificaciones, permisoActual } from "../../notificaciones/registro";
import { useNotificaciones } from "../../notificaciones/useNotificaciones";
import { useSesion } from "../../sesion/ProveedorSesion";
import { EsteEquipo, type FocoEquipo } from "./EsteEquipo";
import { Pruebas } from "./Pruebas";
import { Giro } from "../../componentes/Giro";

/** Ancla de la sección: los correos de aviso enlazan a `/cuenta#avisos`. */
export const ANCLA_AVISOS = "avisos";

const NO_SE_GUARDO = "No se guardó tu cambio y quedó como estaba. Revisa tu conexión e inténtalo de nuevo.";
const NO_SE_ACTIVARON = "No se pudieron activar las notificaciones en este navegador.";
const NO_SE_DESACTIVARON = "No se pudieron desactivar las notificaciones en este navegador.";
const REVISA_CONEXION = "Revisa tu conexión e inténtalo de nuevo.";
const HORAS = Array.from({ length: 24 }, (_, h) => dos(h));
const MINUTOS = Array.from({ length: 12 }, (_, i) => dos(i * 5));
/** Las diez que se guardan: seis de correo y los cuatro interruptores de notificación. */
const CLAVES: (keyof AvisosEditables)[] = [
  "resumen_activo",
  "resumen_hora",
  "previo_activo",
  "previo_minutos",
  "asignacion_activo",
  "semanal_equipo_activo",
  "resumen_push",
  "asignacion_push",
  "previo_push",
  "semanal_push",
];

/** Los campos que tienen su propio lugar para un 422 (si su aviso está encendido). */
type CampoConError = "resumen_hora" | "previo_minutos";
const CLAVES_PUSH: (keyof InterruptoresNotificacion)[] = ["resumen_push", "asignacion_push", "previo_push", "semanal_push"];

function dos(n: number): string {
  return String(n).padStart(2, "0");
}

/** Lo que se guarda de unas preferencias (sin `semanal_disponible`, `correo`, la clave VAPID ni la cuenta de equipos). */
function editables(p: PreferenciasAvisos): AvisosEditables {
  return Object.fromEntries(CLAVES.map((c) => [c, p[c]])) as unknown as AvisosEditables;
}

/**
 * Lo que manda cada guardado: los cuatro `*_push` solo si alguno cambió respecto de lo guardado.
 * Sin ellos la API conserva los guardados, y con ellos su `NULL` de quien nunca activó un equipo:
 * así la primera suscripción todavía copia los de correo (maqueta de la fase 5, decisión 3).
 */
function aGuardar(eleccion: AvisosEditables, guardadas: PreferenciasAvisos): AvisosAGuardar {
  if (CLAVES_PUSH.some((c) => eleccion[c] !== guardadas[c])) return eleccion;
  const deCorreo = CLAVES.filter((c) => !(CLAVES_PUSH as string[]).includes(c));
  return Object.fromEntries(deCorreo.map((c) => [c, eleccion[c]])) as AvisosAGuardar;
}

/** Los `*_push` de `p` que nombra `claves` (por omisión, los cuatro). */
function interruptores(p: PreferenciasAvisos, claves = CLAVES_PUSH): Partial<InterruptoresNotificacion> {
  return Object.fromEntries(claves.map((c) => [c, p[c]]));
}

/** Hora local del dispositivo, `HH:MM` (la de "Guardado a las…"). */
function horaDelDispositivo(ahora = new Date()): string {
  return `${dos(ahora.getHours())}:${dos(ahora.getMinutes())}`;
}

/** Un fallo de la API al activar o desactivar, en una frase (`null` si es un 401: la sesión se fue). */
function fraseDeFallo(inicio: string, causa: unknown): string | null {
  const fallo = aErrorApi(causa);
  if (fallo.estado === 401) return null;
  if (fallo.estado === 0 || fallo.estado >= 500) return `${inicio} ${REVISA_CONEXION}`;
  return `${inicio} ${fallo.mensaje.replace(/\.?$/, ".")}`;
}

interface Props {
  /** Anuncia en la región viva de Mi cuenta. */
  anunciar(mensaje: string): void;
  /** Ya no va a cambiar de alto por la carga (llegaron los avisos o falló). */
  alTerminarDeCargar?(): void;
}

/**
 * "Avisos" (maqueta de la fase 5): arriba, "Este equipo" (si este navegador recibe las
 * notificaciones y el botón que lo cambia); después, un renglón por aviso con dos interruptores
 * en columnas, Correo y Notificación, la hora del resumen y los minutos del previo (ocultos si
 * los dos canales están apagados, pero se conserva lo elegido). Cada cambio se guarda al momento
 * (un interruptor promete efecto inmediato): un guardado a la vez, y lo que se toca mientras tanto
 * sale junto en el siguiente. Un 422 va a su campo; un fallo de red o del servidor devuelve los
 * controles a lo guardado y lo dice, para que nunca muestren lo que el servidor no tiene. Debajo,
 * las dos pruebas. Al llegar con `#avisos` (el enlace de los correos),
 * la página baja hasta aquí y el foco va al título.
 */
export function SeccionAvisos({ anunciar, alTerminarDeCargar }: Props) {
  const { yo } = useSesion();
  const { hash } = useLocation();
  const id = useId();
  const idTitulo = `${id}-titulo`;
  const idAviso = `${id}-aviso`;
  const [carga, setCarga] = useState<"cargando" | "error" | "lista">("cargando");
  const [falloCarga, setFalloCarga] = useState<ErrorApi | null>(null);
  const [intento, setIntento] = useState(0);
  const [guardadas, setGuardadas] = useState<PreferenciasAvisos | null>(null);
  const [eleccion, setEleccion] = useState<AvisosEditables | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [guardadoA, setGuardadoA] = useState<string | null>(null);
  const enVuelo = useRef(false);
  // Lo último elegido y lo último guardado, al día sin esperar a React: guardar lee de aquí.
  const eleccionActual = useRef<AvisosEditables | null>(null);
  const guardadasActuales = useRef<PreferenciasAvisos | null>(null);
  // Algo cambió mientras se guardaba o se activaba este equipo: guardar otra vez al terminar.
  const otraVez = useRef(false);
  const { errores, aviso, mostrarErrores, mostrarAviso, alCambiar, limpiar } = useErroresDeCampo<CampoConError>(idAviso);
  const { refs, enfocar } = useFoco<"titulo" | "reintentar" | "hora" | "minutos" | FocoEquipo>();
  const notificaciones = useNotificaciones();
  const [activando, setActivando] = useState(false);
  const [pidiendoPermiso, setPidiendoPermiso] = useState(false);
  const [desactivando, setDesactivando] = useState(false);
  const [errorEquipo, setErrorEquipo] = useState<string | null>(null);
  const equipoEnVuelo = useRef(false);

  // `intento` cuenta los "Reintentar": tras uno, el foco va al título (o vuelve al botón).
  useEffect(() => {
    let vigente = true;
    leerAvisos().then(
      (p) => {
        if (!vigente) return;
        fijarGuardadas(p);
        fijarEleccion(editables(p));
        setCarga("lista");
        if (intento > 0) enfocar("titulo");
      },
      (causa) => {
        if (!vigente) return;
        setFalloCarga(aErrorApi(causa));
        setCarga("error");
        if (intento > 0) enfocar("reintentar");
      },
    );
    return () => {
      vigente = false;
    };
  }, [intento, enfocar]);

  const terminar = useRef(alTerminarDeCargar);
  terminar.current = alTerminarDeCargar;
  useEffect(() => {
    if (carga !== "cargando") terminar.current?.();
  }, [carga]);

  useEffect(() => {
    if (hash !== `#${ANCLA_AVISOS}`) return;
    const titulo = document.getElementById(idTitulo);
    titulo?.scrollIntoView?.({ block: "start" });
    titulo?.focus({ preventScroll: true });
  }, [hash, idTitulo]);

  function reintentar() {
    setCarga("cargando");
    setIntento((n) => n + 1);
  }

  function fijarEleccion(e: AvisosEditables) {
    eleccionActual.current = e;
    setEleccion(e);
  }

  function fijarGuardadas(g: PreferenciasAvisos) {
    guardadasActuales.current = g;
    setGuardadas(g);
  }

  function cambiar(cambio: Partial<AvisosEditables>, campo?: CampoConError) {
    const actual = eleccionActual.current;
    if (!actual) return;
    fijarEleccion({ ...actual, ...cambio });
    if (campo) alCambiar(campo);
    else limpiar();
    void guardar();
  }

  /**
   * Guarda lo elegido si difiere de lo guardado. Si ya hay un guardado en curso (o se está
   * activando este equipo), lo deja apuntado y sale al terminar el otro, con lo último elegido.
   */
  async function guardar() {
    // Mientras se activa este equipo no se guarda: el PUT podría pisar la copia del correo.
    if (enVuelo.current || equipoEnVuelo.current) {
      otraVez.current = true;
      return;
    }
    const enviada = eleccionActual.current;
    const base = guardadasActuales.current;
    if (!enviada || !base || !CLAVES.some((c) => enviada[c] !== base[c])) return;
    enVuelo.current = true;
    otraVez.current = false;
    setGuardando(true);
    limpiar();
    try {
      const nuevas = await guardarAvisos(aGuardar(enviada, base));
      fijarGuardadas(nuevas);
      // Si nada más cambió entretanto, manda lo que respondió el servidor.
      if (eleccionActual.current === enviada) fijarEleccion(editables(nuevas));
      setGuardadoA(horaDelDispositivo());
      anunciar("Avisos guardados.");
    } catch (causa) {
      otraVez.current = false;
      const fallo = aErrorApi(causa);
      if (fallo.estado === 401) return;
      const visible =
        (fallo.campo === "resumen_hora" && (enviada.resumen_activo || enviada.resumen_push)) ||
        (fallo.campo === "previo_minutos" && (enviada.previo_activo || enviada.previo_push));
      if (fallo.estado === 422 && visible) {
        const campo = fallo.campo as CampoConError;
        mostrarErrores({ [campo]: fallo.mensaje });
        enfocar(campo === "resumen_hora" ? "hora" : "minutos");
      } else {
        // Los controles vuelven a lo guardado: no prometen lo que el servidor no tiene.
        fijarEleccion(editables(base));
        setGuardadoA(null);
        mostrarAviso({ titulo: fallo.estado === 0 || fallo.estado >= 500 ? NO_SE_GUARDO : fallo.mensaje });
      }
    } finally {
      enVuelo.current = false;
      setGuardando(false);
      if (otraVez.current) void guardar();
    }
  }

  /**
   * Activa este equipo. La respuesta (201) manda: trae los cuatro `*_push` (la primera vez en la
   * vida de la cuenta, copiados del correo) y cuántos equipos hay. Del borrador solo se cambian
   * los `*_push` que el servidor cambió (los copiados); lo demás que la persona cambió sin
   * guardar se queda. Lo que se tocó mientras tanto se guarda al terminar, sin pisar la copia.
   */
  async function activarEquipo() {
    // Mientras se guardan los avisos no se activa (ver `guardar`).
    const antes = guardadasActuales.current;
    if (equipoEnVuelo.current || enVuelo.current || !antes) return;
    equipoEnVuelo.current = true;
    setErrorEquipo(null);
    // Se decide al empezar: el texto no cambia a media activación.
    const preguntara = permisoActual() !== "granted";
    setPidiendoPermiso(preguntara);
    setActivando(true);
    anunciar(preguntara ? "Acepta el permiso que te muestra el navegador." : "Activando las notificaciones en este navegador…");
    try {
      const p = await notificaciones.activar(antes.vapid_publica);
      // Al borrador, solo los que el servidor cambió (los copiados del correo).
      const copiados = interruptores(p, CLAVES_PUSH.filter((c) => p[c] !== antes[c]));
      const g = guardadasActuales.current ?? antes;
      fijarGuardadas({ ...g, ...interruptores(p), equipos_con_notificaciones: p.equipos_con_notificaciones });
      const e = eleccionActual.current;
      if (e) fijarEleccion({ ...e, ...copiados });
      anunciar("Notificaciones activadas en este navegador.");
      enfocar("desactivar");
    } catch (causa) {
      if (causa instanceof ErrorNotificaciones && causa.codigo === "permiso") {
        // Sin mensaje de error aparte: la tarjeta ya dice "bloqueadas" y cómo permitirlas. Si la
        // persona solo cerró el aviso del navegador (sin negar), el botón sigue ahí.
        const negado = permisoActual() === "denied";
        anunciar(negado ? "El navegador bloqueó las notificaciones." : "");
        enfocar(negado ? "equipo" : "activar");
      } else {
        const frase = causa instanceof ErrorNotificaciones ? causa.message : fraseDeFallo(NO_SE_ACTIVARON, causa);
        if (frase === null) return;
        setErrorEquipo(frase);
        anunciar(frase);
        enfocar("activar");
      }
    } finally {
      equipoEnVuelo.current = false;
      setActivando(false);
      if (otraVez.current) void guardar();
    }
  }

  /** Desactiva este equipo y vuelve a leer cuántos quedan (o resta uno si esa lectura falla). */
  async function desactivarEquipo() {
    // Mientras se guardan los avisos no se desactiva: el PUT pisaría la cuenta de navegadores.
    if (equipoEnVuelo.current || enVuelo.current || !guardadas) return;
    equipoEnVuelo.current = true;
    setDesactivando(true);
    setErrorEquipo(null);
    try {
      await notificaciones.desactivar();
      const equipos = await leerAvisos().then(
        (p) => p.equipos_con_notificaciones,
        () => Math.max(0, guardadas.equipos_con_notificaciones - 1),
      );
      const g = guardadasActuales.current;
      if (g) fijarGuardadas({ ...g, equipos_con_notificaciones: equipos });
      anunciar("Notificaciones desactivadas en este navegador.");
      enfocar("activar");
    } catch (causa) {
      const frase = fraseDeFallo(NO_SE_DESACTIVARON, causa);
      if (frase === null) return;
      setErrorEquipo(frase);
      anunciar(frase);
      enfocar("desactivar");
    } finally {
      equipoEnVuelo.current = false;
      setDesactivando(false);
      // Lo que se tocó mientras tanto se guarda ahora.
      if (otraVez.current) void guardar();
    }
  }

  async function reintentarEquipo() {
    setErrorEquipo(null);
    await notificaciones.reintentar();
    enfocar("equipo");
  }

  // El error de la tarjeta es del estado en que pasó: si el estado cambia, se va.
  const estadoEquipo = notificaciones.estado;
  useEffect(() => {
    setErrorEquipo(null);
  }, [estadoEquipo]);

  // El error de guardado queda bajo la tabla: en el celular se lleva a la vista.
  const aLaVista = useCallback((elemento: HTMLElement | null) => elemento?.scrollIntoView?.({ block: "nearest" }), []);

  if (!yo) return null;
  const correo = guardadas?.correo ?? yo.correo;

  return (
    <section className="formulario__grupo cuenta__seccion" id={ANCLA_AVISOS} aria-labelledby={idTitulo}>
      <h2 className="seccion__titulo" id={idTitulo} ref={refs("titulo")} tabIndex={-1}>
        Avisos
      </h2>
      <DestinoDeAvisos correo={correo} />

      {carga === "cargando" && <Cargando texto="Cargando tus avisos…" />}

      {carga === "error" && falloCarga && (
        // El foco de un "Reintentar" que volvió a fallar va a su botón.
        <div ref={(el) => refs("reintentar")(el?.querySelector("button") ?? null)}>
          <Fallo titulo="No se pudieron cargar tus avisos." error={falloCarga} alReintentar={reintentar} plano />
        </div>
      )}

      {carga === "lista" && guardadas && eleccion && (
        <>
          <EsteEquipo
            estado={notificaciones.estado}
            equipos={guardadas.equipos_con_notificaciones}
            conClave={guardadas.vapid_publica !== null}
            permisoDado={permisoActual() === "granted"}
            activando={activando}
            pidiendoPermiso={pidiendoPermiso}
            guardando={guardando}
            desactivando={desactivando}
            error={errorEquipo}
            refs={refs}
            alActivar={() => void activarEquipo()}
            alDesactivar={() => void desactivarEquipo()}
            alReintentar={() => void reintentarEquipo()}
          />

          <div className="avisos__tabla">
            {/* Solo a la vista: cada interruptor ya lleva su canal en el nombre. */}
            <div className="avisos__cabeza" aria-hidden="true">
              <span />
              <span className="avisos__col">
                <Icono nombre="sobre" />
                Correo
              </span>
              <span className="avisos__col">
                <Icono nombre="campana" />
                Notificación
              </span>
            </div>
            {guardadas.equipos_con_notificaciones === 0 && (
              <p className="campo__ayuda avisos__sin-equipos">La columna Notificación aún no llega a ningún lado: no la has activado en ningún navegador.</p>
            )}
            <ul className="avisos__lista">
              <Renglon
                id={`${id}-resumen`}
                nombre="Resumen del día"
                ayuda="Lo atrasado y lo de hoy, cada mañana. Si no tienes nada, no llega."
                correo={eleccion.resumen_activo}
                notificacion={eleccion.resumen_push}
                alCambiarCorreo={(v) => cambiar({ resumen_activo: v })}
                alCambiarNotificacion={(v) => cambiar({ resumen_push: v })}
              >
                <HoraResumen
                  id={`${id}-hora`}
                  hora={eleccion.resumen_hora}
                  error={errores.resumen_hora}
                  refHora={refs("hora")}
                  alCambiar={(hora) => cambiar({ resumen_hora: hora }, "resumen_hora")}
                />
              </Renglon>
              <Renglon
                id={`${id}-asignacion`}
                nombre="Nueva asignación"
                ayuda="Cuando alguien te deja una actividad a tu cargo."
                correo={eleccion.asignacion_activo}
                notificacion={eleccion.asignacion_push}
                alCambiarCorreo={(v) => cambiar({ asignacion_activo: v })}
                alCambiarNotificacion={(v) => cambiar({ asignacion_push: v })}
              />
              <Renglon
                id={`${id}-previo`}
                nombre="Antes de una actividad"
                ayuda="Solo para las que tienen hora, un aviso por cada una."
                correo={eleccion.previo_activo}
                notificacion={eleccion.previo_push}
                alCambiarCorreo={(v) => cambiar({ previo_activo: v })}
                alCambiarNotificacion={(v) => cambiar({ previo_push: v })}
              >
                <MinutosPrevioCampo
                  id={`${id}-minutos`}
                  minutos={eleccion.previo_minutos}
                  error={errores.previo_minutos}
                  refElegido={refs("minutos")}
                  alCambiar={(m) => cambiar({ previo_minutos: m }, "previo_minutos")}
                />
              </Renglon>
              {guardadas.semanal_disponible && (
                <Renglon
                  id={`${id}-semanal`}
                  nombre="Resumen semanal del equipo"
                  etiqueta="Jefes y administración"
                  ayuda={
                    <>
                      Los lunes a las <span className="registro">07:30</span>, cómo le fue a {yo.rol === "admin" ? "cada equipo" : "tu equipo"} la semana
                      anterior.
                    </>
                  }
                  correo={eleccion.semanal_equipo_activo}
                  notificacion={eleccion.semanal_push}
                  alCambiarCorreo={(v) => cambiar({ semanal_equipo_activo: v })}
                  alCambiarNotificacion={(v) => cambiar({ semanal_push: v })}
                />
              )}
            </ul>
          </div>

          <div className="avisos__guardar">
            {guardando ? (
              <p className="avisos__estado">
                <Giro />
                Guardando…
              </p>
            ) : aviso ? (
              <p className="error-en-linea" id={idAviso} role="alert" ref={aLaVista}>
                <Icono nombre="alerta" chico />
                {aviso.titulo}
              </p>
            ) : guardadoA ? (
              <p className="avisos__estado avisos__estado--guardado">
                <Icono nombre="check" />
                Guardado a las <span className="registro">{guardadoA}</span>
              </p>
            ) : (
              <p className="avisos__estado">Cada cambio se guarda al momento.</p>
            )}
          </div>

          <Pruebas anunciar={anunciar} alNotificacionSinEquipos={() => void notificaciones.refrescar()} />
        </>
      )}
    </section>
  );
}

/** "Por correo a … y como notificación en los navegadores donde las actives." (el mismo texto en `AvisosDiferidos`). */
function DestinoDeAvisos({ correo }: { correo: string }) {
  return (
    <p className="avisos__destino">
      Por correo a <span className="registro">{correo}</span>, y como notificación en los navegadores donde las actives.
    </p>
  );
}

interface PropsRenglon {
  id: string;
  nombre: string;
  /** Etiqueta apagada bajo el nombre (p. ej. a quién le aparece). */
  etiqueta?: string;
  ayuda: ReactNode;
  correo: boolean;
  notificacion: boolean;
  alCambiarCorreo(encendido: boolean): void;
  alCambiarNotificacion(encendido: boolean): void;
  /** El ajuste del aviso; se muestra si al menos un canal está encendido y vale para los dos. */
  children?: ReactNode;
}

/**
 * Un aviso: nombre, cuándo llega y sus dos interruptores en columnas. Cada interruptor se nombra
 * con el aviso y su columna ("Resumen del día, Correo"); la etiqueta y la ayuda lo describen.
 */
function Renglon({ id, nombre, etiqueta, ayuda, correo, notificacion, alCambiarCorreo, alCambiarNotificacion, children }: PropsRenglon) {
  const encendido = correo || notificacion;
  const descripcion = etiqueta ? `${id}-etiqueta ${id}-ayuda` : `${id}-ayuda`;
  return (
    <li className={encendido ? "aviso aviso--dos" : "aviso aviso--dos aviso--apagado"}>
      <span className="aviso__nombre">
        {nombre}
        {etiqueta && (
          <span className="etiqueta etiqueta--apagada aviso__solo" id={`${id}-etiqueta`}>
            {etiqueta}
          </span>
        )}
      </span>
      <span className="aviso__canal aviso__canal--correo">
        <Interruptor
          id={`${id}-correo`}
          nombre={`${nombre}, Correo`}
          descritoPor={descripcion}
          checked={correo}
          onChange={(e) => alCambiarCorreo(e.target.checked)}
        />
      </span>
      <span className="aviso__canal aviso__canal--noti">
        <Interruptor
          id={`${id}-noti`}
          nombre={`${nombre}, Notificación`}
          descritoPor={descripcion}
          checked={notificacion}
          onChange={(e) => alCambiarNotificacion(e.target.checked)}
        />
      </span>
      <p className="aviso__ayuda" id={`${id}-ayuda`}>
        {ayuda}
      </p>
      {encendido && children && <div className="aviso__ajuste">{children}</div>}
    </li>
  );
}

interface PropsHora {
  id: string;
  /** `HH:MM`. */
  hora: string;
  error?: string;
  refHora(elemento: HTMLElement | null): void;
  alCambiar(hora: string): void;
}

/** "Hora del resumen": dos listas nativas en 24 h (horas y minutos de 5 en 5), en mono. */
function HoraResumen({ id, hora, error, refHora, alCambiar }: PropsHora) {
  const [hh = "07", mm = "30"] = hora.split(":");
  const idAyuda = `${id}-ayuda`;
  const idError = `${id}-error`;
  return (
    <fieldset className="hora" aria-describedby={error ? `${idAyuda} ${idError}` : idAyuda}>
      <legend className="campo__etiqueta">Hora del resumen</legend>
      <div className="hora__listas">
        <span className="campo__seleccion hora__lista">
          <select
            className="campo__control"
            aria-label="Hora"
            aria-invalid={error ? true : undefined}
            ref={refHora}
            value={hh}
            onChange={(e) => alCambiar(`${e.target.value}:${mm}`)}
          >
            {HORAS.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
          <Icono nombre="abajo" chico />
        </span>
        <span className="hora__dos" aria-hidden="true">
          :
        </span>
        <span className="campo__seleccion hora__lista">
          <select
            className="campo__control"
            aria-label="Minutos"
            aria-invalid={error ? true : undefined}
            value={mm}
            onChange={(e) => alCambiar(`${hh}:${e.target.value}`)}
          >
            {MINUTOS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <Icono nombre="abajo" chico />
        </span>
      </div>
      <p className="campo__ayuda" id={idAyuda}>
        Vale para el correo y la notificación. Puede llegar hasta 5 minutos después.
      </p>
      {error && (
        <p className="campo__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          {error}
        </p>
      )}
    </fieldset>
  );
}

interface PropsMinutos {
  id: string;
  minutos: MinutosPrevio;
  error?: string;
  refElegido(elemento: HTMLElement | null): void;
  alCambiar(minutos: MinutosPrevio): void;
}

/** "Cuánto antes": cuatro radios con la forma de los atajos del periodo de Seguimiento. */
function MinutosPrevioCampo({ id, minutos, error, refElegido, alCambiar }: PropsMinutos) {
  const idError = `${id}-error`;
  return (
    <fieldset className="minutos" aria-describedby={error ? idError : undefined}>
      <legend className="campo__etiqueta">Cuánto antes</legend>
      <div className="minutos__opciones">
        {MINUTOS_PREVIO.map((m) => (
          <label className="minuto" key={m}>
            <input
              type="radio"
              name={id}
              value={m}
              checked={minutos === m}
              aria-invalid={error ? true : undefined}
              ref={minutos === m ? refElegido : undefined}
              onChange={() => alCambiar(m)}
            />
            {m} min
          </label>
        ))}
      </div>
      {error && (
        <p className="campo__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          {error}
        </p>
      )}
    </fieldset>
  );
}
