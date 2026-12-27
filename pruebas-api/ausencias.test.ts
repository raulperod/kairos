// Ausencias y suplencias (`/api/ausencias…`), su efecto en Hoy, el calendario y al resolver, y
// el corte de una serie cubierta. "Hoy" es el martes 2026-11-10; cada prueba siembra su propio
// equipo para que las ausencias de una no se encimen con las de otra.
import { describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { type SesionSembrada, iniciarSesion, sembrarEquipo } from "./semillas";
import {
  AHORA,
  type Item,
  type VistaCalendario,
  como,
  crearSerie,
  errorDe,
  hoyDe,
  personas,
  resolver,
} from "./actividades";

const LENTA = 90_000;
const HOY = "2026-11-10";
const AYER = "2026-11-09";
const DIA_MS = 24 * 60 * 60 * 1000;

/** Claves exactas de una ausencia en las respuestas. */
const CLAVES_AUSENCIA = [
  "id", "usuario_id", "nombre", "desde", "hasta", "estado", "nota", "motivo_rechazo",
  "creada_por", "creada_por_nombre", "creada_en", "decidida_por", "decidida_por_nombre",
  "decidida_en", "version", "cubiertas", "pausadas",
].sort();

interface Ausencia {
  id: number;
  usuario_id: number;
  nombre: string;
  desde: string;
  hasta: string;
  estado: "solicitada" | "aprobada" | "rechazada" | "cancelada";
  nota: string | null;
  motivo_rechazo: string | null;
  creada_por: number;
  decidida_por: number | null;
  version: number;
  cubiertas: number;
  pausadas: number;
}

interface Actividades {
  ausencia: Ausencia;
  actividades: {
    serie_id: number;
    titulo: string;
    categoria: unknown;
    fechas: number;
    suplente_id: number | null;
    suplencia_no_aplica: boolean;
  }[];
  sin_fechas: number;
}

type HoyCompleto = Awaited<ReturnType<typeof hoyDe>> & {
  ausente_hasta: string | null;
  ausencias_por_revisar: number | null;
};

/** Un equipo nuevo con su jefa, la titular, dos posibles suplentes y alguien más. */
interface Equipo {
  id: number;
  jefa: SesionSembrada;
  laura: SesionSembrada;
  ana: SesionSembrada;
  luis: SesionSembrada;
  otra: SesionSembrada;
}

async function equipo(): Promise<Equipo> {
  const id = sembrarEquipo("Equipo con ausencias");
  const [jefa, laura, ana, luis, otra] = await personas([
    { rol: "jefe", nombre: "Julia Jefa", equipoId: id },
    { rol: "miembro", nombre: "Laura Titular", equipoId: id },
    { rol: "miembro", nombre: "Ana Suplente", equipoId: id },
    { rol: "miembro", nombre: "Luis Suplente", equipoId: id },
    { rol: "miembro", nombre: "Otra Persona", equipoId: id },
  ]);
  return { id, jefa, laura, ana, luis, otra };
}

/** La misma persona con una sesión iniciada en `ahora` (las de prueba caducan a las 8 horas). */
async function en(quien: SesionSembrada, ahora: number): Promise<SesionSembrada> {
  return { ...quien, cookie: await iniciarSesion(quien.correo, undefined, undefined, ahora) };
}

/** Diaria desde hoy (sin nada atrasado de antes). */
function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: HOY, ...extra };
}

async function exigir<T>(r: Response, estado: number): Promise<T> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

function crear(quien: SesionSembrada, cuerpo: unknown, ahora = AHORA): Promise<Response> {
  return como(quien, "POST", "/api/ausencias", cuerpo, ahora);
}

function guardar(quien: SesionSembrada, id: number | string, cuerpo: unknown, ahora = AHORA): Promise<Response> {
  return como(quien, "PUT", `/api/ausencias/${id}`, cuerpo, ahora);
}

function rechazar(quien: SesionSembrada, id: number | string, cuerpo: unknown): Promise<Response> {
  return como(quien, "POST", `/api/ausencias/${id}/rechazar`, cuerpo);
}

function cancelar(quien: SesionSembrada, id: number | string, cuerpo: unknown, ahora = AHORA): Promise<Response> {
  return como(quien, "POST", `/api/ausencias/${id}/cancelar`, cuerpo, ahora);
}

function actividades(quien: SesionSembrada, id: number | string, ahora = AHORA): Promise<Response> {
  return como(quien, "GET", `/api/ausencias/${id}/actividades`, undefined, ahora);
}

async function hoy(quien: SesionSembrada, ahora = AHORA): Promise<HoyCompleto> {
  return (await hoyDe(quien, ahora)) as HoyCompleto;
}

async function calendario(quien: SesionSembrada, desde: string, hasta: string, ahora = AHORA): Promise<Item[]> {
  const r = await como(quien, "GET", `/api/calendario?desde=${desde}&hasta=${hasta}`, undefined, ahora);
  return (await exigir<VistaCalendario>(r, 200)).items;
}

/** Filas de `serie_id` en Hoy (atrasadas y del día). */
function filas(vista: HoyCompleto, serieId: number): (Item & { cubre_a: string | null })[] {
  return [...vista.atrasadas, ...vista.del_dia].filter((i) => i.serie_id === serieId) as (Item & {
    cubre_a: string | null;
  })[];
}

/** Tramos de la ausencia, por serie y fecha. */
function tramos(ausenciaId: number): { serie_id: number; suplente_id: number; desde: string; hasta: string }[] {
  return sql(
    `SELECT serie_id, suplente_id, desde, hasta FROM suplencias WHERE ausencia_id = ${lit(ausenciaId)}
     ORDER BY serie_id, desde`,
  ) as { serie_id: number; suplente_id: number; desde: string; hasta: string }[];
}

/** La jefa registra una ausencia aprobada de Laura de hoy al 12, con estas suplencias. */
async function registrada(e: Equipo, suplencias: { serie_id: number; suplente_id: number }[], hasta = "2026-11-12") {
  return exigir<Ausencia>(await crear(e.jefa, { usuario_id: e.laura.id, desde: HOY, hasta, suplencias }), 201);
}

