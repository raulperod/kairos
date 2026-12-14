// Modo interno MCP: llamadas del Worker `kairos-mcp` a las rutas `/api/*` con el secreto
// `X-Kairos-Interno`. "Hoy" es el martes 2026-11-10 (`AHORA`, 19:00 UTC).
import { describe, expect, it } from "vitest";
import { NOCHE, type VistaHoy, como, crearSerie, errorDe, personas } from "./actividades";
import { BASE, MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql, sqlVarias } from "./bd";
import { AMBOS, type Extra, interno, sembrarConexion } from "./mcp";
import { ORIGEN, sembrarEquipo, sembrarUsuario, sembrarUsuarios } from "./semillas";

/** Segundos de `AHORA` (19:00 UTC) a la medianoche UTC. */
const HASTA_MEDIANOCHE = 5 * 60 * 60;

function diaria(titulo: string): Record<string, unknown> {
  return { titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-08" };
}

function cuentaSeries(condicion: string): number {
  return Number(sql(`SELECT count(*) AS n FROM series WHERE ${condicion}`)[0].n);
}

describe("modo interno MCP: secreto y lista cerrada", () => {
  it("sin secreto o con secreto incorrecto → 404, aunque venga la sesión de la persona", async () => {
    const [p] = await personas([{}]);
    const c = sembrarConexion(p.id);
    const sesion = { "X-Dev-Correo": p.correo, Cookie: p.cookie };
    for (const secreto of ["", "otro-secreto", `${MCP_INTERNO_PRUEBA}x`]) {
      const r = await interno(p.id, c, "GET", "/api/hoy", undefined, secreto, { encabezados: sesion });
      expect(r.status, JSON.stringify(secreto)).toBe(404);
      expect((await errorDe(r)).codigo).toBe("no_encontrado");
    }
    // Sin `X-Kairos-Interno` las cabeceras `X-Mcp-*` no valen nada: petición normal.
    const sinCookie = await interno(p.id, c, "GET", "/api/hoy", undefined, null, {
      encabezados: { "X-Dev-Correo": p.correo },
    });
    expect(sinCookie.status).toBe(401);
    const conCookie = await interno(p.id, c, "GET", "/api/hoy", undefined, null, { encabezados: sesion });
    expect(conCookie.status).toBe(200);
  });

  it("POST sin secreto pero con cabeceras X-Mcp-*: camino normal (403 sin Origin, 401 sin sesión) y nada se crea", async () => {
    const [p] = sembrarUsuarios([{}]);
    const c = sembrarConexion(p.id);
    const titulo = `Sin secreto ${process.pid}-${Date.now()}`;
    const enviar = (encabezados: Record<string, string>) =>
      interno(p.id, c, "POST", "/api/series", diaria(titulo), null, {
        herramienta: "crear_pendiente",
        encabezados: { "X-Dev-Correo": p.correo, ...encabezados },
      });
    const sinOrigen = await enviar({});
    expect(sinOrigen.status).toBe(403);
    expect((await errorDe(sinOrigen)).codigo).toBe("sin_permiso");
    const sinSesion = await enviar({ Origin: ORIGEN });
    expect(sinSesion.status).toBe(401);
    expect((await errorDe(sinSesion)).codigo).toBe("no_autenticado");
    expect(cuentaSeries(`titulo = ${lit(titulo)}`)).toBe(0);
    expect(sql(`SELECT count(*) AS n FROM accesos_mcp WHERE conexion_id = ${lit(c)}`)[0].n).toBe(0);
  });

  it("DELETE y rutas fuera de la lista → 404, y la serie sigue existiendo", async () => {
    const [p] = await personas([{}]);
    const c = sembrarConexion(p.id);
    const s = await crearSerie(p, diaria("No se borra"));
    for (const [metodo, ruta] of [
      ["DELETE", `/api/series/${s.id}`],
      ["GET", "/api/auditoria"],
      ["GET", "/api/yo"],
      ["DELETE", "/api/sesion"],
    ]) {
      const r = await interno(p.id, c, metodo, ruta);
      expect(r.status, `${metodo} ${ruta}`).toBe(404);
    }
    expect(cuentaSeries(`id = ${lit(s.id)}`)).toBe(1);
  });
});

describe("modo interno MCP: conexión y usuario", () => {
  it("conexión revocada, de otro usuario, inexistente o cabeceras inválidas → 401", async () => {
    const [a, b] = sembrarUsuarios([{}, {}]);
    const revocada = sembrarConexion(a.id, AMBOS, true);
    const deB = sembrarConexion(b.id);
    const deA = sembrarConexion(a.id);
    const casos: Array<[number, number, Extra]> = [
      [a.id, revocada, {}],
      [a.id, deB, {}],
      [a.id, 999_999_999, {}],
      [a.id, deA, { herramienta: "borrar_pendiente" }],
      [a.id, deA, { herramienta: "" }],
    ];
    for (const [usuario, conexion, extra] of casos) {
      const r = await interno(usuario, conexion, "GET", "/api/hoy", undefined, MCP_INTERNO_PRUEBA, extra);
      expect(r.status, `${usuario}/${conexion}/${extra.herramienta}`).toBe(401);
      expect((await errorDe(r)).codigo).toBe("no_autenticado");
    }
    const malId = await fetch(`${BASE}/api/hoy`, {
      headers: {
        "X-Kairos-Interno": MCP_INTERNO_PRUEBA,
        "X-Mcp-Usuario": "uno",
        "X-Mcp-Conexion": String(deA),
        "X-Mcp-Herramienta": "pendientes_de_hoy",
      },
    });
    expect(malId.status).toBe(401);
  });

  it("solo con pendientes:leer no escribe; solo con pendientes:escribir no lee", async () => {
    const [p] = sembrarUsuarios([{}]);
    const lectura = sembrarConexion(p.id, "pendientes:leer");
    const titulo = `Sin permiso ${process.pid}-${Date.now()}`;
    const crear = await interno(p.id, lectura, "POST", "/api/series", diaria(titulo), MCP_INTERNO_PRUEBA, {
      herramienta: "crear_pendiente",
    });
    expect(crear.status).toBe(401);
    expect(cuentaSeries(`titulo = ${lit(titulo)}`)).toBe(0);
    const otra = sembrarUsuario();
    const escritura = sembrarConexion(otra.id, "pendientes:escribir");
    const leer = await interno(otra.id, escritura, "GET", "/api/hoy");
    expect(leer.status).toBe(401);
  });

  it("usuario desactivado, que debe cambiar la contraseña o sin el TOTP obligatorio → 401", async () => {
    const usuarios = sembrarUsuarios([
      { activo: false },
      { debeCambiarContrasena: true },
      { rol: "admin" },
    ]);
    for (const u of usuarios) {
      const c = sembrarConexion(u.id);
      const r = await interno(u.id, c, "GET", "/api/hoy");
      expect(r.status, u.correo).toBe(401);
      // Ni siquiera las rutas del modo restringido: en modo interno no hay excepción.
      const yo = await interno(u.id, c, "GET", "/api/yo");
      expect(yo.status, u.correo).toBe(404);
    }
  });

  it("GET /api/hoy devuelve lo del dueño de la conexión, no lo de la sesión que venga", async () => {
    const [duena, otra] = await personas([{}, {}]);
    const suya = await crearSerie(duena, diaria("De la dueña"));
    const ajena = await crearSerie(otra, diaria("De la otra"));
    const c = sembrarConexion(duena.id);
    const r = await interno(duena.id, c, "GET", "/api/hoy", undefined, MCP_INTERNO_PRUEBA, {
      encabezados: { "X-Dev-Correo": otra.correo, Cookie: otra.cookie },
    });
    expect(r.status).toBe(200);
    const hoy: VistaHoy = await r.json();
    expect(hoy.fecha).toBe("2026-11-10");
    expect(r.headers.get("X-Kairos-Hoy")).toBe("2026-11-10");
    const ids = hoy.del_dia.map((i) => i.serie_id);
    expect(ids).toContain(suya.id);
    expect(ids).not.toContain(ajena.id);
  });
});

describe("modo interno MCP: «hoy» en X-Kairos-Hoy", () => {
  it("lo trae toda respuesta con la conexión ya validada, en la zona de Kairos; una normal no", async () => {
    const [p] = await personas([{}]);
    const c = sembrarConexion(p.id);
    // NOCHE: en UTC ya es el 11, en la zona sigue siendo el 10.
    const noche = { encabezados: { "X-Dev-Ahora": String(NOCHE) } };
    const ok = await interno(p.id, c, "GET", "/api/hoy", undefined, MCP_INTERNO_PRUEBA, noche);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("X-Kairos-Hoy")).toBe("2026-11-10");
    // También en un error de la ruta (el contexto ya estaba listo).
    const noExiste = await interno(p.id, c, "GET", "/api/series/999999999", undefined, MCP_INTERNO_PRUEBA, {
      ...noche,
      herramienta: "detalle_pendiente",
    });
    expect(noExiste.status).toBe(404);
    expect(noExiste.headers.get("X-Kairos-Hoy")).toBe("2026-11-10");
    // Sin conexión válida, o por la sesión normal, no.
    expect((await interno(p.id, 999_999_999, "GET", "/api/hoy")).headers.get("X-Kairos-Hoy")).toBeNull();
    expect((await como(p, "GET", "/api/hoy")).headers.get("X-Kairos-Hoy")).toBeNull();
  });
});

