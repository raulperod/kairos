import { act, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetalleSerie, EntradaHistorial } from "../api/actividades";
import { aCargoDe, aCargoDelEquipo, aCargoDeVarias, CONFLICTO, detalleSerie, FECHA, item, serieDetalle, vistaHoy } from "../pruebas/actividades";
import { diferida, type Simulada, simularApi, YO } from "../pruebas/api";
import { renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { PERSONAS_ADMIN, YO_ADMIN } from "../pruebas/cuentas";
import type { Yo } from "../sesion/ProveedorSesion";

const RUTA = "GET /api/series/1";
const NO_ENCONTRADA: Simulada = { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No encontrado" } } };

const entrada = (parcial: Partial<EntradaHistorial>): EntradaHistorial => ({
  cubre_a: null,
  cubierta_por_nombre: null,
  cubierta_por_mi: false,
  fecha_original: "2026-11-03",
  fecha_efectiva: "2026-11-03",
  situacion: "completada",
  a_tiempo: true,
  pospuesta: false,
  movida_por: null,
  motivo: null,
  comentario: null,
  completada_hora: "09:20",
  completada_el: "2026-11-03",
  completada_por_nombre: "Ana López",
  ...parcial,
});

/** Abre el detalle con el reloj del navegador en el 10 de noviembre. */
async function abrir(detalle: Simulada, { ruta = "/actividad/1", yo = YO, rutas = {} }: { ruta?: string; yo?: Yo; rutas?: Parameters<typeof simularApi>[0] } = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 10, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, "GET /api/personas": PERSONAS_ADMIN, [RUTA]: detalle, ...rutas });
  const app = renderizarApp(ruta);
  return { ...api, ...app };
}

const ok = (d: DetalleSerie): Simulada => ({ estado: 200, cuerpo: d });

