// Series: vista previa, alta, consulta y aislamiento entre personas (Tarea 19; la Tarea 9 de la
// fase 2 amplía el detalle y la lista, ver `asignacion.test.ts`).
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import { type SesionSembrada, pedir, quitarFestivo, sembrarEquipo, sembrarFestivo } from "./semillas";
import {
  AHORA,
  CLAVES_SERIE,
  aCargoDe,
  como,
  crearSerie,
  errorDe,
  hoyDe,
  personas,
  resolver,
} from "./actividades";

const LENTA = 60_000;
const INSTANTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;

let equipo: number;
let otroEquipo: number;
/** Dueña de las series de este archivo. */
let ana: SesionSembrada;
/** Del mismo equipo que Ana. */
let beto: SesionSembrada;
/** Jefa del equipo de Ana. */
let jefa: SesionSembrada;
/** De otro equipo. */
let ciro: SesionSembrada;
let admin: SesionSembrada;

const ULTIMO_VIERNES = {
  regla_tipo: "mensual_posicion", regla_intervalo: 1, regla_posicion: -1, regla_dias_semana: 16,
  fecha_inicio: "2026-10-01",
};

/** El `detalle` de una vista previa en la que nada se mueve. */
function enSuDia(fechas: string[]) {
  return fechas.map((fecha) => ({ fecha, original: fecha, movida_por: null }));
}

function conteos(): { series: number; auditoria: number } {
  const [fila] = sql("SELECT (SELECT count(*) FROM series) AS series, (SELECT count(*) FROM auditoria) AS auditoria");
  return { series: Number(fila.series), auditoria: Number(fila.auditoria) };
}

beforeAll(async () => {
  equipo = sembrarEquipo("Equipo de series");
  otroEquipo = sembrarEquipo("Otro equipo de series");
  [ana, beto, jefa, ciro, admin] = await personas([
    { nombre: "Ana", equipoId: equipo },
    { nombre: "Beto", equipoId: equipo },
    { nombre: "Jefa", rol: "jefe", equipoId: equipo },
    { nombre: "Ciro", equipoId: otroEquipo },
    { nombre: "Admin de series", rol: "admin" },
  ]);
}, LENTA);

describe("sesión y origen", () => {
  it("cada ruta sin sesión → 401; POST y PUT sin Origin → 403", async () => {
    const rutas: Array<[string, string]> = [
      ["GET", "/api/hoy"],
      ["GET", "/api/series"],
      ["GET", "/api/series/1"],
      ["POST", "/api/series"],
      ["POST", "/api/series/vista-previa"],
      ["PUT", "/api/series/1/ocurrencias/2026-11-10"],
    ];
    for (const [metodo, ruta] of rutas) {
      const cuerpo = metodo === "GET" ? undefined : {};
      const r = await pedir(metodo, ruta, { correo: ana.correo, cuerpo, ahora: AHORA });
      expect([r.status, (await errorDe(r)).codigo], `${metodo} ${ruta}`).toEqual([401, "no_autenticado"]);
    }
    for (const [metodo, ruta] of rutas.filter(([m]) => m !== "GET")) {
      const r = await pedir(metodo, ruta, {
        correo: ana.correo, cookie: ana.cookie, cuerpo: {}, ahora: AHORA, origen: null,
      });
      expect([r.status, (await errorDe(r)).codigo], `${metodo} ${ruta}`).toEqual([403, "sin_permiso"]);
    }
  }, LENTA);
});

