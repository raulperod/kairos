// Las fechas que tocan en otro día por un festivo o un fin de semana, en Hoy, el calendario, el
// detalle, la búsqueda, las ausencias y los equipos. En 2027 el 15 de mayo es sábado (con
// `siguiente` pasa al lunes 17) y el 1 de mayo, sábado y festivo (pasa al lunes 3).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import {
  type OpcionesSerie,
  type SesionSembrada,
  iniciarSesion,
  quitarFestivo,
  sembrarEquipo,
  sembrarFestivo,
  sembrarOcurrencia,
  sembrarSerie,
} from "./semillas";
import { AHORA, type Item, type VistaCalendario, type VistaHoy, como, personas, resolver } from "./actividades";

const LENTA = 90_000;
const SABADO = "2027-05-15";
const LUNES = "2027-05-17";
/** Miércoles que se vuelve festivo a media prueba. */
const MIERCOLES = "2027-06-16";
/** 2027-05-17 12:00 en Hermosillo. */
const AHORA_LUNES = Date.UTC(2027, 4, 17, 19);

let equipo: number;
let jefa: SesionSembrada;
let laura: SesionSembrada;
let ana: SesionSembrada;
let luis: SesionSembrada;

beforeAll(async () => {
  equipo = sembrarEquipo("Equipo con festivos");
  [jefa, laura, ana, luis] = await personas([
    { rol: "jefe", nombre: "Julia Jefa", equipoId: equipo },
    { rol: "miembro", nombre: "Laura Titular", equipoId: equipo },
    { rol: "miembro", nombre: "Ana Suplente", equipoId: equipo },
    { rol: "miembro", nombre: "Luis Suplente", equipoId: equipo, desdeEquipo: LUNES },
  ]);
  sembrarFestivo("2027-05-01", "Día del Trabajo");
}, LENTA);

// Iniciar sesión en el futuro (`en`) caduca las demás de esa persona: cada prueba empieza con las suyas.
beforeEach(async () => {
  [jefa, laura, ana, luis] = await Promise.all([jefa, laura, ana, luis].map((quien) => en(quien, AHORA)));
}, LENTA);

afterAll(() => {
  quitarFestivo("2027-05-01");
  quitarFestivo(MIERCOLES);
});

/** Una mensual de Laura en ese día, que pasa al día hábil siguiente. */
function mensual(titulo: string, diaMes: number, extra: Partial<OpcionesSerie> = {}): number {
  return sembrarSerie({
    titulo, usuarioId: laura.id, equipoId: equipo, reglaTipo: "mensual_dia", diaMes,
    fechaInicio: "2027-05-01", siNoHabil: "siguiente", ...extra,
  });
}

async function exigir<T>(r: Response, estado = 200): Promise<T> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Lo de la serie en el calendario de [desde, hasta] de `quien`. */
async function calendario(quien: SesionSembrada, serie: number, desde: string, hasta: string, ahora = AHORA) {
  const r = await como(quien, "GET", `/api/calendario?desde=${desde}&hasta=${hasta}`, undefined, ahora);
  return (await exigir<VistaCalendario>(r)).items.filter((i) => i.serie_id === serie);
}

const resumidas = (items: Item[]) => items.map((i) => [i.fecha_original, i.fecha_efectiva, i.movida_por]);

function fechaTocaba(serie: number, fecha: string): unknown {
  return sql(
    `SELECT fecha_tocaba FROM ocurrencias WHERE serie_id = ${lit(serie)} AND fecha_original = ${lit(fecha)}`,
  )[0].fecha_tocaba;
}

/** La misma persona con una sesión iniciada en `ahora`. */
async function en(quien: SesionSembrada, ahora: number): Promise<SesionSembrada> {
  return { ...quien, cookie: await iniciarSesion(quien.correo, undefined, undefined, ahora) };
}

