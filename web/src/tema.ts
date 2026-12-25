// Tema claro u oscuro. Sin elección guardada se sigue al sistema (`prefers-color-scheme`);
// el interruptor guarda `tema` = `claro` | `oscuro` en localStorage. El tema se aplica como
// `data-theme="light" | "dark"` en <html>, que es lo que lee `estilos/tokens.css`.
// `index.html` repite esta lógica en un script en línea para aplicarlo antes del primer pintado.

export type Tema = "claro" | "oscuro";

const CLAVE = "tema";
const CONSULTA_OSCURO = "(prefers-color-scheme: dark)";

/** Elección guardada, o `null` si no hay (o si localStorage no se puede leer). */
export function temaGuardado(): Tema | null {
  try {
    const valor = localStorage.getItem(CLAVE);
    return valor === "claro" || valor === "oscuro" ? valor : null;
  } catch {
    return null;
  }
}

function consultaOscuro(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(CONSULTA_OSCURO) : null;
}

/** Tema del sistema operativo (claro si el navegador no lo informa). */
export function temaDelSistema(): Tema {
  return consultaOscuro()?.matches ? "oscuro" : "claro";
}

/** El tema que debe verse: la elección guardada o, si no hay, el del sistema. */
export function temaEfectivo(): Tema {
  return temaGuardado() ?? temaDelSistema();
}

/** Pone `data-theme` en <html>. */
export function aplicarTema(tema: Tema): void {
  document.documentElement.setAttribute("data-theme", tema === "oscuro" ? "dark" : "light");
}

// Elección hecha en esta página: vale aunque localStorage no se pueda escribir. La comparten
// todos los interruptores en pantalla (barra y cuenta) a través de `suscribirTema`.
let elegido: Tema | null = null;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((oyente) => oyente());

/** Lo que la persona eligió, o `"sistema"` (para `useSyncExternalStore`). */
export function eleccionActual(): Tema | "sistema" {
  return elegido ?? temaGuardado() ?? "sistema";
}

/** Guarda la elección (si se puede), la aplica y avisa a los interruptores. */
export function elegirTema(tema: Tema): void {
  elegido = tema;
  try {
    localStorage.setItem(CLAVE, tema);
  } catch {
    // Sin localStorage la elección dura solo mientras la página siga abierta.
  }
  cambiarA(tema);
}

/** Olvida la elección: se vuelve a seguir al sistema, y avisa a los interruptores. */
export function seguirSistema(): void {
  elegido = null;
  try {
    localStorage.removeItem(CLAVE);
  } catch {
    // Sin localStorage no había nada guardado.
  }
  cambiarA(temaDelSistema());
}

function cambiarA(tema: Tema): void {
  // Sin transiciones mientras cambia: todo pasa de un tema al otro a la vez.
  const raiz = document.documentElement;
  raiz.setAttribute("data-cambiando-tema", "");
  aplicarTema(tema);
  avisar();
  requestAnimationFrame(() => requestAnimationFrame(() => raiz.removeAttribute("data-cambiando-tema")));
}

/** El tema en pantalla (para `useSyncExternalStore`): lo elegido aquí, lo guardado o el del sistema. */
export function temaActual(): Tema {
  return elegido ?? temaEfectivo();
}

/**
 * Suscripción al tema en pantalla (para `useSyncExternalStore`): avisa al elegir y, sin
 * elección, cuando cambia el del sistema (que además se aplica).
 */
export function suscribirTema(alCambiar: () => void): () => void {
  oyentes.add(alCambiar);
  const dejarSistema = escucharSistema((tema) => {
    if (elegido) return;
    aplicarTema(tema);
    alCambiar();
  });
  return () => {
    oyentes.delete(alCambiar);
    dejarSistema();
  };
}

/** Solo para las pruebas: olvida la elección hecha en esta página. */
export function olvidarTemaElegido(): void {
  elegido = null;
}

/**
 * Avisa con el tema nuevo cuando el sistema cambia y no hay elección guardada.
 * Devuelve cómo dejar de escuchar.
 */
export function escucharSistema(alCambiar: (tema: Tema) => void): () => void {
  const consulta = consultaOscuro();
  if (!consulta) return () => {};
  const oyente = (evento: { matches: boolean }) => {
    if (temaGuardado() === null) alCambiar(evento.matches ? "oscuro" : "claro");
  };
  consulta.addEventListener("change", oyente);
  return () => consulta.removeEventListener("change", oyente);
}
