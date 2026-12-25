// Pantalla de consentimiento (`/conectar?solicitud=…`): lo que pide la app y la decisión.
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLOQUEADA, NO_AUTENTICADO, simularApi, type Simulada, validacion, YO } from "../pruebas/api";
import { MENSAJE_SIN_CONEXION } from "../api/cliente";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";
import type { Yo } from "../sesion/ProveedorSesion";

const navegador = vi.hoisted(() => ({ irA: vi.fn(), recargarPagina: vi.fn(), guardarArchivo: vi.fn() }));
vi.mock("../navegador", () => navegador);

const ID = "3f2a9c1e-solicitud";
const RUTA = `/api/conexiones/solicitudes/${ID}`;
const CON_TOTP: Yo = { ...YO, totp_activo: true };
/** Una redirección engañosa (Review Focus 5): se muestra tal cual, completa. */
const ENGANOSA = "https://claude.ai.evil.example/cb";
const FIN = "https://mcp.example.com/autorizar/fin?solicitud=3f2a9c1e-solicitud&ticket=abc";
const AMBOS = ["pendientes:leer", "pendientes:escribir"];

function solicitud(scopes = AMBOS, redirect_uri = ENGANOSA): Simulada {
  return { estado: 200, cuerpo: { cliente_nombre: "Claude", redirect_uri, scopes_pedidos: scopes, expira_en: "2026-12-13T19:10:00Z" } };
}

async function abrir(rutas: Record<string, Simulada | Simulada[] | ((l: { cuerpo: unknown }) => Simulada)> = {}, yo: Yo = CON_TOTP) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: yo },
    [`GET ${RUTA}`]: solicitud(),
    [`POST ${RUTA}`]: { estado: 200, cuerpo: { redirigir_a: FIN } },
    ...rutas,
  });
  const app = renderizarApp(`/conectar?solicitud=${ID}`);
  return { ...api, ...app, decisiones: () => api.llamadas.filter((l) => l.metodo === "POST" && l.ruta === RUTA).map((l) => l.cuerpo) };
}

const codigo = () => screen.getByLabelText("Código de verificación");
const aceptar = () => screen.getByRole("button", { name: "Aceptar" });
const rechazar = () => screen.getByRole("button", { name: "Rechazar" });

beforeEach(() => {
  navegador.irA.mockReset();
});

/** El permiso de lectura: también dice las cifras del equipo para jefes y la administración. */
const LEER_TEXTO =
  "Ver tus actividades y las cifras de cumplimiento de tu equipo (si eres jefe) o de cualquier equipo (si eres administrador)";

