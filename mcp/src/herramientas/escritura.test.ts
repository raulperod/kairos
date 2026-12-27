// Las herramientas de escritura de pendientes: esquemas de entrada y lo que mandan a Kairos.
import { describe, expect, it } from "vitest";
import { AMBOS, entornoDePrueba, llamar } from "../../test/entorno";
import { HERRAMIENTAS_ESCRITURA } from "./escritura";

function esquema(nombre: string) {
  const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === nombre);
  if (!h) throw new Error(`sin ${nombre}`);
  return h.entrada;
}

const SERIE = {
  id: 41, titulo: "Nueva", descripcion: null, hora: null, duracion_min: null, prioridad: "media",
  regla_tipo: "unica", regla_intervalo: null, regla_dias_semana: null, regla_dia_mes: null, regla_posicion: null,
  regla_mes: null, fecha_inicio: "2026-11-10", fecha_fin: null, arrastrar: false, creador_id: 5,
  a_cargo: { tipo: "personas", personas: [{ id: 5, nombre: "Yo" }] }, equipo_id: 1, creado_en: "x",
};

const ITEM = {
  serie_id: 41, titulo: "Nueva", hora: null, prioridad: "media", fecha_original: "2026-11-10",
  fecha_efectiva: "2026-11-10", situacion: "completada", categoria: null, version: 2,
};

describe("esquemas", () => {
  const crear = esquema("crear_pendiente");

  it("crear_pendiente acepta lo válido", () => {
    expect(crear.safeParse({ titulo: "a".repeat(120), fecha: "2026-02-28", hora: "23:59", prioridad: "alta" }).success).toBe(true);
  });

  it("rechaza titulo de 121 caracteres, fecha 2026-13-01 y hora 25:00", () => {
    expect(crear.safeParse({ titulo: "a".repeat(121), fecha: "2026-11-10" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "", fecha: "2026-11-10" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-13-01" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-02-30" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "10/11/2026" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-11-10", hora: "25:00" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-11-10", hora: "9:00" }).success).toBe(false);
    expect(esquema("editar_pendiente").safeParse({ actividad_id: 1, hora: "25:00" }).success).toBe(false);
    expect(esquema("completar_pendiente").safeParse({ actividad_id: 1, fecha: "2026-13-01" }).success).toBe(false);
  });

  it("notas ≤ 2 000, comentario ≤ 1 000, prioridad alta|media|baja, recurrencia con tipo conocido", () => {
    expect(crear.safeParse({ titulo: "x", fecha: "2026-11-10", notas: "n".repeat(2001) }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-11-10", prioridad: "urgente" }).success).toBe(false);
    expect(crear.safeParse({ titulo: "x", fecha: "2026-11-10", recurrencia: { tipo: "horaria" } }).success).toBe(false);
    expect(
      crear.safeParse({ titulo: "x", fecha: "2026-11-10", recurrencia: { tipo: "semanal", dias_semana: 5 } }).success,
    ).toBe(true);
    const completar = esquema("completar_pendiente");
    expect(completar.safeParse({ actividad_id: 1, fecha: "2026-11-10", comentario: "c".repeat(1001) }).success).toBe(false);
    expect(completar.safeParse({ actividad_id: 1, fecha: "2026-11-10", comentario: "c".repeat(1000) }).success).toBe(true);
  });

  it.each([
    ["crear_pendiente", { titulo: "x", fecha: "2026-11-10", a_cargo: { personas: [9] } }],
    ["crear_pendiente", { titulo: "x", fecha: "2026-11-10", recurrencia: { tipo: "diaria", usuario: 9 } }],
    ["editar_pendiente", { actividad_id: 1, titulo: "x", responsable_id: 9 }],
    ["completar_pendiente", { actividad_id: 1, fecha: "2026-11-10", usuario: 9 }],
    ["reabrir_pendiente", { actividad_id: 1, fecha: "2026-11-10", version: 3 }],
    ["posponer_pendiente", { actividad_id: 1, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo: "m", version: 3 }],
    ["omitir_pendiente", { actividad_id: 1, fecha: "2026-11-10", motivo: "m", usuario: 9 }],
    ["comentar_pendiente", { actividad_id: 1, fecha: "2026-11-10", comentario: "c", accion: "completar" }],
  ])("%s rechaza un campo que no existe (%o), en vez de ignorarlo", (nombre, args) => {
    expect(esquema(nombre).safeParse(args).success).toBe(false);
  });

  it("un campo desconocido no llega a Kairos: error de validación", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "x", fecha: "2026-11-10", a_cargo: { equipo: 1 } });
    expect(r.esError || r.mensaje.error !== undefined).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("un título de 10 000 caracteres no llega a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "x".repeat(10_000), fecha: "2026-11-10" });
    expect(r.esError || r.mensaje.error !== undefined).toBe(true);
    expect(llamadas).toEqual([]);
  });
});

