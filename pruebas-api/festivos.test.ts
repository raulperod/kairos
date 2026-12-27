// Las fechas que tocan en otro día por un festivo o un fin de semana, en Hoy, el calendario, el
// detalle, la búsqueda, las ausencias y los equipos. En 2027 el 15 de mayo es sábado (con
// `siguiente` pasa al lunes 17) y el 1 de mayo, sábado y festivo (pasa al lunes 3).
import { request } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BASE } from "./base";
import { lit, sql } from "./bd";
import {
  ORIGEN,
  type OpcionesSerie,
  type SesionSembrada,
  activarTotp,
  iniciarSesion,
  pedir,
  quitarFestivo,
  sembrarEquipo,
  sembrarFestivo,
  sembrarOcurrencia,
  sembrarSerie,
  sembrarUsuario,
} from "./semillas";
import {
  AHORA, type Item, NOCHE, type VistaCalendario, type VistaHoy, como, errorDe, personas, resolver,
} from "./actividades";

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

// Jueves y viernes, al día hábil siguiente. El viernes se resuelve en su día y luego los dos se vuelven
// festivos: la del viernes ya no se mueve y el lunes queda para la del jueves.
describe("lo ya resuelto no compite ni cambia los cortes", () => {
  const JUEVES = "2027-07-15";
  const VIERNES = "2027-07-16";
  const DESPUES = "2027-07-19";
  const MARTES = "2027-07-20";
  const AHORA_DESPUES = Date.UTC(2027, 6, 19, 19);
  const MOVIDA = [JUEVES, DESPUES, "Puente"];
  const EN_SU_DIA = [VIERNES, VIERNES, null];

  const puente = () => [JUEVES, VIERNES].forEach((dia) => sembrarFestivo(dia, "Puente"));
  const quitarPuente = () => [JUEVES, VIERNES].forEach(quitarFestivo);
  afterEach(quitarPuente);

  const juevesYViernes = (titulo: string, extra: Partial<OpcionesSerie> = {}) =>
    mensual(titulo, 0, { reglaTipo: "semanal", diasSemana: 8 + 16, diaMes: null, ...extra });
  const esosDias = (serie: number, quien = laura) => calendario(quien, serie, "2027-07-12", "2027-07-21");
  const detalle = async (serie: number, fecha: string) => exigir<{ ocurrencia: Item | null }>(
    await como(laura, "GET", `/api/series/${serie}?fecha=${fecha}`));

  it("la_pendiente_toca_el_lunes_en_todas_partes", async () => {
    const s = juevesYViernes("Viernes por adelantado");
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    puente();
    expect(resumidas(await esosDias(s))).toEqual([EN_SU_DIA, MOVIDA]);
    expect(resumidas([(await detalle(s, JUEVES)).ocurrencia!])).toEqual([MOVIDA]);

    // Reabierta, la del viernes gana el lunes y la del jueves no sale ni se puede completar.
    const reabierta = await exigir<Item>(await resolver(laura, s, VIERNES, { accion: "reabrir", version: 1 }));
    expect(resumidas([reabierta])).toEqual([[VIERNES, DESPUES, "Puente"]]);
    expect(resumidas(await esosDias(s))).toEqual([[VIERNES, DESPUES, "Puente"]]);
    expect((await detalle(s, JUEVES)).ocurrencia).toBeNull();
    expect((await resolver(laura, s, JUEVES, { accion: "completar", version: 0 })).status).toBe(404);

    // Omitida en su día, igual que completada.
    quitarPuente();
    await exigir(await resolver(laura, s, VIERNES, { accion: "omitir", motivo: "No hace falta", version: 2 }));
    puente();
    expect(resumidas(await esosDias(s))).toEqual([EN_SU_DIA, MOVIDA]);

    // Ese lunes sale en Hoy y se completa ahí.
    laura = await en(laura, AHORA_DESPUES);
    const hoy = await exigir<VistaHoy>(await como(laura, "GET", "/api/hoy", undefined, AHORA_DESPUES));
    expect(resumidas(hoy.del_dia.filter((i) => i.serie_id === s))).toEqual([MOVIDA]);
    const hecha = await exigir<Item>(
      await resolver(laura, s, JUEVES, { accion: "completar", version: 0 }, AHORA_DESPUES));
    expect(resumidas([hecha])).toEqual([MOVIDA]);
    expect(hecha.a_tiempo).toBe(true);
    expect(fechaTocaba(s, JUEVES)).toBe(DESPUES);
  }, LENTA);

  it("una_fecha_vieja_ve_a_las_que_compitieron", async () => {
    // Seis meses después, fuera de la ventana de arrastre.
    const s = juevesYViernes("Viernes por adelantado, vieja");
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    puente();
    const enero = Date.UTC(2028, 0, 20, 19);
    laura = await en(laura, enero);
    const tarde = await exigir<Item>(await resolver(laura, s, JUEVES, { accion: "completar", version: 0 }, enero));
    expect(resumidas([tarde])).toEqual([MOVIDA]);
    expect(tarde.a_tiempo).toBe(false);
  }, LENTA);

  it("la_pospuesta_lejos_y_la_ausencia_siguen_el_lunes", async () => {
    const s = juevesYViernes("Viernes por adelantado, cubierta");
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    puente();
    const ausencia = await exigir<{ id: number }>(await como(jefa, "POST", "/api/ausencias", {
      usuario_id: laura.id, desde: VIERNES, hasta: DESPUES, suplencias: [{ serie_id: s, suplente_id: ana.id }],
    }), 201);
    try {
      const { actividades } = await exigir<{ actividades: { serie_id: number; fechas: number }[] }>(
        await como(jefa, "GET", `/api/ausencias/${ausencia.id}/actividades`));
      // La del viernes, en su día, y la del jueves, el lunes.
      expect(actividades.find((a) => a.serie_id === s)?.fechas).toBe(2);
      // Tocaba el lunes, que cubre Ana: pospuesta a octubre sigue siendo suya.
      await exigir(await resolver(ana, s, JUEVES, {
        accion: "posponer", fecha_nueva: "2027-10-20", motivo: "Sin acceso", version: 0,
      }));
      expect(await calendario(ana, s, "2027-10-20", "2027-10-20")).toHaveLength(1);
      expect(await calendario(laura, s, "2027-10-20", "2027-10-20")).toEqual([]);
      const octubre = Date.UTC(2027, 9, 20, 19);
      const luego = await en(ana, octubre);
      const series = await exigir<{ id: number }[]>(await como(luego, "GET", "/api/series", undefined, octubre));
      expect(series.some((x) => x.id === s)).toBe(true);
      // También en diciembre, cuando ni octubre ni la ventana de arrastre traen lo de julio.
      const diciembre = Date.UTC(2027, 11, 20, 19);
      for (const [quien, cuantas] of [[ana, 1], [laura, 0]] as const) {
        const suyas = await calendario(await en(quien, diciembre), s, "2027-10-20", "2027-10-20", diciembre);
        expect(suyas).toHaveLength(cuantas);
      }
    } finally {
      sql(`DELETE FROM suplencias WHERE ausencia_id = ${lit(ausencia.id)};
           DELETE FROM ausencias WHERE id = ${lit(ausencia.id)}`);
    }
  }, LENTA);

  it("el_corte_no_se_bloquea_por_una_hecha_en_su_dia", async () => {
    // Solo viernes: con la lista de hoy, la del 16 tocaría el lunes 19 y bloquearía el corte.
    const s = juevesYViernes("Viernes, cortada el lunes", { diasSemana: 16 });
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    puente();
    const nueva = await exigir<{ id: number; fecha_inicio: string }>(
      await como(laura, "POST", `/api/series/${s}/cortar`, { desde: DESPUES, hora: "09:00" }), 201);
    expect(nueva.fecha_inicio).toBe(DESPUES);
    expect(resumidas(await esosDias(s))).toEqual([EN_SU_DIA]);
    expect(resumidas(await calendario(laura, nueva.id, "2027-07-12", "2027-07-31")))
      .toEqual([["2027-07-23", "2027-07-23", null], ["2027-07-30", "2027-07-30", null]]);
  }, LENTA);

  it("la_retenida_no_sale_doble_al_cortar_con_otra_regla", async () => {
    const s = juevesYViernes("Jueves retenido");
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    puente();
    const nueva = await exigir<{ id: number; fecha_inicio: string }>(
      await como(laura, "POST", `/api/series/${s}/cortar`, {
        desde: DESPUES, regla_tipo: "diaria", regla_intervalo: 1,
      }), 201);
    expect(nueva.fecha_inicio).toBe(MARTES);
    expect(resumidas(await esosDias(s))).toEqual([EN_SU_DIA, MOVIDA]);
    expect((await esosDias(nueva.id)).map((i) => i.fecha_efectiva)).toEqual([MARTES, "2027-07-21"]);
  }, LENTA);

  it("la_hecha_el_lunes_sigue_ahi_sin_el_festivo_y_bloquea_su_corte", async () => {
    const s = juevesYViernes("Hecha el lunes", { diasSemana: 16 });
    puente();
    await exigir(await resolver(laura, s, VIERNES, { accion: "completar", version: 0 }));
    quitarPuente();
    expect(resumidas(await esosDias(s))).toEqual([[VIERNES, DESPUES, null]]);
    const cortar = (desde: string) => como(laura, "POST", `/api/series/${s}/cortar`, { desde, hora: "09:00" });
    const rechazado = await cortar(DESPUES);
    expect(rechazado.status).toBe(422);
    expect((await errorDe(rechazado)).mensaje).toContain(MARTES);
    await exigir(await cortar(MARTES), 201);
  }, LENTA);
});

