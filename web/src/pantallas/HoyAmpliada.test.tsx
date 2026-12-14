// "Hoy" de la fase 2: categoría, subtareas, menú de acciones, posponer, omitir, reabrir, filas de
// solo lectura y alcance de equipo.
import { act, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Item } from "../api/actividades";
import { aCargoDe, aCargoDelEquipo, aCargoDeVarias, atrasada, completado, CONFLICTO, item, vistaHoy } from "../pruebas/actividades";
import { diferida, type Llamada, type Simulada, simularApi, validacion, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { PERSONAS_JEFE, YO_JEFE } from "../pruebas/cuentas";

const PUT = (i: Pick<Item, "serie_id" | "fecha_original">) => `PUT /api/series/${i.serie_id}/ocurrencias/${i.fecha_original}`;
const PUT_SUB = (i: Pick<Item, "serie_id" | "fecha_original">, id: number) => `${PUT(i)}/subtareas/${id}`;
const llamadasA = (llamadas: Llamada[], clave: string) => llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);

const inventario = item({
  serie_id: 3,
  titulo: "Actualizar el inventario",
  hora: "10:00",
  categoria: { id: 4, nombre: "Mantenimiento", color: "grafito" },
  subtareas: [
    { id: 31, titulo: "Revisar las laptops", hecha: false },
    { id: 32, titulo: "Revisar las impresoras", hecha: false },
    { id: 33, titulo: "Enviar el inventario", hecha: false },
  ],
});
const permisos = item({ serie_id: 5, titulo: "Revisar los permisos", hora: "12:30", version: 2 });

async function montar(rutas: Parameters<typeof simularApi>[0], yo = YO) {
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, ...rutas });
  const app = renderizarApp("/");
  await screen.findByRole("heading", { level: 1 });
  return { ...api, ...app };
}

/** La fila (li) cuyo título es `titulo`. */
function fila(titulo: string): HTMLElement {
  const li = screen.getByText(titulo, { selector: ".tira__enlace" }).closest("li");
  if (!li) throw new Error("sin fila");
  return li;
}

const region = () => screen.getByRole("status");

/** Abre el menú de acciones de la fila y devuelve el menú. */
async function abrirMenu(usuario: ReturnType<typeof renderizarApp>["usuario"], titulo: string) {
  await usuario.click(within(fila(titulo)).getByRole("button", { name: /^Acciones de «/ }));
  return screen.getByRole("menu");
}