describe("crear_pendiente", () => {
  const crearEsquema = () => esquema("crear_pendiente");

  it("manda si_no_habil si viene y lo omite si no", async () => {
    const { env, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    const base = { titulo: "Nueva", fecha: "2026-11-10" };
    await llamar(env, AMBOS, "crear_pendiente", { ...base, recurrencia: { tipo: "semanal", dias_semana: 31, si_no_habil: "saltar" } });
    await llamar(env, AMBOS, "crear_pendiente", { ...base, recurrencia: { tipo: "diaria" } });
    expect(cuerpos[0]).toMatchObject({ regla_tipo: "semanal", regla_dias_semana: 31, si_no_habil: "saltar" });
    expect(cuerpos[1]).not.toHaveProperty("si_no_habil");
  });

  it("si_no_habil: solo los cuatro valores, y no se edita", () => {
    const base = { titulo: "x", fecha: "2026-11-10" };
    for (const si_no_habil of ["igual", "saltar", "siguiente", "anterior"]) {
      expect(crearEsquema().safeParse({ ...base, recurrencia: { tipo: "diaria", si_no_habil } }).success).toBe(true);
    }
    expect(crearEsquema().safeParse({ ...base, recurrencia: { tipo: "diaria", si_no_habil: "mover" } }).success).toBe(false);
    expect(esquema("editar_pendiente").safeParse({ actividad_id: 1, si_no_habil: "saltar" }).success).toBe(false);
  });

  it("subtareas: acepta 20 títulos y rechaza 21, vacío y títulos vacíos", () => {
    const base = { titulo: "x", fecha: "2026-11-10" };
    const titulos = (n: number) => Array.from({ length: n }, (_, i) => `Paso ${i + 1}`);
    expect(crearEsquema().safeParse({ ...base, subtareas: titulos(20) }).success).toBe(true);
    expect(crearEsquema().safeParse({ ...base, subtareas: titulos(21) }).success).toBe(false);
    expect(crearEsquema().safeParse({ ...base, subtareas: [""] }).success).toBe(false);
    expect(crearEsquema().safeParse({ ...base, subtareas: [] }).success).toBe(false);
  });

  it("con subtareas las manda, lee la serie y devuelve sus ids", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      "POST /api/series": () => Response.json(SERIE, { status: 201 }),
      "GET /api/series/41": () =>
        Response.json({ serie: SERIE, subtareas: [{ id: 7, titulo: "Uno", orden: 1 }, { id: 8, titulo: "Dos", orden: 2 }] }),
    });
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "Nueva", fecha: "2026-11-10", subtareas: ["Uno", "Dos"] });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["POST /api/series", "GET /api/series/41"]);
    expect(cuerpos[0]).toMatchObject({ subtareas: ["Uno", "Dos"] });
    expect(r.datos.subtareas).toEqual([{ subtarea_id: 7, titulo: "Uno" }, { subtarea_id: 8, titulo: "Dos" }]);
    expect(r.datos.actividad_id).toBe(41);
  });

  it("si falla la lectura de las subtareas no falla la herramienta: devuelve la actividad con un aviso", async () => {
    const { env, llamadas } = entornoDePrueba({
      "POST /api/series": () => Response.json(SERIE, { status: 201 }),
      "GET /api/series/41": () => new Response("boom", { status: 500 }),
    });
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "Nueva", fecha: "2026-11-10", subtareas: ["Uno"] });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["POST /api/series", "GET /api/series/41"]);
    expect(r.datos.actividad_id).toBe(41);
    expect(r.datos).not.toHaveProperty("subtareas");
    expect(r.datos.aviso).toBe(
      "La actividad se creó, pero no se pudieron leer sus subtareas; usa detalle_pendiente para verlas",
    );
  });

  it("sin subtareas es una sola llamada y no hay `subtareas` en la salida", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "Nueva", fecha: "2026-11-10" });
    expect(llamadas).toEqual(["POST /api/series"]);
    expect(cuerpos[0]).not.toHaveProperty("subtareas");
    expect(r.datos).not.toHaveProperty("subtareas");
  });

  it("única por omisión, con la categoría resuelta por nombre y sin a_cargo", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      "GET /api/categorias": () => Response.json([{ id: 3, equipo_id: 1, nombre: "Soporte", color: "#000" }]),
      "POST /api/series": () => Response.json(SERIE, { status: 201 }),
    });
    const r = await llamar(env, AMBOS, "crear_pendiente", {
      titulo: "Nueva", fecha: "2026-11-10", categoria: "SOPORTE", notas: "Detalle", prioridad: "alta", hora: "08:00",
    });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["GET /api/categorias", "POST /api/series"]);
    expect(cuerpos[1]).toEqual({
      titulo: "Nueva", fecha_inicio: "2026-11-10", regla_tipo: "unica", descripcion: "Detalle", prioridad: "alta",
      hora: "08:00", categoria_id: 3,
    });
    expect(r.datos).toEqual({
      actividad_id: 41, titulo: "Nueva", fecha: "2026-11-10", prioridad: "media", categoria: "Soporte", repeticion: "unica",
    });
  });

  it("con recurrencia: intervalo 1 por omisión y sus campos regla_*", async () => {
    const { env, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    await llamar(env, AMBOS, "crear_pendiente", {
      titulo: "Semanal", fecha: "2026-11-10", recurrencia: { tipo: "semanal", dias_semana: 5, fecha_fin: "2026-12-31" },
    });
    expect(cuerpos[0]).toEqual({
      titulo: "Semanal", fecha_inicio: "2026-11-10", regla_tipo: "semanal", regla_intervalo: 1,
      regla_dias_semana: 5, fecha_fin: "2026-12-31",
    });
  });

  it("fecha_limite 2026-11-11 con fecha 2026-11-09 envía plazo_dias 3", async () => {
    const { env, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "Nueva", fecha: "2026-11-09", fecha_limite: "2026-11-11" });
    expect(r.esError).toBe(false);
    expect(cuerpos[0]).toMatchObject({ fecha_inicio: "2026-11-09", regla_tipo: "unica", plazo_dias: 3 });
  });

  it("plazo_dias va tal cual a Kairos, y sin él no se manda", async () => {
    const { env, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    await llamar(env, AMBOS, "crear_pendiente", {
      titulo: "Semanal", fecha: "2026-11-10", plazo_dias: 3, recurrencia: { tipo: "diaria", intervalo: 5 },
    });
    await llamar(env, AMBOS, "crear_pendiente", { titulo: "Otra", fecha: "2026-11-10" });
    expect(cuerpos[0]).toMatchObject({ plazo_dias: 3 });
    expect(cuerpos[1]).not.toHaveProperty("plazo_dias");
  });

  it("plazo_dias fuera de 1 a 31 o no entero es error de validación, en español", () => {
    for (const plazo of [0, 32, 1.5]) {
      const resultado = crearEsquema().safeParse({ titulo: "x", fecha: "2026-11-10", plazo_dias: plazo });
      expect(resultado.success).toBe(false);
      expect(resultado.error?.issues.map((i) => i.message)).toEqual(["El plazo es de 1 a 31 días"]);
    }
  });

  it.each([
    ["plazo_dias y fecha_limite juntos", { plazo_dias: 2, fecha_limite: "2026-11-11" }],
    ["fecha_limite con recurrencia semanal", { fecha_limite: "2026-11-11", recurrencia: { tipo: "semanal", dias_semana: 1 } }],
    ["fecha_limite antes de la fecha", { fecha_limite: "2026-11-09" }],
    ["fecha_limite a más de 31 días", { fecha_limite: "2026-12-11" }],
  ])("%s → error de validación y no llega a Kairos", async (_caso, extra) => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "x", fecha: "2026-11-10", ...extra });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("fecha_limite con recurrencia unica sí vale", async () => {
    const { env, cuerpos } = entornoDePrueba({ "POST /api/series": () => Response.json(SERIE, { status: 201 }) });
    await llamar(env, AMBOS, "crear_pendiente", {
      titulo: "x", fecha: "2026-11-10", fecha_limite: "2026-11-10", recurrencia: { tipo: "unica" },
    });
    expect(cuerpos[0]).toMatchObject({ plazo_dias: 1 });
  });

  it("la validación de Kairos (422) llega como el mensaje de Kairos", async () => {
    const { env } = entornoDePrueba({
      "POST /api/series": () =>
        Response.json(
          { error: { codigo: "validacion", mensaje: "El título no puede tener saltos de línea ni caracteres de control", campo: "titulo" } },
          { status: 422 },
        ),
    });
    const r = await llamar(env, AMBOS, "crear_pendiente", { titulo: "a\u0007b", fecha: "2026-11-10" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("El título no puede tener saltos de línea ni caracteres de control");
  });
});