describe("pedir, aprobar y resolver", () => {
  it("miembro pide y el jefe aprueba con suplencias", async () => {
    const e = await equipo();
    const reporte = await crearSerie(e.laura, diaria("Reporte de caja"));
    const conciliacion = await crearSerie(e.laura, diaria("Conciliación"));
    const pedida = await exigir<Ausencia>(
      await crear(e.laura, { usuario_id: e.laura.id, desde: HOY, hasta: "2026-11-12", nota: "Vacaciones" }),
      201,
    );
    expect(Object.keys(pedida).sort()).toEqual(CLAVES_AUSENCIA);
    expect(pedida).toMatchObject({
      usuario_id: e.laura.id, nombre: "Laura Titular", desde: HOY, hasta: "2026-11-12", estado: "solicitada",
      nota: "Vacaciones", motivo_rechazo: null, creada_por: e.laura.id, creada_por_nombre: "Laura Titular",
      decidida_por: null, decidida_por_nombre: null, decidida_en: null, version: 0, cubiertas: 0, pausadas: 2,
    });
    // Una solicitada todavía no cambia nada.
    expect((await hoy(e.laura)).ausente_hasta).toBeNull();
    expect(filas(await hoy(e.laura), reporte.id)).toHaveLength(1);

    const lista = await exigir<Actividades>(await actividades(e.jefa, pedida.id), 200);
    expect(lista.ausencia.id).toBe(pedida.id);
    expect(lista.sin_fechas).toBe(0);
    expect(lista.actividades.map((a) => [a.serie_id, a.titulo, a.fechas, a.suplente_id, a.suplencia_no_aplica]))
      .toEqual([
        [reporte.id, "Reporte de caja", 3, null, false],
        [conciliacion.id, "Conciliación", 3, null, false],
      ]);

    const aprobada = await exigir<Ausencia>(await guardar(e.jefa, pedida.id, {
      version: 0, aprobar: true, suplencias: [{ serie_id: reporte.id, suplente_id: e.ana.id }],
    }), 200);
    expect(aprobada).toMatchObject({
      estado: "aprobada", version: 1, decidida_por: e.jefa.id, decidida_por_nombre: "Julia Jefa",
      cubiertas: 1, pausadas: 1,
    });
    expect(tramos(pedida.id)).toEqual([
      { serie_id: reporte.id, suplente_id: e.ana.id, desde: HOY, hasta: "2026-11-12" },
    ]);

    const deLaura = await hoy(e.laura);
    expect(deLaura.ausente_hasta).toBe("2026-11-12");
    expect(deLaura.ausencias_por_revisar).toBeNull();
    expect(filas(deLaura, reporte.id)).toEqual([]);
    expect(filas(deLaura, conciliacion.id)).toEqual([]);
    const deAna = await hoy(e.ana);
    expect(deAna.ausente_hasta).toBeNull();
    expect(filas(deAna, reporte.id).map((i) => [i.fecha_original, i.cubre_a, i.puede_resolver]))
      .toEqual([[HOY, "Laura Titular", true]]);
    expect(filas(deAna, conciliacion.id)).toEqual([]);

    // La lista: las propias, las de una persona y las del equipo.
    const propias = await exigir<Ausencia[]>(await como(e.laura, "GET", "/api/ausencias"), 200);
    expect(propias.map((a) => [a.id, a.estado])).toEqual([[pedida.id, "aprobada"]]);
    for (const consulta of [`?usuario=${e.laura.id}`, `?equipo=${e.id}`]) {
      const vistas = await exigir<Ausencia[]>(await como(e.jefa, "GET", `/api/ausencias${consulta}`), 200);
      expect(vistas.map((a) => a.id)).toEqual([pedida.id]);
      expect(Object.keys(vistas[0]).sort()).toEqual(CLAVES_AUSENCIA);
    }
    const tras = await exigir<Actividades>(await actividades(e.jefa, pedida.id), 200);
    expect(tras.actividades.map((a) => [a.serie_id, a.suplente_id])).toEqual([
      [reporte.id, e.ana.id],
      [conciliacion.id, null],
    ]);
  }, LENTA);

  it("la suplente completa una fecha cubierta", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }]);
    expect((await resolver(e.laura, s.id, HOY, { accion: "completar", version: 0 })).status).toBe(403);
    const item = await exigir<Item & { cubre_a: string | null; cubierta_por_nombre: string | null }>(
      await resolver(e.ana, s.id, HOY, { accion: "completar", version: 0 }), 200);
    expect(item).toMatchObject({ situacion: "completada", cubre_a: "Laura Titular", cubierta_por_nombre: "Ana Suplente" });
    // La titular, en el detalle, ve quién la cubrió.
    const detalle = await exigir<{ ocurrencia: { cubierta_por_nombre: string | null } }>(
      await como(e.laura, "GET", `/api/series/${s.id}?fecha=${HOY}`), 200);
    expect(detalle.ocurrencia.cubierta_por_nombre).toBe("Ana Suplente");
    // Las próximas fechas cubiertas dicen quién las cubre; `cubierta_por_mi` solo para Ana.
    type Proximas = {
      proximas: string[];
      proximas_cubiertas: { fecha: string; original: string; movida_por: string | null; cubre_a: string | null; cubierta_por_nombre: string | null; cubierta_por_mi: boolean }[];
    };
    for (const [quien, mia] of [[e.laura, false], [e.jefa, false], [e.ana, true]] as const) {
      const d = await exigir<Proximas>(await como(quien, "GET", `/api/series/${s.id}`), 200);
      // La ausencia va de hoy al 12: lo que cae ahí lo cubre Ana; después, nadie.
      const cubiertas = d.proximas.filter((f) => f <= "2026-11-12");
      expect(cubiertas.length).toBeGreaterThan(0);
      expect(d.proximas.length).toBeGreaterThan(cubiertas.length);
      expect(d.proximas_cubiertas).toEqual(
        cubiertas.map((fecha) => ({ fecha, original: fecha, movida_por: null, cubre_a: "Laura Titular", cubierta_por_nombre: "Ana Suplente", cubierta_por_mi: mia })));
    }
    const [fila] = sql(`SELECT completada_por FROM ocurrencias WHERE serie_id = ${lit(s.id)} AND fecha_original = ${lit(HOY)}`);
    expect(fila.completada_por).toBe(e.ana.id);
  }, LENTA);

  it("la suplente no completa una fecha fuera de la suplencia", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta", { fecha_inicio: "2026-11-01" }));
    await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }]);
    const r = await resolver(e.ana, s.id, AYER, { accion: "completar", version: 0 });
    expect(r.status).toBe(403);
    // Lo de antes de la ausencia sigue siendo de la titular.
    expect((await resolver(e.laura, s.id, AYER, { accion: "completar", version: 0 })).status).toBe(200);
  }, LENTA);

  it("aprobar tarde una solicitud la mueve a hoy y no cambia los días ya pasados", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Reporte diario", { arrastrar: true }));
    const pedida = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: HOY, hasta: "2026-11-12" }), 201);
    const mañana = AHORA + DIA_MS;
    const [jefa, laura, ana] = [await en(e.jefa, mañana), await en(e.laura, mañana), await en(e.ana, mañana)];
    // La jefa la aprueba al día siguiente: el 10 ya pasó y sigue siendo un atraso de Laura.
    const aprobada = await exigir<Ausencia>(await guardar(jefa, pedida.id, {
      version: 0, aprobar: true, suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }],
    }, mañana), 200);
    expect(aprobada).toMatchObject({ estado: "aprobada", desde: "2026-11-11", hasta: "2026-11-12" });
    expect(sql(`SELECT desde FROM ausencias WHERE id = ${lit(pedida.id)}`)).toEqual([{ desde: "2026-11-11" }]);
    expect(tramos(pedida.id)).toEqual([{ serie_id: s.id, suplente_id: e.ana.id, desde: "2026-11-11", hasta: "2026-11-12" }]);
    expect(filas(await hoy(laura, mañana), s.id).map((i) => [i.fecha_original, i.situacion])).toEqual([[HOY, "atrasada"]]);
    expect(filas(await hoy(ana, mañana), s.id).map((i) => [i.fecha_original, i.cubre_a])).toEqual([["2026-11-11", "Laura Titular"]]);
    const [entrada] = sql(
      `SELECT detalle FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(pedida.id)} AND accion = 'ausencia.aprobar'`,
    );
    expect(JSON.parse(String(entrada.detalle))).toMatchObject({ usuario_id: e.laura.id, desde: "2026-11-11", hasta: "2026-11-12" });
  }, LENTA);

  it("aprobar tarde la ausencia de una suplente no le quita lo que ya cubrió", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }]);
    await exigir(await resolver(e.ana, s.id, HOY, { accion: "completar", version: 0 }), 200);
    // Ana pide también desde hoy; se le aprueba mañana.
    const deAna = await exigir<Ausencia>(await crear(e.ana, { usuario_id: e.ana.id, desde: HOY, hasta: "2026-11-12" }), 201);
    const mañana = AHORA + DIA_MS;
    const [jefa, ana] = [await en(e.jefa, mañana), await en(e.ana, mañana)];
    await exigir(await guardar(jefa, deAna.id, { version: 0, aprobar: true, suplencias: [] }, mañana), 200);
    // Lo del 10 lo cubrió Ana y sigue siendo suyo como suplente.
    const delDia = (await calendario(ana, HOY, HOY, mañana)).filter((i) => i.serie_id === s.id);
    expect(delDia.map((i) => [i.fecha_original, (i as Item & { cubre_a: string | null }).cubre_a])).toEqual([[HOY, "Laura Titular"]]);
  }, LENTA);

  it("una fecha cubierta pospuesta más allá de la ventana sigue siendo de la suplente", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Pospuesta lejos"));
    await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }], HOY);
    const lejos = "2027-02-15";
    await exigir(await resolver(e.ana, s.id, HOY, {
      accion: "posponer", version: 0, fecha_nueva: lejos, motivo: "Falta información",
    }), 200);
    const entonces = Date.UTC(2027, 1, 15, 19, 0, 0);
    const [ana, laura] = [await en(e.ana, entonces), await en(e.laura, entonces)];
    const deAna = filas(await hoy(ana, entonces), s.id);
    expect(deAna.map((i) => [i.fecha_original, i.fecha_efectiva, i.cubre_a])).toEqual([[HOY, lejos, "Laura Titular"]]);
    const deLaura = filas(await hoy(laura, entonces), s.id);
    expect(deLaura.map((i) => i.fecha_original)).not.toContain(HOY);
    const delCalendario = await calendario(ana, lejos, lejos, entonces);
    expect(delCalendario.filter((i) => i.serie_id === s.id).map((i) => (i as Item & { cubre_a: string }).cubre_a))
      .toEqual(["Laura Titular"]);
    expect((await calendario(laura, lejos, lejos, entonces)).filter((i) => i.fecha_original === HOY)).toEqual([]);
    expect((await resolver(laura, s.id, HOY, { accion: "completar", version: 1 }, entonces)).status).toBe(403);
    expect((await resolver(ana, s.id, HOY, { accion: "completar", version: 1 }, entonces)).status).toBe(200);
  }, LENTA);
});

