import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BLOQUEADA, type Manejador, simularApi, validacion, YO } from "../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../pruebas/aplicacion";

const DEBE_CAMBIAR = { ...YO, debe_cambiar_contrasena: true };
const ACTUAL = "temporal-ABCD-1234";

async function enCambiar(cambio: Manejador | Manejador[], extra: Record<string, Manejador> = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: DEBE_CAMBIAR },
    "POST /api/yo/contrasena": cambio,
    ...extra,
  });
  const { usuario } = renderizarApp("/cambiar-contrasena");
  await screen.findByRole("heading", { name: "Cambiar contraseña" });
  const llenar = async (actual: string, nueva: string, confirmar = nueva) => {
    if (actual) await usuario.type(screen.getByLabelText("Contraseña actual"), actual);
    if (nueva) await usuario.type(screen.getByLabelText("Nueva contraseña"), nueva);
    if (confirmar) await usuario.type(screen.getByLabelText("Confirmar nueva contraseña"), confirmar);
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
  };
  const posts = () => api.llamadas.filter((l) => l.ruta === "/api/yo/contrasena");
  return { usuario, llenar, posts, llamadas: api.llamadas };
}

describe("CambiarContrasena", () => {
  it("tiene los tres campos etiquetados, con su autocompletado y el mínimo indicado", async () => {
    await enCambiar({ estado: 200, cuerpo: YO });
    expect(screen.getByLabelText("Contraseña actual")).toHaveAttribute("autocomplete", "current-password");
    const nueva = screen.getByLabelText("Nueva contraseña");
    expect(nueva).toHaveAttribute("autocomplete", "new-password");
    expect(nueva).toHaveAttribute("type", "password");
    expect(nueva).toHaveAccessibleDescription(/12 caracteres/);
    expect(screen.getByLabelText("Confirmar nueva contraseña")).toHaveAttribute("autocomplete", "new-password");
  });

  it("avisa sin llamar a la API si la nueva tiene menos de 12 caracteres", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    await llenar(ACTUAL, "corta12345");
    const nueva = screen.getByLabelText("Nueva contraseña");
    expect(screen.getByRole("alert")).toHaveTextContent("La contraseña debe tener al menos 12 caracteres");
    expect(nueva).toHaveAttribute("aria-invalid", "true");
    expect(nueva).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("avisa sin llamar a la API si la confirmación no coincide", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    await llenar(ACTUAL, "una contraseña larga", "otra contraseña larga");
    const confirmar = screen.getByLabelText("Confirmar nueva contraseña");
    expect(screen.getByRole("alert")).toHaveTextContent("Las contraseñas no coinciden");
    expect(confirmar).toHaveAttribute("aria-invalid", "true");
    expect(confirmar).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("avisa sin llamar a la API si la nueva es igual a la actual", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    await llenar(ACTUAL, ACTUAL);
    expect(screen.getByRole("alert")).toHaveTextContent("La nueva contraseña debe ser distinta de la actual");
    expect(screen.getByLabelText("Nueva contraseña")).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("con todo vacío avisa en el primer campo y lo enfoca", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    await llenar("", "", "");
    expect(screen.getByLabelText("Contraseña actual")).toHaveAccessibleDescription("Escribe tu contraseña actual.");
    expect(screen.getByLabelText("Contraseña actual")).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("12 caracteres con acentos es válido (cuenta caracteres, no bytes)", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    expect([..."contraseñaaa"].length).toBe(12);
    await llenar(ACTUAL, "contraseñaaa");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(posts()[0].cuerpo).toStrictEqual({ actual: ACTUAL, nueva: "contraseñaaa" });
  });

  it.each([
    ["actual", "La contraseña actual no es correcta", "Contraseña actual"],
    ["nueva", "La contraseña no puede tener más de 256 caracteres", "Nueva contraseña"],
  ])("un 422 de %s pone el mensaje junto a ese campo y lo enfoca", async (campo, mensaje, etiqueta) => {
    const { llenar } = await enCambiar(validacion(mensaje, campo));
    await llenar(ACTUAL, "una contraseña nueva y larga");
    expect(await screen.findByRole("alert")).toHaveTextContent(mensaje);
    const control = screen.getByLabelText(etiqueta);
    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(control).toHaveAccessibleDescription(expect.stringContaining(mensaje));
    expect(control).toHaveFocus();
  });

  it("ante 423 avisa que la cuenta está bloqueada", async () => {
    const { llenar } = await enCambiar(BLOQUEADA);
    await llenar(ACTUAL, "una contraseña nueva y larga");
    expect(await screen.findByRole("alert")).toHaveTextContent("La cuenta está bloqueada temporalmente");
  });

  it("con éxito actualiza la sesión con el cuerpo devuelto y navega a Hoy", async () => {
    const { llenar, llamadas } = await enCambiar({ estado: 200, cuerpo: YO });
    await llenar(ACTUAL, "una contraseña nueva y larga");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
    // No vuelve a preguntar por la sesión: usa el cuerpo de la respuesta.
    expect(llamadas.filter((l) => l.ruta === "/api/yo")).toHaveLength(1);
  });

  it("con éxito y TOTP obligatorio pendiente navega a Mi cuenta", async () => {
    const yo = { ...YO, rol: "admin", totp_requerido: true, totp_activo: false };
    const { llenar } = await enCambiar({ estado: 200, cuerpo: yo });
    await llenar(ACTUAL, "una contraseña nueva y larga");
    expect(await screen.findByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
  });

  it("corregir un campo borra su error; el aviso general se borra al cambiar cualquiera", async () => {
    const { usuario, llenar } = await enCambiar([BLOQUEADA]);
    await llenar("", "corta", "");
    const nueva = screen.getByLabelText("Nueva contraseña");
    await usuario.type(nueva, " y ya es larga");
    expect(nueva).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Contraseña actual")).toHaveAttribute("aria-invalid", "true");

    await usuario.type(screen.getByLabelText("Contraseña actual"), ACTUAL);
    await usuario.type(screen.getByLabelText("Confirmar nueva contraseña"), "corta y ya es larga");
    await usuario.click(screen.getByRole("button", { name: "Guardar contraseña" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("bloqueada");
    await usuario.type(screen.getByLabelText("Confirmar nueva contraseña"), "!");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("tiene un campo de usuario oculto para el gestor de contraseñas, que no se envía ni se alcanza", async () => {
    const { llenar, posts } = await enCambiar({ estado: 200, cuerpo: YO });
    // Oculto a propósito: no tiene rol ni etiqueta accesibles, así que se busca por atributo.
    const usuarioOculto = document.querySelector<HTMLInputElement>('input[autocomplete="username"]');
    expect(usuarioOculto).not.toBeNull();
    expect(usuarioOculto).toHaveValue(DEBE_CAMBIAR.correo);
    expect(usuarioOculto).toHaveAttribute("readonly");
    expect(usuarioOculto).not.toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await llenar(ACTUAL, "una contraseña nueva y larga");
    await esperarHoy();
    expect(posts()[0].cuerpo).toStrictEqual({ actual: ACTUAL, nueva: "una contraseña nueva y larga" });
  });

  it("Cerrar sesión vuelve a Entrar", async () => {
    const { usuario } = await enCambiar({ estado: 200, cuerpo: YO }, { "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } } });
    await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
  });
});
