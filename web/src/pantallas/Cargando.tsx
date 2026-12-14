import { MarcoAcceso } from "../componentes/MarcoAcceso";

/** Mientras se pregunta por primera vez si hay sesión. */
export function Cargando() {
  return (
    <MarcoAcceso>
      <p className="cargando" role="status">
        <span className="cargando__giro" aria-hidden="true" />
        Cargando…
      </p>
    </MarcoAcceso>
  );
}
