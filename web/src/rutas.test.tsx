import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { pedir } from "./api/cliente";
import { diferida, NO_AUTENTICADO, simularApi, type Simulada, YO } from "./pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "./pruebas/aplicacion";
import { CODIGOS, URI_TOTP } from "./pruebas/cuentas";

const DEBE_CAMBIAR = { ...YO, debe_cambiar_contrasena: true };
const TOTP_PENDIENTE = { ...YO, rol: "admin" as const, totp_requerido: true, totp_activo: false };

describe("navegación", () => {
  it("mientras pregunta por la sesión muestra un indicador de carga", async () => {
    const respuesta = diferida<Simulada>();
    simularApi({ "GET /api/yo": () => respuesta.promesa });
    renderizarApp("/");
    expect(screen.getByRole("status")).toHaveTextContent("Cargando");
    respuesta.resolver(NO_AUTENTICADO);
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
  });

  it.each(["/", "/cuenta", "/cambiar-contrasena", "/no/existe"])("sin sesión, %s lleva a Entrar", async (ruta) => {
    simularApi({ "GET /api/yo": NO_AUTENTICADO });
    renderizarApp(ruta);
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/entrar");
  });

  it("tras entrar vuelve a la ruta de la aplicación que se pidió", async () => {
    simularApi({ "GET /api/yo": NO_AUTENTICADO, "POST /api/sesion": { estado: 200, cuerpo: YO } });
    const { usuario } = renderizarApp("/cuenta");
    await usuario.type(await screen.findByLabelText("Correo"), YO.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/cuenta");
  });

  it("/cuenta#avisos sin sesión (el enlace de los correos): tras entrar llega al ancla", async () => {
    simularApi({
      "GET /api/yo": NO_AUTENTICADO,
      "POST /api/sesion": { estado: 200, cuerpo: YO },
      "GET /api/yo/avisos": {
        estado: 200,
        cuerpo: {
          resumen_activo: true,
          resumen_hora: "07:30",
          previo_activo: false,
          previo_minutos: 15,
          asignacion_activo: true,
          semanal_equipo_activo: false,
          semanal_disponible: false,
          correo: YO.correo,
          resumen_push: false,
          asignacion_push: false,
          previo_push: false,
          semanal_push: false,
          vapid_publica: null,
          equipos_con_notificaciones: 0,
        },
      },
    });
    const { usuario } = renderizarApp("/cuenta#avisos");
    await usuario.type(await screen.findByLabelText("Correo"), YO.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    await screen.findByRole("switch", { name: "Resumen del día, Correo" }, { timeout: 5000 });
    expect(rutaActual()).toBe("/cuenta");
    const titulo = screen.getByRole("heading", { level: 2, name: "Avisos" });
    expect(titulo.closest("section")).toHaveAttribute("id", "avisos");
    expect(titulo).toHaveFocus();
  });

  it("tras entrar desde /entrar (o una ruta desconocida) va a Hoy", async () => {
    simularApi({ "GET /api/yo": NO_AUTENTICADO, "POST /api/sesion": { estado: 200, cuerpo: YO } });
    const { usuario } = renderizarApp("/no/existe");
    await usuario.type(await screen.findByLabelText("Correo"), YO.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
  });

  it.each(["/", "/cuenta", "/entrar", "/otra"])(
    "con debe_cambiar_contrasena, %s lleva a CambiarContrasena",
    async (ruta) => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: DEBE_CAMBIAR } });
      renderizarApp(ruta);
      expect(await screen.findByRole("heading", { name: "Cambiar contraseña" })).toBeInTheDocument();
      expect(rutaActual()).toBe("/cambiar-contrasena");
    },
  );

  it.each(["/", "/cambiar-contrasena", "/otra"])("con TOTP obligatorio sin activar, %s lleva a Mi cuenta", async (ruta) => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: TOTP_PENDIENTE } });
    renderizarApp(ruta);
    expect(await screen.findByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/cuenta");
  });

  it("debe_cambiar_contrasena va antes que el TOTP pendiente", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...TOTP_PENDIENTE, debe_cambiar_contrasena: true } } });
    renderizarApp("/cuenta");
    expect(await screen.findByRole("heading", { name: "Cambiar contraseña" })).toBeInTheDocument();
  });

  it.each([
    ["/", "/", "Hoy"],
    ["/cuenta", "/cuenta", "Mi cuenta"],
    ["/entrar", "/", "Hoy"],
    ["/cambiar-contrasena", "/", "Hoy"],
    ["/administracion", "/", "Hoy"],
  ])("con sesión completa, %s queda en %s", async (ruta, destino, titulo) => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp(ruta);
    if (titulo === "Hoy") expect(await esperarHoy()).toBeInTheDocument();
    else expect(await screen.findByRole("heading", { name: titulo })).toBeInTheDocument();
    expect(rutaActual()).toBe(destino);
  });

  it("tras cerrar sesión en /cuenta no se recuerda esa ruta: quien entra va a la que le toca", async () => {
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO },
      "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } },
      "POST /api/sesion": { estado: 200, cuerpo: { ...YO, id: 8, correo: "otra@ejemplo.mx" } },
    });
    const { usuario } = renderizarApp("/cuenta");
    // En /cuenta hay dos: el de la barra (escritorio) y el de la cuenta (celular).
    await usuario.click((await screen.findAllByRole("button", { name: "Cerrar sesión" }))[0]);
    await usuario.type(await screen.findByLabelText("Correo"), "otra@ejemplo.mx");
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
  });

  it("si la sesión caduca a mitad de uso (401), al volver a entrar regresa a la ruta en que estaba", async () => {
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO },
      "GET /api/hoy": NO_AUTENTICADO,
      "POST /api/sesion": { estado: 200, cuerpo: YO },
    });
    const { usuario } = renderizarApp("/cuenta");
    await screen.findByRole("heading", { name: "Mi cuenta" });
    await act(() => pedir("GET", "/api/hoy").catch(() => undefined));
    await usuario.type(await screen.findByLabelText("Correo"), YO.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    expect(await screen.findByRole("heading", { name: "Mi cuenta" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/cuenta");
  });

  it("un administrador entra a /administracion", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol: "admin" } }, "GET /api/equipos": { estado: 200, cuerpo: [] }, "GET /api/usuarios": { estado: 200, cuerpo: [] } });
    renderizarApp("/administracion");
    expect(await screen.findByRole("heading", { level: 1, name: "Administración" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/administracion");
  });

  it("un miembro que abre /administracion va a Hoy sin pedir nada de administración", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp("/administracion");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
    expect(llamadas.some((l) => l.ruta.startsWith("/api/equipos") || l.ruta.startsWith("/api/usuarios"))).toBe(false);
  });

  it("un jefe entra a /administracion: ve las categorías de su equipo, sin Equipos ni Cuentas ni pedirlos", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol: "jefe" } }, "GET /api/personas": { estado: 200, cuerpo: [] }, "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] } });
    renderizarApp("/administracion");
    expect(await screen.findByRole("heading", { level: 1, name: "Administración" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/administracion");
    expect(await screen.findByRole("region", { name: "Categorías de Operaciones" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Equipos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Cuentas" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta.startsWith("/api/equipos") || l.ruta.startsWith("/api/usuarios"))).toBe(false);
  });

  it.each(["miembro", "jefe"] as const)("un %s que abre /administracion/bitacora vuelve a Hoy sin pedir la bitácora", async (rol) => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol } }, "GET /api/personas": { estado: 200, cuerpo: [] } });
    renderizarApp("/administracion/bitacora");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
    expect(llamadas.some((l) => l.ruta.startsWith("/api/auditoria"))).toBe(false);
  });

  it("un administrador abre /administracion/bitacora: encabezado y enlace de vuelta a Administración", async () => {
    // La bitácora se carga con `lazy`: la primera vez, Vite transforma el módulo y sus
    // dependencias, y con toda la suite corriendo eso puede pasar del segundo de `findBy`. Se
    // carga antes, para que la prueba mida la ruta y no la velocidad del transformador.
    await import("./pantallas/administracion/Bitacora");
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: { ...YO, rol: "admin" } } });
    renderizarApp("/administracion/bitacora");
    expect(await screen.findByRole("heading", { level: 1, name: "Bitácora" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Administración" })).toHaveAttribute("href", "/administracion");
    expect(rutaActual()).toBe("/administracion/bitacora");
  });

  it.each(["/seguimiento", "/seguimiento/estadisticas"])("%s abre Seguimiento", async (ruta) => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp(ruta);
    expect(await screen.findByRole("heading", { level: 1, name: "Seguimiento" })).toBeInTheDocument();
    expect(rutaActual()).toBe(ruta);
  });

  it("/calendario abre el calendario en la vista de Día", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    renderizarApp("/calendario");
    expect(await screen.findByRole("navigation", { name: "Vista del calendario" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Día", current: "page" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: /^\p{Lu}\p{Ll}+ \d{1,2} de \p{Ll}+ de \d{4}$/u })).toBeInTheDocument();
    expect(rutaActual()).toBe("/calendario");
  });

  it("con TOTP obligatorio sin activar no hay navegación; tras activar y confirmar los códigos lleva a Hoy", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": [{ estado: 200, cuerpo: TOTP_PENDIENTE }, { estado: 200, cuerpo: { ...TOTP_PENDIENTE, totp_activo: true } }],
      "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
    });
    const { usuario } = renderizarApp("/cuenta");
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    expect(screen.queryByRole("navigation", { name: "Principal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Hoy" })).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Activar verificación" }));
    await usuario.type(await screen.findByLabelText("Código de 6 dígitos"), "123456");
    await usuario.type(screen.getByLabelText("Tu contraseña actual"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Confirmar y activar" }));
    await usuario.click(await screen.findByRole("button", { name: "Ya los guardé" }));
    expect(await esperarHoy()).toBeInTheDocument();
    expect(rutaActual()).toBe("/");
    expect(llamadas.filter((l) => l.ruta === "/api/yo")).toHaveLength(2);
  });

  it("cerrar sesión desde Hoy vuelve a Entrar", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } } });
    const { usuario } = renderizarApp("/");
    await usuario.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/entrar");
  });
});
