import { Cargando as Indicador } from "../componentes/EstadoVista";
import { MarcoAcceso } from "../componentes/MarcoAcceso";

/** Mientras se pregunta por primera vez si hay sesión. */
export function Cargando() {
  return (
    <MarcoAcceso>
      <Indicador texto="Cargando…" />
    </MarcoAcceso>
  );
}
