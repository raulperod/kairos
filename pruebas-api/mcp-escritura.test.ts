// Reglas de escritura del modo interno MCP en series y ocurrencias: solo lo personal al crear y
// editar, solo lo que se tiene a cargo al ver, completar y reabrir, versión automática y la
// bitácora con `via: "mcp"`. "Hoy" es el martes 2026-11-10 (`AHORA`).
import { describe, expect, it } from "vitest";
import { type Item, type Serie, como, crearSerie, errorDe, personas, resolver } from "./actividades";
import { MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql } from "./bd";
import { interno, sembrarConexion } from "./mcp";
import { sembrarEquipo } from "./semillas";

const CREAR_PERSONAL = "Por el MCP solo puedes crear actividades personales";
const EDITAR_PERSONAL = "Por el MCP solo puedes editar tus actividades personales";
const HISTORIAL = "Esta actividad tiene historial; cambia la hora o la fecha de fin desde Kairos";

/** Llamada interna con la herramienta indicada. */
function mcp(
  usuario: number,
  conexion: number,
  herramienta: string,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
): Promise<Response> {
  return interno(usuario, conexion, metodo, ruta, cuerpo, MCP_INTERNO_PRUEBA, { herramienta });
}

function diaria(titulo: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-08", ...extra };
}

