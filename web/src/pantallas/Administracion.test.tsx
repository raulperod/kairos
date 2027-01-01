import { act, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSesion } from "../sesion/ProveedorSesion";
import type { Cuenta, NuevaCuenta } from "../api/administracion";
import { HOY_VACIO } from "../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion } from "../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { CORREO_REPETIDO, cuenta, CUENTA_ADMIN, SIN_PERMISO, SOPORTE, VENTAS, YO_ADMIN } from "../pruebas/cuentas";

const ANA = cuenta();
const LUIS = cuenta({ id: 8, nombre: "Luis Ruiz", correo: "luis.ruiz@ejemplo.mx", rol: "jefe", equipo_id: SOPORTE.id, totp_activo: true, bloqueado: true });
const TEMPORAL = "ABCDEFGHJKLMNPQR";

async function enAdministracion(rutas: Record<string, Manejador | Manejador[]> = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/equipos": { estado: 200, cuerpo: [SOPORTE, VENTAS] },
    "GET /api/usuarios": { estado: 200, cuerpo: [ANA, LUIS, CUENTA_ADMIN] },
    "GET /api/respaldo": { estado: 200, cuerpo: { ultimo: null } },
    "GET /api/administracion/festivos": { estado: 200, cuerpo: { festivos: [], propuestos: [] } },
    "GET /api/administracion/avisos/estado": { estado: 200, cuerpo: { activos: true, ultima_pasada_en: null, alerta: null, dias: [] } },
    ...rutas,
  });
  const app = renderizarApp("/administracion", <Fuera />);
  await screen.findByRole("heading", { level: 1, name: "Administración" });
  const de = (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);
  return { ...api, ...app, de };
}

/** Cerrar la sesión sin pasar por la pantalla (con un cuadro modal abierto, el resto es inerte). */
const fuera: { salir?: () => Promise<void> } = {};
function Fuera() {
  fuera.salir = useSesion().salir;
  return null;
}

const equipos = () => screen.getByRole("region", { name: "Equipos" });
const cuentas = () => screen.getByRole("region", { name: "Cuentas" });
const filaCuenta = (nombre: string) => within(cuentas()).getByRole("listitem", { name: new RegExp(`^${nombre}`) });
/** Los grupos de cuentas (cada uno con su subtítulo), en orden. */
const grupos = () => within(cuentas()).getAllByRole("region");
const grupo = (nombre: string) => within(cuentas()).getByRole("region", { name: nombre });
/** Los nombres de las cuentas de un grupo, en orden. */
const nombresDe = (g: HTMLElement) => Array.from(g.querySelectorAll(".cuenta-fila__nombre")).map((n) => n.firstChild?.textContent);
/** La línea de aviso de una sección. */
const aviso = (seccion: HTMLElement) => within(seccion).getAllByRole("status")[0];

async function editar(usuario: Awaited<ReturnType<typeof enAdministracion>>["usuario"], c: Pick<Cuenta, "nombre">) {
  const seccion = await screen.findByRole("region", { name: "Cuentas" });
  await usuario.click(await within(seccion).findByRole("button", { name: `Editar la cuenta de ${c.nombre}` }));
  return screen.getByRole("form", { name: `Editar la cuenta de ${c.nombre}` });
}

