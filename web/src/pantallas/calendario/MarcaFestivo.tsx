/**
 * El festivo en el encabezado de su día, en palabras (no solo color). Donde no cabe entero (la
 * celda del Mes, la columna de la Semana) se corta con puntos suspensivos y el `title` lo da
 * completo; el lector lo oye en el nombre del día.
 */
export function MarcaFestivo({ nombre, conPalabra = false, oculta = false }: { nombre: string; conPalabra?: boolean; oculta?: boolean }) {
  return (
    <span className={conPalabra ? "marca-festivo marca-festivo--entera" : "marca-festivo"} title={nombre} aria-hidden={oculta || undefined}>
      {conPalabra ? `Festivo: ${nombre}` : nombre}
    </span>
  );
}