describe("Hoy ampliada", () => {
  it("el nombre de la categoría es texto accesible en la fila", async () => {
    await montar({ "GET /api/hoy": vistaHoy([inventario, permisos]) });
    expect(within(fila("Actualizar el inventario")).getByText("Mantenimiento")).toBeVisible();
    // Sin categoría, ni dato de categoría.
    expect(within(fila("Revisar los permisos")).queryByText("Mantenimiento")).not.toBeInTheDocument();
  });

  describe("subtareas", () => {
    it("marcar una subtarea actualiza «1 de 3» al instante y, con 409, revierte, avisa y recarga", async () => {
      const respuesta = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([inventario]), vistaHoy([{ ...inventario, version: 4 }])],
        [PUT_SUB(inventario, 31)]: () => respuesta.promesa,
      });
      const avance = within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" });
      expect(avance).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("checkbox", { name: "Revisar las laptops" })).not.toBeInTheDocument();
      await usuario.click(avance);
      expect(avance).toHaveAttribute("aria-expanded", "true");
      expect(within(screen.getByRole("list", { name: "Subtareas" })).getAllByRole("checkbox")).toHaveLength(3);

      await usuario.click(screen.getByRole("checkbox", { name: "Revisar las laptops" }));
      expect(screen.getByRole("checkbox", { name: "Revisar las laptops" })).toBeChecked();
      expect(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 1 de 3" })).toBeInTheDocument();
      expect(llamadasA(llamadas, PUT_SUB(inventario, 31))[0].cuerpo).toStrictEqual({ hecha: true, version: 0 });

      await act(async () => respuesta.resolver(CONFLICTO));
      expect(screen.getByRole("checkbox", { name: "Revisar las laptops" })).not.toBeChecked();
      expect(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" })).toBeInTheDocument();
      expect(region()).toHaveTextContent("Alguien más cambió esta actividad. Se actualizó la lista.");
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
    });

    it("con 200 adopta el Item de la respuesta (y su versión)", async () => {
      const marcada: Item = { ...inventario, version: 1, subtareas: inventario.subtareas.map((s) => ({ ...s, hecha: s.id === 32 })) };
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([inventario]),
        [PUT_SUB(inventario, 32)]: { estado: 200, cuerpo: marcada },
        [PUT_SUB(inventario, 33)]: { estado: 200, cuerpo: { ...marcada, version: 2 } },
      });
      await usuario.click(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" }));
      await usuario.click(screen.getByRole("checkbox", { name: "Revisar las impresoras" }));
      await vi.waitFor(() => expect(within(fila("Actualizar el inventario")).queryByText("Guardando…")).not.toBeInTheDocument());
      await usuario.click(screen.getByRole("checkbox", { name: "Enviar el inventario" }));
      expect(llamadasA(llamadas, PUT_SUB(inventario, 33))[0].cuerpo).toStrictEqual({ hecha: true, version: 1 });
    });
  });

  describe("menú de acciones", () => {
    it("se abre con Enter, se recorre con flechas y se cierra con Escape devolviendo el foco", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]) });
      const boton = within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ });
      expect(boton).toHaveAttribute("aria-haspopup", "menu");
      expect(boton).toHaveAttribute("aria-expanded", "false");
      boton.focus();
      await usuario.keyboard("{Enter}");
      const menu = screen.getByRole("menu");
      expect(boton).toHaveAttribute("aria-expanded", "true");
      const opciones = within(menu).getAllByRole("menuitem");
      expect(opciones.map((o) => o.textContent)).toEqual(["Ver detalle", "Comentar", "Posponer…", "Omitir…", "Editar actividad"]);
      expect(opciones[0]).toHaveFocus();
      await usuario.keyboard("{ArrowDown}");
      expect(opciones[1]).toHaveFocus();
      await usuario.keyboard("{ArrowUp}{ArrowUp}");
      expect(opciones[4]).toHaveFocus();
      await usuario.keyboard("{Home}");
      expect(opciones[0]).toHaveFocus();
      await usuario.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(boton).toHaveFocus();
      expect(boton).toHaveAttribute("aria-expanded", "false");
    });

    it("«Ver detalle» y «Editar actividad» llevan a sus rutas; sin puede_editar no hay Editar", async () => {
      const ajena = item({ serie_id: 6, titulo: "Llamar al proveedor", puede_editar: false });
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos, ajena]) });
      let menu = await abrirMenu(usuario, "Revisar los permisos");
      expect(within(menu).getByRole("menuitem", { name: /^Ver detalle/ })).toHaveAttribute("href", "/actividad/5?fecha=2026-11-10");
      expect(within(menu).getByRole("menuitem", { name: "Editar actividad" })).toHaveAttribute("href", "/actividad/5/editar?desde=2026-11-10");
      await usuario.keyboard("{Escape}");
      menu = await abrirMenu(usuario, "Llamar al proveedor");
      expect(within(menu).queryByRole("menuitem", { name: "Editar actividad" })).not.toBeInTheDocument();
    });

    it("«Comentar» abre la caja en la fila y envía la acción comentar", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([permisos]),
        [PUT(permisos)]: { estado: 200, cuerpo: { ...permisos, comentario: "Falta Sistemas", version: 3 } },
      });
      const menu = await abrirMenu(usuario, "Revisar los permisos");
      await usuario.click(within(menu).getByRole("menuitem", { name: "Comentar" }));
      const formulario = within(fila("Revisar los permisos")).getByRole("form", { name: "Comentario" });
      await usuario.type(within(formulario).getByLabelText("Comentario"), "Falta Sistemas");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar comentario" }));
      expect(llamadasA(llamadas, PUT(permisos))[0].cuerpo).toStrictEqual({ accion: "comentar", comentario: "Falta Sistemas", version: 2 });
      expect(await within(fila("Revisar los permisos")).findByText("Falta Sistemas")).toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument();
      // La fila sigue pendiente: el comentario no la completa.
      expect(screen.getByRole("checkbox", { name: /^Revisar los permisos / })).not.toBeChecked();
    });
  });

  describe("posponer", () => {
    it("el botón Posponer está deshabilitado sin motivo; la fecha va a mañana, desde hoy", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]) });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      const fecha = within(cuadro).getByLabelText("Nueva fecha");
      expect(fecha).toHaveValue("2026-11-11");
      expect(fecha).toHaveAttribute("min", "2026-11-10");
      expect(fecha).toHaveAttribute("max", "2027-11-11");
      const boton = within(cuadro).getByRole("button", { name: "Posponer" });
      expect(boton).toBeDisabled();
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "   ");
      expect(boton).toBeDisabled();
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Falta Sistemas");
      expect(boton).toBeEnabled();
      await usuario.click(within(cuadro).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ })).toHaveFocus();
    });

    it("tras el 200 la fila sale de Hoy; el cuerpo lleva fecha, motivo y versión", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([permisos, inventario]),
        [PUT(permisos)]: { estado: 200, cuerpo: { ...permisos, fecha_efectiva: "2026-11-11", pospuesta: true, motivo: "Falta Sistemas", version: 3 } },
      });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "  Falta Sistemas ");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      expect(llamadasA(llamadas, PUT(permisos))[0].cuerpo).toStrictEqual({ accion: "posponer", fecha_nueva: "2026-11-11", motivo: "Falta Sistemas", version: 2 });
      await vi.waitFor(() => expect(screen.queryByText("Revisar los permisos")).not.toBeInTheDocument());
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(region()).toHaveTextContent("Revisar los permisos, 12:30: pospuesta al mié 11 nov.");
      expect(screen.getByText("Actualizar el inventario")).toBeInTheDocument();
    });

    it("con 422 muestra el error en el campo de fecha y el cuadro sigue abierto", async () => {
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([permisos]),
        [PUT(permisos)]: validacion("La nueva fecha no puede ser la misma", "fecha_nueva"),
      });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Falta Sistemas");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      const fecha = within(cuadro).getByLabelText("Nueva fecha");
      await vi.waitFor(() => expect(fecha).toHaveAttribute("aria-invalid", "true"));
      expect(fecha).toHaveAccessibleDescription(/La nueva fecha no puede ser la misma/);
      expect(within(cuadro).getByLabelText("Motivo")).toHaveValue("Falta Sistemas");
      expect(screen.getByText("Revisar los permisos", { selector: ".tira__enlace" })).toBeInTheDocument();
    });

    it("una fila pospuesta dice «Pospuesta desde» con la fecha original y su motivo; el menú ofrece deshacerlo", async () => {
      const pospuesta = item({ serie_id: 7, titulo: "Preparar el reporte", fecha_original: "2026-11-05", pospuesta: true, motivo: "Faltaban datos", version: 1 });
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([pospuesta]), vistaHoy([], [atrasada("2026-11-05", { serie_id: 7, titulo: "Preparar el reporte", version: 2 })])],
        [PUT(pospuesta)]: { estado: 200, cuerpo: atrasada("2026-11-05", { serie_id: 7, titulo: "Preparar el reporte", version: 2 }) },
      });
      const li = fila("Preparar el reporte");
      expect(within(li).getByText("Pospuesta")).toBeInTheDocument();
      expect(within(li).getByText(/desde/, { selector: ".anotacion__titulo" })).toHaveTextContent("Pospuesta desde jue 5 nov");
      expect(within(li).getByText("Faltaban datos")).toBeInTheDocument();
      const menu = await abrirMenu(usuario, "Preparar el reporte");
      expect(within(menu).queryByRole("menuitem", { name: "Posponer…" })).toBeInTheDocument();
      await usuario.click(within(menu).getByRole("menuitem", { name: "Deshacer posponer" }));
      expect(llamadasA(llamadas, PUT(pospuesta))[0].cuerpo).toStrictEqual({ accion: "reabrir", version: 1 });
      // Vuelve a su fecha (ayer o antes): se recarga y queda en Atrasadas.
      await vi.waitFor(() => expect(within(screen.getByRole("region", { name: /Atrasadas/ })).getByText("Preparar el reporte")).toBeInTheDocument());
    });
  });

  describe("omitir y reabrir", () => {
    it("omitir pide motivo y deja la fila en su lugar con «Omitida» y el motivo", async () => {
      const omitida: Item = { ...permisos, situacion: "omitida", motivo: "Servidor en mantenimiento", version: 3 };
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([inventario, permisos]), [PUT(permisos)]: { estado: 200, cuerpo: omitida } });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Omitir…" }));
      const cuadro = screen.getByRole("dialog", { name: "Omitir esta fecha" });
      const boton = within(cuadro).getByRole("button", { name: "Omitir" });
      expect(boton).toBeDisabled();
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Servidor en mantenimiento");
      await usuario.click(boton);
      expect(llamadasA(llamadas, PUT(permisos))[0].cuerpo).toStrictEqual({ accion: "omitir", motivo: "Servidor en mantenimiento", version: 2 });
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      const li = fila("Revisar los permisos");
      expect(within(li).getByText("Omitida")).toBeInTheDocument();
      expect(within(li).getByText("Servidor en mantenimiento")).toBeInTheDocument();
      expect(within(li).queryByRole("checkbox")).not.toBeInTheDocument();
      // Conserva su lugar (después del inventario).
      const titulos = [...document.querySelectorAll(".tira__titulo")].map((t) => t.textContent);
      expect(titulos).toEqual(["Actualizar el inventario", "Revisar los permisos"]);
      expect(region()).toHaveTextContent("Revisar los permisos, 12:30: omitida.");
    });

    it("«Reabrir» en una omitida la devuelve a pendiente con su casilla", async () => {
      const omitida: Item = { ...permisos, situacion: "omitida", motivo: "Servidor en mantenimiento", version: 3 };
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([omitida]), [PUT(permisos)]: { estado: 200, cuerpo: { ...permisos, version: 4 } } });
      const menu = await abrirMenu(usuario, "Revisar los permisos");
      // Reabrir va fuera del menú; dentro, ni Posponer ni Omitir.
      expect(within(menu).queryByRole("menuitem", { name: /Reabrir|Posponer|Omitir/ })).not.toBeInTheDocument();
      await usuario.keyboard("{Escape}");
      await usuario.click(within(fila("Revisar los permisos")).getByRole("button", { name: "Reabrir" }));
      expect(llamadasA(llamadas, PUT(permisos))[0].cuerpo).toStrictEqual({ accion: "reabrir", version: 3 });
      const casilla = await screen.findByRole("checkbox", { name: /^Revisar los permisos / });
      expect(casilla).not.toBeChecked();
      expect(within(fila("Revisar los permisos")).queryByText("Omitida")).not.toBeInTheDocument();
      await vi.waitFor(() => expect(casilla).toHaveFocus());
    });

    it("una omitida no cuenta como pendiente en el resumen", async () => {
      const omitida: Item = { ...permisos, situacion: "omitida", motivo: "No aplica" };
      await montar({ "GET /api/hoy": vistaHoy([inventario, omitida, completado(item({ serie_id: 9, titulo: "Otra" }))]) });
      expect(screen.getByText((_, el) => el?.classList.contains("dia__resumen") === true && el.textContent === "Tienes 1 pendiente para hoy.")).toBeInTheDocument();
      expect(screen.getByText("1 de 3 de hoy ya está hecha; 1 omitida.")).toBeInTheDocument();
    });
  });

  it("con puede_resolver: false no hay casilla ni acciones de escritura; sí «Ver detalle» y el responsable", async () => {
    const ajena = item({ serie_id: 8, titulo: "Conciliar los pagos", a_cargo: aCargoDe(9, "Diego Robles"), puede_resolver: false, puede_editar: false });
    await montar({ "GET /api/hoy": vistaHoy([ajena]) });
    const li = fila("Conciliar los pagos");
    expect(within(li).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(li).queryByRole("button", { name: /^Acciones de «/ })).not.toBeInTheDocument();
    expect(within(li).queryByText(/Posponer/)).not.toBeInTheDocument();
    expect(within(li).getByRole("link", { name: /^Ver detalle/ })).toHaveAttribute("href", "/actividad/8?fecha=2026-11-10");
    expect(within(li).getByText("Diego Robles")).toBeInTheDocument();
    expect(within(li).getByText("Solo lectura, a cargo de Diego Robles")).toBeInTheDocument();
  });

  it("las subtareas de una fila de solo lectura se ven, sin casillas activas", async () => {
    const ajena: Item = { ...inventario, a_cargo: aCargoDe(9, "Diego Robles"), puede_resolver: false };
    const { usuario } = await montar({ "GET /api/hoy": vistaHoy([ajena]) });
    await usuario.click(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" }));
    expect(screen.getByRole("checkbox", { name: "Revisar las laptops" })).toBeDisabled();
  });

  it("asignada por otra persona: solo un icono con nombre accesible y title, sin texto a la vista", async () => {
    await montar({ "GET /api/hoy": vistaHoy([{ ...permisos, asignada: true, creador_nombre: "Marta Quintero" }]) });
    const li = fila("Revisar los permisos");
    const icono = within(li).getByRole("img", { name: "Asignada por Marta Quintero" });
    expect(icono).toHaveAttribute("title", "Asignada por Marta Quintero");
    // Se oye una sola vez y no hay texto visible con esa frase.
    expect(within(li).getAllByLabelText("Asignada por Marta Quintero")).toHaveLength(1);
    expect(within(li).queryByText("Asignada por Marta Quintero")).not.toBeInTheDocument();
    // Va primero en los datos de la fila.
    expect(icono.closest("li")?.parentElement?.firstElementChild).toBe(icono.closest("li"));
    // La casilla conserva su nombre accesible.
    expect(within(li).getByRole("checkbox")).toHaveAccessibleName(/^Revisar los permisos/);
  });

  describe("alcance de equipo", () => {
    const deLaura = item({ serie_id: 20, titulo: "Revisar los gastos", a_cargo: aCargoDe(YO_JEFE.id, YO_JEFE.nombre) });
    const deDiego = item({ serie_id: 21, titulo: "Registrar facturas", a_cargo: aCargoDe(9, "Diego Robles"), puede_resolver: false });
    const atrasoDiego = atrasada("2026-11-09", { serie_id: 22, titulo: "Conciliar pagos", a_cargo: aCargoDe(9, "Diego Robles"), puede_resolver: false });

    it("cada fila lleva su responsable (las propias, «Tú») y el resumen habla del equipo", async () => {
      const { usuario } = await montar(
        { "GET /api/hoy": vistaHoy([deLaura]), "GET /api/hoy?equipo=1": vistaHoy([deLaura, deDiego], [atrasoDiego]), "GET /api/personas": PERSONAS_JEFE },
        YO_JEFE,
      );
      // Lo propio no lleva responsable.
      expect(within(fila("Revisar los gastos")).queryByText("Tú")).not.toBeInTheDocument();
      const lista = screen.getByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      expect(await screen.findByText("Registrar facturas")).toBeInTheDocument();
      expect(within(fila("Revisar los gastos")).getByText("Tú")).toBeInTheDocument();
      expect(within(fila("Registrar facturas")).getByText("Diego Robles")).toBeInTheDocument();
      expect(within(fila("Conciliar pagos")).getByText("Diego Robles")).toBeInTheDocument();
      expect(
        screen.getByText((_, el) => el?.classList.contains("dia__resumen") === true && el.textContent === "El equipo trae 1 atrasada y 2 pendientes para hoy."),
      ).toBeInTheDocument();
    });

    it("la respuesta de un PUT que llega después de cambiar de alcance no toca la vista nueva", async () => {
      const respuesta = diferida<Simulada>();
      const { usuario } = await montar(
        {
          "GET /api/hoy": vistaHoy([deLaura]),
          "GET /api/hoy?equipo=1": vistaHoy([deLaura, deDiego]),
          "GET /api/personas": PERSONAS_JEFE,
          [PUT(deLaura)]: () => respuesta.promesa,
        },
        YO_JEFE,
      );
      await usuario.click(screen.getByRole("checkbox", { name: /^Revisar los gastos / }));
      const lista = screen.getByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      expect(await screen.findByText("Registrar facturas")).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: /^Revisar los gastos / })).not.toBeChecked();
      await act(async () => respuesta.resolver({ estado: 200, cuerpo: completado(deLaura) }));
      expect(screen.getByRole("checkbox", { name: /^Revisar los gastos / })).not.toBeChecked();
      expect(within(fila("Revisar los gastos")).queryByText(/^Hecha/)).not.toBeInTheDocument();
      expect(screen.queryByRole("form", { name: "Comentario de evidencia" })).not.toBeInTheDocument();
    });
  });
  describe("ronda 1: una acción con motivo no se pierde si la fila está guardando", () => {
    /** Inventario con una subtarea en vuelo; devuelve cómo soltarla. */
    async function conSubtareaEnVuelo() {
      const subtarea = diferida<Simulada>();
      const marcada: Item = { ...inventario, version: 1, subtareas: inventario.subtareas.map((s) => ({ ...s, hecha: s.id === 31 })) };
      const app = await montar({ "GET /api/hoy": vistaHoy([inventario]), [PUT_SUB(inventario, 31)]: () => subtarea.promesa });
      await app.usuario.click(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" }));
      await app.usuario.click(screen.getByRole("checkbox", { name: "Revisar las laptops" }));
      return { ...app, soltar: () => act(async () => subtarea.resolver({ estado: 200, cuerpo: marcada })) };
    }

    it("con la fila guardando, Posponer queda deshabilitado con su aviso y se habilita al terminar", async () => {
      const { usuario, soltar } = await conSubtareaEnVuelo();
      await usuario.click(within(await abrirMenu(usuario, "Actualizar el inventario")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Falta Sistemas");
      expect(within(cuadro).getByText("Guardando un cambio anterior…")).toBeInTheDocument();
      expect(within(cuadro).getByRole("button", { name: "Posponer" })).toBeDisabled();
      await soltar();
      expect(within(cuadro).queryByText("Guardando un cambio anterior…")).not.toBeInTheDocument();
      expect(within(cuadro).getByRole("button", { name: "Posponer" })).toBeEnabled();
    });

    it("si aun así se envía con la fila ocupada, el cuadro lo dice, no se cierra y no envía nada", async () => {
      const { usuario, llamadas } = await conSubtareaEnVuelo();
      await usuario.click(within(await abrirMenu(usuario, "Actualizar el inventario")).getByRole("menuitem", { name: "Omitir…" }));
      const cuadro = screen.getByRole("dialog", { name: "Omitir esta fecha" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Mantenimiento");
      // Enviar el formulario por su cuenta (p. ej. Enter en un campo de una línea).
      act(() => within(cuadro).getByLabelText("Motivo").closest("form")?.requestSubmit());
      expect(await within(cuadro).findByText("Espera a que termine de guardarse el cambio anterior")).toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Omitir esta fecha" })).toBeInTheDocument();
      expect(within(cuadro).getByLabelText("Motivo")).toHaveValue("Mantenimiento");
      expect(llamadasA(llamadas, PUT(inventario))).toHaveLength(0);
    });

    it("«Deshacer posponer» está deshabilitado mientras la fila guarda", async () => {
      const pospuesta: Item = { ...inventario, fecha_original: "2026-11-05", pospuesta: true, motivo: "Faltaban datos" };
      const subtarea = diferida<Simulada>();
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([pospuesta]), [PUT_SUB(pospuesta, 31)]: () => subtarea.promesa });
      await usuario.click(within(fila("Actualizar el inventario")).getByRole("button", { name: "Subtareas: 0 de 3" }));
      await usuario.click(screen.getByRole("checkbox", { name: "Revisar las laptops" }));
      const menu = await abrirMenu(usuario, "Actualizar el inventario");
      const deshacer = within(menu).getByRole("menuitem", { name: "Deshacer posponer" });
      expect(deshacer).toHaveAttribute("aria-disabled", "true");
      await usuario.click(deshacer);
      expect(llamadasA(llamadas, PUT(pospuesta))).toHaveLength(0);
    });

    it("si la API rechaza reabrir una omitida, el foco vuelve a un control de la fila", async () => {
      const omitida: Item = { ...permisos, situacion: "omitida", motivo: "No aplica", version: 3 };
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([omitida]), [PUT(permisos)]: "red" });
      await usuario.click(within(fila("Revisar los permisos")).getByRole("button", { name: "Reabrir" }));
      await vi.waitFor(() => expect(within(fila("Revisar los permisos")).getByText("Omitida")).toBeInTheDocument());
      await vi.waitFor(() => expect(within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ })).toHaveFocus());
    });

    it("al cambiar de alcance no quedan los mensajes de fallo de la vista anterior", async () => {
      const deLaura = item({ serie_id: 20, titulo: "Revisar los gastos", a_cargo: aCargoDe(YO_JEFE.id, YO_JEFE.nombre) });
      const { usuario } = await montar(
        { "GET /api/hoy": vistaHoy([deLaura]), "GET /api/hoy?equipo=1": vistaHoy([deLaura]), "GET /api/personas": PERSONAS_JEFE, [PUT(deLaura)]: "red" },
        YO_JEFE,
      );
      await usuario.click(screen.getByRole("checkbox", { name: /^Revisar los gastos / }));
      expect(await screen.findByText("No se pudo conectar con el servidor. Inténtalo de nuevo.")).toBeInTheDocument();
      const lista = screen.getByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      await screen.findByText("Tú");
      expect(screen.queryByText("No se pudo conectar con el servidor. Inténtalo de nuevo.")).not.toBeInTheDocument();
    });

    it("«Ver detalle» del menú se activa con Espacio", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]) });
      within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ }).focus();
      await usuario.keyboard("{Enter}");
      expect(screen.getByRole("menuitem", { name: /^Ver detalle/ })).toHaveFocus();
      await usuario.keyboard(" ");
      expect(rutaActual()).toBe("/actividad/5");
    });

    it("«Editar actividad» del menú se activa con Espacio", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]) });
      within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ }).focus();
      await usuario.keyboard("{Enter}{End}");
      expect(screen.getByRole("menuitem", { name: "Editar actividad" })).toHaveFocus();
      await usuario.keyboard(" ");
      expect(rutaActual()).toBe("/actividad/5/editar");
    });

    it("en vista de equipo, el vacío no habla en segunda persona", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]), "GET /api/hoy?equipo=1": vistaHoy(), "GET /api/personas": PERSONAS_JEFE }, YO_JEFE);
      const lista = screen.getByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      expect(await screen.findByText("No hay nada para hoy en esta vista")).toBeInTheDocument();
      expect(screen.queryByText(/te asignen|No tienes/)).not.toBeInTheDocument();
      expect(within(screen.getByRole("main")).getByRole("link", { name: "Nueva actividad" })).toBeInTheDocument();
    });

    it("con 409 al posponer: el cuadro se cierra, se anuncia y se recarga", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": [vistaHoy([permisos]), vistaHoy([{ ...permisos, version: 5 }])], [PUT(permisos)]: CONFLICTO });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Falta Sistemas");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(region()).toHaveTextContent("Alguien más cambió esta actividad. Se actualizó la lista.");
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
    });

    it("un 422 con campo motivo va al campo Motivo", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]), [PUT(permisos)]: validacion("El motivo no puede tener caracteres de control", "motivo") });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Omitir…" }));
      const cuadro = screen.getByRole("dialog", { name: "Omitir esta fecha" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Algo");
      await usuario.click(within(cuadro).getByRole("button", { name: "Omitir" }));
      const motivo = within(cuadro).getByLabelText("Motivo");
      await vi.waitFor(() => expect(motivo).toHaveAttribute("aria-invalid", "true"));
      expect(motivo).toHaveAccessibleDescription(/El motivo no puede tener caracteres de control/);
    });

    it("Tab cierra el menú", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos]) });
      within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ }).focus();
      await usuario.keyboard("{Enter}");
      expect(screen.getByRole("menu")).toBeInTheDocument();
      await usuario.tab();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    it("al abrir un segundo menú se cierra el primero", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([permisos, inventario]) });
      await abrirMenu(usuario, "Revisar los permisos");
      await abrirMenu(usuario, "Actualizar el inventario");
      expect(screen.getAllByRole("menu")).toHaveLength(1);
      expect(within(fila("Revisar los permisos")).getByRole("button", { name: /^Acciones de «/ })).toHaveAttribute("aria-expanded", "false");
    });

    it("tras posponer, el foco va al encabezado", async () => {
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([permisos]),
        [PUT(permisos)]: { estado: 200, cuerpo: { ...permisos, fecha_efectiva: "2026-11-11", pospuesta: true, motivo: "X", version: 3 } },
      });
      await usuario.click(within(await abrirMenu(usuario, "Revisar los permisos")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "X");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
      await vi.waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    });
  });
  describe("tareas compartidas y del equipo", () => {
    const ANA_YO = { id: 7, nombre: "Ana López" };
    const IVAN = { id: 8, nombre: "Iván Soto" };
    const LUIS = { id: 9, nombre: "Luis Mora" };
    const ROSA = { id: 10, nombre: "Rosa Díaz" };
    /** El dato "a cargo de" de la fila (li.persona). */
    const dato = (titulo: string) => fila(titulo).querySelector("li.persona") as HTMLElement | null;

    it("lo propio compartido dice «con» y las demás; el lector oye la lista completa", async () => {
      await montar({
        "GET /api/hoy": vistaHoy([
          item({ serie_id: 30, titulo: "Revisar alertas", a_cargo: aCargoDeVarias(ANA_YO, IVAN, LUIS), asignada: true }),
          item({ serie_id: 31, titulo: "Verificar respaldo", a_cargo: aCargoDeVarias(ANA_YO, IVAN, LUIS, ROSA), asignada: true }),
          item({ serie_id: 32, titulo: "Lo mío" }),
        ]),
      });
      const alertas = dato("Revisar alertas");
      expect(alertas).toHaveClass("persona--varias");
      expect(alertas?.querySelector("svg")).not.toBeNull();
      expect(within(alertas as HTMLElement).getByText("con Iván y Luis")).toHaveAttribute("aria-hidden", "true");
      expect(within(alertas as HTMLElement).getByText("A cargo de Ana López (tú), Iván Soto y Luis Mora")).toHaveClass("solo-lector");
      expect(within(dato("Verificar respaldo") as HTMLElement).getByText("con Iván, Luis +1")).toBeInTheDocument();
      // Lo que lleva solo quien mira no dice nada.
      expect(dato("Lo mío")).toBeNull();
    });

    it("hecha por otra persona: «por Iván» junto al sello y el lector oye «hecha a las 08:05 por Iván Soto»; la propia, no", async () => {
      const compartida = item({ serie_id: 37, titulo: "Verificar respaldo", hora: "07:30", duracion_min: 30, a_cargo: aCargoDeVarias(ANA_YO, IVAN, LUIS), asignada: true });
      await montar({
        "GET /api/hoy": vistaHoy([
          completado(compartida, { completada_hora: "08:05", completada_por: IVAN }),
          completado(item({ serie_id: 38, titulo: "Hecha por mí", a_cargo: aCargoDeVarias(ANA_YO, IVAN) }), { completada_hora: "09:00", completada_por: ANA_YO }),
        ]),
      });
      const respaldo = fila("Verificar respaldo");
      const firma = respaldo.querySelector(".sello-firma") as HTMLElement;
      expect(firma.querySelector(".sello")).toHaveTextContent("Hecha 08:05");
      expect(within(firma).getByText("por Iván")).toHaveAttribute("aria-hidden", "true");
      expect(within(respaldo).getByRole("checkbox")).toHaveAccessibleName("Verificar respaldo 07:30 · 30 min; hecha a las 08:05 por Iván Soto");
      const mia = fila("Hecha por mí");
      expect(mia.querySelector(".sello-firma__por")).toBeNull();
      expect(within(mia).getByRole("checkbox")).toHaveAccessibleName("Hecha por mí sin hora");
    });

    it("la del equipo entero dice el equipo con su icono", async () => {
      await montar({ "GET /api/hoy": vistaHoy([item({ serie_id: 33, titulo: "Revisar la cola", a_cargo: aCargoDelEquipo(1, "Soporte"), asignada: true })]) });
      const equipo = dato("Revisar la cola");
      expect(equipo).toHaveClass("persona--equipo");
      expect(within(equipo as HTMLElement).getByText("Equipo Soporte")).toHaveAttribute("aria-hidden", "true");
      expect(within(equipo as HTMLElement).getByText("A cargo de todo el equipo: Equipo Soporte")).toBeInTheDocument();
    });

    it("solo lectura: varias personas llevan «DR +1» en un renglón; el equipo, su icono en la ficha", async () => {
      await montar({
        "GET /api/hoy": vistaHoy([
          item({ serie_id: 34, titulo: "Conciliar", a_cargo: aCargoDeVarias({ id: 9, nombre: "Diego Robles" }, IVAN), puede_resolver: false, puede_editar: false }),
          item({ serie_id: 35, titulo: "Cola ajena", a_cargo: aCargoDelEquipo(2, "Sistemas"), puede_resolver: false, puede_editar: false }),
        ]),
      });
      const varias = fila("Conciliar").querySelector(".ficha") as HTMLElement;
      expect(varias).toHaveClass("ficha--varias");
      expect(varias.querySelector(".ficha__iniciales")).toHaveTextContent(/^DR$/);
      expect(varias.querySelector(".ficha__mas")).toHaveTextContent(/^\+1$/);
      expect(within(varias).getByText("Solo lectura, a cargo de Diego Robles e Iván Soto")).toBeInTheDocument();
      // Sin pila de fichas (aprobación 1).
      expect(varias.querySelector(".pila")).toBeNull();
      expect(within(dato("Conciliar") as HTMLElement).getByText("Diego e Iván")).toBeInTheDocument();

      const equipo = fila("Cola ajena").querySelector(".ficha") as HTMLElement;
      const iniciales = equipo.querySelector(".ficha__iniciales") as HTMLElement;
      expect(iniciales).toHaveClass("ficha__iniciales--equipo");
      expect(iniciales.querySelector("svg")).not.toBeNull();
      expect(iniciales).toHaveTextContent(/^$/);
      expect(within(equipo).getByText("Solo lectura, a cargo de todo el equipo: Equipo Sistemas")).toBeInTheDocument();
    });

    it("viendo al equipo, una compartida con la jefa dice «Tú y …»", async () => {
      const compartida = item({ serie_id: 36, titulo: "Reporte semanal", a_cargo: aCargoDeVarias({ id: YO_JEFE.id, nombre: YO_JEFE.nombre }, { id: 9, nombre: "Diego Robles" }) });
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([compartida]), "GET /api/hoy?equipo=1": vistaHoy([compartida]), "GET /api/personas": PERSONAS_JEFE }, YO_JEFE);
      expect(within(dato("Reporte semanal") as HTMLElement).getByText("con Diego")).toBeInTheDocument();
      const lista = screen.getByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      expect(await within(fila("Reporte semanal")).findByText("Tú y Diego")).toBeInTheDocument();
    });
  });
});
