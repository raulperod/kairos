import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { enviarNotificacionPrueba, enviarPrueba, horasDeEspera, type NotificacionPruebaEnviada, type PruebaEnviada } from "../../api/avisos";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { Icono, type NombreIcono } from "../../componentes/Icono";
import { Nota } from "../../componentes/Nota";

const MINUTO_MS = 60_000;
const DIA_MS = 24 * 60 * MINUTO_MS;
/** Espera mínima tras un 202: la API cuenta 10 minutos desde el envío, que fue casi ahora. */
export const MINIMO_TRAS_ENVIO_MS = 10 * MINUTO_MS;
/** Espera mínima tras un 429: no se sabe cuánto falta en realidad, pero el mensaje se ve un rato. */
export const MINIMO_TRAS_429_MS = 60_000;
/** El 422 de la notificación de prueba sin ningún navegador (maqueta de la fase 5, C7). */
const SIN_EQUIPOS = "Activa las notificaciones en este navegador primero.";

function enMinutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Cuánto esperar para poder pedir otra prueba, desde que llegó la respuesta. Las horas vienen
 * en la hora de la oficina y el reloj del dispositivo puede ir desfasado o en otra zona, así
 * que se espera hasta `otra_desde` según ese reloj, pero:
 * - nunca menos de `minimoMs` (10 minutos tras un 202, 60 s tras un 429), aunque el reloj diga
 *   que esa hora ya pasó;
 * - nunca más que lo que va de `enviado_a_las` a `otra_desde` (de 10 a 11 minutos), aunque el
 *   reloj vaya horas atrás: el botón no queda bloqueado para siempre.
 * `otra_desde` pasada la medianoche (23:55 → 00:05) es la de mañana. Si aun así el botón se
 * libera antes de tiempo, la API responde otro 429 y se vuelve a esperar.
 */
export function esperaHastaOtra({ enviado_a_las, otra_desde }: PruebaEnviada, minimoMs: number, ahora = new Date()): number {
  const topeMs = Math.max(minimoMs, ((((enMinutos(otra_desde) - enMinutos(enviado_a_las)) * MINUTO_MS) % DIA_MS) + DIA_MS) % DIA_MS);
  const objetivo = new Date(ahora);
  objetivo.setHours(Math.floor(enMinutos(otra_desde) / 60), enMinutos(otra_desde) % 60, 0, 0);
  let falta = objetivo.getTime() - ahora.getTime();
  // La hora más cercana a ahora: "00:05" a las 23:58 es la de mañana; "23:58" a las 00:02, la de ayer.
  if (falta < -DIA_MS / 2) falta += DIA_MS;
  if (falta > DIA_MS / 2) falta -= DIA_MS;
  return Math.min(topeMs, Math.max(minimoMs, falta));
}

const hora = (h: string) => <span className="registro">{h}</span>;

/** Lo que cambia entre la prueba del correo y la de la notificación. */
interface Clase<T extends PruebaEnviada> {
  enviar(): Promise<T>;
  boton: string;
  icono: NombreIcono;
  /** El texto del botón mientras sale (distinto en cada uno: los dos están juntos). */
  enviando: string;
  /** Lo que se anuncia al pulsarlo. */
  anuncioEnviando: string;
  /** La nota tras el 202 y su versión para la región viva. */
  enviada(r: T): { nota: ReactNode; anuncio: string };
  /** "uno"/"otro" (el correo) o "una"/"otra" (la notificación). */
  uno: string;
  otro: string;
  /** El mensaje de un fallo que no es 401, 409 ni 429 (por omisión, el de la API). */
  mensajeDeError?(fallo: ErrorApi): string;
}

type Resultado<T> =
  | { tipo: "enviada"; respuesta: T }
  | { tipo: "demasiadas"; horas: PruebaEnviada }
  /** 409: otra petición lo está enviando; el mensaje de la API, sin alarma. */
  | { tipo: "aviso"; mensaje: string }
  /** 422, 502 u otro fallo: como el error de un campo. */
  | { tipo: "error"; mensaje: string };

