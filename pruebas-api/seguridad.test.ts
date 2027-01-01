// Regresiones de la auditoría de seguridad: lo que ve quien llega a dirigir un equipo, la
// recuperación de una cuenta (apps de IA, sesiones e intentos) y los cambios que llegan a la vez.
// Las carreras se reproducen con un trigger que hace el otro cambio en el momento justo.
import { describe, expect, it } from "vitest";
import { AHORA, como, crearSerie, cuadrilla, errorDe, personas } from "./actividades";
import { MCP_INTERNO_PRUEBA } from "./base";
import { lit, sql } from "./bd";
import { interno, sembrarConexion } from "./mcp";
import { LENTA, conTotp, conectar, mcp, token } from "./mcp-oauth";
import { parCliente } from "./push-simulado";
import {
  CONTRASENA_PRUEBA,
  HASH_PRUEBA,
  type SesionSembrada,
  activarTotp,
  codigoTotp,
  iniciarSesion,
  pedir,
  PASO_TOTP_MS,
  secretoDeUri,
  sembrarEquipo,
  sembrarOcurrencia,
  sembrarUsuario,
} from "./semillas";

const NUEVA = "otra contraseña nueva 2026";
const MALA = "contraseña equivocada 1";

/** Corre `prueba` con un trigger sobre `evento`; lo quita aunque falle. */
async function conTrigger<T>(evento: string, cuando: string, accion: string, prueba: () => Promise<T>): Promise<T> {
  sql(`CREATE TRIGGER prueba_a_la_vez AFTER ${evento} WHEN ${cuando} BEGIN ${accion}; END`);
  try {
    return await prueba();
  } finally {
    sql("DROP TRIGGER prueba_a_la_vez");
  }
}

/** Otro cambio de contraseña llega mientras se comprueba la de `id` (al apartar el intento). */
const conOtroHash = <T>(id: number, prueba: () => Promise<T>) =>
  conTrigger(
    "UPDATE OF intentos_fallidos ON usuarios",
    `NEW.id = ${lit(id)} AND OLD.intentos_fallidos = 0 AND NEW.intentos_fallidos = 1`,
    `UPDATE usuarios SET hash_contrasena = 'de-otra-peticion' WHERE id = ${lit(id)}`,
    prueba,
  );

const cuenta = (id: number) =>
  sql(`SELECT hash_contrasena, totp_activo, (SELECT count(*) FROM sesiones WHERE usuario_id = u.id) AS sesiones,
         (SELECT count(*) FROM conexiones_mcp WHERE usuario_id = u.id AND revocada_en IS NULL) AS conexiones
       FROM usuarios u WHERE id = ${lit(id)}`)[0];

const cambiar = (quien: SesionSembrada, actual = CONTRASENA_PRUEBA) =>
  como(quien, "POST", "/api/yo/contrasena", { actual, nueva: NUEVA });