describe("completar_pendiente y reabrir_pendiente", () => {
  it("completar: PUT de la ocurrencia con accion y comentario (sin versión: la pone Kairos)", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () => Response.json(ITEM),
    });
    const r = await llamar(env, AMBOS, "completar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Hecho" });
    expect(llamadas).toEqual(["PUT /api/series/41/ocurrencias/2026-11-10"]);
    expect(cuerpos[0]).toEqual({ accion: "completar", comentario: "Hecho" });
    expect(r.datos).toEqual({
      actividad_id: 41, titulo: "Nueva", fecha: "2026-11-10", estado: "completada", prioridad: "media",
      comentario_anterior: null,
    });
  });

  it("completar con comentario: el resultado trae comentario_anterior (el reemplazado, o null)", async () => {
    const { env } = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () =>
        Response.json({ ...ITEM, comentario: "Hecho", comentario_anterior: "Viejo" }),
    });
    const r = await llamar(env, AMBOS, "completar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Hecho" });
    expect(r.datos).toMatchObject({ actividad_id: 41, tiene_comentario: true, comentario_anterior: "Viejo" });
    const sinPrevio = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () => Response.json({ ...ITEM, comentario: "Hecho", comentario_anterior: null }),
    });
    const r2 = await llamar(sinPrevio.env, AMBOS, "completar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Hecho" });
    expect(r2.datos.comentario_anterior).toBeNull();
  });

  it.each(["", "   ", "\n\t"])("completar con comentario %j: no lo manda (no borra el que hay)", async (blanco) => {
    const { env, cuerpos } = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () => Response.json({ ...ITEM, comentario: "Viejo" }),
    });
    const r = await llamar(env, AMBOS, "completar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: blanco });
    expect(r.esError).toBe(false);
    expect(cuerpos[0]).toEqual({ accion: "completar" });
    expect(r.datos).not.toHaveProperty("comentario_anterior");
  });

  it("completar sin comentario: no lo manda y el resultado no trae comentario_anterior", async () => {
    const { env, cuerpos } = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () => Response.json(ITEM),
    });
    const r = await llamar(env, AMBOS, "completar_pendiente", { actividad_id: 41, fecha: "2026-11-10" });
    expect(cuerpos[0]).toEqual({ accion: "completar" });
    expect(r.datos).not.toHaveProperty("comentario_anterior");
  });

  it("la descripción de completar_pendiente avisa que reemplaza el comentario y pide leerlo antes", () => {
    const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === "completar_pendiente");
    expect(h?.descripcion).toContain("si ya hay un comentario, lo reemplaza; léelo antes con detalle_pendiente");
    expect(h?.descripcion).toContain("comentario_anterior");
  });

  it("reabrir: accion reabrir", async () => {
    const { env, cuerpos } = entornoDePrueba({
      "PUT /api/series/41/ocurrencias/2026-11-10": () => Response.json({ ...ITEM, situacion: "pendiente" }),
    });
    const r = await llamar(env, AMBOS, "reabrir_pendiente", { actividad_id: 41, fecha: "2026-11-10" });
    expect(cuerpos[0]).toEqual({ accion: "reabrir" });
    expect(r.datos.estado).toBe("pendiente");
  });
});

