// Ayudantes de las pruebas de series, "Hoy" y ocurrencias (`series.test.ts`, `hoy.test.ts`).
import { expect } from "vitest";
import {
  type OpcionesUsuario,
  type SesionSembrada,
  type UsuarioSembrado,
  activarTotp,
  iniciarSesion,
  pedir,
  sembrarEquipo,
  sembrarUsuario,
  sembrarUsuarios,
} from "./semillas";

/** 2026-11-10 12:00 en America/Hermosillo (UTC−7): "hoy" es el martes 10 de noviembre. */
export const AHORA = Date.UTC(2026, 10, 10, 19, 0, 0);
/** 2026-11-11T02:00:00Z: en UTC ya es el 11, pero en la zona sigue siendo el 10 (19:00). */
export const NOCHE = Date.UTC(2026, 10, 11, 2, 0, 0);

export interface ErrorApi { codigo: string; mensaje: string; campo?: string }

export async function errorDe(respuesta: Response): Promise<ErrorApi> {
  return (await respuesta.json()).error;
}

/**
 * Siembra las personas (una sola llamada a `sql`) e inicia sesión con todas en `AHORA`. Las
 * de rol `admin` activan también su TOTP (obligatorio para `admin` en las pruebas).
 */
export async function personas(lista: OpcionesUsuario[]): Promise<SesionSembrada[]> {
  const sembradas = sembrarUsuarios(lista);
  return Promise.all(
    sembradas.map(async (u, i) => {
      const cookie = await iniciarSesion(u.correo, undefined, undefined, AHORA);
      if (lista[i].rol === "admin") await activarTotp(u.correo, cookie, AHORA);
      return { ...u, cookie };
    }),
  );
}

/** Usuarios de prueba de los alcances: administrador sin equipo; jefe y miembro de dos equipos. */
export interface Cuadrilla {
  equipo1: number;
  equipo2: number;
  admin: SesionSembrada;
  jefe1: SesionSembrada;
  miembro1: SesionSembrada;
  jefe2: SesionSembrada;
  miembro2: SesionSembrada;
  /** Cuenta inactiva del equipo 1 (sin sesión). */
  inactiva: UsuarioSembrado;
}

/** Siembra dos equipos nuevos y la `Cuadrilla`, con sesión en `AHORA`. */
export async function cuadrilla(): Promise<Cuadrilla> {
  const equipo1 = sembrarEquipo("Equipo uno");
  const equipo2 = sembrarEquipo("Equipo dos");
  const [admin, jefe1, miembro1, jefe2, miembro2] = await personas([
    { rol: "admin", nombre: "Admin General" },
    { rol: "jefe", nombre: "Ana Jefa Uno", equipoId: equipo1 },
    { rol: "miembro", nombre: "Beto Miembro Uno", equipoId: equipo1 },
    { rol: "jefe", nombre: "Carla Jefa Dos", equipoId: equipo2 },
    { rol: "miembro", nombre: "Dario Miembro Dos", equipoId: equipo2 },
  ]);
  const inactiva = sembrarUsuario({ nombre: "Zoe Inactiva", equipoId: equipo1, activo: false });
  return { equipo1, equipo2, admin, jefe1, miembro1, jefe2, miembro2, inactiva };
}

/** Petición con la sesión de `quien` en el instante `ahora` (por omisión `AHORA`). */
export function como(
  quien: SesionSembrada,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  ahora: number = AHORA,
): Promise<Response> {
  return pedir(metodo, ruta, { correo: quien.correo, cookie: quien.cookie, cuerpo, ahora });
}

export type Serie = Record<string, unknown> & { id: number };

/** `a_cargo` del cuerpo de `POST /api/series` y del corte (el Contrato). */
export type ACargoPedido = { personas: number[] } | { equipo: number };

/** `a_cargo` de las respuestas (serie, `Item`, seguimiento): personas por nombre o el equipo. */
export type ACargo =
  | { tipo: "personas"; personas: { id: number; nombre: string }[] }
  | { tipo: "equipo"; equipo: { id: number; nombre: string } };

/** `a_cargo` de una lista de personas `[id, nombre]`, ya en el orden por nombre. */
export function aCargoDe(...personas: [number, string][]): ACargo {
  return { tipo: "personas", personas: personas.map(([id, nombre]) => ({ id, nombre })) };
}

