// "Apps conectadas" de Mi cuenta: la lista, el vacío y revocar con confirmación.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HOY_VACIO } from "../../pruebas/actividades";
import { simularApi, type Simulada, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { SeccionApps } from "./SeccionApps";

const CLAUDE = {
  id: 4,
  cliente_nombre: "Claude",
  scopes: ["pendientes:leer", "pendientes:escribir"],
  // 1 dic, 12:00 en Hermosillo (UTC−7).
  autorizada_en: "2026-12-01T19:00:00Z",
  // 13 dic, 10:24 en Hermosillo.
  ultimo_uso_en: "2026-12-13T17:24:00Z",
};
const CHATGPT = { id: 9, cliente_nombre: "ChatGPT", scopes: ["pendientes:leer"], autorizada_en: "2026-11-30T06:30:00Z", ultimo_uso_en: null };

const URL_MCP = "https://mcp.example.com/mcp";

function montar(lista: Simulada | Simulada[], revocar: Simulada = { estado: 204 }, urlMcp: string | null = URL_MCP) {
  const api = simularApi({ "GET /api/conexiones": lista, "POST /api/conexiones/4/revocar": revocar, "POST /api/conexiones/9/revocar": revocar });
  const anunciar = vi.fn();
  const usuario = userEvent.setup();
  render(<SeccionApps urlMcp={urlMcp} anunciar={anunciar} />);
  return { ...api, anunciar, usuario };
}

const seccion = () => screen.getByRole("region", { name: "Apps conectadas" });
const filas = () => within(within(seccion()).getByRole("list", { name: "Tus apps conectadas" })).getAllByRole("listitem");

describe("SeccionApps", () => {
  it("lista cada app con su nombre, permisos, fecha de autorización y último uso", async () => {
    montar({ estado: 200, cuerpo: [CLAUDE, CHATGPT] });
    await within(seccion()).findByText("Claude");
    expect(seccion()).toHaveTextContent(
      "Las IA que conectaste ven tus pendientes y, si se lo permitiste, los crean, editan, completan, reabren, posponen, omiten y comentan. No borran actividades. Si eres jefe o administrador, también ven las cifras de cumplimiento del equipo.",
    );
    const [claude, chatgpt] = filas();
    expect(within(claude).getByText("Lectura y escritura")).toBeInTheDocument();
    expect(claude).toHaveTextContent("Autorizada el 1 dic 2026");
    expect(claude).toHaveTextContent("Último uso 13 dic 2026, 10:24");
    expect(within(chatgpt).getByText("ChatGPT")).toBeInTheDocument();
    expect(within(chatgpt).getByText("Lectura")).toBeInTheDocument();
    // 06:30 UTC del 30 nov es el 29 nov en Hermosillo.
    expect(chatgpt).toHaveTextContent("Autorizada el 29 nov 2026");
    expect(chatgpt).toHaveTextContent("Sin uso todavía");
  });

  it("lista vacía → «Ninguna IA conectada»", async () => {
    montar({ estado: 200, cuerpo: [] });
    expect(await within(seccion()).findByText(/Ninguna IA conectada/)).toBeInTheDocument();
    expect(within(seccion()).queryByRole("list", { name: "Tus apps conectadas" })).not.toBeInTheDocument();
    // Las instrucciones para conectar una siguen a la vista.
    const conectar = within(seccion()).getByRole("group", { name: "Conectar una IA" });
    expect(within(conectar).getByText(URL_MCP)).toBeInTheDocument();
  });

  it("sin servidor MCP en esta instalación no ofrece conectar una IA", async () => {
    montar({ estado: 200, cuerpo: [] }, undefined, null);
    const vacio = await within(seccion()).findByText(/Ninguna IA conectada/);
    expect(vacio).toHaveTextContent("Ninguna IA conectada todavía.");
    expect(vacio).not.toHaveTextContent("Abajo dice");
    expect(within(seccion()).queryByRole("group", { name: "Conectar una IA" })).not.toBeInTheDocument();
  });

  it("si la lista no carga lo dice y deja reintentar", async () => {
    const { usuario } = montar(["red", { estado: 200, cuerpo: [CLAUDE] }]);
    await usuario.click(await within(seccion()).findByRole("button", { name: "Reintentar" }));
    expect(await within(seccion()).findByText("Claude")).toBeInTheDocument();
  });

  it("revocar pide confirmación; cancelar no hace nada", async () => {
    const { usuario, llamadas } = montar({ estado: 200, cuerpo: [CLAUDE, CHATGPT] });
    await within(seccion()).findByText("Claude");
    await usuario.click(within(filas()[0]).getByRole("button", { name: "Revocar «Claude»" }));
    const dialogo = screen.getByRole("alertdialog", { name: "¿Revocar «Claude»?" });
    expect(dialogo).toHaveTextContent("Dejará de tener acceso a tus pendientes en este momento");
    await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.metodo === "POST")).toBe(false);
    expect(filas()).toHaveLength(2);
  });

  it("revocar confirmado quita la fila, lo anuncia y deja el foco en el título", async () => {
    const { usuario, llamadas, anunciar } = montar({ estado: 200, cuerpo: [CLAUDE, CHATGPT] });
    await within(seccion()).findByText("Claude");
    await usuario.click(within(filas()[0]).getByRole("button", { name: "Revocar «Claude»" }));
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    await vi.waitFor(() => expect(within(seccion()).queryByText("Claude")).not.toBeInTheDocument());
    expect(filas()).toHaveLength(1);
    expect(llamadas.filter((l) => l.metodo === "POST").map((l) => l.ruta)).toEqual(["/api/conexiones/4/revocar"]);
    expect(anunciar).toHaveBeenCalledWith("«Claude» ya no tiene acceso.");
    expect(screen.getByRole("heading", { level: 2, name: "Apps conectadas" })).toHaveFocus();
  });

  it("revocar la última deja «Ninguna IA conectada»", async () => {
    const { usuario } = montar({ estado: 200, cuerpo: [CHATGPT] });
    await usuario.click(await within(seccion()).findByRole("button", { name: "Revocar «ChatGPT»" }));
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    expect(await within(seccion()).findByText(/Ninguna IA conectada/)).toBeInTheDocument();
  });

  it("ya revocada en otro lado (404): la quita igual", async () => {
    const { usuario } = montar({ estado: 200, cuerpo: [CLAUDE] }, { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No encontrado" } } });
    await usuario.click(await within(seccion()).findByRole("button", { name: "Revocar «Claude»" }));
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    expect(await within(seccion()).findByText(/Ninguna IA conectada/)).toBeInTheDocument();
  });

  it("si revocar falla, la fila se queda y lo dice", async () => {
    const { usuario } = montar({ estado: 200, cuerpo: [CLAUDE] }, "red");
    await usuario.click(await within(seccion()).findByRole("button", { name: "Revocar «Claude»" }));
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    expect(await within(seccion()).findByRole("alert")).toHaveTextContent("No se pudo conectar con el servidor");
    expect(within(seccion()).getByText("Claude")).toBeInTheDocument();
  });
});

describe("Mi cuenta con apps conectadas", () => {
  it("la sección aparece en Mi cuenta, con su salto", async () => {
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO },
      "GET /api/hoy": HOY_VACIO,
      "GET /api/conexiones": { estado: 200, cuerpo: [CLAUDE] },
    });
    renderizarApp("/cuenta");
    expect(await within(await screen.findByRole("region", { name: "Apps conectadas" })).findByText("Claude")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Apps conectadas" })).toHaveAttribute("href", "#apps");
  });

  it("en el modo restringido no aparece ni se pide", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, totp_requerido: true, totp_activo: false } } });
    renderizarApp("/cuenta");
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    expect(screen.queryByRole("region", { name: "Apps conectadas" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === "/api/conexiones")).toBe(false);
  });
});
