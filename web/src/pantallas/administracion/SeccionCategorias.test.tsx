import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Categoria } from "../../api/categorias";
import { HOY_VACIO } from "../../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion, YO } from "../../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../../pruebas/aplicacion";
import { SOPORTE, VENTAS, YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";

const NOMBRES_COLOR = ["Azul", "Verde", "Ocre", "Ladrillo", "Ciruela", "Petróleo", "Rosa", "Grafito"];

function categoria(parcial: Partial<Categoria> = {}): Categoria {
  return { id: 11, equipo_id: 1, nombre: "Compras", color: "ocre", ...parcial };
}
const COMPRAS = categoria();
const REPORTES = categoria({ id: 12, nombre: "Reportes", color: "azul" });
const NO_ENCONTRADA: Simulada = { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No se encontró lo que buscas" } } };
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "error_interno", mensaje: "Algo falló" } } };

async function comoJefe(rutas: Record<string, Manejador | Manejador[]> = {}, yo = YO_JEFE) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: yo },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/personas": { estado: 200, cuerpo: [] },
    "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [COMPRAS, REPORTES] },
    ...rutas,
  });
  const app = renderizarApp("/administracion");
  await screen.findByRole("heading", { level: 1, name: "Administración" });
  return { ...api, ...app, de: (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave) };
}

async function comoAdmin(rutas: Record<string, Manejador | Manejador[]> = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/equipos": { estado: 200, cuerpo: [SOPORTE, VENTAS] },
    "GET /api/usuarios": { estado: 200, cuerpo: [] },
    "GET /api/administracion/avisos/estado": { estado: 200, cuerpo: { activos: false, ultima_pasada_en: null, alerta: null, dias: [] } },
    [`GET /api/categorias?equipo=${SOPORTE.id}`]: { estado: 200, cuerpo: [categoria({ id: 21, equipo_id: SOPORTE.id, nombre: "Incidentes", color: "ladrillo" })] },
    [`GET /api/categorias?equipo=${VENTAS.id}`]: { estado: 200, cuerpo: [categoria({ id: 31, equipo_id: VENTAS.id, nombre: "Cotizaciones", color: "verde" })] },
    ...rutas,
  });
  const app = renderizarApp("/administracion");
  await screen.findByRole("heading", { level: 1, name: "Administración" });
  return { ...api, ...app, de: (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave) };
}

const seccionJefe = () => screen.findByRole("region", { name: "Categorías de Operaciones" });
/** La fila de una categoría: la que tiene su botón "Editar la categoría …" (la fila no lleva nombre propio). */
const fila = (seccion: HTMLElement, nombre: string) => within(seccion).getByRole("button", { name: `Editar la categoría ${nombre}` }).closest("li") as HTMLElement;
const botonEditar = (seccion: HTMLElement, nombre: string) => within(seccion).findByRole("button", { name: `Editar la categoría ${nombre}` });