describe("DetalleActividad", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("si no existe (404) lo dice y ofrece volver a Hoy", async () => {
    await abrir(NO_ENCONTRADA);
    expect(await screen.findByRole("heading", { level: 1, name: "No se encontró la actividad" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Volver a Hoy" })).toHaveAttribute("href", "/");
  });

  it("muestra los datos: título, categoría, prioridad, responsable, quien asignó, la regla en palabras y las próximas fechas", async () => {
    const serie = serieDetalle({
      titulo: "Respaldo semanal",
      descripcion: "Copiar el servidor al disco externo.",
      categoria: { id: 21, nombre: "Sistemas", color: "verde" },
      prioridad: "alta",
      regla_tipo: "semanal",
      regla_dias_semana: 1 | 8,
      hora: "10:00",
      duracion_min: 60,
      a_cargo: aCargoDe(9, "Diego Robles"),
      creador_id: 7,
      creador_nombre: "Ana López",
      asignada: true,
    });
    await abrir(ok(detalleSerie({ serie, proximas: ["2026-11-12", "2026-11-16"] })));
    expect(await screen.findByRole("heading", { level: 1, name: "Respaldo semanal" })).toBeInTheDocument();
    expect(screen.getByText("Sistemas")).toBeInTheDocument();
    expect(screen.getByText("Alta")).toBeInTheDocument();
    const ficha = screen.getByText("Se repite").closest("dl") as HTMLElement;
    expect(ficha).toHaveTextContent("Cada semana, los lunes y jueves, a las 10:00 durante 1 h");
    expect(ficha).toHaveTextContent("Diego Robles");
    expect(ficha).toHaveTextContent("Ana López (tú)");
    // El detalle sigue diciendo quién asignó (en la fila solo hay icono).
    expect(within(ficha).getByText("Asignada por")).toBeInTheDocument();
    expect(screen.getByText("Copiar el servidor al disco externo.")).toBeInTheDocument();
    const proximas = screen.getByRole("list", { name: "Próximas fechas" });
    expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual(["jue 12 nov", "lun 16 nov"]);
  });

  describe("próximas fechas cubiertas", () => {
    const deDiego = serieDetalle({ a_cargo: aCargoDe(9, "Diego Robles") });

    it("dice «La cubre Ana» en cada próxima fecha que cubre otra persona", async () => {
      await abrir(
        ok(
          detalleSerie({
            serie: deDiego,
            proximas: ["2026-11-12", "2026-11-16", "2026-11-19"],
            proximas_cubiertas: [{ fecha: "2026-11-16", original: "2026-11-16", movida_por: null, cubre_a: "Diego Robles", cubierta_por_nombre: "Ana López", cubierta_por_mi: false }],
          }),
        ),
      );
      const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
      expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual(["jue 12 nov", "lun 16 nov · La cubre Ana", "jue 19 nov"]);
    });

    it("a la suplente le dice a quién cubre", async () => {
      await abrir(
        ok(
          detalleSerie({
            serie: deDiego,
            proximas: ["2026-11-12", "2026-11-16"],
            proximas_cubiertas: [{ fecha: "2026-11-12", original: "2026-11-12", movida_por: null, cubre_a: "Diego Robles", cubierta_por_nombre: "Ana López", cubierta_por_mi: true }],
          }),
        ),
      );
      const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
      expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual(["jue 12 nov · Cubre a Diego", "lun 16 nov"]);
    });

    it("la titular sale de `cubre_a`, no de quién lleva la serie", async () => {
      await abrir(
        ok(
          detalleSerie({
            serie: serieDetalle({ a_cargo: aCargoDelEquipo(1, "Operaciones") }),
            proximas: ["2026-11-12"],
            proximas_cubiertas: [{ fecha: "2026-11-12", original: "2026-11-12", movida_por: null, cubre_a: "Diego Robles", cubierta_por_nombre: "Ana López", cubierta_por_mi: true }],
          }),
        ),
      );
      const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
      expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual(["jue 12 nov · Cubre a Diego"]);
    });

    it("sin el nombre de la suplente dice «Cubre a Diego»", async () => {
      await abrir(
        ok(detalleSerie({ serie: deDiego, proximas: ["2026-11-12"], proximas_cubiertas: [{ fecha: "2026-11-12", original: "2026-11-12", movida_por: null, cubre_a: "Diego Robles", cubierta_por_nombre: null, cubierta_por_mi: false }] })),
      );
      const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
      expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual(["jue 12 nov · Cubre a Diego"]);
    });
  });

  it("«A cargo de» lista a las personas con su equipo y explica que es compartida", async () => {
    const serie = serieDetalle({ a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 9, nombre: "Diego Robles" }), equipo_id: 1, equipo_nombre: "Operaciones", creador_id: YO_ADMIN.id, asignada: true });
    await abrir(ok(detalleSerie({ serie })), { yo: YO_ADMIN });
    const ficha = (await screen.findByText("A cargo de")).closest("dl") as HTMLElement;
    expect(within(ficha).queryByText("Responsable")).not.toBeInTheDocument();
    const dd = within(ficha).getByText("A cargo de").nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Ana López y Diego Robles · Equipo Operaciones/);
    expect(within(dd).getByText("Cualquiera de las 2 personas la marca y queda hecha para todas.")).toHaveClass("ficha-datos__nota");
  });

  it("quien mira está en la lista (un miembro, sin personas en su alcance): «(tú)» tras su nombre y el equipo de la serie", async () => {
    const serie = serieDetalle({ a_cargo: aCargoDeVarias({ id: 7, nombre: "Ana López" }, { id: 9, nombre: "Diego Robles" }), equipo_id: 1, equipo_nombre: "Operaciones" });
    await abrir(ok(detalleSerie({ serie })));
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Ana López \(tú\) y Diego Robles · Equipo Operaciones/);
  });

  it("del equipo entero: «Todo el equipo · Equipo …» y cuántas personas son hoy (lo dice la API)", async () => {
    const serie = serieDetalle({ a_cargo: aCargoDelEquipo(1, "Operaciones"), equipo_id: 1, equipo_nombre: "Operaciones", creador_id: YO_ADMIN.id, asignada: true });
    await abrir(ok(detalleSerie({ serie, personas_del_equipo: 5 })), { yo: YO_ADMIN });
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Todo el equipo · Equipo Operaciones/);
    expect(await within(dd).findByText("Quien esté en el equipo cada día; hoy son 5 personas. Cualquiera la marca y queda hecha para todo el equipo.")).toBeInTheDocument();
  });

  it("del equipo entero visto por un miembro: el equipo y la cifra salen de la API, no de su alcance", async () => {
    const serie = serieDetalle({ a_cargo: aCargoDelEquipo(1, "Operaciones"), equipo_id: 1, equipo_nombre: "Operaciones" });
    await abrir(ok(detalleSerie({ serie, personas_del_equipo: 1 })));
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Todo el equipo · Equipo Operaciones/);
    expect(within(dd).getByText("Quien esté en el equipo cada día; hoy es 1 persona. Cualquiera la marca y queda hecha para todo el equipo.")).toBeInTheDocument();
  });

  it("del equipo entero sin la cifra: la nota sigue siendo una oración completa", async () => {
    const serie = serieDetalle({ a_cargo: aCargoDelEquipo(1, "Operaciones"), equipo_id: 1, equipo_nombre: "Operaciones" });
    await abrir(ok(detalleSerie({ serie, personas_del_equipo: null })));
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(within(dd).getByText("La ve cada día quien esté en el equipo. Cualquiera la marca y queda hecha para todo el equipo.")).toBeInTheDocument();
  });

  it("solo quien mira: su nombre sin el equipo (es lo suyo de siempre)", async () => {
    await abrir(ok(detalleSerie({ serie: serieDetalle({ a_cargo: aCargoDe(7, "Ana López"), equipo_nombre: "Operaciones" }) })));
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Ana López \(tú\)$/);
  });

  it("una sola persona: «A cargo de» con su nombre, sin nota", async () => {
    await abrir(ok(detalleSerie({ serie: serieDetalle({ a_cargo: aCargoDe(9, "Diego Robles") }) })));
    const dd = (await screen.findByText("A cargo de")).nextElementSibling as HTMLElement;
    expect(dd).toHaveTextContent(/^Diego Robles$/);
    expect(dd.querySelector(".ficha-datos__nota")).toBeNull();
  });

  it("sin permiso para editar no hay Editar, Pausar ni Eliminar", async () => {
    await abrir(ok(detalleSerie({ permisos: { editar: false, resolver: true, borrar_definitivo: false } })));
    await screen.findByRole("heading", { level: 1, name: "Revisar el correo del turno" });
    expect(screen.queryByRole("link", { name: "Editar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pausar" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Eliminar" })).not.toBeInTheDocument();
  });

  it("con permiso, Editar lleva a la edición", async () => {
    await abrir(ok(detalleSerie()));
    expect(await screen.findByRole("link", { name: "Editar" })).toHaveAttribute("href", "/actividad/1/editar");
  });

  describe("la ocurrencia de ?fecha=", () => {
    const conFecha = (parcial: Parameters<typeof item>[0] = {}) =>
      ok(detalleSerie({ ocurrencia: item({ subtareas: [{ id: 50, titulo: "Revisar la bandeja", hecha: false }], ...parcial }) }));

    it("muestra sus subtareas y acciones; marcar una subtarea envía el PUT y, si falla, se revierte con aviso", async () => {
      const { usuario, llamadas } = await abrir(conFecha(), {
        ruta: `/actividad/1?fecha=${FECHA}`,
        rutas: { [`GET /api/series/1?fecha=${FECHA}`]: conFecha(), [`PUT /api/series/1/ocurrencias/${FECHA}/subtareas/50`]: { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } } },
      });
      expect(await screen.findByRole("heading", { level: 2, name: "Hoy, martes 10 de noviembre" })).toBeInTheDocument();
      for (const nombre of ["Marcar como hecha", "Posponer…", "Omitir…", "Comentar"]) expect(screen.getByRole("button", { name: nombre })).toBeInTheDocument();
      const casilla = screen.getByRole("checkbox", { name: "Revisar la bandeja" });
      await usuario.click(casilla);
      await vi.waitFor(() => expect(llamadas.some((l) => l.metodo === "PUT")).toBe(true));
      expect(llamadas.find((l) => l.metodo === "PUT")?.cuerpo).toStrictEqual({ hecha: true, version: 0 });
      await vi.waitFor(() => expect(casilla).not.toBeChecked());
      expect(screen.getByRole("status")).toHaveTextContent("Algo falló");
    });

    it("con plazo de varios días dice «Plazo: lun 9 → mié 11 nov»", async () => {
      const fecha = "2026-11-09";
      const conPlazo = ok(detalleSerie({ ocurrencia: item({ fecha_original: fecha, fecha_efectiva: fecha, plazo_dias: 3, vence: "2026-11-11" }) }));
      await abrir(conPlazo, { ruta: `/actividad/1?fecha=${fecha}`, rutas: { [`GET /api/series/1?fecha=${fecha}`]: conPlazo } });
      expect(await screen.findByText("Plazo: lun 9 → mié 11 nov")).toBeInTheDocument();
    });

    it("con plazo 1 no hay línea de plazo", async () => {
      await abrir(conFecha(), { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: conFecha() } });
      await screen.findByRole("heading", { level: 2, name: "Hoy, martes 10 de noviembre" });
      expect(screen.queryByText(/^Plazo:/)).not.toBeInTheDocument();
    });

    describe("fechas cubiertas por una suplente", () => {
      const deLaura = serieDetalle({ a_cargo: aCargoDe(2, "Laura Méndez"), creador_id: 2, creador_nombre: "Laura Méndez" });
      const cubierta = (puede_resolver: boolean, resolver: boolean, cubierta_por_mi: boolean) =>
        ok(
          detalleSerie({
            serie: deLaura,
            ocurrencia: item({ a_cargo: deLaura.a_cargo, cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López", cubierta_por_mi, puede_resolver }),
            permisos: { editar: false, resolver, borrar_definitivo: false },
          }),
        );

      it("la suplente ve la fecha cubierta con «Cubre a Laura» y la resuelve", async () => {
        // La API pone `permisos.resolver` porque la fecha que mira es suya (su `puede_resolver`).
        const detalle = cubierta(true, true, true);
        await abrir(detalle, { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: detalle } });
        const tarjeta = (await screen.findByRole("heading", { level: 2, name: "Hoy, martes 10 de noviembre" })).closest("section") as HTMLElement;
        expect(within(tarjeta).getByText("Cubre a Laura")).toBeInTheDocument();
        expect(within(tarjeta).queryByText(/La cubre/)).not.toBeInTheDocument();
        for (const nombre of ["Marcar como hecha", "Posponer…", "Omitir…", "Comentar"]) expect(within(tarjeta).getByRole("button", { name: nombre })).toBeInTheDocument();
      });

      it("detalle_admin_lee_la_cubre: la administración puede resolver la fecha cubierta, pero no es la suplente", async () => {
        const detalle = cubierta(true, true, false);
        await abrir(detalle, { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: detalle }, yo: YO_ADMIN });
        const tarjeta = (await screen.findByRole("heading", { level: 2, name: "Hoy, martes 10 de noviembre" })).closest("section") as HTMLElement;
        expect(within(tarjeta).getByText("La cubre Ana")).toBeInTheDocument();
        expect(within(tarjeta).queryByText("Cubre a Laura")).not.toBeInTheDocument();
        expect(within(tarjeta).getByRole("button", { name: "Marcar como hecha" })).toBeInTheDocument();
      });

      it("detalle_dice_la_cubre: la titular lee «La cubre Ana», sin acciones; el historial también lo dice", async () => {
        const detalle = ok(
          detalleSerie({
            serie: deLaura,
            ocurrencia: item({ a_cargo: deLaura.a_cargo, cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López", puede_resolver: false }),
            historial: [entrada({ fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", completada_el: "2026-11-09", completada_por_nombre: "Ana López", cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López" }), entrada({})],
            permisos: { editar: true, resolver: true, borrar_definitivo: false },
          }),
        );
        await abrir(detalle, { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: detalle }, yo: { ...YO, id: 2, nombre: "Laura Méndez" } });
        const tarjeta = (await screen.findByRole("heading", { level: 2, name: "Hoy, martes 10 de noviembre" })).closest("section") as HTMLElement;
        expect(within(tarjeta).getByText("La cubre Ana")).toBeInTheDocument();
        expect(within(tarjeta).queryByText("Cubre a Laura")).not.toBeInTheDocument();
        expect(within(tarjeta).queryByRole("button", { name: "Marcar como hecha" })).not.toBeInTheDocument();
        const historial = screen.getByRole("list", { name: "Historial" });
        const [cubiertaEl, propia] = within(historial).getAllByRole("listitem");
        expect(within(cubiertaEl).getByText("La cubre Ana")).toBeInTheDocument();
        expect(within(propia).queryByText(/La cubre/)).not.toBeInTheDocument();
      });
    });

    it("«Marcar como hecha» completa y ofrece el comentario de evidencia", async () => {
      const completada = item({ situacion: "completada", a_tiempo: true, completada_hora: "09:31", version: 1, subtareas: [{ id: 50, titulo: "Revisar la bandeja", hecha: false }] });
      const { usuario, llamadas } = await abrir(conFecha(), {
        ruta: `/actividad/1?fecha=${FECHA}`,
        // Tras completar se vuelve a pedir el detalle: ya viene completada.
        rutas: { [`GET /api/series/1?fecha=${FECHA}`]: [conFecha(), ok(detalleSerie({ ocurrencia: completada }))], [`PUT /api/series/1/ocurrencias/${FECHA}`]: { estado: 200, cuerpo: completada } },
      });
      await usuario.click(await screen.findByRole("button", { name: "Marcar como hecha" }));
      expect(await screen.findByRole("form", { name: "Comentario de evidencia" })).toBeInTheDocument();
      expect(llamadas.find((l) => l.metodo === "PUT")?.cuerpo).toStrictEqual({ accion: "completar", version: 0 });
      expect(screen.getByText(/^Hecha/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reabrir" })).toBeInTheDocument();
    });

    it("una fecha sin resolver lo dice en tinta y sigue abierta: se completa, se pospone o se omite, igual que la atrasada", async () => {
      const fecha = "2026-11-05";
      const perdida = item({ fecha_original: fecha, fecha_efectiva: fecha, situacion: "sin_resolver", version: 2 });
      const completada = { ...perdida, situacion: "completada" as const, a_tiempo: false, completada_hora: "09:31", version: 3 };
      const { usuario, llamadas } = await abrir(ok(detalleSerie({ ocurrencia: perdida })), {
        ruta: `/actividad/1?fecha=${fecha}`,
        rutas: {
          [`GET /api/series/1?fecha=${fecha}`]: [ok(detalleSerie({ ocurrencia: perdida })), ok(detalleSerie({ ocurrencia: completada }))],
          [`PUT /api/series/1/ocurrencias/${fecha}`]: { estado: 200, cuerpo: completada },
        },
      });
      const tarjeta = await screen.findByRole("region", { name: "Jueves 5 de noviembre" });
      const marca = within(tarjeta).getByText("Sin resolver");
      expect(marca).toHaveClass("marca-sin-resolver");
      expect(marca).not.toHaveClass("marca-atraso");
      for (const nombre of ["Marcar como hecha", "Posponer…", "Omitir…", "Comentar"]) expect(within(tarjeta).getByRole("button", { name: nombre })).toBeInTheDocument();
      expect(within(tarjeta).queryByRole("button", { name: "Reabrir" })).not.toBeInTheDocument();
      await usuario.click(within(tarjeta).getByRole("button", { name: "Marcar como hecha" }));
      await vi.waitFor(() => expect(llamadas.find((l) => l.metodo === "PUT")?.cuerpo).toStrictEqual({ accion: "completar", version: 2 }));
      expect(await within(tarjeta).findByRole("button", { name: "Reabrir" })).toBeInTheDocument();
    });

    it("reabrir una fecha pasada no la pinta de ámbar mientras se guarda (el PUT dice si es atrasada)", async () => {
      const fecha = "2026-11-05";
      const hecha = item({ fecha_original: fecha, fecha_efectiva: fecha, situacion: "completada", a_tiempo: false, completada_hora: "09:31", version: 3 });
      const enVuelo = diferida<Simulada>();
      const { usuario } = await abrir(ok(detalleSerie({ ocurrencia: hecha })), {
        ruta: `/actividad/1?fecha=${fecha}`,
        rutas: { [`GET /api/series/1?fecha=${fecha}`]: ok(detalleSerie({ ocurrencia: hecha })), [`PUT /api/series/1/ocurrencias/${fecha}`]: () => enVuelo.promesa },
      });
      const tarjeta = await screen.findByRole("region", { name: "Jueves 5 de noviembre" });
      await usuario.click(within(tarjeta).getByRole("button", { name: "Reabrir" }));
      expect(within(tarjeta).queryByText("Atrasada")).not.toBeInTheDocument();
      expect(within(tarjeta).getByText("Sin resolver")).toHaveClass("marca-sin-resolver");
      await act(async () => enVuelo.resolver({ estado: 200, cuerpo: { ...hecha, situacion: "sin_resolver", a_tiempo: null, completada_hora: null, version: 4 } }));
    });

    it("una omitida ofrece «Reabrir» y también «Comentar», como el menú de las filas", async () => {
      const omitida = item({ situacion: "omitida", motivo: "Feriado", version: 1 });
      await abrir(ok(detalleSerie({ ocurrencia: omitida })), { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: ok(detalleSerie({ ocurrencia: omitida })) } });
      expect(await screen.findByRole("button", { name: "Reabrir" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Comentar" })).toBeInTheDocument();
    });

    it("sin nada ese día (ocurrencia null) muestra el detalle completo y una nota, sin acciones de esa fecha", async () => {
      const pausada = ok(detalleSerie({ ocurrencia: null, pausas: [{ id: 3, desde: FECHA, hasta: null }] }));
      await abrir(pausada, { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: pausada } });
      expect(await screen.findByRole("heading", { level: 1, name: "Revisar el correo del turno" })).toBeInTheDocument();
      expect(screen.getByText("Esta actividad no tiene nada el martes 10 de noviembre.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Reanudar" })).toBeInTheDocument();
      for (const nombre of ["Marcar como hecha", "Posponer…", "Omitir…", "Comentar", "Reabrir"]) {
        expect(screen.queryByRole("button", { name: nombre })).not.toBeInTheDocument();
      }
    });

    it("pausar desde el detalle con fecha deja la actividad a la vista con «Reanudar» y la nota del día", async () => {
      const antes = ok(detalleSerie({ ocurrencia: item() }));
      const despues = ok(detalleSerie({ ocurrencia: null, pausas: [{ id: 4, desde: FECHA, hasta: null }] }));
      const { usuario } = await abrir(antes, {
        ruta: `/actividad/1?fecha=${FECHA}`,
        rutas: { [`GET /api/series/1?fecha=${FECHA}`]: [antes, despues], "POST /api/series/1/pausas": { estado: 201, cuerpo: { id: 4, desde: FECHA, hasta: null } } },
      });
      await usuario.click(await screen.findByRole("button", { name: "Pausar" }));
      await usuario.click(within(screen.getByRole("dialog", { name: "Pausar la actividad" })).getByRole("button", { name: "Pausar" }));
      expect(await screen.findByRole("button", { name: "Reanudar" })).toBeInTheDocument();
      expect(screen.getByText("Esta actividad no tiene nada el martes 10 de noviembre.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Marcar como hecha" })).not.toBeInTheDocument();
    });
  });

  it("el historial dice «A tiempo» o «Tarde» con palabra, y muestra el motivo y el comentario", async () => {
    const historial = [
      entrada({ fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", comentario: "Se agregaron 3 equipos" }),
      entrada({ fecha_original: "2026-11-06", fecha_efectiva: "2026-11-06", a_tiempo: false, completada_el: "2026-11-07" }),
      entrada({ fecha_original: "2026-11-05", situacion: "omitida", a_tiempo: null, completada_hora: null, completada_el: null, completada_por_nombre: null, motivo: "Inventario general" }),
    ];
    await abrir(ok(detalleSerie({ historial })));
    const bitacora = await screen.findByRole("list", { name: "Historial" });
    const filas = within(bitacora).getAllByRole("listitem");
    expect(filas[0]).toHaveTextContent("A tiempo");
    expect(filas[0]).toHaveTextContent("Completó Ana López");
    expect(filas[0]).toHaveTextContent("Comentario: Se agregaron 3 equipos");
    expect(filas[1]).toHaveTextContent("Tarde");
    expect(filas[2]).toHaveTextContent("Omitida");
    expect(filas[2]).toHaveTextContent("Motivo: Inventario general");
  });

  it("en el historial, una fecha sin resolver dice «Sin resolver» en tinta, no «Atrasada»", async () => {
    const historial = [
      entrada({ fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", situacion: "atrasada", a_tiempo: null, completada_hora: null, completada_el: null, completada_por_nombre: null }),
      entrada({ fecha_original: "2026-11-04", fecha_efectiva: "2026-11-04", situacion: "sin_resolver", a_tiempo: null, completada_hora: null, completada_el: null, completada_por_nombre: null }),
    ];
    await abrir(ok(detalleSerie({ historial })));
    const filas = within(await screen.findByRole("list", { name: "Historial" })).getAllByRole("listitem");
    expect(within(filas[0]).getByText("Atrasada")).toHaveClass("marca-atraso");
    const marca = within(filas[1]).getByText("Sin resolver");
    expect(marca).toHaveClass("marca-sin-resolver");
    expect(marca).not.toHaveClass("marca-atraso");
    expect(filas[1]).not.toHaveTextContent("Pendiente");
  });

  describe("pausas", () => {
    it("una pausa vigente ofrece «Reanudar», que la cierra con la fecha de ayer", async () => {
      const conPausa = ok(detalleSerie({ pausas: [{ id: 3, desde: "2026-11-02", hasta: null }] }));
      const { usuario, llamadas } = await abrir(conPausa, { rutas: { "PATCH /api/series/1/pausas/3": { estado: 200, cuerpo: { id: 3, desde: "2026-11-02", hasta: "2026-11-09", quitada: false } } } });
      expect(await screen.findByText("Vigente")).toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "Reanudar" }));
      await vi.waitFor(() => expect(llamadas.some((l) => l.metodo === "PATCH")).toBe(true));
      expect(llamadas.find((l) => l.metodo === "PATCH")?.cuerpo).toStrictEqual({ hasta: "2026-11-09" });
      expect(await screen.findByRole("status")).toHaveTextContent("Actividad reanudada");
    });

    it("«Pausar» pide desde y hasta opcional; sin hasta no lo envía", async () => {
      const { usuario, llamadas } = await abrir(ok(detalleSerie()), { rutas: { "POST /api/series/1/pausas": { estado: 201, cuerpo: { id: 4, desde: "2026-11-10", hasta: null } } } });
      await usuario.click(await screen.findByRole("button", { name: "Pausar" }));
      const cuadro = screen.getByRole("dialog", { name: "Pausar la actividad" });
      expect(within(cuadro).getByLabelText("Desde")).toHaveValue("2026-11-10");
      expect(within(cuadro).getByLabelText("Hasta (opcional)")).toHaveValue("");
      await usuario.click(within(cuadro).getByRole("button", { name: "Pausar" }));
      await vi.waitFor(() => expect(llamadas.some((l) => l.metodo === "POST")).toBe(true));
      expect(llamadas.find((l) => l.metodo === "POST")?.cuerpo).toStrictEqual({ desde: "2026-11-10" });
    });

    it("el 422 en «hasta» se ve en su campo", async () => {
      const { usuario } = await abrir(ok(detalleSerie()), {
        rutas: { "POST /api/series/1/pausas": { estado: 422, cuerpo: { error: { codigo: "validacion", mensaje: "La fecha de fin no puede ser anterior a la de inicio", campo: "hasta" } } } },
      });
      await usuario.click(await screen.findByRole("button", { name: "Pausar" }));
      const cuadro = screen.getByRole("dialog", { name: "Pausar la actividad" });
      await usuario.type(within(cuadro).getByLabelText("Hasta (opcional)"), "2026-11-01");
      await usuario.click(within(cuadro).getByRole("button", { name: "Pausar" }));
      expect(await within(cuadro).findByText("La fecha de fin no puede ser anterior a la de inicio")).toBeInTheDocument();
      expect(within(cuadro).getByLabelText("Hasta (opcional)")).toHaveAttribute("aria-invalid", "true");
      expect(within(cuadro).getByLabelText("Hasta (opcional)")).toHaveFocus();
    });

    it("al reanudar una pausa que nunca llegó a aplicar (quitada) lo dice", async () => {
      const conPausa = ok(detalleSerie({ pausas: [{ id: 3, desde: "2026-11-10", hasta: null }] }));
      const { usuario } = await abrir(conPausa, { rutas: { "PATCH /api/series/1/pausas/3": { estado: 200, cuerpo: { id: 3, desde: "2026-11-10", hasta: "2026-11-09", quitada: true } } } });
      await usuario.click(await screen.findByRole("button", { name: "Reanudar" }));
      await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Pausa quitada: nunca llegó a aplicar. Actividad reanudada."));
    });

    describe("«Quitar» una pausa programada", () => {
      const programada = (hasta: string | null) => ok(detalleSerie({ pausas: [{ id: 3, desde: "2026-11-17", hasta }] }));

      it("pide confirmación con el foco en Cancelar; cancelar no llama a la API y devuelve el foco al botón", async () => {
        const { usuario, llamadas } = await abrir(programada("2026-11-20"));
        const quitar = await screen.findByRole("button", { name: "Quitar" });
        await usuario.click(quitar);
        const cuadro = screen.getByRole("alertdialog", { name: "¿Quitar la pausa del mar 17 nov al vie 20 nov?" });
        expect(cuadro).toHaveAccessibleDescription("Los días pausados volverán a contar.");
        expect(within(cuadro).getByRole("button", { name: "Cancelar" })).toHaveFocus();
        await usuario.click(within(cuadro).getByRole("button", { name: "Cancelar" }));
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(quitar).toHaveFocus();
        expect(llamadas.some((l) => l.metodo === "DELETE")).toBe(false);
      });

      it("sin fin, la pregunta habla de la pausa que empieza ese día; al confirmar envía DELETE y lo dice", async () => {
        const { usuario, llamadas } = await abrir(programada(null), { rutas: { "DELETE /api/series/1/pausas/3": { estado: 200, cuerpo: { ok: true } } } });
        await usuario.click(await screen.findByRole("button", { name: "Quitar" }));
        const cuadro = screen.getByRole("alertdialog", { name: "¿Quitar la pausa que empieza el mar 17 nov?" });
        await usuario.click(within(cuadro).getByRole("button", { name: "Quitar pausa" }));
        await vi.waitFor(() => expect(llamadas.filter((l) => l.metodo === "DELETE").map((l) => l.ruta)).toStrictEqual(["/api/series/1/pausas/3"]));
        await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Pausa quitada."));
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });

      it("si alguien más cambió las pausas (409), lo dice como aviso informativo, no como error", async () => {
        const { usuario } = await abrir(programada(null), { rutas: { "DELETE /api/series/1/pausas/3": CONFLICTO } });
        await usuario.click(await screen.findByRole("button", { name: "Quitar" }));
        await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Quitar pausa" }));
        const aviso = await screen.findByText("Alguien más cambió las pausas. Se actualizaron.", { selector: ".nota span" });
        expect(aviso).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
    });
  });

  it("la cabeza dice cuántas subtareas tiene, con «Subtareas:» para el lector", async () => {
    await abrir(ok(detalleSerie({ subtareas: [{ id: 40, titulo: "Descargar", orden: 1 }, { id: 41, titulo: "Cruzar", orden: 2 }] })));
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByText("2 subtareas").closest("li")).toHaveTextContent("Subtareas: 2 subtareas");
  });

  it("tras completar la ocurrencia se recargan el historial y las próximas fechas", async () => {
    const pendiente = item();
    const completada = item({ situacion: "completada", a_tiempo: true, completada_hora: "09:31", version: 1 });
    const antes = ok(detalleSerie({ ocurrencia: pendiente, proximas: [FECHA, "2026-11-11"] }));
    const despues = ok(
      detalleSerie({
        ocurrencia: completada,
        proximas: ["2026-11-11"],
        historial: [entrada({ fecha_original: FECHA, fecha_efectiva: FECHA, completada_el: FECHA, completada_hora: "09:31" })],
      }),
    );
    const { usuario, llamadas } = await abrir(antes, {
      ruta: `/actividad/1?fecha=${FECHA}`,
      rutas: { [`GET /api/series/1?fecha=${FECHA}`]: [antes, despues], [`PUT /api/series/1/ocurrencias/${FECHA}`]: { estado: 200, cuerpo: completada } },
    });
    await usuario.click(await screen.findByRole("button", { name: "Marcar como hecha" }));
    await vi.waitFor(() => expect(llamadas.filter((l) => l.ruta === `/api/series/1?fecha=${FECHA}`)).toHaveLength(2));
    const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
    await vi.waitFor(() => expect(within(proximas).getAllByRole("listitem")).toHaveLength(1));
    expect(within(screen.getByRole("list", { name: "Historial" })).getAllByRole("listitem")).toHaveLength(1);
  });

  describe("eliminar", () => {
    it("sin historial: «Se borrará por completo»", async () => {
      const { usuario } = await abrir(ok(detalleSerie()));
      await usuario.click(await screen.findByRole("button", { name: "Eliminar" }));
      const cuadro = screen.getByRole("alertdialog", { name: "¿Eliminar la actividad?" });
      expect(cuadro).toHaveTextContent("todavía no tiene nada registrado. Se borrará por completo.");
      expect(within(cuadro).queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("con historial: dejará de aparecer y su historial se conserva; quien no administra no ve la casilla", async () => {
      const { usuario } = await abrir(ok(detalleSerie({ historial: [entrada({})] })));
      await usuario.click(await screen.findByRole("button", { name: "Eliminar" }));
      const cuadro = screen.getByRole("alertdialog", { name: "¿Eliminar la actividad?" });
      expect(cuadro).toHaveTextContent("Dejará de aparecer en Hoy y en el calendario");
      expect(cuadro).toHaveTextContent("Lo ya completado u omitido se conserva");
      expect(within(cuadro).queryByRole("checkbox", { name: "Borrar también el historial" })).not.toBeInTheDocument();
    });

    it("el administrador ve «Borrar también el historial» sin marcar; marcada, envía definitivo y vuelve a Hoy con el aviso", async () => {
      const { usuario, llamadas } = await abrir(ok(detalleSerie({ historial: [entrada({})], permisos: { editar: true, resolver: true, borrar_definitivo: true } })), {
        yo: YO_ADMIN,
        rutas: { "DELETE /api/series/1?definitivo=1": { estado: 200, cuerpo: { ok: true, resultado: "borrada" } }, "GET /api/hoy": vistaHoy() },
      });
      await usuario.click(await screen.findByRole("button", { name: "Eliminar" }));
      const cuadro = screen.getByRole("alertdialog", { name: "¿Eliminar la actividad?" });
      const casilla = within(cuadro).getByRole("checkbox", { name: "Borrar también el historial" });
      expect(casilla).not.toBeChecked();
      await usuario.click(casilla);
      await usuario.click(within(cuadro).getByRole("button", { name: "Eliminar y borrar historial" }));
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
      expect(llamadas.some((l) => l.metodo === "DELETE" && l.ruta === "/api/series/1?definitivo=1")).toBe(true);
      expect((await screen.findAllByText("Actividad eliminada")).length).toBeGreaterThan(0);
    });

    it("sin marcar la casilla elimina sin definitivo", async () => {
      const { usuario, llamadas } = await abrir(ok(detalleSerie()), { rutas: { "DELETE /api/series/1": { estado: 200, cuerpo: { ok: true, resultado: "borrada" } }, "GET /api/hoy": vistaHoy() } });
      await usuario.click(await screen.findByRole("button", { name: "Eliminar" }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Eliminar" }));
      await vi.waitFor(() => expect(rutaActual()).toBe("/"));
      expect(llamadas.filter((l) => l.metodo === "DELETE").map((l) => l.ruta)).toStrictEqual(["/api/series/1"]);
    });

    it("cancelar no llama a la API y devuelve el foco al botón", async () => {
      const { usuario, llamadas } = await abrir(ok(detalleSerie()));
      const boton = await screen.findByRole("button", { name: "Eliminar" });
      await usuario.click(boton);
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(boton).toHaveFocus();
      expect(llamadas.some((l) => l.metodo === "DELETE")).toBe(false);
    });
  });

  it("una serie eliminada dice «Eliminada» y no tiene acciones", async () => {
    const eliminada = detalleSerie({ serie: serieDetalle({ eliminada: true }), proximas: [], ocurrencia: item() });
    await abrir(ok(eliminada), { ruta: `/actividad/1?fecha=${FECHA}`, rutas: { [`GET /api/series/1?fecha=${FECHA}`]: ok(eliminada) } });
    await screen.findByRole("heading", { level: 1, name: /Revisar el correo del turno/ });
    expect(screen.getByText("Eliminada")).toBeInTheDocument();
    for (const nombre of ["Pausar", "Eliminar", "Marcar como hecha", "Posponer…", "Omitir…", "Comentar", "Borrar definitivamente"]) {
      expect(screen.queryByRole("button", { name: nombre })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("link", { name: "Editar" })).not.toBeInTheDocument();
  });

  it("al administrador, una serie eliminada le ofrece «Borrar definitivamente»", async () => {
    const eliminada = detalleSerie({ serie: serieDetalle({ eliminada: true }), proximas: [], historial: [entrada({})], permisos: { editar: true, resolver: false, borrar_definitivo: true } });
    const { usuario, llamadas } = await abrir(ok(eliminada), { yo: YO_ADMIN, rutas: { "DELETE /api/series/1?definitivo=1": { estado: 200, cuerpo: { ok: true, resultado: "borrada" } }, "GET /api/hoy": vistaHoy() } });
    await usuario.click(await screen.findByRole("button", { name: "Borrar definitivamente" }));
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Borrar definitivamente" }));
    await vi.waitFor(() => expect(rutaActual()).toBe("/"));
    expect(llamadas.some((l) => l.metodo === "DELETE" && l.ruta === "/api/series/1?definitivo=1")).toBe(true);
  });

  describe("crítica 3", () => {
    it("la fecha y sus acciones van antes que la ficha de datos, y «Editar» junto al título", async () => {
      await abrir(ok(detalleSerie({ ocurrencia: item() })));
      const marcar = await screen.findByRole("button", { name: "Marcar como hecha" });
      const ficha = screen.getByText("Se repite");
      expect(marcar.compareDocumentPosition(ficha) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByRole("link", { name: "Editar" }).compareDocumentPosition(marcar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("el historial y las próximas fechas enlazan a su fecha; la pospuesta tacha la original", async () => {
      await abrir(ok(detalleSerie({ historial: [entrada({ pospuesta: true, fecha_efectiva: "2026-11-04", motivo: "Sin red" })], proximas: ["2026-11-12"] })));
      const historial = await screen.findByRole("list", { name: "Historial" });
      expect(within(historial).getByRole("link", { name: "mié 4 nov" })).toHaveAttribute("href", "/actividad/1?fecha=2026-11-03");
      expect(historial.querySelector("s")).toHaveTextContent("mar 3 nov");
      expect(within(historial).getByText("Pospuesta")).toBeInTheDocument();
      expect(within(screen.getByRole("list", { name: "Próximas fechas" })).getByRole("link", { name: "jue 12 nov" })).toHaveAttribute("href", "/actividad/1?fecha=2026-11-12");
    });

    it("una de una sola vez, sin nada por venir ni permiso, no pinta «Próximas fechas» ni «Pausas»", async () => {
      await abrir(ok(detalleSerie({ serie: serieDetalle({ regla_tipo: "unica" }), proximas: [], pausas: [], permisos: { editar: false, resolver: true, borrar_definitivo: false } })));
      await screen.findByRole("heading", { level: 2, name: "Historial" });
      expect(screen.queryByRole("heading", { name: "Próximas fechas" })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Pausas" })).not.toBeInTheDocument();
    });
  });
});

describe("DetalleActividad: fechas que movió el calendario", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // El domingo 8 de noviembre pasa al lunes 9; el domingo 15, al lunes 16.
  const movida = item({ fecha_original: "2026-11-08", fecha_efectiva: "2026-11-09", movida_por: "domingo" });
  const conMovida = () =>
    ok(
      detalleSerie({
        serie: serieDetalle({ regla_tipo: "mensual_dia", regla_dia_mes: 8 }),
        ocurrencia: movida,
        proximas: ["2026-11-16", "2026-12-08", "2027-01-11"],
        proximas_detalle: [
          { fecha: "2026-11-16", original: "2026-11-15", movida_por: "domingo" },
          { fecha: "2026-12-08", original: "2026-12-08", movida_por: null },
          { fecha: "2027-01-11", original: "2027-01-08", movida_por: null },
        ],
        proximas_cubiertas: [{ fecha: "2026-11-16", original: "2026-11-15", movida_por: "domingo", cubre_a: "Diego Robles", cubierta_por_nombre: "Ana López", cubierta_por_mi: false }],
        historial: [entrada({ fecha_original: "2026-10-31", fecha_efectiva: "2026-11-02", movida_por: "Día de Muertos" })],
      }),
    );
  const abrirMovida = () => abrir(conMovida(), { ruta: "/actividad/1?fecha=2026-11-08", rutas: { "GET /api/series/1?fecha=2026-11-08": conMovida() } });

  it("la tarjeta y el historial dicen por qué, sin «Pospuesta»", async () => {
    await abrirMovida();
    expect(await screen.findByText("Pasó del 8 de noviembre por ser domingo")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Historial" })).getByText("Pasó del 31 de octubre por Día de Muertos")).toBeInTheDocument();
    expect(screen.queryByText("Pospuesta")).not.toBeInTheDocument();
  });

  it("las próximas fechas muestran el día en que toca, enlazan con la original y dicen por qué", async () => {
    await abrirMovida();
    const proximas = await screen.findByRole("list", { name: "Próximas fechas" });
    expect(within(proximas).getAllByRole("listitem").map((li) => li.textContent)).toStrictEqual([
      "lun 16 novPasó del 15 de noviembre por ser domingo · La cubre Ana",
      "mar 8 dic",
      "lun 11 ene 2027Pasó del 8 de enero",
    ]);
    // La nota va en su renglón, dentro del enlace: un solo objetivo táctil.
    expect([...proximas.querySelectorAll("a .detalle__nota-fecha")].map((n) => n.textContent)).toStrictEqual(["Pasó del 15 de noviembre por ser domingo · La cubre Ana", "Pasó del 8 de enero"]);
    expect(within(proximas).getAllByRole("link").map((a) => a.getAttribute("href"))).toStrictEqual([
      "/actividad/1?fecha=2026-11-15",
      "/actividad/1?fecha=2026-12-08",
      "/actividad/1?fecha=2027-01-08",
    ]);
  });

  it("«Editar» propone como «Desde» el día en que toca y vuelve a la fecha original", async () => {
    const { usuario } = await abrirMovida();
    const editar = await screen.findByRole("link", { name: "Editar" });
    expect(editar).toHaveAttribute("href", "/actividad/1/editar?desde=2026-11-09");
    await usuario.click(editar);
    expect(await screen.findByRole("link", { name: "Volver al detalle" })).toHaveAttribute("href", "/actividad/1?fecha=2026-11-08");
    await usuario.click(screen.getByRole("radio", { name: "Desde una fecha en adelante" }));
    expect(screen.getByLabelText("Desde")).toHaveValue("2026-11-09");
  });
});
