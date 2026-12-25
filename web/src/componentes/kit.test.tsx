import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ErrorApi } from "../api/cliente";
import { useAvisoAccion } from "./AvisoAccion";
import { Boton } from "./Boton";
import { DialogoDescartar } from "./DialogoDescartar";
import { Cargando, Fallo, Vacio } from "./EstadoVista";
import { FalloDePagina } from "./FalloDePagina";
import { Modal } from "./Modal";

describe("Boton ocupado", () => {
  it("conserva el foco, no se deshabilita e ignora el clic y el envío", async () => {
    const usuario = userEvent.setup();
    const alPulsar = vi.fn();
    const alEnviar = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    const pintar = (ocupado: boolean) => (
      <form onSubmit={alEnviar}>
        <input aria-label="Campo" />
        <Boton type="submit" ocupado={ocupado} disabled={ocupado} onClick={alPulsar}>
          Guardar
        </Boton>
      </form>
    );
    const { rerender } = render(pintar(false));
    const boton = screen.getByRole("button", { name: "Guardar" });
    boton.focus();
    rerender(pintar(true));
    expect(boton).toHaveFocus();
    expect(boton).toBeEnabled();
    expect(boton).toHaveAttribute("aria-busy", "true");
    expect(boton).toHaveAttribute("aria-disabled", "true");
    expect(boton.querySelector(".giro")).not.toBeNull();
    await usuario.click(boton);
    await usuario.type(screen.getByLabelText("Campo"), "{Enter}");
    expect(alPulsar).not.toHaveBeenCalled();
    expect(alEnviar).not.toHaveBeenCalled();
  });
});

describe("Modal protegido", () => {
  it("ignora el velo y Escape: lo escrito no se pierde sin querer", async () => {
    const usuario = userEvent.setup();
    const alCancelar = vi.fn();
    render(
      <Modal rol="dialog" idTitulo="t" protegido alCancelar={alCancelar}>
        <h2 id="t">Cuadro</h2>
        <button type="button">Dentro</button>
      </Modal>,
    );
    await usuario.click(screen.getByRole("dialog"));
    expect(alCancelar).not.toHaveBeenCalled();
    await usuario.keyboard("{Escape}");
    expect(alCancelar).not.toHaveBeenCalled();
  });
});

describe("DialogoDescartar", () => {
  it("usa sus textos; quedarse tiene el foco", async () => {
    const usuario = userEvent.setup();
    const alQuedarse = vi.fn();
    const alDescartar = vi.fn();
    render(<DialogoDescartar titulo="¿Salir?" texto="Se pierde." quedarse="Seguir aquí" descartar="Salir sin guardar" alQuedarse={alQuedarse} alDescartar={alDescartar} />);
    expect(screen.getByRole("button", { name: "Seguir aquí" })).toHaveFocus();
    await usuario.click(screen.getByRole("button", { name: "Seguir aquí" }));
    await usuario.click(screen.getByRole("button", { name: "Salir sin guardar" }));
    expect(alQuedarse).toHaveBeenCalledTimes(1);
    expect(alDescartar).toHaveBeenCalledTimes(1);
  });
});

describe("Estados de vista", () => {
  it("Cargando dice su texto como estado y espera para verse", () => {
    render(<Cargando texto="Cargando cuentas…" />);
    const estado = screen.getByRole("status");
    expect(estado).toHaveTextContent("Cargando cuentas…");
    expect(estado).toHaveClass("cargando--tarde");
  });

  it("Fallo dice el motivo, reintenta y puede ser encabezado y plano", async () => {
    const usuario = userEvent.setup();
    const alReintentar = vi.fn();
    render(<Fallo titulo="No se pudo cargar." error={new ErrorApi(500, "interno", "Falló el servidor.")} alReintentar={alReintentar} nivel={2} plano />);
    expect(screen.getByRole("alert")).toHaveTextContent("Falló el servidor.");
    expect(screen.getByRole("alert")).toHaveClass("fallo--plano");
    expect(screen.getByRole("heading", { level: 2, name: "No se pudo cargar." })).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(alReintentar).toHaveBeenCalled();
  });

  it("Vacio pinta título y acción", () => {
    render(<Vacio titulo="Nada por aquí" accion={<button type="button">Crear</button>} plano />);
    expect(screen.getByText("Nada por aquí")).toHaveClass("vacio__titulo");
    expect(screen.getByRole("button", { name: "Crear" })).toBeInTheDocument();
  });

  it("un fallo de render se dice en español y ofrece recargar", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const Rota = () => {
      throw new Error("boom");
    };
    render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Rota />, errorElement: <FalloDePagina /> }])} />);
    expect(screen.getByRole("heading", { name: "Algo falló al mostrar la página." })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recargar" })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe("AvisoAccion", () => {
  function Pantalla({ alDeshacer }: { alDeshacer(): void }) {
    const { aviso, mostrar } = useAvisoAccion();
    return (
      <>
        {aviso}
        <button type="button" onClick={() => mostrar("«Respaldo» pospuesta al mar 17 nov", [{ texto: "Deshacer", alActivar: alDeshacer }])}>
          Posponer
        </button>
      </>
    );
  }

  it("se anuncia, ofrece sus acciones y solo se va al cerrarlo", async () => {
    const usuario = userEvent.setup();
    const alDeshacer = vi.fn();
    render(<Pantalla alDeshacer={alDeshacer} />);
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();
    await usuario.click(screen.getByRole("button", { name: "Posponer" }));
    expect(region).toHaveTextContent("«Respaldo» pospuesta al mar 17 nov");
    await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(alDeshacer).toHaveBeenCalled();
    expect(region).not.toBeEmptyDOMElement();
    await usuario.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(region).toBeEmptyDOMElement();
  });

  it("al cerrarlo con el foco dentro, el foco pasa al encabezado y no al documento", async () => {
    const usuario = userEvent.setup();
    render(
      <main>
        <h1>Hoy</h1>
        <Pantalla alDeshacer={() => {}} />
      </main>,
    );
    await usuario.click(screen.getByRole("button", { name: "Posponer" }));
    await usuario.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.getByRole("heading", { name: "Hoy" })).toHaveFocus();
  });
});
