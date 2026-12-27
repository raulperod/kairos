// Administración › Bitácora: periodo de 7 días por defecto, filtros por persona y tipo, entradas
// por día, "Cargar más" sin repetir, vacío, error y el enlace desde Administración.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EntradaBitacora, PaginaBitacora } from "../../api/auditoria";
import { conConsulta } from "../../api/actividades";
import type { Llamada, Simulada } from "../../pruebas/api";
import { simularApi, YO } from "../../pruebas/api";
import { esperarHoy, renderizarApp } from "../../pruebas/aplicacion";
import { cuenta, CUENTA_ADMIN, YO_ADMIN, YO_JEFE } from "../../pruebas/cuentas";
import type { Yo } from "../../sesion/ProveedorSesion";
// La pantalla se carga con `lazy()`. Importarla aquí evita que la primera prueba del archivo pague la
// transformación del módulo dentro del segundo que espera `findBy…` (fallaba con la máquina cargada).
import "./Bitacora";

const HOY = "2026-11-17";
const DESDE_7 = "2026-11-11";
const FALLO: Simulada = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } };

const IVAN = cuenta({ id: 9, nombre: "Iván Ruiz", rol: "jefe" });
const CUENTAS: Simulada = { estado: 200, cuerpo: [cuenta(), IVAN, CUENTA_ADMIN] };

/** `GET /api/auditoria` con los parámetros en el orden en que los arma el cliente. */
const aud = (extra: [string, string][] = [], desde = DESDE_7, hasta = HOY) =>
  `GET ${conConsulta("/api/auditoria", [["desde", desde], ["hasta", hasta], ...extra])}`;
const rutasBitacora = (llamadas: Llamada[]) => llamadas.filter((l) => l.ruta.startsWith("/api/auditoria")).map((l) => l.ruta);

function entrada(parcial: Partial<EntradaBitacora> = {}): EntradaBitacora {
  return {
    id: 100,
    creado_en: "2026-11-17T16:24:00Z",
    fecha: HOY,
    hora: "10:24",
    usuario_id: 7,
    usuario_nombre: "Ana López",
    accion: "ocurrencia.completar",
    entidad: "ocurrencia",
    entidad_id: 55,
    detalle: { serie_id: 12, fecha_original: HOY },
    nombres: { equipo: null, categoria: null, cuenta: null, actividad: "Revisar alertas", responsables: [] },
    ...parcial,
  };
}

const pagina = (entradas: EntradaBitacora[], siguiente: number | null = null): Simulada => ({ estado: 200, cuerpo: { entradas, siguiente } satisfies PaginaBitacora });

/** `n` entradas de inicio de sesión con ids descendentes desde `desde`. */
const sesiones = (desde: number, n: number) =>
  Array.from({ length: n }, (_, i) => entrada({ id: desde - i, accion: "sesion.inicio", entidad: "usuario", entidad_id: 7, detalle: {}, hora: "09:00" }));

/** Abre la bitácora con el reloj del navegador el martes 17 de noviembre de 2026 a las 9:30. */
async function abrir(rutas: Parameters<typeof simularApi>[0], yo: Yo = YO_ADMIN, ruta = "/administracion/bitacora") {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 17, 9, 30));
  const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: yo }, "GET /api/usuarios": CUENTAS, ...rutas });
  const app = renderizarApp(ruta);
  return { ...api, ...app };
}

/** Las entradas de la bitácora (sin los destinos de la navegación). */
const entradas = () => within(screen.getByRole("main")).getAllByRole("listitem");

afterEach(() => {
  vi.useRealTimers();
});

