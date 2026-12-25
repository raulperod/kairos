// El kit vivo (solo desarrollo, /kit.html): los mismos estilos que la aplicación y sus componentes
// reales con datos de ejemplo. No llama a la API; el enrutador en memoria es para los enlaces.
import "../estilos/todos";
import "./kit.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { aplicarTema, temaActual } from "../tema";
import { Kit } from "./Kit";

const raiz = document.getElementById("raiz");
if (!raiz) throw new Error("Falta el elemento #raiz en kit.html");

// `index.html` lo aplica con un script en línea antes de pintar; aquí basta antes de montar.
aplicarTema(temaActual());

createRoot(raiz).render(
  <StrictMode>
    <MemoryRouter>
      <Kit />
    </MemoryRouter>
  </StrictMode>,
);
