import { useCallback, useEffect, useRef, useState } from "react";
import { type Alcance, type Atraso, hoy, type Item, type VistaHoy } from "../api/actividades";
import { aErrorApi, type ErrorApi } from "../api/cliente";
import { hoyEnOficina } from "../fechas";
import { claveDe, type Origen, RelojDeFilas } from "./relojDeFilas";

export { claveDe, type Origen } from "./relojDeFilas";

/** Tras cuánto tiempo sin cargar se vuelve a pedir la lista al regresar a la pestaña. */
export const RECARGA_AL_VOLVER_MS = 5 * 60_000;
/** Cada cuánto se mira si ya cambió el día (con la pestaña a la vista). */
const REVISAR_DIA_MS = 60_000;

export type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; vista: VistaHoy };

/**
 * La lista de "Hoy" y la fusión con las recargas ([`RelojDeFilas`], compartido con el
 * calendario): una respuesta de `GET /api/hoy` que llega tarde no pisa un cambio más nuevo de
 * una fila (que sigue en su sección y lugar), y si se conservó alguna, se pide UNA recarga más
 * cuando ya no quede nada en vuelo, para converger. A lo último conocido del servidor de cada
 * fila vuelve una reversión.
 *
 * `alcance` dice de quién es la lista; al cambiar se pide de nuevo, con esqueleto. Con `null`
 * (el alcance aún no se puede usar) no se pide nada y la vista sigue cargando. Cada alcance es
 * una generación (`generacion`): quien guarda una fila la anota al salir y, si al volver la
 * generación ya es otra (`vigente`), su respuesta no toca la vista nueva.
 *
 * Una fila que se quita (`quitar`, p. ej. pospuesta a otro día) tampoco vuelve con una recarga
 * que salió antes: se descarta y se pide la de convergencia.
 *
 * El atraso de cada fila (la racha de su serie) solo lo calcula `GET /api/hoy`; la respuesta de
 * un `PUT` lo trae en `null`. Mientras la fila siga abierta (pendiente o atrasada, sin posponer),
 * conserva el de la última carga: marcar una subtarea, comentar o reabrir no borran la marca.
 */
