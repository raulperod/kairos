import { useEffect, useState, useSyncExternalStore } from "react";
import { aplicarTema, elegirTema, olvidarTemaElegido, suscribirTema, type Tema, temaActual, temaDelSistema, temaGuardado } from "../tema";
import { CampoSeleccion } from "./Campo";
import { Icono } from "./Icono";

/** El color de la barra del navegador en cada tema (los mismos de `index.html`). */
const COLOR_DE_BARRA: Record<Tema, string> = { claro: "#1b5a51", oscuro: "#171c19" };

/** Olvida la elección: se vuelve a seguir al sistema. */
function usarSistema() {
  // Primero se avisa a los demás interruptores con el tema del sistema; luego se borra la elección.
  elegirTema(temaDelSistema());
  try {
    localStorage.removeItem("tema");
  } catch {
    // Sin localStorage no había nada guardado.
  }
  olvidarTemaElegido();
}

/**
 * Botón que alterna claro y oscuro. Su nombre dice lo que hará al pulsarlo. Todos los que haya
 * en pantalla leen el mismo tema (`tema.ts`), así que no se desfasan entre sí. Con `conOpciones`
 * (Mi cuenta) es una lista con palabras: "Sistema", "Claro" u "Oscuro".
 */
export function InterruptorTema({ conOpciones = false }: { conOpciones?: boolean }) {
  const tema = useSyncExternalStore(suscribirTema, temaActual);
  const [eleccion, setEleccion] = useState<Tema | "sistema">(() => temaGuardado() ?? "sistema");

  useEffect(() => {
    aplicarTema(tema);
    // `index.html` trae uno por preferencia del sistema: con el tema elegido, los dos dicen lo mismo.
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", COLOR_DE_BARRA[tema]));
  }, [tema]);

  if (conOpciones) {
    return (
      <CampoSeleccion
        id="tema-eleccion"
        etiqueta="Tema"
        value={eleccion}
        onChange={(e) => {
          const nueva = e.target.value as Tema | "sistema";
          setEleccion(nueva);
          if (nueva === "sistema") usarSistema();
          else elegirTema(nueva);
        }}
      >
        <option value="sistema">Como el sistema</option>
        <option value="claro">Claro</option>
        <option value="oscuro">Oscuro</option>
      </CampoSeleccion>
    );
  }

  const otro: Tema = tema === "oscuro" ? "claro" : "oscuro";
  return (
    <button className="tema" type="button" aria-label={`Usar tema ${otro}`} title={`Usar tema ${otro}`} onClick={() => elegirTema(otro)}>
      <Icono nombre={tema === "oscuro" ? "luna" : "sol"} />
    </button>
  );
}
