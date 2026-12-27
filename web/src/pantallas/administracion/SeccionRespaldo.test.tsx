import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fechaDeHoy } from "../../api/actividades";
import { HOY_VACIO } from "../../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { HOY_DE_HOY, EQUIPO_JEFE } from "../../pruebas/ausencias";
import { YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";

const navegador = vi.hoisted(() => ({ guardarArchivo: vi.fn() }));
vi.mock("../../navegador", async (original) => ({ ...(await original<typeof import("../../navegador")>()), guardarArchivo: navegador.guardarArchivo }));

const NOMBRE = "kairos-respaldo-2026-12-24.sql";
const ARCHIVO: Simulada = {
  estado: 200,
  texto: "PRAGMA defer_foreign_keys=TRUE;\n",
  tipo: "application/sql; charset=utf-8",
  encabezados: { "Content-Disposition": `attachment; filename="${NOMBRE}"`, "X-Respaldo-Bytes": "1258291", "X-Respaldo-Filas": "4318" },
};

async function comoAdmin(rutas: Record<string, Manejador | Manejador[]> = {}, yo: Yo = YO_ADMIN, ruta = "/administracion") {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: yo },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/equipos": { estado: 200, cuerpo: [] },
    "GET /api/usuarios": { estado: 200, cuerpo: [] },
    "GET /api/respaldo": { estado: 200, cuerpo: { ultimo: null } },
    "GET /api/administracion/avisos/estado": { estado: 200, cuerpo: { activos: false, ultima_pasada_en: null, alerta: null, dias: [] } },
    ...rutas,
  });
  const app = renderizarApp(ruta);
  const seccion = await screen.findByRole("region", { name: "Respaldo" });
  return { ...api, ...app, seccion, posts: () => api.llamadas.filter((l) => l.metodo === "POST" && l.ruta === "/api/respaldo") };
}

const contrasena = (s: HTMLElement) => within(s).getByLabelText("Tu contraseña");
const codigo = (s: HTMLElement) => within(s).getByLabelText("Código de verificación");
const boton = (s: HTMLElement) => within(s).getByRole("button", { name: "Descargar respaldo" });

