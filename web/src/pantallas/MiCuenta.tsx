import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { aErrorApi } from "../api/cliente";
import { cerrarTodas, NOMBRE_ROL } from "../api/cuenta";
import { Alerta } from "../componentes/Alerta";
import { Boton } from "../componentes/Boton";
import { useConfirmacion } from "../componentes/Dialogo";
import { Icono } from "../componentes/Icono";
import { InterruptorTema } from "../componentes/InterruptorTema";
import { Nota } from "../componentes/Nota";
import { useFoco } from "../componentes/useFoco";
import { fechaConDia } from "../fechas";
import { useSesion, type Yo } from "../sesion/ProveedorSesion";
import { AvisosDiferidos } from "./cuenta/AvisosDiferidos";
import { ANCLA_MIS_AUSENCIAS, SeccionAusencias } from "./cuenta/SeccionAusencias";
import { ANCLA_APPS, SeccionApps } from "./cuenta/SeccionApps";
import { SeccionContrasena } from "./cuenta/SeccionContrasena";
import { SeccionTotp } from "./cuenta/SeccionTotp";

/**
 * Mi cuenta (maqueta de la crítica del 2026-11-27, `docs/maqueta/critica-1`): arriba, los datos
 * de la persona una sola vez y, por debajo de 1 280 px, lo que entonces no está en la barra (el
 * tema y "Cerrar sesión"; y por debajo de 336 px, el enlace a Administración para jefes y
 * administración). Después, los saltos a cada sección (solo en celular), los avisos, "Seguridad"
 * (verificación en dos pasos y contraseña), sus sesiones y las apps de IA conectadas. Entre los
 * avisos y la seguridad, sus ausencias (`#ausencias`, el enlace de los avisos de ausencias).
 * Una sola región viva anuncia lo que pasa en cualquiera de las secciones.
 *
 * Los códigos de recuperación sin confirmar viven aquí. Mientras estén a la vista, nada de esta
 * pantalla puede cambiar la sesión (el formulario de contraseña queda deshabilitado): si la
 * sesión cambiara, las rutas se recalcularían y los códigos se perderían para siempre. Si la
 * pantalla se desmonta con ellos sin confirmar (la persona se fue), se recarga la sesión para
 * que `totp_activo` no quede falso en memoria.
 *
 * Los avisos, las ausencias y las apps conectadas no aparecen en el modo restringido (verificación obligatoria
 * sin activar): la API solo deja pasar ahí las rutas de la cuenta y la sesión, y negaría las suyas.
 * El código de los avisos llega aparte (`AvisosDiferidos`); el de Mi cuenta va en el paquete principal.
 */
export function MiCuenta() {
  const { yo, salir, recargar } = useSesion();
  const [anuncio, setAnuncio] = useState("");
  const [saliendo, setSaliendo] = useState(false);
  const [codigos, setCodigos] = useState<string[] | null>(null);
  // Los avisos van arriba de las ausencias: al terminar de cargar mueven el destino de `#ausencias`.
  const [avisosListos, setAvisosListos] = useState(false);
  const pendientes = useRef(false);
  pendientes.current = codigos !== null;

  useEffect(
    () => () => {
      // Sin sesión (se cerró), `recargar` no hace nada.
      if (pendientes.current) void recargar().catch(() => undefined);
    },
    [recargar],
  );

  if (!yo) return null;
  const papel = [NOMBRE_ROL[yo.rol], yo.equipo_nombre].filter(Boolean).join(" · ");
  const restringido = yo.totp_requerido && !yo.totp_activo;

  return (
    <div className="hoja">
      <h1 className="separador__pestana" id="cuenta-titulo">
        Mi cuenta
      </h1>
      <div className="hoja__tarjeta cuenta">
        <p className="solo-lector" role="status">
          {anuncio}
        </p>
        <section className="cuenta__datos" aria-label="Tus datos">
          <p className="cuenta__nombre">{yo.nombre}</p>
          <p className="cuenta__correo">{yo.correo}</p>
          <p className="cuenta__papel">{papel}</p>
          {/* En escritorio esto ya está en la barra (y aquí se oculta). */}
          <div className="hoja__acciones cuenta__rapido">
            {(yo.rol === "admin" || yo.rol === "jefe") && (
              <Link className="boton boton--secundario hoja__admin" to="/administracion">
                <Icono nombre="admin" />
                Administración
              </Link>
            )}
            <InterruptorTema conOpciones />
            <Boton
              variante="secundario"
              ocupado={saliendo}
              onClick={() => {
                setSaliendo(true);
                void salir();
              }}
            >
              {saliendo ? "Cerrando sesión…" : "Cerrar sesión"}
            </Boton>
          </div>
        </section>
        {/* Saltos a cada sección: la página es larga en el celular (en escritorio se ocultan). */}
        <nav className="cuenta__indice" aria-label="En esta página">
          {!restringido && (
            <a className="cuenta__salto" href="#avisos">
              Avisos
            </a>
          )}
          {!restringido && (
            <a className="cuenta__salto" href={`#${ANCLA_MIS_AUSENCIAS}`}>
              Ausencias
            </a>
          )}
          <a className="cuenta__salto" href="#seguridad">
            Seguridad
          </a>
          <a className="cuenta__salto" href="#sesiones">
            Sesiones
          </a>
          {!restringido && (
            <a className="cuenta__salto" href={`#${ANCLA_APPS}`}>
              Apps conectadas
            </a>
          )}
        </nav>
        {!restringido && <AvisosDiferidos anunciar={setAnuncio} alTerminarDeCargar={() => setAvisosListos(true)} />}
        {!restringido && <SeccionAusencias yoId={yo.id} anunciar={setAnuncio} arribaLista={avisosListos} />}
        <section className="formulario__grupo cuenta__seccion" id="seguridad" aria-labelledby="cuenta-seguridad-titulo">
          <h2 className="formulario__titulo" id="cuenta-seguridad-titulo">
            Seguridad
          </h2>
          <SeccionTotp yo={yo} anunciar={setAnuncio} codigos={codigos} ponerCodigos={setCodigos} />
          <SeccionContrasena anunciar={setAnuncio} bloqueada={codigos !== null} />
        </section>
        <SeccionSesiones yo={yo} bloqueada={codigos !== null} />
        {!restringido && <SeccionApps urlMcp={yo.url_mcp} conEquipo={yo.rol === "admin" || yo.rol === "jefe"} anunciar={setAnuncio} />}
      </div>
    </div>
  );
}

