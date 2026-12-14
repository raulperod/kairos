/**
 * Pantalla provisional de una ruta que ya existe pero todavía no se construye (Calendario,
 * Detalle y Editar). Las tareas que las construyen la reemplazan.
 */
export function EnConstruccion({ titulo }: { titulo: string }) {
  return (
    <div className="hoja">
      <h1 className="separador__pestana">{titulo}</h1>
      <div className="hoja__tarjeta">
        <p>En construcción</p>
      </div>
    </div>
  );
}
