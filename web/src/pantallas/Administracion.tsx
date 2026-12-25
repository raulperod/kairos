import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { type Cuenta, type Equipo, listarCuentas, listarEquipos, ordenar } from "../api/administracion";
import { aErrorApi, type ErrorApi } from "../api/cliente";
import { Boton } from "../componentes/Boton";
import { motivoDelFallo } from "../componentes/EstadoVista";
import { Icono } from "../componentes/Icono";
import { useSesion } from "../sesion/ProveedorSesion";
import { SeccionAusencias } from "./administracion/SeccionAusencias";
import { SeccionCategorias } from "./administracion/SeccionCategorias";
import { SeccionCuentas } from "./administracion/SeccionCuentas";
import { SeccionEquipos } from "./administracion/SeccionEquipos";
import { SeccionRespaldo } from "./administracion/SeccionRespaldo";

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; equipos: Equipo[]; cuentas: Cuenta[] };

/** Lo que las secciones necesitan de la pantalla. */
export interface Contexto {
  anunciar(mensaje: string): void;
}

/**
 * Administración: para el administrador, cuentas, equipos, categorías, ausencias y respaldo; para un jefe,
 * las ausencias y las categorías de su equipo (sin pedir nada que le daría 403).
 */
export function Administracion() {
  const { yo } = useSesion();
  if (yo?.rol === "admin") return <EquiposYCuentas />;
  return <CategoriasDelJefe />;
}

/**
 * Arriba de todo (solo el administrador): los saltos a cada sección, con la forma de los de Mi
 * cuenta, y en el mismo renglón el acceso a la Bitácora. La Bitácora es otra página, no un salto:
 * va fuera del índice y lleva el documento y la flecha.
 */
function Arriba({ conSaltos }: { conSaltos: boolean }) {
  return (
    <div className="admin__arriba">
      {conSaltos && (
        <nav className="cuenta__indice admin__indice" aria-label="En esta página">
          <a className="cuenta__salto" href="#cuentas">
            Cuentas
          </a>
          <a className="cuenta__salto" href="#equipos">
            Equipos
          </a>
          <a className="cuenta__salto" href="#categorias">
            Categorías
          </a>
          <a className="cuenta__salto" href="#ausencias">
            Ausencias
          </a>
          <a className="cuenta__salto" href="#respaldo">
            Respaldo
          </a>
        </nav>
      )}
      <Link className="cuenta__salto admin__bitacora" to="/administracion/bitacora">
        <Icono nombre="detalle" chico />
        Bitácora
        <Icono nombre="derecha" chico />
      </Link>
    </div>
  );
}

/** El jefe: las ausencias y las categorías de su equipo, con su propia región viva de avisos. */
function CategoriasDelJefe() {
  const [anuncio, setAnuncio] = useState("");
  return (
    <div className="hoja">
      <h1 className="separador__pestana">Administración</h1>
      <div className="hoja__tarjeta admin">
        {/* La única región viva de la pantalla. */}
        <p className="solo-lector" role="status">
          {anuncio}
        </p>
        <SeccionAusencias equipos={null} anunciar={setAnuncio} />
        <SeccionCategorias equipos={null} anunciar={setAnuncio} />
      </div>
    </div>
  );
}

/**
 * Cuentas, equipos, categorías, ausencias y respaldo (solo el administrador), con los saltos y la Bitácora arriba. Se piden juntos al entrar; cada cambio pone en la
 * lista la respuesta del servidor, sin volver a pedirla entera. Un 403 en cualquier petición
 * recarga la sesión (lo hace el proveedor de sesión para toda la aplicación): si dejó de ser
 * administrador, la sección desaparece; si no, se ve el error.
 */
function EquiposYCuentas() {
  const { yo } = useSesion();
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const [anuncio, setAnuncio] = useState("");
  const ultima = useRef(0);

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga({ estado: "cargando" });
    try {
      const [equipos, cuentas] = await Promise.all([listarEquipos(), listarCuentas()]);
      if (pedida === ultima.current) setCarga({ estado: "lista", equipos, cuentas });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
    }
  }, []);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  const cambiar = (cambio: (lista: { equipos: Equipo[]; cuentas: Cuenta[] }) => Partial<{ equipos: Equipo[]; cuentas: Cuenta[] }>) =>
    setCarga((actual) => (actual.estado === "lista" ? { ...actual, ...cambio(actual) } : actual));
  const contexto: Contexto = { anunciar: setAnuncio };

  return (
    <div className="hoja">
      <h1 className="separador__pestana">Administración</h1>
      <div className="hoja__tarjeta admin">
        {/* La única región viva de la pantalla. */}
        <p className="solo-lector" role="status">
          {carga.estado === "cargando" ? "Cargando equipos y cuentas…" : anuncio}
        </p>
        {/* La Bitácora siempre; los saltos, cuando están las secciones a las que llevan. */}
        <Arriba conSaltos={carga.estado === "lista"} />
        {carga.estado === "cargando" && (
          <p className="cargando" aria-hidden="true">
            <span className="cargando__giro" />
            Cargando equipos y cuentas…
          </p>
        )}
        {carga.estado === "error" && (
          <div className="fallo" role="alert">
            <p className="fallo__titulo">
              <Icono nombre="alerta" />
              No se pudo cargar la administración
            </p>
            <p className="fallo__texto">{motivoDelFallo(carga.error)}</p>
            <Boton onClick={() => void cargar()}>
              <Icono nombre="reintentar" />
              Reintentar
            </Boton>
          </div>
        )}
        {carga.estado === "lista" && yo && (
          <>
            <SeccionCuentas
              cuentas={carga.cuentas}
              equipos={carga.equipos}
              yoId={yo.id}
              alAgregar={(nueva) => cambiar(({ cuentas }) => ({ cuentas: ordenar([...cuentas, nueva]) }))}
              alCambiar={(nueva) => cambiar(({ cuentas }) => ({ cuentas: ordenar(cuentas.map((c) => (c.id === nueva.id ? nueva : c))) }))}
              {...contexto}
            />
            <SeccionEquipos
              equipos={carga.equipos}
              alAgregar={(nuevo) => cambiar(({ equipos }) => ({ equipos: ordenar([...equipos, nuevo]) }))}
              alRenombrar={(nuevo) => cambiar(({ equipos }) => ({ equipos: ordenar(equipos.map((e) => (e.id === nuevo.id ? nuevo : e))) }))}
              {...contexto}
            />
            <SeccionCategorias equipos={carga.equipos} {...contexto} />
            <SeccionAusencias equipos={carga.equipos} {...contexto} />
            <SeccionRespaldo {...contexto} />
          </>
        )}
      </div>
    </div>
  );
}