describe("rechazar, retirar y cancelar", () => {
  it("rechazar con motivo", async () => {
    const e = await equipo();
    const pedida = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    expect((await rechazar(e.jefa, pedida.id, { version: 1, motivo: "Cierre" })).status).toBe(409);
    const rechazada = await exigir<Ausencia>(await rechazar(e.jefa, pedida.id, { version: 0, motivo: "  Cierre de mes  " }), 200);
    expect(rechazada).toMatchObject({ estado: "rechazada", motivo_rechazo: "Cierre de mes", decidida_por: e.jefa.id, version: 1 });
    // Ya no se rechaza otra vez ni se aprueba.
    const otra = await rechazar(e.jefa, pedida.id, { version: 1 });
    expect(otra.status).toBe(422);
    expect((await errorDe(otra)).campo).toBe("estado");
    expect((await guardar(e.jefa, pedida.id, { version: 1, aprobar: true, suplencias: [] })).status).toBe(422);
    // Nadie decide la suya: la titular no se rechaza.
    const propia = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-25", hasta: "2026-11-25" }), 201);
    expect((await rechazar(e.laura, propia.id, { version: 0 })).status).toBe(403);
  }, LENTA);

  it("retirar una solicitada", async () => {
    const e = await equipo();
    const pedida = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    // Otra persona del equipo no la retira.
    expect((await cancelar(e.ana, pedida.id, { version: 0 })).status).toBe(403);
    const retirada = await exigir<Ausencia>(await cancelar(e.laura, pedida.id, { version: 0 }), 200);
    expect(retirada).toMatchObject({ estado: "cancelada", version: 1 });
    // Ya cancelada no se encima: se puede pedir otra en las mismas fechas.
    expect((await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" })).status).toBe(201);
  }, LENTA);

  it("retirar una aprobada da 403", async () => {
    const e = await equipo();
    const aprobada = await exigir<Ausencia>(await crear(e.jefa, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    expect(aprobada.estado).toBe("aprobada");
    expect((await cancelar(e.laura, aprobada.id, { version: 0 })).status).toBe(403);
    // La jefa sí la cancela (no ha empezado: queda cancelada).
    expect(await exigir<Ausencia>(await cancelar(e.jefa, aprobada.id, { version: 0 }), 200))
      .toMatchObject({ estado: "cancelada", hasta: "2026-11-21" });
  }, LENTA);

  it("cancelar una empezada la acorta a ayer", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    const a = await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }]);
    const mañana = AHORA + DIA_MS;
    const [jefa, laura, ana] = [await en(e.jefa, mañana), await en(e.laura, mañana), await en(e.ana, mañana)];
    const acortada = await exigir<Ausencia>(await cancelar(jefa, a.id, { version: 0 }, mañana), 200);
    expect(acortada).toMatchObject({ estado: "aprobada", desde: HOY, hasta: HOY, version: 1 });
    expect(tramos(a.id)).toEqual([{ serie_id: s.id, suplente_id: e.ana.id, desde: HOY, hasta: HOY }]);
    // Mañana es de la titular otra vez; lo de hoy sigue siendo de la suplente.
    const deLaura = await hoy(laura, mañana);
    expect(deLaura.ausente_hasta).toBeNull();
    expect(filas(deLaura, s.id).map((i) => [i.fecha_original, i.cubre_a])).toEqual([["2026-11-11", null]]);
    expect((await calendario(ana, HOY, "2026-11-12", mañana)).filter((i) => i.serie_id === s.id).map((i) => i.fecha_original))
      .toEqual([HOY]);
    // Una que empezó hoy y se cancela hoy queda cancelada.
    const deHoy = await exigir<Ausencia>(await crear(jefa, { usuario_id: e.otra.id, desde: "2026-11-11", hasta: "2026-11-11" }, mañana), 201);
    expect(await exigir<Ausencia>(await cancelar(jefa, deHoy.id, { version: 0 }, mañana), 200))
      .toMatchObject({ estado: "cancelada", desde: "2026-11-11", hasta: "2026-11-11" });
  }, LENTA);

  it("una ausencia terminada ya no se cancela ni se edita", async () => {
    const e = await equipo();
    const a = await registrada(e, [], HOY);
    const despues = AHORA + 2 * DIA_MS;
    const jefa = await en(e.jefa, despues);
    for (const r of [
      await cancelar(jefa, a.id, { version: 0 }, despues),
      await guardar(jefa, a.id, { version: 0, suplencias: [] }, despues),
    ]) {
      expect(r.status).toBe(422);
      expect(await errorDe(r)).toMatchObject({ mensaje: "La ausencia ya terminó", campo: "estado" });
    }
    expect(sql(`SELECT estado, hasta, version FROM ausencias WHERE id = ${lit(a.id)}`))
      .toEqual([{ estado: "aprobada", hasta: HOY, version: 0 }]);
  }, LENTA);
});

