// Cumplimiento del equipo por el MCP (`GET /api/mcp/cumplimiento`): solo cifras, solo para jefes
// (su equipo) y la administración (cualquiera, o la lista). "Hoy" es el martes 2026-11-10
// (`AHORA`): la semana empieza el lunes 2026-11-09.
import { describe, expect, it } from "vitest";
import { como, crearSerie, errorDe, personas } from "./actividades";
import { MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql } from "./bd";
import { interno, sembrarConexion } from "./mcp";
import { type SesionSembrada, sembrarEquipo } from "./semillas";

const HERRAMIENTA = "cumplimiento_del_equipo";
const NO_EXISTE = "Ese equipo no existe";
const SOLO_JEFES = "Solo jefes de equipo y la administración pueden ver el cumplimiento de un equipo.";
/** Para las pruebas con muchas llamadas (cada una siembra su conexión). */
const LENTA = 60_000;
const SUFIJO = `${process.pid}-${Date.now()}`;

interface Resumen {
  esperadas: number;
  completadas: number;
  a_tiempo: number;
  tarde: number;
  omitidas: number;
  sin_resolver: number;
  porcentaje: number | null;
}

interface Cumplimiento {
  equipo: { id: number; nombre: string };
  desde: string;
  hasta: string;
  total: Resumen;
  por_persona: { nombre: string; resumen: Resumen; como_suplente: Resumen | null }[];
  por_semana: { lunes: string; resumen: Resumen }[];
}

/** Llamada interna de `cumplimiento_del_equipo` con la consulta indicada. */
function cumplimiento(quien: SesionSembrada, consulta: Record<string, string> = {}): Promise<Response> {
  const c = sembrarConexion(quien.id);
  const q = new URLSearchParams(consulta).toString();
  return interno(quien.id, c, "GET", `/api/mcp/cumplimiento${q ? `?${q}` : ""}`, undefined, MCP_INTERNO_PRUEBA, {
    herramienta: HERRAMIENTA,
  });
}

function diaria(titulo: string, personasACargo: number[]): Record<string, unknown> {
  return {
    titulo,
    regla_tipo: "diaria",
    regla_intervalo: 1,
    fecha_inicio: "2026-11-02",
    a_cargo: { personas: personasACargo },
  };
}

/** Un equipo con nombre único, su jefa y dos miembros, y una serie diaria de cada miembro. */
async function equipoConSeries(base: string) {
  const nombre = `${base} ${SUFIJO}`;
  const equipo = sembrarEquipo(nombre);
  const [jefa, uno, dos] = await personas([
    { rol: "jefe", nombre: `Jefa ${base}`, equipoId: equipo },
    { rol: "miembro", nombre: `Uno ${base}`, equipoId: equipo },
    { rol: "miembro", nombre: `Dos ${base}`, equipoId: equipo },
  ]);
  const titulos = [`Ronda reservada ${base} ${SUFIJO}`, `Bitácora privada ${base} ${SUFIJO}`];
  const s1 = await crearSerie(jefa, diaria(titulos[0], [uno.id]));
  await crearSerie(jefa, diaria(titulos[1], [dos.id]));
  // Una fecha completada, para que haya completadas.
  const hecha = await como(uno, "PUT", `/api/series/${s1.id}/ocurrencias/2026-11-09`, {
    accion: "completar",
    version: 0,
  });
  expect(hecha.status, await hecha.clone().text()).toBe(200);
  const miembros = [`Uno ${base}`, `Dos ${base}`];
  return { equipo, nombre, jefa, uno, dos, titulos, miembros };
}