describe("Bitácora", () => {
  it("por defecto pide los últimos 7 días y muestra las entradas por día, con quien actúa en negrita", async () => {
    const { llamadas } = await abrir({
      [aud()]: pagina([
        entrada(),
        entrada({ id: 99, hora: "09:41", accion: "sesion.inicio", entidad: "usuario", entidad_id: 7, detalle: {} }),
        entrada({ id: 80, fecha: "2026-11-16", hora: "17:05", accion: "serie.crear", entidad: "serie", entidad_id: 41, detalle: {} }),
      ]),
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Martes 17 de noviembre · Hoy" })).toBeInTheDocument();
    expect(screen.getByLabelText("Desde")).toHaveValue(DESDE_7);
    expect(screen.getByLabelText("Hasta")).toHaveValue(HOY);
    expect(screen.getByLabelText("Persona")).toHaveValue("");
    expect(screen.getByLabelText("Tipo")).toHaveValue("");
    expect(rutasBitacora(llamadas)).toEqual([aud().slice(4)]);
    expect(screen.getByText("Del miércoles 11 al martes 17 de noviembre, lo más reciente primero.")).toBeInTheDocument();

    const hoy = screen.getByRole("region", { name: "Martes 17 de noviembre · Hoy" });
    const filas = within(hoy).getAllByRole("listitem");
    expect(filas.map((f) => f.textContent)).toEqual([`10:24Ana López completó «Revisar alertas» del 17 nov.`, "09:41Ana López inició sesión."]);
    expect(within(filas[0]).getByText("Ana López").tagName).toBe("STRONG");
    expect(within(filas[0]).getByRole("link", { name: "Revisar alertas" })).toHaveAttribute("href", `/actividad/12?fecha=${HOY}`);
    const lunes = screen.getByRole("region", { name: "Lunes 16 de noviembre" });
    expect(within(lunes).getByRole("link", { name: "Revisar alertas" })).toHaveAttribute("href", "/actividad/41");
    // Sin más páginas: no hay botón.
    expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument();
  });

  it("la entrada rechazada y la cuenta bloqueada se distinguen con negrita (y su nota), no con color", async () => {
    await abrir({
      [aud()]: pagina([
        entrada({ id: 3, accion: "sesion.fallo", usuario_id: null, usuario_nombre: null, entidad_id: null, detalle: { motivo: "cuenta_inexistente", correo_access: "visitante@ejemplo.com" } }),
        entrada({ id: 2, accion: "sesion.bloqueo", usuario_id: 9, usuario_nombre: "Iván Ruiz", creado_en: "2026-11-17T14:30:00Z", detalle: { hasta: "2026-11-17T14:45:00Z" } }),
      ]),
    });
    const rechazada = (await screen.findByText("Entrada rechazada")).closest("li") as HTMLElement;
    expect(within(rechazada).getByText("Entrada rechazada").tagName).toBe("STRONG");
    expect(rechazada).toHaveTextContent("Correo con el que pasó el acceso de la red: visitante@ejemplo.com");
    const bloqueada = screen.getByText("Cuenta bloqueada").closest("li") as HTMLElement;
    expect(bloqueada).toHaveTextContent("Cuenta bloqueada 15 minutos: Iván Ruiz.");
    expect(within(bloqueada).getByText("Iván Ruiz").tagName).toBe("STRONG");
  });

  it("«Cargar más» pide la página siguiente con `antes` y la agrega sin repetir", async () => {
    const primera = sesiones(150, 50);
    // La segunda trae repetida la última de la primera (p. ej. por una carrera) y dos nuevas.
    const segunda = [primera[49], ...sesiones(100, 2)];
    const { llamadas, usuario } = await abrir({
      [aud()]: pagina(primera, 101),
      [aud([["antes", "101"]])]: pagina(segunda, null),
    });
    const boton = await screen.findByRole("button", { name: "Cargar más" });
    expect(screen.getByText("Se ven 50 entradas. Hay más en este periodo.")).toBeInTheDocument();
    await usuario.click(boton);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Cargar más" })).not.toBeInTheDocument());
    expect(rutasBitacora(llamadas)).toEqual([aud().slice(4), aud([["antes", "101"]]).slice(4)]);
    expect(entradas()).toHaveLength(52);
    expect(screen.getByText("Se ven las 52 entradas del periodo.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Se ven 52 entradas.");
  });

  it("si «Cargar más» falla, las entradas se quedan y se puede reintentar", async () => {
    const { usuario } = await abrir({
      [aud()]: pagina(sesiones(150, 50), 101),
      [aud([["antes", "101"]])]: [FALLO, pagina(sesiones(100, 1))],
    });
    await usuario.click(await screen.findByRole("button", { name: "Cargar más" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar más entradas");
    expect(entradas()).toHaveLength(50);
    await usuario.click(screen.getByRole("button", { name: "Cargar más" }));
    await waitFor(() => expect(entradas()).toHaveLength(51));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("vacío: lo dice, y con filtros ofrece quitarlos", async () => {
    const { usuario, llamadas } = await abrir({
      [aud()]: pagina([]),
      [aud([["usuario", "9"]])]: pagina([]),
    });
    expect(await screen.findByText("No hay entradas en este periodo")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar filtros" })).not.toBeInTheDocument();
    await usuario.selectOptions(await screen.findByLabelText("Persona"), "Iván Ruiz");
    expect(await screen.findByText("Nada de Iván Ruiz en este periodo")).toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Quitar filtros" }));
    await waitFor(() => expect(screen.getByLabelText("Persona")).toHaveValue(""));
    expect(rutasBitacora(llamadas).at(-1)).toBe(aud().slice(4));
  });

  it("error: lo dice con su motivo y «Reintentar» vuelve a pedir", async () => {
    const { usuario, llamadas } = await abrir({ [aud()]: [FALLO, pagina([entrada()])] });
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudo cargar la bitácora");
    await usuario.click(within(alerta).getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("link", { name: "Revisar alertas" })).toBeInTheDocument();
    expect(rutasBitacora(llamadas)).toHaveLength(2);
  });

  it("el año a medio teclear no pide nada; al salir del campo incompleto vuelve la fecha puesta", async () => {
    const { llamadas } = await abrir({ [aud()]: pagina([entrada()]) });
    const desde = await screen.findByLabelText("Desde");
    await waitFor(() => expect(rutasBitacora(llamadas)).toHaveLength(1));
    for (const anio of ["0002", "0020", "0202"]) fireEvent.change(desde, { target: { value: `${anio}-11-01` } });
    expect(desde).toHaveValue("0202-11-01");
    fireEvent.blur(desde);
    expect(desde).toHaveValue(DESDE_7);
    expect(rutasBitacora(llamadas)).toHaveLength(1);
  });

  it("los periodos de un toque cambian la consulta", async () => {
    const { usuario, llamadas } = await abrir({ [aud()]: pagina([entrada()]), [aud([], HOY, HOY)]: pagina([entrada()]) });
    await usuario.click(await screen.findByRole("button", { name: /Periodo y filtros/ }));
    await usuario.click(screen.getByRole("button", { name: "Hoy", pressed: false }));
    await waitFor(() => expect(rutasBitacora(llamadas)).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Hoy", pressed: true })).toBeInTheDocument();
  });

  it("persona (de la lista de cuentas) y tipo van a la consulta", async () => {
    const { usuario, llamadas } = await abrir({
      [aud()]: pagina([entrada()]),
      [aud([["usuario", "9"]])]: pagina([entrada()]),
      [aud([["usuario", "9"], ["grupo", "sesiones"]])]: pagina([entrada()]),
    });
    await usuario.click(await screen.findByRole("button", { name: /Periodo y filtros/ }));
    const persona = await screen.findByLabelText("Persona");
    await waitFor(() => expect(within(persona).getAllByRole("option").map((o) => o.textContent)).toEqual(["Todas", "Ana López", "Iván Ruiz", "Raúl Pérez"]));
    expect(within(screen.getByLabelText("Tipo")).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Todos",
      "Todos los cambios",
      "Sesiones",
      "Consultas y exportaciones",
      "Cuentas",
      "Actividades",
      "Fechas de actividades",
      "Categorías",
      "Conexiones de IA",
      "Ausencias",
      "Festivos",
      "Respaldo",
    ]);
    await usuario.selectOptions(persona, "Iván Ruiz");
    await usuario.selectOptions(screen.getByLabelText("Tipo"), "Sesiones");
    await waitFor(() => expect(rutasBitacora(llamadas).at(-1)).toBe(aud([["usuario", "9"], ["grupo", "sesiones"]]).slice(4)));
  });

  it("con nombres: la categoría y el equipo entre comillas, y la actividad con el enlace solo en su título", async () => {
    await abrir({
      [aud()]: pagina([
        entrada({ id: 3, accion: "categoria.crear", entidad: "categoria", entidad_id: 5, detalle: { equipo_id: 2 }, nombres: { equipo: "Equipo Soporte", categoria: "Redes", cuenta: null, actividad: null, responsables: [] } }),
        entrada({ id: 2, accion: "serie.editar", entidad: "serie", entidad_id: 12, detalle: { campos: ["titulo"] }, nombres: { equipo: null, categoria: null, cuenta: null, actividad: "Verificar respaldo", responsables: [] } }),
      ]),
    });
    await screen.findByText("Se ven 2 entradas.");
    const categoria = entradas()[0];
    expect(categoria).toHaveTextContent("Ana López creó la categoría «Redes» del equipo «Equipo Soporte».");
    expect(within(categoria).queryByRole("link")).not.toBeInTheDocument();
    const actividad = entradas()[1];
    expect(actividad).toHaveTextContent("Ana López editó la actividad «Verificar respaldo».Cambió: título.");
    const enlace = within(actividad).getByRole("link");
    expect(enlace).toHaveTextContent(/^Verificar respaldo$/);
    expect(enlace).toHaveAttribute("href", "/actividad/12");
  });

  it("lo que ya no existe sale por su número y sin enlace", async () => {
    await abrir({
      [aud()]: pagina([
        entrada({ accion: "serie.eliminar", entidad: "serie", entidad_id: 7, detalle: { resultado: "borrada", definitivo: true }, nombres: { equipo: null, categoria: null, cuenta: null, actividad: null, responsables: [] } }),
      ]),
    });
    await screen.findByText("Se ve 1 entrada.");
    expect(entradas()[0]).toHaveTextContent("Ana López eliminó la actividad n.º 7.");
    expect(within(entradas()[0]).queryByRole("link")).not.toBeInTheDocument();
  });

  it("«Entrada rechazada» y «Cuenta bloqueada» no tienen forma de enlace", async () => {
    await abrir({
      [aud()]: pagina([
        entrada({ id: 3, accion: "sesion.fallo", usuario_id: null, usuario_nombre: null, entidad_id: null, detalle: { motivo: "cuenta_inexistente" }, nombres: { equipo: null, categoria: null, cuenta: null, actividad: null, responsables: [] } }),
        entrada({ id: 2, accion: "sesion.bloqueo", usuario_id: 9, usuario_nombre: "Iván Ruiz", detalle: {}, nombres: { equipo: null, categoria: null, cuenta: null, actividad: null, responsables: [] } }),
      ]),
    });
    const rechazada = (await screen.findByText("Entrada rechazada")).closest("li") as HTMLElement;
    expect(within(rechazada).queryByRole("link")).not.toBeInTheDocument();
    expect(within(screen.getByText("Cuenta bloqueada").closest("li") as HTMLElement).queryByRole("link")).not.toBeInTheDocument();
    expect(document.querySelectorAll("a[href] strong, strong a")).toHaveLength(0);
  });

  it("«Solo cambios» pide `grupo=cambios`, se marca, lo dice la frase y se apaga al elegir otro tipo", async () => {
    const { usuario, llamadas } = await abrir({
      [aud()]: pagina([entrada()]),
      [aud([["grupo", "cambios"]])]: pagina([entrada()]),
      [aud([["grupo", "sesiones"]])]: pagina([entrada()]),
    });
    const atajo = await screen.findByRole("button", { name: "Solo cambios" });
    expect(atajo).toHaveAttribute("aria-pressed", "false");
    expect(atajo).toHaveAccessibleDescription("Todo menos sesiones, consultas y respaldos");
    await usuario.click(atajo);
    await waitFor(() => expect(rutasBitacora(llamadas).at(-1)).toBe(aud([["grupo", "cambios"]]).slice(4)));
    expect(screen.getByRole("button", { name: "Solo cambios" })).toHaveAttribute("aria-pressed", "true");
    // Es el mismo filtro que «Todos los cambios» en Tipo.
    expect(screen.getByLabelText("Tipo")).toHaveValue("cambios");
    expect(screen.getByText("Del miércoles 11 al martes 17 de noviembre, sin sesiones, consultas ni respaldos, lo más reciente primero.")).toBeInTheDocument();
    await usuario.selectOptions(screen.getByLabelText("Tipo"), "Sesiones");
    await waitFor(() => expect(rutasBitacora(llamadas).at(-1)).toBe(aud([["grupo", "sesiones"]]).slice(4)));
    expect(screen.getByRole("button", { name: "Solo cambios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Del miércoles 11 al martes 17 de noviembre, lo más reciente primero.")).toBeInTheDocument();
  });

  it("«Solo cambios» vuelve a apagarse con otro toque y «Todos los cambios» lo enciende", async () => {
    const { usuario, llamadas } = await abrir({
      [aud()]: pagina([entrada()]),
      [aud([["grupo", "cambios"]])]: pagina([entrada()]),
    });
    await usuario.selectOptions(await screen.findByLabelText("Tipo"), "Todos los cambios");
    await waitFor(() => expect(screen.getByRole("button", { name: "Solo cambios" })).toHaveAttribute("aria-pressed", "true"));
    await usuario.click(screen.getByRole("button", { name: "Solo cambios" }));
    await waitFor(() => expect(rutasBitacora(llamadas).at(-1)).toBe(aud().slice(4)));
    expect(screen.getByLabelText("Tipo")).toHaveValue("");
  });

  it("«Hasta» antes de «Desde»: el error va en su campo y no se pide nada", async () => {
    const { llamadas } = await abrir({ [aud()]: pagina([entrada()]) });
    await screen.findByRole("link", { name: "Revisar alertas" });
    const hasta = screen.getByLabelText("Hasta");
    fireEvent.change(hasta, { target: { value: "2026-11-01" } });
    expect(hasta).toHaveAccessibleDescription("«Hasta» no puede ser anterior a «Desde».");
    expect(hasta).toHaveAttribute("aria-invalid", "true");
    expect(rutasBitacora(llamadas)).toHaveLength(1);
  });
});

describe("Administración › enlace a la bitácora", () => {
  it("el administrador ve «Bitácora» arriba, junto a los saltos", async () => {
    await abrir({ "GET /api/equipos": { estado: 200, cuerpo: [] } }, YO_ADMIN, "/administracion");
    expect(await screen.findByRole("link", { name: "Bitácora" })).toHaveAttribute("href", "/administracion/bitacora");
  });

  it("un miembro no llega a Administración ni ve el enlace", async () => {
    await abrir({}, YO, "/administracion");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Bitácora" })).not.toBeInTheDocument();
  });

  it("un jefe (que no es administración) no ve el enlace", async () => {
    await abrir({ "GET /api/personas": { estado: 200, cuerpo: [] }, "GET /api/categorias?equipo=1": { estado: 200, cuerpo: [] } }, YO_JEFE, "/administracion");
    expect(await screen.findByRole("heading", { level: 1, name: "Administración" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: /^Categorías/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Bitácora" })).not.toBeInTheDocument();
  });
});