describe("POST /api/series/vista-previa", () => {
  it("último viernes desde 2026-10-01 con hoy 2026-11-10; no escribe nada", async () => {
    const antes = conteos();
    const r = await como(ana, "POST", "/api/series/vista-previa", ULTIMO_VIERNES);
    expect(r.status).toBe(200);
    const fechas = ["2026-11-27", "2026-12-25", "2027-01-29", "2027-02-26", "2027-03-26"];
    expect(await r.json()).toEqual({ fechas, plazo_maximo: 28, detalle: enSuDia(fechas), saltadas: [] });
    expect(conteos()).toEqual(antes);
  });

  it("con fecha_inicio futura parte de esa fecha; una única pasada da []", async () => {
    const futura = await como(ana, "POST", "/api/series/vista-previa", {
      regla_tipo: "diaria", regla_intervalo: 2, fecha_inicio: "2026-12-30",
    });
    const fechas = ["2026-12-30", "2027-01-01", "2027-01-03", "2027-01-05", "2027-01-07"];
    expect(await futura.json()).toEqual({ fechas, plazo_maximo: 2, detalle: enSuDia(fechas), saltadas: [] });
    const pasada = await como(ana, "POST", "/api/series/vista-previa", {
      regla_tipo: "unica", fecha_inicio: "2026-11-09",
    });
    expect(await pasada.json()).toEqual({ fechas: [], plazo_maximo: 31, detalle: [], saltadas: [] });
  });

  it("semanal lunes y jueves → plazo_maximo 3", async () => {
    const r = await como(ana, "POST", "/api/series/vista-previa", {
      regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 9, fecha_inicio: "2026-11-09",
    });
    expect(r.status).toBe(200);
    const fechas = ["2026-11-12", "2026-11-16", "2026-11-19", "2026-11-23", "2026-11-26"];
    expect(await r.json()).toEqual({ fechas, plazo_maximo: 3, detalle: enSuDia(fechas), saltadas: [] });
  });

  it("dice qué se salta por un festivo y qué se mueve por el fin de semana", async () => {
    sembrarFestivo("2027-09-16", "Día de la Independencia");
    try {
      const r = await como(ana, "POST", "/api/series/vista-previa", {
        regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 8, fecha_inicio: "2027-09-09",
      });
      expect(r.status).toBe(200);
      const previa = await r.json();
      expect(previa.fechas[1]).toBe("2027-09-23");
      expect(previa.detalle.map((d: { fecha: string }) => d.fecha)).toEqual(previa.fechas);
      expect(previa.saltadas).toEqual([{ fecha: "2027-09-16", motivo: "Día de la Independencia" }]);
    } finally {
      quitarFestivo("2027-09-16");
    }
    const mensual = await como(ana, "POST", "/api/series/vista-previa", {
      regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15, fecha_inicio: "2027-05-01",
    });
    const previa = await mensual.json();
    expect(previa.fechas[0]).toBe("2027-05-17");
    expect(previa.detalle[0]).toEqual({ fecha: "2027-05-17", original: "2027-05-15", movida_por: "sábado" });
  });

  it("errores de la regla (422) con su campo", async () => {
    const casos: Array<[Record<string, unknown>, string]> = [
      [{ regla_tipo: "diaria", regla_intervalo: 0, fecha_inicio: "2026-11-01" }, "regla_intervalo"],
      [{ regla_tipo: "semanal", regla_intervalo: 1, fecha_inicio: "2026-11-01" }, "regla_dias_semana"],
      [{ regla_tipo: "anual", regla_mes: 2, regla_dia_mes: 30, fecha_inicio: "2026-11-01" }, "regla_dia_mes"],
      [{ regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-10", fecha_fin: "2026-11-09" }, "fecha_fin"],
      [{ regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-02-30" }, "fecha_inicio"],
      [{ regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01", titulo: "x" }, "titulo"],
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await como(ana, "POST", "/api/series/vista-previa", cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(422);
      expect(await errorDe(r), JSON.stringify(cuerpo)).toMatchObject({ codigo: "validacion", campo });
    }
  });
});

describe("POST /api/series", () => {
  it("una serie de cada tipo: se guarda con los campos que no usa en null y arrastre por defecto", async () => {
    // Todos traen campos de regla que su tipo no usa: se ignoran.
    const extra = { regla_intervalo: 2, regla_dias_semana: 5, regla_dia_mes: 15, regla_posicion: 2, regla_mes: 6 };
    const casos: Array<[Record<string, unknown>, Record<string, unknown>, boolean]> = [
      [{ regla_tipo: "unica", fecha_fin: "2026-12-31" },
        { regla_intervalo: null, regla_dias_semana: null, regla_dia_mes: null, regla_posicion: null, regla_mes: null, fecha_fin: null }, true],
      [{ regla_tipo: "diaria" },
        { regla_intervalo: 2, regla_dias_semana: null, regla_dia_mes: null, regla_posicion: null, regla_mes: null }, false],
      [{ regla_tipo: "semanal" },
        { regla_intervalo: 2, regla_dias_semana: 5, regla_dia_mes: null, regla_posicion: null, regla_mes: null }, true],
      [{ regla_tipo: "mensual_dia" },
        { regla_intervalo: 2, regla_dias_semana: null, regla_dia_mes: 15, regla_posicion: null, regla_mes: null }, true],
      [{ regla_tipo: "mensual_posicion" },
        { regla_intervalo: 2, regla_dias_semana: 5, regla_dia_mes: null, regla_posicion: 2, regla_mes: null }, true],
      [{ regla_tipo: "anual" },
        { regla_intervalo: null, regla_dias_semana: null, regla_dia_mes: 15, regla_posicion: null, regla_mes: 6 }, true],
    ];
    for (const [cuerpo, esperado, arrastrar] of casos) {
      const serie = await crearSerie(ana, {
        titulo: `  Tipo ${cuerpo.regla_tipo}  `, fecha_inicio: "2026-11-01", ...extra, ...cuerpo,
      });
      expect(Object.keys(serie).sort()).toEqual(CLAVES_SERIE);
      expect(serie, String(cuerpo.regla_tipo)).toMatchObject({
        ...esperado,
        titulo: `Tipo ${cuerpo.regla_tipo}`, regla_tipo: cuerpo.regla_tipo, fecha_inicio: "2026-11-01",
        arrastrar, descripcion: null, hora: null, duracion_min: null, prioridad: "media",
        creador_id: ana.id, a_cargo: aCargoDe([ana.id, "Ana"]), equipo_id: equipo,
      });
      expect(serie.creado_en).toMatch(INSTANTE);
      // Lo guardado es lo mismo que se respondió (el detalle agrega claves a la serie).
      const r = await como(ana, "GET", `/api/series/${serie.id}`);
      expect((await r.json()).serie).toMatchObject(serie);
    }
  }, LENTA);

  it("si_no_habil: sin el campo se guarda el de la regla; con él, el elegido", async () => {
    const base = {
      titulo: "Cierre del mes", regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15,
      fecha_inicio: "2026-11-01",
    };
    for (const [cambios, esperado] of [[{}, "siguiente"], [{ si_no_habil: "anterior" }, "anterior"]] as const) {
      const serie = await crearSerie(ana, { ...base, ...cambios });
      expect(serie.si_no_habil).toBe(esperado);
      const [fila] = sql(`SELECT si_no_habil FROM series WHERE id = ${lit(serie.id)}`);
      expect(fila.si_no_habil).toBe(esperado);
    }
    const unica = await como(ana, "POST", "/api/series", {
      titulo: "Inválida", regla_tipo: "unica", fecha_inicio: "2026-11-10", si_no_habil: "saltar",
    });
    expect(unica.status).toBe(422);
    expect(await errorDe(unica)).toMatchObject({
      campo: "si_no_habil", mensaje: "Una actividad de una sola vez no cambia de día por un festivo",
    });
    // Es un campo de la regla: la edición de toda la serie no lo acepta.
    const serie = await crearSerie(ana, base);
    const edicion = await como(ana, "PATCH", `/api/series/${serie.id}`, { si_no_habil: "igual" });
    expect(edicion.status).toBe(422);
    expect(await errorDe(edicion)).toMatchObject({ campo: "si_no_habil", mensaje: "Este dato no se admite" });
  });

  it("arrastrar explícito, descripción, hora y duración; fila y auditoría (sin título)", async () => {
    const serie = await crearSerie(ana, {
      titulo: "Informe confidencial", descripcion: "  Detalle  ", hora: "07:30", duracion_min: 45,
      regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-05", fecha_fin: "2026-12-31",
      arrastrar: true, responsable_id: ana.id,
    });
    expect(serie).toMatchObject({
      descripcion: "Detalle", hora: "07:30", duracion_min: 45, arrastrar: true, fecha_fin: "2026-12-31",
    });
    const sinArrastre = await crearSerie(ana, {
      titulo: "Sin arrastre", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 1,
      fecha_inicio: "2026-11-05", arrastrar: false, descripcion: "", prioridad: "alta",
    });
    expect(sinArrastre).toMatchObject({ arrastrar: false, descripcion: null, prioridad: "alta" });
    const [guardada] = sql(`SELECT prioridad FROM series WHERE id = ${lit(sinArrastre.id)}`);
    expect(guardada.prioridad).toBe("alta");
    const [[fila], auditoria] = sqlVarias(
      `SELECT categoria_id, serie_origen_id, arrastrar, prioridad FROM series WHERE id = ${lit(serie.id)};
       SELECT usuario_id, accion, entidad, entidad_id, detalle FROM auditoria
         WHERE entidad = 'serie' AND entidad_id = ${lit(serie.id)}`,
    );
    expect(fila).toEqual({ categoria_id: null, serie_origen_id: null, arrastrar: 1, prioridad: "media" });
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({ usuario_id: ana.id, accion: "serie.crear", entidad: "serie" });
    expect(JSON.parse(String(auditoria[0].detalle))).toEqual({
      regla_tipo: "diaria", fecha_inicio: "2026-11-05", responsables: [ana.id],
    });
    expect(String(auditoria[0].detalle)).not.toContain("confidencial");
  });

  it("el administrador sin equipo crea con equipo_id null", async () => {
    const serie = await crearSerie(admin, { titulo: "Del admin", regla_tipo: "unica", fecha_inicio: "2026-11-10" });
    expect(serie).toMatchObject({
      equipo_id: null, creador_id: admin.id, a_cargo: aCargoDe([admin.id, "Admin de series"]),
    });
  });

  it("validaciones (422), responsable ajeno (403) y ninguna serie creada", async () => {
    const base = { titulo: "Inválida", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01" };
    const casos: Array<[Record<string, unknown>, string, string?]> = [
      [{ ...base, titulo: "   " }, "titulo", "El título es obligatorio"],
      [{ ...base, titulo: "t".repeat(201) }, "titulo", "El título no puede tener más de 200 caracteres"],
      [{ ...base, hora: "24:00" }, "hora"],
      [{ ...base, hora: "7:5" }, "hora"],
      [{ ...base, duracion_min: 30 }, "duracion_min", "Para indicar la duración, indica también la hora"],
      [{ ...base, hora: "08:00", duracion_min: 0 }, "duracion_min"],
      [{ ...base, fecha_inicio: "2026-02-30" }, "fecha_inicio"],
      [{ ...base, regla_intervalo: 0 }, "regla_intervalo"],
      [{ ...base, color: "rojo" }, "color", "Este dato no se admite"],
      [{ ...base, prioridad: "urgente" }, "prioridad", "La prioridad debe ser alta, media o baja"],
      [{ ...base, creador_id: ana.id }, "creador_id"],
      [{ ...base, equipo_id: equipo }, "equipo_id"],
      [{ ...base, categoria_id: 999_999_999 }, "categoria_id", "La categoría no es válida"],
      [{ ...base, subtareas: "Paso" }, "subtareas"],
      [{ ...base, arrastrar: "si" }, "arrastrar"],
    ];
    for (const [cuerpo, campo, mensaje] of casos) {
      const r = await como(ana, "POST", "/api/series", cuerpo);
      expect(r.status, JSON.stringify(cuerpo).slice(0, 80)).toBe(422);
      const error = await errorDe(r);
      expect(error.campo).toBe(campo);
      if (mensaje) expect(error.mensaje).toBe(mensaje);
    }
    // Un miembro recibe 403 tanto con alguien ajeno como con un id que no es una cuenta activa.
    for (const responsable_id of [beto.id, 999_999_999]) {
      const ajeno = await como(ana, "POST", "/api/series", { ...base, responsable_id });
      expect(ajeno.status, String(responsable_id)).toBe(403);
      expect((await errorDe(ajeno)).codigo).toBe("sin_permiso");
    }
    const [fila] = sql(`SELECT count(*) AS n FROM series WHERE titulo LIKE 'Inválida%' OR titulo LIKE 'ttt%'`);
    expect(fila.n).toBe(0);
  }, LENTA);
});

describe("GET /api/series", () => {
  it("lista lo propio de lo más nuevo a lo más viejo; :id ajeno, inexistente o no numérico → 404", async () => {
    const [persona] = await personas([{ equipoId: equipo }]);
    const primera = await crearSerie(persona, { titulo: "Primera", regla_tipo: "unica", fecha_inicio: "2026-11-12" });
    const segunda = await crearSerie(persona, { titulo: "Segunda", regla_tipo: "unica", fecha_inicio: "2026-11-13" });
    const r = await como(persona, "GET", "/api/series");
    expect(r.status).toBe(200);
    const lista = await r.json();
    expect(lista.map((s: { id: number }) => s.id)).toEqual([segunda.id, primera.id]);
    expect(lista[0]).toMatchObject(segunda);
    for (const ruta of ["/api/series/abc", "/api/series/999999999", "/api/series/0"]) {
      const no = await como(persona, "GET", ruta);
      expect([no.status, (await errorDe(no)).codigo], ruta).toEqual([404, "no_encontrado"]);
    }
  });
});

describe("aislamiento", () => {
  it("otro miembro y alguien de otro equipo: 404 en la serie y en el PUT; la jefa, 403 en el PUT; nadie la ve en su Hoy ni en su lista", async () => {
    const serie = await crearSerie(ana, {
      titulo: "Privada de Ana", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01",
    });
    for (const quien of [beto, ciro]) {
      const ver = await como(quien, "GET", `/api/series/${serie.id}`);
      expect([ver.status, (await errorDe(ver)).codigo], quien.correo).toEqual([404, "no_encontrado"]);
    }
    // La jefa alcanza a Ana: ve el detalle, pero no puede resolver.
    const deLaJefa = await como(jefa, "GET", `/api/series/${serie.id}`);
    expect(deLaJefa.status).toBe(200);
    expect((await deLaJefa.json()).permisos).toEqual({ editar: false, resolver: false, borrar_definitivo: false });
    for (const quien of [beto, jefa, ciro]) {
      // La jefa la ve (403); los demás no (404, sin revelar que existe).
      const esperado: [number, string] = quien === jefa ? [403, "sin_permiso"] : [404, "no_encontrado"];
      const put = await resolver(quien, serie.id, "2026-11-10", { accion: "completar", version: 0 });
      expect([put.status, (await errorDe(put)).codigo], quien.correo).toEqual(esperado);
      // Aun con un cuerpo inválido: primero se decide el permiso.
      const invalido = await resolver(quien, serie.id, "2026-11-10", { accion: "nada" });
      expect(invalido.status, quien.correo).toBe(esperado[0]);
      const hoy = await hoyDe(quien);
      expect([...hoy.atrasadas, ...hoy.del_dia].map((i) => i.serie_id)).not.toContain(serie.id);
      const lista = await (await como(quien, "GET", "/api/series")).json();
      expect(lista.map((s: { id: number }) => s.id)).not.toContain(serie.id);
    }
    const [fila] = sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id = ${lit(serie.id)}`);
    expect(fila.n).toBe(0);
  }, LENTA);

  it("el administrador completa la ocurrencia de otra persona; su propio Hoy no la incluye", async () => {
    const serie = await crearSerie(ana, {
      titulo: "Para el admin", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-01",
    });
    const r = await resolver(admin, serie.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ serie_id: serie.id, situacion: "completada", a_tiempo: true, version: 1 });
    // El administrador también ve el detalle de lo ajeno.
    expect((await como(admin, "GET", `/api/series/${serie.id}`)).status).toBe(200);
    const suyo = await hoyDe(admin);
    expect([...suyo.atrasadas, ...suyo.del_dia].map((i) => i.serie_id)).not.toContain(serie.id);
    const deAna = await hoyDe(ana);
    expect(deAna.del_dia.find((i) => i.serie_id === serie.id)).toMatchObject({ situacion: "completada", version: 1 });
    const [fila] = sql(`SELECT completada_por FROM ocurrencias WHERE serie_id = ${lit(serie.id)}`);
    expect(fila.completada_por).toBe(admin.id);
  }, LENTA);
});
