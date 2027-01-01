import { useRef, useState } from "react";
import { type Cuenta, type CuentaCreada, type Equipo, restablecerContrasena, restablecerTotp } from "../../api/administracion";
import { aErrorApi } from "../../api/cliente";
import { useAvisoAccion } from "../../componentes/AvisoAccion";
import { Boton } from "../../componentes/Boton";
import { useConfirmacion } from "../../componentes/Dialogo";
import { motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { SecretoUnaVez } from "../../componentes/SecretoUnaVez";
import { useFoco } from "../../componentes/useFoco";
import { useSesion } from "../../sesion/ProveedorSesion";
import { useEnLinea } from "./enLinea";
import { FilaCuenta } from "./FilaCuenta";
import { FormularioCuenta } from "./FormularioCuenta";

interface Props {
  cuentas: Cuenta[];
  equipos: Equipo[];
  yoId: number;
  alAgregar(cuenta: Cuenta): void;
  alCambiar(cuenta: Cuenta): void;
}

/** Una contraseña temporal recién entregada por la API, con el nombre de su cuenta. */
type Temporal = { nombre: string; valor: string };

/** Un grupo de cuentas con su subtítulo: la administración sin equipo, o un equipo. */
type Grupo = { clave: string; titulo: string; cuentas: Cuenta[] };

/**
 * Las cuentas por grupo: "Administración" (sin equipo; solo el administrador puede no tenerlo)
 * primero y luego los equipos en el orden de su lista (por nombre). Dentro de cada grupo, el
 * orden de las cuentas no cambia. Un equipo sin cuentas no forma grupo; una cuenta de un equipo
 * que no está en la lista va al final, con el número del equipo.
 */
function agrupar(cuentas: Cuenta[], equipos: Equipo[]): Grupo[] {
  const porEquipo = new Map<number | null, Cuenta[]>();
  for (const cuenta of cuentas) porEquipo.set(cuenta.equipo_id, [...(porEquipo.get(cuenta.equipo_id) ?? []), cuenta]);
  const grupos: Grupo[] = [];
  const sinEquipo = porEquipo.get(null);
  if (sinEquipo) grupos.push({ clave: "admin", titulo: "Administración", cuentas: sinEquipo });
  for (const equipo of equipos) {
    const delEquipo = porEquipo.get(equipo.id);
    if (delEquipo) grupos.push({ clave: `equipo-${equipo.id}`, titulo: equipo.nombre, cuentas: delEquipo });
  }
  const conocidos = new Set(equipos.map((e) => e.id));
  for (const [id, delEquipo] of porEquipo) {
    if (id !== null && !conocidos.has(id)) grupos.push({ clave: `equipo-${id}`, titulo: `Equipo n.º ${id}`, cuentas: delEquipo });
  }
  return grupos;
}

/**
 * Cuentas: lista agrupada por equipo, con sus excepciones; alta, edición en la fila y
 * restablecer el acceso. La contraseña temporal vive solo en el estado de esta sección mientras se muestra; mientras
 * está a la vista no se puede pedir otra (para no perderla al sustituirla).
 */
export function SeccionCuentas({ cuentas, equipos, yoId, alAgregar, alCambiar }: Props) {
  const { aviso, mostrar: anunciar } = useAvisoAccion();
  const enLinea = useEnLinea();
  const { recargar } = useSesion();
  /** El único formulario abierto: el alta, la edición de una cuenta o ninguno. */
  const [abierto, setAbierto] = useState<"alta" | number | null>(null);
  const [temporal, setTemporal] = useState<Temporal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enVuelo = useRef(false);
  const { confirmar, dialogo } = useConfirmacion();
  const { refs, enfocar } = useFoco<string>();

  const abrir = (cual: "alta" | number) =>
    enLinea.salir(() => {
      setError(null);
      setAbierto(cual);
    });

  function creada({ contrasena_temporal, ...cuenta }: CuentaCreada) {
    alAgregar(cuenta);
    setAbierto(null);
    setTemporal({ nombre: cuenta.nombre, valor: contrasena_temporal });
    anunciar(`Cuenta de ${cuenta.nombre} creada.`);
  }

  function cerrarEdicion(id: number, cambiada?: Cuenta) {
    if (cambiada) {
      alCambiar(cambiada);
      anunciar(`Cuenta de ${cambiada.nombre} actualizada.`);
      // La propia cuenta: la barra (y la sesión) muestran el nombre nuevo.
      if (cambiada.id === yoId) void recargar().catch(() => undefined);
    }
    setAbierto(null);
    setError(null);
    enfocar(`editar-${id}`);
  }

  async function restablecer(cuenta: Cuenta, que: "contrasena" | "totp") {
    if (enVuelo.current) return;
    const confirmado = await confirmar(
      que === "contrasena"
        ? { titulo: `¿Restablecer la contraseña de ${cuenta.nombre}?`, texto: "Se cerrarán sus sesiones, se desconectarán sus apps de IA y deberá entrar con una contraseña temporal.", confirmar: "Restablecer contraseña" }
        : { titulo: `¿Desactivar la verificación en dos pasos de ${cuenta.nombre}?`, texto: "Se cerrarán sus sesiones y se desconectarán sus apps de IA. Podrá volver a activarla desde Mi cuenta.", confirmar: "Desactivar verificación" },
    );
    if (!confirmado) return;
    enVuelo.current = true;
    setOcupado(true);
    setError(null);
    try {
      if (que === "contrasena") {
        const { contrasena_temporal } = await restablecerContrasena(cuenta.id);
        alCambiar({ ...cuenta, debe_cambiar_contrasena: true, bloqueado: false });
        setAbierto(null);
        setTemporal({ nombre: cuenta.nombre, valor: contrasena_temporal });
        anunciar(`Contraseña de ${cuenta.nombre} restablecida.`);
      } else {
        await restablecerTotp(cuenta.id);
        alCambiar({ ...cuenta, totp_activo: false, bloqueado: false });
        anunciar(`Se desactivó la verificación en dos pasos de ${cuenta.nombre}.`);
        cerrarEdicion(cuenta.id);
      }
    } catch (causa) {
      if (aErrorApi(causa).estado !== 401) {
        setError(motivoDelFallo(aErrorApi(causa)));
        enfocar("error");
      }
    } finally {
      enVuelo.current = false;
      setOcupado(false);
    }
  }

  return (
    <section className="formulario__grupo admin__seccion" id="cuentas" aria-labelledby="admin-cuentas">
      <div className="admin__cabeza">
        <h2 className="seccion__titulo" id="admin-cuentas">
          Cuentas
        </h2>
        <Boton variante="secundario" ref={refs("nueva")} disabled={abierto === "alta" || temporal !== null} onClick={() => abrir("alta")}>
          <Icono nombre="mas" />
          Nueva cuenta
        </Boton>
      </div>
      {aviso}
      {temporal && (
        <SecretoUnaVez
          titulo={`Contraseña temporal de ${temporal.nombre}`}
          valores={[temporal.valor]}
          explicacion="Entrégasela a la persona por un medio seguro. Deberá cambiarla al entrar."
          advertencia="No se volverá a mostrar."
          etiquetaCopiar="Copiar contraseña"
          etiquetaConfirmar="Ya la copié"
          alConfirmar={() => {
            setTemporal(null);
            enfocar("nueva");
          }}
        />
      )}
      {abierto === "alta" && (
        <FormularioCuenta
          equipos={equipos}
          alCrear={creada}
          alCancelar={() => {
            setAbierto(null);
            enfocar("nueva");
          }}
          confirmar={confirmar}
          sucio={enLinea.sucio}
        />
      )}
      {agrupar(cuentas, equipos).map((grupo) => (
        <section key={grupo.clave} className="admin__grupo" aria-labelledby={`grupo-${grupo.clave}`}>
          <h3 className="seccion__subtitulo" id={`grupo-${grupo.clave}`}>
            {grupo.titulo}
          </h3>
          <ul className="lista">
            {grupo.cuentas.map((cuenta) => (
              <FilaCuenta key={cuenta.id} cuenta={cuenta} propia={cuenta.id === yoId} refEditar={refs(`editar-${cuenta.id}`)} alEditar={() => abrir(cuenta.id)}>
                {abierto === cuenta.id && (
                  <FormularioCuenta
                    cuenta={cuenta}
                    propia={cuenta.id === yoId}
                    equipos={equipos}
                    ocupado={ocupado}
                    temporalPendiente={temporal !== null}
                    alGuardar={(cambiada) => cerrarEdicion(cuenta.id, cambiada)}
                    alCancelar={() => cerrarEdicion(cuenta.id)}
                    alRestablecer={(que) => void restablecer(cuenta, que)}
                    confirmar={confirmar}
                    sucio={enLinea.sucio}
                    errorAcceso={error}
                    refError={refs("error")}
                  />
                )}
              </FilaCuenta>
            ))}
          </ul>
        </section>
      ))}
      {dialogo}
      {enLinea.dialogo}
    </section>
  );
}
