import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { type Cuenta, type Equipo, listarCuentas, listarEquipos, ordenar } from "../api/administracion";
import { aErrorApi, type ErrorApi } from "../api/cliente";
import { Cargando, Fallo } from "../componentes/EstadoVista";
import { Icono } from "../componentes/Icono";
import { useSesion } from "../sesion/ProveedorSesion";
import { SeccionAusencias } from "./administracion/SeccionAusencias";
import { SeccionAvisos } from "./administracion/SeccionAvisos";
import { SeccionCategorias } from "./administracion/SeccionCategorias";
import { SeccionCuentas } from "./administracion/SeccionCuentas";
import { SeccionEquipos } from "./administracion/SeccionEquipos";
import { SeccionFestivos } from "./administracion/SeccionFestivos";
import { SeccionRespaldo } from "./administracion/SeccionRespaldo";

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; equipos: Equipo[]; cuentas: Cuenta[] };

/**
 * Administración: para el administrador, cuentas, equipos, categorías, ausencias, festivos, respaldo y avisos; para un jefe,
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
          <a className="cuenta__salto" href="#ausencias">
            Ausencias
          </a>
          <a className="cuenta__salto" href="#categorias">
            Categorías
          </a>
          <a className="cuenta__salto" href="#festivos">
            Festivos
          </a>
          <a className="cuenta__salto" href="#respaldo">
            Respaldo
          </a>
          <a className="cuenta__salto" href="#avisos">
            Avisos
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

/** El jefe: las ausencias y las categorías de su equipo. */
function CategoriasDelJefe() {
  return (
    <div className="hoja">
      <h1 className="separador__pestana">Administración</h1>
      <div className="hoja__tarjeta admin">
        <SeccionAusencias equipos={null} />
        <SeccionCategorias equipos={null} />
      </div>
    </div>
  );
}

/**
 * Cuentas, equipos, categorías, ausencias, festivos, respaldo y avisos (solo el administrador), con los saltos y la Bitácora arriba. Se piden juntos al entrar; cada cambio pone en la
 * lista la respuesta del servidor, sin volver a pedirla entera. Un 403 en cualquier petición
 * recarga la sesión (lo hace el proveedor de sesión para toda la aplicación): si dejó de ser
 * administrador, la sección desaparece; si no, se ve el error.
 */
function EquiposYCuentas() {
  const { yo } = useSesion();
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  // Lo que está arriba de Festivos, Respaldo y Avisos cambia de alto al cargar: sus anclas esperan.
  const [ausenciasListas, setAusenciasListas] = useState(false);
  const [categoriasListas, setCategoriasListas] = useState(false);
  const alListarAusencias = useCallback(() => setAusenciasListas(true), []);
  const alListarCategorias = useCallback(() => setCategoriasListas(true), []);
  const [festivosListos, setFestivosListos] = useState(false);
  const alListarFestivos = useCallback(() => setFestivosListos(true), []);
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

  return (
    <div className="hoja">
      <h1 className="separador__pestana">Administración</h1>
      <div className="hoja__tarjeta admin">
        {/* La Bitácora siempre; los saltos, cuando están las secciones a las que llevan. */}
        <Arriba conSaltos={carga.estado === "lista"} />
        {carga.estado === "cargando" && (
          <Cargando texto="Cargando equipos y cuentas…" />
        )}
        {carga.estado === "error" && (
          <Fallo plano titulo="No se pudo cargar la administración." error={carga.error} alReintentar={() => void cargar()} />
        )}
        {carga.estado === "lista" && yo && (
          <>
            <SeccionCuentas
              cuentas={carga.cuentas}
              equipos={carga.equipos}
              yoId={yo.id}
              alAgregar={(nueva) => cambiar(({ cuentas }) => ({ cuentas: ordenar([...cuentas, nueva]) }))}
              alCambiar={(nueva) => cambiar(({ cuentas }) => ({ cuentas: ordenar(cuentas.map((c) => (c.id === nueva.id ? nueva : c))) }))}
            />
            <SeccionEquipos
              equipos={carga.equipos}
              alAgregar={(nuevo) => cambiar(({ equipos }) => ({ equipos: ordenar([...equipos, nuevo]) }))}
              alRenombrar={(nuevo) => cambiar(({ equipos }) => ({ equipos: ordenar(equipos.map((e) => (e.id === nuevo.id ? nuevo : e))) }))}
            />
            <SeccionAusencias equipos={carga.equipos} alListar={alListarAusencias} />
            <SeccionCategorias equipos={carga.equipos} alListar={alListarCategorias} />
            <SeccionFestivos arribaListo={ausenciasListas && categoriasListas} alListar={alListarFestivos} />
            <SeccionRespaldo arribaListo={ausenciasListas && categoriasListas && festivosListos} />
            <SeccionAvisos arribaListo={ausenciasListas && categoriasListas && festivosListos} />
          </>
        )}
      </div>
    </div>
  );
}
