// Cifras para mostrar: miles con espacio, tamaños de archivo y el resumen de un respaldo. No
// dependen de ninguna pantalla ni de la API, así que las usan las dos capas.

/** "1 984": miles separados por un espacio que no se parte (la norma del español). */
export function cifra(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");
}

/**
 * "1.2 MB" o "350.0 KB": con un decimal y un espacio que no se parte. La unidad sale del valor ya
 * redondeado, para que nunca diga "1024.0 KB".
 */
export function tamanoArchivo(bytes: number): string {
  const kb = (bytes / 1024).toFixed(1);
  return Number(kb) >= 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)}\u00a0MB` : `${kb}\u00a0KB`;
}

/** "1.2 MB, 4 318 filas": lo que dice el aviso de "Listo" y la bitácora. */
export function resumenRespaldo(bytes: number, filas: number): string {
  return `${tamanoArchivo(bytes)}, ${cifra(filas)} ${filas === 1 ? "fila" : "filas"}`;
}
