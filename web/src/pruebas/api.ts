// `fetch` simulado para las pruebas: respuestas por "MÉTODO /ruta" y registro de llamadas.
import { vi } from "vitest";
import type { Yo } from "../sesion/ProveedorSesion";

/**
 * Respuesta simulada: JSON, texto crudo, `"red"` para que `fetch` rechace, o `"redireccion"`
 * para la redirección opaca que da `redirect: "manual"` (p. ej. Access caducado). El texto
 * crudo acepta encabezados extra (p. ej. `Content-Disposition` de una descarga).
 */
export type Simulada =
  | { estado: number; cuerpo?: unknown }
  | { estado: number; texto: string; tipo?: string; encabezados?: Record<string, string> }
  | "red"
  | "redireccion";

export type Manejador = Simulada | ((llamada: Llamada) => Simulada | Promise<Simulada>);

export interface Llamada {
  metodo: string;
  ruta: string;
  /** Cuerpo ya interpretado como JSON (`undefined` si no hubo). */
  cuerpo: unknown;
  encabezados: Headers;
  credenciales: RequestCredentials | undefined;
  redireccion: RequestRedirect | undefined;
}

/** Usuario de ejemplo sin restricciones. */
export const YO: Yo = {
  id: 7,
  nombre: "Ana López",
  correo: "ana.lopez@ejemplo.mx",
  rol: "miembro",
  equipo_id: 1,
  equipo_nombre: "Operaciones",
  debe_cambiar_contrasena: false,
  totp_activo: false,
  totp_requerido: false,
  sesion_confiable_hasta: null,
  url_mcp: "https://mcp.example.com/mcp",
};

export const NO_AUTENTICADO: Simulada = {
  estado: 401,
  cuerpo: { error: { codigo: "no_autenticado", mensaje: "Inicia sesión para continuar" } },
};

export const CREDENCIALES_INCORRECTAS: Simulada = {
  estado: 401,
  cuerpo: { error: { codigo: "no_autenticado", mensaje: "Correo o contraseña incorrectos" } },
};

/** 403 `sin_permiso` (modo restringido o un rol que ya no alcanza). */
export const SIN_PERMISO: Simulada = {
  estado: 403,
  cuerpo: { error: { codigo: "sin_permiso", mensaje: "No tienes permiso para hacer esto" } },
};

export const BLOQUEADA: Simulada = {
  estado: 423,
  cuerpo: { error: { codigo: "bloqueado", mensaje: "La cuenta está bloqueada temporalmente" } },
};

/** 409 de una versión vieja, con el texto de la API (`ErrorApi::Conflicto`). */
export const CONFLICTO_VERSION: Simulada = {
  estado: 409,
  cuerpo: { error: { codigo: "conflicto", mensaje: "Alguien más modificó esto; recarga e inténtalo de nuevo" } },
};

/** 422 `validacion` con su campo. */
export function validacion(mensaje: string, campo?: string): Simulada {
  return {
    estado: 422,
    cuerpo: { error: campo ? { codigo: "validacion", mensaje, campo } : { codigo: "validacion", mensaje } },
  };
}

/**
 * Sustituye `fetch`. Cada clave es `"MÉTODO /ruta"`; una lista se consume en orden (la
 * última se repite). Lo que no está en `rutas` responde 404 y queda en `llamadas`.
 */
export function simularApi(rutas: Record<string, Manejador | Manejador[]>) {
  const llamadas: Llamada[] = [];
  const usadas = new Map<string, number>();
  const falso = vi.fn(async (entrada: RequestInfo | URL, init: RequestInit = {}) => {
    const metodo = (init.method ?? "GET").toUpperCase();
    const ruta = String(entrada);
    const texto = typeof init.body === "string" ? init.body : undefined;
    const llamada: Llamada = {
      metodo,
      ruta,
      cuerpo: texto === undefined ? undefined : JSON.parse(texto),
      encabezados: new Headers(init.headers),
      credenciales: init.credentials,
      redireccion: init.redirect,
    };
    llamadas.push(llamada);
    const clave = `${metodo} ${ruta}`;
    const opcion = rutas[clave];
    let manejador: Manejador = { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "?" } } };
    if (Array.isArray(opcion)) {
      const vez = usadas.get(clave) ?? 0;
      usadas.set(clave, vez + 1);
      manejador = opcion[Math.min(vez, opcion.length - 1)];
    } else if (opcion !== undefined) {
      manejador = opcion;
    }
    const simulada = typeof manejador === "function" ? await manejador(llamada) : manejador;
    return construir(simulada);
  });
  vi.stubGlobal("fetch", falso);
  return { llamadas, fetch: falso };
}

function construir(simulada: Simulada): Response {
  if (simulada === "red") throw new TypeError("Failed to fetch");
  if (simulada === "redireccion") {
    // Como la da el navegador: tipo `opaqueredirect`, estado 0 y sin cuerpo legible.
    const opaca = new Response(null, { status: 200 });
    Object.defineProperties(opaca, {
      type: { value: "opaqueredirect" },
      status: { value: 0 },
      ok: { value: false },
    });
    return opaca;
  }
  if ("texto" in simulada) {
    return new Response(simulada.texto, {
      status: simulada.estado,
      headers: { "Content-Type": simulada.tipo ?? "text/html", ...simulada.encabezados },
    });
  }
  if (simulada.cuerpo === undefined) return new Response(null, { status: simulada.estado });
  return new Response(JSON.stringify(simulada.cuerpo), {
    status: simulada.estado,
    headers: { "Content-Type": "application/json" },
  });
}

/** Promesa que se resuelve desde fuera (para dejar una petición en vuelo). */
export function diferida<T>() {
  let resolver!: (valor: T) => void;
  const promesa = new Promise<T>((r) => {
    resolver = r;
  });
  return { promesa, resolver };
}