describe("fecha movida", () => {
  it("mensual_movida_se_ve_y_se_resuelve", async () => {
    const s = mensual("Reporte del 15", 15);
    expect(resumidas(await calendario(laura, s, LUNES, LUNES))).toEqual([[SABADO, LUNES, "sábado"]]);
    expect(await calendario(laura, s, SABADO, SABADO)).toEqual([]);
    const del1 = mensual("Reporte del 1", 1);
    expect(resumidas(await calendario(laura, del1, "2027-05-03", "2027-05-03")))
      .toEqual([["2027-05-01", "2027-05-03", "Día del Trabajo"]]);

    const hecha = await exigir<Item>(await resolver(laura, s, SABADO, { accion: "completar", version: 0 }));
    expect(hecha).toMatchObject({
      fecha_original: SABADO, fecha_efectiva: LUNES, vence: LUNES, movida_por: "sábado", pospuesta: false,
      situacion: "completada", a_tiempo: true,
    });
    expect(fechaTocaba(s, SABADO)).toBe(LUNES);
    // Lo mismo en el detalle (con su historial) y en la búsqueda.
    const detalle = await exigir<{ serie: { si_no_habil: string }; ocurrencia: Item; historial: Item[] }>(
      await como(laura, "GET", `/api/series/${s}?fecha=${SABADO}`));
    expect(detalle.serie.si_no_habil).toBe("siguiente");
    expect(resumidas([detalle.ocurrencia, ...detalle.historial]))
      .toEqual([[SABADO, LUNES, "sábado"], [SABADO, LUNES, "sábado"]]);
    const busqueda = await exigir<{ filas: Item[] }>(
      await como(laura, "GET", `/api/busqueda?desde=${LUNES}&hasta=${LUNES}`));
    expect(resumidas(busqueda.filas.filter((f) => f.serie_id === s))).toEqual([[SABADO, LUNES, "sábado"]]);

    // Comentar conserva la fecha que tocaba, reabrir la borra y omitir la guarda otra vez.
    await exigir(await resolver(laura, s, SABADO, { accion: "comentar", comentario: "Listo", version: 1 }));
    expect(fechaTocaba(s, SABADO)).toBe(LUNES);
    const abierta = await exigir<Item>(await resolver(laura, s, SABADO, { accion: "reabrir", version: 2 }));
    expect([abierta.situacion, abierta.fecha_efectiva]).toEqual(["pendiente", LUNES]);
    expect(fechaTocaba(s, SABADO)).toBeNull();
    await exigir(await resolver(laura, s, SABADO, { accion: "omitir", motivo: "No hubo", version: 3 }));
    expect(fechaTocaba(s, SABADO)).toBe(LUNES);
  }, LENTA);

  it("proximas_dicen_su_original", async () => {
    const s = mensual("Próximas del 15", 15);
    type Proximas = {
      proximas: string[];
      proximas_detalle: { fecha: string; original: string; movida_por: string | null }[];
      ocurrencia: Item | null;
    };
    const detalle = async (consulta = "") =>
      exigir<Proximas>(await como(laura, "GET", `/api/series/${s}${consulta}`));
    const d = await detalle();
    expect(d.proximas_detalle[0]).toEqual({ fecha: LUNES, original: SABADO, movida_por: "sábado" });
    expect(d.proximas_detalle.map((p) => p.fecha)).toEqual(d.proximas);
    // La original da la ocurrencia; el día en que toca no es una fecha de la regla.
    const { ocurrencia } = await detalle(`?fecha=${d.proximas_detalle[0].original}`);
    expect(ocurrencia).toMatchObject({ fecha_original: SABADO, fecha_efectiva: LUNES, movida_por: "sábado" });
    expect((await detalle(`?fecha=${LUNES}`)).ocurrencia).toBeNull();
  }, LENTA);

  it("resuelta_se_queda_al_agregar_el_festivo", async () => {
    const hecha = mensual("Hecha antes del festivo", 16);
    const pendiente = mensual("Pendiente en el festivo", 16);
    // Los miércoles (bit 4).
    const semanal = mensual("Semanal que se salta", 16, { reglaTipo: "semanal", diasSemana: 4, diaMes: null, siNoHabil: "saltar" });
    await exigir(await resolver(laura, hecha, MIERCOLES, { accion: "completar", version: 0 }));
    sembrarFestivo(MIERCOLES, "Día de prueba");
    const junio = (serie: number) => calendario(laura, serie, "2027-06-01", "2027-06-30");
    const items = await junio(hecha);
    expect(resumidas(items)).toEqual([[MIERCOLES, MIERCOLES, null]]);
    expect(items[0].situacion).toBe("completada");
    // Ni sale otra vez el día al que ahora pasaría.
    expect(await calendario(laura, hecha, "2027-06-17", "2027-06-17")).toEqual([]);
    expect(resumidas(await junio(pendiente))).toEqual([[MIERCOLES, "2027-06-17", "Día de prueba"]]);
    expect((await junio(semanal)).map((i) => i.fecha_original))
      .toEqual(["2027-06-02", "2027-06-09", "2027-06-23", "2027-06-30"]);
    // La que se salta no se puede resolver.
    expect((await resolver(laura, semanal, MIERCOLES, { accion: "completar", version: 0 })).status).toBe(404);
  }, LENTA);

  it("la_ultima_se_ve_despues_de_su_fin", async () => {
    const s = mensual("Última del 15", 15, { fechaFin: SABADO });
    expect(await calendario(laura, s, LUNES, LUNES)).toHaveLength(1);
    const luego = await en(laura, AHORA_LUNES);
    const hoy = await exigir<VistaHoy>(await como(luego, "GET", "/api/hoy", undefined, AHORA_LUNES));
    expect(resumidas(hoy.del_dia.filter((i) => i.serie_id === s))).toEqual([[SABADO, LUNES, "sábado"]]);
  }, LENTA);
});