describe("MCP: cumplimiento del equipo", () => {
  it("jefe_ve_su_equipo: sus miembros, solo cifras y las de Seguimiento", async () => {
    const e = await equipoConSeries("Cumple");
    const r = await cumplimiento(e.jefa, { desde: "2026-11-02", hasta: "2026-11-10" });
    expect(r.status).toBe(200);
    const texto = await r.text();
    const c: Cumplimiento = JSON.parse(texto);
    expect(Object.keys(c).sort()).toEqual(["desde", "equipo", "hasta", "por_persona", "por_semana", "total"]);
    expect(c.equipo).toEqual({ id: e.equipo, nombre: e.nombre });
    expect(c.desde).toBe("2026-11-02");
    expect(c.hasta).toBe("2026-11-10");
    const nombres = c.por_persona.map((p) => p.nombre);
    expect(nombres).toEqual(expect.arrayContaining(e.miembros));
    for (const p of c.por_persona) expect(Object.keys(p).sort()).toEqual(["como_suplente", "nombre", "resumen"]);
    expect(c.por_semana.map((s) => s.lunes)).toEqual(["2026-11-02", "2026-11-09"]);
    for (const titulo of e.titulos) expect(texto).not.toContain(titulo);
    expect(texto).not.toContain("rachas");
    expect(texto).not.toContain("categoria");

    const web = await como(e.jefa, "GET", `/api/estadisticas?desde=2026-11-02&hasta=2026-11-10&equipo=${e.equipo}`);
    expect(web.status).toBe(200);
    const estadisticas = await web.json();
    expect(c.total).toEqual(estadisticas.total);
    expect(c.total.esperadas).toBe(estadisticas.total.esperadas);
    expect(c.total.esperadas).toBeGreaterThan(0);
    expect(c.total.completadas).toBe(1);

    // El acceso queda en el registro de la conexión, sin serie ni fecha.
    const [acceso] = sql(
      `SELECT herramienta, resultado, serie_id, fecha FROM accesos_mcp WHERE usuario_id = ${lit(e.jefa.id)}
         ORDER BY id DESC LIMIT 1`,
    );
    expect(acceso).toEqual({ herramienta: HERRAMIENTA, resultado: "ok", serie_id: null, fecha: null });
  }, LENTA);

  it("jefe sin periodo: del lunes a hoy; y por nombre con otras mayúsculas", async () => {
    const e = await equipoConSeries("Semana");
    const r = await cumplimiento(e.jefa);
    expect(r.status).toBe(200);
    const c: Cumplimiento = await r.json();
    expect([c.desde, c.hasta]).toEqual(["2026-11-09", "2026-11-10"]);
    expect(c.por_semana.map((s) => s.lunes)).toEqual(["2026-11-09"]);

    const otra = await cumplimiento(e.jefa, { equipo: e.nombre.toLowerCase(), desde: "2026-11-09" });
    expect(otra.status).toBe(200);
    const c2: Cumplimiento = await otra.json();
    expect(c2.equipo.id).toBe(e.equipo);
    expect([c2.desde, c2.hasta]).toEqual(["2026-11-09", "2026-11-10"]);
  }, LENTA);

  it("jefe_otro_equipo_es_404, por id o por nombre, igual que uno inexistente", async () => {
    const e = await equipoConSeries("Propio");
    const otro = sembrarEquipo(`Ajeno ${SUFIJO}`);
    for (const equipo of [String(otro), `Ajeno ${SUFIJO}`, "999999999", "No hay tal"]) {
      const r = await cumplimiento(e.jefa, { equipo });
      expect(r.status, equipo).toBe(404);
      expect(await errorDe(r)).toEqual({ codigo: "no_encontrado", mensaje: NO_EXISTE });
    }
  }, LENTA);

  it("admin_elige_por_nombre_y_sin_equipo_recibe_lista", async () => {
    const e = await equipoConSeries("Admin");
    const [admin] = await personas([{ rol: "admin", nombre: "Admin Cumplimiento" }]);

    const porNombre = await cumplimiento(admin, { equipo: e.nombre.toUpperCase(), desde: "2026-11-02" });
    expect(porNombre.status).toBe(200);
    const c: Cumplimiento = await porNombre.json();
    expect(c.equipo).toEqual({ id: e.equipo, nombre: e.nombre });
    expect(c.por_persona.map((p) => p.nombre)).toEqual(expect.arrayContaining(e.miembros));

    const porId = await cumplimiento(admin, { equipo: String(e.equipo) });
    expect(porId.status).toBe(200);
    expect(((await porId.json()) as Cumplimiento).equipo.id).toBe(e.equipo);

    const lista = await cumplimiento(admin);
    expect(lista.status).toBe(200);
    const cuerpo = await lista.json();
    expect(Object.keys(cuerpo)).toEqual(["equipos"]);
    expect(cuerpo.equipos).toContainEqual({ id: e.equipo, nombre: e.nombre });
    for (const equipo of cuerpo.equipos) expect(Object.keys(equipo).sort()).toEqual(["id", "nombre"]);

    const inexistente = await cumplimiento(admin, { equipo: `Nadie ${SUFIJO}` });
    expect(inexistente.status).toBe(404);
    expect((await errorDe(inexistente)).mensaje).toBe(NO_EXISTE);
  }, LENTA);

  it("admin con un nombre repetido recibe la lista de esos; el id gana a un nombre numérico", async () => {
    const [admin] = await personas([{ rol: "admin", nombre: "Admin Repetidos" }]);
    const repetido = `Repetido ${SUFIJO}`;
    const a = sembrarEquipo(repetido);
    const b = sembrarEquipo(repetido.toUpperCase());
    const r = await cumplimiento(admin, { equipo: repetido });
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(Object.keys(cuerpo)).toEqual(["equipos"]);
    expect(cuerpo.equipos.map((e: { id: number }) => e.id).sort((x: number, y: number) => x - y)).toEqual(
      [a, b].sort((x, y) => x - y),
    );
    // Un equipo que se llama como el id de otro: pedir ese número da el del id.
    const numerico = sembrarEquipo(String(a));
    const porId = await cumplimiento(admin, { equipo: String(a) });
    expect(porId.status).toBe(200);
    const c: Cumplimiento = await porId.json();
    expect(c.equipo.id).toBe(a);
    expect(c.equipo.id).not.toBe(numerico);
  }, LENTA);

  it("con equipo, un usuario distinto en la consulta → 404 de la guardia", async () => {
    const e = await equipoConSeries("Usuario");
    const consultas: Record<string, string>[] = [
      { usuario: String(e.uno.id) },
      { equipo: String(e.equipo), usuario: String(e.uno.id) },
    ];
    for (const consulta of consultas) {
      const r = await cumplimiento(e.jefa, consulta);
      expect(r.status, JSON.stringify(consulta)).toBe(404);
      expect(await errorDe(r)).not.toEqual({ codigo: "no_encontrado", mensaje: NO_EXISTE });
    }
    // Su propio id no estorba.
    const propio = await cumplimiento(e.jefa, { equipo: String(e.equipo), usuario: String(e.jefa.id) });
    expect(propio.status).toBe(200);
  }, LENTA);

  it("miembro_recibe_403, también uno que cubre como suplente en otro equipo", async () => {
    const e = await equipoConSeries("Miembro");
    // Otra jefa y su titular, que se ausenta y la cubre `e.uno`.
    const otro = sembrarEquipo(`Otro ${SUFIJO}`);
    const [jefa2, titular] = await personas([
      { rol: "jefe", nombre: "Jefa Otro", equipoId: otro },
      { rol: "miembro", nombre: "Titular Otro", equipoId: otro },
    ]);
    const serie = await crearSerie(jefa2, diaria(`Ajena ${SUFIJO}`, [titular.id]));
    sql(`INSERT INTO ausencias (usuario_id, desde, hasta, estado, creada_por, creada_en, actualizada_en)
           VALUES (${lit(titular.id)}, '2026-11-09', '2026-11-10', 'aprobada', ${lit(jefa2.id)},
             '2026-11-01T12:00:00Z', '2026-11-01T12:00:00Z');
         INSERT INTO suplencias (ausencia_id, serie_id, suplente_id, desde, hasta)
           VALUES ((SELECT max(id) FROM ausencias WHERE usuario_id = ${lit(titular.id)}), ${lit(serie.id)},
             ${lit(e.uno.id)}, '2026-11-09', '2026-11-10')`);
    // Para la web sí tiene cifras como suplente.
    const web = await como(e.uno, "GET", "/api/estadisticas?desde=2026-11-09&hasta=2026-11-10");
    expect(web.status).toBe(200);
    expect((await web.json()).por_persona[0].como_suplente).not.toBeNull();

    for (const quien of [e.uno, e.dos]) {
      const consultas: Record<string, string>[] = [{}, { equipo: String(e.equipo) }, { equipo: String(otro) }];
      for (const consulta of consultas) {
        const r = await cumplimiento(quien, consulta);
        expect(r.status, JSON.stringify(consulta)).toBe(403);
        expect(await errorDe(r)).toEqual({ codigo: "sin_permiso", mensaje: SOLO_JEFES });
      }
    }
  }, LENTA);

  it("periodo_largo_es_422, invertido o con solo hasta", async () => {
    const e = await equipoConSeries("Periodo");
    // Hoy es 2026-11-10.
    const casos: [Record<string, string>, string, string][] = [
      [{ desde: "2025-11-09", hasta: "2026-11-10" }, "El periodo puede ser de 366 días como máximo.", "hasta"],
      [{ desde: "2025-11-09" }, "El periodo puede ser de 366 días como máximo.", "desde"],
      [{ desde: "2026-11-10", hasta: "2026-11-09" }, "La fecha desde es posterior a hasta.", "hasta"],
      [{ desde: "2026-11-11" }, "La fecha desde no puede ser posterior a hoy.", "desde"],
      [{ hasta: "2026-11-10" }, "Indica también desde.", "desde"],
      [{ desde: "2026-13-01" }, "La fecha debe ser AAAA-MM-DD", "desde"],
    ];
    for (const [consulta, mensaje, campo] of casos) {
      const r = await cumplimiento(e.jefa, consulta);
      expect(r.status, JSON.stringify(consulta)).toBe(422);
      const error = await errorDe(r);
      expect(error.mensaje, JSON.stringify(consulta)).toBe(mensaje);
      expect(error.campo, JSON.stringify(consulta)).toBe(campo);
    }
  }, LENTA);

  it("sin_mcp_es_404: con la sesión web la ruta no existe", async () => {
    const e = await equipoConSeries("Web");
    const r = await como(e.jefa, "GET", "/api/mcp/cumplimiento");
    expect(r.status).toBe(404);
    expect((await errorDe(r)).codigo).toBe("no_encontrado");
    const conEquipo = await como(e.jefa, "GET", `/api/mcp/cumplimiento?equipo=${e.equipo}`);
    expect(conEquipo.status).toBe(404);
  }, LENTA);
});