describe("Gestión de categorías", () => {
  describe("acceso", () => {
    it("el miembro no tiene la ruta: va a Hoy sin pedir categorías", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
      renderizarApp("/administracion");
      expect(await esperarHoy()).toBeInTheDocument();
      expect(rutaActual()).toBe("/");
      expect(llamadas.some((l) => l.ruta.startsWith("/api/categorias"))).toBe(false);
    });

    it("el jefe ve solo «Categorías de su equipo», sin Equipos, Cuentas ni selector, y no pide lo que le daría 403", async () => {
      const { llamadas } = await comoJefe();
      const seccion = await seccionJefe();
      expect(await within(seccion).findByText("Compras")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Equipos" })).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Cuentas" })).not.toBeInTheDocument();
      expect(within(seccion).queryByRole("combobox")).not.toBeInTheDocument();
      expect(llamadas.some((l) => l.ruta.startsWith("/api/equipos") || l.ruta.startsWith("/api/usuarios"))).toBe(false);
      expect(llamadas.filter((l) => l.ruta.startsWith("/api/categorias")).map((l) => l.ruta)).toEqual(["/api/categorias?equipo=1"]);
    });

    it("la jefa no tiene saltos ni el enlace a la Bitácora: es una sola sección", async () => {
      await comoJefe();
      await within(await seccionJefe()).findByText("Compras");
      expect(screen.queryByRole("navigation", { name: "En esta página" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Bitácora" })).not.toBeInTheDocument();
    });

    it("un jefe sin equipo ve un aviso y ningún formulario", async () => {
      const { llamadas } = await comoJefe({}, { ...YO_JEFE, equipo_id: null, equipo_nombre: null });
      expect(await screen.findByText(/no tienes un equipo asignado/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Nueva categoría" })).not.toBeInTheDocument();
      expect(llamadas.some((l) => l.ruta.startsWith("/api/categorias"))).toBe(false);
    });
  });

  describe("lista", () => {
    it("muestra cada categoría con su nombre y el nombre de su color, y el contador", async () => {
      await comoJefe();
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      expect(within(fila(seccion, "Compras")).getByText("Ocre")).toBeInTheDocument();
      expect(within(fila(seccion, "Reportes")).getByText("Azul")).toBeInTheDocument();
      // La fila no se resume en un nombre: el lector oye su contenido (nombre, color y botones).
      expect(within(seccion).queryByRole("listitem", { name: "Compras" })).not.toBeInTheDocument();
      expect(fila(seccion, "Compras")).not.toHaveAttribute("aria-label");
      expect(within(seccion).getByText(/2 de 30 categorías/)).toBeInTheDocument();
      expect(within(seccion).getByRole("button", { name: "Editar la categoría Compras" })).toBeInTheDocument();
      expect(within(seccion).getByRole("button", { name: "Eliminar la categoría Reportes" })).toBeInTheDocument();
    });

    it("mientras carga lo dice", async () => {
      const lenta = diferida<Simulada>();
      await comoJefe({ "GET /api/categorias?equipo=1": () => lenta.promesa });
      const seccion = await seccionJefe();
      expect(within(seccion).getByText("Cargando categorías…")).toBeInTheDocument();
      lenta.resolver({ estado: 200, cuerpo: [COMPRAS] });
      expect(await within(seccion).findByText("Compras")).toBeInTheDocument();
    });

    it("un error de carga ofrece «Reintentar»; un equipo sin categorías lo dice", async () => {
      const { usuario, de } = await comoJefe({ "GET /api/categorias?equipo=1": [FALLO, { estado: 200, cuerpo: [] }] });
      const seccion = await seccionJefe();
      expect(await within(seccion).findByText("No se pudieron cargar las categorías.")).toBeInTheDocument();
      await usuario.click(within(seccion).getByRole("button", { name: "Reintentar" }));
      expect(await within(seccion).findByText("Este equipo aún no tiene categorías.")).toBeInTheDocument();
      expect(de("GET /api/categorias?equipo=1")).toHaveLength(2);
    });
  });

  describe("alta", () => {
    it("crear muestra la categoría en la lista, con su color, y la anuncia", async () => {
      const nueva = categoria({ id: 40, nombre: "Almacén", color: "petroleo" });
      const { usuario, de } = await comoJefe({ "POST /api/categorias": { estado: 201, cuerpo: nueva } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const formulario = within(seccion).getByRole("form", { name: "Nueva categoría" });
      await usuario.type(within(formulario).getByLabelText("Nombre"), "  Almacén ");
      await usuario.click(within(formulario).getByRole("radio", { name: "Petróleo" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await botonEditar(seccion, "Almacén")).toBeInTheDocument();
      expect(within(fila(seccion, "Almacén")).getByText("Petróleo")).toBeInTheDocument();
      expect(de("POST /api/categorias")[0].cuerpo).toStrictEqual({ nombre: "Almacén", color: "petroleo" });
      expect(within(seccion).queryByRole("form", { name: "Nueva categoría" })).not.toBeInTheDocument();
      expect(within(seccion).getByText(/3 de 30 categorías/)).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: /^Categorías/ })).getAllByRole("status")[0]).toHaveTextContent("Categoría «Almacén» creada.");
    });

    it("un nombre repetido muestra el 422 en el campo y deja el foco ahí", async () => {
      const { usuario } = await comoJefe({ "POST /api/categorias": validacion("Ya hay una categoría con ese nombre en este equipo", "nombre") });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const formulario = within(seccion).getByRole("form", { name: "Nueva categoría" });
      await usuario.type(within(formulario).getByLabelText("Nombre"), "compras");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      const campo = within(formulario).getByLabelText("Nombre");
      expect(await within(formulario).findByText("Ya hay una categoría con ese nombre en este equipo")).toBeInTheDocument();
      expect(campo).toBeInvalid();
      expect(campo).toHaveFocus();
    });

    it("un 422 en el color se muestra junto a los colores y lleva el foco al color marcado", async () => {
      const { usuario } = await comoJefe({ "POST /api/categorias": validacion("Elige un color de la lista", "color") });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const formulario = within(seccion).getByRole("form", { name: "Nueva categoría" });
      await usuario.type(within(formulario).getByLabelText("Nombre"), "Otra");
      await usuario.click(within(formulario).getByRole("radio", { name: "Ciruela" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await within(formulario).findByText("Elige un color de la lista")).toBeInTheDocument();
      const ciruela = within(formulario).getByRole("radio", { name: "Ciruela" });
      expect(ciruela).toBeChecked();
      expect(ciruela).toHaveFocus();
      expect(within(formulario).getByRole("group", { name: "Color" })).toHaveAccessibleDescription("Elige un color de la lista");
    });

    it("cada color es un radio con su nombre accesible, en un grupo «Color»", async () => {
      const { usuario } = await comoJefe();
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const grupo = within(seccion).getByRole("group", { name: "Color" });
      expect(within(grupo).getAllByRole("radio")).toHaveLength(8);
      for (const nombre of NOMBRES_COLOR) expect(within(grupo).getByRole("radio", { name: nombre })).toBeInTheDocument();
      await usuario.click(within(grupo).getByRole("radio", { name: "Rosa" }));
      expect(within(grupo).getByRole("radio", { name: "Rosa" })).toBeChecked();
      expect(within(grupo).getByRole("radio", { name: "Azul" })).not.toBeChecked();
    });

    it("con 30 categorías el alta se deshabilita y lo explica", async () => {
      const treinta = Array.from({ length: 30 }, (_, i) => categoria({ id: 100 + i, nombre: `Categoría ${String(i + 1).padStart(2, "0")}` }));
      await comoJefe({ "GET /api/categorias?equipo=1": { estado: 200, cuerpo: treinta } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Categoría 01");
      const boton = within(seccion).getByRole("button", { name: "Nueva categoría" });
      expect(boton).toBeDisabled();
      expect(within(seccion).getByText(/30 de 30 categorías/)).toBeInTheDocument();
      expect(boton).toHaveAccessibleDescription(/Elimina una para crear otra/);
    });
  });

  describe("edición", () => {
    it("cambia el nombre y el color; solo se manda lo que cambió", async () => {
      const cambiada = { ...COMPRAS, nombre: "Adquisiciones", color: "rosa" };
      const { usuario, de } = await comoJefe({ "PATCH /api/categorias/11": { estado: 200, cuerpo: cambiada } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Compras" }));
      const formulario = within(seccion).getByRole("form", { name: "Editar la categoría Compras" });
      expect(within(formulario).getByRole("radio", { name: "Ocre" })).toBeChecked();
      const nombre = within(formulario).getByLabelText("Nombre");
      await usuario.clear(nombre);
      await usuario.type(nombre, "Adquisiciones");
      await usuario.click(within(formulario).getByRole("radio", { name: "Rosa" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await botonEditar(seccion, "Adquisiciones")).toBeInTheDocument();
      expect(within(fila(seccion, "Adquisiciones")).getByText("Rosa")).toBeInTheDocument();
      expect(within(seccion).queryByText("Compras")).not.toBeInTheDocument();
      expect(de("PATCH /api/categorias/11")[0].cuerpo).toStrictEqual({ nombre: "Adquisiciones", color: "rosa" });
      expect(within(seccion).getByRole("button", { name: "Editar la categoría Adquisiciones" })).toHaveFocus();
    });

    it("un nombre repetido al editar muestra el 422 en el campo", async () => {
      const { usuario } = await comoJefe({ "PATCH /api/categorias/11": validacion("Ya hay una categoría con ese nombre en este equipo", "nombre") });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Compras" }));
      const formulario = within(seccion).getByRole("form", { name: "Editar la categoría Compras" });
      const nombre = within(formulario).getByLabelText("Nombre");
      await usuario.clear(nombre);
      await usuario.type(nombre, "Reportes");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await within(formulario).findByText("Ya hay una categoría con ese nombre en este equipo")).toBeInTheDocument();
      expect(nombre).toBeInvalid();
    });

    it("si otra persona ya la borró (404), lo anuncia y recarga la lista", async () => {
      const { usuario, de } = await comoJefe({
        "PATCH /api/categorias/11": NO_ENCONTRADA,
        "GET /api/categorias?equipo=1": [{ estado: 200, cuerpo: [COMPRAS, REPORTES] }, { estado: 200, cuerpo: [REPORTES] }],
      });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Compras" }));
      const formulario = within(seccion).getByRole("form", { name: "Editar la categoría Compras" });
      await usuario.click(within(formulario).getByRole("radio", { name: "Verde" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      await waitFor(() => expect(within(seccion).queryByText("Compras")).not.toBeInTheDocument());
      expect(within(screen.getByRole("region", { name: /^Categorías/ })).getAllByRole("status")[0]).toHaveTextContent("Otra persona ya había borrado la categoría «Compras». Se actualizó la lista.");
      expect(de("GET /api/categorias?equipo=1")).toHaveLength(2);
    });

    it("cancelar cierra el formulario sin llamar a la API y devuelve el foco", async () => {
      const { usuario, de } = await comoJefe();
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("form", { name: "Editar la categoría Compras" })).getByRole("button", { name: "Cancelar" }));
      expect(within(seccion).queryByRole("form")).not.toBeInTheDocument();
      expect(within(seccion).getByRole("button", { name: "Editar la categoría Compras" })).toHaveFocus();
      expect(de("PATCH /api/categorias/11")).toHaveLength(0);
    });
  });

  describe("eliminar", () => {
    it("pide confirmación con foco en Cancelar; cancelar no llama a la API y devuelve el foco", async () => {
      const { usuario, de } = await comoJefe();
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      const abrir = within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" });
      await usuario.click(abrir);
      const dialogo = screen.getByRole("alertdialog", { name: "¿Eliminar la categoría Compras?" });
      expect(dialogo).toHaveAccessibleDescription("Las actividades de Operaciones que la usan quedarán sin categoría. No se borra ninguna actividad.");
      expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
      await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(de("DELETE /api/categorias/11")).toHaveLength(0);
      expect(within(seccion).getByText("Compras")).toBeInTheDocument();
      expect(abrir).toHaveFocus();
    });

    it("al confirmar la quita de la lista y lo anuncia", async () => {
      const { usuario, de } = await comoJefe({ "DELETE /api/categorias/11": { estado: 200, cuerpo: { ok: true } } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar categoría" }));
      await waitFor(() => expect(within(seccion).queryByText("Compras")).not.toBeInTheDocument());
      expect(de("DELETE /api/categorias/11")).toHaveLength(1);
      expect(within(seccion).getByText(/1 de 30 categorías/)).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: /^Categorías/ })).getAllByRole("status")[0]).toHaveTextContent("Categoría «Compras» eliminada.");
    });

    it("si falla (500), lo avisa y la deja; el aviso se limpia tras un alta exitosa", async () => {
      const nueva = categoria({ id: 40, nombre: "Almacén", color: "petroleo" });
      const { usuario, de } = await comoJefe({ "DELETE /api/categorias/11": FALLO, "POST /api/categorias": { estado: 201, cuerpo: nueva } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar categoría" }));
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Algo falló");
      expect(within(seccion).getByText("Compras")).toBeInTheDocument();
      expect(de("DELETE /api/categorias/11")).toHaveLength(1);

      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const formulario = within(seccion).getByRole("form", { name: "Nueva categoría" });
      await usuario.type(within(formulario).getByLabelText("Nombre"), "Almacén");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await botonEditar(seccion, "Almacén")).toBeInTheDocument();
      expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("el aviso de un fallo al eliminar se limpia tras una edición exitosa", async () => {
      const { usuario } = await comoJefe({ "DELETE /api/categorias/11": FALLO, "PATCH /api/categorias/12": { estado: 200, cuerpo: { ...REPORTES, color: "verde" } } });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar categoría" }));
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Algo falló");

      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Reportes" }));
      const formulario = within(seccion).getByRole("form", { name: "Editar la categoría Reportes" });
      await usuario.click(within(formulario).getByRole("radio", { name: "Verde" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      await waitFor(() => expect(within(fila(seccion, "Reportes")).getByText("Verde")).toBeInTheDocument());
      expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("el aviso de un fallo al eliminar se limpia al volver a cargar la lista", async () => {
      const { usuario, de } = await comoJefe({
        "DELETE /api/categorias/11": FALLO,
        "PATCH /api/categorias/12": NO_ENCONTRADA,
        "GET /api/categorias?equipo=1": [{ estado: 200, cuerpo: [COMPRAS, REPORTES] }, { estado: 200, cuerpo: [COMPRAS] }],
      });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar categoría" }));
      expect(await within(seccion).findByRole("alert")).toHaveTextContent("Algo falló");

      // Otra persona borró «Reportes»: al editarla responde 404 y la lista se vuelve a pedir.
      await usuario.click(within(seccion).getByRole("button", { name: "Editar la categoría Reportes" }));
      const formulario = within(seccion).getByRole("form", { name: "Editar la categoría Reportes" });
      await usuario.click(within(formulario).getByRole("radio", { name: "Verde" }));
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      await waitFor(() => expect(within(seccion).queryByText("Reportes")).not.toBeInTheDocument());
      expect(de("GET /api/categorias?equipo=1")).toHaveLength(2);
      expect(within(seccion).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("si ya no existe (404), lo anuncia y recarga la lista", async () => {
      const { usuario, de } = await comoJefe({
        "DELETE /api/categorias/11": NO_ENCONTRADA,
        "GET /api/categorias?equipo=1": [{ estado: 200, cuerpo: [COMPRAS, REPORTES] }, { estado: 200, cuerpo: [REPORTES] }],
      });
      const seccion = await seccionJefe();
      await within(seccion).findByText("Compras");
      await usuario.click(within(seccion).getByRole("button", { name: "Eliminar la categoría Compras" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar categoría" }));
      await waitFor(() => expect(within(seccion).queryByText("Compras")).not.toBeInTheDocument());
      expect(within(screen.getByRole("region", { name: /^Categorías/ })).getAllByRole("status")[0]).toHaveTextContent("Otra persona ya había borrado la categoría «Compras». Se actualizó la lista.");
      expect(de("GET /api/categorias?equipo=1")).toHaveLength(2);
    });
  });

  describe("administrador", () => {
    it("ve Equipos, Cuentas y Categorías, con un selector de equipo; cambiar de equipo recarga la lista", async () => {
      const { usuario, de } = await comoAdmin();
      expect(await screen.findByRole("region", { name: "Equipos" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Cuentas" })).toBeInTheDocument();
      const seccion = screen.getByRole("region", { name: "Categorías" });
      expect(await within(seccion).findByText("Incidentes")).toBeInTheDocument();
      const selector = within(seccion).getByLabelText("Equipo");
      expect(selector).toHaveValue(String(SOPORTE.id));
      await usuario.selectOptions(selector, "Ventas");
      expect(await within(seccion).findByText("Cotizaciones")).toBeInTheDocument();
      expect(within(seccion).queryByText("Incidentes")).not.toBeInTheDocument();
      expect(de(`GET /api/categorias?equipo=${VENTAS.id}`)).toHaveLength(1);
    });

    it("arranca en el primer equipo que tiene categorías, sin volver a pedir su lista", async () => {
      const { de } = await comoAdmin({ [`GET /api/categorias?equipo=${SOPORTE.id}`]: { estado: 200, cuerpo: [] } });
      const seccion = await screen.findByRole("region", { name: "Categorías" });
      expect(await within(seccion).findByText("Cotizaciones")).toBeInTheDocument();
      expect(within(seccion).getByLabelText("Equipo")).toHaveValue(String(VENTAS.id));
      expect(within(seccion).getByText(/1 de 30 categorías/)).toBeInTheDocument();
      expect(de(`GET /api/categorias?equipo=${SOPORTE.id}`)).toHaveLength(1);
      expect(de(`GET /api/categorias?equipo=${VENTAS.id}`)).toHaveLength(1);
    });

    it("si ningún equipo tiene categorías, arranca en el primero", async () => {
      await comoAdmin({
        [`GET /api/categorias?equipo=${SOPORTE.id}`]: { estado: 200, cuerpo: [] },
        [`GET /api/categorias?equipo=${VENTAS.id}`]: { estado: 200, cuerpo: [] },
      });
      const seccion = await screen.findByRole("region", { name: "Categorías" });
      expect(await within(seccion).findByText("Este equipo aún no tiene categorías.")).toBeInTheDocument();
      expect(within(seccion).getByLabelText("Equipo")).toHaveValue(String(SOPORTE.id));
    });

    it("si falla la búsqueda del primer equipo con categorías, arranca en el primero y ofrece «Reintentar»", async () => {
      const { usuario } = await comoAdmin({ [`GET /api/categorias?equipo=${SOPORTE.id}`]: [FALLO, FALLO, { estado: 200, cuerpo: [] }] });
      const seccion = await screen.findByRole("region", { name: "Categorías" });
      expect(await within(seccion).findByText("No se pudieron cargar las categorías.")).toBeInTheDocument();
      expect(within(seccion).getByLabelText("Equipo")).toHaveValue(String(SOPORTE.id));
      await usuario.click(within(seccion).getByRole("button", { name: "Reintentar" }));
      expect(await within(seccion).findByText("Este equipo aún no tiene categorías.")).toBeInTheDocument();
    });

    it("al crear indica el equipo elegido", async () => {
      const nueva = categoria({ id: 50, equipo_id: VENTAS.id, nombre: "Metas", color: "azul" });
      const { usuario, de } = await comoAdmin({ "POST /api/categorias": { estado: 201, cuerpo: nueva } });
      const seccion = await screen.findByRole("region", { name: "Categorías" });
      await within(seccion).findByText("Incidentes");
      await usuario.selectOptions(within(seccion).getByLabelText("Equipo"), "Ventas");
      await within(seccion).findByText("Cotizaciones");
      await usuario.click(within(seccion).getByRole("button", { name: "Nueva categoría" }));
      const formulario = within(seccion).getByRole("form", { name: "Nueva categoría" });
      await usuario.type(within(formulario).getByLabelText("Nombre"), "Metas");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar" }));
      expect(await botonEditar(seccion, "Metas")).toBeInTheDocument();
      expect(de("POST /api/categorias")[0].cuerpo).toStrictEqual({ nombre: "Metas", color: "azul", equipo_id: VENTAS.id });
    });

    it("sin equipos invita a crear uno primero", async () => {
      const { llamadas } = await comoAdmin({ "GET /api/equipos": { estado: 200, cuerpo: [] } });
      const seccion = await screen.findByRole("region", { name: "Categorías" });
      expect(within(seccion).getByText(/crea un equipo/i)).toBeInTheDocument();
      expect(within(seccion).queryByRole("button", { name: "Nueva categoría" })).not.toBeInTheDocument();
      expect(llamadas.some((l) => l.ruta.startsWith("/api/categorias"))).toBe(false);
    });
  });
});