/**
 * Un botón de prueba y lo que se dice bajo él. Mientras sale, el mismo botón dice "Enviando…" y
 * conserva el foco (`aria-busy` y `aria-disabled`, no `disabled`), como "Descargar PDF" de
 * Seguimiento. Enviado o con 429, queda `aria-disabled` hasta la hora que da la API, con un
 * temporizador del navegador. Todo se anuncia en la región viva de Mi cuenta (`anunciar`); un
 * fallo, además, como alerta bajo los botones.
 */
function usePrueba<T extends PruebaEnviada>(clase: Clase<T>, anunciar: (mensaje: string) => void, alFallar?: (fallo: ErrorApi) => void) {
  const id = useId();
  const idDescripcion = `${id}-descripcion`;
  const [enviando, setEnviando] = useState(false);
  const [bloqueado, setBloqueado] = useState(false);
  const [resultado, setResultado] = useState<Resultado<T> | null>(null);
  // Al día aunque el estado aún no se haya pintado (dos clics seguidos).
  const ocupado = useRef(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(temporizador.current), []);

  function bloquearHasta(horas: PruebaEnviada, minimoMs: number, alLiberar: () => void) {
    ocupado.current = true;
    setBloqueado(true);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => {
      ocupado.current = false;
      setBloqueado(false);
      alLiberar();
    }, esperaHastaOtra(horas, minimoMs));
  }

  async function enviar() {
    if (ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    setResultado(null);
    anunciar(clase.anuncioEnviando);
    try {
      const respuesta = await clase.enviar();
      setResultado({ tipo: "enviada", respuesta });
      anunciar(clase.enviada(respuesta).anuncio);
      bloquearHasta(respuesta, MINIMO_TRAS_ENVIO_MS, () => undefined);
    } catch (causa) {
      const fallo = aErrorApi(causa);
      const horas = horasDeEspera(fallo);
      ocupado.current = false;
      if (horas) {
        setResultado({ tipo: "demasiadas", horas });
        anunciar(`Ya te enviamos ${clase.uno} a las ${horas.enviado_a_las}. Puedes pedir ${clase.otro} desde las ${horas.otra_desde}.`);
        bloquearHasta(horas, MINIMO_TRAS_429_MS, () => setResultado(null));
      } else if (fallo.estado === 409) {
        setResultado({ tipo: "aviso", mensaje: fallo.mensaje });
        anunciar(fallo.mensaje);
      } else if (fallo.estado !== 401) {
        setResultado({ tipo: "error", mensaje: clase.mensajeDeError?.(fallo) ?? fallo.mensaje });
        anunciar("");
        alFallar?.(fallo);
      }
    } finally {
      setEnviando(false);
    }
  }

  // Lo que hay bajo el botón lo describe; la nota de "enviada" no, y su espera solo mientras dura.
  const conDescripcion = resultado !== null && (resultado.tipo !== "enviada" || bloqueado);

  const boton = (
    <button
      className="boton boton--secundario"
      type="button"
      aria-busy={enviando || undefined}
      aria-disabled={enviando || bloqueado || undefined}
      aria-describedby={conDescripcion ? idDescripcion : undefined}
      onClick={() => void enviar()}
    >
      {enviando ? <span className="giro" aria-hidden="true" /> : <Icono nombre={clase.icono} />}
      {enviando ? clase.enviando : clase.boton}
    </button>
  );

  const explicacion = resultado && (
    <>
      {resultado.tipo === "enviada" && (
        <>
          <Nota>{clase.enviada(resultado.respuesta).nota}</Nota>
          {bloqueado && (
            <p className="campo__ayuda" id={idDescripcion}>
              Puedes pedir {clase.otro} desde las {hora(resultado.respuesta.otra_desde)}.
            </p>
          )}
        </>
      )}
      {resultado.tipo === "demasiadas" && (
        <p className="campo__ayuda" id={idDescripcion}>
          Ya te enviamos {clase.uno} a las {hora(resultado.horas.enviado_a_las)}. Puedes pedir {clase.otro} desde las {hora(resultado.horas.otra_desde)}.
        </p>
      )}
      {resultado.tipo === "aviso" && (
        <p className="campo__ayuda" id={idDescripcion}>
          {resultado.mensaje}
        </p>
      )}
      {resultado.tipo === "error" && (
        <p className="campo__error" id={idDescripcion} role="alert">
          <Icono nombre="alerta" chico />
          {resultado.mensaje}
        </p>
      )}
    </>
  );

  return { boton, explicacion };
}

