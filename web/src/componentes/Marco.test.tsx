import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HOY_VACIO } from "../pruebas/actividades";
import { simularApi, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";

function principal() {
  return screen.getByRole("navigation", { name: "Principal" });
}

describe("Marco", () => {
  it("muestra Hoy, Calendario, Seguimiento, Nueva y Cuenta, el nombre y el interruptor de tema; sin Administración para un miembro", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
    renderizarApp("/");
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(within(nav).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/calendario", "/seguimiento", "/nueva", "/cuenta"]);
    expect(within(nav).queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
    expect(screen.getByText("Ana López")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Usar tema/ })).toBeInTheDocument();
  });

  it.each(["admin", "jefe"] as const)("Administración aparece para %s, la última, y apunta a /administracion", async (rol) => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol } }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": { estado: 200, cuerpo: [] } });
    renderizarApp("/");
    await screen.findByRole("navigation", { name: "Principal" });
    expect(within(principal()).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/", "/calendario", "/seguimiento", "/nueva", "/cuenta", "/administracion"]);
    expect(within(principal()).getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/administracion");
  });

  it("«Calendario» lleva a /calendario y queda marcado con aria-current", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("navigation", { name: "Principal" });
    expect(within(principal()).getByRole("link", { name: "Calendario" })).not.toHaveAttribute("aria-current");
    await usuario.click(within(principal()).getByRole("link", { name: "Calendario" }));
    expect(rutaActual()).toBe("/calendario");
    expect(within(principal()).getByRole("link", { name: "Calendario" })).toHaveAttribute("aria-current", "page");
    expect(within(principal()).getByRole("link", { name: "Hoy" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("navigation", { name: "Vista del calendario" })).toBeInTheDocument();
  });

  it("marca el elemento activo con aria-current=page", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("navigation", { name: "Principal" });
    expect(within(principal()).getByRole("link", { name: "Hoy" })).toHaveAttribute("aria-current", "page");
    expect(within(principal()).getByRole("link", { name: "Nueva actividad" })).not.toHaveAttribute("aria-current");

    await usuario.click(within(principal()).getByRole("link", { name: "Nueva actividad" }));
    expect(rutaActual()).toBe("/nueva");
    expect(within(principal()).getByRole("link", { name: "Nueva actividad" })).toHaveAttribute("aria-current", "page");
    expect(within(principal()).getByRole("link", { name: "Hoy" })).not.toHaveAttribute("aria-current");

    await usuario.click(within(principal()).getByRole("link", { name: "Cuenta" }));
    expect(within(principal()).getByRole("link", { name: "Cuenta" })).toHaveAttribute("aria-current", "page");
  });

  it("«Cerrar sesión» vuelve a Entrar", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO, "DELETE /api/sesion": { estado: 204 } });
    const { usuario } = renderizarApp("/");
    await usuario.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/entrar");
  });

  it("en la cuenta (celular) también están el tema y «Cerrar sesión»", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp("/cuenta");
    const cuenta = await screen.findByRole("region", { name: "Tus datos" });
    expect(within(cuenta).getByText(YO.correo)).toBeInTheDocument();
    expect(within(cuenta).getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
    expect(within(cuenta).getByRole("button", { name: /Usar tema/ })).toBeInTheDocument();
  });

  it("«Seguimiento» lleva a /seguimiento, queda marcado también en Estadísticas, y ahí está el selector de alcance", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol: "jefe" } }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": { estado: 200, cuerpo: [] } });
    const { usuario } = renderizarApp("/");
    await screen.findByRole("navigation", { name: "Principal" });
    await usuario.click(within(principal()).getByRole("link", { name: "Seguimiento" }));
    expect(rutaActual()).toBe("/seguimiento");
    expect(await screen.findByRole("heading", { level: 1, name: "Seguimiento" })).toBeInTheDocument();
    expect(within(principal()).getByRole("link", { name: "Seguimiento" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("combobox", { name: "Viendo" })).toBeInTheDocument();
  });

  it("en /seguimiento/estadisticas «Seguimiento» sigue marcado y está el selector de alcance", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol: "admin" } }, "GET /api/personas": { estado: 200, cuerpo: [] }, "GET /api/equipos": { estado: 200, cuerpo: [] } });
    renderizarApp("/seguimiento/estadisticas");
    expect(await screen.findByRole("heading", { level: 1, name: "Seguimiento" })).toBeInTheDocument();
    expect(within(principal()).getByRole("link", { name: "Seguimiento" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByRole("combobox", { name: "Viendo" })).toBeInTheDocument();
  });

  it("un miembro no ve el selector de alcance en Seguimiento", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp("/seguimiento");
    expect(await screen.findByRole("heading", { level: 1, name: "Seguimiento" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Viendo" })).not.toBeInTheDocument();
  });

  // Lo que la barra deja de mostrar en ciertos anchos (por debajo de 336 px "Admin."; entre
  // 768 y 1 280 px el nombre, el tema y "Cerrar sesión") está en Cuenta. Qué se ve en cada ancho
  // lo decide el CSS; aquí se comprueba que Cuenta lo ofrece.
  it.each(["admin", "jefe"] as const)("en la cuenta de %s, «Tus datos» enlaza a Administración", async (rol) => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol } }, "GET /api/personas": { estado: 200, cuerpo: [] } });
    renderizarApp("/cuenta");
    const sesion = await screen.findByRole("region", { name: "Tus datos" });
    expect(within(sesion).getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/administracion");
    expect(within(sesion).getByText(YO.nombre)).toBeInTheDocument();
    expect(within(sesion).getByRole("button", { name: /Usar tema/ })).toBeInTheDocument();
    expect(within(sesion).getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
  });

  it("en la cuenta de un miembro no hay enlace a Administración", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp("/cuenta");
    const sesion = await screen.findByRole("region", { name: "Tus datos" });
    expect(within(sesion).queryByRole("link", { name: "Administración" })).not.toBeInTheDocument();
  });
});
