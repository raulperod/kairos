/** Los cinco estados que tienen glifo propio (The Shape Per State Rule). */
export type EstadoGlifo = "hecha" | "pendiente" | "atrasada" | "sin-resolver" | "omitida";

/**
 * Un dibujo propio por estado (16 × 16), no un punto de color: hecha (cuadro lleno con
 * palomita), pendiente (cuadro vacío), atrasada (reloj con flecha atrás), sin resolver (el
 * cuadro de la casilla con una raya horizontal: quedó en blanco) y omitida (cuadro punteado con
 * raya diagonal). Decorativo: siempre va junto a la palabra o a un nombre que lo dice.
 * Lo usan las celdas del Mes y la columna de la casilla del historial de Seguimiento.
 */
export function Glifo({ estado }: { estado: EstadoGlifo }) {
  return (
    <svg className="glifo" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {estado === "hecha" && (
        <>
          <rect className="glifo__relleno" x="1.5" y="1.5" width="13" height="13" rx="2" />
          <path className="glifo__marca" d="M4.6 8.3l2.2 2.2 4.6-4.9" />
        </>
      )}
      {estado === "pendiente" && <rect x="2" y="2" width="12" height="12" rx="2" />}
      {estado === "atrasada" && (
        <>
          <path d="M3.2 6A5.5 5.5 0 1 1 2.6 9" />
          <path d="M2.5 2.5v3.6h3.6" />
          <path d="M8 5.2v3.1l2 1.4" />
        </>
      )}
      {estado === "sin-resolver" && (
        <>
          <rect x="2" y="2" width="12" height="12" rx="2" />
          <path d="M5.2 8h5.6" />
        </>
      )}
      {estado === "omitida" && (
        <>
          <rect x="2" y="2" width="12" height="12" rx="2" strokeDasharray="2.4 2" />
          <path d="M4.8 11.2l6.4-6.4" />
        </>
      )}
    </svg>
  );
}
