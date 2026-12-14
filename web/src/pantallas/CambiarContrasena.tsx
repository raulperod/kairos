import { useState } from "react";
import { Alerta } from "../componentes/Alerta";
import { Boton } from "../componentes/Boton";
import { Campo } from "../componentes/Campo";
import { MarcoAcceso } from "../componentes/MarcoAcceso";
import { Nota } from "../componentes/Nota";
import { MINIMO_CONTRASENA, useCambioContrasena } from "../componentes/useCambioContrasena";
import { useSesion } from "../sesion/ProveedorSesion";

/** Cambio de la contraseña temporal, obligatorio antes de usar la aplicación. */
export function CambiarContrasena() {
  const { yo, actualizar, salir } = useSesion();
  const { aviso, idAviso, enviando, enviar, campo, refAviso } = useCambioContrasena("contrasena", actualizar);
  const [saliendo, setSaliendo] = useState(false);

  return (
    <MarcoAcceso titulo="Cambiar contraseña">
      <form className="acceso__tarjeta" noValidate onSubmit={enviar}>
        {aviso && <Alerta id={idAviso} ref={refAviso} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}
        <Nota>Tu cuenta tiene una contraseña temporal. Elige una nueva para continuar.</Nota>
        {yo && <p className="acceso__cuenta">{yo.correo}</p>}
        {/* Solo para el gestor de contraseñas: asocia la nueva con la cuenta. Oculto, fuera del
            orden de tabulación y del árbol de accesibilidad; no se envía. */}
        {yo && <input type="text" name="username" autoComplete="username" value={yo.correo} readOnly hidden />}
        <Campo {...campo("actual")} etiqueta="Contraseña actual" autoComplete="current-password" />
        <Campo {...campo("nueva")} etiqueta="Nueva contraseña" autoComplete="new-password" ayuda={`Al menos ${MINIMO_CONTRASENA} caracteres.`} />
        <Campo {...campo("confirmar")} etiqueta="Confirmar nueva contraseña" autoComplete="new-password" />
        <Boton type="submit" ancho ocupado={enviando}>
          {enviando ? "Guardando…" : "Guardar contraseña"}
        </Boton>
        <div className="acceso__pie">
          <Boton
            variante="texto"
            ocupado={saliendo}
            disabled={enviando}
            onClick={() => {
              setSaliendo(true);
              void salir();
            }}
          >
            Cerrar sesión
          </Boton>
        </div>
      </form>
    </MarcoAcceso>
  );
}
