// Los dos hooks de Seguimiento: los filtros, que viven en la URL, y la petición que los usa
// (la búsqueda del historial, o las estadísticas en la Tarea 14).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAlcance } from "../../alcance/ProveedorAlcance";
import { type Alcance, fechaDeHoy } from "../../api/actividades";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import type { EstadoFiltro, FiltrosSeguimiento } from "../../api/seguimiento";
import { diasEntre, fechaValida, sumarDias } from "../../fechas";
import { rangoDe } from "../calendario/rango";
import { ESTADOS } from "./textos";

/** Periodo de seguimiento: 366 días como máximo. */
export const DIAS_MAXIMOS = 366;
/** Texto de búsqueda: hasta 100 caracteres. */
export const TEXTO_MAXIMO = 100;

/** Los campos de los filtros (los mismos nombres que la API da en `campo` de un 422). */
export type CampoFiltro = keyof FiltrosSeguimiento;
const CAMPOS: readonly CampoFiltro[] = ["desde", "hasta", "texto", "categoria", "estado"];

export type Atajo = "ultimos30" | "semana" | "mes" | "mesPasado" | "anio";

/** Los atajos del periodo, en el orden de la hoja de filtros, con su nombre. */
export const ATAJOS: readonly [Atajo, string][] = [
  ["ultimos30", "Últimos 30 días"],
  ["semana", "Esta semana"],
  ["mes", "Este mes"],
  ["mesPasado", "Mes pasado"],
  ["anio", "Este año"],
];

/**
 * El periodo de un atajo según hoy. Todos terminan hoy salvo "Mes pasado"; la semana empieza en
 * lunes, como en el calendario; "Este año" se recorta a 366 días.
 */
export function rangoDeAtajo(atajo: Atajo, hoy: string): { desde: string; hasta: string } {
  switch (atajo) {
    case "ultimos30":
      return { desde: sumarDias(hoy, -29), hasta: hoy };
    case "semana":
      return { desde: rangoDe("semana", hoy).desde, hasta: hoy };
    case "mes":
      return { desde: `${hoy.slice(0, 8)}01`, hasta: hoy };
    case "mesPasado": {
      const ultimo = sumarDias(`${hoy.slice(0, 8)}01`, -1);
      return { desde: `${ultimo.slice(0, 8)}01`, hasta: ultimo };
    }
    case "anio": {
      const primero = `${hoy.slice(0, 4)}-01-01`;
      const tope = sumarDias(hoy, -(DIAS_MAXIMOS - 1));
      return { desde: primero > tope ? primero : tope, hasta: hoy };
    }
  }
}

/** El atajo que corresponde al periodo, si alguno. */
export function atajoDe(desde: string, hasta: string, hoy: string): Atajo | null {
  return ATAJOS.map(([a]) => a).find((a) => {
    const r = rangoDeAtajo(a, hoy);
    return r.desde === desde && r.hasta === hasta;
  }) ?? null;
}

/** Lo que dice la URL, ya validado: lo que no se entiende se ignora (y el periodo cae en los últimos 30 días). */
function leerUrl(parametros: URLSearchParams, hoy: string): FiltrosSeguimiento {
  const porOmision = rangoDeAtajo("ultimos30", hoy);
  const desde = parametros.get("desde");
  const hasta = parametros.get("hasta");
  const conFechas = desde !== null && hasta !== null && fechaValida(desde) && fechaValida(hasta);
  const filtros: FiltrosSeguimiento = conFechas ? { desde, hasta } : porOmision;
  const texto = parametros.get("texto");
  if (texto !== null && texto.trim() !== "") filtros.texto = texto.slice(0, TEXTO_MAXIMO);
  const categoria = parametros.get("categoria");
  if (categoria === "ninguna") filtros.categoria = "ninguna";
  else if (categoria !== null && /^[1-9]\d*$/.test(categoria)) filtros.categoria = Number(categoria);
  const estado = parametros.get("estado");
  const conocido = ESTADOS.find(([e]) => e === estado)?.[0];
  if (conocido) filtros.estado = conocido;
  return filtros;
}

/** Los filtros como parámetros de la URL (en el orden de la API; sin lo vacío). */
export function consultaDe(f: FiltrosSeguimiento): URLSearchParams {
  const p = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
  if (f.texto !== undefined && f.texto.trim() !== "") p.set("texto", f.texto);
  if (f.categoria !== undefined) p.set("categoria", String(f.categoria));
  if (f.estado !== undefined) p.set("estado", f.estado);
  return p;
}

/** El periodo no se puede pedir: el error va en "Hasta" (como lo marca la API). */
function erroresDelPeriodo(desde: string, hasta: string): Partial<Record<CampoFiltro, string>> {
  if (hasta < desde) return { hasta: "«Hasta» no puede ser anterior a «Desde»." };
  if (diasEntre(desde, hasta) + 1 > DIAS_MAXIMOS) return { hasta: `El periodo pasa de ${DIAS_MAXIMOS} días.` };
  return {};
}

/** Un cambio de filtros: `null` quita ese filtro. */
export type CambioFiltros = Partial<{ desde: string; hasta: string; texto: string | null; categoria: number | "ninguna" | null; estado: EstadoFiltro | null }>;

