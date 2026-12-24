// Lógica de Administración > Ausencias: la lista del equipo y las personas que pueden ausentarse o
// suplir, cómo se reparte la lista en la pantalla y cómo se dice un periodo.
import { useCallback, useEffect, useRef, useState } from "react";
import { fechaDeHoy } from "../../api/actividades";
import type { Equipo } from "../../api/administracion";
import { type Ausencia, listarAusencias } from "../../api/ausencias";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { type Persona, personas } from "../../api/personas";
import { diaSemanaCorto, diaYMes, NOMBRES_MESES } from "../../fechas";

/** Máximo de la nota y del motivo de rechazo (`TEXTO_MAXIMO` de la API). */
export const TEXTO_MAXIMO = 500;
/** Duración máxima de una ausencia, en días, ambos extremos incluidos (la fija la API). */
export const DIAS_MAXIMOS = 90;

/** "lun 5 de enero". */
function diaConMes(fecha: string, conAnio: boolean): string {
  const { dia, mes } = diaYMes(fecha);
  return `${diaSemanaCorto(fecha)} ${dia} de ${NOMBRES_MESES[mes - 1]}${conAnio ? ` de ${fecha.slice(0, 4)}` : ""}`;
}

/**
 * El periodo de una ausencia: "lun 5 – vie 16 de enero", "lun 26 de enero – vie 6 de febrero",
 * con el año en las dos si cambia, o "lun 5 de enero" si es un solo día.
 */
export function periodoAusencia(desde: string, hasta: string): string {
  if (desde === hasta) return diaConMes(desde, false);
  const otroAnio = desde.slice(0, 4) !== hasta.slice(0, 4);
  if (!otroAnio && desde.slice(0, 7) === hasta.slice(0, 7)) return `${diaSemanaCorto(desde)} ${diaYMes(desde).dia} – ${diaConMes(hasta, false)}`;
  return `${diaConMes(desde, otroAnio)} – ${diaConMes(hasta, otroAnio)}`;
}

/** "8 pausadas · 3 cubiertas". */
export function resumenAusencia(a: Pick<Ausencia, "pausadas" | "cubiertas">): string {
  const pausadas = a.pausadas === 1 ? "1 pausada" : `${a.pausadas} pausadas`;
  const cubiertas = a.cubiertas === 1 ? "1 cubierta" : `${a.cubiertas} cubiertas`;
  return `${pausadas} · ${cubiertas}`;
}

export interface Reparto {
  /** Solicitudes que no han terminado, la más próxima primero. */
  porRevisar: Ausencia[];
  /** Aprobadas que no han terminado, la más próxima primero. */
  proximas: Ausencia[];
  /** Terminadas, rechazadas, canceladas y solicitudes vencidas, la más reciente primero. */
  anteriores: Ausencia[];
}

/**
 * Reparte las ausencias del equipo en las tres listas de la pantalla. Las de quien mira no
 * entran: nadie decide la suya (las ve en Mi cuenta).
 */
export function repartir(lista: Ausencia[], hoy: string, yoId: number): Reparto {
  const ajenas = lista.filter((a) => a.usuario_id !== yoId);
  const vigente = (a: Ausencia) => a.hasta >= hoy;
  const porFecha = (a: Ausencia, b: Ausencia) => a.desde.localeCompare(b.desde) || a.id - b.id;
  return {
    porRevisar: ajenas.filter((a) => a.estado === "solicitada" && vigente(a)).sort(porFecha),
    proximas: ajenas.filter((a) => a.estado === "aprobada" && vigente(a)).sort(porFecha),
    anteriores: ajenas.filter((a) => !((a.estado === "solicitada" || a.estado === "aprobada") && vigente(a))).sort((a, b) => porFecha(b, a)),
  };
}

/**
 * Quién puede cubrir a `ausente` en su periodo: las personas de su equipo, salvo ella y quien
 * tiene una ausencia aprobada que se encima (lo que la API rechazaría).
 */
export function candidatas(equipo: Persona[], ausente: Pick<Ausencia, "id" | "usuario_id" | "desde" | "hasta">, ausencias: Ausencia[]): Persona[] {
  const ausentes = new Set(
    ausencias.filter((a) => a.id !== ausente.id && a.estado === "aprobada" && a.desde <= ausente.hasta && ausente.desde <= a.hasta).map((a) => a.usuario_id),
  );
  return equipo.filter((p) => p.id !== ausente.usuario_id && !ausentes.has(p.id));
}

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; ausencias: Ausencia[]; equipo: Persona[] };

/**
 * Las ausencias del equipo (`?equipo=`) y sus personas, pedidas juntas. `poner` deja en la lista
 * la respuesta del servidor (alta o cambio) sin volver a pedirla entera.
 */
export function useAusencias(equipoId: number) {
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const ultima = useRef(0);

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga({ estado: "cargando" });
    try {
      const [ausencias, todas] = await Promise.all([listarAusencias({ equipo: equipoId }), personas()]);
      if (pedida === ultima.current) setCarga({ estado: "lista", ausencias, equipo: todas.filter((p) => p.equipo_id === equipoId) });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
    }
  }, [equipoId]);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  const poner = useCallback(
    (ausencia: Ausencia) =>
      setCarga((actual) => {
        if (actual.estado !== "lista") return actual;
        const sin = actual.ausencias.filter((a) => a.id !== ausencia.id);
        return { ...actual, ausencias: [ausencia, ...sin] };
      }),
    [],
  );

  return { carga, cargar, poner };
}

/**
 * Solo el administrador (`equipos` no es `null`): pide a la vez las ausencias de cada equipo para
 * contar sus solicitudes por revisar y arrancar en el primero que tiene alguna (si ninguno, o si
 * todo falla, en el primero). `arranque` es `null` mientras tanto. `fijar` pone al día la cuenta
 * de un equipo con lo que su sección ya tiene.
 */
export function usePorRevisarPorEquipo(equipos: Equipo[] | null, yoId: number) {
  const [arranque, setArranque] = useState<number | null>(null);
  const [cuentas, setCuentas] = useState<Record<number, number>>({});

  useEffect(() => {
    if (equipos === null || equipos.length === 0) return;
    let vigente = true;
    const hoy = fechaDeHoy();
    void Promise.allSettled(equipos.map((e) => listarAusencias({ equipo: e.id }))).then((resultados) => {
      if (!vigente) return;
      const nuevas: Record<number, number> = {};
      resultados.forEach((r, i) => {
        if (r.status === "fulfilled") nuevas[equipos[i].id] = repartir(r.value, hoy, yoId).porRevisar.length;
      });
      setCuentas(nuevas);
      setArranque((equipos.find((e) => (nuevas[e.id] ?? 0) > 0) ?? equipos[0]).id);
    });
    return () => {
      vigente = false;
    };
  }, [equipos, yoId]);

  const fijar = useCallback((equipoId: number, n: number) => setCuentas((actuales) => (actuales[equipoId] === n ? actuales : { ...actuales, [equipoId]: n })), []);

  return { arranque, cuentas, fijar };
}
