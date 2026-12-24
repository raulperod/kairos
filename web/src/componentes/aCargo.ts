// Cómo se dice quién lleva una actividad (funciones puras). La regla del texto compacto es la
// de la maqueta aprobada (docs/maqueta/varios-responsables, decisión 6 y "Aprobación"): una
// persona con su nombre completo, varias con el nombre de pila ("Tú" primero), todos hasta tres
// y, desde cuatro, dos y "+N".
import type { ACargo, QuienCompleto } from "../api/actividades";

type PersonaACargo = { id: number; nombre: string };

/**
 * "Equipo Soporte": el equipo como se nombra en las filas (igual que `ACargo::texto` de la API).
 * Si el nombre ya empieza con "Equipo" (sin distinguir mayúsculas), no se repite.
 */
export function nombreDeEquipo(nombre: string): string {
  const limpio = nombre.trim();
  return /^equipo(\s|$)/i.test(limpio) ? limpio : `Equipo ${limpio}`;
}

/** El nombre de pila: la primera palabra. */
export const nombreDePila = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? nombre;

/**
 * Una fecha que cubre una suplente: "Cubre a Laura" viendo lo propio (o sin el nombre de la
 * suplente) y "Ana cubre a Laura" viendo a otros (`conSuplente`).
 */
export function textoCubre(cubreA: string, cubiertaPor: string | null, conSuplente: boolean): string {
  const titular = nombreDePila(cubreA);
  return conSuplente && cubiertaPor ? `${nombreDePila(cubiertaPor)} cubre a ${titular}` : `Cubre a ${titular}`;
}

/** `textoCubre` a media frase, para los nombres accesibles: "cubre a Laura", "Ana cubre a Laura". */
export function fraseCubre(cubreA: string, cubiertaPor: string | null, conSuplente: boolean): string {
  const texto = textoCubre(cubreA, cubiertaPor, conSuplente);
  return texto.startsWith("Cubre") ? `c${texto.slice(1)}` : texto;
}

/** Si la fila de una fecha cubierta dice además quién la lleva: solo si su texto no dice ya de quién es. */
export const cubreDiceQuien = (cubiertaPor: string | null, conSuplente: boolean) => !conSuplente || cubiertaPor !== null;

/** Sin mayúsculas ni acentos. */
const simple = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("es");

/** "e" ante un sonido /i/ ("Ana e Iván", "Luis e Hilda"); "y" en otro caso ("Ana y Hielo"). */
function conjuncion(siguiente: string): "e" | "y" {
  const [primera, segunda, tercera] = simple(siguiente.trim());
  const vocal = (c: string | undefined) => c !== undefined && "aeiou".includes(c);
  const suenaI = (primera === "i" && !vocal(segunda)) || (primera === "h" && segunda === "i" && !vocal(tercera));
  return suenaI ? "e" : "y";
}

/** "Ana", "Ana e Iván", "Ana, Iván y Luis". */
export function unirNombres(nombres: string[]): string {
  if (nombres.length <= 1) return nombres[0] ?? "";
  const ultimo = nombres[nombres.length - 1];
  return `${nombres.slice(0, -1).join(", ")} ${conjuncion(ultimo)} ${ultimo}`;
}

/** Las personas con quien mira primero (el resto en el orden de la API, que es por nombre). */
function yoPrimero(personas: PersonaACargo[], yoId: number): PersonaACargo[] {
  return [...personas.filter((p) => p.id === yoId), ...personas.filter((p) => p.id !== yoId)];
}

/**
 * El texto compacto de quién la lleva: "Tú" o "Ana Ruiz" (una sola persona), "Ana e Iván",
 * "Tú, Ana e Iván", "Ana, Iván +2" (desde cuatro) o "Equipo Soporte".
 */
export function textoACargo(a: ACargo, yoId: number): string {
  if (a.tipo === "equipo") return nombreDeEquipo(a.equipo.nombre);
  const personas = yoPrimero(a.personas, yoId);
  const nombre = (p: PersonaACargo) => (p.id === yoId ? "Tú" : nombreDePila(p.nombre));
  if (personas.length === 1) return personas[0].id === yoId ? "Tú" : personas[0].nombre;
  return compacto(personas.map(nombre), personas.length);
}

