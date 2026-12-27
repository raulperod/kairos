// Monta la aplicación completa (proveedores de sesión y alcance + rutas) en una ruta inicial.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { ProveedorAlcance } from "../alcance/ProveedorAlcance";
import { Rutas } from "../rutas";
import { ProveedorSesion } from "../sesion/ProveedorSesion";

/** Muestra la ruta actual: con el enrutador en memoria no hay barra de direcciones que consultar. */
function MostrarRuta() {
  const ubicacion = useLocation();
  return (
    <span data-testid="ruta" data-ancla={ubicacion.hash}>
      {ubicacion.pathname}
    </span>
  );
}

/** `extra` se monta junto a las rutas, dentro del proveedor (p. ej. una sonda de la sesión). */
export function renderizarApp(ruta = "/", extra?: ReactNode) {
  const usuario = userEvent.setup();
  // Como en `main.tsx`: un enrutador de datos con la aplicación en una sola ruta comodín.
  const enrutador = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <ProveedorSesion>
            <ProveedorAlcance>
              <Rutas />
              <MostrarRuta />
              {extra}
            </ProveedorAlcance>
          </ProveedorSesion>
        ),
      },
    ],
    { initialEntries: [ruta] },
  );
  const resultado = render(<RouterProvider router={enrutador} />);
  return { usuario, ...resultado };
}

/** Espera a estar en "Hoy" (el enlace de la navegación marcado como actual), sea cual sea su estado. */
export function esperarHoy(): Promise<HTMLElement> {
  return screen.findByRole("link", { name: "Hoy", current: "page" });
}

/** Ruta en la que está la aplicación. */
export function rutaActual(): string | null {
  return screen.getByTestId("ruta").textContent;
}

/** El ancla (`#…`) de la ruta actual; cadena vacía si no tiene. */
export function anclaActual(): string | null {
  return screen.getByTestId("ruta").getAttribute("data-ancla");
}
