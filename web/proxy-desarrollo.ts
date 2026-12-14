// Ajustes del proxy de /api del servidor de desarrollo de Vite. SOLO desarrollo: nada de esto
// existe en el build de producción. En local no hay Cloudflare Access y la API compara el
// Origin con su propio origen; en producción Access pone el correo y el origen es el mismo.

/** La parte de `http.ClientRequest` que usa el proxy (así se puede probar sin Node). */
export interface PeticionProxy {
  getHeader(nombre: string): unknown;
  getHeaderNames(): string[];
  setHeader(nombre: string, valor: string): unknown;
  removeHeader(nombre: string): void;
}

/**
 * Devuelve el ajuste de cada petición hacia la API:
 * 1. Quita todo `X-Dev-*` que mande el cliente: ni en desarrollo una página puede fijarlos.
 * 2. Con `correo` (la variable `DEV_CORREO`) no vacío, pone `X-Dev-Correo`. Sin él no pone nada
 *    y la API responde 401 a todo salvo `/api/salud`.
 * 3. Si la petición trae `Origin` (el navegador manda el de Vite), lo cambia por `destino`.
 */
export function ajustarPeticion(correo: string | undefined, destino: string): (peticion: PeticionProxy) => void {
  const correoLimpio = correo?.trim();
  return (peticion) => {
    for (const nombre of peticion.getHeaderNames()) {
      if (nombre.toLowerCase().startsWith("x-dev-")) peticion.removeHeader(nombre);
    }
    if (correoLimpio) peticion.setHeader("X-Dev-Correo", correoLimpio);
    if (peticion.getHeader("origin") !== undefined) peticion.setHeader("Origin", destino);
  };
}