/** Ids de las personas a cargo (vacío si es del equipo entero). */
export function idsACargo(a: ACargo): number[] {
  return a.tipo === "personas" ? a.personas.map((p) => p.id) : [];
}

/** `a_cargo` de un equipo entero. */
export function aCargoEquipo(id: number, nombre: string): ACargo {
  return { tipo: "equipo", equipo: { id, nombre } };
}

/**
 * Crea una serie (`POST /api/series`) y exige 201. El cuerpo lleva `a_cargo` (o el viejo
 * `responsable_id`); sin ninguno, la serie es del actor.
 */
export async function crearSerie(
  quien: SesionSembrada,
  cuerpo: Record<string, unknown> & { a_cargo?: ACargoPedido },
): Promise<Serie> {
  const r = await como(quien, "POST", "/api/series", cuerpo);
  if (r.status !== 201) throw new Error(`POST /api/series: ${r.status} ${await r.text()}`);
  return r.json();
}

export interface Item {
  serie_id: number;
  titulo: string;
  hora: string | null;
  duracion_min: number | null;
  prioridad: string;
  fecha_original: string;
  fecha_efectiva: string;
  /** Último día del plazo (`fecha_efectiva + plazo_dias − 1`). */
  vence: string;
  plazo_dias: number;
  situacion: "pendiente" | "atrasada" | "sin_resolver" | "completada" | "omitida";
  a_tiempo: boolean | null;
  pospuesta: boolean;
  /** Por qué toca en otro día que el de la regla; `null` si toca en su día o la pospusieron. */
  movida_por: string | null;
  comentario: string | null;
  completada_hora: string | null;
  /** Quién la completó; `null` si no está completada. */
  completada_por: { id: number; nombre: string } | null;
  version: number;
  a_cargo: ACargo;
  asignada: boolean;
  creador_nombre: string | null;
  categoria: { id: number; nombre: string; color: string } | null;
  subtareas: { id: number; titulo: string; hecha: boolean }[];
  motivo: string | null;
  /** Racha sin resolver de la serie; solo en la fila no pospuesta que la lleva. */
  atraso: { desde: string; fechas: number } | null;
  puede_resolver: boolean;
  puede_editar: boolean;
}

export interface VistaHoy { fecha: string; atrasadas: Item[]; del_dia: Item[] }

export interface VistaCalendario { desde: string; hasta: string; hoy: string; items: Item[] }

/** `GET /api/hoy` de `quien` (exige 200). */
export async function hoyDe(quien: SesionSembrada, ahora: number = AHORA): Promise<VistaHoy> {
  const r = await como(quien, "GET", "/api/hoy", undefined, ahora);
  expect(r.status).toBe(200);
  return r.json();
}

/** `PUT /api/series/:id/ocurrencias/:fecha`. */
export function resolver(
  quien: SesionSembrada,
  serieId: number | string,
  fecha: string,
  cuerpo: unknown,
  ahora: number = AHORA,
): Promise<Response> {
  return como(quien, "PUT", `/api/series/${serieId}/ocurrencias/${fecha}`, cuerpo, ahora);
}

/** Claves exactas de una serie en las respuestas. */
export const CLAVES_SERIE = [
  "arrastrar", "creado_en", "creador_id", "descripcion", "duracion_min", "equipo_id",
  "fecha_fin", "fecha_inicio", "hora", "id", "prioridad", "regla_dia_mes", "regla_dias_semana",
  "regla_intervalo", "regla_mes", "regla_posicion", "regla_tipo", "a_cargo", "titulo", "plazo_dias",
  "si_no_habil",
].sort();

/** Claves exactas de un `Item`. */
export const CLAVES_ITEM = [
  "a_tiempo", "asignada", "atraso", "categoria", "comentario", "completada_hora", "completada_por", "creador_nombre", "cubre_a",
  "cubierta_por_nombre", "cubierta_por_mi",
  "duracion_min", "fecha_efectiva", "fecha_original", "hora", "motivo", "pospuesta", "prioridad",
  "puede_editar", "puede_resolver", "a_cargo", "serie_id",
  "situacion", "subtareas", "titulo", "version", "vence", "plazo_dias", "movida_por",
].sort();