// La lista de festivos y sus rutas. «Hoy» siempre es simulado (`X-Dev-Ahora`): nada depende del día
// en que corre la suite. Cada prueba quita lo que agregó o sembró: la base es de todos.
describe("lista de festivos", () => {
  const RUTA = "/api/administracion/festivos";
  const HOY = "2026-11-10";
  interface Festivo { fecha: string; nombre: string }
  interface Administracion {
    festivos: (Festivo & { agregado_por_nombre: string; se_puede_quitar: boolean })[];
    propuestos: Festivo[];
  }

  let admin: SesionSembrada;
  let previos: string[] = [];
  const guardados = () => sql("SELECT fecha FROM festivos ORDER BY fecha").map((f) => String(f.fecha));

  beforeAll(async () => {
    admin = await adminEn(AHORA);
  }, LENTA);
  beforeEach(() => {
    previos = guardados();
  });
  afterEach(() => {
    for (const fecha of guardados()) if (!previos.includes(fecha)) quitarFestivo(fecha);
  });

  /** Una administración nueva con la sesión iniciada en `ahora`. */
  async function adminEn(ahora: number): Promise<SesionSembrada> {
    const cuenta = sembrarUsuario({ rol: "admin", nombre: "Adela Festivos" });
    const cookie = await iniciarSesion(cuenta.correo, undefined, undefined, ahora);
    await activarTotp(cuenta.correo, cookie, ahora);
    return { ...cuenta, cookie };
  }

  const agregar = (festivos: Festivo[], quien = admin, ahora = AHORA) =>
    como(quien, "POST", RUTA, { festivos }, ahora);
  const lista = async (quien = admin, ahora = AHORA) =>
    exigir<Administracion>(await como(quien, "GET", RUTA, undefined, ahora));
  const uno = (fecha: string, nombre = "Puente") => ({ fecha, nombre });

  async function rechazo(r: Response): Promise<[number, string | undefined, string]> {
    const error = await errorDe(r);
    return [r.status, error.campo, error.mensaje];
  }

  it("solo_la_administracion_las_cambia_y_cualquier_sesion_los_lee", async () => {
    sembrarFestivo("2026-12-08", "De prueba");
    for (const quien of [jefa, laura]) {
      for (const [metodo, ruta, cuerpo] of [
        ["GET", RUTA, undefined],
        ["POST", RUTA, { festivos: [uno("2026-12-09")] }],
        ["PATCH", `${RUTA}/2026-12-08`, { nombre: "Otro" }],
        ["DELETE", `${RUTA}/2026-12-08`, undefined],
      ] as const) {
        expect((await como(quien, metodo, ruta, cuerpo)).status, `${metodo} ${ruta}`).toBe(403);
      }
      const r = await como(quien, "GET", "/api/festivos?desde=2026-12-01&hasta=2026-12-31");
      expect(await exigir<Festivo[]>(r)).toEqual([{ fecha: "2026-12-08", nombre: "De prueba" }]);
    }
    expect(guardados()).toContain("2026-12-08");
    expect(guardados()).not.toContain("2026-12-09");
    const sinSesion = await pedir("GET", "/api/festivos?desde=2026-12-01&hasta=2026-12-31", {
      correo: laura.correo, ahora: AHORA,
    });
    expect(sinSesion.status).toBe(401);
  }, LENTA);

  it("la_consulta_admite_800_dias_como_maximo", async () => {
    const pedirRango = (desde: string, hasta: string) =>
      como(laura, "GET", `/api/festivos?desde=${desde}&hasta=${hasta}`);
    // Del 1 de enero de 2026 al 10 de marzo de 2028 son 800 días.
    expect((await pedirRango("2026-01-01", "2028-03-10")).status).toBe(200);
    for (const [desde, hasta] of [["2026-01-01", "2028-03-11"], ["2026-12-02", "2026-12-01"]]) {
      const [estado, campo] = await rechazo(await pedirRango(desde, hasta));
      expect([estado, campo]).toEqual([422, "hasta"]);
    }
  }, LENTA);

  it("alta_todo_o_nada", async () => {
    await exigir(await agregar([uno("2026-12-08")]), 201);
    const antes = guardados();
    expect(await rechazo(await agregar([uno("2026-12-09"), uno("2026-12-10"), uno("2026-12-08")])))
      .toEqual([422, "fecha", "El 2026-12-08 ya es festivo"]);
    // Repetida dentro de la misma lista.
    expect(await rechazo(await agregar([uno("2026-12-09"), uno("2026-12-09")])))
      .toEqual([422, "fecha", "El 2026-12-09 ya es festivo"]);
    const dias = Array.from({ length: 51 }, (_, i) =>
      new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
    for (const festivos of [
      [uno("2026-12-09", "")], [uno("2026-12-09", "a".repeat(81))], [], dias.map((d) => uno(d)),
    ]) {
      expect((await agregar(festivos)).status, JSON.stringify(festivos).slice(0, 80)).toBe(422);
    }
    expect(await rechazo(await agregar([uno("2026-11-09")])))
      .toEqual([422, "fecha", "No se puede agregar un festivo pasado (2026-11-09)"]);
    // Dos años y un día.
    expect(await rechazo(await agregar([uno("2026-12-09"), uno("2028-11-11")])))
      .toEqual([422, "fecha", "El festivo 2028-11-11 está a más de dos años"]);
    expect(guardados()).toEqual(antes);
    const creados = await exigir<Festivo[]>(await agregar([uno(HOY, "  Hoy  "), uno("2028-11-10")]), 201);
    expect(creados).toEqual([{ fecha: HOY, nombre: "Hoy" }, { fecha: "2028-11-10", nombre: "Puente" }]);
  }, LENTA);

  it("hoy_y_agregado_el_son_el_dia_local", async () => {
    // En UTC ya es el 11, pero en Hermosillo sigue siendo el 10.
    await exigir(await agregar([uno(HOY)], admin, NOCHE), 201);
    expect(sql(`SELECT agregado_el, agregado_por FROM festivos WHERE fecha = ${lit(HOY)}`))
      .toEqual([{ agregado_el: HOY, agregado_por: admin.id }]);
  }, LENTA);

  it("propuestos_sin_los_que_ya_estan", async () => {
    const { propuestos } = await lista();
    expect(propuestos).toContainEqual({ fecha: "2026-11-16", nombre: "Día de la Revolución" });
    // Ni los pasados ni el 1 de mayo de 2027, que ya está.
    expect(propuestos.map((p) => p.fecha)).not.toContain("2026-09-16");
    expect(propuestos.map((p) => p.fecha)).not.toContain("2027-05-01");
    await exigir(await agregar([uno("2026-11-16", "Día de la Revolución")]), 201);
    const despues = await lista();
    expect(despues.propuestos.map((p) => p.fecha)).toEqual(propuestos.map((p) => p.fecha).slice(1));
    expect(despues.festivos).toContainEqual({
      fecha: "2026-11-16", nombre: "Día de la Revolución",
      agregado_por_nombre: "Adela Festivos", se_puede_quitar: true,
    });
  }, LENTA);

  it("renombrar_conserva_agregado_el", async () => {
    sembrarFestivo("2026-12-08", "Con errata", "2026-10-01");
    const r = await como(admin, "PATCH", `${RUTA}/2026-12-08`, { nombre: " Corregido " });
    expect(await exigir<Festivo>(r)).toEqual({ fecha: "2026-12-08", nombre: "Corregido" });
    expect(sql("SELECT nombre, agregado_el FROM festivos WHERE fecha = '2026-12-08'"))
      .toEqual([{ nombre: "Corregido", agregado_el: "2026-10-01" }]);
    // Con el mismo nombre responde igual, pero no deja nada en la bitácora.
    const entradas = () =>
      Number(sql(`SELECT count(*) AS n FROM auditoria WHERE usuario_id = ${lit(admin.id)} AND accion LIKE 'festivo.%'`)[0].n);
    const antes = entradas();
    const igual = await como(admin, "PATCH", `${RUTA}/2026-12-08`, { nombre: "Corregido " });
    expect(await exigir<Festivo>(igual)).toEqual({ fecha: "2026-12-08", nombre: "Corregido" });
    expect(entradas()).toBe(antes);
    await exigir(await como(admin, "PATCH", `${RUTA}/2026-12-08`, { nombre: "Otro más" }));
    expect(entradas()).toBe(antes + 1);
    for (const fecha of ["2026-12-09", "2026-13-01", "nada"]) {
      expect((await como(admin, "PATCH", `${RUTA}/${fecha}`, { nombre: "X" })).status, fecha).toBe(404);
      expect((await como(admin, "DELETE", `${RUTA}/${fecha}`)).status, fecha).toBe(404);
    }
    const vacio = await como(admin, "PATCH", `${RUTA}/2026-12-08`, { nombre: "" });
    expect((await rechazo(vacio)).slice(0, 2)).toEqual([422, "nombre"]);
  }, LENTA);

  it("quitar", async () => {
    const quitar = (fecha: string, quien = admin, ahora = AHORA) =>
      como(quien, "DELETE", `${RUTA}/${fecha}`, undefined, ahora);
    const deHoy = [422, "fecha", "Solo se puede quitar un festivo posterior a hoy"];

    await exigir(await agregar([uno(HOY), uno("2026-11-11")]), 201);
    expect(await rechazo(await quitar(HOY))).toEqual(deHoy);
    await exigir(await quitar("2026-11-11"));
    expect(guardados()).not.toContain("2026-11-11");
    expect((await quitar("2026-11-11")).status).toBe(404);

    // El sábado 14 el viernes 13 ya pasó: el lunes 16, agregado hace semanas, ya no se quita.
    const sabado = Date.UTC(2026, 10, 14, 19);
    const luego = await adminEn(sabado);
    sembrarFestivo("2026-11-16", "Agregado hace semanas", "2026-10-01");
    expect(await rechazo(await quitar("2026-11-16", luego, sabado))).toEqual([
      422, "fecha", "Ya pasó el día al que se adelantaron las actividades de este festivo",
    ]);
    expect((await lista(luego, sabado)).festivos.find((f) => f.fecha === "2026-11-16"))
      .toMatchObject({ se_puede_quitar: false });
    // Agregado este mismo fin de semana, sí.
    sql("UPDATE festivos SET agregado_el = '2026-11-14' WHERE fecha = '2026-11-16'");
    await exigir(await quitar("2026-11-16", luego, sabado));
  }, LENTA);

  it("al_quitar_vuelven_a_su_dia", async () => {
    const [remi] = await personas([{ nombre: "Remi Festivo" }]);
    const comun = { usuarioId: remi.id, fechaInicio: "2026-12-01" };
    // El 8 de diciembre de 2026 es martes.
    const diaria = sembrarSerie({ ...comun, titulo: "Ronda del 8", reglaTipo: "diaria", siNoHabil: "saltar" });
    const delOcho = sembrarSerie({
      ...comun, titulo: "Pago del 8", reglaTipo: "mensual_dia", diaMes: 8, siNoHabil: "siguiente",
    });
    const semana = async () => ({
      diaria: (await calendario(remi, diaria, "2026-12-07", "2026-12-09")).map((i) => i.fecha_original),
      mensual: resumidas(await calendario(remi, delOcho, "2026-12-07", "2026-12-09")),
    });
    await exigir(await agregar([uno("2026-12-08")]), 201);
    expect(await semana()).toEqual({
      diaria: ["2026-12-07", "2026-12-09"],
      mensual: [["2026-12-08", "2026-12-09", "Puente"]],
    });
    await exigir(await como(admin, "DELETE", `${RUTA}/2026-12-08`));
    expect(await semana()).toEqual({
      diaria: ["2026-12-07", "2026-12-08", "2026-12-09"],
      mensual: [["2026-12-08", "2026-12-08", null]],
    });
  }, LENTA);

  describe("dos administradores a la vez", () => {
    let otra: SesionSembrada;
    /** La última entrada de la bitácora antes de la prueba. */
    let desde: number;
    const VUELTAS = [1, 2, 3, 4, 5];

    beforeAll(async () => {
      otra = await adminEn(AHORA);
    }, LENTA);
    beforeEach(() => {
      desde = Number(sql("SELECT coalesce(max(id), 0) AS n FROM auditoria")[0].n);
    });

    /** Lo que las dos dejaron en la bitácora desde que empezó la prueba. */
    const bitacora = () =>
      sql(`SELECT accion, detalle FROM auditoria WHERE id > ${lit(desde)}
           AND usuario_id IN (${lit(admin.id)}, ${lit(otra.id)}) AND accion LIKE 'festivo.%' ORDER BY id`)
        .map((f): Record<string, string> => ({ accion: String(f.accion), ...JSON.parse(String(f.detalle)) }));
    const de = (fecha: string) => bitacora().filter((e) => e.fecha === fecha);
    const enBase = (fecha: string) => sql(`SELECT nombre FROM festivos WHERE fecha = ${lit(fecha)}`);
    const quitarComo = (quien: SesionSembrada, fecha: string) =>
      como(quien, "DELETE", `${RUTA}/${fecha}`, undefined, AHORA);

    it("agregar_la_misma_fecha", async () => {
      for (const v of VUELTAS) {
        const fecha = `2026-12-0${v}`;
        const respuestas = await Promise.all([admin, otra].map((quien) => agregar([uno(fecha)], quien)));
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 422]);
        const perdio = respuestas.find((r) => r.status === 422) as Response;
        expect(await rechazo(perdio)).toEqual([422, "fecha", `El ${fecha} ya es festivo`]);
        expect(enBase(fecha)).toEqual([{ nombre: "Puente" }]);
        expect(de(fecha)).toEqual([{ accion: "festivo.agregar", fecha, nombre: "Puente" }]);
      }
    }, LENTA);

    it("listas_que_comparten_una_fecha", async () => {
      for (const v of VUELTAS) {
        const comun = `2026-12-${10 + v}`;
        // La común va en medio: la que pierde ya había mandado insertar la primera.
        const listas = [
          [`2027-01-0${v}`, comun, `2027-02-0${v}`],
          [`2027-03-0${v}`, comun, `2027-04-0${v}`],
        ];
        const respuestas = await Promise.all(
          [admin, otra].map((quien, i) => agregar(listas[i].map((f) => uno(f)), quien)),
        );
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 422]);
        const gano = respuestas[0].status === 201 ? 0 : 1;
        expect(await rechazo(respuestas[1 - gano])).toEqual([422, "fecha", `El ${comun} ya es festivo`]);
        for (const fecha of listas[gano]) {
          expect(enBase(fecha), fecha).toHaveLength(1);
          expect(de(fecha).map((e) => e.accion), fecha).toEqual(["festivo.agregar"]);
        }
        for (const fecha of listas[1 - gano].filter((f) => f !== comun)) {
          expect(enBase(fecha), fecha).toEqual([]);
          expect(de(fecha), fecha).toEqual([]);
        }
      }
    }, LENTA);

    it("quitar_la_misma", async () => {
      for (const v of VUELTAS) {
        const fecha = `2026-12-0${v}`;
        sembrarFestivo(fecha, "Puente");
        const respuestas = await Promise.all([admin, otra].map((quien) => quitarComo(quien, fecha)));
        expect(respuestas.map((r) => r.status).sort()).toEqual([200, 404]);
        expect(enBase(fecha)).toEqual([]);
        expect(de(fecha)).toEqual([{ accion: "festivo.quitar", fecha, nombre: "Puente" }]);
      }
    }, LENTA);

    /**
     * Renombra mandando el cuerpo hasta que `enMedio` termina: la ruta busca el festivo antes de
     * leerlo, así que `enMedio` cae entre esa lectura y la escritura.
     */
    function renombrarLento(fecha: string, enMedio: () => Promise<Response>) {
      return new Promise<{ estado: number; otra: Response }>((resolver, rechazar) => {
        const cuerpo = JSON.stringify({ nombre: "Después" });
        let otraRespuesta: Response;
        const peticion = request(`${BASE}${RUTA}/${fecha}`, {
          method: "PATCH",
          headers: {
            "X-Dev-Correo": admin.correo, Cookie: admin.cookie, "X-Dev-Ahora": String(AHORA), Origin: ORIGEN,
            "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cuerpo), Connection: "close",
          },
        }, (respuesta) => {
          respuesta.resume();
          respuesta.on("end", () => resolver({ estado: respuesta.statusCode ?? 0, otra: otraRespuesta }));
        });
        peticion.on("error", rechazar);
        peticion.flushHeaders();
        // La pausa deja que la ruta llegue a esperar el cuerpo.
        new Promise((seguir) => setTimeout(seguir, 300))
          .then(enMedio)
          .then((r) => {
            otraRespuesta = r;
            peticion.end(cuerpo);
          })
          .catch(rechazar);
      });
    }

    it("quitar_mientras_se_renombra", async () => {
      const fecha = "2026-12-21";
      sembrarFestivo(fecha, "Antes");
      const { estado, otra: quitado } = await renombrarLento(fecha, () => quitarComo(otra, fecha));
      expect([quitado.status, estado]).toEqual([200, 404]);
      expect(enBase(fecha)).toEqual([]);
      expect(de(fecha)).toEqual([{ accion: "festivo.quitar", fecha, nombre: "Antes" }]);
    }, LENTA);

    it("renombrar_y_quitar_a_la_vez", async () => {
      for (const v of VUELTAS) {
        const fecha = `2026-12-0${v}`;
        sembrarFestivo(fecha, "Antes");
        // El orden entre las dos no es fijo: en las vueltas pares el quitado sale un poco
        // después, para ver también el cambio de nombre antes.
        const [r, q] = await Promise.all([
          como(admin, "PATCH", `${RUTA}/${fecha}`, { nombre: "Después" }, AHORA),
          new Promise((seguir) => setTimeout(seguir, v % 2 ? 0 : 200)).then(() => quitarComo(otra, fecha)),
        ]);
        expect(q.status).toBe(200);
        expect([200, 404]).toContain(r.status);
        expect(enBase(fecha)).toEqual([]);
        // Si el cambio de nombre entró, el quitado se llevó el nombre nuevo.
        const quitado = (nombre: string) => ({ accion: "festivo.quitar", fecha, nombre });
        expect(de(fecha)).toEqual(r.status === 200
          ? [{ accion: "festivo.renombrar", fecha, nombre: "Después", antes: "Antes" }, quitado("Después")]
          : [quitado("Antes")]);
      }
    }, LENTA);
  });

  it("calendario_trae_festivos", async () => {
    await exigir(await agregar([uno("2026-12-08", "Dentro"), uno("2027-01-05", "Fuera")]), 201);
    const diciembre = async () =>
      exigir<VistaCalendario & { festivos: Festivo[] }>(
        await como(laura, "GET", "/api/calendario?desde=2026-12-01&hasta=2026-12-31"));
    expect((await diciembre()).festivos).toEqual([{ fecha: "2026-12-08", nombre: "Dentro" }]);
    await exigir(await como(admin, "DELETE", `${RUTA}/2026-12-08`));
    expect((await diciembre()).festivos).toEqual([]);
  }, LENTA);

  it("festivo_de_hoy_saca_la_diaria", async () => {
    const [rita] = await personas([{ nombre: "Rita Festivo" }]);
    const diariaDe = (titulo: string, siNoHabil: "saltar" | "igual") => sembrarSerie({
      titulo, usuarioId: rita.id, reglaTipo: "diaria", fechaInicio: HOY, arrastrar: true, siNoHabil,
    });
    const saltada = diariaDe("Ronda que salta", "saltar");
    const firme = diariaDe("Ronda que se hace igual", "igual");
    const deHoy = async () =>
      (await exigir<VistaHoy>(await como(rita, "GET", "/api/hoy"))).del_dia.map((i) => i.serie_id).sort();
    expect(await deHoy()).toEqual([saltada, firme].sort());
    await exigir(await agregar([uno(HOY)]), 201);
    expect(await deHoy()).toEqual([firme]);

    // Al día siguiente, la que saltó no quedó atrasada ni cuenta como esperada.
    const miercoles = Date.UTC(2026, 10, 11, 19);
    const manana = await en(rita, miercoles);
    const hoy = await exigir<VistaHoy>(await como(manana, "GET", "/api/hoy", undefined, miercoles));
    // En una diaria la racha va en la fila de hoy: la que saltó no la tiene.
    const atrasos = [...hoy.atrasadas, ...hoy.del_dia].map((i) => [i.serie_id, i.atraso]);
    expect(Object.fromEntries(atrasos)).toEqual({ [saltada]: null, [firme]: { desde: HOY, fechas: 1 } });
    const estadisticas = await exigir<{ total: { esperadas: number; sin_resolver: number } }>(
      await como(manana, "GET", `/api/estadisticas?desde=${HOY}&hasta=${HOY}`, undefined, miercoles));
    // Solo la que se hace igual.
    expect(estadisticas.total).toMatchObject({ esperadas: 1, sin_resolver: 1 });
  }, LENTA);
});
