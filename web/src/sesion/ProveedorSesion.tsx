import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { aErrorApi, alPerderSesion, alSinPermiso, ErrorApi, pedir } from "../api/cliente";
import { recargarPagina } from "../navegador";
import { endpointActual, soltarSuscripcionAjena, soltarSuscripcionLocal } from "../notificaciones/registro";
import { FalloConexion } from "../pantallas/FalloConexion";

/** Quita de `sessionStorage` los borradores de formularios (`kairos-borrador-…`). */
function borrarBorradores() {
  try {
    const claves = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i)).filter((clave): clave is string => clave?.startsWith("kairos-borrador-") ?? false);
    claves.forEach((clave) => sessionStorage.removeItem(clave));
  } catch {
    // Sin almacenamiento disponible no hay borradores que quitar.
  }
}

/** Cuerpo de `GET /api/yo` (también lo devuelven el inicio de sesión y el cambio de contraseña). */
export type Yo = {
  id: number;
  nombre: string;
  correo: string;
  rol: "admin" | "jefe" | "miembro";
  equipo_id: number | null;
  /** Nombre de su equipo, o `null` si no tiene. */
  equipo_nombre: string | null;
  debe_cambiar_contrasena: boolean;
  totp_activo: boolean;
  totp_requerido: boolean;
  /** Si la sesión de esta petición es de confianza, el último día (local, `AAAA-MM-DD`) que dura; si no, `null`. */
  sesion_confiable_hasta: string | null;
  /**
   * Dirección del servidor MCP de esta instalación (`URL_MCP` del Worker, más `/mcp`), o `null` si
   * no tiene: entonces "Conectar una IA" no se ofrece.
   */
  url_mcp?: string | null;
};

/**
 * Cuerpo de `POST /api/sesion`. `codigo` solo en el segundo paso; `confiar` en los dos (la sesión
 * de confianza no vence por inactividad).
 */
export type Credenciales = { correo: string; contrasena: string; codigo?: string; confiar: boolean };

interface ValorSesion {
  yo: Yo | null;
  /** Se está preguntando por primera vez si hay sesión (solo en el arranque). */
  cargando: boolean;
  /** Sin sesión, si se recuerda la ruta actual para volver tras entrar (falso tras "Cerrar sesión"). */
  recordarRuta: boolean;
  /** Inicia sesión; lanza `ErrorApi` si la API lo rechaza. */
  entrar(credenciales: Credenciales): Promise<void>;
  /**
   * Cierra la sesión; la olvida aunque la petición falle. Con `yaCerrada` no pide nada: solo la
   * olvida (p. ej. tras "Cerrar sesión en todos mis dispositivos", que ya borró la cookie). Con
   * `recordarRuta` ("No soy yo", en Conectar), quien entre después vuelve a la ruta actual.
   */
  salir(opciones?: { yaCerrada?: boolean; recordarRuta?: boolean }): Promise<void>;
  /** Al salir, el servidor no confirmó el cierre: la cookie puede seguir abriendo la cuenta. */
  sinCerrar: boolean;
  /** Vuelve a pedir el cierre que quedó pendiente; `true` si ya quedó cerrada. */
  reintentarCierre(): Promise<boolean>;
  /**
   * Vuelve a preguntar `GET /api/yo` y actualiza `yo` sin indicador de carga ni desmontar nada.
   * Si falla (red, servidor), `yo` se conserva y la promesa rechaza con el `ErrorApi` para que lo
   * muestre quien llamó; un 401 es sesión caducada (vuelve a Entrar) y no rechaza. Sin sesión
   * no hace nada.
   */
  recargar(): Promise<void>;
  /**
   * Sustituye a `yo` con el cuerpo que devolvió una operación de la cuenta. Se ignora si ya no
   * hay sesión o es de otra persona (la respuesta llegó después de salir).
   */
  actualizar(yo: Yo): void;
  /**
   * Mientras se muestra un secreto de una sola vez, la recarga por un 403 se aplaza (podría
   * cambiar de pantalla y perderlo). Devuelve cómo soltarlo; al soltar el último, se hace la
   * recarga pendiente.
   */
  retenerRecargas(): () => void;
}

const ContextoSesion = createContext<ValorSesion | null>(null);