describe("Conectar", () => {
  it("muestra el nombre de la app, su redirección completa tal como viene y los permisos en lenguaje claro", async () => {
    await abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Conectar una app" })).toBeInTheDocument();
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    // La URL completa, sin acortar, en un solo nodo.
    expect(screen.getByText(ENGANOSA, { exact: true })).toBeInTheDocument();
    const permisos = screen.getByRole("list", { name: "Podrá" });
    expect(within(permisos).getAllByRole("listitem").map((i) => i.textContent)).toEqual([
      LEER_TEXTO,
      "Crear, editar, completar, reabrir, posponer, omitir y comentar tus actividades",
    ]);
    expect(screen.getByRole("checkbox", { name: "Solo lectura" })).not.toBeChecked();
  });

  it("una redirección muy larga tampoco se acorta", async () => {
    const larga = `https://claude.ai/api/mcp/auth_callback/${"x".repeat(180)}?estado=1`;
    await abrir({ [`GET ${RUTA}`]: solicitud(AMBOS, larga) });
    expect(await screen.findByText(larga, { exact: true })).toBeInTheDocument();
  });

  it("si solo pidió lectura no hay casilla «Solo lectura» ni permiso de escritura", async () => {
    await abrir({ [`GET ${RUTA}`]: solicitud(["pendientes:leer"]) });
    const permisos = await screen.findByRole("list", { name: "Podrá" });
    expect(within(permisos).getAllByRole("listitem").map((i) => i.textContent)).toEqual([LEER_TEXTO]);
    expect(screen.queryByRole("checkbox", { name: "Solo lectura" })).not.toBeInTheDocument();
  });

  it("aceptar con el código vacío lo pide en el campo, sin llamar a la API", async () => {
    const { usuario, decisiones } = await abrir();
    await screen.findByText("Claude");
    await usuario.type(codigo(), "   ");
    await usuario.click(aceptar());
    expect(codigo()).toHaveAccessibleDescription(/Escribe el código/);
    expect(codigo()).toHaveFocus();
    expect(decisiones()).toEqual([]);
  });

  it("dice de qué cuenta se trata y deja cerrar sesión", async () => {
    await abrir();
    await screen.findByText("Claude");
    expect(screen.getByText(YO.correo)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "No soy yo: cerrar sesión" })).toBeEnabled();
  });

  it("aceptar manda el código y lleva el navegador a la redirección (navegación completa)", async () => {
    const { usuario, decisiones } = await abrir();
    await screen.findByText("Claude");
    await usuario.type(codigo(), "123456");
    await usuario.click(aceptar());
    await vi.waitFor(() => expect(navegador.irA).toHaveBeenCalledWith(FIN));
    expect(decisiones()).toEqual([{ decision: "aceptar", solo_lectura: false, codigo: "123456" }]);
  });

  it("«Solo lectura» manda solo_lectura: true y tacha la escritura", async () => {
    const { usuario, decisiones } = await abrir();
    await screen.findByText("Claude");
    await usuario.click(screen.getByRole("checkbox", { name: "Solo lectura" }));
    const escritura = within(screen.getByRole("list", { name: "Podrá" })).getAllByRole("listitem")[1];
    expect(escritura).toHaveTextContent("No se concederá");
    await usuario.type(codigo(), "123456");
    await usuario.click(aceptar());
    await vi.waitFor(() => expect(navegador.irA).toHaveBeenCalledWith(FIN));
    expect(decisiones()).toEqual([{ decision: "aceptar", solo_lectura: true, codigo: "123456" }]);
  });

  it("«Rechazar» no pide código y también lleva a la redirección", async () => {
    const { usuario, decisiones } = await abrir();
    await screen.findByText("Claude");
    await usuario.click(rechazar());
    await vi.waitFor(() => expect(navegador.irA).toHaveBeenCalledWith(FIN));
    expect(decisiones()).toEqual([{ decision: "rechazar" }]);
  });

  it("código incorrecto (422 en codigo): lo dice en el campo, enfoca y no navega", async () => {
    const { usuario } = await abrir({ [`POST ${RUTA}`]: validacion("El código no es correcto", "codigo") });
    await screen.findByText("Claude");
    await usuario.type(codigo(), "000000");
    await usuario.click(aceptar());
    expect(await screen.findByText("El código no es correcto")).toBeInTheDocument();
    expect(codigo()).toHaveAttribute("aria-invalid", "true");
    expect(codigo()).toHaveFocus();
    expect(navegador.irA).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "data:text/html,hola", "/autorizar/fin", "mcp.example.com/fin"])(
    "una redirigir_a que no es http: ni https: (%s) no se sigue: aviso genérico",
    async (destino) => {
      const { usuario } = await abrir({ [`POST ${RUTA}`]: { estado: 200, cuerpo: { redirigir_a: destino } } });
      await screen.findByText("Claude");
      await usuario.click(rechazar());
      expect(await screen.findByRole("alert")).toHaveTextContent(MENSAJE_SIN_CONEXION);
      expect(navegador.irA).not.toHaveBeenCalled();
      // Se puede volver a intentar.
      expect(rechazar()).toBeEnabled();
    },
  );

  it("cuenta bloqueada (423): aviso con el candado y no navega", async () => {
    const { usuario } = await abrir({ [`POST ${RUTA}`]: BLOQUEADA });
    await screen.findByText("Claude");
    await usuario.type(codigo(), "000000");
    await usuario.click(aceptar());
    expect(await screen.findByRole("alert")).toHaveTextContent("La cuenta está bloqueada temporalmente");
    expect(navegador.irA).not.toHaveBeenCalled();
  });

  it("solicitud vencida, decidida o desconocida (404) → mensaje de vencida, sin botones", async () => {
    await abrir({ [`GET ${RUTA}`]: { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No encontrado" } } } });
    expect(await screen.findByText("Esta solicitud venció; vuelve a conectar desde tu IA")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aceptar" })).not.toBeInTheDocument();
  });

  it("si vence mientras decide (404 al decidir) → el mismo mensaje", async () => {
    const { usuario } = await abrir({ [`POST ${RUTA}`]: { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No encontrado" } } } });
    await screen.findByText("Claude");
    await usuario.click(rechazar());
    expect(await screen.findByText("Esta solicitud venció; vuelve a conectar desde tu IA")).toBeInTheDocument();
    expect(navegador.irA).not.toHaveBeenCalled();
  });

  it("sin `solicitud` en la dirección → el mismo mensaje, sin pedir nada", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: CON_TOTP } });
    renderizarApp("/conectar");
    expect(await screen.findByText("Esta solicitud venció; vuelve a conectar desde tu IA")).toBeInTheDocument();
    expect(llamadas.map((l) => l.ruta)).toEqual(["/api/yo"]);
  });

  it("sin verificación en dos pasos: lo explica con enlace a Mi cuenta y no deja aceptar (sí rechazar)", async () => {
    await abrir({}, { ...YO, totp_activo: false });
    await screen.findByText("Claude");
    expect(screen.getByText(/Para conectar una app necesitas la verificación en dos pasos/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mi cuenta" })).toHaveAttribute("href", "/cuenta");
    expect(screen.queryByLabelText("Código de verificación")).not.toBeInTheDocument();
    expect(aceptar()).toBeDisabled();
    expect(rechazar()).toBeEnabled();
  });

  it("sin sesión: tras entrar vuelve a /conectar con su solicitud", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": NO_AUTENTICADO,
      "POST /api/sesion": { estado: 200, cuerpo: CON_TOTP },
      [`GET ${RUTA}`]: solicitud(),
    });
    const { usuario } = renderizarApp(`/conectar?solicitud=${ID}`);
    await usuario.type(await screen.findByLabelText("Correo"), YO.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    expect(rutaActual()).toBe("/conectar");
    expect(llamadas.some((l) => l.ruta === RUTA)).toBe(true);
  });
});

describe("Conectar: «No soy yo»", () => {
  it("quien entra después vuelve a la misma solicitud", async () => {
    const { usuario, llamadas } = await abrir({ "DELETE /api/sesion": { estado: 204 }, "POST /api/sesion": { estado: 200, cuerpo: CON_TOTP } });
    await screen.findByText("Claude");
    await usuario.click(screen.getByRole("button", { name: "No soy yo: cerrar sesión" }));
    await usuario.type(await screen.findByLabelText("Correo"), "otra@ejemplo.mx");
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    expect(rutaActual()).toBe("/conectar");
    expect(llamadas.filter((l) => l.metodo === "GET" && l.ruta === RUTA)).toHaveLength(2);
  });
});