describe("suplencias", () => {
  it("cambiar suplente en curso conserva lo de antes", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    const a = await registrada(e, [{ serie_id: s.id, suplente_id: e.ana.id }]);
    const mañana = AHORA + DIA_MS;
    const [jefa, ana, luis] = [await en(e.jefa, mañana), await en(e.ana, mañana), await en(e.luis, mañana)];
    const editada = await exigir<Ausencia>(await guardar(jefa, a.id, {
      version: 0, suplencias: [{ serie_id: s.id, suplente_id: e.luis.id }],
    }, mañana), 200);
    expect(editada).toMatchObject({ estado: "aprobada", version: 1, desde: HOY, hasta: "2026-11-12" });
    expect(tramos(a.id)).toEqual([
      { serie_id: s.id, suplente_id: e.ana.id, desde: HOY, hasta: HOY },
      { serie_id: s.id, suplente_id: e.luis.id, desde: "2026-11-11", hasta: "2026-11-12" },
    ]);
    const cubiertas = async (quien: SesionSembrada) =>
      (await calendario(quien, HOY, "2026-11-12", mañana)).filter((i) => i.serie_id === s.id).map((i) => i.fecha_original);
    expect(await cubiertas(ana)).toEqual([HOY]);
    expect(await cubiertas(luis)).toEqual(["2026-11-11", "2026-11-12"]);
    // Guardar otra vez sin cambios no parte nada.
    await exigir(await guardar(jefa, a.id, { version: 1, suplencias: [{ serie_id: s.id, suplente_id: e.luis.id }] }, mañana), 200);
    expect(tramos(a.id)).toHaveLength(2);
  }, LENTA);

  it("suplencias inválidas dan 422", async () => {
    const e = await equipo();
    const propia = await crearSerie(e.laura, diaria("Propia"));
    const compartida = await crearSerie(e.jefa, diaria("Compartida", { a_cargo: { personas: [e.laura.id, e.ana.id] } }));
    const [externa] = await personas([{ rol: "miembro", nombre: "De otro equipo", equipoId: sembrarEquipo("Otro") }]);
    const base = { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-22" };
    const casos: [SesionSembrada, unknown, string][] = [
      [e.laura, { ...base, suplencias: [{ serie_id: propia.id, suplente_id: e.ana.id }] }, "Una solicitud no lleva suplencias"],
      [e.jefa, { ...base, suplencias: [{ serie_id: propia.id, suplente_id: externa.id }] }, "La suplente no es válida"],
      [e.jefa, { ...base, suplencias: [{ serie_id: propia.id, suplente_id: e.laura.id }] }, "La suplente no es válida"],
      [e.jefa, { ...base, suplencias: [{ serie_id: compartida.id, suplente_id: e.ana.id }] }, "Esa actividad no se puede cubrir en esta ausencia"],
      [e.jefa, {
        ...base, suplencias: [{ serie_id: propia.id, suplente_id: e.ana.id }, { serie_id: propia.id, suplente_id: e.luis.id }],
      }, "Cada actividad lleva una sola suplente"],
    ];
    for (const [quien, cuerpo, mensaje] of casos) {
      const r = await crear(quien, cuerpo);
      expect(r.status, mensaje).toBe(422);
      expect(await errorDe(r)).toMatchObject({ mensaje, campo: "suplencias" });
    }
    // Una suplente con una ausencia aprobada que se cruza tampoco.
    await exigir(await crear(e.jefa, { usuario_id: e.ana.id, desde: "2026-11-22", hasta: "2026-11-23" }), 201);
    const r = await crear(e.jefa, { ...base, suplencias: [{ serie_id: propia.id, suplente_id: e.ana.id }] });
    expect(await errorDe(r)).toMatchObject({ mensaje: "La suplente no es válida", campo: "suplencias" });
    expect(sql(`SELECT count(*) AS n FROM ausencias WHERE usuario_id = ${lit(e.laura.id)}`)).toEqual([{ n: 0 }]);
  }, LENTA);

  it("la suplente que después se ausenta queda señalada", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    const a = await exigir<Ausencia>(await crear(e.jefa, {
      usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-25", suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }],
    }), 201);
    await exigir(await crear(e.jefa, { usuario_id: e.ana.id, desde: "2026-11-24", hasta: "2026-11-26" }), 201);
    const lista = await exigir<Actividades>(await actividades(e.jefa, a.id), 200);
    expect(lista.actividades.map((x) => [x.serie_id, x.suplente_id, x.suplencia_no_aplica])).toEqual([[s.id, e.ana.id, true]]);
  }, LENTA);

  // Las pruebas de altas a la vez solo comprueban invariantes: no fuerzan que se pierda la
  // carrera del id, así que el reintento no se ejercita de forma determinista. La condición de
  // fechas de los tramos (`suya` en `datos::ausencias::crear`) no tiene prueba: haría falta que
  // dos altas de la misma persona cayeran en el mismo milisegundo.
  it("altas a la vez de personas distintas: todas 201", async () => {
    // El id es el mayor más uno: las que lo calculan a la vez chocan, y la que pierde la
    // carrera lo vuelve a intentar con otro. Para la persona no hubo conflicto.
    const e = await equipo();
    const quienes = [e.laura, e.ana, e.luis];
    const respuestas = await Promise.all(
      quienes.map((p) => crear(e.jefa, { usuario_id: p.id, desde: "2026-11-20", hasta: "2026-11-22" })),
    );
    expect(respuestas.map((r) => r.status)).toEqual([201, 201, 201]);
    const creadas = await Promise.all(respuestas.map((r) => r.json() as Promise<Ausencia>));
    expect(creadas.map((a) => a.usuario_id)).toEqual(quienes.map((p) => p.id));
    expect(new Set(creadas.map((a) => a.id)).size).toBe(3);
    for (const a of creadas) {
      expect(sql(`SELECT count(*) AS n FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(a.id)}`))
        .toEqual([{ n: 1 }]);
    }
  }, LENTA);

  it("alta a la vez con la de su suplente: no queda con una suplente ausente", async () => {
    // A la vez: la de Laura con Ana de suplente y la de Ana en las mismas fechas. Si la de Ana
    // gana el id y la de Laura lo reintenta, el reintento vuelve a validar a la suplente (422).
    // Que las dos sean 201 solo vale si la de Laura se creó primero (id menor).
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      const e = await equipo();
      const s = await crearSerie(e.laura, diaria("Cubierta"));
      const fechas = { desde: "2026-11-20", hasta: "2026-11-22" };
      const [deLaura, deAna] = await Promise.all([
        crear(e.jefa, { usuario_id: e.laura.id, ...fechas, suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }] }),
        crear(e.jefa, { usuario_id: e.ana.id, ...fechas }),
      ]);
      expect(deAna.status).toBe(201);
      expect([201, 422]).toContain(deLaura.status);
      if (deLaura.status === 201) {
        expect((await deLaura.json() as Ausencia).id).toBeLessThan((await deAna.json() as Ausencia).id);
      } else {
        expect(await errorDe(deLaura)).toMatchObject({ campo: "suplencias" });
      }
    }
  }, LENTA);

  it("altas a la vez de la misma persona: una sola, la otra se rechaza", async () => {
    const e = await equipo();
    const cuerpo = { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-22" };
    const respuestas = await Promise.all([crear(e.jefa, cuerpo), crear(e.jefa, cuerpo)]);
    const estados = respuestas.map((r) => r.status).sort();
    expect(estados[0]).toBe(201);
    // 409 si las dos pasaron la validación (el lote no escribe la segunda); 422 si no.
    expect([409, 422]).toContain(estados[1]);
    expect(sql(`SELECT count(*) AS n FROM ausencias WHERE usuario_id = ${lit(e.laura.id)}`)).toEqual([{ n: 1 }]);
  }, LENTA);

  it("acortar reenviando las suplencias pausa sola la que queda fuera", async () => {
    // Del 10 al 14, Ana cubre la diaria y una única del 13. Se acorta al 12 y la pantalla
    // reenvía las dos suplencias sin cambios: la única ya no cae en la ausencia y se pausa sola
    // (sin 422); vuelve a ser de Laura.
    const e = await equipo();
    const diariaS = await crearSerie(e.laura, diaria("Diaria cubierta"));
    const unica = await crearSerie(e.laura, { titulo: "Única del 13", regla_tipo: "unica", fecha_inicio: "2026-11-13" });
    const suplencias = [{ serie_id: diariaS.id, suplente_id: e.ana.id }, { serie_id: unica.id, suplente_id: e.ana.id }];
    const a = await registrada(e, suplencias, "2026-11-14");
    expect(tramos(a.id).map((t) => t.serie_id).sort()).toEqual([diariaS.id, unica.id].sort());
    const r = await guardar(e.jefa, a.id, { version: 0, hasta: "2026-11-12", suplencias });
    const guardada = await exigir<Ausencia & { pausadas_por_fechas: { serie_id: number; titulo: string | null }[] }>(r, 200);
    expect(guardada.hasta).toBe("2026-11-12");
    expect(guardada.pausadas_por_fechas).toEqual([{ serie_id: unica.id, titulo: "Única del 13" }]);
    expect(tramos(a.id)).toEqual([{ serie_id: diariaS.id, suplente_id: e.ana.id, desde: HOY, hasta: "2026-11-12" }]);
    const deLaura = await calendario(e.laura, "2026-11-13", "2026-11-13");
    expect(deLaura.filter((i) => i.serie_id === unica.id).map((i) => (i as Item & { cubre_a: string | null }).cubre_a)).toEqual([null]);
    const [editar] = sql(
      `SELECT detalle FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(a.id)} AND accion = 'ausencia.editar'`,
    );
    expect(JSON.parse(String(editar.detalle)).pausadas_por_fechas).toEqual([unica.id]);
    // Sin cambiar las fechas, nada se pausa solo.
    const otra = await exigir<{ pausadas_por_fechas: unknown[] }>(
      await guardar(e.jefa, a.id, { version: 1, suplencias: [{ serie_id: diariaS.id, suplente_id: e.ana.id }] }), 200);
    expect(otra.pausadas_por_fechas).toEqual([]);
  }, LENTA);

  it("dos aprobaciones a la vez", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    const pedida = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-22" }), 201);
    const cuerpo = { version: 0, aprobar: true, suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }] };
    const respuestas = await Promise.all([guardar(e.jefa, pedida.id, cuerpo), guardar(e.jefa, pedida.id, cuerpo)]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
    const perdedora = respuestas.find((r) => r.status === 409)!;
    // El 409 de siempre (`ErrorApi::Conflicto`).
    expect((await errorDe(perdedora)).codigo).toBe("conflicto");
    expect(tramos(pedida.id)).toHaveLength(1);
    expect(sql(`SELECT count(*) AS n FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(pedida.id)}
                AND accion = 'ausencia.aprobar'`)).toEqual([{ n: 1 }]);
  }, LENTA);

  it("corte de serie mueve los tramos", async () => {
    const e = await equipo();
    const propia = await crearSerie(e.laura, diaria("Propia", { hora: "08:00" }));
    const asignada = await crearSerie(e.jefa, diaria("Asignada", { a_cargo: { personas: [e.laura.id] } }));
    const a = await registrada(e, [
      { serie_id: propia.id, suplente_id: e.ana.id },
      { serie_id: asignada.id, suplente_id: e.ana.id },
    ], "2026-11-14");
    // Sigue solo de la titular: los tramos desde el corte pasan a la serie nueva.
    const nueva = await exigir<{ id: number }>(
      await como(e.laura, "POST", `/api/series/${propia.id}/cortar`, { desde: "2026-11-12", hora: "09:00" }), 201);
    // Pasa a otra persona: el tramo se cierra en la víspera.
    const otra = await exigir<{ id: number }>(
      await como(e.jefa, "POST", `/api/series/${asignada.id}/cortar`, { desde: "2026-11-12", a_cargo: { personas: [e.otra.id] } }), 201);
    expect(tramos(a.id)).toEqual([
      { serie_id: propia.id, suplente_id: e.ana.id, desde: HOY, hasta: "2026-11-11" },
      { serie_id: asignada.id, suplente_id: e.ana.id, desde: HOY, hasta: "2026-11-11" },
      { serie_id: nueva.id, suplente_id: e.ana.id, desde: "2026-11-12", hasta: "2026-11-14" },
    ].sort((x, y) => x.serie_id - y.serie_id || x.desde.localeCompare(y.desde)));
    const deAna = await calendario(e.ana, HOY, "2026-11-14");
    expect(deAna.filter((i) => [propia.id, nueva.id].includes(i.serie_id)).map((i) => [i.fecha_original, i.hora]))
      .toEqual([[HOY, "08:00"], ["2026-11-11", "08:00"], ["2026-11-12", "09:00"], ["2026-11-13", "09:00"], ["2026-11-14", "09:00"]]);
    expect(deAna.filter((i) => i.serie_id === otra.id)).toEqual([]);
    // Guardar después sin cambiar suplencias no reabre los tramos cerrados por el corte.
    await exigir(await guardar(e.jefa, a.id, {
      version: 0,
      suplencias: [{ serie_id: propia.id, suplente_id: e.ana.id }, { serie_id: nueva.id, suplente_id: e.ana.id }],
    }), 200);
    expect(tramos(a.id).find((t) => t.serie_id === propia.id)?.hasta).toBe("2026-11-11");
  }, LENTA);

  it("corte por partición y luego guardar conserva la suplencia", async () => {
    // En curso (empezó hoy) y sin empezar (del 20 al 25).
    for (const [desde, hasta, corte] of [[HOY, "2026-11-14", "2026-11-12"], ["2026-11-20", "2026-11-25", "2026-11-22"]]) {
      const e = await equipo();
      const propia = await crearSerie(e.laura, diaria("Propia", { hora: "08:00" }));
      const a = await exigir<Ausencia>(await crear(e.jefa, {
        usuario_id: e.laura.id, desde, hasta, suplencias: [{ serie_id: propia.id, suplente_id: e.ana.id }],
      }), 201);
      const nueva = await exigir<{ id: number }>(
        await como(e.laura, "POST", `/api/series/${propia.id}/cortar`, { desde: corte, hora: "09:00" }), 201);
      const antes = tramos(a.id);
      expect(antes.find((t) => t.serie_id === nueva.id)).toMatchObject({ suplente_id: e.ana.id, desde: corte, hasta });
      // La pantalla de suplencias muestra a Ana en las dos, no «Pausada» en la nueva.
      const lista = await exigir<Actividades>(await actividades(e.jefa, a.id), 200);
      expect(lista.actividades.map((x) => [x.serie_id, x.suplente_id])).toEqual([[propia.id, e.ana.id], [nueva.id, e.ana.id]]);
      // Guardar lo que muestra no cambia ningún tramo ni cuenta como cambio de suplencias.
      const suplencias = lista.actividades.map((x) => ({ serie_id: x.serie_id, suplente_id: x.suplente_id }));
      await exigir(await guardar(e.jefa, a.id, { version: 0, suplencias }), 200);
      expect(tramos(a.id), desde).toEqual(antes);
      const [editar] = sql(
        `SELECT detalle FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(a.id)} AND accion = 'ausencia.editar'`,
      );
      expect(JSON.parse(String(editar.detalle)), desde).not.toHaveProperty("suplencias");
    }
  }, LENTA);

  it("corte en sitio: si pasa a otra persona se cierra el tramo; si sigue con la titular, no", async () => {
    const e = await equipo();
    const pasa = await crearSerie(e.jefa, diaria("Pasa", { fecha_inicio: "2026-11-11", a_cargo: { personas: [e.laura.id] } }));
    const sigue = await crearSerie(e.laura, diaria("Sigue", { fecha_inicio: "2026-11-11", hora: "08:00" }));
    const a = await registrada(e, [
      { serie_id: pasa.id, suplente_id: e.ana.id },
      { serie_id: sigue.id, suplente_id: e.ana.id },
    ], "2026-11-14");
    // El corte es en su inicio: en sitio, la misma serie.
    const pasada = await exigir<{ id: number }>(await como(e.jefa, "POST", `/api/series/${pasa.id}/cortar`, {
      desde: "2026-11-11", a_cargo: { personas: [e.otra.id] },
    }), 200);
    const seguida = await exigir<{ id: number }>(
      await como(e.laura, "POST", `/api/series/${sigue.id}/cortar`, { desde: "2026-11-11", hora: "09:00" }), 200);
    expect([pasada.id, seguida.id]).toEqual([pasa.id, sigue.id]);
    expect(tramos(a.id)).toEqual([
      { serie_id: pasa.id, suplente_id: e.ana.id, desde: HOY, hasta: HOY },
      { serie_id: sigue.id, suplente_id: e.ana.id, desde: HOY, hasta: "2026-11-14" },
    ]);
    const deAna = await calendario(e.ana, HOY, "2026-11-14");
    expect(deAna.filter((i) => i.serie_id === pasa.id)).toEqual([]);
    expect(deAna.filter((i) => i.serie_id === sigue.id).map((i) => [i.fecha_original, i.hora]))
      .toEqual([["2026-11-11", "09:00"], ["2026-11-12", "09:00"], ["2026-11-13", "09:00"], ["2026-11-14", "09:00"]]);
  }, LENTA);
});