describe("editar_pendiente", () => {
  /** "Hoy" según Kairos (`X-Kairos-Hoy`), a propósito distinto del reloj de la máquina. */
  const HOY_KAIROS = "2031-05-06";

  function rutas(serie: Record<string, unknown>, historial: Array<Record<string, unknown>> = []) {
    return {
      "GET /api/series/41": () =>
        Response.json(
          { serie, subtareas: [], historial, proximas: [], ocurrencia: null },
          { headers: { "X-Kairos-Hoy": HOY_KAIROS } },
        ),
      "POST /api/series/41/cortar": () => Response.json({ ...serie, hora: "09:00", subtareas: [] }),
      "PATCH /api/series/41": () => Response.json({ ...serie, titulo: "Otro", subtareas: [] }),
    };
  }

  it("solo título, notas y prioridad → un PATCH con esos campos", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba(rutas(SERIE));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, titulo: "Otro", notas: "N", prioridad: "baja" });
    expect(llamadas).toEqual(["PATCH /api/series/41"]);
    expect(cuerpos[0]).toEqual({ titulo: "Otro", descripcion: "N", prioridad: "baja" });
    expect(r.datos).toMatchObject({ actividad_id: 41, titulo: "Otro" });
  });

  it("plazo_dias → un PATCH con plazo_dias, sin leer la serie", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba(rutas(SERIE));
    await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, plazo_dias: 4 });
    expect(llamadas).toEqual(["PATCH /api/series/41"]);
    expect(cuerpos[0]).toEqual({ plazo_dias: 4 });
  });

  it("fecha_limite de una única → PATCH con los días desde su fecha de inicio", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba(rutas(SERIE));
    await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, fecha_limite: "2026-11-12" });
    expect(llamadas).toEqual(["GET /api/series/41", "PATCH /api/series/41"]);
    expect(cuerpos[1]).toEqual({ plazo_dias: 3 });
  });

  it.each([
    ["una que se repite", { ...SERIE, regla_tipo: "diaria" }, { fecha_limite: "2026-11-12" }],
    ["anterior al inicio", SERIE, { fecha_limite: "2026-11-09" }],
    ["con plazo_dias", SERIE, { fecha_limite: "2026-11-12", plazo_dias: 3 }],
  ])("fecha_limite %s → error de validación sin escribir", async (_caso, serie, args) => {
    const { env, llamadas } = entornoDePrueba(rutas(serie));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, ...args });
    expect(r.esError).toBe(true);
    expect(llamadas.filter((l) => !l.startsWith("GET"))).toEqual([]);
  });

  it("la hora de una única → corte en su fecha de inicio (en sitio)", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba(rutas(SERIE));
    await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, hora: "09:00" });
    expect(llamadas).toEqual(["GET /api/series/41", "POST /api/series/41/cortar"]);
    expect(cuerpos[1]).toEqual({ desde: "2026-11-10", hora: "09:00" });
  });

  it("recurrente que ya empezó → corte desde el hoy de Kairos (Kairos responde que tiene historial)", async () => {
    const { env, cuerpos } = entornoDePrueba(rutas({ ...SERIE, regla_tipo: "diaria", fecha_inicio: "2020-01-01" }));
    await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, fecha_fin: "2040-01-01" });
    expect(cuerpos[1]).toEqual({ desde: HOY_KAIROS, fecha_fin: "2040-01-01" });
  });

  it("recurrente que aún no empieza, con PATCH → primero el PATCH y luego el corte en su fecha de inicio", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba(rutas({ ...SERIE, regla_tipo: "diaria", fecha_inicio: "2999-01-01" }));
    await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, hora: null, titulo: "Otro" });
    expect(llamadas).toEqual(["GET /api/series/41", "PATCH /api/series/41", "POST /api/series/41/cortar"]);
    expect(cuerpos[1]).toEqual({ titulo: "Otro" });
    expect(cuerpos[2]).toEqual({ desde: "2999-01-01", hora: null });
  });

  it("PATCH y un corte que dejaría historial → el error de historial sin escribir nada", async () => {
    const { env, llamadas } = entornoDePrueba(rutas({ ...SERIE, regla_tipo: "diaria", fecha_inicio: "2020-01-01" }));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, titulo: "Otro", hora: "09:00" });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esta actividad tiene historial; cambia la hora o la fecha de fin desde Kairos");
    expect(llamadas).toEqual(["GET /api/series/41"]);
  });

  it.each([
    [
      "fecha_fin anterior al inicio",
      { ...SERIE, regla_tipo: "diaria", fecha_inicio: "2999-01-01" },
      [],
      { fecha_fin: "2998-12-31" },
      "La fecha de fin no puede ser anterior a la de inicio.",
    ],
    [
      "quitar la hora con duración",
      { ...SERIE, hora: "08:00", duracion_min: 30 },
      [],
      { hora: null },
      "Para indicar la duración, indica también la hora",
    ],
    [
      "una única ya resuelta",
      SERIE,
      [{ fecha_original: "2026-11-10", fecha_efectiva: "2026-11-10", situacion: "completada" }],
      { hora: "09:00" },
      "Ya hay fechas resueltas desde ese día. La primera fecha posible es el 2026-11-11",
    ],
  ])("PATCH y un corte que Kairos rechazaría (%s) → su error, sin escribir nada", async (_caso, serie, historial, corte, mensaje) => {
    const { env, llamadas } = entornoDePrueba(rutas(serie, historial));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, titulo: "Otro", ...corte });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe(mensaje);
    expect(llamadas).toEqual(["GET /api/series/41"]);
  });

  it("PATCH y un corte válido de una única con historial de su cadena anterior → sí escribe", async () => {
    // Las filas de antes del inicio son de la serie anterior (la cadena): no cuentan.
    const historial = [{ fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", situacion: "completada" }];
    const { env, llamadas } = entornoDePrueba(rutas(SERIE, historial));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, titulo: "Otro", hora: "09:00" });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual(["GET /api/series/41", "PATCH /api/series/41", "POST /api/series/41/cortar"]);
  });

  it("si el PATCH falla, el corte no se intenta", async () => {
    const { env, llamadas } = entornoDePrueba({
      ...rutas({ ...SERIE, regla_tipo: "diaria", fecha_inicio: "2999-01-01" }),
      "PATCH /api/series/41": () =>
        Response.json({ error: { codigo: "sin_permiso", mensaje: "Por el MCP solo puedes editar tus actividades personales" } }, { status: 403 }),
    });
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41, titulo: "Otro", hora: "09:00" });
    expect(r.esError).toBe(true);
    expect(llamadas).toEqual(["GET /api/series/41", "PATCH /api/series/41"]);
  });

  it("sin ningún campo → error sin llamar a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba(rutas(SERIE));
    const r = await llamar(env, AMBOS, "editar_pendiente", { actividad_id: 41 });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Indica al menos un campo para cambiar");
    expect(llamadas).toEqual([]);
  });
});

