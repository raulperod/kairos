// "Conectar una IA": la dirección del servidor, copiarla y los pasos plegados por cliente.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ConectarIa } from "./ConectarIa";

const URL_MCP = "https://mcp.example.com/mcp";

function montar() {
  const anunciar = vi.fn();
  const usuario = userEvent.setup();
  render(<ConectarIa url={URL_MCP} anunciar={anunciar} />);
  return { anunciar, usuario };
}

const grupo = () => screen.getByRole("group", { name: "Conectar una IA" });

describe("ConectarIa", () => {
  it("muestra la dirección del servidor MCP, a la vista y completa", () => {
    montar();
    expect(within(grupo()).getByText(URL_MCP)).toBeInTheDocument();
  });

  it("«Copiar dirección» copia la dirección exacta y lo anuncia", async () => {
    const { usuario, anunciar } = montar();
    const escribir = vi.spyOn(navigator.clipboard, "writeText");
    await usuario.click(within(grupo()).getByRole("button", { name: "Copiar dirección" }));
    expect(escribir).toHaveBeenCalledWith(URL_MCP);
    expect(anunciar).toHaveBeenCalledWith("Copiado al portapapeles.");
    expect(within(grupo()).getByText("Copiado")).toBeInTheDocument();
  });

  it("si el navegador no deja copiar, pide copiarla a mano", async () => {
    const { usuario, anunciar } = montar();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("sin permiso"));
    await usuario.click(within(grupo()).getByRole("button", { name: "Copiar dirección" }));
    expect(anunciar).toHaveBeenCalledWith("No se pudo copiar al portapapeles; selecciónalo y cópialo a mano.");
  });

  it("los pasos de Claude y de otros clientes van plegados y se abren", async () => {
    const { usuario } = montar();
    const claude = within(grupo()).getByText("En Claude").closest("details")!;
    const otros = within(grupo()).getByText("En ChatGPT, Cursor u otro cliente").closest("details")!;
    expect(claude).not.toHaveAttribute("open");
    expect(otros).not.toHaveAttribute("open");

    await usuario.click(within(grupo()).getByText("En Claude"));
    expect(claude).toHaveAttribute("open");
    const pasosClaude = within(claude).getAllByRole("listitem");
    expect(pasosClaude).toHaveLength(6);
    expect(pasosClaude[0]).toHaveTextContent("Abre Customize, luego Connectors.");
    expect(pasosClaude[1]).toHaveTextContent("Add custom connector");
    expect(claude).toHaveTextContent("Team y Enterprise");

    await usuario.click(within(grupo()).getByText("En ChatGPT, Cursor u otro cliente"));
    const pasosOtros = within(otros).getAllByRole("listitem");
    expect(pasosOtros).toHaveLength(3);
    expect(pasosOtros[0]).toHaveTextContent("Streamable HTTP");
    expect(pasosOtros[1]).toHaveTextContent("OAuth");
  });

  it("recuerda qué revisar al aceptar: la redirección, «Solo lectura» y el vencimiento", () => {
    montar();
    expect(grupo()).toHaveTextContent("revisa que la dirección de redirección sea la de tu IA");
    expect(grupo()).toHaveTextContent("Solo lectura");
    expect(grupo()).toHaveTextContent("vence a los 10 minutos");
  });
});