describe("modo interno MCP: solo lo del dueño de la conexión", () => {
  it("un jefe no alcanza a otra persona ni a su equipo; ?usuario=<propio> sí vale", async () => {
    const equipo = sembrarEquipo("Equipo MCP");
    const [jefe, miembro] = await personas([
      { rol: "jefe", equipoId: equipo },
      { rol: "miembro", equipoId: equipo },
    ]);
    const c = sembrarConexion(jefe.id);
    const rango = "desde=2026-11-10&hasta=2026-11-10";
    // Por la sesión del jefe las dos rutas sí alcanzan al miembro y al equipo.
    expect((await como(jefe, "GET", `/api/hoy?usuario=${miembro.id}`)).status).toBe(200);
    expect((await como(jefe, "GET", `/api/busqueda?${rango}&equipo=${equipo}`)).status).toBe(200);
    for (const ruta of [
      `/api/hoy?usuario=${miembro.id}`,
      `/api/hoy?equipo=${equipo}`,
      `/api/busqueda?${rango}&equipo=${equipo}`,
      `/api/busqueda?${rango}&usuario=${miembro.id}`,
      `/api/busqueda?${rango}&usuario=${jefe.id}&usuario=${miembro.id}`,
    ]) {
      const r = await interno(jefe.id, c, "GET", ruta);
      expect(r.status, ruta).toBe(404);
      expect((await errorDe(r)).codigo).toBe("no_encontrado");
    }
    expect((await interno(jefe.id, c, "GET", `/api/hoy?usuario=${jefe.id}`)).status).toBe(200);
    expect((await interno(jefe.id, c, "GET", `/api/busqueda?${rango}&usuario=${jefe.id}`)).status).toBe(200);
  });
});