describe("posponer_pendiente, omitir_pendiente y comentar_pendiente", () => {
  const RUTA = "PUT /api/series/41/ocurrencias/2026-11-10";

  it("posponer: PUT de la ocurrencia con accion, fecha_nueva y motivo", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      [RUTA]: () =>
        Response.json({ ...ITEM, situacion: "pendiente", fecha_efectiva: "2026-11-12", pospuesta: true, motivo: "Viaje", comentario: null }),
    });
    const r = await llamar(env, AMBOS, "posponer_pendiente", {
      actividad_id: 41, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo: "Viaje",
    });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual([RUTA]);
    expect(cuerpos[0]).toEqual({ accion: "posponer", fecha_nueva: "2026-11-12", motivo: "Viaje" });
    expect(r.datos).toMatchObject({ actividad_id: 41, fecha: "2026-11-10", pospuesta_a: "2026-11-12", motivo: "Viaje" });
  });

  it("posponer: el motivo va recortado", async () => {
    const { env, cuerpos } = entornoDePrueba({ [RUTA]: () => Response.json(ITEM) });
    await llamar(env, AMBOS, "posponer_pendiente", {
      actividad_id: 41, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo: "  Viaje  ",
    });
    expect(cuerpos[0]).toEqual({ accion: "posponer", fecha_nueva: "2026-11-12", motivo: "Viaje" });
  });

  it("omitir: PUT con accion omitir y motivo", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      [RUTA]: () => Response.json({ ...ITEM, situacion: "omitida", motivo: "No aplica" }),
    });
    const r = await llamar(env, AMBOS, "omitir_pendiente", { actividad_id: 41, fecha: "2026-11-10", motivo: "No aplica" });
    expect(llamadas).toEqual([RUTA]);
    expect(cuerpos[0]).toEqual({ accion: "omitir", motivo: "No aplica" });
    expect(r.datos).toMatchObject({ estado: "omitida", motivo: "No aplica" });
  });

  it("comentar: PUT con accion comentar; el resultado trae comentario_anterior", async () => {
    const { env, llamadas, cuerpos } = entornoDePrueba({
      [RUTA]: () => Response.json({ ...ITEM, comentario: "Nuevo", comentario_anterior: "Viejo" }),
    });
    const r = await llamar(env, AMBOS, "comentar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Nuevo" });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual([RUTA]);
    expect(cuerpos[0]).toEqual({ accion: "comentar", comentario: "Nuevo" });
    expect(r.datos).toMatchObject({ actividad_id: 41, tiene_comentario: true, comentario_anterior: "Viejo" });
  });

  it("comentar sin comentario previo: comentario_anterior es null", async () => {
    const { env } = entornoDePrueba({
      [RUTA]: () => Response.json({ ...ITEM, comentario: "Nuevo", comentario_anterior: null }),
    });
    const r = await llamar(env, AMBOS, "comentar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Nuevo" });
    expect(r.datos.comentario_anterior).toBeNull();
  });

  it("un 422 de Kairos llega con su mensaje", async () => {
    const { env } = entornoDePrueba({
      [RUTA]: () =>
        Response.json(
          { error: { codigo: "validacion", mensaje: "No se puede posponer algo completado", campo: "fecha" } },
          { status: 422 },
        ),
    });
    const r = await llamar(env, AMBOS, "posponer_pendiente", {
      actividad_id: 41, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo: "Viaje",
    });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("No se puede posponer algo completado");
  });

  it("esquema de comentar: rechaza vacío, puros espacios y 1001 caracteres; acepta 1000", () => {
    const comentar = esquema("comentar_pendiente");
    const con = (comentario: string) => comentar.safeParse({ actividad_id: 1, fecha: "2026-11-10", comentario }).success;
    expect(con("")).toBe(false);
    expect(con("   ")).toBe(false);
    expect(con("c".repeat(1001))).toBe(false);
    expect(con("c".repeat(1000))).toBe(true);
    expect(comentar.safeParse({ actividad_id: 1, fecha: "2026-11-10" }).success).toBe(false);
  });

  it("un comentario de puros espacios no llega a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "comentar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "   " });
    expect(r.esError || r.mensaje.error !== undefined).toBe(true);
    expect(llamadas).toEqual([]);
  });

  it("esquema de motivo: rechaza vacío y 501 caracteres; acepta 500", () => {
    const omitir = esquema("omitir_pendiente");
    const posponer = esquema("posponer_pendiente");
    const omitirCon = (motivo: string) => omitir.safeParse({ actividad_id: 1, fecha: "2026-11-10", motivo }).success;
    const posponerCon = (motivo: string) =>
      posponer.safeParse({ actividad_id: 1, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo }).success;
    for (const con of [omitirCon, posponerCon]) {
      expect(con("")).toBe(false);
      expect(con("  ")).toBe(false);
      expect(con("m".repeat(501))).toBe(false);
      expect(con("m".repeat(500))).toBe(true);
    }
    expect(omitir.safeParse({ actividad_id: 1, fecha: "2026-11-10" }).success).toBe(false);
  });

  it("esquema de posponer: fecha_nueva obligatoria y con formato AAAA-MM-DD", () => {
    const posponer = esquema("posponer_pendiente");
    const base = { actividad_id: 1, fecha: "2026-11-10", motivo: "m" };
    expect(posponer.safeParse(base).success).toBe(false);
    expect(posponer.safeParse({ ...base, fecha_nueva: "12/11/2026" }).success).toBe(false);
    expect(posponer.safeParse({ ...base, fecha_nueva: "2026-02-30" }).success).toBe(false);
  });

  it("la descripción de comentar_pendiente pide leer antes con detalle_pendiente y avisa que reemplaza", () => {
    const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === "comentar_pendiente");
    expect(h?.descripcion).toContain("detalle_pendiente");
    expect(h?.descripcion).toMatch(/reemplaza/i);
    expect(h?.descripcion).toContain("comentario_anterior");
    expect(h?.descripcion).toContain("En una actividad del equipo, la fecha y su comentario son los mismos para todos");
  });

  it.each(["posponer_pendiente", "omitir_pendiente"])(
    "la descripción de %s avisa que en una del equipo aplica para todos y que `fecha` es la original",
    (nombre) => {
      const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === nombre);
      expect(h?.descripcion).toContain("En una actividad del equipo aplica para todos sus integrantes");
      expect(h?.descripcion).toContain("`fecha` es siempre la fecha original de la ocurrencia");
      expect(h?.descripcion).toContain("también si ya se pospuso");
    },
  );

  it("la descripción de posponer_pendiente dice cómo volver a la fecha original", () => {
    const h = HERRAMIENTAS_ESCRITURA.find((x) => x.nombre === "posponer_pendiente");
    expect(h?.descripcion).toContain("reabrir_pendiente");
    expect(h?.descripcion).toContain("America/Hermosillo");
  });
});
