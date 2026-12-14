import { useState } from "react";
import { Link, NavLink, Outlet, useMatch } from "react-router-dom";
import { puedeElegirAlcance } from "../alcance/ProveedorAlcance";
import { useSesion } from "../sesion/ProveedorSesion";
import { Boton } from "./Boton";
import { Icono } from "./Icono";
import { InterruptorTema } from "./InterruptorTema";
import { Marca } from "./Marca";
import { SelectorAlcance } from "./SelectorAlcance";

/** Clase del enlace; `NavLink` pone `aria-current="page"` en el activo. */
const clase = "nav__enlace";

/**
 * Marco de las pantallas con sesión: barra superior en escritorio (marca, navegación, nombre,
 * tema y "Cerrar sesión") y barra inferior en celular (solo navegación; ahí el nombre, el tema
 * y "Cerrar sesión" viven en la pantalla de la cuenta). Las pantallas van en `<Outlet />`.
 * Lo que la barra deja de mostrar según el ancho (estilos/seguimiento.css) está en la cuenta:
 * por debajo de 336 px, "Admin."; entre 768 y 1 280 px, el nombre, el tema y "Cerrar sesión".
 * Bajo la barra, el selector de alcance para jefes y administración, solo en Hoy, el
 * calendario y Seguimiento. `restringido` (TOTP obligatorio sin activar): sin navegación,
 * porque no hay a dónde ir.
 */
export function Marco({ restringido = false }: { restringido?: boolean }) {
  const { yo, salir } = useSesion();
  const [saliendo, setSaliendo] = useState(false);
  const enHoy = useMatch({ path: "/", end: true });
  const enCalendario = useMatch({ path: "/calendario", end: true });
  // `/seguimiento` y sus pestañas (`/seguimiento/estadisticas`).
  const enSeguimiento = useMatch({ path: "/seguimiento/*" });
  const conAlcance = !restringido && puedeElegirAlcance(yo) && Boolean(enHoy || enCalendario || enSeguimiento);
  const ancho = enCalendario ? " app--calendario" : enSeguimiento ? " app--seguimiento" : "";
  return (
    <div className={`app app--pagina${ancho}`}>
      <div className="app__marco">
        {restringido ? (
          <span className="app__marca">
            <Marca />
          </span>
        ) : (
          <Link className="app__marca" to="/">
            <Marca />
          </Link>
        )}
        {!restringido && (
          <nav className="nav" aria-label="Principal">
            <ul className="nav__lista">
              <li>
                <NavLink className={clase} to="/" end>
                  <Icono nombre="hoy" />
                  Hoy
                </NavLink>
              </li>
              <li>
                <NavLink className={clase} to="/calendario">
                  <Icono nombre="calendario" />
                  Calendario
                </NavLink>
              </li>
              <li>
                <NavLink className={clase} to="/seguimiento">
                  <Icono nombre="seguimiento" />
                  Seguimiento
                </NavLink>
              </li>
              <li className="nav__nueva">
                {/* El texto visible cambia con el ancho; el nombre accesible es siempre el largo. */}
                <NavLink className={clase} to="/nueva" aria-label="Nueva actividad">
                  <Icono nombre="mas" />
                  <span className="nav__texto-corto">Nueva</span>
                  <span className="nav__texto-amplio">Nueva actividad</span>
                </NavLink>
              </li>
              <li>
                <NavLink className={clase} to="/cuenta">
                  <Icono nombre="cuenta" />
                  Cuenta
                </NavLink>
              </li>
              {(yo?.rol === "admin" || yo?.rol === "jefe") && (
                <li>
                  <NavLink className={clase} to="/administracion" aria-label="Administración">
                    <Icono nombre="admin" />
                    <span className="nav__texto-corto">Admin.</span>
                    <span className="nav__texto-amplio">Administración</span>
                  </NavLink>
                </li>
              )}
            </ul>
          </nav>
        )}
        <div className="app__usuario">
          <span>{yo?.nombre}</span>
          <InterruptorTema />
          <Boton
            variante="texto"
            ocupado={saliendo}
            onClick={() => {
              setSaliendo(true);
              void salir();
            }}
          >
            Cerrar sesión
          </Boton>
        </div>
        {conAlcance && <SelectorAlcance />}
        <main className="app__contenido">
          <div className="app__columna">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