describe("quien llega a dirigir un equipo", () => {
  it("no ve las actividades del equipo anterior de la persona; la administración sí", async () => {
    const c = await cuadrilla();
    const regla = { regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-09" };
    const antes = `Del equipo anterior ${process.pid}-${Date.now()}`;
    const ahora = `Del equipo nuevo ${process.pid}-${Date.now()}`;
    await crearSerie(c.jefe1, { titulo: antes, ...regla, a_cargo: { equipo: c.equipo1 } });
    const r = await como(c.admin, "PATCH", `/api/usuarios/${c.miembro1.id}`, { equipo_id: c.equipo2 });
    expect(r.status, await r.clone().text()).toBe(200);
    await crearSerie(c.miembro1, { titulo: ahora, ...regla });
    const rutas = ["calendario", "busqueda"].map((v) => `/api/${v}?desde=2026-11-09&hasta=2026-11-10&usuario=${c.miembro1.id}`);
    for (const ruta of [...rutas, `/api/series?usuario=${c.miembro1.id}`, `/api/hoy?usuario=${c.miembro1.id}`]) {
      const jefa = await como(c.jefe2, "GET", ruta);
      const visto = await jefa.text();
      expect(jefa.status, `${ruta}: ${visto}`).toBe(200);
      expect(visto, ruta).toContain(ahora);
      expect(visto, ruta).not.toContain(antes);
    }
    for (const ruta of rutas) {
      // A la administración y a la propia persona no les cambia nada.
      for (const quien of [c.admin, c.miembro1]) {
        expect(await (await como(quien, "GET", ruta)).text(), ruta).toContain(antes);
      }
    }
    // Las cifras siguen la misma regla: a la jefa nueva solo le cuentan los dos días de la nueva.
    const esperadas = async (quien: SesionSembrada) => {
      const r = await como(quien, "GET", `/api/estadisticas?desde=2026-11-09&hasta=2026-11-10&usuario=${c.miembro1.id}`);
      expect(r.status).toBe(200);
      return ((await r.json()) as { total: { esperadas: number } }).total.esperadas;
    };
    expect(await esperadas(c.jefe2)).toBe(2);
    expect(await esperadas(c.admin)).toBeGreaterThan(2);
  }, LENTA);

  it("su IA solo abre el detalle de lo que tiene a cargo", async () => {
    const c = await cuadrilla();
    const regla = { regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-10" };
    const propia = await crearSerie(c.jefe1, { titulo: "De la jefa", ...regla });
    const ajena = await crearSerie(c.jefe1, { titulo: "Del miembro", ...regla, responsable_id: c.miembro1.id });
    const conexion = sembrarConexion(c.jefe1.id);
    expect((await interno(c.jefe1.id, conexion, "GET", `/api/series/${propia.id}`)).status).toBe(200);
    expect((await interno(c.jefe1.id, conexion, "GET", `/api/series/${ajena.id}`)).status).toBe(404);
    expect((await como(c.jefe1, "GET", `/api/series/${ajena.id}`)).status).toBe(200);

    // Si la actividad pasa a la jefa, su IA no recibe lo que se hizo cuando era de otra persona.
    sembrarOcurrencia({
      serieId: ajena.id, fechaOriginal: "2026-11-10", estado: "completada",
      completadaEn: "2026-11-10T16:00:00Z", completadaPor: c.miembro1.id,
    });
    const corte = await como(c.jefe1, "POST", `/api/series/${ajena.id}/cortar`, { desde: "2026-11-11", responsable_id: c.jefe1.id });
    expect(corte.status, await corte.clone().text()).toBe(201);
    const { id } = (await corte.json()) as { id: number };
    const fechas = async (r: Response) => {
      expect(r.status).toBe(200);
      return ((await r.json()) as { historial: { fecha_original: string }[] }).historial.map((h) => h.fecha_original);
    };
    expect(await fechas(await como(c.jefe1, "GET", `/api/series/${id}`))).toEqual(["2026-11-10"]);
    expect(await fechas(await interno(c.jefe1.id, conexion, "GET", `/api/series/${id}`))).toEqual([]);
  }, LENTA);
});

describe("recuperar una cuenta desconecta sus apps de IA", () => {
  const CASOS: [string, (admin: SesionSembrada, p: SesionSembrada) => Promise<Response>][] = [
    ["cambiar la contraseña", (_admin, p) => cambiar(p)],
    ["restablecer la contraseña", (admin, p) => como(admin, "POST", `/api/usuarios/${p.id}/restablecer`, { que: "contrasena" })],
    ["restablecer el TOTP", (admin, p) => como(admin, "POST", `/api/usuarios/${p.id}/restablecer`, { que: "totp" })],
    ["desactivar la cuenta", (admin, p) => como(admin, "PATCH", `/api/usuarios/${p.id}`, { activo: false })],
  ];
  it.each(CASOS)("%s", async (_caso, recuperar) => {
    const [admin, p, otra] = await personas([{ rol: "admin" }, { equipoId: sembrarEquipo() }, {}]);
    const suya = sembrarConexion(p.id);
    const ajena = sembrarConexion(otra.id);
    expect((await interno(p.id, suya, "GET", "/api/hoy")).status).toBe(200);
    const r = await recuperar(admin, p);
    expect(r.status, await r.clone().text()).toBe(200);
    expect(cuenta(p.id).conexiones).toBe(0);
    // Ni con la cuenta otra vez en orden vuelve a servir.
    sql(`UPDATE usuarios SET activo = 1, debe_cambiar_contrasena = 0 WHERE id = ${lit(p.id)}`);
    expect((await interno(p.id, suya, "GET", "/api/hoy")).status).toBe(401);
    expect((await interno(otra.id, ajena, "GET", "/api/hoy")).status).toBe(200);
  }, LENTA);

  it("editar otra cosa de la cuenta no las desconecta", async () => {
    const [admin, p] = await personas([{ rol: "admin" }, { equipoId: sembrarEquipo() }]);
    sembrarConexion(p.id);
    expect((await como(admin, "PATCH", `/api/usuarios/${p.id}`, { nombre: "Otro Nombre" })).status).toBe(200);
    expect(cuenta(p.id).conexiones).toBe(1);
  }, LENTA);

  it("también borra el permiso en kairos-mcp", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p);
    expect((await cambiar(p)).status).toBe(200);
    const r = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clienteId });
    expect(r.status).toBe(400);
  }, LENTA);
});

