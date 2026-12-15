// Simulación de `prefers-color-scheme` para las pruebas.
import { vi } from "vitest";

type Oyente = (evento: { matches: boolean }) => void;

/** Instala un `matchMedia` cuyo esquema es `tema`; devuelve una función para cambiarlo. */
export function simularSistema(tema: "claro" | "oscuro"): (nuevo: "claro" | "oscuro") => void {
  let oscuro = tema === "oscuro";
  const oyentes = new Set<Oyente>();
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    get matches() {
      // Solo responde al esquema de color; cualquier otra consulta (el ancho de celular) no coincide.
      return consulta.includes("dark") ? oscuro : consulta.includes("light") ? !oscuro : false;
    },
    media: consulta,
    addEventListener: (_tipo: string, oyente: Oyente) => oyentes.add(oyente),
    removeEventListener: (_tipo: string, oyente: Oyente) => oyentes.delete(oyente),
  }));
  return (nuevo) => {
    oscuro = nuevo === "oscuro";
    oyentes.forEach((oyente) => oyente({ matches: oscuro }));
  };
}