/**
 * "Tus sesiones": hasta cuándo es de confianza este navegador (o que vence tras 8 horas sin uso)
 * y "Cerrar sesión en todos mis dispositivos", con confirmación (bloqueado con `bloqueada`: cerrar
 * la sesión se llevaría los códigos de recuperación sin confirmar). Va en todos los anchos: no es
 * parte de `cuenta__rapido`, que en escritorio se oculta. Si la API falla, se dice aquí y la sesión
 * sigue; si cierra, se vuelve a Entrar como con "Cerrar sesión" (la cookie ya se borró).
 */
function SeccionSesiones({ yo, bloqueada }: { yo: Yo; bloqueada: boolean }) {
  const { salir } = useSesion();
  const { confirmar, dialogo } = useConfirmacion();
  const [cerrando, setCerrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { refs, enfocar } = useFoco<"error">();

  async function cerrarEnTodos() {
    const si = await confirmar({
      titulo: "¿Cerrar sesión en todos tus dispositivos?",
      texto: "Tendrás que volver a entrar en cada uno, también en este.",
      confirmar: "Cerrar sesión en todos",
    });
    if (!si) return;
    setCerrando(true);
    setError(null);
    try {
      await cerrarTodas();
    } catch (causa) {
      const fallo = aErrorApi(causa);
      setCerrando(false);
      // Un 401: la sesión ya no existía y el proveedor ya volvió a Entrar.
      if (fallo.estado !== 401) {
        setError(fallo.mensaje);
        enfocar("error");
      }
      return;
    }
    await salir({ yaCerrada: true });
  }

  return (
    <section className="formulario__grupo cuenta__seccion" id="sesiones" aria-labelledby="cuenta-sesiones-titulo">
      <h2 className="formulario__titulo" id="cuenta-sesiones-titulo">
        Tus sesiones
      </h2>
      {yo.sesion_confiable_hasta ? (
        <p className="cuenta__explicacion">
          Este navegador es de confianza hasta el{" "}
          <time className="registro" dateTime={yo.sesion_confiable_hasta}>
            {fechaConDia(yo.sesion_confiable_hasta)}
          </time>
          .
        </p>
      ) : (
        <p className="cuenta__explicacion">En este navegador la sesión se cierra tras 8 horas sin uso.</p>
      )}
      {bloqueada && <Nota icono="candado">Guarda primero tus códigos de recuperación.</Nota>}
      {error && <Alerta id="cuenta-sesiones-error" ref={refs("error")} titulo={error} />}
      <div className="cuenta__acciones">
        <Boton variante="secundario" ocupado={cerrando} disabled={bloqueada} onClick={() => void cerrarEnTodos()}>
          Cerrar sesión en todos mis dispositivos
        </Boton>
      </div>
      {dialogo}
    </section>
  );
}