describe("permisos de una app de IA", () => {
  it("un token renovado solo para leer no ofrece ni deja escribir", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p);
    const r = await token({
      grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clienteId, scope: "pendientes:leer",
    });
    const nuevo = (await r.json()) as { access_token: string; scope: string };
    expect(nuevo.scope).toBe("pendientes:leer");
    const lista = async (acceso: string) => {
      const respuesta = await mcp("/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${acceso}`, "Content-Type": "application/json",
          Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list",
        },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/list",
          params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
        }),
      });
      expect(respuesta.status).toBe(200);
      return respuesta.text();
    };
    expect(await lista(tokens.access_token)).toContain("crear_pendiente");
    const solo = await lista(nuevo.access_token);
    expect(solo).toContain("pendientes_de_hoy");
    expect(solo).not.toContain("crear_pendiente");
  }, LENTA);

  it("un permiso de otra autorización no entra por una conexión con el mismo id", async () => {
    const p = sembrarUsuario();
    const c = sembrarConexion(p.id);
    const con = (fecha: string) =>
      interno(p.id, c, "GET", "/api/hoy", undefined, MCP_INTERNO_PRUEBA, { encabezados: { "X-Mcp-Autorizada": fecha } });
    expect((await con("2026-11-01T12:00:00Z")).status).toBe(200);
    expect((await con("2026-10-01T12:00:00Z")).status).toBe(401);
  });

  it("no se aprueba una conexión si la sesión se cerró mientras tanto", async () => {
    const p = await conTotp();
    const id = `solicitud-${process.pid}-${Date.now()}`;
    sql(`INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, peticion, creada_en, expira_en)
         VALUES (${lit(id)}, ${lit(id)}, 'IA', 'https://ia.example/cb', 'pendientes:leer', '{}',
                 '2026-11-10T18:59:00Z', '2026-11-10T19:09:00Z')`);
    const r = await conTrigger(
      "UPDATE OF totp_ultimo_paso ON usuarios", `NEW.id = ${lit(p.id)}`,
      `DELETE FROM sesiones WHERE usuario_id = ${lit(p.id)}`,
      () => como(p, "POST", `/api/conexiones/solicitudes/${id}`, { decision: "aceptar", codigo: codigoTotp(p.secreto, AHORA) }),
    );
    expect(r.ok).toBe(false);
    expect(cuenta(p.id)).toMatchObject({ sesiones: 0, conexiones: 0 });
  }, LENTA);
});

