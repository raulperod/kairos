// Preparación común de las pruebas (Vitest + Testing Library en jsdom).
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { olvidarFechaHoy } from "../api/actividades";
import { olvidarTemaElegido } from "../tema";
import { simularSistema } from "./sistema";

// jsdom no implementa `<dialog>` modal. Respaldo SOLO para las pruebas: abrir y cerrar con el
// atributo `open`. Lo demás que el componente exige (fondo inerte, foco atrapado, Escape, velo,
// desplazamiento bloqueado) lo hace `componentes/Modal.tsx` y se prueba con este respaldo; en el
// navegador, `showModal()` además pone el cuadro en la capa superior.
if (typeof HTMLDialogElement.prototype.showModal !== "function") {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  // Como el navegador: si estaba abierto, se cierra y avisa con el evento `close`.
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

beforeEach(() => {
  // jsdom no trae matchMedia: por omisión el sistema está en claro.
  simularSistema("claro");
});

afterEach(() => {
  cleanup();
  olvidarFechaHoy();
  olvidarTemaElegido();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Alguna prueba deja localStorage inaccesible a propósito.
  }
  document.documentElement.removeAttribute("data-theme");
});
