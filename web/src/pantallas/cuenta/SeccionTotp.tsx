import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { aErrorApi } from "../../api/cliente";
import { generarTotp } from "../../api/cuenta";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Nota } from "../../componentes/Nota";
import { SecretoUnaVez } from "../../componentes/SecretoUnaVez";
import { useFoco } from "../../componentes/useFoco";
import { useSesion, type Yo } from "../../sesion/ProveedorSesion";
import { ActivarTotp } from "./ActivarTotp";
import { DesactivarTotp } from "./DesactivarTotp";

type Paso = { paso: "reposo" } | { paso: "activando"; uri: string } | { paso: "desactivando" };

const YA_ACTIVA = "La verificación en dos pasos ya estaba activa. Se actualizó tu cuenta.";
/** Estado de navegación con que el modo restringido pide ir a Hoy en cuanto termine (ver `rutas.tsx`). */
export const IR_A_HOY = { irA: "/" };

interface Props {
  yo: Yo;
  anunciar(mensaje: string): void;
  /** Los códigos de recuperación a la vista (sin confirmar), o `null`. Los guarda `MiCuenta`. */
  codigos: string[] | null;
  ponerCodigos(codigos: string[] | null): void;
}

/**
 * Verificación en dos pasos de la propia cuenta. Los códigos de recuperación viven en el estado
 * de `MiCuenta` (no de una rama que dependa de `yo`): la sesión NO se recarga hasta que la
 * persona confirma que los guardó (recargarla antes recalcula las rutas y, en el modo
 * restringido, desmonta la pantalla).
 */
export function SeccionTotp({ yo, anunciar, codigos, ponerCodigos }: Props) {
  const { recargar, actualizar } = useSesion();
  const navegar = useNavigate();
  const [paso, setPaso] = useState<Paso>({ paso: "reposo" });
  const [error, setError] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);
  const [hecho, setHecho] = useState<string | null>(null);
  const enVuelo = useRef(false);
  const { refs, enfocar } = useFoco<"activar" | "desactivar" | "error">();
  const restringido = yo.totp_requerido && !yo.totp_activo;

  /** Recarga la sesión; si no se puede, lo dice aquí (la cuenta en pantalla se conserva). */
  async function actualizarCuenta() {
    try {
      await recargar();
    } catch (causa) {
      setError(aErrorApi(causa).mensaje);
      enfocar("error");
    }
  }

  async function empezar() {
    if (enVuelo.current) return;
    enVuelo.current = true;
    setGenerando(true);
    setError(null);
    setHecho(null);
    try {
      setPaso({ paso: "activando", uri: (await generarTotp()).uri });
    } catch (causa) {
      const fallo = aErrorApi(causa);
      if (fallo.estado === 409) {
        anunciar(YA_ACTIVA);
        await actualizarCuenta();
      } else if (fallo.estado !== 401) {
        setError(fallo.mensaje);
        enfocar("error");
      }
    } finally {
      enVuelo.current = false;
      setGenerando(false);
    }
  }

  function volver(foco: "activar" | "desactivar") {
    setPaso({ paso: "reposo" });
    enfocar(foco);
  }

  async function yaLosGuarde() {
    ponerCodigos(null);
    // En el modo restringido, al salir de él se va a Hoy (la ruta de la app completa lo atiende).
    if (restringido) navegar("/cuenta", { replace: true, state: IR_A_HOY });
    anunciar("Verificación en dos pasos activada.");
    setHecho("Verificación en dos pasos activada.");
    await actualizarCuenta();
    enfocar("desactivar");
  }

  function desactivada(nuevo: Yo) {
    actualizar(nuevo);
    anunciar("Verificación en dos pasos desactivada.");
    setHecho("Verificación en dos pasos desactivada.");
    volver("activar");
  }

  const estado = yo.totp_activo ? "Activa" : "Inactiva";
  return (
    <section className="cuenta__subseccion" aria-labelledby="cuenta-totp-titulo">
      <h3 className="seccion__subtitulo" id="cuenta-totp-titulo">
        Verificación en dos pasos
      </h3>
      {codigos ? (
        <SecretoUnaVez
          titulo="Códigos de recuperación"
          valores={codigos}
          explicacion="Guárdalos en un lugar seguro, fuera de este dispositivo. Cada uno sirve una sola vez para entrar si no tienes tu aplicación a mano."
          advertencia="No se volverán a mostrar."
          etiquetaCopiar="Copiar códigos"
          etiquetaConfirmar="Ya los guardé"
          alConfirmar={() => void yaLosGuarde()}
        />
      ) : (
        <>
          <p className="cuenta__estado">
            <span className={`etiqueta${yo.totp_activo ? " etiqueta--impresa" : ""}`}>{estado}</span>
            <span className="cuenta__explicacion">
              {yo.totp_activo
                ? "Al entrar te pedimos, además de la contraseña, el código de tu aplicación de autenticación."
                : "Al entrar te pediremos, además de la contraseña, un código de 6 dígitos de una aplicación de autenticación en tu celular."}
            </span>
          </p>
          {yo.totp_requerido && (
            <Nota icono="candado">
              {yo.totp_activo
                ? "Tu rol exige la verificación en dos pasos, así que no se puede desactivar."
                : "Tu rol exige la verificación en dos pasos. No podrás usar la aplicación hasta activarla."}
            </Nota>
          )}
          {hecho && <Nota icono="check">{hecho}</Nota>}
          {error && <Alerta id="cuenta-totp-error" ref={refs("error")} titulo={error} />}
          {paso.paso === "activando" && (
            <ActivarTotp
              uri={paso.uri}
              alActivar={(nuevos) => {
                setPaso({ paso: "reposo" });
                ponerCodigos(nuevos);
              }}
              alConflicto={() => {
                anunciar(YA_ACTIVA);
                setPaso({ paso: "reposo" });
                void actualizarCuenta();
              }}
              alCancelar={() => volver("activar")}
              anunciar={anunciar}
            />
          )}
          {paso.paso === "desactivando" && <DesactivarTotp alDesactivar={desactivada} alCancelar={() => volver("desactivar")} />}
          {paso.paso === "reposo" && !yo.totp_activo && (
            <div className="cuenta__acciones">
              <Boton ref={refs("activar")} ocupado={generando} onClick={() => void empezar()}>
                {generando ? "Preparando…" : "Activar verificación"}
              </Boton>
            </div>
          )}
          {paso.paso === "reposo" && yo.totp_activo && !yo.totp_requerido && (
            <div className="cuenta__acciones">
              <Boton
                variante="secundario"
                ref={refs("desactivar")}
                onClick={() => {
                  setHecho(null);
                  setPaso({ paso: "desactivando" });
                }}
              >
                Desactivar verificación
              </Boton>
            </div>
          )}
        </>
      )}
    </section>
  );
}
