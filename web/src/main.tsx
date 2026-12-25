// Punto de entrada: fuentes servidas desde el propio paquete, estilos y la aplicación.
import "@fontsource/atkinson-hyperlegible-next/400.css";
import "@fontsource/atkinson-hyperlegible-next/500.css";
import "@fontsource/atkinson-hyperlegible-next/700.css";
import "@fontsource/atkinson-hyperlegible-mono/400.css";
import "@fontsource/atkinson-hyperlegible-mono/500.css";
import "@fontsource/atkinson-hyperlegible-mono/700.css";
import "./estilos/tokens.css";
import "./estilos/base.css";
import "./estilos/componentes.css";
import "./estilos/acceso.css";
import "./estilos/app.css";
import "./estilos/formulario.css";
import "./estilos/cuenta.css";
import "./estilos/detalle.css";
import "./estilos/calendario.css";
import "./estilos/seguimiento.css";
import "./estilos/administracion.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ProveedorAlcance } from "./alcance/ProveedorAlcance";
import { precargarHoy } from "./api/precarga";
import { FalloDePagina } from "./componentes/FalloDePagina";
import { registrarServiceWorker } from "./notificaciones/registro";
import { Rutas } from "./rutas";
import { ProveedorSesion } from "./sesion/ProveedorSesion";

// Al iniciar (no solo en Mi cuenta): así el service worker atiende las notificaciones y
// `pushsubscriptionchange` aunque la persona no vuelva a Mi cuenta. Sin push, no hace nada.
void registrarServiceWorker();

// Al abrir en Hoy, su lista se pide ya, junto con la sesión, sin esperarla (ver `api/precarga.ts`).
if (window.location.pathname === "/") precargarHoy();

const raiz = document.getElementById("raiz");
if (!raiz) throw new Error("Falta el elemento #raiz en index.html");

// Un enrutador de datos (no `BrowserRouter`) para poder usar `useBlocker`: el formulario de una
// actividad pregunta antes de salir con lo capturado sin guardar. La aplicación entera es una
// sola ruta comodín; sus rutas siguen en `<Rutas />`.
const enrutador = createBrowserRouter([
  {
    path: "*",
    // Sin esto, un fallo de render muestra la pantalla en inglés de React Router.
    errorElement: <FalloDePagina />,
    element: (
      <ProveedorSesion>
        <ProveedorAlcance>
          <Rutas />
        </ProveedorAlcance>
      </ProveedorSesion>
    ),
  },
]);

createRoot(raiz).render(
  <StrictMode>
    <RouterProvider router={enrutador} />
  </StrictMode>,
);