const CORREO: Clase<PruebaEnviada> = {
  enviar: enviarPrueba,
  boton: "Enviarme un correo de prueba",
  icono: "sobre",
  enviando: "Enviando el correo…",
  anuncioEnviando: "Enviando el correo de prueba…",
  enviada: ({ enviado_a_las }) => ({
    nota: <>Te lo enviamos a las {hora(enviado_a_las)}. Puede tardar unos minutos; si no lo ves, revisa spam y promociones.</>,
    anuncio: `Te lo enviamos a las ${enviado_a_las}. Puede tardar unos minutos; si no lo ves, revisa spam y promociones.`,
  }),
  uno: "uno",
  otro: "otro",
};

/** "a tus 2 navegadores" o, con uno solo, "a 1 navegador" ("equipo" queda para el de trabajo). */
function aTusEquipos(equipos: number): string {
  return equipos === 1 ? "a 1 navegador" : `a tus ${equipos} navegadores`;
}

const NOTIFICACION: Clase<NotificacionPruebaEnviada> = {
  enviar: enviarNotificacionPrueba,
  boton: "Enviarme una notificación de prueba",
  icono: "campana",
  enviando: "Enviando la notificación…",
  anuncioEnviando: "Enviando la notificación de prueba…",
  enviada: ({ enviado_a_las, equipos }) => ({
    nota: (
      <>
        La enviamos a las {hora(enviado_a_las)} {aTusEquipos(equipos)}. Si no aparece, revisa que el modo <em>No molestar</em> esté apagado.
      </>
    ),
    anuncio: `La enviamos a las ${enviado_a_las} ${aTusEquipos(equipos)}. Si no aparece, revisa que el modo No molestar esté apagado.`,
  }),
  uno: "una",
  otro: "otra",
  mensajeDeError: (fallo) => (fallo.estado === 422 ? SIN_EQUIPOS : fallo.mensaje),
};

interface Props {
  anunciar(mensaje: string): void;
  /** La notificación de prueba respondió 422: el servidor ya no tiene equipos de esta persona. */
  alNotificacionSinEquipos?(): void;
}

/**
 * "Pruebas": el correo y la notificación de prueba, juntos (maqueta de la fase 5, §4). Cada uno
 * con su espera y sus mensajes, que van debajo de los dos botones.
 */
export function Pruebas({ anunciar, alNotificacionSinEquipos }: Props) {
  const correo = usePrueba(CORREO, anunciar);
  const notificacion = usePrueba(NOTIFICACION, anunciar, (fallo) => {
    if (fallo.estado === 422) alNotificacionSinEquipos?.();
  });
  return (
    // Plegadas: se usan una vez para comprobar que llegan (crítica del 2026-11-27).
    <details className="prueba plegable">
      <summary className="plegable__resumen">
        <span className="plegable__titulo">Pruebas</span>
        <span className="plegable__texto">Comprueba que tus avisos llegan, sin esperar a mañana.</span>
        <Icono nombre="abajo" clase="plegable__flecha" />
      </summary>
      <p className="prueba__texto">Usan lo último que guardaste.</p>
      <div className="pruebas__botones">
        {correo.boton}
        {notificacion.boton}
      </div>
      {(correo.explicacion || notificacion.explicacion) && (
        <div className="prueba__acciones">
          {correo.explicacion}
          {notificacion.explicacion}
        </div>
      )}
    </details>
  );
}
