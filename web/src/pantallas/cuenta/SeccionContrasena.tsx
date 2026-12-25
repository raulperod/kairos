import { useEffect, useState } from "react";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { Nota } from "../../componentes/Nota";
import { MINIMO_CONTRASENA, useCambioContrasena } from "../../componentes/useCambioContrasena";
import { useFoco } from "../../componentes/useFoco";
import { useSesion } from "../../sesion/ProveedorSesion";

const HECHO = "Contraseña actualizada. Se cerraron tus otras sesiones.";

/**
 * Cambiar la contraseña desde Mi cuenta (mismas reglas que el cambio obligatorio), subsección de
 * "Seguridad". Se cambia pocas veces: empieza plegada tras "Cambiar contraseña" (el foco va al
 * primer campo); "Cancelar" o el éxito la vuelven a plegar, con el foco en ese botón. Con
 * `bloqueada` (hay códigos de recuperación sin confirmar) no se puede usar: su éxito cambia la
 * sesión, y eso se llevaría los códigos.
 */
export function SeccionContrasena({ anunciar, bloqueada }: { anunciar(mensaje: string): void; bloqueada: boolean }) {
  const { yo, actualizar } = useSesion();
  const [hecho, setHecho] = useState(false);
  const [abierta, setAbierta] = useState(false);
  const { refs, enfocar } = useFoco<"abrir">();
  const { aviso, idAviso, enviando, enviar, campo, descartar, refAviso } = useCambioContrasena("cuenta-contrasena", (nuevo) => {
    actualizar(nuevo);
    setHecho(true);
    plegar();
    anunciar(HECHO);
  });

  function plegar() {
    setAbierta(false);
    enfocar("abrir");
  }

  // Al abrirla, el foco va al primer campo.
  useEffect(() => {
    if (abierta) document.getElementById("cuenta-contrasena-actual")?.focus();
  }, [abierta]);

  return (
    <section className="cuenta__subseccion" aria-labelledby="cuenta-contrasena-titulo">
      <h3 className="seccion__subtitulo" id="cuenta-contrasena-titulo">
        Contraseña
      </h3>
      {!abierta && (
        <>
          {hecho ? <Nota icono="check">{HECHO}</Nota> : <p className="cuenta__explicacion">Al cambiarla se cierran tus otras sesiones.</p>}
          {bloqueada && <Nota icono="candado">Guarda primero tus códigos de recuperación.</Nota>}
          <div className="cuenta__acciones">
            <Boton
              variante="secundario"
              ref={refs("abrir")}
              disabled={bloqueada}
              onClick={() => {
                setHecho(false);
                setAbierta(true);
              }}
            >
              Cambiar contraseña
            </Boton>
          </div>
        </>
      )}
      {abierta && (
      <form
        className="cuenta__formulario"
        noValidate
        aria-labelledby="cuenta-contrasena-titulo"
        onSubmit={(e) => {
          if (bloqueada) return e.preventDefault();
          setHecho(false);
          void enviar(e);
        }}
      >
        {bloqueada && <Nota icono="candado">Guarda primero tus códigos de recuperación.</Nota>}
        {aviso && <Alerta id={idAviso} ref={refAviso} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}
        {/* Solo para el gestor de contraseñas: asocia la nueva con la cuenta; no se envía. */}
        {yo && <input type="text" name="username" autoComplete="username" value={yo.correo} readOnly hidden />}
        <fieldset className="cuenta__campos" disabled={bloqueada}>
          <Campo {...campo("actual")} etiqueta="Contraseña actual" autoComplete="current-password" />
          <Campo {...campo("nueva")} etiqueta="Nueva contraseña" autoComplete="new-password" ayuda={`Al menos ${MINIMO_CONTRASENA} caracteres. Se cerrarán tus otras sesiones.`} />
          <Campo {...campo("confirmar")} etiqueta="Confirmar nueva contraseña" autoComplete="new-password" />
          <div className="cuenta__acciones">
            <Boton type="submit" ocupado={enviando}>
              {enviando ? "Guardando…" : "Guardar contraseña"}
            </Boton>
            <Boton
              variante="texto"
              disabled={enviando}
              onClick={() => {
                descartar();
                plegar();
              }}
            >
              Cancelar
            </Boton>
          </div>
        </fieldset>
      </form>
      )}
    </section>
  );
}
