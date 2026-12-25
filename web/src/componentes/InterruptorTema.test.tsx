import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { simularSistema } from "../pruebas/sistema";
import { InterruptorTema } from "./InterruptorTema";

const raiz = () => document.documentElement.getAttribute("data-theme");

describe("InterruptorTema", () => {
  it("parte del tema del sistema y alterna claro/oscuro, guardando y aplicando la elección", async () => {
    simularSistema("oscuro");
    const usuario = userEvent.setup();
    render(<InterruptorTema />);
    expect(raiz()).toBe("dark");

    await usuario.click(screen.getByRole("button", { name: "Usar tema claro" }));
    expect(raiz()).toBe("light");
    expect(localStorage.getItem("tema")).toBe("claro");

    await usuario.click(screen.getByRole("button", { name: "Usar tema oscuro" }));
    expect(raiz()).toBe("dark");
    expect(localStorage.getItem("tema")).toBe("oscuro");
  });

  it("sin elección guardada sigue los cambios del sistema", () => {
    const cambiar = simularSistema("claro");
    render(<InterruptorTema />);
    expect(screen.getByRole("button", { name: "Usar tema oscuro" })).toBeInTheDocument();
    act(() => cambiar("oscuro"));
    expect(raiz()).toBe("dark");
    expect(screen.getByRole("button", { name: "Usar tema claro" })).toBeInTheDocument();
  });

  it("con una elección guardada ignora los cambios del sistema", () => {
    localStorage.setItem("tema", "claro");
    const cambiar = simularSistema("claro");
    render(<InterruptorTema />);
    act(() => cambiar("oscuro"));
    expect(raiz()).toBe("light");
  });

  it("dos interruptores en pantalla comparten el tema: cambiar uno actualiza el otro", async () => {
    simularSistema("claro");
    const usuario = userEvent.setup();
    render(
      <>
        <InterruptorTema />
        <InterruptorTema />
      </>,
    );
    await usuario.click(screen.getAllByRole("button", { name: "Usar tema oscuro" })[0]);
    expect(screen.getAllByRole("button", { name: "Usar tema claro" })).toHaveLength(2);
    expect(raiz()).toBe("dark");
  });

  it("la lista de Mi cuenta sigue al botón de la barra, y «Como el sistema» sigue al botón", async () => {
    simularSistema("claro");
    const usuario = userEvent.setup();
    render(
      <>
        <InterruptorTema />
        <InterruptorTema conOpciones />
      </>,
    );
    const lista = screen.getByRole("combobox", { name: "Tema" });
    expect(lista).toHaveValue("sistema");
    await usuario.click(screen.getByRole("button", { name: "Usar tema oscuro" }));
    expect(lista).toHaveValue("oscuro");
    await usuario.selectOptions(lista, "sistema");
    expect(lista).toHaveValue("sistema");
    expect(localStorage.getItem("tema")).toBeNull();
    expect(screen.getByRole("button", { name: "Usar tema oscuro" })).toBeInTheDocument();
    expect(raiz()).toBe("light");
  });

  it("con localStorage inaccesible sigue funcionando", async () => {
    simularSistema("claro");
    const roto = () => {
      throw new DOMException("bloqueado", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(roto);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(roto);
    const usuario = userEvent.setup();
    render(<InterruptorTema />);
    await usuario.click(screen.getByRole("button", { name: "Usar tema oscuro" }));
    expect(raiz()).toBe("dark");
  });
});
