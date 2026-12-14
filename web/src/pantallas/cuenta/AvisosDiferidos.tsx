import { lazy, type ReactNode, Suspense, useId, useState } from "react";
import { Alerta } from "../../componentes/Alerta";
import { Icono } from "../../componentes/Icono";
import { LimiteDeError } from "../../componentes/LimiteDeError";
import { useSesion } from "../../sesion/ProveedorSesion";

/** Un `lazy()` nuevo en cada intento: React recuerda el fallo de un `import()` y no lo repite. */
const cargar = () => lazy(() => import("./SeccionAvisos").then((m) => ({ default: m.SeccionAvisos })));

/** La sección sin sus avisos (título y a dónde llegan), mientras llega su código o si no llegó. */
function Marco({ children }: { children: ReactNode }) {
  const id = useId();
  const { yo } = useSesion();
  return (
    <section className="formulario__grupo cuenta__seccion" aria-labelledby={id}>
      <h2 className="formulario__titulo" id={id}>
        Avisos
      </h2>
      {yo && (
        <p className="avisos__destino">
          Por correo a <span className="registro">{yo.correo}</span>, y como notificación en los navegadores donde las actives.
        </p>
      )}
      {children}
    </section>
  );
}

/**
 * "Avisos" con su código aparte (se baja al abrir Mi cuenta, no con el paquete
 * principal). Mi cuenta en sí sigue en el paquete principal: es la única pantalla del modo
 * restringido, donde esta sección no se monta. Si el código no llega (sin red, o tras un
 * despliegue), solo esta sección lo dice, con "Reintentar".
 */
export function AvisosDiferidos({ anunciar }: { anunciar(mensaje: string): void }) {
  const [SeccionAvisos, setSeccionAvisos] = useState(cargar);
  return (
    <LimiteDeError
      alReintentar={() => setSeccionAvisos(cargar)}
      alFallar={(reintentar) => (
        <Marco>
          <Alerta id="avisos-sin-codigo" titulo="No se pudo cargar esta sección." texto="Revisa tu conexión." />
          <div>
            <button className="boton boton--secundario" type="button" onClick={reintentar}>
              <Icono nombre="reintentar" />
              Reintentar
            </button>
          </div>
        </Marco>
      )}
    >
      <Suspense
        fallback={
          <Marco>
            <p className="avisos__cargando">
              <span className="giro" aria-hidden="true" />
              Cargando tus avisos…
            </p>
          </Marco>
        }
      >
        <SeccionAvisos anunciar={anunciar} />
      </Suspense>
    </LimiteDeError>
  );
}
