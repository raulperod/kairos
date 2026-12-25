import { Fallo } from "./EstadoVista";
import { MarcoAcceso } from "./MarcoAcceso";

/** Algo falló al pintar (o un `import()` no llegó): se dice en español y se ofrece recargar. */
export function FalloDePagina() {
  return (
    <MarcoAcceso>
      <Fallo
        clase="acceso__hoja"
        nivel={1}
        titulo="Algo falló al mostrar la página."
        texto="Recarga para intentarlo de nuevo. Si se repite, avisa a la administración."
        textoAccion="Recargar"
        alReintentar={() => window.location.reload()}
      />
    </MarcoAcceso>
  );
}
