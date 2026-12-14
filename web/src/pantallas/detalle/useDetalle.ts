import { useCallback, useEffect, useRef, useState } from "react";
import { type DetalleSerie, detalle, type Item } from "../../api/actividades";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { claveDe } from "../useVistaHoy";

export type CargaDetalle = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; detalle: DetalleSerie };

/** Cómo se vuelve a pedir el detalle. */
interface OpcionesCarga {
  /** Sin volver al esqueleto; un fallo deja lo que había (salvo un 404: la actividad ya no está). */
  silencioso: boolean;
  /**
   * Se lee al llegar la respuesta: si dice que sí (la ocurrencia tiene un cambio en vuelo), se
   * conserva la ocurrencia que hay en pantalla y solo se renueva lo demás.
   */
  conservarOcurrencia?: () => boolean;
}

/**
 * El detalle de la serie `id` (con la ocurrencia de `fecha`, si viene) cargado por parámetro de
 * ruta: se pide al montar y cada vez que cambian `id` o `fecha`.
 *
 * Para `useMarcado` es una "lista" de una sola fila: `fijarOcurrencia` y
 * `ocurrenciaDelServidor` solo atienden a la ocurrencia que está en pantalla (su `claveDe`), y
 * cada carga por ruta sube la `generacion`, así que la respuesta tardía de otra fecha o de otra
 * actividad no se pinta. Se recuerda la última ocurrencia que dio el servidor: a ella vuelve un
 * cambio optimista que la API rechaza.
 */
export function useDetalle(id: number, fecha: string | null) {
  const [carga, setCarga] = useState<CargaDetalle>({ estado: "cargando" });
  const ultima = useRef(0);
  const gen = useRef(0);
  const ocurrenciaServidor = useRef<Item | null>(null);

  /** Da `true` si pintó un detalle recién pedido; `false` si falló o la respuesta ya no importaba. */
  const cargar = useCallback(
    async (opciones: boolean | OpcionesCarga): Promise<boolean> => {
      const { silencioso, conservarOcurrencia } = typeof opciones === "boolean" ? { silencioso: opciones } : opciones;
      const pedida = ++ultima.current;
      if (!silencioso) setCarga({ estado: "cargando" });
      try {
        const nuevo = await detalle(id, fecha ?? undefined);
        if (pedida !== ultima.current) return false;
        if (conservarOcurrencia?.()) {
          setCarga((actual) => ({ estado: "lista", detalle: actual.estado === "lista" ? { ...nuevo, ocurrencia: actual.detalle.ocurrencia } : nuevo }));
          return true;
        }
        ocurrenciaServidor.current = nuevo.ocurrencia;
        setCarga({ estado: "lista", detalle: nuevo });
        return true;
      } catch (causa) {
        if (pedida !== ultima.current) return false;
        const error = aErrorApi(causa);
        // Un 401 ya devolvió a Entrar.
        if (error.estado !== 401 && (!silencioso || error.estado === 404)) setCarga({ estado: "error", error });
        return false;
      }
    },
    [id, fecha],
  );

  useEffect(() => {
    // Otra actividad u otra fecha: lo que esté en vuelo pertenece a la vista anterior.
    gen.current += 1;
    ocurrenciaServidor.current = null;
    void cargar(false);
    // Al salir (o cambiar de actividad), lo que responda la petición anterior ya no se pinta.
    return () => {
      ultima.current += 1;
      gen.current += 1;
    };
  }, [cargar]);

  /** Pone en pantalla la ocurrencia `clave` (si es la que se ve); si viene del servidor, también la recuerda. */
  const fijarOcurrencia = useCallback((clave: string, item: Item, delServidor: boolean) => {
    if (delServidor && ocurrenciaServidor.current && claveDe(ocurrenciaServidor.current) === clave) ocurrenciaServidor.current = item;
    setCarga((actual) =>
      actual.estado === "lista" && actual.detalle.ocurrencia && claveDe(actual.detalle.ocurrencia) === clave ? { ...actual, detalle: { ...actual.detalle, ocurrencia: item } } : actual,
    );
  }, []);

  const ocurrenciaDelServidor = useCallback((clave: string) => {
    const item = ocurrenciaServidor.current;
    return item && claveDe(item) === clave ? item : undefined;
  }, []);

  const generacion = useCallback(() => gen.current, []);
  const vigente = useCallback((g: number) => g === gen.current, []);

  return { carga, cargar, fijarOcurrencia, ocurrenciaDelServidor, generacion, vigente };
}