describe("Administración > Respaldo", () => {
  beforeEach(() => navegador.guardarArchivo.mockReset());

  it("respaldo_pide_contrasena_y_codigo: con la verificación activa, los dos campos; sin ella, solo la contraseña", async () => {
    const { seccion, unmount } = await comoAdmin();
    expect(seccion).toHaveAttribute("id", "respaldo");
    expect(within(seccion).getByText("Una copia completa de la base para guardarla fuera de Cloudflare o llevarla a otra plataforma.")).toBeInTheDocument();
    expect(within(seccion).getByText("Trae los pendientes y los datos de acceso de todas las cuentas. Guárdalo como guardarías una contraseña y no lo compartas.")).toBeInTheDocument();
    expect(contrasena(seccion)).toHaveAttribute("type", "password");
    expect(contrasena(seccion)).toHaveAttribute("autocomplete", "current-password");
    expect(codigo(seccion)).toHaveAttribute("autocomplete", "one-time-code");
    expect(boton(seccion)).toBeEnabled();
    unmount();

    const sinTotp = await comoAdmin({}, { ...YO_ADMIN, totp_activo: false });
    expect(contrasena(sinTotp.seccion)).toBeInTheDocument();
    expect(within(sinTotp.seccion).queryByLabelText("Código de verificación")).not.toBeInTheDocument();
  });

  it("respaldo_baja_el_archivo_y_muestra_listo: manda la contraseña y el código, guarda el archivo y borra el formulario", async () => {
    const { seccion, usuario, posts } = await comoAdmin({ "POST /api/respaldo": ARCHIVO });
    await usuario.type(contrasena(seccion), "correcta");
    await usuario.type(codigo(seccion), "123456");
    await usuario.click(boton(seccion));

    await waitFor(() => expect(navegador.guardarArchivo).toHaveBeenCalledTimes(1));
    const [blob, nombre] = navegador.guardarArchivo.mock.calls[0];
    expect(nombre).toBe(NOMBRE);
    expect(await (blob as Blob).text()).toBe("PRAGMA defer_foreign_keys=TRUE;\n");
    expect(posts().map((l) => l.cuerpo)).toEqual([{ contrasena: "correcta", codigo_totp: "123456" }]);

    expect(await within(seccion).findByText("Listo: 1.2 MB, 4 318 filas")).toBeInTheDocument();
    expect(within(seccion).getByRole("status")).toHaveTextContent("Listo: 1.2 MB, 4 318 filas");
    // Ni la contraseña ni el código se quedan en el formulario.
    expect(contrasena(seccion)).toHaveValue("");
    expect(codigo(seccion)).toHaveValue("");
    // El último respaldo ya es este.
    expect(within(seccion).getByText(/^Último respaldo: .*, por Raúl Pérez$/)).toBeInTheDocument();
  });

  it("el aviso de «Listo» se quita al volver a escribir la contraseña o el código", async () => {
    const { seccion, usuario } = await comoAdmin({ "POST /api/respaldo": [ARCHIVO, ARCHIVO] });
    for (const campo of [contrasena, codigo]) {
      await usuario.type(contrasena(seccion), "correcta");
      await usuario.type(codigo(seccion), "123456");
      await usuario.click(boton(seccion));
      expect(await within(seccion).findByText("Listo: 1.2 MB, 4 318 filas")).toBeInTheDocument();
      await usuario.type(campo(seccion), "1");
      expect(within(seccion).queryByText(/^Listo/)).not.toBeInTheDocument();
      await usuario.clear(campo(seccion));
    }
  });

  it("respaldo_baja_el_archivo_y_muestra_listo (sin verificación): solo manda la contraseña", async () => {
    const { seccion, usuario, posts } = await comoAdmin({ "POST /api/respaldo": ARCHIVO }, { ...YO_ADMIN, totp_activo: false });
    await usuario.type(contrasena(seccion), "correcta");
    await usuario.click(boton(seccion));
    await waitFor(() => expect(navegador.guardarArchivo).toHaveBeenCalledTimes(1));
    expect(posts().map((l) => l.cuerpo)).toEqual([{ contrasena: "correcta" }]);
  });

  it("respaldo_error_junto_a_su_campo: un 422 en codigo_totp aparece junto al código; un 500, con el mensaje de la API", async () => {
    const mensaje500 = "No se pudo leer la base completa; no se entregó ningún archivo.";
    const { seccion, usuario } = await comoAdmin({
      "POST /api/respaldo": [validacion("El código no es válido", "codigo_totp"), { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: mensaje500 } } }],
    });
    await usuario.type(contrasena(seccion), "correcta");
    await usuario.type(codigo(seccion), "000000");
    await usuario.click(boton(seccion));

    expect(await within(seccion).findByText("El código no es válido")).toBeInTheDocument();
    expect(codigo(seccion)).toHaveAccessibleDescription(/El código no es válido/);
    expect(codigo(seccion)).toHaveAttribute("aria-invalid", "true");
    expect(codigo(seccion)).toHaveFocus();
    expect(contrasena(seccion)).not.toHaveAttribute("aria-invalid");
    expect(navegador.guardarArchivo).not.toHaveBeenCalled();

    await usuario.clear(codigo(seccion));
    await usuario.type(codigo(seccion), "123456");
    await usuario.click(boton(seccion));
    expect(await within(seccion).findByText(mensaje500)).toBeInTheDocument();
    expect(navegador.guardarArchivo).not.toHaveBeenCalled();
    expect(within(seccion).queryByText(/^Listo/)).not.toBeInTheDocument();
  });

  it("un 422 en codigo_totp sin el campo a la vista (la sesión creía la verificación apagada) sale en el aviso", async () => {
    const mensaje = "Ingresa tu código de verificación";
    const { seccion, usuario } = await comoAdmin({ "POST /api/respaldo": validacion(mensaje, "codigo_totp") }, { ...YO_ADMIN, totp_activo: false });
    await usuario.type(contrasena(seccion), "correcta");
    await usuario.click(boton(seccion));

    const aviso = await within(seccion).findByRole("alert");
    expect(aviso).toHaveTextContent(mensaje);
    expect(aviso).toHaveFocus();
    expect(contrasena(seccion)).not.toHaveAttribute("aria-invalid");
    expect(navegador.guardarArchivo).not.toHaveBeenCalled();
  });

  it("sin contraseña no pide nada y lo dice junto al campo", async () => {
    const { seccion, usuario, posts } = await comoAdmin();
    await usuario.click(boton(seccion));
    expect(contrasena(seccion)).toHaveAccessibleDescription(/Escribe tu contraseña/);
    expect(contrasena(seccion)).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("respaldo_no_pide_dos_veces: el doble clic hace una sola petición y el botón queda deshabilitado mientras dura", async () => {
    const respuesta = diferida<Simulada>();
    const { seccion, usuario, posts } = await comoAdmin({ "POST /api/respaldo": () => respuesta.promesa });
    await usuario.type(contrasena(seccion), "correcta");
    await usuario.type(codigo(seccion), "123456");
    const elBoton = boton(seccion);
    await usuario.dblClick(elBoton);
    await waitFor(() => expect(elBoton).toHaveAttribute("aria-disabled", "true"));
    expect(posts()).toHaveLength(1);

    respuesta.resolver(ARCHIVO);
    expect(await within(seccion).findByText("Listo: 1.2 MB, 4 318 filas")).toBeInTheDocument();
    expect(elBoton).not.toHaveAttribute("aria-disabled");
    expect(posts()).toHaveLength(1);
  });

  it("respaldo_muestra_el_ultimo: la fecha corta y quién, o que no hay ninguno", async () => {
    const anio = fechaDeHoy().slice(0, 4);
    const { seccion, unmount } = await comoAdmin({ "GET /api/respaldo": { estado: 200, cuerpo: { ultimo: { fecha: `${anio}-12-02`, por_nombre: "Raúl" } } } });
    expect(await within(seccion).findByText("Último respaldo: 2 dic, por Raúl")).toBeInTheDocument();
    unmount();

    const nunca = await comoAdmin();
    expect(await within(nunca.seccion).findByText("Todavía no se ha bajado ningún respaldo.")).toBeInTheDocument();
  });

  it("con #respaldo (el enlace de Hoy) el foco va al título de la sección", async () => {
    const { seccion } = await comoAdmin({}, YO_ADMIN, "/administracion#respaldo");
    await waitFor(() => expect(within(seccion).getByRole("heading", { level: 2, name: "Respaldo" })).toHaveFocus());
  });

  it("jefe_no_ve_la_seccion: ni la sección ni la petición", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_DE_HOY,
      "GET /api/personas": EQUIPO_JEFE,
      "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] },
      "GET /api/ausencias?equipo=1": { estado: 200, cuerpo: [] },
    });
    renderizarApp("/administracion");
    await screen.findByRole("region", { name: "Ausencias" });
    expect(screen.queryByRole("region", { name: "Respaldo" })).not.toBeInTheDocument();
    expect(llamadas.some((l) => l.ruta === "/api/respaldo")).toBe(false);
  });
});
