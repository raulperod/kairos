import { type FormEvent, useRef, useState } from "react";
import { aErrorApi } from "../api/cliente";
import { Alerta } from "../componentes/Alerta";
import { Boton } from "../componentes/Boton";
import { Campo } from "../componentes/Campo";
import { MarcoAcceso } from "../componentes/MarcoAcceso";
import { useErroresDeCampo } from "../componentes/useErroresDeCampo";
import { useFoco } from "../componentes/useFoco";
import { useSesion } from "../sesion/ProveedorSesion";
import { Casilla } from "../componentes/Casilla";

type NombreCampo = "correo" | "contrasena" | "codigo";
type Errores = Partial<Record<NombreCampo, string>>;

const ID_AVISO = "entrar-aviso";
const CAMPOS_DEL_PASO = { credenciales: ["correo", "contrasena"], codigo: ["codigo"] } as const;

/**
 * Inicio de sesión en uno o dos pasos: correo y contraseña; si la cuenta tiene TOTP, la API
 * responde 422 con `campo: "codigo"` y aparece el paso del código (también acepta un código
 * de recuperación, por eso el campo no se limita a 6 dígitos).
 *
 * "Confiar en este navegador" va en el primer paso, siempre desmarcada al abrir la pantalla. Su
 * valor viaja como `confiar` en las dos peticiones y se conserva (sin mostrarse) en el paso del
 * código, también si se vuelve con "Volver".
 */