/** `DELETE /api/sesion`. Un 401 cuenta como cerrada: esa sesión ya no existía. */
async function cerrarEnServidor(endpoint: string | null): Promise<void> {
  try {
    await pedir("DELETE", "/api/sesion", endpoint ? { endpoint } : undefined);
  } catch (error) {
    if (!(error instanceof ErrorApi && error.estado === 401)) throw error;
  }
}

/**
 * Guarda la sesión en memoria (la cookie es `HttpOnly`: nada va a localStorage). Al montarse
 * pregunta `GET /api/yo`; si no puede preguntar (red, servidor), muestra el aviso con
 * "Reintentar" en lugar de la aplicación: no es lo mismo "no has entrado" que "no pude saberlo".
 * Después del arranque nada vuelve a pasar por el indicador de carga.
 */
export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [yo, setYo] = useState<Yo | null>(null);
  const [cargando, setCargando] = useState(true);
  const [fallo, setFallo] = useState<ErrorApi | null>(null);
  const [recordarRuta, setRecordarRuta] = useState(true);
  // El cierre que el servidor no confirmó, con el endpoint que había que borrar.
  const [cierrePendiente, setCierrePendiente] = useState<{ endpoint: string | null } | null>(null);
  // Generación de la sesión: sube al entrar, al salir y al perderla. Una respuesta pedida en
  // una generación anterior llega tarde y se descarta (no repone una sesión ya cerrada).
  const generacion = useRef(0);
  // Copia de `yo` legible desde los callbacks sin volver a crearlos.
  const yoActual = useRef<Yo | null>(null);
  const fijarYo = useCallback((nuevo: Yo | null) => {
    yoActual.current = nuevo;
    setYo(nuevo);
  }, []);

  // Arranque: la única vez que `cargando` es verdadero.
  useEffect(() => {
    let vigente = true;
    pedir<Yo>("GET", "/api/yo")
      .then((respuesta) => vigente && fijarYo(respuesta))
      .catch((error: unknown) => {
        if (vigente && !(error instanceof ErrorApi && error.estado === 401)) setFallo(aErrorApi(error));
      })
      .finally(() => vigente && setCargando(false));
    return () => {
      vigente = false;
    };
  }, [fijarYo]);

  // Un 401 en cualquier petición posterior: la sesión caducó (se recuerda la ruta).
  useEffect(
    () =>
      alPerderSesion(() => {
        generacion.current += 1;
        setRecordarRuta(true);
        fijarYo(null);
      }),
    [fijarYo],
  );

  const recargar = useCallback(async () => {
    // Sin sesión no hay nada que recargar (p. ej. una pantalla que se desmonta al salir).
    if (!yoActual.current) return;
    const pedida = generacion.current;
    try {
      const respuesta = await pedir<Yo>("GET", "/api/yo");
      if (pedida === generacion.current) fijarYo(respuesta);
    } catch (causa) {
      if (pedida !== generacion.current) return;
      const error = aErrorApi(causa);
      // 401: el suscriptor ya devolvió a Entrar. Lo demás lo muestra quien llamó; `yo` se conserva.
      if (error.estado !== 401) throw error;
    }
  }, [fijarYo]);

  const entrar = useCallback(async ({ correo, contrasena, codigo, confiar }: Credenciales) => {
    // Exactamente los campos del contrato: la API rechaza los desconocidos.
    const cuerpo = codigo === undefined ? { correo, contrasena, confiar } : { correo, contrasena, codigo, confiar };
    const respuesta = await pedir<Yo>("POST", "/api/sesion", cuerpo);
    generacion.current += 1;
    fijarYo(respuesta);
    setRecordarRuta(true);
    setCierrePendiente(null);
    // En segundo plano, sin esperar ni romper la entrada: si este navegador tenía la suscripción
    // de otra persona, se suelta. (Al arrancar con la cookie no hace falta: esa sesión entró por aquí.)
    void soltarSuscripcionAjena();
  }, [fijarYo]);

  const salir = useCallback(async ({ yaCerrada = false, recordarRuta: recordar = false }: { yaCerrada?: boolean; recordarRuta?: boolean } = {}) => {
    // Al empezar y al terminar: nada pedido antes ni durante el DELETE repone la sesión.
    generacion.current += 1;
    let endpoint: string | null = null;
    try {
      if (!yaCerrada) {
        // Con notificaciones en este navegador, el servidor borra también su suscripción. Obtener
        // el endpoint tiene un límite corto: nunca frena ni rompe el cierre.
        endpoint = await endpointActual();
        await cerrarEnServidor(endpoint);
      }
    } catch {
      // Aunque falle, aquí la sesión se olvida; Entrar avisa que la cookie sigue sirviendo.
      setCierrePendiente({ endpoint });
    } finally {
      // Tras el cierre, la suscripción local se suelta en el mejor esfuerzo (sin esperarla).
      if (!yaCerrada) void soltarSuscripcionLocal();
      // Salida voluntaria: quien entre después no hereda la ruta de esta persona, salvo que se
      // cierre justo para que otra la atienda.
      generacion.current += 1;
      setRecordarRuta(recordar);
      // Los borradores de formularios pueden traer texto de trabajo: no se quedan para quien siga.
      borrarBorradores();
      fijarYo(null);
    }
  }, [fijarYo]);

  const reintentarCierre = useCallback(async () => {
    try {
      await cerrarEnServidor(cierrePendiente?.endpoint ?? null);
    } catch {
      return false;
    }
    setCierrePendiente(null);
    return true;
  }, [cierrePendiente]);

  // Sin sesión (o con otra persona) el cuerpo llegó de una petición anterior: se descarta.
  // Un 403 `sin_permiso` en cualquier pantalla: el servidor pudo poner a la persona en modo
  // restringido o cambiarle el rol. Se recarga `yo` y las rutas la llevan donde le corresponde.
  // Sin bucles: los 403 que llegan mientras esa recarga está en vuelo no piden otra; con un
  // secreto a la vista se aplaza (una sola) hasta que se cierre.
  const recargandoPorPermiso = useRef(false);
  const secretosAbiertos = useRef(0);
  const recargaPendiente = useRef(false);
  const recargarPorPermiso = useCallback(() => {
    if (recargandoPorPermiso.current) return;
    if (secretosAbiertos.current > 0) {
      recargaPendiente.current = true;
      return;
    }
    recargandoPorPermiso.current = true;
    // Si falla, la pantalla ya muestra el error del servidor que la provocó.
    void recargar()
      .catch(() => undefined)
      .finally(() => {
        recargandoPorPermiso.current = false;
      });
  }, [recargar]);
  useEffect(() => alSinPermiso(recargarPorPermiso), [recargarPorPermiso]);

  const retenerRecargas = useCallback(() => {
    secretosAbiertos.current += 1;
    let suelto = false;
    return () => {
      if (suelto) return;
      suelto = true;
      secretosAbiertos.current -= 1;
      if (secretosAbiertos.current === 0 && recargaPendiente.current) {
        recargaPendiente.current = false;
        recargarPorPermiso();
      }
    };
  }, [recargarPorPermiso]);

  const actualizar = useCallback(
    (nuevo: Yo) => {
      if (yoActual.current?.id === nuevo.id) fijarYo(nuevo);
    },
    [fijarYo],
  );

  const valor = useMemo<ValorSesion>(
    () => ({ yo, cargando, recordarRuta, entrar, salir, sinCerrar: cierrePendiente !== null, reintentarCierre, recargar, actualizar, retenerRecargas }),
    [yo, cargando, recordarRuta, entrar, salir, cierrePendiente, reintentarCierre, recargar, actualizar, retenerRecargas],
  );

  // "Reintentar" recarga la página entera: si Access caducó, fetch rechaza (redirección a otro
  // origen) y solo una navegación completa pasa por su página de inicio.
  if (fallo) return <FalloConexion alReintentar={recargarPagina} error={fallo} />;
  return <ContextoSesion.Provider value={valor}>{children}</ContextoSesion.Provider>;
}

/** Aplaza la recarga por un 403 mientras el componente que lo llama está montado (fuera del proveedor, nada). */
export function useRetenerRecargas(): void {
  const retener = useContext(ContextoSesion)?.retenerRecargas;
  useEffect(() => retener?.(), [retener]);
}

/** La sesión actual. Solo dentro de `ProveedorSesion`. */
export function useSesion(): ValorSesion {
  const valor = useContext(ContextoSesion);
  if (!valor) throw new Error("useSesion se usó fuera de ProveedorSesion");
  return valor;
}