describe("ausencias y equipos", () => {
  /** La jefa registra la ausencia de Laura del lunes 17 al viernes 21 con estas suplencias. */
  async function ausentar(suplencias: { serie_id: number; suplente_id: number }[]): Promise<{ id: number }> {
    return exigir(await como(jefa, "POST", "/api/ausencias", {
      usuario_id: laura.id, desde: LUNES, hasta: "2027-05-21", suplencias,
    }), 201);
  }

  function borrarAusencia(id: number): void {
    sql(`DELETE FROM suplencias WHERE ausencia_id = ${lit(id)}; DELETE FROM ausencias WHERE id = ${lit(id)}`);
  }

  it("suplente_ve_y_resuelve_la_movida", async () => {
    const s = mensual("Cubierta el 17", 15);
    const ausencia = await ausentar([{ serie_id: s, suplente_id: ana.id }]);
    try {
      const suyas = await calendario(ana, s, LUNES, LUNES);
      expect(suyas).toHaveLength(1);
      expect(suyas[0]).toMatchObject({
        fecha_original: SABADO, cubre_a: "Laura Titular", cubierta_por_mi: true, puede_resolver: true,
      });
      expect(await calendario(laura, s, "2027-05-01", "2027-05-31")).toEqual([]);
      expect((await resolver(laura, s, SABADO, { accion: "completar", version: 0 })).status).toBe(403);
      const hecha = await exigir<Item>(await resolver(ana, s, SABADO, { accion: "completar", version: 0 }));
      expect(hecha).toMatchObject({ situacion: "completada", cubre_a: "Laura Titular", fecha_efectiva: LUNES });
      await exigir(await resolver(ana, s, SABADO, { accion: "reabrir", version: 1 }));

      // Pospuesta lejos, sigue siendo de Ana: en su calendario y, ese día, en su lista de series.
      await exigir(await resolver(ana, s, SABADO, {
        accion: "posponer", fecha_nueva: "2027-09-20", motivo: "Sin acceso", version: 2,
      }));
      expect(await calendario(ana, s, "2027-09-20", "2027-09-20")).toHaveLength(1);
      expect(await calendario(laura, s, "2027-09-20", "2027-09-20")).toEqual([]);
      // Luis cubrió hasta el 16 (el tramo tiene el sábado 15, pero la fecha toca el 17): no es suya.
      sql(`UPDATE ausencias SET desde = '2027-05-10' WHERE id = ${lit(ausencia.id)};
           INSERT INTO suplencias (ausencia_id, serie_id, suplente_id, desde, hasta)
           VALUES (${lit(ausencia.id)}, ${lit(s)}, ${lit(luis.id)}, '2027-05-10', '2027-05-16')`);
      expect(await calendario(luis, s, "2027-09-20", "2027-09-20")).toEqual([]);
      const septiembre = Date.UTC(2027, 8, 20, 19);
      const lista = async (quien: SesionSembrada) => {
        const luego = await en(quien, septiembre);
        const r = await como(luego, "GET", "/api/series", undefined, septiembre);
        return (await exigir<{ id: number }[]>(r)).some((x) => x.id === s);
      };
      expect([await lista(ana), await lista(luis), await lista(laura)]).toEqual([true, false, true]);
    } finally {
      borrarAusencia(ausencia.id);
    }
  }, LENTA);

  it("al_cortar_el_tramo_se_parte_en_el_dia_pedido", async () => {
    // Laura falta del 10 al 21 y Ana la cubre; desde el lunes 17 cambia la hora.
    const s = mensual("Cubierta y cortada", 15, { fechaInicio: "2027-04-01" });
    const ausencia = await exigir<{ id: number }>(await como(jefa, "POST", "/api/ausencias", {
      usuario_id: laura.id, desde: "2027-05-10", hasta: "2027-05-21",
      suplencias: [{ serie_id: s, suplente_id: ana.id }],
    }), 201);
    try {
      const nueva = await exigir<{ id: number; fecha_inicio: string }>(
        await como(laura, "POST", `/api/series/${s}/cortar`, { desde: LUNES, hora: "09:00" }), 201);
      expect(nueva.fecha_inicio).toBe(SABADO);
      expect(sql(`SELECT serie_id, desde, hasta FROM suplencias WHERE ausencia_id = ${lit(ausencia.id)} ORDER BY serie_id`))
        .toEqual([
          { serie_id: s, desde: "2027-05-10", hasta: "2027-05-16" },
          { serie_id: nueva.id, desde: LUNES, hasta: "2027-05-21" },
        ]);
      expect(resumidas(await calendario(ana, nueva.id, "2027-05-01", "2027-05-31"))).toEqual([[SABADO, LUNES, "sábado"]]);
      expect(await calendario(laura, nueva.id, "2027-05-01", "2027-05-31")).toEqual([]);
      expect(await calendario(ana, s, "2027-05-01", "2027-05-31")).toEqual([]);
    } finally {
      borrarAusencia(ausencia.id);
    }
  }, LENTA);

  it("ausencia_cuenta_las_que_tocan", async () => {
    // Terminó el sábado 15, pero esa fecha toca el 17, ya en la ausencia.
    const s = mensual("Última en la ausencia", 15, { fechaFin: SABADO });
    const ausencia = await ausentar([{ serie_id: s, suplente_id: ana.id }]);
    try {
      const lista = await exigir<{ actividades: { serie_id: number; fechas: number; suplente_id: number }[] }>(
        await como(jefa, "GET", `/api/ausencias/${ausencia.id}/actividades`));
      expect(lista.actividades.find((a) => a.serie_id === s)).toMatchObject({ fechas: 1, suplente_id: ana.id });
      expect(await calendario(ana, s, LUNES, LUNES)).toHaveLength(1);
    } finally {
      borrarAusencia(ausencia.id);
    }
  }, LENTA);

  it("quien_entra_al_equipo_ve_la_que_toca", async () => {
    // Luis está en el equipo desde el lunes 17.
    const delEquipo = (titulo: string) => mensual(titulo, 15, { paraEquipo: true });
    const pendiente = delEquipo("Del equipo, pendiente");
    expect(resumidas(await calendario(luis, pendiente, "2027-05-01", "2027-05-31")))
      .toEqual([[SABADO, LUNES, "sábado"]]);
    // Resuelta cuando tocaba el 15: no es suya ni se le vuelve a pedir el 17.
    const antes = delEquipo("Del equipo, hecha el 15");
    sembrarOcurrencia({
      serieId: antes, fechaOriginal: SABADO, estado: "completada", completadaEn: "2027-05-15T18:00:00Z",
      completadaPor: laura.id, fechaTocaba: SABADO,
    });
    expect(await calendario(luis, antes, "2027-05-01", "2027-05-31")).toEqual([]);
    expect(await calendario(luis, antes, LUNES, LUNES)).toEqual([]);
    expect(resumidas(await calendario(laura, antes, "2027-05-01", "2027-05-31"))).toEqual([[SABADO, SABADO, null]]);
  }, LENTA);
});