export function useVistaHoy(alcance: Alcance | null = { tipo: "yo" }) {
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  // El alcance con que se pide, legible desde `cargar` sin volver a crearla (la recarga de
  // convergencia y la de volver a la pestaña usan siempre el actual).
  const alcanceActual = useRef<Alcance | null>(alcance);
  const claveAlcance = alcance === null ? null : JSON.stringify(alcance);
  // Copia de la lista en pantalla, legible al fusionar sin depender del render.
  const enPantalla = useRef<VistaHoy | null>(null);
  const ultimaPedida = useRef(0);
  const ultimaCarga = useRef(0);
  // El día (en la oficina) en que se hizo la última carga: si cambia, la lista es de ayer.
  const diaDeCarga = useRef("");
  // Para la línea "Lista de las 08:10": cuándo se cargó y si la última recarga falló.
  const [cargadaA, setCargadaA] = useState<number | null>(null);
  const [falloAlActualizar, setFalloAlActualizar] = useState(false);
  const reloj = useRef(new RelojDeFilas());
  const generacionActual = useRef(0);
  // El atraso de cada fila según la última carga (no según respuestas de PUT ni lo optimista).
  const atrasos = useRef(new Map<string, Atraso | null>());

  /** La fila con el atraso conocido si sigue abierta; resuelta (hecha, omitida, pospuesta), sin él. */
  const conAtraso = useCallback((clave: string, item: Item): Item => {
    const abierta = (item.situacion === "pendiente" || item.situacion === "atrasada") && !item.pospuesta;
    const atraso = abierta ? (item.atraso ?? atrasos.current.get(clave) ?? null) : null;
    return atraso === item.atraso ? item : { ...item, atraso };
  }, []);

  const fijar = useCallback((nueva: Carga) => {
    enPantalla.current = nueva.estado === "lista" ? nueva.vista : enPantalla.current;
    setCarga(nueva);
  }, []);

  /** Con `silencioso`, sin esqueleto, y si falla se conserva lo que había. */
  const cargar = useCallback(
    async (silencioso: boolean): Promise<void> => {
      const alcancePedido = alcanceActual.current;
      if (alcancePedido === null) return;
      const pedida = ++ultimaPedida.current;
      const salida = reloj.current.salida();
      if (!silencioso) fijar({ estado: "cargando" });
      try {
        const vista = await hoy(alcancePedido);
        if (pedida !== ultimaPedida.current) return;
        ultimaCarga.current = Date.now();
        diaDeCarga.current = hoyEnOficina();
        setCargadaA(ultimaCarga.current);
        setFalloAlActualizar(false);
        atrasos.current = new Map([...vista.atrasadas, ...vista.del_dia].map((i) => [claveDe(i), i.atraso]));
        const anterior = enPantalla.current;
        const local = new Map([...(anterior?.atrasadas ?? []), ...(anterior?.del_dia ?? [])].map((i) => [claveDe(i), i]));
        const enRespuesta = new Set([...vista.atrasadas, ...vista.del_dia].map(claveDe));
        // Cada sección por separado: una fila conservada sigue en la suya.
        const fusionar = (lista: Item[], previa: Item[]) => reloj.current.fusionar(lista, previa, salida, local, enRespuesta);
        fijar({
          estado: "lista",
          vista: { ...vista, atrasadas: fusionar(vista.atrasadas, anterior?.atrasadas ?? []), del_dia: fusionar(vista.del_dia, anterior?.del_dia ?? []) },
        });
        intentarConverger();
      } catch (causa) {
        if (pedida !== ultimaPedida.current) return;
        // Un 401 ya devolvió a Entrar; en silencio, un fallo deja la lista como estaba.
        const error = aErrorApi(causa);
        if (error.estado === 401) return;
        if (!silencioso) fijar({ estado: "error", error });
        else setFalloAlActualizar(true);
      }
    },
    // `intentarConverger` (abajo) solo usa refs y `cargar`, que no cambia entre renders.
    [fijar],
  );

  /** La recarga pendiente para converger, en cuanto no quede ningún `PUT` en vuelo. */
  function intentarConverger() {
    if (reloj.current.convergerAhora()) void cargar(true);
  }

  useEffect(() => {
    const anterior = alcanceActual.current;
    alcanceActual.current = claveAlcance === null ? null : (JSON.parse(claveAlcance) as Alcance);
    // Con otro alcance la lista en pantalla es de otras personas: no se fusiona con la nueva, y
    // lo que responda de la anterior ya no la toca.
    if (anterior !== null && claveAlcance !== JSON.stringify(anterior)) {
      enPantalla.current = null;
      atrasos.current = new Map();
      generacionActual.current += 1;
    }
    void cargar(false);
    return () => {
      // Al desmontar (o cambiar de alcance), ninguna respuesta pendiente se pinta ni se pide la
      // de convergencia.
      ultimaPedida.current += 1;
      reloj.current.olvidarConvergencia();
    };
  }, [cargar, claveAlcance]);

  useEffect(() => {
    const alCambiarVisibilidad = () => {
      if (document.visibilityState !== "visible") return;
      if (ultimaCarga.current > 0 && (Date.now() - ultimaCarga.current > RECARGA_AL_VOLVER_MS || hoyEnOficina() !== diaDeCarga.current)) void cargar(true);
    };
    document.addEventListener("visibilitychange", alCambiarVisibilidad);
    // Con la pestaña siempre a la vista no hay "volver": se mira si ya es otro día.
    const reloj = setInterval(() => {
      if (document.visibilityState === "visible" && ultimaCarga.current > 0 && hoyEnOficina() !== diaDeCarga.current) void cargar(true);
    }, REVISAR_DIA_MS);
    return () => {
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", alCambiarVisibilidad);
    };
  }, [cargar]);

  /** Cambia la fila de esa clave en su lugar (no la mueve de sección) y lo anota. */
  const modificar = useCallback(
    (clave: string, cambio: Item, origen: Origen) => {
      const nuevo = conAtraso(clave, cambio);
      reloj.current.anotarCambio(clave, nuevo, origen);
      const actual = enPantalla.current;
      if (!actual) return;
      const cambiar = (lista: Item[]) => lista.map((item) => (claveDe(item) === clave ? nuevo : item));
      fijar({ estado: "lista", vista: { ...actual, atrasadas: cambiar(actual.atrasadas), del_dia: cambiar(actual.del_dia) } });
    },
    [fijar, conAtraso],
  );

  /** Quita la fila de esa clave de la vista (dejó de ser de hoy) y lo anota. */
  const quitar = useCallback(
    (clave: string) => {
      reloj.current.anotarQuitada(clave);
      const actual = enPantalla.current;
      if (!actual) return;
      const sin = (lista: Item[]) => lista.filter((item) => claveDe(item) !== clave);
      fijar({ estado: "lista", vista: { ...actual, atrasadas: sin(actual.atrasadas), del_dia: sin(actual.del_dia) } });
    },
    [fijar],
  );

  /**
   * Pone la respuesta de un `PUT` donde le toca: fuera de la vista si su fecha ya no es de hoy
   * ni anterior (se pospuso); en su lugar si sigue en la misma sección; y si cambió de sección
   * (p. ej. al deshacer un posponer vuelve a una fecha pasada), en su lugar y con una recarga
   * silenciosa que la acomoda.
   */
  const colocar = useCallback(
    (clave: string, nuevo: Item) => {
      const actual = enPantalla.current;
      if (actual && nuevo.fecha_efectiva > actual.fecha) return quitar(clave);
      modificar(clave, nuevo, "servidor");
      if (!actual) return;
      // Vuelve a Hoy una fila que ya no estaba (deshacer un posponer desde el aviso): se recarga.
      if (![...actual.atrasadas, ...actual.del_dia].some((i) => claveDe(i) === clave)) return void cargar(true);
      const estabaAtrasada = actual.atrasadas.some((i) => claveDe(i) === clave);
      // Atrasada es la que ya venció; dentro de su plazo sigue entre las de hoy.
      const vaAtrasada = nuevo.vence < actual.fecha;
      if (estabaAtrasada !== vaAtrasada) void cargar(true);
    },
    [quitar, modificar, cargar],
  );

  /** La generación (el alcance) de la vista en pantalla. */
  const generacion = useCallback(() => generacionActual.current, []);

  /** Lo que salió en la generación `g` todavía es de la vista en pantalla. */
  const vigente = useCallback((g: number) => g === generacionActual.current, []);

  /** Último estado de la fila conocido del servidor (lo que hay "debajo" de lo optimista). */
  const delServidor = useCallback((clave: string) => reloj.current.delServidor(clave), []);

  /** Hay un `PUT` en vuelo para esa fila. */
  const ocupada = useCallback((clave: string) => reloj.current.ocupada(clave), []);

  const empezar = useCallback((clave: string) => {
    reloj.current.empezar(clave);
  }, []);

  const terminar = useCallback((clave: string) => {
    reloj.current.terminar(clave);
    intentarConverger();
  }, []);

  return { carga, cargadaA, falloAlActualizar, cargar, modificar, quitar, colocar, generacion, vigente, delServidor, ocupada, empezar, terminar };
}
