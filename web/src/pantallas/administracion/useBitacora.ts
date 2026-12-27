// Lógica de la bitácora: filtros en la URL (periodo, persona y tipo) y las páginas de entradas
// con "Cargar más".
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fechaDeHoy } from "../../api/actividades";
import { bitacora, type EntradaBitacora, type GrupoBitacora } from "../../api/auditoria";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { diasEntre, fechaValida, sumarDias } from "../../fechas";
import { DIAS_MAXIMOS } from "../seguimiento/useSeguimiento";

/** Días del periodo por omisión: los últimos 7, hoy incluido. */
export const DIAS_POR_OMISION = 7;

/**
 * Los tipos del filtro, en el orden de la lista, con su nombre. "Todos los cambios" es lo mismo
 * que el atajo "Solo cambios": un solo parámetro de la URL (`grupo=cambios`).
 */
export const GRUPOS: readonly [GrupoBitacora, string][] = [
  ["cambios", "Todos los cambios"],
  ["sesiones", "Sesiones"],
  ["consultas", "Consultas y exportaciones"],
  ["cuentas", "Cuentas"],
  ["actividades", "Actividades"],
  ["ocurrencias", "Fechas de actividades"],
  ["categorias", "Categorías"],
  ["conexiones", "Conexiones de IA"],
  ["ausencias", "Ausencias"],
  ["festivos", "Festivos"],
  ["respaldo", "Respaldo"],
];

export interface FiltrosBitacora {
  desde: string;
  hasta: string;
  usuario?: number;
  grupo?: GrupoBitacora;
}

export type CampoBitacora = keyof FiltrosBitacora;
export type CambioBitacora = Partial<{ desde: string; hasta: string; usuario: number | null; grupo: GrupoBitacora | null }>;

/** Lo que dice la URL, ya validado: lo que no se entiende se ignora. */
function leerUrl(p: URLSearchParams, hoy: string): FiltrosBitacora {
  const desde = p.get("desde");
  const hasta = p.get("hasta");
  const conFechas = desde !== null && hasta !== null && fechaValida(desde) && fechaValida(hasta);
  const f: FiltrosBitacora = conFechas ? { desde, hasta } : { desde: sumarDias(hoy, -(DIAS_POR_OMISION - 1)), hasta: hoy };
  const usuario = p.get("usuario");
  if (usuario !== null && /^[1-9]\d*$/.test(usuario)) f.usuario = Number(usuario);
  const grupo = GRUPOS.find(([g]) => g === p.get("grupo"))?.[0];
  if (grupo) f.grupo = grupo;
  return f;
}

function aUrl(f: FiltrosBitacora): URLSearchParams {
  const p = new URLSearchParams({ desde: f.desde, hasta: f.hasta });
  if (f.usuario !== undefined) p.set("usuario", String(f.usuario));
  if (f.grupo !== undefined) p.set("grupo", f.grupo);
  return p;
}

/** El periodo no se puede pedir: el error va en "Hasta" (como lo marca la API). */
function erroresDelPeriodo(desde: string, hasta: string): Partial<Record<CampoBitacora, string>> {
  if (hasta < desde) return { hasta: "«Hasta» no puede ser anterior a «Desde»." };
  if (diasEntre(desde, hasta) + 1 > DIAS_MAXIMOS) return { hasta: `El periodo pasa de ${DIAS_MAXIMOS} días.` };
  return {};
}

/**
 * Los filtros de la bitácora en la URL (`?desde&hasta&usuario&grupo`): sin periodo, los últimos
 * 7 días. Un cambio reemplaza la entrada del historial del navegador. `validos` es `null` si el
 * periodo está mal (y `errores` dice por qué).
 */
export function useFiltrosBitacora() {
  const [parametros, setParametros] = useSearchParams();
  const hoy = fechaDeHoy();
  const texto = parametros.toString();
  const filtros = useMemo(() => leerUrl(new URLSearchParams(texto), hoy), [texto, hoy]);
  const errores = erroresDelPeriodo(filtros.desde, filtros.hasta);
  const validos = Object.keys(errores).length === 0 ? filtros : null;

  const cambiar = useCallback(
    (cambio: CambioBitacora) => {
      setParametros(
        (actuales) => {
          const nuevos: FiltrosBitacora = { ...leerUrl(actuales, hoy) };
          for (const [clave, valor] of Object.entries(cambio)) {
            if (valor === null || valor === undefined) delete nuevos[clave as CampoBitacora];
            else Object.assign(nuevos, { [clave]: valor });
          }
          return aUrl(nuevos);
        },
        { replace: true },
      );
    },
    [setParametros, hoy],
  );
  const quitarFiltros = useCallback(() => cambiar({ usuario: null, grupo: null }), [cambiar]);

  return { filtros, validos, errores, hoy, cambiar, quitarFiltros, hayFiltros: filtros.usuario !== undefined || filtros.grupo !== undefined };
}

type Carga =
  | { estado: "inactiva" }
  | { estado: "cargando" }
  | { estado: "error"; error: ErrorApi }
  | { estado: "lista"; entradas: EntradaBitacora[]; siguiente: number | null; mas: "listo" | "cargando" | ErrorApi };

/** "Se ven 52 entradas." / "No hay entradas en este periodo." */
function anuncioDe(n: number): string {
  if (n === 0) return "No hay entradas en este periodo.";
  return n === 1 ? "Se ve 1 entrada." : `Se ven ${n} entradas.`;
}

/**
 * Las entradas de los filtros (`filtros` es el mismo objeto mientras la URL no cambie): la
 * primera página al cambiar los filtros y las siguientes con
 * `cargarMas` (se agregan al final sin repetir ninguna, por id). Una respuesta que llega
 * después de otro cambio se descarta. `anuncio` es el texto para la región viva.
 */
export function useEntradasBitacora(filtros: FiltrosBitacora | null) {
  const [carga, setCarga] = useState<Carga>(filtros ? { estado: "cargando" } : { estado: "inactiva" });
  const [anuncio, setAnuncio] = useState("");
  const ultima = useRef(0);

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    if (!filtros) {
      setCarga({ estado: "inactiva" });
      return;
    }
    setCarga({ estado: "cargando" });
    setAnuncio("Cargando la bitácora…");
    try {
      const pagina = await bitacora(filtros);
      if (pedida !== ultima.current) return;
      setCarga({ estado: "lista", entradas: pagina.entradas, siguiente: pagina.siguiente, mas: "listo" });
      setAnuncio(anuncioDe(pagina.entradas.length));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
      setAnuncio("");
    }
  }, [filtros]);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  const cargarMas = useCallback(async () => {
    if (!filtros || carga.estado !== "lista" || carga.siguiente === null || carga.mas === "cargando") return;
    const pedida = ultima.current;
    const antes = carga.siguiente;
    setCarga({ ...carga, mas: "cargando" });
    setAnuncio("Cargando más entradas…");
    try {
      const pagina = await bitacora({ ...filtros, antes });
      if (pedida !== ultima.current) return;
      // Mientras tanto nada más cambia las entradas: otra carga habría cambiado `ultima`.
      const vistas = new Set(carga.entradas.map((e) => e.id));
      const entradas = [...carga.entradas, ...pagina.entradas.filter((e) => !vistas.has(e.id))];
      setCarga({ estado: "lista", entradas, siguiente: pagina.siguiente, mas: "listo" });
      setAnuncio(anuncioDe(entradas.length));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga((actual) => (actual.estado === "lista" ? { ...actual, mas: error } : actual));
      setAnuncio("");
    }
  }, [filtros, carga]);

  return { carga, anuncio, recargar: cargar, cargarMas };
}
