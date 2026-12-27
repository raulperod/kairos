// Tareas de varios responsables y del equipo entero (`a_cargo`): alta, permisos, Hoy, vista de
// equipo, pertenencias y corte. "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { type SesionSembrada, sembrarCategoria, sembrarEquipo, sembrarOcurrencia } from "./semillas";
import {
  type Cuadrilla,
  type Item,
  type VistaCalendario,
  type VistaHoy,
  aCargoDe,
  aCargoEquipo,
  como,
  crearSerie,
  cuadrilla,
  errorDe,
  hoyDe,
  personas,
  resolver,
} from "./actividades";

const LENTA = 60_000;

interface Estadisticas {
  total: { esperadas: number; completadas: number; sin_resolver: number; [clave: string]: unknown };
  [clave: string]: unknown;
}

interface Detalle {
  serie: Record<string, unknown>;
  historial: { fecha_original: string; situacion: string; completada_por_nombre: string | null }[];
}

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-10", ...extra };
}

/** Estado, código y campo de un error. */
async function error(r: Response): Promise<[number, string, string | undefined]> {
  const e = await errorDe(r);
  return [r.status, e.codigo, e.campo];
}

/** Las filas de la serie `serieId` en una lista de `Item`. */
function deLaSerie(items: Item[], serieId: number): Item[] {
  return items.filter((i) => i.serie_id === serieId);
}

async function obtener<T>(quien: SesionSembrada, ruta: string): Promise<T> {
  const r = await como(quien, "GET", ruta);
  expect(r.status, ruta).toBe(200);
  return r.json();
}

function hoyCon(quien: SesionSembrada, consulta: string): Promise<VistaHoy> {
  return obtener(quien, `/api/hoy${consulta}`);
}

/** `PATCH /api/usuarios/:id` por el administrador de la cuadrilla (exige 200). */
async function editarCuenta(id: number, cambios: Record<string, unknown>): Promise<void> {
  const r = await como(c.admin, "PATCH", `/api/usuarios/${id}`, cambios);
  expect(r.status, await r.clone().text()).toBe(200);
}

function contarSeries(titulo: string): number {
  return Number(sql(`SELECT count(*) AS n FROM series WHERE titulo = ${lit(titulo)}`)[0].n);
}