describe("modo interno MCP: límites y registro", () => {
  it("con 2 000 lecturas de la app en el día → 429 con Retry-After y código limite", async () => {
    const [p] = sembrarUsuarios([{}]);
    const c = sembrarConexion(p.id);
    sql(`INSERT INTO limites_mcp (usuario_id, conexion_id, tipo, dia, cuenta)
         VALUES (${lit(p.id)}, ${lit(c)}, 'lectura', '2026-11-10', 2000)`);
    const r = await interno(p.id, c, "GET", "/api/hoy");
    expect(r.status).toBe(429);
    const reintentar = Number(r.headers.get("Retry-After"));
    expect(reintentar).toBe(HASTA_MEDIANOCHE);
    const error = await errorDe(r);
    expect(error.codigo).toBe("limite");
    expect(error.mensaje).toBe(`Llegaste al límite de uso; intenta de nuevo en ${HASTA_MEDIANOCHE} segundos`);
    // Las escrituras llevan su propio contador.
    const escribir = await interno(p.id, c, "POST", "/api/series", { titulo: "" }, MCP_INTERNO_PRUEBA, {
      herramienta: "crear_pendiente",
    });
    expect(escribir.status).toBe(422);
    const [accesos] = sqlVarias(
      `SELECT herramienta, resultado FROM accesos_mcp WHERE conexion_id = ${lit(c)} ORDER BY id`,
    );
    expect(accesos).toEqual([
      { herramienta: "pendientes_de_hoy", resultado: "limite" },
      { herramienta: "crear_pendiente", resultado: "rechazado" },
    ]);
  });

  it("cada llamada suma 1 al contador del día de su app y al del usuario (upsert)", async () => {
    const [p] = sembrarUsuarios([{}]);
    const a = sembrarConexion(p.id);
    const b = sembrarConexion(p.id);
    for (const c of [a, a, b]) expect((await interno(p.id, c, "GET", "/api/hoy")).status).toBe(200);
    expect(
      sql(`SELECT conexion_id, tipo, dia, cuenta FROM limites_mcp WHERE usuario_id = ${lit(p.id)} ORDER BY conexion_id`),
    ).toEqual([
      { conexion_id: 0, tipo: "lectura", dia: "2026-11-10", cuenta: 3 },
      { conexion_id: a, tipo: "lectura", dia: "2026-11-10", cuenta: 2 },
      { conexion_id: b, tipo: "lectura", dia: "2026-11-10", cuenta: 1 },
    ]);
  });

  it("con 4 000 lecturas del usuario (todas sus apps) → 429 aunque la app sea nueva", async () => {
    const [p] = sembrarUsuarios([{}]);
    const c = sembrarConexion(p.id);
    sql(`INSERT INTO limites_mcp (usuario_id, conexion_id, tipo, dia, cuenta)
         VALUES (${lit(p.id)}, 0, 'lectura', '2026-11-10', 4000)`);
    const r = await interno(p.id, c, "GET", "/api/categorias");
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("registra herramienta, serie, fecha y resultado, sin texto de la actividad, y marca el uso", async () => {
    const [p] = await personas([{}]);
    const titulo = `Secreta ${process.pid}-${Date.now()}`;
    const s = await crearSerie(p, diaria(titulo));
    const c = sembrarConexion(p.id);
    const r = await interno(
      p.id,
      c,
      "PUT",
      `/api/series/${s.id}/ocurrencias/2026-11-10`,
      { accion: "completar", version: 0, comentario: "comentario privado" },
      MCP_INTERNO_PRUEBA,
      { herramienta: "completar_pendiente" },
    );
    expect(r.status).toBe(200);
    const [accesos, conexion, contadores] = sqlVarias(
      `SELECT * FROM accesos_mcp WHERE conexion_id = ${lit(c)};
       SELECT ultimo_uso_en FROM conexiones_mcp WHERE id = ${lit(c)};
       SELECT conexion_id, tipo, dia, cuenta FROM limites_mcp WHERE usuario_id = ${lit(p.id)}
       ORDER BY conexion_id`,
    );
    expect(accesos).toHaveLength(1);
    expect(accesos[0]).toMatchObject({
      usuario_id: p.id,
      conexion_id: c,
      herramienta: "completar_pendiente",
      serie_id: s.id,
      fecha: "2026-11-10",
      resultado: "ok",
      creado_en: "2026-11-10T19:00:00Z",
    });
    const texto = JSON.stringify(accesos[0]);
    expect(texto).not.toContain(titulo);
    expect(texto).not.toContain("comentario privado");
    expect(conexion[0].ultimo_uso_en).toBe("2026-11-10T19:00:00Z");
    expect(contadores).toEqual([
      { conexion_id: 0, tipo: "escritura", dia: "2026-11-10", cuenta: 1 },
      { conexion_id: c, tipo: "escritura", dia: "2026-11-10", cuenta: 1 },
    ]);
    // La ocurrencia quedó completada por la dueña de la conexión.
    const [fila] = sql(
      `SELECT completada_por FROM ocurrencias WHERE serie_id = ${lit(s.id)} AND fecha_original = '2026-11-10'`,
    );
    expect(fila.completada_por).toBe(p.id);
  });
});
