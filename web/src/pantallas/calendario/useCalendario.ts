import { useCallback, useEffect, useRef, useState } from "react";
import { useAlcance } from "../../alcance/ProveedorAlcance";
import { type Alcance, calendario as pedirCalendario, type Item } from "../../api/actividades";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { claveDe, type Origen, RelojDeFilas } from "../relojDeFilas";
import { rangoDe, type Vista } from "./rango";

export type EstadoCalendario = "cargando" | "error" | "lista";

/** Lo que se pide: el rango de la vista con el alcance elegido. */
interface Consulta {
  desde: string;
  hasta: string;
  alcance: Alcance;
}

/**
 * Las actividades del periodo que se ve (`rangoDe(vista, fecha)`) con el alcance elegido.
 *
 * Espera a que el alcance esté listo y vuelve a pedir, con esqueleto, al cambiar de rango o de
 * alcance; cada consulta es una generación nueva y la respuesta tardía de una anterior se
 * descarta. `hoy` es el de la última respuesta (`null` antes de la primera).
 *
 * Además es la "lista" que necesita `useMarcado` (como `useVistaHoy` en Hoy, y con la misma
 * fusión, [`RelojDeFilas`]): cambia una fila en su lugar, recuerda el último estado del servidor
 * de cada fila (a él vuelve una reversión), sabe qué fila tiene un `PUT` en vuelo y coloca la
 * respuesta: si su fecha ya no cae en el periodo (se pospuso), la quita. Tras cada respuesta de
 * un `PUT` (marcar, reabrir, posponer, omitir, comentar; no las subtareas) vuelve a pedir el periodo en
 * silencio: un cambio de una fecha cambia otras de la misma serie (completar la de hoy corta la
 * racha, y sus atrasadas pasan a "sin resolver"), y eso no cabe en la respuesta de una sola
 * fila. Una recarga silenciosa
 * que llega tarde no pisa una fila que cambió después de que salió (ni devuelve una quitada), y
 * si conservó alguna se pide una recarga más cuando ya no quede nada en vuelo.
 */