export function Entrar() {
  const { entrar, sinCerrar, reintentarCierre } = useSesion();
  const [cerrando, setCerrando] = useState(false);
  const [paso, setPaso] = useState<"credenciales" | "codigo">("credenciales");
  const [correo, setCorreo] = useState("");
  const [contrasena, setContrasena] = useState("");
  const [codigo, setCodigo] = useState("");
  const [confiar, setConfiar] = useState(false);
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, limpiar, deCampo } = useErroresDeCampo<NombreCampo>(ID_AVISO);
  const [enviando, setEnviando] = useState(false);
  // En escritorio se empieza escribiendo; en celular no, para no abrir el teclado de golpe.
  const [enEscritorio] = useState(() => window.matchMedia?.("(hover: hover) and (pointer: fine)").matches ?? false);
  const enVuelo = useRef(false);
  const { refs, enfocar } = useFoco<NombreCampo | "aviso">();

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const faltan: Errores = {};
    if (paso === "credenciales") {
      if (!correo.trim()) faltan.correo = "Escribe tu correo";
      if (!contrasena) faltan.contrasena = "Escribe tu contraseña";
    } else if (!codigo.trim()) {
      faltan.codigo = "Escribe el código";
    }
    mostrarErrores(faltan);
    const primero = CAMPOS_DEL_PASO[paso].find((campo) => faltan[campo]);
    if (primero) return enfocar(primero);

    enVuelo.current = true;
    setEnviando(true);
    try {
      const credenciales = { correo: correo.trim(), contrasena, confiar };
      await entrar(paso === "codigo" ? { ...credenciales, codigo: codigo.trim() } : credenciales);
    } catch (causa) {
      fallo(causa);
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  function fallo(causa: unknown) {
    const error = aErrorApi(causa);
    const campo = CAMPOS_DEL_PASO[paso].find((c) => c === error.campo);
    if (error.estado === 422 && error.campo === "codigo" && paso === "credenciales") {
      setPaso("codigo");
      setCodigo("");
      enfocar("codigo");
    } else if (error.estado === 422 && campo) {
      mostrarErrores({ [campo]: error.mensaje });
      enfocar(campo);
    } else if (error.estado === 401 && paso === "codigo") {
      // La contraseña se aceptó un instante antes: lo que falló es el código.
      setCodigo("");
      mostrarAviso({
        titulo: "El código no es correcto.",
        texto: "Revisa tu aplicación de autenticación o usa un código de recuperación.",
        campos: ["codigo"],
      });
      enfocar("codigo");
    } else if (error.estado === 401) {
      setContrasena("");
      mostrarAviso({ titulo: error.mensaje, texto: "Revisa los datos y vuelve a intentarlo.", campos: ["correo", "contrasena"] });
      // A la contraseña: es la que se vació y hay que volver a escribir.
      enfocar("contrasena");
    } else if (error.estado === 423) {
      const texto = "Hubo demasiados intentos fallidos. El bloqueo dura 15 minutos; después podrás volver a intentarlo.";
      mostrarAviso({ titulo: error.mensaje, texto, icono: "candado" });
      enfocar("aviso");
    } else {
      mostrarAviso({ titulo: error.mensaje });
      enfocar("aviso");
    }
  }

  function volver() {
    setPaso("credenciales");
    setContrasena("");
    setCodigo("");
    limpiar();
    enfocar("contrasena");
  }

  async function cerrarPendiente() {
    setCerrando(true);
    const cerrada = await reintentarCierre();
    setCerrando(false);
    if (cerrada) enfocar("correo");
  }

  /** Propiedades comunes de cada campo: valor, foco y su error (que se borra al corregirlo). */
  const campo = (nombre: NombreCampo, valor: string, cambiar: (v: string) => void) => ({
    id: `entrar-${nombre}`,
    ref: refs(nombre),
    value: valor,
    onChange: (e: { target: { value: string } }) => {
      cambiar(e.target.value);
      alCambiar(nombre);
    },
    ...deCampo(nombre),
  });

  const alerta = aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />;

  if (paso === "codigo") {
    return (
      <MarcoAcceso titulo="Código de verificación">
        <form className="acceso__tarjeta" noValidate onSubmit={enviar}>
          {alerta}
          <p className="acceso__texto">Escribe el código de 6 dígitos que muestra tu aplicación de autenticación.</p>
          <p className="acceso__cuenta">{correo.trim()}</p>
          <Campo
            {...campo("codigo", codigo, setCodigo)}
            etiqueta="Código"
            codigo
            // Sin teclado numérico: el código de recuperación lleva letras.
            className="campo__control--corto-codigo"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            ayuda="Si no tienes la aplicación a mano, escribe en su lugar un código de recuperación."
          />
          <Boton type="submit" ancho ocupado={enviando}>
            {enviando ? "Verificando…" : "Verificar"}
          </Boton>
          <div className="acceso__pie">
            <Boton variante="texto" onClick={volver} disabled={enviando}>
              Volver
            </Boton>
          </div>
        </form>
      </MarcoAcceso>
    );
  }

  return (
    <MarcoAcceso titulo="Iniciar sesión">
      <form className="acceso__tarjeta" noValidate onSubmit={enviar}>
        {sinCerrar && (
          <Alerta id="entrar-sin-cerrar" titulo="Tu sesión anterior sigue abierta en este navegador." texto="No se pudo cerrar. Inténtalo otra vez antes de dejar el equipo.">
            <Boton variante="texto" ocupado={cerrando} onClick={() => void cerrarPendiente()}>
              Cerrar sesión
            </Boton>
          </Alerta>
        )}
        {alerta}
        <Campo
          {...campo("correo", correo, setCorreo)}
          etiqueta="Correo"
          type="email"
          autoFocus={enEscritorio}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="nombre@ejemplo.mx"
        />
        <Campo {...campo("contrasena", contrasena, setContrasena)} etiqueta="Contraseña" type="password" mostrable autoComplete="current-password" />
        <div className="opcion">
          <Casilla
            como="span"
            clase="casilla--opcion"
            id="entrar-confiar"
            checked={confiar}
            aria-describedby="entrar-confiar-ayuda"
            onChange={(e) => setConfiar(e.target.checked)}
          />
          <div className="opcion__texto">
            <label htmlFor="entrar-confiar">Confiar en este navegador durante 7 días</label>
            <p className="campo__ayuda" id="entrar-confiar-ayuda">
              Solo en tus equipos; no la marques en una computadora compartida.
            </p>
          </div>
        </div>
        <Boton type="submit" ancho ocupado={enviando}>
          {enviando ? "Entrando…" : "Entrar"}
        </Boton>
        <p className="acceso__texto">¿Olvidaste tu contraseña? Pide a la administración que la restablezca.</p>
      </form>
    </MarcoAcceso>
  );
}
