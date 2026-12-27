// Iconos de trazo de la maqueta (24 × 24, trazo de 1.75 que pone la clase `.icono`).

const TRAZOS = {
  alerta: (
    <>
      <path d="M12 3.5l9 16H3z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  candado: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  reintentar: (
    <>
      <path d="M20 12a8 8 0 1 1-2.4-5.7" />
      <path d="M20 4v5h-5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  sol: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>
  ),
  luna: <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  hoy: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
      <path d="M8 14h3v3H8z" />
    </>
  ),
  calendario: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4M3 15.5h18M9 10v11M15 10v11" />
    </>
  ),
  // Fase 3 (docs/maqueta/fase-3): ejes con una línea que sube, el destino "Seguimiento".
  seguimiento: (
    <>
      <path d="M4 4v16h16" />
      <path d="M7.5 15l3.5-4 3 2.5L19 7.5" />
      <path d="M15.5 7.5H19V11" />
    </>
  ),
  // Fase 3: buscar (lupa) y "Periodo y filtros" (embudo).
  buscar: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5L20.5 20.5" />
    </>
  ),
  filtros: <path d="M4 5h16l-6.2 7.6V19l-3.6-1.8v-4.6z" />,
  mas: <path d="M12 5v14M5 12h14" />,
  cuenta: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  admin: <path d="M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  comentario: <path d="M4 5h16v11H9.5L5 20v-4H4z" />,
  atraso: (
    <>
      <path d="M4.5 9A8 8 0 1 1 4 13" />
      <path d="M4 4v5h5" />
      <path d="M12 8v4.5l3 2" />
    </>
  ),
  // Crítica 2 (docs/maqueta/critica-2-lenguaje): la casilla que quedó en blanco, "Sin resolver".
  sinResolver: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8.5 12h7" />
    </>
  ),
  // Nuevo (no está en la maqueta): flecha de las listas desplegables, mismo trazo.
  abajo: <path d="M6 9l6 6 6-6" />,
  // Fase 2 (docs/maqueta/fase-2): acciones de la fila, subtareas, personas y estados nuevos.
  masAcciones: (
    <g strokeWidth="2.6">
      <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" />
    </g>
  ),
  derecha: <path d="M9 6l6 6-6 6" />,
  subtareas: (
    <>
      <path d="M10 6h10M10 12h10M10 18h10M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11" />
      <circle cx="5.5" cy="18" r="1.5" />
    </>
  ),
  pospuesta: (
    <>
      <path d="M20 11V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7" />
      <path d="M3 10h17M8 3v4M15 3v4" />
      <path d="M15 17.5h6M18.5 15l2.5 2.5-2.5 2.5" />
    </>
  ),
  // Fecha que movió el calendario (un festivo o el fin de semana): desde una raya, hacia otro día.
  movida: <path d="M5 5v14M9 12h11M15 7l5 5-5 5" />,
  omitir: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 18L18 6" />
    </>
  ),
  anular: <path d="M6 18L18 6" />,
  detalle: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5M9 12h7M9 16h7" />
    </>
  ),
  editar: (
    <>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </>
  ),
  // Crítica 2 (docs/maqueta/critica-2-orden): persona con la flecha de "Pospuesta", solo icono en la fila.
  asignada: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c1-3.6 3.6-5.5 6.5-5.5 1.6 0 3 .5 4.2 1.5" />
      <path d="M15 17.5h6M18.5 15l2.5 2.5-2.5 2.5" />
    </>
  ),
  // Editor de subtareas.
  subir: <path d="M12 19V5M6 11l6-6 6 6" />,
  bajar: <path d="M12 5v14M6 13l6 6 6-6" />,
  quitar: <path d="M6 6l12 12M18 6L6 18" />,
  // Detalle: volver, pausas y eliminar.
  izquierda: <path d="M15 6l-6 6 6 6" />,
  pausa: <path d="M9 5v14M15 5v14" />,
  tabla: <path d="M4 6h16M4 12h16M4 18h16M9 6v12" />,
  // Fase 3: las descargas (hoja de cálculo y documento con palomita).
  "hoja-calculo": (
    <>
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M4 9h16M4 15h16M10 3v18" />
    </>
  ),
  documento: (
    <>
      <path d="M6 3h9l4 4v14H6z" />
      <path d="M14 3v5h5" />
      <path d="M9 13.5l2.5 2.5L15 12" />
    </>
  ),
  reanudar: <path d="M8 5l11 7-11 7z" />,
  eliminar: (
    <>
      <path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  // Los tres de la bitácora (maqueta de la fase 3): sesión, actividad y categoría.
  llave: (
    <>
      <circle cx="8" cy="12" r="4" />
      <path d="M12 12h9M18 12v3M21 12v2.5" />
    </>
  ),
  tarjeta: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="1.5" />
      <path d="M6 7V4.5h6V7" />
      <path d="M7 12h10M7 16h6" />
    </>
  ),
  etiqueta: (
    <>
      <path d="M3.5 12.5V4h8.5l8.5 8.5-8.5 8.5z" />
      <circle cx="8" cy="8.5" r="1.3" />
    </>
  ),
  // Fase 4 (docs/maqueta/fase-4): el correo de prueba y "Tienes cambios sin guardar".
  sobre: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="1.5" />
      <path d="M3.5 6.5l8.5 6.5 8.5-6.5" />
    </>
  ),
  reloj: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  // Fase 5 (docs/maqueta/fase-5): las notificaciones y "Este equipo".
  campana: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
    </>
  ),
  campanaNo: (
    <>
      <path d="M6 16.5V11a6 6 0 0 1 9.2-5.1M18 10.5v6l1.5 2H8" />
      <path d="M10 20.5a2 2 0 0 0 4 0" />
      <path d="M4 4l16 16" />
    </>
  ),
  equipos: (
    <>
      <rect x="2.5" y="5" width="13" height="9.5" rx="1.2" />
      <path d="M6 18h6M9 14.5V18" />
      <rect x="16.5" y="9" width="5" height="10" rx="1.2" />
    </>
  ),
  // Varios responsables (docs/maqueta/varios-responsables): dos personas, la de atrás asomando,
  // y tres en hilera para todo el equipo. Mismo trazo que "cuenta".
  varias: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M2.5 20c1-3.6 3.5-5.5 6.5-5.5s5.5 1.9 6.5 5.5" />
      <path d="M15.5 5.2a3.5 3.5 0 0 1 0 6.6" />
      <path d="M18.2 15c1.6.8 2.7 2.4 3.3 5" />
    </>
  ),
  todoEquipo: (
    <>
      <circle cx="12" cy="8" r="3" />
      <path d="M6.5 20c.8-3.2 2.8-5 5.5-5s4.7 1.8 5.5 5" />
      <circle cx="5" cy="10.5" r="2.2" />
      <path d="M1.8 18.5c.4-2 1.5-3.3 3.2-3.6" />
      <circle cx="19" cy="10.5" r="2.2" />
      <path d="M22.2 18.5c-.4-2-1.5-3.3-3.2-3.6" />
    </>
  ),
  compartir: (
    <>
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </>
  ),
};

export type NombreIcono = keyof typeof TRAZOS;

/** Icono decorativo: siempre va junto a un texto que dice lo mismo. */
export function Icono({ nombre, chico = false, clase }: { nombre: NombreIcono; chico?: boolean; /** Clase extra. */ clase?: string }) {
  const clases = ["icono", chico && "icono--chico", clase].filter(Boolean).join(" ");
  return (
    <svg className={clases} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {TRAZOS[nombre]}
    </svg>
  );
}
