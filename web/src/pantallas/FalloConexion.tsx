import { Boton } from "../componentes/Boton";
import { Icono } from "../componentes/Icono";
import { MarcoAcceso } from "../componentes/MarcoAcceso";

/** No se pudo preguntar si hay sesión (red o servidor): no es lo mismo que "no has entrado". */
export function FalloConexion({ alReintentar }: { alReintentar: () => void }) {
  return (
    <MarcoAcceso>
      <div className="fallo acceso__hoja" role="alert">
        <h1 className="fallo__titulo">
          <Icono nombre="alerta" />
          No se pudo conectar con el servidor
        </h1>
        <p className="fallo__texto">Revisa tu conexión a la red de la oficina e inténtalo de nuevo.</p>
        <Boton onClick={alReintentar}>
          <Icono nombre="reintentar" />
          Reintentar
        </Boton>
      </div>
    </MarcoAcceso>
  );
}
