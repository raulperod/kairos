import type { ReactNode, Ref } from "react";
import type { Cuenta } from "../../api/administracion";
import { NOMBRE_ROL } from "../../api/cuenta";
import { Boton } from "../../componentes/Boton";
import { Icono, type NombreIcono } from "../../componentes/Icono";

interface Props {
  cuenta: Cuenta;
  /** Es la cuenta de quien está administrando: se marca "(tú)". */
  propia: boolean;
  refEditar: Ref<HTMLButtonElement>;
  alEditar(): void;
  /** El formulario de edición, cuando está abierto en esta fila (sustituye a "Editar"). */
  children?: ReactNode;
}

/**
 * Solo lo que está fuera de lo normal, siempre con palabra (y algunos con icono), nunca solo
 * con color. Una cuenta activa, con verificación en dos pasos y sin pendientes no lleva nada.
 */
function estados(cuenta: Cuenta): { texto: string; icono?: NombreIcono; clase?: string }[] {
  const lista: { texto: string; icono?: NombreIcono; clase?: string }[] = [];
  if (!cuenta.activo) lista.push({ texto: "Inactiva", clase: "etiqueta--apagada" });
  if (cuenta.debe_cambiar_contrasena) lista.push({ texto: "Debe cambiar contraseña" });
  if (!cuenta.totp_activo) lista.push({ texto: "Sin verificación en dos pasos" });
  if (cuenta.bloqueado) lista.push({ texto: "Bloqueada", icono: "candado" });
  return lista;
}

/**
 * Una cuenta en la lista: nombre y correo en una línea (si no caben, el correo baja), el
 * papel, y las etiquetas de excepción. El equipo lo dice el grupo. "Editar" va arriba a la
 * derecha, sin renglón propio.
 */
export function FilaCuenta({ cuenta, propia, refEditar, alEditar, children }: Props) {
  const idNombre = `cuenta-${cuenta.id}-nombre`;
  const clases = ["lista__fila", "cuenta-fila", !cuenta.activo && "cuenta-fila--inactiva", children && "lista__fila--abierta"].filter(Boolean).join(" ");
  const etiquetas = estados(cuenta);

  return (
    <li className={clases} aria-labelledby={idNombre}>
      <div className="cuenta-fila__datos">
        <p className="cuenta-fila__linea">
          <span className="cuenta-fila__nombre" id={idNombre}>
            {cuenta.nombre}
            {propia && <span className="cuenta-fila__tu"> (tú)</span>}
          </span>
          <span className="acceso__cuenta">{cuenta.correo}</span>
        </p>
        <p className="cuenta-fila__papel">{NOMBRE_ROL[cuenta.rol]}</p>
        {etiquetas.length > 0 && (
          <ul className="etiquetas" aria-label="Estado">
            {etiquetas.map(({ texto, icono, clase }) => (
              <li key={texto} className={["etiqueta", clase].filter(Boolean).join(" ")}>
                {icono && <Icono nombre={icono} chico />}
                {texto}
              </li>
            ))}
          </ul>
        )}
      </div>
      {children || (
        <Boton variante="texto" ref={refEditar} aria-label={`Editar la cuenta de ${cuenta.nombre}`} onClick={alEditar}>
          Editar
        </Boton>
      )}
    </li>
  );
}