function tituloUnico(base: string): string {
  return `${base} ${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** `detalle` (JSON) de la última entrada de la bitácora con esa acción sobre la serie. */
function detalleSerie(accion: string, serieId: number): Record<string, unknown> {
  const [fila] = sql(
    `SELECT detalle FROM auditoria WHERE accion = ${lit(accion)} AND entidad = 'serie'
       AND entidad_id = ${lit(serieId)} ORDER BY id DESC LIMIT 1`,
  );
  return JSON.parse(String(fila.detalle));
}

/** `detalle` (JSON) de la última entrada de la bitácora de una ocurrencia hecha por la persona. */
function detalleOcurrencia(accion: string, usuarioId: number): Record<string, unknown> {
  const [fila] = sql(
    `SELECT detalle FROM auditoria WHERE accion = ${lit(accion)} AND entidad = 'ocurrencia'
       AND usuario_id = ${lit(usuarioId)} ORDER BY id DESC LIMIT 1`,
  );
  return JSON.parse(String(fila.detalle));
}

function cuentaSeries(titulo: string): number {
  return Number(sql(`SELECT count(*) AS n FROM series WHERE titulo = ${lit(titulo)}`)[0].n);
}

describe("MCP: crear solo actividades personales", () => {
  it("crear personal → 201 y la bitácora serie.crear trae via mcp y la conexión", async () => {
    const [p] = await personas([{}]);
    const c = sembrarConexion(p.id);
    const r = await mcp(p.id, c, "crear_pendiente", "POST", "/api/series", diaria(tituloUnico("Propia")));
    expect(r.status).toBe(201);
    const serie: Serie = await r.json();
    expect(serie.creador_id).toBe(p.id);
    expect(detalleSerie("serie.crear", serie.id)).toMatchObject({
      responsables: [p.id],
      via: "mcp",
      conexion_id: c,
    });
    // Con `a_cargo` igual a sí misma también es personal.
    const explicita = await mcp(
      p.id,
      c,
      "crear_pendiente",
      "POST",
      "/api/series",
      diaria(tituloUnico("Propia explícita"), { a_cargo: { personas: [p.id] } }),
    );
    expect(explicita.status).toBe(201);
    // Por la web la bitácora queda como siempre.
    const web = await crearSerie(p, diaria(tituloUnico("Web")));
    const detalleWeb = detalleSerie("serie.crear", web.id);
    expect(detalleWeb).not.toHaveProperty("via");
    expect(detalleWeb).not.toHaveProperty("conexion_id");
  });

  it("crear_pendiente con plazo_dias 3 y pendientes_de_hoy lo devuelve con vence", async () => {
    const [p] = await personas([{}]);
    const c = sembrarConexion(p.id);
    const titulo = tituloUnico("Con plazo");
    const r = await mcp(p.id, c, "crear_pendiente", "POST", "/api/series", {
      titulo,
      regla_tipo: "unica",
      fecha_inicio: "2026-11-09",
      plazo_dias: 3,
    });
    expect(r.status).toBe(201);
    expect(((await r.json()) as Serie).plazo_dias).toBe(3);
    // Hoy es el martes 10: sigue dentro del plazo del lunes 9 y vence el miércoles 11.
    const hoy = await mcp(p.id, c, "pendientes_de_hoy", "GET", "/api/hoy");
    expect(hoy.status).toBe(200);
    const vista: { atrasadas: Item[]; del_dia: Item[] } = await hoy.json();
    const item = vista.del_dia.find((i) => i.titulo === titulo);
    expect(item).toMatchObject({ fecha_original: "2026-11-09", vence: "2026-11-11", plazo_dias: 3, situacion: "pendiente" });
    expect(vista.atrasadas.find((i) => i.titulo === titulo)).toBeUndefined();
  });

  it("crear con a_cargo de otra persona o del equipo → 403, aunque sea su jefe", async () => {
    const equipo = sembrarEquipo("Equipo MCP crear");
    const [jefe, miembro] = await personas([
      { rol: "jefe", equipoId: equipo },
      { rol: "miembro", equipoId: equipo },
    ]);
    const c = sembrarConexion(jefe.id);
    const titulo = tituloUnico("Asignada");
    for (const extra of [
      { a_cargo: { personas: [miembro.id] } },
      { a_cargo: { personas: [jefe.id, miembro.id] } },
      { a_cargo: { equipo } },
      { responsable_id: miembro.id },
    ]) {
      const r = await mcp(jefe.id, c, "crear_pendiente", "POST", "/api/series", diaria(titulo, extra));
      expect(r.status, JSON.stringify(extra)).toBe(403);
      const error = await errorDe(r);
      expect(error.codigo).toBe("sin_permiso");
      expect(error.mensaje).toBe(CREAR_PERSONAL);
    }
    expect(cuentaSeries(titulo)).toBe(0);
  });
});

describe("MCP: editar y cortar solo lo personal", () => {
  it("editar el título de una propia → 200 con via mcp; con regla_tipo → 422", async () => {
    const [p] = await personas([{}]);
    const s = await crearSerie(p, diaria(tituloUnico("Editable")));
    const c = sembrarConexion(p.id);
    const r = await mcp(p.id, c, "editar_pendiente", "PATCH", `/api/series/${s.id}`, { titulo: "Nuevo título" });
    expect(r.status).toBe(200);
    expect((await r.json()).titulo).toBe("Nuevo título");
    expect(detalleSerie("serie.editar", s.id)).toEqual({ campos: ["titulo"], via: "mcp", conexion_id: c });
    const regla = await mcp(p.id, c, "editar_pendiente", "PATCH", `/api/series/${s.id}`, { regla_tipo: "semanal" });
    expect(regla.status).toBe(422);
    expect((await errorDe(regla)).campo).toBe("regla_tipo");
  });

  it("editar o cortar una del equipo que tiene a cargo → 403", async () => {
    const equipo = sembrarEquipo("Equipo MCP editar");
    const [jefe] = await personas([{ rol: "jefe", equipoId: equipo }]);
    const s = await crearSerie(jefe, diaria(tituloUnico("Del equipo"), { a_cargo: { equipo } }));
    const c = sembrarConexion(jefe.id);
    const editar = await mcp(jefe.id, c, "editar_pendiente", "PATCH", `/api/series/${s.id}`, { titulo: "x" });
    expect(editar.status).toBe(403);
    expect((await errorDe(editar)).mensaje).toBe(EDITAR_PERSONAL);
    const cortar = await mcp(jefe.id, c, "editar_pendiente", "POST", `/api/series/${s.id}/cortar`, {
      desde: "2026-11-08",
      hora: "09:00",
    });
    expect(cortar.status).toBe(403);
    expect((await errorDe(cortar)).mensaje).toBe(EDITAR_PERSONAL);
    // Por la web el jefe sí puede editarla.
    expect((await como(jefe, "PATCH", `/api/series/${s.id}`, { titulo: "Web" })).status).toBe(200);
  });

  it("la conexión de un admin o de un jefe no edita ni corta la serie de otra persona → 404, como al verla", async () => {
    const equipo = sembrarEquipo("Equipo MCP ajena");
    const [admin, jefe, miembro] = await personas([
      { rol: "admin" },
      { rol: "jefe", equipoId: equipo },
      { rol: "miembro", equipoId: equipo },
    ]);
    const s = await crearSerie(miembro, diaria(tituloUnico("Del miembro")));
    for (const quien of [admin, jefe]) {
      // Por la sesión los dos la ven; por el MCP no se revela que existe (no la tienen a cargo).
      expect((await como(quien, "GET", `/api/series/${s.id}`)).status, quien.correo).toBe(200);
      const c = sembrarConexion(quien.id);
      const editar = await mcp(quien.id, c, "editar_pendiente", "PATCH", `/api/series/${s.id}`, { titulo: "x" });
      expect(editar.status, quien.correo).toBe(404);
      expect((await errorDe(editar)).codigo).toBe("no_encontrado");
      const cortar = await mcp(quien.id, c, "editar_pendiente", "POST", `/api/series/${s.id}/cortar`, {
        desde: "2026-11-08",
        hora: "09:00",
      });
      expect(cortar.status, quien.correo).toBe(404);
      expect((await errorDe(cortar)).codigo).toBe("no_encontrado");
    }
    const [fila] = sql(`SELECT titulo, hora FROM series WHERE id = ${lit(s.id)}`);
    expect(fila.titulo).toBe(s.titulo);
    expect(fila.hora).toBeNull();
  });

  it("cortar la hora de una recurrente con historial → 422 en hora; de una única → 200", async () => {
    const [p, otra] = await personas([{}, {}]);
    const c = sembrarConexion(p.id);
    const recurrente = await crearSerie(p, diaria(tituloUnico("Recurrente")));
    const cortar = (serieId: number, cuerpo: unknown) =>
      mcp(p.id, c, "editar_pendiente", "POST", `/api/series/${serieId}/cortar`, cuerpo);
    const r = await cortar(recurrente.id, { desde: "2026-11-10", hora: "09:00" });
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toEqual({ codigo: "validacion", mensaje: HISTORIAL, campo: "hora" });
    // La regla de recurrencia no se cambia por el MCP, ni siquiera desde el inicio.
    const regla = await cortar(recurrente.id, {
      desde: "2026-11-08",
      regla_tipo: "semanal",
      regla_intervalo: 1,
      regla_dias_semana: 2,
    });
    expect(regla.status).toBe(422);
    expect((await errorDe(regla)).campo).toBe("regla_tipo");
    // Pasarla a otra persona tampoco.
    const ajena = await cortar(recurrente.id, { desde: "2026-11-08", a_cargo: { personas: [otra.id] } });
    expect(ajena.status).toBe(403);
    const [fila] = sql(`SELECT hora, regla_tipo FROM series WHERE id = ${lit(recurrente.id)}`);
    expect(fila).toEqual({ hora: null, regla_tipo: "diaria" });

    const unica = await crearSerie(p, { titulo: tituloUnico("Única"), regla_tipo: "unica", fecha_inicio: "2026-11-12" });
    const ok = await cortar(unica.id, { desde: "2026-11-12", hora: "09:00" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).hora).toBe("09:00");
    expect(detalleSerie("serie.cortar", unica.id)).toMatchObject({ via: "mcp", conexion_id: c });
  });
});

describe("MCP: completar y reabrir lo que tiene a cargo", () => {
  it("completar y reabrir sin version una ocurrencia del equipo → 200; omitir → 422", async () => {
    const equipo = sembrarEquipo("Equipo MCP completar");
    const [jefe, miembro] = await personas([
      { rol: "jefe", equipoId: equipo },
      { rol: "miembro", equipoId: equipo },
    ]);
    const s = await crearSerie(jefe, diaria(tituloUnico("Compartida"), { a_cargo: { equipo } }));
    const c = sembrarConexion(miembro.id);
    const ruta = `/api/series/${s.id}/ocurrencias/2026-11-10`;
    const completar = await mcp(miembro.id, c, "completar_pendiente", "PUT", ruta, { accion: "completar" });
    expect(completar.status).toBe(200);
    const completada: Item = await completar.json();
    expect(completada.situacion).toBe("completada");
    expect(completada.completada_por?.id).toBe(miembro.id);
    expect(detalleOcurrencia("ocurrencia.completar", miembro.id)).toEqual({
      serie_id: s.id,
      fecha_original: "2026-11-10",
      via: "mcp",
      conexion_id: c,
    });
    const reabrir = await mcp(miembro.id, c, "reabrir_pendiente", "PUT", ruta, { accion: "reabrir" });
    expect(reabrir.status).toBe(200);
    const reabierta: Item = await reabrir.json();
    expect(reabierta.situacion).not.toBe("completada");
    expect(reabierta.version).toBe(2);
    for (const cuerpo of [
      { accion: "omitir", motivo: "No aplica" },
      { accion: "posponer", fecha_nueva: "2026-11-12", motivo: "Luego" },
      { accion: "comentar", comentario: "Hola" },
    ]) {
      const r = await mcp(miembro.id, c, "completar_pendiente", "PUT", ruta, cuerpo);
      expect(r.status, cuerpo.accion).toBe(422);
      expect((await errorDe(r)).campo).toBe("accion");
    }
  });

  it("completar la ocurrencia de otro usuario → 404, igual que una inexistente", async () => {
    const [duena, otra] = await personas([{}, {}]);
    const s = await crearSerie(duena, diaria(tituloUnico("Ajena")));
    const c = sembrarConexion(otra.id);
    for (const ruta of [
      `/api/series/${s.id}/ocurrencias/2026-11-10`,
      "/api/series/999999999/ocurrencias/2026-11-10",
    ]) {
      const r = await mcp(otra.id, c, "completar_pendiente", "PUT", ruta, { accion: "completar" });
      expect(r.status, ruta).toBe(404);
      expect((await errorDe(r)).codigo).toBe("no_encontrado");
    }
  });

  it("un jefe por el MCP no ve ni completa la serie personal de su subordinado → 404", async () => {
    const equipo = sembrarEquipo("Equipo MCP a cargo");
    const [jefe, miembro] = await personas([
      { rol: "jefe", equipoId: equipo },
      { rol: "miembro", equipoId: equipo },
    ]);
    const s = await crearSerie(miembro, diaria(tituloUnico("Del subordinado")));
    const propia = await crearSerie(jefe, diaria(tituloUnico("Del jefe")));
    const delEquipo = await crearSerie(jefe, diaria(tituloUnico("Del equipo"), { a_cargo: { equipo } }));
    // Por la sesión el jefe sí la ve y la completa.
    expect((await como(jefe, "GET", `/api/series/${s.id}`)).status).toBe(200);
    const c = sembrarConexion(jefe.id);
    const ver = await mcp(jefe.id, c, "detalle_pendiente", "GET", `/api/series/${s.id}`);
    expect(ver.status).toBe(404);
    expect((await errorDe(ver)).codigo).toBe("no_encontrado");
    const completar = await mcp(
      jefe.id,
      c,
      "completar_pendiente",
      "PUT",
      `/api/series/${s.id}/ocurrencias/2026-11-10`,
      { accion: "completar" },
    );
    expect(completar.status).toBe(404);
    expect((await errorDe(completar)).codigo).toBe("no_encontrado");
    expect(Number(sql(`SELECT count(*) AS n FROM ocurrencias WHERE serie_id = ${lit(s.id)}`)[0].n)).toBe(0);
    // Lo suyo y lo de su equipo sí.
    for (const serie of [propia, delEquipo]) {
      const r = await mcp(jefe.id, c, "detalle_pendiente", "GET", `/api/series/${serie.id}`);
      expect(r.status, String(serie.titulo)).toBe(200);
    }
  });

  it("version vieja enviada explícitamente → 409; sin version usa la vigente", async () => {
    const [p] = await personas([{}]);
    const s = await crearSerie(p, diaria(tituloUnico("Con versión")));
    const c = sembrarConexion(p.id);
    // La web la completa entre la lectura y la escritura de la IA: la versión pasa a 1.
    expect((await resolver(p, s.id, "2026-11-10", { accion: "completar", version: 0 })).status).toBe(200);
    const ruta = `/api/series/${s.id}/ocurrencias/2026-11-10`;
    const vieja = await mcp(p.id, c, "reabrir_pendiente", "PUT", ruta, { accion: "reabrir", version: 0 });
    expect(vieja.status).toBe(409);
    expect((await errorDe(vieja)).codigo).toBe("conflicto");
    const vigente = await mcp(p.id, c, "reabrir_pendiente", "PUT", ruta, { accion: "reabrir" });
    expect(vigente.status).toBe(200);
    expect((await vigente.json()).version).toBe(2);
  });
});
