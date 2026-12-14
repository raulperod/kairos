import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { type Pregunta, useConfirmacion } from "./Dialogo";
import { SecretoUnaVez } from "./SecretoUnaVez";

/** Una página con un botón que pregunta, otro control detrás y mucho alto para desplazarse. */
function PaginaConPregunta({ alResponder, icono }: { alResponder(confirmado: boolean): void; icono?: Pregunta["icono"] }) {
  const { confirmar, dialogo } = useConfirmacion();
  return (
    <main>
      <button type="button" onClick={async () => alResponder(await confirmar({ titulo: "¿Borrar todo?", texto: "No se puede deshacer.", confirmar: "Borrar", icono }))}>
        Preguntar
      </button>
      <button type="button">Detrás</button>
      {dialogo}
    </main>
  );
}

function PaginaConSecreto() {
  const [visto, setVisto] = useState(false);
  return (
    <main>
      <button type="button">Detrás</button>
      {!visto && (
        <SecretoUnaVez
          titulo="Contraseña temporal de Eva"
          valores={["ABCDEFGHJKLMNPQR"]}
          explicacion="Entrégasela."
          advertencia="No se volverá a mostrar."
          etiquetaCopiar="Copiar contraseña"
          etiquetaConfirmar="Ya la copié"
          alConfirmar={() => setVisto(true)}
        />
      )}
    </main>
  );
}

const fondoInerte = (contenedor: HTMLElement) => contenedor.hasAttribute("inert") && contenedor.getAttribute("aria-hidden") === "true";

