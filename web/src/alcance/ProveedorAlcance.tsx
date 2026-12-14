import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Alcance } from "../api/actividades";
import { type Persona, personas as pedirPersonas } from "../api/personas";
import { type Yo, useSesion } from "../sesion/ProveedorSesion";

/** Clave en `sessionStorage` del alcance elegido (dura lo que la pestaña). */
export const CLAVE_ALCANCE = "kairos-alcance";

const PROPIO: Alcance = { tipo: "yo" };

interface ValorAlcance {
  /** De quién se ven las actividades en Hoy y el calendario. */
  alcance: Alcance;
  /** Cambia el alcance y lo recuerda en la pestaña. */
  elegir(alcance: Alcance): void;
  /** Las personas que el actor alcanza (`GET /api/personas`); vacía para un miembro. */
  personas: Persona[];
  /** El alcance es "Mis actividades". */
  esPropio: boolean;
  /**
   * El alcance ya se puede usar. Solo es falso al arrancar con un alcance guardado mientras se
   * comprueba que esa persona o ese equipo sigan viniendo en las personas: así no se pide
   * nada de alguien que ya no se alcanza.
   */
  listo: boolean;
  /** Cómo va `GET /api/personas`: lo dice el selector (para un miembro, siempre `lista`). */
  cargaPersonas: CargaPersonas;
  /** Vuelve a pedir las personas tras un fallo. */
  reintentarPersonas(): void;
}

export type CargaPersonas = "cargando" | "error" | "lista";

/** Lo que el proveedor sabe para una sesión (`clave`: persona y si puede elegir). */
interface Estado {
  clave: string | null;
  alcance: Alcance;
  personas: Persona[];
  listo: boolean;
  cargaPersonas: CargaPersonas;
}

const ContextoAlcance = createContext<ValorAlcance | null>(null);

/** Elige alcance quien es jefe o administrador y ya tiene la sesión completa. */
export function puedeElegirAlcance(yo: Yo | null): yo is Yo {
  if (!yo || yo.debe_cambiar_contrasena || (yo.totp_requerido && !yo.totp_activo)) return false;
  return yo.rol === "jefe" || yo.rol === "admin";
}

/**
 * El alcance que se está viendo: "Mis actividades", una persona o todo un equipo. Cruza
 * pantallas (Hoy y el calendario lo comparten) y se recuerda en `sessionStorage`, junto con
 * quién lo eligió; vuelve a "Mis actividades" al cerrar sesión o si lo guardado ya no viene en
 * `GET /api/personas`. Va dentro de `ProveedorSesion`.
 */
