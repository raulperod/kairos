import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LimiteDeError } from "./LimiteDeError";

let falla = true;
function Fragil() {
  if (falla) throw new Error("no llegó el código");
  return <p>Ya llegó</p>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LimiteDeError", () => {
  it("muestra su aviso si un hijo falla y, al reintentar, vuelve a pintar a los hijos", async () => {
    // React escribe el error en la consola; aquí es lo esperado.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    falla = true;
    const alReintentar = vi.fn(() => {
      falla = false;
    });
    render(
      <div>
        <p>Lo demás de la pantalla</p>
        <LimiteDeError
          alReintentar={alReintentar}
          alFallar={(reintentar) => (
            <button type="button" onClick={reintentar}>
              Reintentar
            </button>
          )}
        >
          <Fragil />
        </LimiteDeError>
      </div>,
    );
    expect(screen.getByText("Lo demás de la pantalla")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(alReintentar).toHaveBeenCalledOnce();
    expect(screen.getByText("Ya llegó")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
  });
});
