/**
 * La marca de Kairos: el símbolo (la tarjeta y su pestaña) y la palabra, en una sola tinta.
 * Trazos de `docs/marca/horizontal.svg`; el color llega por `currentColor` para que el tema
 * decida: tinta impresa en claro, tinta clara en oscuro (la versión negativa).
 */
export function Marca({ className }: { className?: string }) {
  return (
    <svg className={className ? `marca ${className}` : "marca"} viewBox="0 0 152 32" role="img" aria-label="Kairos" focusable="false">
      <g fill="currentColor">
        <path fillRule="evenodd" d="M4 4h8v24H4z M14 14V9L26 2v9l-9 5 12 5v9l-15-8z" />
        <g transform="translate(41 1)">
          <path
            d="M2 3v22 M17 3 3 16 M8 12l10 13 M37 10v15 M36 14c-3-8-15-6-15 4s12 11 15 3 M45 11v14 M54 25V11m0 6q2-8 9-7 M81 18c0-11-16-11-16 0s16 11 16 0z M99 12c-6-5-15-2-13 3 2 4 13 2 13 7 0 5-10 6-15 2"
            fill="none"
            stroke="currentColor"
            strokeWidth="4.2"
            strokeLinecap="square"
            strokeLinejoin="round"
          />
          <path d="M42 3l6-3v5l-6 3z" />
        </g>
      </g>
    </svg>
  );
}
