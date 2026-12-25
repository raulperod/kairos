import { type FormEvent, type Ref, useEffect, useRef, useState } from "react";
import { type CambiosCuenta, type Cuenta, type CuentaCreada, crearCuenta, editarCuenta, type Equipo, type Rol } from "../../api/administracion";
import { aErrorApi } from "../../api/cliente";
import { NOMBRE_ROL } from "../../api/cuenta";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoSeleccion } from "../../componentes/Campo";
import type { Pregunta } from "../../componentes/Dialogo";
import { motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { alEscape, type Sucio, useMarcarSucio } from "./enLinea";

type NombreCampo = "nombre" | "correo" | "rol" | "equipo_id" | "activo";
const ORDEN: NombreCampo[] = ["nombre", "correo", "rol", "equipo_id", "activo"];
const ROLES: Rol[] = ["admin", "jefe", "miembro"];

interface Props {
  sucio: Sucio;
  /** Por qué no se pudo restablecer el acceso, y la referencia para llevar ahí el foco. */
  errorAcceso?: string | null;
  refError?: Ref<HTMLDivElement>;
  /** Sin `cuenta`, es el alta; con ella, la edición de esa cuenta. */
  cuenta?: Cuenta;
  /** La cuenta es la de quien administra: sin rol ni "activa" (la API lo rechaza) ni restablecer. */
  propia?: boolean;
  equipos: Equipo[];
  /** Hay un restablecimiento en curso. */
  ocupado?: boolean;
  /** Hay una contraseña temporal a la vista: no se puede pedir otra hasta cerrarla. */
  temporalPendiente?: boolean;
  alCrear?(creada: CuentaCreada): void;
  /** Con la cuenta que devolvió el servidor, o sin nada si no había cambios. */
  alGuardar?(cuenta?: Cuenta): void;
  alCancelar(): void;
  alRestablecer?(que: "contrasena" | "totp"): void;
  confirmar(pregunta: Pregunta): Promise<boolean>;
}

/**
 * Alta o edición de una cuenta. El equipo es obligatorio para Jefe y Miembro (se avisa aquí,
 * además del 422 del servidor). La edición envía SOLO lo que cambió; sin cambios no pide nada.
 */
export function FormularioCuenta({ cuenta, propia = false, equipos, ocupado = false, temporalPendiente = false, ...resto }: Props) {
  const { alCrear, alGuardar, alCancelar, alRestablecer, confirmar, sucio, errorAcceso, refError } = resto;
  const [v, setV] = useState({
    nombre: cuenta?.nombre ?? "",
    correo: "",
    rol: cuenta?.rol ?? ("miembro" as Rol),
    equipo: cuenta?.equipo_id?.toString() ?? "",
    activo: cuenta?.activo ?? true,
  });
  const id = cuenta ? `editar-cuenta-${cuenta.id}` : "cuenta-nueva";
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, deCampo } = useErroresDeCampo<NombreCampo>(`${id}-aviso`);
  const { refs, enfocar } = useFoco<NombreCampo | "aviso">();
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const titulo = cuenta ? `Editar la cuenta de ${cuenta.nombre}` : "Nueva cuenta";

  useEffect(() => enfocar("nombre"), [enfocar]);
  useMarcarSucio(
    sucio,
    cuenta
      ? v.nombre !== cuenta.nombre || v.rol !== cuenta.rol || v.equipo !== (cuenta.equipo_id?.toString() ?? "") || v.activo !== cuenta.activo
      : v.nombre !== "" || v.correo !== "" || v.equipo !== "" || v.rol !== "miembro",
  );

  const poner = (cambio: Partial<typeof v>, campo: NombreCampo) => {
    setV((actual) => ({ ...actual, ...cambio }));
    alCambiar(campo);
  };

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const equipoId = v.equipo === "" ? null : Number(v.equipo);
    if (v.rol !== "admin" && equipoId === null) {
      mostrarErrores({ equipo_id: "El equipo es obligatorio para este papel" });
      return enfocar("equipo_id");
    }
    let cambios: CambiosCuenta = {};
    if (cuenta) {
      if (v.nombre.trim() !== cuenta.nombre) cambios.nombre = v.nombre.trim();
      if (!propia && v.rol !== cuenta.rol) cambios.rol = v.rol;
      if (equipoId !== cuenta.equipo_id) cambios.equipo_id = equipoId;
      if (!propia && v.activo !== cuenta.activo) cambios.activo = v.activo;
      if (Object.keys(cambios).length === 0) return alGuardar?.();
      if (cambios.activo === false) {
        const pregunta = { titulo: `¿Desactivar la cuenta de ${cuenta.nombre}?`, texto: "Se cerrarán sus sesiones y no podrá entrar hasta que la reactives.", confirmar: "Desactivar cuenta" };
        if (!(await confirmar(pregunta))) return;
      }
    }

    enVuelo.current = true;
    setEnviando(true);
    try {
      if (cuenta) {
        alGuardar?.(await editarCuenta(cuenta.id, cambios));
      } else {
        const base = { nombre: v.nombre.trim(), correo: v.correo.trim(), rol: v.rol };
        alCrear?.(await crearCuenta(equipoId === null ? base : { ...base, equipo_id: equipoId }));
      }
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      // 409 en el alta: el correo ya es de otra cuenta.
      const campo = error.estado === 409 ? "correo" : ORDEN.find((c) => error.estado === 422 && c === error.campo);
      if (campo) {
        mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else {
        mostrarAviso({ titulo: motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const ocupadoAlgo = enviando || ocupado;
  return (
    <form className="formulario cuenta-formulario" noValidate aria-label={titulo} onSubmit={enviar} onKeyDown={alEscape(alCancelar, ocupadoAlgo)}>
      {!cuenta && <h3 className="cuenta-formulario__titulo">Nueva cuenta</h3>}
      {aviso && <Alerta id={`${id}-aviso`} ref={refs("aviso")} titulo={aviso.titulo} />}
      <div className="regla__fila">
        <Campo id={`${id}-nombre`} ref={refs("nombre")} etiqueta="Nombre" maxLength={120} autoComplete="off" value={v.nombre} onChange={(e) => poner({ nombre: e.target.value }, "nombre")} {...deCampo("nombre")} />
        {cuenta ? (
          <div className="campo">
            <span className="campo__etiqueta">Correo</span>
            <p className="acceso__cuenta cuenta-formulario__correo">{cuenta.correo}</p>
          </div>
        ) : (
          <Campo id={`${id}-correo`} ref={refs("correo")} etiqueta="Correo" type="email" autoComplete="off" value={v.correo} onChange={(e) => poner({ correo: e.target.value }, "correo")} {...deCampo("correo")} />
        )}
      </div>
      <div className="regla__fila">
        {!propia && (
          <CampoSeleccion id={`${id}-rol`} ref={refs("rol")} etiqueta="Papel" value={v.rol} onChange={(e) => poner({ rol: e.target.value as Rol }, "rol")} {...deCampo("rol")}>
            {ROLES.map((rol) => (
              <option key={rol} value={rol}>
                {NOMBRE_ROL[rol]}
              </option>
            ))}
          </CampoSeleccion>
        )}
        <CampoSeleccion
          id={`${id}-equipo`}
          ref={refs("equipo_id")}
          etiqueta="Equipo"
          ayuda={v.rol === "admin" ? "Opcional para Administrador." : "Obligatorio para Jefe de equipo y Miembro."}
          value={v.equipo}
          onChange={(e) => poner({ equipo: e.target.value }, "equipo_id")}
          {...deCampo("equipo_id")}
        >
          <option value="">Sin equipo</option>
          {equipos.map((equipo) => (
            <option key={equipo.id} value={equipo.id}>
              {equipo.nombre}
            </option>
          ))}
        </CampoSeleccion>
      </div>
      {cuenta && !propia && (
        <div className="opcion">
          <span className="casilla casilla--opcion">
            <input id={`${id}-activa`} ref={refs("activo")} className="casilla__control" type="checkbox" checked={v.activo} aria-describedby={`${id}-activa-ayuda`} onChange={(e) => poner({ activo: e.target.checked }, "activo")} />
            <span className="casilla__caja">
              <Icono nombre="check" />
            </span>
          </span>
          <div className="opcion__texto">
            <label htmlFor={`${id}-activa`}>Cuenta activa</label>
            <p className="campo__ayuda" id={`${id}-activa-ayuda`}>
              Una cuenta inactiva no puede entrar; sus actividades se conservan.
            </p>
          </div>
        </div>
      )}
      {cuenta && !propia && alRestablecer && (
        <fieldset className="formulario__grupo cuenta-formulario__acceso">
          <legend className="formulario__titulo">Acceso</legend>
          {errorAcceso && <Alerta id={`${id}-acceso`} ref={refError} titulo={errorAcceso} />}
          <div className="alta__acciones">
            <Boton variante="secundario" disabled={ocupadoAlgo || temporalPendiente} onClick={() => alRestablecer("contrasena")}>
              Restablecer contraseña
            </Boton>
            {cuenta.totp_activo && (
              <Boton variante="secundario" disabled={ocupadoAlgo} onClick={() => alRestablecer("totp")}>
                Desactivar verificación en dos pasos
              </Boton>
            )}
          </div>
        </fieldset>
      )}
      <div className="formulario__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Guardando…" : cuenta ? "Guardar cambios" : "Crear cuenta"}
        </Boton>
        <Boton variante="texto" disabled={ocupadoAlgo} onClick={alCancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}