describe("Diálogo de confirmación (modal)", () => {
  async function abrir() {
    const alResponder = vi.fn();
    const usuario = userEvent.setup();
    const { container } = render(<PaginaConPregunta alResponder={alResponder} />);
    const boton = screen.getByRole("button", { name: "Preguntar" });
    await usuario.click(boton);
    const dialogo = screen.getByRole("alertdialog", { name: "¿Borrar todo?" });
    return { alResponder, usuario, container, boton, dialogo };
  }

  it("es un <dialog> modal: foco en «Cancelar», fondo inerte y oculto, y sin desplazamiento", async () => {
    const { container, dialogo } = await abrir();
    expect(dialogo.tagName).toBe("DIALOG");
    expect(dialogo).toHaveAttribute("aria-modal", "true");
    expect(dialogo).toHaveAccessibleDescription("No se puede deshacer.");
    expect(screen.getByRole("button", { name: "Cancelar" })).toHaveFocus();
    expect(fondoInerte(container)).toBe(true);
    // El resto de la página no es alcanzable: ni para el lector ni para las consultas por rol.
    expect(screen.queryByRole("button", { name: "Detrás" })).not.toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe("hidden");
  });

  it("Tab y Shift+Tab no salen, ni siquiera si el foco quedó fuera", async () => {
    const { usuario } = await abrir();
    const cancelar = screen.getByRole("button", { name: "Cancelar" });
    const borrar = screen.getByRole("button", { name: "Borrar" });
    await usuario.tab();
    expect(borrar).toHaveFocus();
    await usuario.tab();
    expect(cancelar).toHaveFocus();
    await usuario.tab({ shift: true });
    expect(borrar).toHaveFocus();
    act(() => borrar.blur());
    expect(document.body).toHaveFocus();
    await usuario.tab();
    expect(cancelar).toHaveFocus();
  });

  it("un clic en el velo cancela sin dejar el foco en el documento; vuelve al botón que lo abrió", async () => {
    const { usuario, dialogo, boton, alResponder, container } = await abrir();
    await usuario.click(dialogo);
    expect(alResponder).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(boton).toHaveFocus();
    expect(fondoInerte(container)).toBe(false);
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("Escape cancela aunque el foco no esté en la caja, y el foco vuelve al botón", async () => {
    const { usuario, boton, alResponder } = await abrir();
    act(() => screen.getByRole("button", { name: "Cancelar" }).blur());
    await usuario.keyboard("{Escape}");
    expect(alResponder).toHaveBeenCalledWith(false);
    expect(boton).toHaveFocus();
  });

  it("confirmar responde true", async () => {
    const { usuario, alResponder } = await abrir();
    await usuario.click(screen.getByRole("button", { name: "Borrar" }));
    expect(alResponder).toHaveBeenCalledWith(true);
  });

  it("sin icono, el botón que confirma es solo su texto", async () => {
    await abrir();
    expect(screen.getByRole("button", { name: "Borrar" }).querySelector("svg")).toBeNull();
  });

  it("con icono, el botón que confirma lo lleva delante de su texto, decorativo (el nombre no cambia)", async () => {
    const usuario = userEvent.setup();
    render(<PaginaConPregunta alResponder={vi.fn()} icono="eliminar" />);
    await usuario.click(screen.getByRole("button", { name: "Preguntar" }));
    const borrar = screen.getByRole("button", { name: "Borrar" });
    const icono = borrar.querySelector("svg");
    expect(icono).not.toBeNull();
    expect(icono).toHaveAttribute("aria-hidden", "true");
    expect(borrar.firstElementChild).toBe(icono);
    // Es el dibujo de eliminar (el bote), no otro.
    expect(icono?.querySelector("path")).toHaveAttribute("d", "M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13");
    // Cancelar nunca lleva icono.
    expect(screen.getByRole("button", { name: "Cancelar" }).querySelector("svg")).toBeNull();
  });
});

describe("Cuadro de un secreto (mismo modal, sin salidas implícitas)", () => {
  it("el foco va al título; ni Escape ni el velo lo cierran ni sacan el foco; solo «Ya la copié»", async () => {
    const usuario = userEvent.setup();
    const { container } = render(<PaginaConSecreto />);
    const dialogo = screen.getByRole("dialog", { name: "Contraseña temporal de Eva" });
    expect(dialogo.tagName).toBe("DIALOG");
    expect(screen.getByRole("heading", { name: "Contraseña temporal de Eva" })).toHaveFocus();
    expect(fondoInerte(container)).toBe(true);
    expect(document.documentElement.style.overflow).toBe("hidden");

    await usuario.keyboard("{Escape}");
    await usuario.click(dialogo);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(dialogo.contains(document.activeElement)).toBe(true);
    await usuario.tab();
    await usuario.tab();
    await usuario.tab();
    expect(dialogo.contains(document.activeElement)).toBe(true);

    await usuario.click(screen.getByRole("button", { name: "Ya la copié" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("ABCDEFGHJKLMNPQR")).not.toBeInTheDocument();
    expect(fondoInerte(container)).toBe(false);
    expect(document.documentElement.style.overflow).toBe("");
  });
});

/** Lo que hace el navegador ante una petición de cierre que no pasa por `keydown` (el Atrás de Android). */
function cierreNativo(dialogo: HTMLElement) {
  act(() => (dialogo as HTMLDialogElement).close());
}

describe("Cierres que no inicia el componente", () => {
  it("en una confirmación, un cierre nativo es una cancelación (una sola) y la página queda como antes", async () => {
    const alResponder = vi.fn();
    const usuario = userEvent.setup();
    const { container } = render(<PaginaConPregunta alResponder={alResponder} />);
    const boton = screen.getByRole("button", { name: "Preguntar" });
    await usuario.click(boton);
    cierreNativo(screen.getByRole("alertdialog"));
    await vi.waitFor(() => expect(alResponder).toHaveBeenCalledTimes(1));
    expect(alResponder).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(fondoInerte(container)).toBe(false);
    expect(container).not.toHaveAttribute("inert");
    expect(document.documentElement.style.overflow).toBe("");
    expect(boton).toHaveFocus();
  });

  it("en el cuadro de un secreto, un cierre nativo lo vuelve a abrir: el secreto sigue a la vista y accesible", async () => {
    const { container } = render(<PaginaConSecreto />);
    const dialogo = screen.getByRole("dialog", { name: "Contraseña temporal de Eva" }) as HTMLDialogElement;
    cierreNativo(dialogo);
    expect(dialogo.open).toBe(true);
    expect(screen.getByRole("dialog", { name: "Contraseña temporal de Eva" })).toBe(dialogo);
    expect(screen.getByText("ABCDEFGHJKLMNPQR")).toBeInTheDocument();
    expect(fondoInerte(container)).toBe(true);
    // Otro gesto, otro cierre: se reabre otra vez.
    cierreNativo(dialogo);
    expect(dialogo.open).toBe(true);
  });

  it("los cierres que inicia el propio componente no cancelan dos veces ni reabren nada", async () => {
    const alResponder = vi.fn();
    const usuario = userEvent.setup();
    render(<PaginaConPregunta alResponder={alResponder} />);
    await usuario.click(screen.getByRole("button", { name: "Preguntar" }));
    await usuario.click(screen.getByRole("button", { name: "Borrar" }));
    await usuario.click(screen.getByRole("button", { name: "Preguntar" }));
    await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
    await vi.waitFor(() => expect(alResponder).toHaveBeenCalledTimes(2));
    expect(alResponder.mock.calls).toEqual([[true], [false]]);

    render(<PaginaConSecreto />);
    await usuario.click(screen.getByRole("button", { name: "Ya la copié" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.querySelector("dialog")).toBeNull();
  });
});

describe("Clic en el velo (en click, y solo si empezó y terminó en el velo)", () => {
  async function confirmacion() {
    const alResponder = vi.fn();
    const usuario = userEvent.setup();
    render(<PaginaConPregunta alResponder={alResponder} />);
    await usuario.click(screen.getByRole("button", { name: "Preguntar" }));
    const velo = screen.getByRole("alertdialog");
    const caja = screen.getByRole("heading", { name: "¿Borrar todo?" });
    return { alResponder, velo, caja };
  }

  it("mousedown y click en el velo cancela, y es en el click (el mousedown solo no cancela)", async () => {
    const { alResponder, velo } = await confirmacion();
    fireEvent.mouseDown(velo);
    expect(alResponder).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.mouseUp(velo);
    fireEvent.click(velo);
    await vi.waitFor(() => expect(alResponder).toHaveBeenCalledWith(false));
  });

  it("mousedown dentro de la caja y click en el velo no cancela", async () => {
    const { alResponder, velo, caja } = await confirmacion();
    fireEvent.mouseDown(caja);
    fireEvent.click(velo);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(alResponder).not.toHaveBeenCalled();
  });

  it("mousedown en el velo y click dentro de la caja no cancela", async () => {
    const { alResponder, velo, caja } = await confirmacion();
    fireEvent.mouseDown(velo);
    fireEvent.click(caja);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(alResponder).not.toHaveBeenCalled();
  });

  it("el mousedown en el velo no se lleva el foco (preventDefault)", async () => {
    const { velo } = await confirmacion();
    expect(fireEvent.mouseDown(velo)).toBe(false);
  });

  it("en el cuadro de un secreto, ningún clic en el velo lo cierra", () => {
    render(<PaginaConSecreto />);
    const velo = screen.getByRole("dialog");
    fireEvent.mouseDown(velo);
    fireEvent.click(velo);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