/** Dos nombres y "+N" desde cuatro personas en total; si no, todos. */
function compacto(nombres: string[], total: number): string {
  if (total <= 3) return unirNombres(nombres);
  return `${nombres.slice(0, 2).join(", ")} +${nombres.length - 2}`;
}

/** La lleva únicamente quien mira (lo propio de siempre: la fila no dice nada). */
export function soloQuienMira(a: ACargo, yoId: number | undefined): boolean {
  return a.tipo === "personas" && a.personas.length === 1 && a.personas[0].id === yoId;
}

/**
 * Viendo lo propio: las demás personas, sin "Tú" y con "con" ("con Iván y Luis", "con Iván,
 * Luis +1"), o el equipo. Si quien mira no está en la lista, el texto de siempre.
 */
export function conQuien(a: ACargo, yoId: number): string {
  if (a.tipo === "personas" && a.personas.length > 1 && a.personas.some((p) => p.id === yoId)) {
    const otras = a.personas.filter((p) => p.id !== yoId).map((p) => nombreDePila(p.nombre));
    return `con ${compacto(otras, a.personas.length)}`;
  }
  return textoACargo(a, yoId);
}

/**
 * Quién la marcó, si hay que decirlo ("por Iván" junto al sello): solo si no fue quien mira (por
 * id) ni la única persona que la lleva, porque eso ya lo dice la fila.
 */
export function marcadaPorOtra(por: QuienCompleto | null, a: ACargo, yoId?: number): QuienCompleto | null {
  if (!por || por.id === yoId) return null;
  if (a.tipo === "personas" && a.personas.length === 1 && a.personas[0].id === por.id) return null;
  return por;
}

/** Dentro de una frase: "a cargo de Ana Ruiz (tú) e Iván Soto" o "a cargo de todo el equipo: Equipo Soporte". */
export function fraseACargo(a: ACargo, yoId?: number): string {
  return a.tipo === "equipo" ? `a cargo de todo el equipo: ${nombreDeEquipo(a.equipo.nombre)}` : `a cargo de ${nombresACargo(a, yoId)}`;
}

/** Para el lector de pantalla: "A cargo de Ana Ruiz (tú) e Iván Soto" o "A cargo de todo el equipo: Equipo Soporte". */
export function aCargoLector(a: ACargo, yoId?: number): string {
  const frase = fraseACargo(a, yoId);
  return frase.charAt(0).toLocaleUpperCase("es") + frase.slice(1);
}

/**
 * Quién la lleva dentro de una frase, con todos los nombres: "tú", "Ana Ruiz", "tú, Ana e Iván"
 * o "todo Equipo Soporte". `varias`: el verbo va en plural.
 */
export function aCargoEnFrase(a: ACargo, yoId: number): { texto: string; varias: boolean } {
  if (a.tipo === "equipo") return { texto: `todo ${nombreDeEquipo(a.equipo.nombre)}`, varias: false };
  const personas = yoPrimero(a.personas, yoId);
  if (personas.length === 1) return { texto: personas[0].id === yoId ? "tú" : personas[0].nombre, varias: false };
  return { texto: unirNombres(personas.map((p) => (p.id === yoId ? "tú" : nombreDePila(p.nombre)))), varias: true };
}

/**
 * Los nombres completos ("Ana Ruiz", "Ana Ruiz e Iván Soto") o "Equipo Soporte", con "(tú)" tras
 * quien mira si se da `yoId`. Para leer entero (lector de pantalla, PDF, detalle).
 */
export function nombresACargo(a: ACargo, yoId?: number): string {
  if (a.tipo === "equipo") return nombreDeEquipo(a.equipo.nombre);
  return unirNombres(a.personas.map((p) => (p.id === yoId ? `${p.nombre} (tú)` : p.nombre)));
}
