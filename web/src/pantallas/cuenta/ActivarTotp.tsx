import { type FormEvent, useEffect, useRef, useState } from "react";
import { aErrorApi } from "../../api/cliente";
import { agruparDe4, claveDelUri, confirmarTotp } from "../../api/cuenta";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { BotonCopiar } from "../../componentes/BotonCopiar";
import { Campo } from "../../componentes/Campo";
import { CodigoQr } from "../../componentes/CodigoQr";
import { TEXTO_BLOQUEO } from "../../componentes/useCambioContrasena";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";

type NombreCampo = "codigo" | "contrasena";
const ORDEN: NombreCampo[] = ["codigo", "contrasena"];
const ID_AVISO = "totp-aviso";

interface Props {
  /** `otpauth://` del secreto pendiente (de `POST /api/yo/totp`). */
  uri: string;
  alActivar(codigos: string[]): void;
  /** 409: ya estaba activa (otra pestaña, otra sesión). */
  alConflicto(): void;
  alCancelar(): void;
  anunciar(mensaje: string): void;
}

/**
 * Los dos pasos de la activación: escanear el QR (o teclear la clave) y confirmar con un código
 * y la contraseña actual (`POST /api/yo/totp {codigo, contrasena}`; la API exige ambos).
 */
export function ActivarTotp({ uri, alActivar, alConflicto, alCancelar, anunciar }: Props) {
  const clave = claveDelUri(uri);
  const [valores, setValores] = useState<Record<NombreCampo, string>>({ codigo: "", contrasena: "" });
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, deCampo } = useErroresDeCampo<NombreCampo>(ID_AVISO);
  const { refs, enfocar } = useFoco<NombreCampo | "aviso">();
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const instrucciones = useRef<HTMLParagraphElement>(null);

  // Al aparecer, el foco va a las instrucciones del primer paso.
  useEffect(() => instrucciones.current?.focus(), []);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const faltan: Partial<Record<NombreCampo, string>> = {};
    if (!valores.codigo.trim()) faltan.codigo = "Escribe el código.";
    if (!valores.contrasena) faltan.contrasena = "Escribe tu contraseña actual.";
    mostrarErrores(faltan);
    const primero = ORDEN.find((c) => faltan[c]);
    if (primero) return enfocar(primero);

    enVuelo.current = true;
    setEnviando(true);
    try {
      const { codigos_recuperacion } = await confirmarTotp(valores.codigo.trim(), valores.contrasena);
      alActivar(codigos_recuperacion);
    } catch (causa) {
      const error = aErrorApi(causa);
      const campo = ORDEN.find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else if (error.estado === 409) {
        alConflicto();
      } else if (error.estado !== 401) {
        mostrarAviso(error.estado === 423 ? { titulo: error.mensaje, texto: TEXTO_BLOQUEO, icono: "candado" } : { titulo: error.mensaje });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const campo = (nombre: NombreCampo) => ({
    id: `totp-${nombre}`,
    ref: refs(nombre),
    value: valores[nombre],
    onChange: (e: { target: { value: string } }) => {
      setValores((v) => ({ ...v, [nombre]: e.target.value }));
      alCambiar(nombre);
    },
    ...deCampo(nombre),
  });

  return (
    <div className="activar">
      <div className="activar__paso">
        <p className="activar__instruccion" ref={instrucciones} tabIndex={-1}>
          <strong>Primero,</strong> escanea este código con tu aplicación de autenticación (Google Authenticator u otra parecida).
        </p>
        {/* En el celular no se puede escanear la propia pantalla: se abre la app con la clave. */}
        <a className="boton boton--secundario activar__abrir" href={uri}>
          Abrir en mi app de autenticación
        </a>
        <div className="activar__qr">
          <CodigoQr texto={uri} etiqueta="Código QR para tu aplicación de autenticación" />
          <div className="activar__clave">
            <p className="campo__ayuda">Si no puedes escanearlo, escribe esta clave en la aplicación:</p>
            <p className="clave">{agruparDe4(clave)}</p>
            <BotonCopiar texto={clave} etiqueta="Copiar clave" anunciar={anunciar} />
          </div>
        </div>
      </div>
      <form className="activar__paso cuenta__formulario" noValidate aria-label="Confirmar la verificación en dos pasos" onSubmit={enviar}>
        <p className="activar__instruccion">
          <strong>Después,</strong> escribe el código que muestra la aplicación y tu contraseña.
        </p>
        {aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}
        <Campo {...campo("codigo")} etiqueta="Código de 6 dígitos" inputMode="numeric" autoComplete="one-time-code" codigo className="campo__control--corto-codigo" />
        <Campo {...campo("contrasena")} etiqueta="Tu contraseña actual" type="password" autoComplete="current-password" mostrable />
        <div className="cuenta__acciones">
          <Boton type="submit" ocupado={enviando}>
            {enviando ? "Activando…" : "Confirmar y activar"}
          </Boton>
          <Boton variante="texto" disabled={enviando} onClick={alCancelar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </div>
  );
}
