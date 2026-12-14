import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Marco } from "./componentes/Marco";
import { CambiarContrasena } from "./pantallas/CambiarContrasena";
import { Cargando } from "./pantallas/Cargando";
import { DetalleActividad } from "./pantallas/DetalleActividad";
import { EditarActividad } from "./pantallas/EditarActividad";
import { Calendario } from "./pantallas/Calendario";
import { Conectar } from "./pantallas/Conectar";
import { Entrar } from "./pantallas/Entrar";
import { Hoy } from "./pantallas/Hoy";
import { NuevaActividad } from "./pantallas/NuevaActividad";
import { Administracion } from "./pantallas/Administracion";
import { Seguimiento } from "./pantallas/seguimiento/Seguimiento";
import { MiCuenta } from "./pantallas/MiCuenta";
import { useSesion } from "./sesion/ProveedorSesion";

// La bitácora es solo del administrador: va en su propio archivo y se descarga al abrirla.
const Bitacora = lazy(() => import("./pantallas/administracion/Bitacora").then((m) => ({ default: m.Bitacora })));

/** Mientras llega el código de la bitácora. */
function CargandoBitacora() {
  return (
    <p className="cargando" role="status">
      <span className="cargando__giro" aria-hidden="true" />
      Cargando la bitácora…
    </p>
  );
}

/** Estado de navegación con el que se recuerda a dónde quería ir alguien antes de entrar. */
type Destino = { desde?: string };
/** Estado con que Mi cuenta pide ir a otra ruta en cuanto la sesión cambie (`IR_A_HOY`). */
type Ir = { irA?: string };

/**
 * Qué rutas existen depende de la sesión, en este orden: cargando → indicador; sin sesión →
 * solo Entrar; contraseña temporal → solo CambiarContrasena; TOTP obligatorio sin activar →
 * solo Mi cuenta (en el marco, sin navegación); si no, la aplicación (Administración para el
 * administrador y los jefes; su bitácora, solo para el administrador; `/conectar`, el consentimiento
 * de una app de IA, sin navegación). Cualquier otra ruta redirige a la que toca; sin sesión, Entrar
 * recuerda la ruta con su consulta (`/conectar?solicitud=…`) y vuelve a ella al entrar.
 */
export function Rutas() {
  const { yo, cargando, recordarRuta } = useSesion();

  if (cargando) return <Cargando />;

  if (!yo) {
    return (
      <Routes>
        <Route path="/entrar" element={<Entrar />} />
        {/* Se recuerda la ruta si se llegó sin sesión o si caducó; no tras "Cerrar sesión". */}
        <Route path="*" element={recordarRuta ? <Redirigir a="/entrar" recordar /> : <Navigate to="/entrar" replace />} />
      </Routes>
    );
  }

  if (yo.debe_cambiar_contrasena) {
    return (
      <Routes>
        <Route path="/cambiar-contrasena" element={<CambiarContrasena />} />
        <Route path="*" element={<Redirigir a="/cambiar-contrasena" />} />
      </Routes>
    );
  }

  if (yo.totp_requerido && !yo.totp_activo) {
    return (
      <Routes>
        <Route element={<Marco restringido />}>
          <Route path="/cuenta" element={<MiCuenta />} />
        </Route>
        <Route path="*" element={<Redirigir a="/cuenta" />} />
      </Routes>
    );
  }

  return (
    <Routes>
      {/* Ruta de diseño: el marco con navegación queda montado al pasar de una pantalla a otra. */}
      <Route element={<Marco />}>
        <Route path="/" element={<Hoy />} />
        <Route path="/calendario" element={<Calendario />} />
        <Route path="/seguimiento" element={<Seguimiento />} />
        <Route path="/seguimiento/estadisticas" element={<Seguimiento />} />
        <Route path="/actividad/:id" element={<DetalleActividad />} />
        <Route path="/actividad/:id/editar" element={<EditarActividad />} />
        <Route path="/nueva" element={<NuevaActividad />} />
        <Route path="/cuenta" element={<CuentaODestino />} />
        {(yo.rol === "admin" || yo.rol === "jefe") && <Route path="/administracion" element={<Administracion />} />}
        {yo.rol === "admin" && (
          <Route
            path="/administracion/bitacora"
            element={
              <Suspense fallback={<CargandoBitacora />}>
                <Bitacora />
              </Suspense>
            }
          />
        )}
      </Route>
      {/* El consentimiento de una app de IA: sin la navegación, como las pantallas de acceso. */}
      <Route path="/conectar" element={<Conectar />} />
      <Route path="/entrar" element={<VolverADestino />} />
      <Route path="/cambiar-contrasena" element={<VolverADestino />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

/**
 * Redirige a `a`. Con `recordar`, guarda la ruta actual como destino, con su consulta y su ancla
 * (`/cuenta#avisos`, el enlace de los correos, llega a la sección tras entrar); sin él, conserva el
 * destino que ya traía (para que sobreviva al paso por CambiarContrasena).
 */
function Redirigir({ a, recordar = false }: { a: string; recordar?: boolean }) {
  const ubicacion = useLocation();
  const traido = (ubicacion.state as Destino | null) ?? null;
  const estado: Destino | null = recordar ? { desde: ubicacion.pathname + ubicacion.search + ubicacion.hash } : traido;
  return <Navigate to={a} replace state={estado} />;
}

/** Mi cuenta, salvo que se llegue pidiendo ir a Hoy (al terminar de activar el TOTP obligatorio). */
function CuentaODestino() {
  const ubicacion = useLocation();
  return (ubicacion.state as Ir | null)?.irA === "/" ? <Navigate to="/" replace /> : <MiCuenta />;
}

/** Ya hay sesión completa: vuelve a la ruta que se pidió antes de entrar, o a Hoy. */
function VolverADestino() {
  const ubicacion = useLocation();
  const desde = (ubicacion.state as Destino | null)?.desde;
  // Solo rutas internas; las de acceso (o una desconocida, que redirige sola) llevan a Hoy.
  const valido = desde?.startsWith("/") && !desde.startsWith("//") && !desde.startsWith("/entrar");
  return <Navigate to={valido && desde ? desde : "/"} replace />;
}