export function useCalendario(vista: Vista, fecha: string) {
  const { alcance, listo } = useAlcance();
  const { desde, hasta } = rangoDe(vista, fecha);
  // Texto estable de la consulta: el efecto solo corre cuando de verdad cambia.
  const clave = listo ? JSON.stringify({ desde, hasta, alcance } satisfies Consulta) : null;

  const [estadoGuardado, setEstado] = useState<EstadoCalendario>("cargando");
  // La consulta a la que pertenecen `estadoGuardado`, `error` e `items` (la última que respondió).
  const [claveResuelta, setClaveResuelta] = useState<string | null>(null);
  const [error, setError] = useState<ErrorApi | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [hoy, setHoy] = useState<string | null>(null);
  // Nombre de cada festivo del rango, por fecha.
  const [festivos, setFestivos] = useState<ReadonlyMap<string, string>>(new Map());

  const consulta = useRef<Consulta | null>(null);
  const claveActual = useRef<string | null>(null);
  // Copia de lo que hay en pantalla, legible sin depender del render.
  const enPantalla = useRef<Item[]>([]);
  const ultimaPedida = useRef(0);
  const generacionActual = useRef(0);
  const reloj = useRef(new RelojDeFilas());

  const fijar = useCallback((lista: Item[]) => {
    enPantalla.current = lista;
    setItems(lista);
  }, []);

  /** Pide el periodo. Con `silencioso`, sin esqueleto, y si falla se conserva lo que había. */
  const recargar = useCallback(
    async (silencioso = false): Promise<void> => {
      const pedido = consulta.current;
      if (!pedido) return;
      const pedida = ++ultimaPedida.current;
      const claveDelPedido = claveActual.current;
      const salida = reloj.current.salida();
      if (!silencioso) setEstado("cargando");
      try {
        const respuesta = await pedirCalendario(pedido.desde, pedido.hasta, pedido.alcance);
        if (pedida !== ultimaPedida.current) return;
        // La fila que cambió después de que salió este pedido, o con un cambio en vuelo, conserva lo que hay en pantalla.
        const previa = enPantalla.current;
        const local = new Map(previa.map((i) => [claveDe(i), i]));
        const enRespuesta = new Set(respuesta.items.map(claveDe));
        fijar(reloj.current.fusionar(respuesta.items, previa, salida, local, enRespuesta));
        setHoy(respuesta.hoy);
        setFestivos(new Map(respuesta.festivos.map((f) => [f.fecha, f.nombre])));
        setError(null);
        setClaveResuelta(claveDelPedido);
        setEstado("lista");
        if (reloj.current.convergerAhora()) void recargarRef.current(true);
      } catch (causa) {
        if (pedida !== ultimaPedida.current) return;
        // Un 401 ya devolvió a Entrar; en silencio, un fallo deja la vista como estaba.
        const fallo = aErrorApi(causa);
        if (fallo.estado !== 401 && !silencioso) {
          setError(fallo);
          setClaveResuelta(claveDelPedido);
          setEstado("error");
        }
      }
    },
    [fijar],
  );
  // `recargar` se llama a sí misma (la de convergencia): por una ref, sin depender de su identidad.
  const recargarRef = useRef(recargar);
  recargarRef.current = recargar;

  useEffect(() => {
    if (clave === null) return;
    consulta.current = JSON.parse(clave) as Consulta;
    claveActual.current = clave;
    // Otro periodo u otro alcance: lo que responda de la consulta anterior ya no la toca.
    generacionActual.current += 1;
    fijar([]);
    reloj.current.reiniciar();
    void recargar(false);
    return () => {
      ultimaPedida.current += 1;
      reloj.current.olvidarConvergencia();
    };
  }, [clave, recargar, fijar]);

  // Mientras lo que hay en pantalla es de otra consulta (otro día, vista o alcance), está cargando:
  // nunca se pintan actividades de un periodo bajo el título del nuevo, ni siquiera un render.
  const estado: EstadoCalendario = clave !== null && claveResuelta === clave ? estadoGuardado : "cargando";

  /** Cambia la fila de esa clave en su lugar. */
  const ponerFila = useCallback(
    (claveFila: string, nuevo: Item, origen: Origen) => {
      reloj.current.anotarCambio(claveFila, nuevo, origen);
      fijar(enPantalla.current.map((i) => (claveDe(i) === claveFila ? nuevo : i)));
    },
    [fijar],
  );

  /** Cambia la fila de esa clave en su lugar; si es la respuesta de un `PUT` (un comentario), vuelve a pedir el periodo en silencio. */
  const modificar = useCallback(
    (claveFila: string, nuevo: Item, origen: Origen) => {
      ponerFila(claveFila, nuevo, origen);
      if (origen === "servidor") void recargar(true);
    },
    [ponerFila, recargar],
  );

  /**
   * Pone la respuesta de un `PUT` donde le toca: fuera de la vista si su fecha ya no cae en el
   * periodo (se pospuso), o en su lugar (si cambió de fecha dentro del periodo, la recarga
   * silenciosa la acomoda). Después se vuelve a pedir el periodo, salvo con `cambiaOtras` en
   * `false` (una subtarea: no cambia otras fechas).
   */
  const colocar = useCallback(
    (claveFila: string, nuevo: Item, cambiaOtras = true) => {
      const pedido = consulta.current;
      if (pedido && (nuevo.fecha_efectiva < pedido.desde || nuevo.fecha_efectiva > pedido.hasta)) {
        reloj.current.anotarQuitada(claveFila);
        fijar(enPantalla.current.filter((i) => claveDe(i) !== claveFila));
      } else {
        ponerFila(claveFila, nuevo, "servidor");
      }
      if (cambiaOtras) void recargar(true);
    },
    [fijar, ponerFila, recargar],
  );

  const generacion = useCallback(() => generacionActual.current, []);
  const vigente = useCallback((g: number) => g === generacionActual.current, []);
  const delServidor = useCallback((claveFila: string) => reloj.current.delServidor(claveFila), []);
  const ocupada = useCallback((claveFila: string) => reloj.current.ocupada(claveFila), []);
  const empezar = useCallback((claveFila: string) => {
    reloj.current.empezar(claveFila);
  }, []);
  const terminar = useCallback((claveFila: string) => {
    reloj.current.terminar(claveFila);
    // La recarga pendiente para converger, en cuanto no quede ningún `PUT` en vuelo.
    if (reloj.current.convergerAhora()) void recargarRef.current(true);
  }, []);

  return { estado, error, items, festivos, hoy, desde, hasta, recargar, modificar, colocar, generacion, vigente, delServidor, ocupada, empezar, terminar };
}