/**
 * Los filtros comunes de Seguimiento (historial, estadísticas y descargas), leídos y escritos en
 * la URL (`?desde&hasta&texto&categoria&estado`): recargar o compartir el enlace conserva la
 * búsqueda. Sin periodo en la URL, los últimos 30 días. Un cambio reemplaza la entrada del
 * historial del navegador (escribir no llena el botón Atrás).
 *
 * `validos` son los filtros que se pueden pedir, o `null` si el periodo está mal (y `errores`
 * dice por qué, en su campo).
 */
export function useFiltrosSeguimiento() {
  const [parametros, setParametros] = useSearchParams();
  const hoy = fechaDeHoy();
  const texto = parametros.toString();
  // Mismo texto de la URL, mismo objeto: los efectos que dependen de él no corren de más.
  const filtros = useMemo(() => leerUrl(new URLSearchParams(texto), hoy), [texto, hoy]);
  const errores = erroresDelPeriodo(filtros.desde, filtros.hasta);
  const validos = Object.keys(errores).length === 0 ? filtros : null;

  const cambiar = useCallback(
    (cambio: CambioFiltros) => {
      setParametros(
        (actuales) => {
          const nuevos: FiltrosSeguimiento = { ...leerUrl(actuales, hoy) };
          for (const [clave, valor] of Object.entries(cambio)) {
            if (valor === null || valor === undefined) delete nuevos[clave as CampoFiltro];
            else Object.assign(nuevos, { [clave]: valor });
          }
          return consultaDe(nuevos);
        },
        { replace: true },
      );
    },
    [setParametros, hoy],
  );

  /** Quita texto, categoría y estado; el periodo se queda. */
  const quitarFiltros = useCallback(() => cambiar({ texto: null, categoria: null, estado: null }), [cambiar]);
  const ponerAtajo = useCallback((atajo: Atajo) => cambiar(rangoDeAtajo(atajo, hoy)), [cambiar, hoy]);

  const hayFiltros = filtros.texto !== undefined || filtros.categoria !== undefined || filtros.estado !== undefined;
  return { filtros, validos, errores, hoy, hayFiltros, cambiar, quitarFiltros, ponerAtajo, consulta: texto ? `?${texto}` : "" };
}

/** Cómo va una petición de Seguimiento. `inactiva`: no hay nada que pedir (filtros inválidos u otra pestaña). */
export type EstadoSeguimiento = "inactiva" | "cargando" | "error" | "lista";

export interface ResultadoSeguimiento<T> {
  estado: EstadoSeguimiento;
  datos: T | null;
  error: ErrorApi | null;
  /** Repite la petición (tras un fallo). */
  recargar(): void;
}

interface Respuesta<T> {
  clave: string;
  intento: number;
  datos: T | null;
  error: ErrorApi | null;
}

/**
 * Pide `pedirDatos(filtros, alcance)` con el alcance elegido, cuando ya está listo, y vuelve a
 * pedir al cambiar los filtros o el alcance. Con `filtros` en `null` no pide nada. La respuesta
 * de una consulta anterior que llega tarde se descarta (como en `useCalendario`), y mientras lo
 * que se tiene es de otra consulta el estado es `cargando`: nunca se pinta un resultado bajo
 * filtros que no son los suyos.
 */
export function useSeguimiento<T>(pedirDatos: (f: FiltrosSeguimiento, alcance: Alcance) => Promise<T>, filtros: FiltrosSeguimiento | null): ResultadoSeguimiento<T> {
  const { alcance, listo } = useAlcance();
  const clave = listo && filtros ? JSON.stringify({ filtros, alcance }) : null;
  const [intento, setIntento] = useState(0);
  const [respuesta, setRespuesta] = useState<Respuesta<T> | null>(null);
  // La función puede ser nueva en cada render; la petición usa la última.
  const pedirRef = useRef(pedirDatos);
  pedirRef.current = pedirDatos;

  useEffect(() => {
    if (clave === null) return;
    let vigente = true;
    const consulta = JSON.parse(clave) as { filtros: FiltrosSeguimiento; alcance: Alcance };
    pedirRef.current(consulta.filtros, consulta.alcance).then(
      (datos) => {
        if (vigente) setRespuesta({ clave, intento, datos, error: null });
      },
      (causa: unknown) => {
        const error = aErrorApi(causa);
        // Un 401 ya devolvió a Entrar.
        if (vigente && error.estado !== 401) setRespuesta({ clave, intento, datos: null, error });
      },
    );
    return () => {
      vigente = false;
    };
  }, [clave, intento]);

  const recargar = useCallback(() => setIntento((n) => n + 1), []);
  const actual = respuesta && respuesta.clave === clave && respuesta.intento === intento ? respuesta : null;
  const estado: EstadoSeguimiento = filtros === null ? "inactiva" : !actual ? "cargando" : actual.error ? "error" : "lista";
  return { estado, datos: actual?.datos ?? null, error: actual?.error ?? null, recargar };
}

/** El error de un 422 que la API puso en un campo de los filtros, para mostrarlo ahí. */
export function erroresDeCampo(error: ErrorApi | null): Partial<Record<CampoFiltro, string>> {
  if (!error || error.estado !== 422 || !error.campo) return {};
  const campo = CAMPOS.find((c) => c === error.campo);
  return campo ? { [campo]: error.mensaje } : {};
}
