// Precarga de "Hoy" al abrir la app: `GET /api/hoy` sale junto con `GET /api/yo` en lugar de
// esperar a que la sesión responda (antes eran dos viajes seguidos, ~650 ms de más).

/** Una precarga vale este tiempo; después se pide de nuevo. */
const VIGENCIA_MS = 15_000;

let pendiente: { inicio: number; promesa: Promise<unknown> } | null = null;

/**
 * Pide `GET /api/hoy` de "Mis actividades" sin pasar por `pedir`: si falla (sin sesión, modo
 * restringido, red) no avisa a nadie ni recarga nada; la vista lo pedirá de nuevo por la vía
 * normal y ahí se trata el error.
 */
export function precargarHoy(): void {
  pendiente = {
    inicio: Date.now(),
    promesa: fetch("/api/hoy", { credentials: "same-origin", redirect: "manual" })
      .then(async (respuesta) => (respuesta.ok ? ((await respuesta.json()) as unknown) : null))
      .catch(() => null),
  };
}

/**
 * La precarga, una sola vez: la siguiente llamada ya no la ve. `null` (sin esperar nada) si no
 * hubo o si ya venció; si se tomó, su promesa da `null` cuando falló.
 */
export function tomarPrecargaHoy(): Promise<unknown> | null {
  const tomada = pendiente;
  pendiente = null;
  if (!tomada || Date.now() - tomada.inicio > VIGENCIA_MS) return null;
  return tomada.promesa;
}