describe("contraseña y verificación en dos pasos", () => {
  it("cambiar la contraseña no perdona los códigos fallidos", async () => {
    const p = await conTotp();
    const entrar = (contrasena: string, codigo: string) =>
      pedir("POST", "/api/sesion", { correo: p.correo, ahora: AHORA, cuerpo: { correo: p.correo, contrasena, codigo } });
    for (let i = 0; i < 4; i += 1) expect((await entrar(CONTRASENA_PRUEBA, "000000")).status).toBe(401);
    expect((await cambiar(p)).status).toBe(200);
    expect(sql(`SELECT intentos_fallidos FROM usuarios WHERE id = ${lit(p.id)}`)).toEqual([{ intentos_fallidos: 4 }]);
    await entrar(NUEVA, "000000");
    expect((await entrar(NUEVA, codigoTotp(p.secreto, AHORA))).status).toBe(423);
  }, LENTA);

  it("sin dos pasos, cambiarla sí reinicia los intentos", async () => {
    const [p] = await personas([{}]);
    expect((await cambiar(p, MALA)).status).toBe(422);
    expect((await cambiar(p)).status).toBe(200);
    expect(sql(`SELECT intentos_fallidos FROM usuarios WHERE id = ${lit(p.id)}`)).toEqual([{ intentos_fallidos: 0 }]);
  }, LENTA);

  it("un cambio con la contraseña anterior no pisa un restablecimiento que llegó antes", async () => {
    const [p] = await personas([{}]);
    await iniciarSesion(p.correo, undefined, undefined, AHORA);
    sembrarConexion(p.id);
    const r = await conOtroHash(p.id, () => cambiar(p));
    expect(r.status).toBe(401);
    expect(cuenta(p.id)).toEqual({ hash_contrasena: "de-otra-peticion", totp_activo: 0, sesiones: 2, conexiones: 1 });
    expect(sql(`SELECT id FROM auditoria WHERE usuario_id = ${lit(p.id)} AND accion = 'contrasena.cambio'`)).toEqual([]);
  }, LENTA);

  it("activar o desactivar los dos pasos tampoco vale con una contraseña que ya cambió", async () => {
    const [p] = await personas([{}]);
    const inicio = await como(p, "POST", "/api/yo/totp");
    const secreto = secretoDeUri((await inicio.json()).uri);
    const cuerpo = { codigo: codigoTotp(secreto, AHORA), contrasena: CONTRASENA_PRUEBA };
    const activar = await conOtroHash(p.id, () => como(p, "POST", "/api/yo/totp", cuerpo));
    expect(activar.status).toBe(409);
    expect(cuenta(p.id).totp_activo).toBe(0);

    const q = await conTotp();
    const quitar = await conOtroHash(q.id, () => como(q, "DELETE", "/api/yo/totp", { contrasena: CONTRASENA_PRUEBA }));
    expect(quitar.status).toBe(401);
    expect(cuenta(q.id).totp_activo).toBe(1);
  }, LENTA);

  it("activar los dos pasos cierra las demás sesiones y deja la propia", async () => {
    const [p] = await personas([{}]);
    const otra = await iniciarSesion(p.correo, undefined, undefined, AHORA);
    await activarTotp(p.correo, p.cookie, AHORA);
    expect((await pedir("GET", "/api/yo", { correo: p.correo, cookie: otra, ahora: AHORA })).status).toBe(401);
    expect((await como(p, "GET", "/api/yo")).status).toBe(200);
  }, LENTA);

  it("quien entraba sin código no obtiene sesión si los dos pasos se activan mientras tanto", async () => {
    const u = sembrarUsuario();
    const r = await conTrigger(
      "UPDATE OF intentos_fallidos ON usuarios",
      `NEW.id = ${lit(u.id)} AND OLD.intentos_fallidos = 1 AND NEW.intentos_fallidos = 0`,
      `UPDATE usuarios SET totp_activo = 1 WHERE id = ${lit(u.id)}`,
      () => pedir("POST", "/api/sesion", { correo: u.correo, cuerpo: { correo: u.correo, contrasena: CONTRASENA_PRUEBA } }),
    );
    expect(r.status).toBe(401);
    expect(cuenta(u.id)).toMatchObject({ hash_contrasena: HASH_PRUEBA, sesiones: 0 });
  }, LENTA);

  it("la administración quita sus propios dos pasos solo con contraseña y código", async () => {
    const admin = sembrarUsuario({ rol: "admin" });
    const cookie = await iniciarSesion(admin.correo, undefined, undefined, AHORA);
    const { secreto } = await activarTotp(admin.correo, cookie, AHORA);
    const quien = { ...admin, cookie };
    const quitar = (extra: Record<string, string>) =>
      como(quien, "POST", `/api/usuarios/${admin.id}/restablecer`, { que: "totp", ...extra });
    const codigo = codigoTotp(secreto, AHORA);
    const malos: [Record<string, string>, string][] = [
      [{}, "contrasena"],
      [{ contrasena: CONTRASENA_PRUEBA }, "codigo"],
      [{ contrasena: MALA, codigo }, "contrasena"],
      [{ contrasena: CONTRASENA_PRUEBA, codigo: codigoTotp(secreto, AHORA - 100 * PASO_TOTP_MS) }, "codigo"],
    ];
    for (const [extra, campo] of malos) {
      const r = await quitar(extra);
      expect(r.status, campo).toBe(422);
      expect((await errorDe(r)).campo).toBe(campo);
    }
    expect(cuenta(admin.id)).toMatchObject({ totp_activo: 1, sesiones: 1 });
    expect((await quitar({ contrasena: CONTRASENA_PRUEBA, codigo })).status).toBe(200);
    expect(cuenta(admin.id)).toMatchObject({ totp_activo: 0, sesiones: 0 });
  }, LENTA);
});

describe("notificaciones", () => {
  it("un alta en camino no queda guardada si la sesión se cerró", async () => {
    const [p] = await personas([{}]);
    const par = parCliente();
    const suscripcion = {
      endpoint: `https://fcm.googleapis.com/fcm/send/seguridad-${process.pid}-${Date.now()}`,
      keys: { p256dh: par.publicaB64url, auth: par.authB64url },
    };
    const r = await conTrigger(
      "INSERT ON preferencias_avisos", `NEW.usuario_id = ${lit(p.id)}`,
      `DELETE FROM sesiones WHERE usuario_id = ${lit(p.id)}`,
      () => como(p, "POST", "/api/yo/notificaciones/suscripcion", suscripcion),
    );
    expect(r.status).toBe(401);
    expect(sql(`SELECT id FROM suscripciones_push WHERE usuario_id = ${lit(p.id)}`)).toEqual([]);
  }, LENTA);
});