describe("permisos y validaciones", () => {
  it("jefe de otro equipo recibe 403", async () => {
    const e = await equipo();
    const [ajena] = await personas([{ rol: "jefe", nombre: "Jefa Ajena", equipoId: sembrarEquipo("Ajeno") }]);
    const pedida = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    for (const r of [
      await guardar(ajena, pedida.id, { version: 0, aprobar: true, suplencias: [] }),
      await rechazar(ajena, pedida.id, { version: 0 }),
      await cancelar(ajena, pedida.id, { version: 0 }),
      await actividades(ajena, pedida.id),
      await crear(ajena, { usuario_id: e.laura.id, desde: "2026-11-25", hasta: "2026-11-25" }),
      // Un miembro tampoco registra ni decide por otra persona.
      await crear(e.ana, { usuario_id: e.laura.id, desde: "2026-11-25", hasta: "2026-11-25" }),
      await actividades(e.laura, pedida.id),
    ]) {
      expect(r.status).toBe(403);
    }
    // No ve las ausencias de otro equipo.
    expect((await como(ajena, "GET", `/api/ausencias?usuario=${e.laura.id}`)).status).toBe(404);
    expect((await como(ajena, "GET", `/api/ausencias?equipo=${e.id}`)).status).toBe(404);
    expect((await como(e.ana, "GET", `/api/ausencias?usuario=${e.laura.id}`)).status).toBe(404);
    expect(sql(`SELECT estado, version FROM ausencias WHERE id = ${lit(pedida.id)}`)).toEqual([{ estado: "solicitada", version: 0 }]);
  }, LENTA);

  it("ausencia inexistente da 404", async () => {
    const e = await equipo();
    for (const id of ["999999999", "abc", "0"]) {
      for (const r of [
        await guardar(e.jefa, id, { version: 0, suplencias: [] }),
        await rechazar(e.jefa, id, { version: 0 }),
        await cancelar(e.jefa, id, { version: 0 }),
        await actividades(e.jefa, id),
      ]) {
        expect(r.status).toBe(404);
      }
    }
    // Para una cuenta que no existe, quien no administra cuentas recibe 403.
    expect((await crear(e.jefa, { usuario_id: 999999999, desde: HOY, hasta: HOY })).status).toBe(403);
  }, LENTA);

  it("periodo de 91 días da 422", async () => {
    const e = await equipo();
    const r = await crear(e.jefa, { usuario_id: e.laura.id, desde: HOY, hasta: "2027-02-08" });
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toMatchObject({ mensaje: "La ausencia debe durar de 1 a 90 días", campo: "hasta" });
    // 90 días sí.
    expect((await crear(e.jefa, { usuario_id: e.laura.id, desde: HOY, hasta: "2027-02-07" })).status).toBe(201);
    const pasada = await crear(e.jefa, { usuario_id: e.ana.id, desde: AYER, hasta: HOY });
    expect(await errorDe(pasada)).toMatchObject({ mensaje: "La ausencia no puede empezar antes de hoy", campo: "desde" });
    const nota = await crear(e.jefa, { usuario_id: e.ana.id, desde: HOY, hasta: HOY, nota: "x".repeat(501) });
    expect(await errorDe(nota)).toMatchObject({ campo: "nota" });
  }, LENTA);

  it("encimada da 422", async () => {
    const e = await equipo();
    await exigir(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-25" }), 201);
    const r = await crear(e.jefa, { usuario_id: e.laura.id, desde: "2026-11-25", hasta: "2026-11-27" });
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toMatchObject({ mensaje: "Ya hay una ausencia en esas fechas", campo: "desde" });
    const segunda = await exigir<Ausencia>(await crear(e.jefa, { usuario_id: e.laura.id, desde: "2026-11-26", hasta: "2026-11-27" }), 201);
    const editar = await guardar(e.jefa, segunda.id, { version: 0, desde: "2026-11-24", suplencias: [] });
    expect(await errorDe(editar)).toMatchObject({ mensaje: "Ya hay una ausencia en esas fechas", campo: "desde" });
  }, LENTA);

  it("la persona pide la suya, también un jefe, y nadie aprueba la propia", async () => {
    const e = await equipo();
    const deJefa = await exigir<Ausencia>(await crear(e.jefa, { usuario_id: e.jefa.id, desde: "2026-11-20", hasta: "2026-11-20" }), 201);
    expect(deJefa.estado).toBe("solicitada");
    expect((await guardar(e.jefa, deJefa.id, { version: 0, aprobar: true, suplencias: [] })).status).toBe(403);
    // Un miembro sin otra que decidir: un jefe solo decide las de los miembros de su equipo.
    const [otraJefa] = await personas([{ rol: "jefe", nombre: "Otra Jefa", equipoId: e.id }]);
    expect((await guardar(otraJefa, deJefa.id, { version: 0, aprobar: true, suplencias: [] })).status).toBe(403);
  }, LENTA);
});

describe("Hoy y bitácora", () => {
  it("ausencias_por_revisar en Hoy del jefe", async () => {
    const e = await equipo();
    const [admin] = await personas([{ rol: "admin", nombre: "Admin de ausencias" }]);
    expect((await hoy(e.jefa)).ausencias_por_revisar).toBe(0);
    const delAdmin = (await hoy(admin)).ausencias_por_revisar ?? -1;
    expect(delAdmin).toBeGreaterThanOrEqual(0);
    await exigir(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    await exigir(await crear(e.ana, { usuario_id: e.ana.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    // La de la jefa la decide la administración.
    await exigir(await crear(e.jefa, { usuario_id: e.jefa.id, desde: "2026-11-20", hasta: "2026-11-21" }), 201);
    expect((await hoy(e.jefa)).ausencias_por_revisar).toBe(2);
    expect((await hoy(e.laura)).ausencias_por_revisar).toBeNull();
    expect((await hoy(admin)).ausencias_por_revisar).toBe(delAdmin + 3);
    // Una cuenta desactivada sale de "Por revisar" y de la lista.
    sql(`UPDATE usuarios SET activo = 0 WHERE id = ${lit(e.ana.id)}`);
    expect((await hoy(e.jefa)).ausencias_por_revisar).toBe(1);
    const lista = await exigir<Ausencia[]>(await como(e.jefa, "GET", `/api/ausencias?equipo=${e.id}`), 200);
    expect(lista.map((a) => a.usuario_id).sort()).toEqual([e.jefa.id, e.laura.id].sort());
  }, LENTA);

  it("una solicitud vencida sin revisar ya no cuenta en Por revisar", async () => {
    const e = await equipo();
    await exigir(await crear(e.laura, { usuario_id: e.laura.id, desde: HOY, hasta: HOY }), 201);
    expect((await hoy(e.jefa)).ausencias_por_revisar).toBe(1);
    // Mañana ya no se puede aprobar: queda en Anteriores, sin aviso en Hoy.
    const mañana = AHORA + DIA_MS;
    expect((await hoy(await en(e.jefa, mañana), mañana)).ausencias_por_revisar).toBe(0);
  }, LENTA);

  it("cada acción deja su entrada en la bitácora", async () => {
    const e = await equipo();
    const s = await crearSerie(e.laura, diaria("Cubierta"));
    const otra = await crearSerie(e.laura, diaria("Pausada"));
    // solicitar → aprobar → editar → cancelar
    const a = await exigir<Ausencia>(await crear(e.laura, { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-22", nota: "Privada" }), 201);
    await exigir(await guardar(e.jefa, a.id, { version: 0, aprobar: true, suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }] }), 200);
    await exigir(await guardar(e.jefa, a.id, { version: 1, suplencias: [{ serie_id: s.id, suplente_id: e.luis.id }] }), 200);
    await exigir(await guardar(e.jefa, a.id, { version: 2, hasta: "2026-11-21", suplencias: [{ serie_id: s.id, suplente_id: e.luis.id }] }), 200);
    await exigir(await cancelar(e.jefa, a.id, { version: 3 }), 200);
    // registrar, rechazar, retirar
    const b = await exigir<Ausencia>(await crear(e.jefa, { usuario_id: e.ana.id, desde: "2026-11-24", hasta: "2026-11-24" }), 201);
    const c = await exigir<Ausencia>(await crear(e.luis, { usuario_id: e.luis.id, desde: "2026-11-24", hasta: "2026-11-24" }), 201);
    await exigir(await rechazar(e.jefa, c.id, { version: 0, motivo: "Cierre" }), 200);
    const d = await exigir<Ausencia>(await crear(e.otra, { usuario_id: e.otra.id, desde: "2026-11-24", hasta: "2026-11-24" }), 201);
    await exigir(await cancelar(e.otra, d.id, { version: 0 }), 200);

    const filasDe = (id: number) => sql(
      `SELECT usuario_id, accion, detalle FROM auditoria WHERE entidad = 'ausencia' AND entidad_id = ${lit(id)} ORDER BY id`,
    ).map((f) => [f.usuario_id, f.accion, JSON.parse(String(f.detalle))]);
    const periodo = { usuario_id: e.laura.id, desde: "2026-11-20", hasta: "2026-11-22" };
    expect(filasDe(a.id)).toEqual([
      [e.laura.id, "ausencia.solicitar", periodo],
      [e.jefa.id, "ausencia.aprobar", {
        ...periodo, suplencias: [{ serie_id: s.id, suplente_id: e.ana.id }], cubiertas: 1, pausadas: 1,
      }],
      [e.jefa.id, "ausencia.editar", {
        ...periodo, suplencias: [{ serie_id: s.id, suplente_id: e.luis.id }], cubiertas: 1, pausadas: 1,
      }],
      // Solo cambiaron las fechas: sin suplencias.
      [e.jefa.id, "ausencia.editar", { ...periodo, hasta: "2026-11-21" }],
      [e.jefa.id, "ausencia.cancelar", { ...periodo, hasta: "2026-11-21" }],
    ]);
    expect(filasDe(b.id)).toEqual([[e.jefa.id, "ausencia.registrar", {
      usuario_id: e.ana.id, desde: "2026-11-24", hasta: "2026-11-24", suplencias: [], cubiertas: 0, pausadas: 0,
    }]]);
    expect(filasDe(c.id)).toEqual([
      [e.luis.id, "ausencia.solicitar", { usuario_id: e.luis.id, desde: "2026-11-24", hasta: "2026-11-24" }],
      [e.jefa.id, "ausencia.rechazar", { usuario_id: e.luis.id, desde: "2026-11-24", hasta: "2026-11-24" }],
    ]);
    expect(filasDe(d.id)).toEqual([
      [e.otra.id, "ausencia.solicitar", { usuario_id: e.otra.id, desde: "2026-11-24", hasta: "2026-11-24" }],
      [e.otra.id, "ausencia.retirar", { usuario_id: e.otra.id, desde: "2026-11-24", hasta: "2026-11-24" }],
    ]);
    // Ni la nota ni el motivo llegan a la bitácora; el motivo queda en la ausencia.
    expect(JSON.stringify(filasDe(a.id))).not.toContain("Privada");
    expect(JSON.stringify(filasDe(c.id))).not.toContain("Cierre");
    expect(sql(`SELECT motivo_rechazo FROM ausencias WHERE id = ${lit(c.id)}`)).toEqual([{ motivo_rechazo: "Cierre" }]);
    expect(otra.id).toBeGreaterThan(0);
    // El grupo "ausencias" de la bitácora las filtra.
    const [admin] = await personas([{ rol: "admin", nombre: "Admin de bitácora" }]);
    const r = await como(admin, "GET", `/api/auditoria?desde=${HOY}&hasta=${HOY}&grupo=ausencias&usuario=${e.otra.id}`);
    const pagina = await exigir<{ entradas: { accion: string; nombres: { cuenta: string | null } }[] }>(r, 200);
    expect(pagina.entradas.map((x) => [x.accion, x.nombres.cuenta])).toEqual([
      ["ausencia.retirar", "Otra Persona"],
      ["ausencia.solicitar", "Otra Persona"],
    ]);
  }, LENTA);
});
