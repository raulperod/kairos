import { type FormEvent, useEffect, useRef, useState } from "react";
import { aErrorApi } from "../../api/cliente";
import { desactivarTotp } from "../../api/cuenta";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { TEXTO_BLOQUEO } from "../../componentes/useCambioContrasena";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import type { Yo } from "../../sesion/ProveedorSesion";

const ID_AVISO = "desactivar-totp-aviso";

/** Desactivar la verificación propia pidiendo la contraseña (`DELETE /api/yo/totp {contrasena}`). */
export function DesactivarTotp({ alDesactivar, alCancelar }: { alDesactivar(yo: Yo): void; alCancelar(): void }) {
  const [contrasena, setContrasena] = useState("");
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, deCampo } = useErroresDeCampo<"contrasena">(ID_AVISO);
  const { refs, enfocar } = useFoco<"contrasena" | "aviso">();
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);

  useEffect(() => enfocar("contrasena"), [enfocar]);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    if (!contrasena) {
      mostrarErrores({ contrasena: "Escribe tu contraseña actual." });
      return enfocar("contrasena");
    }
    enVuelo.current = true;
    setEnviando(true);
    try {
      alDesactivar(await desactivarTotp(contrasena));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 422 && error.campo === "contrasena") {
        mostrarErrores({ contrasena: error.mensaje });
        enfocar("contrasena");
      } else if (error.estado !== 401) {
        mostrarAviso(error.estado === 423 ? { titulo: error.mensaje, texto: TEXTO_BLOQUEO, icono: "candado" } : { titulo: error.mensaje });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <form className="cuenta__formulario" noValidate aria-label="Desactivar la verificación en dos pasos" onSubmit={enviar}>
      {aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}
      <Campo
        id="desactivar-totp-contrasena"
        ref={refs("contrasena")}
        etiqueta="Tu contraseña actual"
        type="password"
        mostrable
        autoComplete="current-password"
        ayuda="Al entrar ya no se te pedirá el código."
        value={contrasena}
        onChange={(e) => {
          setContrasena(e.target.value);
          alCambiar("contrasena");
        }}
        {...deCampo("contrasena")}
      />
      <div className="cuenta__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Desactivando…" : "Desactivar verificación"}
        </Boton>
        <Boton variante="texto" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}