describe("a cargo de varias personas o del equipo", () => {
  it("el jefe crea una tarea para dos miembros: a los dos les sale en Hoy y cualquiera la completa", async () => {
    const [yola] = await personas([{ nombre: "Yola Compañera", equipoId: c.equipo1 }]);
    const s = await crearSerie(c.jefe1, diaria("Entre dos", { a_cargo: { personas: [yola.id, c.miembro1.id] } }));
    const esperado = aCargoDe([c.miembro1.id, "Beto Miembro Uno"], [yola.id, "Yola Compañera"]);
    expect(s).toMatchObject({ a_cargo: esperado, equipo_id: c.equipo1, creador_id: c.jefe1.id });
    const [fila] = sql(`SELECT para_equipo, (SELECT count(*) FROM responsables_serie WHERE serie_id = ${lit(s.id)}) AS n
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ para_equipo: 0, n: 2 });
    for (const quien of [c.miembro1, yola]) {
      const [item] = deLaSerie((await hoyDe(quien)).del_dia, s.id);
      expect(item, String(quien.id)).toMatchObject({
        situacion: "pendiente", a_cargo: esperado, asignada: true, puede_resolver: true, puede_editar: false,
      });
    }
    const r = await resolver(c.miembro1, s.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(r.status, await r.clone().text()).toBe(200);
    // Una sola tarea: Yola la ve completada, y por quién.
    const [deYola] = deLaSerie((await hoyDe(yola)).del_dia, s.id);
    expect(deYola).toMatchObject({ situacion: "completada", version: 1 });
    const detalle = await obtener<Detalle>(yola, `/api/series/${s.id}`);
    expect(detalle.historial).toEqual([
      expect.objectContaining({
        fecha_original: "2026-11-10", situacion: "completada", completada_por_nombre: "Beto Miembro Uno",
      }),
    ]);
    // Ya completada, Yola no puede volver a completarla con la versión vieja.
    expect((await resolver(yola, s.id, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(409);
  }, LENTA);

  it("A completa una tarea compartida: en el Hoy de B el ítem trae completada_por con el id y el nombre de A", async () => {
    const [zoe] = await personas([{ nombre: "Zoe Compañera", equipoId: c.equipo1 }]);
    const s = await crearSerie(c.jefe1, diaria("Quién la marcó", { a_cargo: { personas: [zoe.id, c.miembro1.id] } }));
    const [antes] = deLaSerie((await hoyDe(zoe)).del_dia, s.id);
    expect(antes).toMatchObject({ situacion: "pendiente", completada_por: null });
    const r = await resolver(c.miembro1, s.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(r.status, await r.clone().text()).toBe(200);
    const quien = { id: c.miembro1.id, nombre: "Beto Miembro Uno" };
    // La respuesta del PUT ya lo dice.
    expect(await r.json()).toMatchObject({ situacion: "completada", completada_por: quien });
    const [deZoe] = deLaSerie((await hoyDe(zoe)).del_dia, s.id);
    expect(deZoe).toMatchObject({ situacion: "completada", completada_por: quien });
    // Reabierta, ya no dice quién.
    const reabrir = await resolver(zoe, s.id, "2026-11-10", { accion: "reabrir", version: 1 });
    expect(reabrir.status, await reabrir.clone().text()).toBe(200);
    expect(await reabrir.json()).toMatchObject({ situacion: "pendiente", completada_por: null });
  }, LENTA);

  it("un miembro no puede crear una tarea para varios ni para el equipo", async () => {
    const titulo = "Miembro reparte";
    for (const a_cargo of [{ personas: [c.miembro1.id, c.jefe1.id] }, { equipo: c.equipo1 }]) {
      const r = await como(c.miembro1, "POST", "/api/series", diaria(titulo, { a_cargo }));
      expect((await error(r)).slice(0, 2), JSON.stringify(a_cargo)).toEqual([403, "sin_permiso"]);
    }
    expect(contarSeries(titulo)).toBe(0);
  });

  it("el admin no puede mezclar personas de dos equipos", async () => {
    const titulo = "Dos equipos";
    for (const quien of [c.admin, c.jefe1]) {
      const r = await como(quien, "POST", "/api/series", diaria(titulo, {
        a_cargo: { personas: [c.miembro1.id, c.miembro2.id] },
      }));
      expect((await error(r)).slice(0, 2), String(quien.id)).toEqual([403, "sin_permiso"]);
    }
    // El jefe tampoco asigna al equipo de otro.
    const ajeno = await como(c.jefe1, "POST", "/api/series", diaria(titulo, { a_cargo: { equipo: c.equipo2 } }));
    expect((await error(ajeno)).slice(0, 2)).toEqual([403, "sin_permiso"]);
    expect(contarSeries(titulo)).toBe(0);
  });

  it("una persona inexistente o inactiva, o un equipo que no existe: 422 en a_cargo para el admin, 403 para el jefe", async () => {
    const titulo = "No existe";
    for (const a_cargo of [
      { personas: [c.miembro1.id, 999_999_999] },
      { personas: [c.miembro1.id, c.inactiva.id] },
      { personas: [999_999_999] },
      { equipo: 999_999_999 },
    ]) {
      const delAdmin = await como(c.admin, "POST", "/api/series", diaria(titulo, { a_cargo }));
      expect(await error(delAdmin), JSON.stringify(a_cargo)).toEqual([422, "validacion", "a_cargo"]);
      const delJefe = await como(c.jefe1, "POST", "/api/series", diaria(titulo, { a_cargo }));
      expect((await error(delJefe)).slice(0, 2), JSON.stringify(a_cargo)).toEqual([403, "sin_permiso"]);
    }
    expect(contarSeries(titulo)).toBe(0);
  }, LENTA);

  it("tarea del equipo entero: un miembro que entra después no ve las fechas anteriores a su llegada ni le salen atrasadas de antes", async () => {
    // Un equipo propio: sus estadísticas solo cuentan esta serie.
    const equipo = sembrarEquipo("Equipo de llegada");
    const [olga, nora] = await personas([
      { nombre: "Olga Antigua", equipoId: equipo },
      { nombre: "Nora Recién Llegada", equipoId: equipo, desdeEquipo: "2026-11-08" },
    ]);
    const s = await crearSerie(c.admin, diaria("Ronda del equipo", {
      fecha_inicio: "2026-11-01", arrastrar: true, a_cargo: { equipo },
    }));
    expect(s).toMatchObject({ a_cargo: aCargoEquipo(equipo, "Equipo de llegada"), equipo_id: equipo });
    // Quien ya estaba arrastra la racha desde el 1.
    const [deOlga] = deLaSerie((await hoyDe(olga)).del_dia, s.id);
    expect(deOlga.atraso).toEqual({ desde: "2026-11-01", fechas: 9 });
    // Nora arrastra solo desde su llegada (el 8 y el 9 sin resolver); nada anterior al 8.
    const hoy = await hoyDe(nora);
    const [suya] = deLaSerie(hoy.del_dia, s.id);
    expect(suya).toMatchObject({ situacion: "pendiente", puede_resolver: true, a_cargo: aCargoEquipo(equipo, "Equipo de llegada") });
    expect(suya.atraso).toEqual({ desde: "2026-11-08", fechas: 2 });
    expect(deLaSerie(hoy.atrasadas, s.id).filter((i) => i.fecha_original < "2026-11-08")).toEqual([]);
    const calendario = await obtener<VistaCalendario>(nora, "/api/calendario?desde=2026-11-01&hasta=2026-11-10");
    const fechas = deLaSerie(calendario.items, s.id).map((i) => i.fecha_original).sort();
    expect(fechas).toEqual(["2026-11-08", "2026-11-09", "2026-11-10"]);
    const estadisticas = await obtener<Estadisticas>(nora, "/api/estadisticas?desde=2026-11-01&hasta=2026-11-09");
    expect(estadisticas.total.esperadas).toBe(2);
  }, LENTA);

  it("el detalle de una del equipo entero dice el nombre del equipo y cuántas personas activas tiene hoy", async () => {
    const equipo = sembrarEquipo("Equipo que se cuenta");
    const [rita] = await personas([
      { nombre: "Rita Cuenta", equipoId: equipo },
      { nombre: "Saúl Cuenta", equipoId: equipo },
    ]);
    const s = await crearSerie(c.admin, diaria("Ronda contada", { fecha_inicio: "2026-11-01", a_cargo: { equipo } }));
    const d = await obtener<{ serie: { equipo_nombre: string | null }; personas_del_equipo: number | null }>(rita, `/api/series/${s.id}`);
    expect(d.serie.equipo_nombre).toBe("Equipo que se cuenta");
    expect(d.personas_del_equipo).toBe(2);
  }, LENTA);

  it("quien sale del equipo conserva en sus estadísticas las fechas en que estaba", async () => {
    // Equipos propios: sus estadísticas solo cuentan esta serie.
    const salida = sembrarEquipo("Equipo de salida");
    const destino = sembrarEquipo("Equipo de destino");
    const [sal] = await personas([{ nombre: "Salvador Se Va", equipoId: salida }]);
    const s = await crearSerie(c.admin, {
      titulo: "Bitácora del equipo de salida", regla_tipo: "diaria", regla_intervalo: 1,
      fecha_inicio: "2026-11-01", a_cargo: { equipo: salida },
    });
    sembrarOcurrencia({
      serieId: s.id, fechaOriginal: "2026-11-05", estado: "completada",
      completadaEn: "2026-11-05T18:00:00Z", completadaPor: sal.id,
    });
    // Hoy (10) pasa al equipo de destino: su pertenencia al de salida termina ayer.
    await editarCuenta(sal.id, { equipo_id: destino });
    expect(sql(`SELECT equipo_id, desde, hasta FROM pertenencias WHERE usuario_id = ${lit(sal.id)} ORDER BY id`)).toEqual([
      { equipo_id: salida, desde: "2026-01-01", hasta: "2026-11-09" },
      { equipo_id: destino, desde: "2026-11-10", hasta: null },
    ]);
    const pasadas = await obtener<Estadisticas>(c.admin, `/api/estadisticas?desde=2026-11-01&hasta=2026-11-09&usuario=${sal.id}`);
    expect(pasadas.total).toMatchObject({ esperadas: 9, completadas: 1 });
    // Desde hoy ya no le cuenta, ni sale en su Hoy ni en su lista de series.
    const desdeHoy = await obtener<Estadisticas>(c.admin, `/api/estadisticas?desde=2026-11-10&hasta=2026-11-10&usuario=${sal.id}`);
    expect(desdeHoy.total.esperadas).toBe(0);
    expect(deLaSerie((await hoyDe(sal)).del_dia, s.id)).toEqual([]);
    const lista = await obtener<{ id: number }[]>(sal, "/api/series");
    expect(lista.map((x) => x.id)).not.toContain(s.id);
    // Volver a enviar el mismo equipo no toca sus pertenencias.
    await editarCuenta(sal.id, { equipo_id: destino });
    expect(Number(sql(`SELECT count(*) AS n FROM pertenencias WHERE usuario_id = ${lit(sal.id)}`)[0].n)).toBe(2);
  }, LENTA);

  it("quien sale del equipo no arrastra a su Hoy la última fecha sin resolver del equipo anterior", async () => {
    // Equipos propios: sus estadísticas solo cuentan esta serie.
    const salida = sembrarEquipo("Equipo que se deja");
    const destino = sembrarEquipo("Equipo al que se llega");
    const [rita] = await personas([{ nombre: "Rita Se Muda", equipoId: salida }]);
    const s = await crearSerie(c.admin, diaria("Guardia del equipo que se deja", {
      fecha_inicio: "2026-11-01", arrastrar: true, a_cargo: { equipo: salida },
    }));
    // Hoy (10) pasa al de destino con el 9 (y todo lo anterior) sin resolver.
    await editarCuenta(rita.id, { equipo_id: destino });
    expect(sql(`SELECT equipo_id, hasta FROM pertenencias WHERE usuario_id = ${lit(rita.id)} ORDER BY id`)).toEqual([
      { equipo_id: salida, hasta: "2026-11-09" },
      { equipo_id: destino, hasta: null },
    ]);
    const hoy = await hoyDe(rita);
    expect(deLaSerie(hoy.del_dia, s.id)).toEqual([]);
    expect(deLaSerie(hoy.atrasadas, s.id)).toEqual([]);
    // Sus cifras del periodo en que estaba siguen contando.
    const pasadas = await obtener<Estadisticas>(c.admin, `/api/estadisticas?desde=2026-11-01&hasta=2026-11-09&usuario=${rita.id}`);
    expect(pasadas.total).toMatchObject({ esperadas: 9, completadas: 0 });
  }, LENTA);

  it("con los responsables ya en equipos distintos, cortar sin cambiar la lista o editar la categoría conserva el equipo de la serie", async () => {
    const uno = sembrarEquipo("Equipo que se parte");
    const otro = sembrarEquipo("Equipo de al lado");
    const categoria = sembrarCategoria(uno, "Del equipo que se parte");
    const [quique, quina] = await personas([
      { nombre: "Quique Se Queda", equipoId: uno },
      { nombre: "Quina Se Va", equipoId: uno },
    ]);
    const s = await crearSerie(c.admin, diaria("Compartida que se parte", {
      categoria_id: categoria, a_cargo: { personas: [quique.id, quina.id] },
    }));
    await editarCuenta(quina.id, { equipo_id: otro });
    const editada = await como(c.admin, "PATCH", `/api/series/${s.id}`, { categoria_id: categoria });
    expect(editada.status, await editada.clone().text()).toBe(200);
    const r = await como(c.admin, "POST", `/api/series/${s.id}/cortar`, { desde: "2026-11-12", hora: "09:00" });
    expect(r.status, await r.clone().text()).toBe(201);
    const nueva: { id: number } = await r.json();
    expect(sql(`SELECT equipo_id, categoria_id FROM series WHERE id = ${lit(nueva.id)}`)).toEqual([
      { equipo_id: uno, categoria_id: categoria },
    ]);
  }, LENTA);

  it("en la vista de equipo una tarea compartida sale una sola vez", async () => {
    const [tere] = await personas([{ nombre: "Tere Tercera", equipoId: c.equipo1 }]);
    const compartida = await crearSerie(c.jefe1, diaria("Compartida por tres", {
      a_cargo: { personas: [c.jefe1.id, c.miembro1.id, tere.id] },
    }));
    const delEquipo = await crearSerie(c.jefe1, diaria("Del equipo, una vez", { a_cargo: { equipo: c.equipo1 } }));
    const hoy = await hoyCon(c.jefe1, `?equipo=${c.equipo1}`);
    expect(deLaSerie(hoy.del_dia, compartida.id)).toHaveLength(1);
    expect(deLaSerie(hoy.del_dia, delEquipo.id)).toHaveLength(1);
    const calendario = await obtener<VistaCalendario>(c.jefe1, `/api/calendario?desde=2026-11-10&hasta=2026-11-12&equipo=${c.equipo1}`);
    expect(deLaSerie(calendario.items, compartida.id)).toHaveLength(3);
    const lista = await obtener<{ id: number }[]>(c.jefe1, `/api/series?equipo=${c.equipo1}`);
    expect(lista.filter((x) => x.id === compartida.id)).toHaveLength(1);
    expect(lista.filter((x) => x.id === delEquipo.id)).toHaveLength(1);
  }, LENTA);

  it("un responsable desactivado no impide a los demás ni la saca de la vista de equipo", async () => {
    const [xavi, yeni] = await personas([
      { nombre: "Xavi Se Desactiva", equipoId: c.equipo1 },
      { nombre: "Yeni Sigue", equipoId: c.equipo1 },
    ]);
    const s = await crearSerie(c.jefe1, diaria("Con uno desactivado", { a_cargo: { personas: [xavi.id, yeni.id] } }));
    await editarCuenta(xavi.id, { activo: false });
    const [item] = deLaSerie((await hoyDe(yeni)).del_dia, s.id);
    expect(item).toMatchObject({ situacion: "pendiente", puede_resolver: true });
    const r = await resolver(yeni, s.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(r.status, await r.clone().text()).toBe(200);
    const hoy = await hoyCon(c.jefe1, `?equipo=${c.equipo1}`);
    expect(deLaSerie(hoy.del_dia, s.id)).toEqual([expect.objectContaining({ situacion: "completada" })]);
  }, LENTA);

  it("cortar con la misma lista en otro orden es 422 sin cambios", async () => {
    const [zule] = await personas([{ nombre: "Zule Del Corte", equipoId: c.equipo1 }]);
    const s = await crearSerie(c.jefe1, diaria("Misma lista", { a_cargo: { personas: [c.miembro1.id, zule.id] } }));
    const r = await como(c.jefe1, "POST", `/api/series/${s.id}/cortar`, {
      desde: "2026-11-12", a_cargo: { personas: [zule.id, c.miembro1.id, zule.id] },
    });
    expect(await error(r)).toEqual([422, "validacion", "desde"]);
    const [fila] = sql(`SELECT fecha_fin, (SELECT count(*) FROM series WHERE serie_origen_id = ${lit(s.id)}) AS nuevas
                        FROM series WHERE id = ${lit(s.id)}`);
    expect(fila).toEqual({ fecha_fin: null, nuevas: 0 });
    expect(sql(`SELECT id FROM auditoria WHERE accion = 'serie.cortar' AND entidad = 'serie' AND entidad_id = ${lit(s.id)}`)).toEqual([]);
    // Con otra lista sí corta, y la bitácora guarda las dos listas.
    const nueva = await como(c.jefe1, "POST", `/api/series/${s.id}/cortar`, {
      desde: "2026-11-12", a_cargo: { personas: [zule.id] },
    });
    expect(nueva.status, await nueva.clone().text()).toBe(201);
    const [entrada] = sql(`SELECT detalle FROM auditoria WHERE accion = 'serie.cortar' AND entidad = 'serie' AND entidad_id = ${lit(s.id)}`);
    expect(JSON.parse(String(entrada.detalle))).toMatchObject({
      responsables_anteriores: [c.miembro1.id, zule.id].sort((a, b) => a - b), responsables: [zule.id],
    });
  }, LENTA);

  it("cambiar al admin de equipo dos veces el mismo día no rompe Hoy", async () => {
    const [viajero] = await personas([{ rol: "admin", nombre: "Admin Viajero" }]);
    const delUno = await crearSerie(c.jefe1, diaria("Del equipo uno, para el viajero", { a_cargo: { equipo: c.equipo1 } }));
    const delDos = await crearSerie(c.admin, diaria("Del equipo dos, para el viajero", { a_cargo: { equipo: c.equipo2 } }));
    await editarCuenta(viajero.id, { equipo_id: c.equipo1 });
    await editarCuenta(viajero.id, { equipo_id: c.equipo2 });
    // El periodo en el uno queda vacío (hasta < desde) y se ignora.
    expect(sql(`SELECT equipo_id, desde, hasta FROM pertenencias WHERE usuario_id = ${lit(viajero.id)} ORDER BY id`)).toEqual([
      { equipo_id: c.equipo1, desde: "2026-11-10", hasta: "2026-11-09" },
      { equipo_id: c.equipo2, desde: "2026-11-10", hasta: null },
    ]);
    const hoy = await hoyDe(viajero);
    expect(deLaSerie(hoy.del_dia, delUno.id)).toEqual([]);
    expect(deLaSerie(hoy.del_dia, delDos.id)).toHaveLength(1);
  }, LENTA);
});