describe("Administración", () => {
  describe("carga", () => {
    it("pide equipos y cuentas y los muestra: las cuentas en grupos con subtítulo, «Administración» primero y luego cada equipo por nombre", async () => {
      const { de } = await enAdministracion();
      expect(await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas")).toBeInTheDocument();
      expect(within(equipos()).getAllByRole("listitem").map((li) => li.querySelector(".lista__nombre")?.textContent)).toEqual(["Soporte", "Ventas"]);
      expect(grupos().map((g) => within(g).getByRole("heading", { level: 3 }).textContent)).toEqual(["Administración", "Soporte", "Ventas"]);
      expect(nombresDe(grupo("Administración"))).toEqual(["Raúl Pérez"]);
      expect(nombresDe(grupo("Soporte"))).toEqual(["Luis Ruiz"]);
      expect(nombresDe(grupo("Ventas"))).toEqual(["Ana López"]);
      // El equipo lo dice el grupo: el papel va solo.
      expect(within(filaCuenta("Ana López")).getByText("Miembro")).toBeInTheDocument();
      expect(within(filaCuenta("Luis Ruiz")).getByText("Jefe de equipo")).toBeInTheDocument();
      expect(within(filaCuenta("Raúl Pérez")).getByText("Administrador")).toBeInTheDocument();
      expect(within(filaCuenta("Ana López")).getByText(ANA.correo)).toBeInTheDocument();
      expect(de("GET /api/equipos")).toHaveLength(1);
      expect(de("GET /api/usuarios")).toHaveLength(1);
    });

    it("solo se etiqueta lo que está fuera de lo normal, con texto; la propia cuenta dice «(tú)»", async () => {
      const normal = cuenta({ id: 9, nombre: "Beto Normal", correo: "beto@ejemplo.mx", totp_activo: true });
      const inactivaYBloqueada = cuenta({ id: 10, nombre: "Carla Fuera", correo: "carla@ejemplo.mx", activo: false, bloqueado: true, totp_activo: true });
      await enAdministracion({
        "GET /api/usuarios": { estado: 200, cuerpo: [cuenta({ debe_cambiar_contrasena: true }), normal, inactivaYBloqueada, CUENTA_ADMIN] },
      });
      await within(await screen.findByRole("region", { name: "Cuentas" })).findByRole("listitem", { name: /^Beto Normal/ });
      // Una cuenta normal (activa, con verificación, sin pendientes) no lleva etiquetas.
      expect(within(filaCuenta("Beto Normal")).queryByRole("list", { name: "Estado" })).not.toBeInTheDocument();
      expect(within(filaCuenta("Raúl Pérez")).queryByRole("list", { name: "Estado" })).not.toBeInTheDocument();
      expect(within(cuentas()).queryByText("Activa")).not.toBeInTheDocument();
      expect(within(cuentas()).queryByText("Verificación en dos pasos")).not.toBeInTheDocument();
      const estadosDe = (nombre: string) => within(within(filaCuenta(nombre)).getByRole("list", { name: "Estado" })).getAllByRole("listitem").map((li) => li.textContent);
      expect(estadosDe("Carla Fuera")).toEqual(["Inactiva", "Bloqueada"]);
      expect(estadosDe("Ana López")).toEqual(["Debe cambiar contraseña", "Sin verificación en dos pasos"]);
      expect(within(filaCuenta("Raúl Pérez")).getByText("(tú)")).toBeInTheDocument();
      expect(within(filaCuenta("Ana López")).queryByText("(tú)")).not.toBeInTheDocument();
    });

    it("la propia cuenta sin equipo sale en el grupo «Administración» con «(tú)»", async () => {
      await enAdministracion();
      await within(await screen.findByRole("region", { name: "Cuentas" })).findByRole("listitem", { name: /^Raúl Pérez/ });
      const propia = within(grupo("Administración")).getByRole("listitem", { name: /^Raúl Pérez/ });
      expect(within(propia).getByText("(tú)")).toBeInTheDocument();
    });

    it("arriba están los saltos «Cuentas · Equipos · Ausencias · Categorías · Festivos · Respaldo · Avisos» y, aparte, el enlace a la Bitácora", async () => {
      await enAdministracion();
      await screen.findByRole("region", { name: "Cuentas" });
      const indice = screen.getByRole("navigation", { name: "En esta página" });
      expect(within(indice).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Cuentas", "#cuentas"],
        ["Equipos", "#equipos"],
        ["Ausencias", "#ausencias"],
        ["Categorías", "#categorias"],
        ["Festivos", "#festivos"],
        ["Respaldo", "#respaldo"],
        ["Avisos", "#avisos"],
      ]);
      // Cada salto lleva a su sección.
      expect(cuentas()).toHaveAttribute("id", "cuentas");
      expect(equipos()).toHaveAttribute("id", "equipos");
      expect(screen.getByRole("region", { name: "Categorías" })).toHaveAttribute("id", "categorias");
      expect(screen.getByRole("region", { name: "Ausencias" })).toHaveAttribute("id", "ausencias");
      expect(screen.getByRole("region", { name: "Respaldo" })).toHaveAttribute("id", "respaldo");
      expect(screen.getByRole("region", { name: "Avisos" })).toHaveAttribute("id", "avisos");
      // La Bitácora es otra página: va junto a los saltos, fuera del índice.
      const bitacora = screen.getByRole("link", { name: "Bitácora" });
      expect(bitacora).toHaveAttribute("href", "/administracion/bitacora");
      expect(indice).not.toContainElement(bitacora);
      // Las cuentas van primero, luego los equipos, las ausencias, las categorías, los festivos, el respaldo y los avisos.
      const secciones = screen.getAllByRole("region").filter((r) => r.classList.contains("admin__seccion")).map((r) => r.id);
      expect(secciones).toEqual(["cuentas", "equipos", "ausencias", "categorias", "festivos", "respaldo", "avisos"]);
    });

    it("sin equipos lo dice", async () => {
      await enAdministracion({ "GET /api/equipos": { estado: 200, cuerpo: [] } });
      expect(await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Aún no hay equipos.")).toBeInTheDocument();
    });

    it("mientras carga lo anuncia; si falla, «Reintentar» repite las peticiones", async () => {
      const lenta = diferida<Simulada>();
      const { usuario, de } = await enAdministracion({ "GET /api/equipos": [() => lenta.promesa, { estado: 200, cuerpo: [VENTAS] }] });
      expect(screen.getByRole("status")).toHaveTextContent("Cargando equipos y cuentas…");
      lenta.resolver("red");
      expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar la administración.");
      await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas")).toBeInTheDocument();
      expect(de("GET /api/equipos")).toHaveLength(2);
    });

    it("un 403 al cargar tras el que sigue siendo administradora (o la recarga falla) muestra el error con «Reintentar»", async () => {
      const { usuario, de } = await enAdministracion({
        "GET /api/yo": [{ estado: 200, cuerpo: YO_ADMIN }, { estado: 200, cuerpo: YO_ADMIN }, "red"],
        "GET /api/equipos": [SIN_PERMISO, SIN_PERMISO],
      });
      const alerta = await screen.findByRole("alert");
      expect(alerta).toHaveTextContent("No se pudo cargar la administración.");
      expect(alerta).toHaveTextContent("No tienes permiso para hacer esto");
      expect(alerta).not.toHaveTextContent("Revisa tu conexión");
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(screen.queryByText("Cargando equipos y cuentas…")).not.toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(3));
      expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo cargar la administración.");
    });

    it("un 403 (dejó de ser administrador) recarga la sesión y lo saca a Hoy", async () => {
      const { de } = await enAdministracion({
        "GET /api/yo": [{ estado: 200, cuerpo: YO_ADMIN }, { estado: 200, cuerpo: { ...YO_ADMIN, rol: "miembro", equipo_id: 3 } }],
        "GET /api/equipos": SIN_PERMISO,
      });
      expect(await esperarHoy()).toBeInTheDocument();
      expect(rutaActual()).toBe("/");
      expect(de("GET /api/yo")).toHaveLength(2);
    });
  });

  describe("equipos", () => {
    it("alta con {nombre}: aparece en la lista en orden y se anuncia", async () => {
      const nuevo = { id: 9, nombre: "Almacén", creado_en: "2026-11-11T12:00:00Z" };
      const { usuario, de } = await enAdministracion({ "POST /api/equipos": { estado: 201, cuerpo: nuevo } });
      await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas");
      await usuario.type(within(equipos()).getByLabelText("Nombre del equipo nuevo"), "Almacén");
      await usuario.click(within(equipos()).getByRole("button", { name: "Agregar equipo" }));
      expect(await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Almacén")).toBeInTheDocument();
      expect(de("POST /api/equipos")[0].cuerpo).toStrictEqual({ nombre: "Almacén" });
      expect(within(equipos()).getByLabelText("Nombre del equipo nuevo")).toHaveValue("");
      expect(aviso(equipos())).toHaveTextContent("Equipo «Almacén» creado");
      expect(within(equipos()).getAllByRole("listitem").map((li) => li.querySelector(".lista__nombre")?.textContent)).toEqual(["Almacén", "Soporte", "Ventas"]);
    });

    it("el nombre del equipo se envía recortado en el alta y en el cambio de nombre", async () => {
      const { usuario, de } = await enAdministracion({
        "POST /api/equipos": { estado: 201, cuerpo: { id: 9, nombre: "Almacén", creado_en: "2026-11-11T12:00:00Z" } },
        "PATCH /api/equipos/3": { estado: 200, cuerpo: { ...VENTAS, nombre: "Ventas norte" } },
      });
      await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas");
      await usuario.type(within(equipos()).getByLabelText("Nombre del equipo nuevo"), "  Almacén  ");
      await usuario.click(within(equipos()).getByRole("button", { name: "Agregar equipo" }));
      await vi.waitFor(() => expect(de("POST /api/equipos")).toHaveLength(1));
      expect(de("POST /api/equipos")[0].cuerpo).toStrictEqual({ nombre: "Almacén" });
      await usuario.click(await within(equipos()).findByRole("button", { name: "Cambiar nombre de Ventas" }));
      const campo = within(equipos()).getByLabelText("Nuevo nombre para Ventas");
      await usuario.clear(campo);
      await usuario.type(campo, " Ventas norte ");
      await usuario.click(within(equipos()).getByRole("button", { name: "Guardar nombre" }));
      await vi.waitFor(() => expect(de("PATCH /api/equipos/3")).toHaveLength(1));
      expect(de("PATCH /api/equipos/3")[0].cuerpo).toStrictEqual({ nombre: "Ventas norte" });
    });

    it("con un nombre cambiado, abrir otro equipo pregunta antes; Escape cierra el cambio", async () => {
      const { usuario } = await enAdministracion();
      await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas");
      await usuario.click(within(equipos()).getByRole("button", { name: "Cambiar nombre de Ventas" }));
      await usuario.type(within(equipos()).getByLabelText("Nuevo nombre para Ventas"), " norte");
      await usuario.click(within(equipos()).getByRole("button", { name: "Cambiar nombre de Soporte" }));
      const cuadro = await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" });
      await usuario.click(within(cuadro).getByRole("button", { name: "Seguir aquí" }));
      expect(within(equipos()).getByLabelText("Nuevo nombre para Ventas")).toHaveValue("Ventas norte");
      // Escape y «Cancelar» también preguntan: con algo escrito no se cierra solo.
      within(equipos()).getByLabelText("Nuevo nombre para Ventas").focus();
      await usuario.keyboard("{Escape}");
      await usuario.click(within(await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Seguir aquí" }));
      expect(within(equipos()).getByLabelText("Nuevo nombre para Ventas")).toHaveValue("Ventas norte");
      await usuario.click(within(equipos()).getByRole("button", { name: "Cancelar" }));
      await usuario.click(within(await screen.findByRole("alertdialog", { name: "¿Salir sin guardar?" })).getByRole("button", { name: "Salir sin guardar" }));
      expect(within(equipos()).queryByLabelText("Nuevo nombre para Ventas")).not.toBeInTheDocument();
    });

    it("un 422 del alta va junto al campo", async () => {
      const { usuario } = await enAdministracion({ "POST /api/equipos": validacion("El nombre es obligatorio", "nombre") });
      await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas");
      await usuario.click(within(equipos()).getByRole("button", { name: "Agregar equipo" }));
      const campo = within(equipos()).getByLabelText("Nombre del equipo nuevo");
      await vi.waitFor(() => expect(campo).toHaveAccessibleDescription(expect.stringContaining("El nombre es obligatorio")));
      expect(campo).toHaveFocus();
    });

    it("cambiar el nombre envía {nombre} con PATCH y la lista (y las cuentas) lo reflejan", async () => {
      const { usuario, de } = await enAdministracion({ "PATCH /api/equipos/3": { estado: 200, cuerpo: { ...VENTAS, nombre: "Ventas norte" } } });
      await usuario.click(await within(await screen.findByRole("region", { name: "Equipos" })).findByRole("button", { name: "Cambiar nombre de Ventas" }));
      const campo = within(equipos()).getByLabelText("Nuevo nombre para Ventas");
      expect(campo).toHaveValue("Ventas");
      await usuario.clear(campo);
      await usuario.type(campo, "Ventas norte");
      await usuario.click(within(equipos()).getByRole("button", { name: "Guardar nombre" }));
      expect(await within(await screen.findByRole("region", { name: "Equipos" })).findByText("Ventas norte")).toBeInTheDocument();
      expect(de("PATCH /api/equipos/3")[0].cuerpo).toStrictEqual({ nombre: "Ventas norte" });
      expect(within(grupo("Ventas norte")).getByRole("listitem", { name: /^Ana López/ })).toBeInTheDocument();
      expect(within(equipos()).getByRole("button", { name: "Cambiar nombre de Ventas norte" })).toHaveFocus();
    });

    it("un 422 del cambio de nombre va junto a su campo", async () => {
      const { usuario } = await enAdministracion({ "PATCH /api/equipos/3": validacion("El nombre no puede tener más de 120 caracteres", "nombre") });
      await usuario.click(await within(await screen.findByRole("region", { name: "Equipos" })).findByRole("button", { name: "Cambiar nombre de Ventas" }));
      await usuario.type(within(equipos()).getByLabelText("Nuevo nombre para Ventas"), "x");
      await usuario.click(within(equipos()).getByRole("button", { name: "Guardar nombre" }));
      const campo = within(equipos()).getByLabelText("Nuevo nombre para Ventas");
      await vi.waitFor(() => expect(campo).toHaveAttribute("aria-invalid", "true"));
      expect(campo).toHaveAccessibleDescription(expect.stringContaining("El nombre no puede tener más de 120 caracteres"));
    });
  });

  describe("alta de cuenta", () => {
    async function abrirAlta(rutas: Record<string, Manejador | Manejador[]> = {}) {
      const montada = await enAdministracion(rutas);
      await within(await screen.findByRole("region", { name: "Cuentas" })).findByText("Ana López");
      await montada.usuario.click(within(cuentas()).getByRole("button", { name: "Nueva cuenta" }));
      const formulario = screen.getByRole("form", { name: "Nueva cuenta" });
      const llenar = async (nombre: string, correo: string, rol: string, equipo?: string) => {
        await montada.usuario.type(within(formulario).getByLabelText("Nombre"), nombre);
        await montada.usuario.type(within(formulario).getByLabelText("Correo"), correo);
        await montada.usuario.selectOptions(within(formulario).getByLabelText("Papel"), rol);
        if (equipo) await montada.usuario.selectOptions(within(formulario).getByLabelText("Equipo"), equipo);
        await montada.usuario.click(within(formulario).getByRole("button", { name: "Crear cuenta" }));
      };
      return { ...montada, formulario, llenar };
    }

    const creada = (parcial: Partial<Cuenta>) => ({ estado: 201, cuerpo: { ...cuenta({ id: 20, debe_cambiar_contrasena: true, ...parcial }), contrasena_temporal: TEMPORAL } });

    it.each([
      ["Jefe de equipo", "jefe"],
      ["Miembro", "miembro"],
    ])("para %s el equipo es obligatorio (aviso local, sin llamar a la API)", async (rol) => {
      const { llenar, formulario, de } = await abrirAlta({});
      await llenar("Eva Soto", "eva.soto@ejemplo.mx", rol);
      const equipo = within(formulario).getByLabelText("Equipo");
      expect(equipo).toHaveAccessibleDescription(expect.stringContaining("El equipo es obligatorio para este papel"));
      expect(equipo).toHaveFocus();
      expect(de("POST /api/usuarios")).toHaveLength(0);
    });

    it.each<[string, string | undefined, NuevaCuenta]>([
      ["Jefe de equipo", "Soporte", { nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx", rol: "jefe", equipo_id: 4 }],
      ["Miembro", "Ventas", { nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx", rol: "miembro", equipo_id: 3 }],
      ["Administrador", "Ventas", { nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx", rol: "admin", equipo_id: 3 }],
      ["Administrador", undefined, { nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx", rol: "admin" }],
    ])("%s con equipo %s envía el cuerpo exacto", async (rol, equipo, cuerpo) => {
      const { llenar, de } = await abrirAlta({
        "POST /api/usuarios": creada({ nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx", rol: cuerpo.rol, equipo_id: cuerpo.equipo_id ?? null }),
      });
      await llenar("Eva Soto", "eva.soto@ejemplo.mx", rol, equipo);
      await screen.findByRole("heading", { name: "Contraseña temporal de Eva Soto" });
      expect(de("POST /api/usuarios")[0].cuerpo).toStrictEqual(cuerpo);
    });

    it("la temporal se muestra una vez; la cuenta nueva aparece; «Ya la copié» la borra", async () => {
      const { llenar, usuario } = await abrirAlta({
        "POST /api/usuarios": creada({ nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx" }),
      });
      const guardar = vi.spyOn(Storage.prototype, "setItem");
      await llenar("Eva Soto", "eva.soto@ejemplo.mx", "Miembro", "Ventas");
      const titulo = await screen.findByRole("heading", { name: "Contraseña temporal de Eva Soto" });
      expect(titulo).toHaveFocus();
      expect(screen.getByText(TEMPORAL)).toBeInTheDocument();
      expect(screen.getByText("Entrégasela a la persona por un medio seguro. Deberá cambiarla al entrar.")).toBeInTheDocument();
      expect(screen.getByText(/No se volverá a mostrar/)).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Nueva cuenta", hidden: true })).not.toBeInTheDocument();
      await usuario.keyboard("{Escape}");
      expect(screen.getByText(TEMPORAL)).toBeInTheDocument();
      const escribir = vi.spyOn(navigator.clipboard, "writeText");
      await usuario.click(screen.getByRole("button", { name: "Copiar contraseña" }));
      expect(escribir).toHaveBeenCalledWith(TEMPORAL);
      await usuario.click(screen.getByRole("button", { name: "Ya la copié" }));
      expect(screen.queryByText(TEMPORAL)).not.toBeInTheDocument();
      expect(guardar.mock.calls.flat().join(" ")).not.toContain(TEMPORAL);
      expect(within(filaCuenta("Eva Soto")).getByText("Debe cambiar contraseña")).toBeInTheDocument();
      // La región de la pantalla queda bajo el fondo inerte mientras el cuadro está abierto.
      expect(aviso(cuentas())).toHaveTextContent("Cuenta de Eva Soto creada");
    });

    it("la temporal desaparece del documento al cerrar sesión", async () => {
      const { llenar } = await abrirAlta({ "POST /api/usuarios": creada({ nombre: "Eva Soto", correo: "eva.soto@ejemplo.mx" }) });
      await llenar("Eva Soto", "eva.soto@ejemplo.mx", "Miembro", "Ventas");
      await screen.findByText(TEMPORAL);
      await act(async () => fuera.salir?.());
      expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain(TEMPORAL);
    });

    it("un 409 de correo repetido se muestra junto al campo de correo", async () => {
      const { llenar, formulario } = await abrirAlta({ "POST /api/usuarios": CORREO_REPETIDO });
      await llenar("Eva Soto", "ana.lopez@ejemplo.mx", "Miembro", "Ventas");
      const correo = within(formulario).getByLabelText("Correo");
      await vi.waitFor(() => expect(correo).toHaveAttribute("aria-invalid", "true"));
      expect(correo).toHaveAccessibleDescription(expect.stringContaining("Ya existe una cuenta con ese correo"));
      expect(correo).toHaveFocus();
    });

    it("un 422 del servidor va junto a su campo", async () => {
      const { llenar, formulario } = await abrirAlta({ "POST /api/usuarios": validacion("El correo no es válido", "correo") });
      await llenar("Eva Soto", "eva", "Miembro", "Ventas");
      await vi.waitFor(() => expect(within(formulario).getByLabelText("Correo")).toHaveAccessibleDescription(expect.stringContaining("El correo no es válido")));
    });
  });

  describe("edición de cuenta", () => {
    it("cambiar solo el nombre envía {nombre} y la fila se actualiza con la respuesta", async () => {
      const { usuario, de } = await enAdministracion({ "PATCH /api/usuarios/7": { estado: 200, cuerpo: { ...ANA, nombre: "Ana María López" } } });
      const formulario = await editar(usuario, ANA);
      expect(within(formulario).getByText(ANA.correo)).toBeInTheDocument();
      expect(within(formulario).queryByLabelText("Correo")).not.toBeInTheDocument();
      const nombre = within(formulario).getByLabelText("Nombre");
      await usuario.clear(nombre);
      await usuario.type(nombre, "Ana María López");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      expect(await within(await screen.findByRole("region", { name: "Cuentas" })).findByRole("listitem", { name: /^Ana María López/ })).toBeInTheDocument();
      expect(de("PATCH /api/usuarios/7")[0].cuerpo).toStrictEqual({ nombre: "Ana María López" });
      expect(aviso(cuentas())).toHaveTextContent("Cuenta de Ana María López actualizada");
    });

    it("quitar el equipo a un administrador envía {equipo_id: null}", async () => {
      const eva = cuenta({ id: 9, nombre: "Eva Soto", correo: "eva@ejemplo.mx", rol: "admin", equipo_id: 3 });
      const { usuario, de } = await enAdministracion({
        "GET /api/usuarios": { estado: 200, cuerpo: [ANA, eva, CUENTA_ADMIN] },
        "PATCH /api/usuarios/9": { estado: 200, cuerpo: { ...eva, equipo_id: null } },
      });
      const formulario = await editar(usuario, eva);
      await usuario.selectOptions(within(formulario).getByLabelText("Equipo"), "Sin equipo");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(de("PATCH /api/usuarios/9")).toHaveLength(1));
      expect(de("PATCH /api/usuarios/9")[0].cuerpo).toStrictEqual({ equipo_id: null });
      expect(await within(filaCuenta("Eva Soto")).findByText("Administrador")).toBeInTheDocument();
    });

    it.each([
      ["conservando el equipo", undefined, { rol: "admin" }],
      ["quitándole el equipo", "Sin equipo", { rol: "admin", equipo_id: null }],
    ])("de Miembro a Administrador %s envía %j", async (_caso, equipo, cuerpo) => {
      const { usuario, de } = await enAdministracion({ "PATCH /api/usuarios/7": { estado: 200, cuerpo: { ...ANA, ...cuerpo } } });
      const formulario = await editar(usuario, ANA);
      await usuario.selectOptions(within(formulario).getByLabelText("Papel"), "Administrador");
      if (equipo) await usuario.selectOptions(within(formulario).getByLabelText("Equipo"), equipo);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(de("PATCH /api/usuarios/7")).toHaveLength(1));
      expect(de("PATCH /api/usuarios/7")[0].cuerpo).toStrictEqual(cuerpo);
    });

    it("cambiar el nombre de la propia cuenta recarga la sesión: la barra muestra el nombre nuevo", async () => {
      const { usuario, de } = await enAdministracion({
        "GET /api/yo": [{ estado: 200, cuerpo: YO_ADMIN }, { estado: 200, cuerpo: { ...YO_ADMIN, nombre: "Raúl Pérez Soto" } }],
        "PATCH /api/usuarios/1": { estado: 200, cuerpo: { ...CUENTA_ADMIN, nombre: "Raúl Pérez Soto" } },
      });
      const formulario = await editar(usuario, CUENTA_ADMIN);
      const nombre = within(formulario).getByLabelText("Nombre");
      await usuario.clear(nombre);
      await usuario.type(nombre, "Raúl Pérez Soto");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      expect(de("PATCH /api/usuarios/1")[0].cuerpo).toStrictEqual({ nombre: "Raúl Pérez Soto" });
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(await screen.findByText("Raúl Pérez Soto", { selector: ".app__usuario span" })).toBeInTheDocument();
    });

    it("cambiar rol y equipo envía solo esos dos", async () => {
      const { usuario, de } = await enAdministracion({ "PATCH /api/usuarios/7": { estado: 200, cuerpo: { ...ANA, rol: "jefe", equipo_id: 4 } } });
      const formulario = await editar(usuario, ANA);
      await usuario.selectOptions(within(formulario).getByLabelText("Papel"), "Jefe de equipo");
      await usuario.selectOptions(within(formulario).getByLabelText("Equipo"), "Soporte");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(de("PATCH /api/usuarios/7")).toHaveLength(1));
      expect(de("PATCH /api/usuarios/7")[0].cuerpo).toStrictEqual({ rol: "jefe", equipo_id: 4 });
      await vi.waitFor(() => expect(within(grupo("Soporte")).getByRole("button", { name: "Editar la cuenta de Ana López" })).toHaveFocus());
    });

    it("editar una cuenta de un grupo abre el formulario en su fila; al cancelar el foco vuelve a «Editar»", async () => {
      const { usuario } = await enAdministracion();
      const formulario = await editar(usuario, LUIS);
      const fila = within(grupo("Soporte")).getByRole("listitem", { name: /^Luis Ruiz/ });
      expect(fila).toContainElement(formulario);
      expect(within(fila).queryByRole("button", { name: "Editar la cuenta de Luis Ruiz" })).not.toBeInTheDocument();
      await usuario.click(within(formulario).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("form", { name: "Editar la cuenta de Luis Ruiz" })).not.toBeInTheDocument();
      expect(within(grupo("Soporte")).getByRole("button", { name: "Editar la cuenta de Luis Ruiz" })).toHaveFocus();
    });

    it("sin cambios no hay petición y el formulario se cierra", async () => {
      const { usuario, de } = await enAdministracion();
      const formulario = await editar(usuario, ANA);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      expect(screen.queryByRole("form", { name: "Editar la cuenta de Ana López" })).not.toBeInTheDocument();
      expect(de("PATCH /api/usuarios/7")).toHaveLength(0);
    });

    it("un 422 del PATCH va junto a su campo", async () => {
      const { usuario } = await enAdministracion({ "PATCH /api/usuarios/7": validacion("El equipo no existe", "equipo_id") });
      const formulario = await editar(usuario, ANA);
      await usuario.selectOptions(within(formulario).getByLabelText("Equipo"), "Soporte");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      await vi.waitFor(() => expect(within(formulario).getByLabelText("Equipo")).toHaveAccessibleDescription(expect.stringContaining("El equipo no existe")));
    });

    it("desactivar la cuenta pide confirmación: cancelar no envía nada; confirmar envía {activo: false}", async () => {
      const { usuario, de } = await enAdministracion({ "PATCH /api/usuarios/7": { estado: 200, cuerpo: { ...ANA, activo: false } } });
      const formulario = await editar(usuario, ANA);
      await usuario.click(within(formulario).getByLabelText("Cuenta activa"));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      const dialogo = screen.getByRole("alertdialog", { name: "¿Desactivar la cuenta de Ana López?" });
      expect(dialogo).toHaveAccessibleDescription("Se cerrarán sus sesiones, se desconectarán sus apps de IA y no podrá entrar hasta que la reactives.");
      await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
      expect(de("PATCH /api/usuarios/7")).toHaveLength(0);
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar cambios" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desactivar cuenta" }));
      expect(await within(filaCuenta("Ana López")).findByText("Inactiva")).toBeInTheDocument();
      expect(de("PATCH /api/usuarios/7")[0].cuerpo).toStrictEqual({ activo: false });
    });

    it("sobre la propia cuenta no hay rol, ni «activa», ni «Restablecer contraseña» ni desactivar TOTP", async () => {
      const { usuario } = await enAdministracion();
      const formulario = await editar(usuario, CUENTA_ADMIN);
      expect(within(formulario).getByLabelText("Nombre")).toBeInTheDocument();
      expect(within(formulario).getByLabelText("Equipo")).toBeInTheDocument();
      expect(within(formulario).queryByLabelText("Papel")).not.toBeInTheDocument();
      expect(within(formulario).queryByLabelText("Cuenta activa")).not.toBeInTheDocument();
      expect(within(formulario).queryByRole("button", { name: "Restablecer contraseña" })).not.toBeInTheDocument();
      expect(within(formulario).queryByRole("button", { name: "Desactivar verificación en dos pasos" })).not.toBeInTheDocument();
    });

    it("«Desactivar verificación en dos pasos» solo se ofrece si la cuenta la tiene activa", async () => {
      const { usuario } = await enAdministracion();
      expect(within(await editar(usuario, ANA)).queryByRole("button", { name: "Desactivar verificación en dos pasos" })).not.toBeInTheDocument();
      await usuario.click(within(screen.getByRole("form", { name: "Editar la cuenta de Ana López" })).getByRole("button", { name: "Cancelar" }));
      expect(within(await editar(usuario, LUIS)).getByRole("button", { name: "Desactivar verificación en dos pasos" })).toBeInTheDocument();
    });
  });

  describe("restablecer acceso", () => {
    it("contraseña: confirma, envía {que: «contrasena»} y muestra la temporal una vez", async () => {
      const { usuario, de } = await enAdministracion({ "POST /api/usuarios/8/restablecer": { estado: 200, cuerpo: { contrasena_temporal: TEMPORAL } } });
      const formulario = await editar(usuario, LUIS);
      const boton = within(formulario).getByRole("button", { name: "Restablecer contraseña" });
      await usuario.click(boton);
      const dialogo = screen.getByRole("alertdialog", { name: "¿Restablecer la contraseña de Luis Ruiz?" });
      expect(dialogo).toHaveAttribute("aria-modal", "true");
      expect(dialogo).toHaveAccessibleDescription("Se cerrarán sus sesiones, se desconectarán sus apps de IA y deberá entrar con una contraseña temporal.");
      expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
      await usuario.click(within(dialogo).getByRole("button", { name: "Restablecer contraseña" }));
      expect(await screen.findByRole("heading", { name: "Contraseña temporal de Luis Ruiz" })).toBeInTheDocument();
      expect(screen.getByText(TEMPORAL)).toBeInTheDocument();
      expect(de("POST /api/usuarios/8/restablecer")[0].cuerpo).toStrictEqual({ que: "contrasena" });
      await usuario.click(screen.getByRole("button", { name: "Ya la copié" }));
      expect(screen.queryByText(TEMPORAL)).not.toBeInTheDocument();
      expect(within(filaCuenta("Luis Ruiz")).getByText("Debe cambiar contraseña")).toBeInTheDocument();
      expect(within(filaCuenta("Luis Ruiz")).queryByText("Bloqueada")).not.toBeInTheDocument();
    });

    it("TOTP: cancelar no envía nada; confirmar envía {que: «totp»} y la fila lo refleja", async () => {
      const { usuario, de } = await enAdministracion({ "POST /api/usuarios/8/restablecer": { estado: 200, cuerpo: { ok: true } } });
      const formulario = await editar(usuario, LUIS);
      const boton = within(formulario).getByRole("button", { name: "Desactivar verificación en dos pasos" });
      await usuario.click(boton);
      const dialogo = screen.getByRole("alertdialog", { name: "¿Desactivar la verificación en dos pasos de Luis Ruiz?" });
      await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(boton).toHaveFocus();
      expect(de("POST /api/usuarios/8/restablecer")).toHaveLength(0);
      await usuario.click(boton);
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Desactivar verificación" }));
      await vi.waitFor(() => expect(within(filaCuenta("Luis Ruiz")).getByText("Sin verificación en dos pasos")).toBeInTheDocument());
      expect(de("POST /api/usuarios/8/restablecer")[0].cuerpo).toStrictEqual({ que: "totp" });
      expect(aviso(cuentas())).toHaveTextContent("Se desactivó la verificación en dos pasos de Luis Ruiz");
    });

    it("el diálogo atrapa el foco, Escape cancela y el foco vuelve al botón que lo abrió", async () => {
      const { usuario, de } = await enAdministracion();
      const formulario = await editar(usuario, LUIS);
      const boton = within(formulario).getByRole("button", { name: "Restablecer contraseña" });
      await usuario.click(boton);
      const dialogo = screen.getByRole("alertdialog");
      const cancelar = within(dialogo).getByRole("button", { name: "Cancelar" });
      const confirmarBoton = within(dialogo).getByRole("button", { name: "Restablecer contraseña" });
      expect(cancelar).toHaveFocus();
      await usuario.tab();
      expect(confirmarBoton).toHaveFocus();
      await usuario.tab();
      expect(cancelar).toHaveFocus();
      await usuario.tab({ shift: true });
      expect(confirmarBoton).toHaveFocus();
      await usuario.keyboard("{Escape}");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(boton).toHaveFocus();
      expect(de("POST /api/usuarios/8/restablecer")).toHaveLength(0);
    });

    it("un 403 en una operación tras el que sigue siendo administradora muestra el error del servidor", async () => {
      const { usuario, de } = await enAdministracion({ "POST /api/usuarios/8/restablecer": SIN_PERMISO });
      const formulario = await editar(usuario, LUIS);
      await usuario.click(within(formulario).getByRole("button", { name: "Restablecer contraseña" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restablecer contraseña" }));
      expect(await screen.findByText("No tienes permiso para hacer esto")).toBeInTheDocument();
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(rutaActual()).toBe("/administracion");
    });

    it("un 403 en una operación recarga la sesión: si ya es miembro, va a Hoy", async () => {
      const { usuario, de } = await enAdministracion({
        "GET /api/yo": [{ estado: 200, cuerpo: YO_ADMIN }, { estado: 200, cuerpo: { ...YO_ADMIN, rol: "miembro", equipo_id: 3 } }],
        "POST /api/usuarios/8/restablecer": SIN_PERMISO,
      });
      const formulario = await editar(usuario, LUIS);
      await usuario.click(within(formulario).getByRole("button", { name: "Restablecer contraseña" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restablecer contraseña" }));
      expect(await esperarHoy()).toBeInTheDocument();
      expect(de("GET /api/yo")).toHaveLength(2);
    });

    it("un 403 en una operación recarga la sesión: si ya es jefe, se queda con las categorías de su equipo", async () => {
      const { usuario, de } = await enAdministracion({
        "GET /api/yo": [{ estado: 200, cuerpo: YO_ADMIN }, { estado: 200, cuerpo: { ...YO_ADMIN, rol: "jefe", equipo_id: 3, equipo_nombre: "Ventas" } }],
        "GET /api/categorias?equipo=3": { estado: 200, cuerpo: [] },
        "POST /api/usuarios/8/restablecer": SIN_PERMISO,
      });
      const formulario = await editar(usuario, LUIS);
      await usuario.click(within(formulario).getByRole("button", { name: "Restablecer contraseña" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Restablecer contraseña" }));
      expect(await screen.findByRole("region", { name: "Categorías de Ventas" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Cuentas" })).not.toBeInTheDocument();
      expect(rutaActual()).toBe("/administracion");
      expect(de("GET /api/yo")).toHaveLength(2);
    });
  });
});