export function ProveedorAlcance({ children }: { children: ReactNode }) {
  const { yo, cargando } = useSesion();
  const puede = puedeElegirAlcance(yo);
  const clave = yo ? `${yo.id}:${puede ? "elige" : "propio"}` : null;
  const [guardado, setEstado] = useState<Estado>(() => inicial(clave, yo, puede));

  // Si cambió la sesión, el estado se rehace en este mismo render (antes de que las pantallas
  // pidan nada con el alcance de otra persona).
  let estado = guardado;
  if (guardado.clave !== clave) {
    estado = inicial(clave, yo, puede);
    setEstado(estado);
  }

  // Sin sesión (salió o caducó) no queda nada guardado. Mientras se pregunta, aún no se sabe.
  useEffect(() => {
    if (!cargando && !yo) borrar();
  }, [cargando, yo]);

  const yoId = yo?.id;
  // Sube con cada "Reintentar": vuelve a correr el efecto que pide las personas.
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    if (!puede || yoId === undefined) return;
    let vigente = true;
    setEstado((actual) => (actual.clave === clave && actual.cargaPersonas !== "cargando" ? { ...actual, cargaPersonas: "cargando" } : actual));
    pedirPersonas()
      .then((lista) => {
        if (!vigente) return;
        setEstado((actual) => {
          if (actual.clave !== clave) return actual;
          const valido = sigueVigente(actual.alcance, lista, yoId);
          if (!valido) borrar();
          return { ...actual, personas: lista, alcance: valido ? actual.alcance : PROPIO, listo: true, cargaPersonas: "lista" };
        });
      })
      .catch(() => {
        // Sin la lista no se puede comprobar: se conserva lo elegido (si ya no vale, la pantalla
        // mostrará el error del servidor) y se deja de esperar.
        if (vigente) setEstado((actual) => (actual.clave === clave ? { ...actual, listo: true, cargaPersonas: "error" } : actual));
      });
    return () => {
      vigente = false;
    };
  }, [clave, puede, yoId, intento]);

  const reintentarPersonas = useCallback(() => setIntento((n) => n + 1), []);

  const elegir = useCallback(
    (alcance: Alcance) => {
      if (yoId === undefined) return;
      setEstado((actual) => ({ ...actual, alcance }));
      if (alcance.tipo === "yo") borrar();
      else escribir({ usuario: yoId, alcance });
    },
    [yoId],
  );

  const valor = useMemo<ValorAlcance>(
    () => ({
      alcance: estado.alcance,
      elegir,
      personas: estado.personas,
      esPropio: estado.alcance.tipo === "yo",
      listo: estado.listo,
      cargaPersonas: estado.cargaPersonas,
      reintentarPersonas,
    }),
    [estado.alcance, estado.personas, estado.listo, estado.cargaPersonas, elegir, reintentarPersonas],
  );
  return <ContextoAlcance.Provider value={valor}>{children}</ContextoAlcance.Provider>;
}

/** El alcance actual. Solo dentro de `ProveedorAlcance`. */
export function useAlcance(): ValorAlcance {
  const valor = useContext(ContextoAlcance);
  if (!valor) throw new Error("useAlcance se usó fuera de ProveedorAlcance");
  return valor;
}

/** Estado al empezar una sesión: lo guardado por esa misma persona (si puede elegir) o lo propio. */
function inicial(clave: string | null, yo: Yo | null, puede: boolean): Estado {
  const anterior = puede && yo ? leer(yo.id) : null;
  // Lo propio siempre vale: no hay que esperar a las personas para usarlo.
  return { clave, alcance: anterior ?? PROPIO, personas: [], listo: anterior === null, cargaPersonas: puede ? "cargando" : "lista" };
}

/** La persona elegida sigue viniendo (y no es uno mismo), o el equipo tiene a alguien. */
function sigueVigente(alcance: Alcance, personas: Persona[], yoId: number): boolean {
  if (alcance.tipo === "persona") return alcance.id !== yoId && personas.some((p) => p.id === alcance.id);
  if (alcance.tipo === "equipo") return personas.some((p) => p.equipo_id === alcance.id);
  return true;
}

interface Recordado {
  usuario: number;
  alcance: Alcance;
}

/** Lo guardado por `usuario`, si es un alcance bien formado; si no (o no hay almacenamiento), `null`. */
function leer(usuario: number): Alcance | null {
  try {
    const recordado = JSON.parse(sessionStorage.getItem(CLAVE_ALCANCE) ?? "null") as Partial<Recordado> | null;
    const alcance = recordado?.alcance;
    if (recordado?.usuario !== usuario || !alcance) return null;
    const idValido = "id" in alcance && Number.isInteger(alcance.id) && alcance.id > 0;
    return (alcance.tipo === "persona" || alcance.tipo === "equipo") && idValido ? { tipo: alcance.tipo, id: alcance.id } : null;
  } catch {
    return null;
  }
}

function escribir(recordado: Recordado): void {
  try {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify(recordado));
  } catch {
    // Sin almacenamiento, el alcance dura lo que la página.
  }
}

function borrar(): void {
  try {
    sessionStorage.removeItem(CLAVE_ALCANCE);
  } catch {
    // Nada que borrar.
  }
}
