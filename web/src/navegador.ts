/** Recarga la página completa (aislada para poder simularla en las pruebas). */
export function recargarPagina(): void {
  window.location.reload();
}

/**
 * Navegación completa a `url` (fuera de la aplicación, p. ej. de vuelta a la app de IA tras el
 * consentimiento). Aislada para poder simularla en las pruebas.
 */
export function irA(url: string): void {
  window.location.assign(url);
}

/**
 * Guarda `blob` como descarga con el nombre `nombre`: un enlace `download` a una URL del blob,
 * pulsado por código. La URL se suelta un momento después (el navegador ya tomó la descarga).
 * Aislada para poder simularla en las pruebas (jsdom no descarga).
 */
export function guardarArchivo(blob: Blob, nombre: string): void {
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombre;
  enlace.hidden = true;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
