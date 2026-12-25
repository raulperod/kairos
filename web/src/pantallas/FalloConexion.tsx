import { ErrorApi } from "../api/cliente";
import { Fallo } from "../componentes/EstadoVista";
import { MarcoAcceso } from "../componentes/MarcoAcceso";

interface Props {
  alReintentar(): void;
  /** Qué falló; sin él se supone la red. */
  error?: ErrorApi;
}

/** No se pudo preguntar si hay sesión (red o servidor): no es lo mismo que "no has entrado". */
export function FalloConexion({ alReintentar, error = new ErrorApi(0, "red", "") }: Props) {
  return (
    <MarcoAcceso>
      <div className="acceso__hoja">
        <Fallo nivel={1} titulo="No se pudo conectar con el servidor." error={error} alReintentar={alReintentar} />
      </div>
    </MarcoAcceso>
  );
}
