import { Boton } from "./Boton";
import { Icono } from "./Icono";
import { MarcoAcceso } from "./MarcoAcceso";

/** Algo falló al pintar (o un `import()` no llegó): se dice en español y se ofrece recargar. */
export function FalloDePagina() {
  return (
    <MarcoAcceso>
      <div className="fallo acceso__hoja" role="alert">
        <h1 className="fallo__titulo">
          <Icono nombre="alerta" />
          Algo falló al mostrar la página.
        </h1>
        <p className="fallo__texto">Recarga para intentarlo de nuevo. Si se repite, avisa a la administración.</p>
        <Boton onClick={() => window.location.reload()}>
          <Icono nombre="reintentar" />
          Recargar
        </Boton>
      </div>
    </MarcoAcceso>
  );
}
