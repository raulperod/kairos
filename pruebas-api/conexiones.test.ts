// Conexiones del MCP en Kairos: consentimiento (`/api/conexiones/solicitudes/:id`), lista y
// revocación de las apps conectadas. "Hoy" es el martes 2026-11-10 (`AHORA`, 19:00 UTC). Las
// solicitudes y los grants de aquí son sembrados: `kairos-mcp` (que el globalSetup también
// levanta) solo recibe el aviso de borrar un grant que no tiene. El flujo OAuth completo está en
// `mcp-oauth.test.ts`.
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AHORA, como, errorDe, personas } from "./actividades";
import { URL_MCP_PRUEBA } from "./base";
import { lit, sql } from "./bd";
import {
  CONTRASENA_PRUEBA,
  PASO_TOTP_MS,
  type SesionSembrada,
  activarTotp,
  codigoTotp,
  iniciarSesion,
  instante,
} from "./semillas";

const LENTA = 60_000;
const LEER = "pendientes:leer";
const AMBOS = "pendientes:leer pendientes:escribir";
const REDIRECCION = "https://claude.ai/api/mcp/auth_callback";

interface ConTotp extends SesionSembrada {
  /** Secreto TOTP en base32. */
  secreto: string;
}

/** Miembro con sesión en `AHORA` y TOTP activo. */
async function conTotp(): Promise<ConTotp> {
  const [p] = await personas([{}]);
  const { secreto } = await activarTotp(p.correo, p.cookie, AHORA);
  return { ...p, secreto };
}

interface OpcionesSolicitud {
  clienteId?: string;
  scopes?: string;
  /** Milisegundos desde `AHORA` hasta que vence (negativo: ya vencida). */
  vence?: number;
}

interface SolicitudSembrada {
  id: string;
  clienteId: string;
  expiraEn: string;
}

/** Crea una solicitud pendiente como la dejaría `kairos-mcp`. */
function sembrarSolicitud(o: OpcionesSolicitud = {}): SolicitudSembrada {
  const id = randomUUID();
  const clienteId = o.clienteId ?? `cliente-${randomUUID()}`;
  const expiraEn = instante(AHORA + (o.vence ?? 10 * 60_000));
  sql(
    `INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos,
                                  peticion, creada_en, expira_en)
     VALUES (${lit(id)}, ${lit(clienteId)}, 'Claude', ${lit(REDIRECCION)}, ${lit(o.scopes ?? AMBOS)},
             '{}', ${lit(instante(AHORA - 60_000))}, ${lit(expiraEn)})`,
  );
  return { id, clienteId, expiraEn };
}

function solicitudEnBd(id: string) {
  return sql(
    `SELECT estado, usuario_id, scopes_concedidos, ticket_hash, conexion_id
     FROM solicitudes_mcp WHERE id = ${lit(id)}`,
  )[0];
}

function conexionesDe(clienteId: string) {
  return sql(
    `SELECT id, usuario_id, scopes, revocada_en, cliente_nombre, redirect_uri
     FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)} ORDER BY id`,
  );
}

function decidir(quien: SesionSembrada, id: string, cuerpo: unknown): Promise<Response> {
  return como(quien, "POST", `/api/conexiones/solicitudes/${encodeURIComponent(id)}`, cuerpo);
}

function aceptar(quien: ConTotp, id: string, extra: Record<string, unknown> = {}): Promise<Response> {
  return decidir(quien, id, { decision: "aceptar", codigo: codigoTotp(quien.secreto, AHORA), ...extra });
}

const SHA256 = (texto: string) => createHash("sha256").update(texto).digest("hex");

/** Ticket de `redirigir_a`, tras comprobar su forma exacta. */
function ticketDe(redirigirA: string, solicitud: string): string {
  const prefijo = `${URL_MCP_PRUEBA}/autorizar/fin?solicitud=${solicitud}&ticket=`;
  expect(redirigirA.startsWith(prefijo), redirigirA).toBe(true);
  const ticket = redirigirA.slice(prefijo.length);
  expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return ticket;
}

/** Siembra una conexión vigente del usuario, con `grant_id` (para el aviso a `kairos-mcp`). */
function sembrarConexion(usuarioId: number, clienteId = `cliente-${randomUUID()}`): number {
  return Number(
    sql(
      `INSERT INTO conexiones_mcp (usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes,
                                   grant_id, autorizada_en)
       VALUES (${lit(usuarioId)}, ${lit(clienteId)}, 'App sembrada', ${lit(REDIRECCION)},
               ${lit(AMBOS)}, ${lit(`grant-${randomUUID()}`)}, '2026-11-01T12:00:00Z')
       RETURNING id`,
    )[0].id,
  );
}

describe("GET /api/conexiones/solicitudes/:id", () => {
  it("vigente → sus datos exactos; vencida o inexistente → 404", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const r = await como(p, "GET", `/api/conexiones/solicitudes/${s.id}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      cliente_nombre: "Claude",
      redirect_uri: REDIRECCION,
      scopes_pedidos: ["pendientes:leer", "pendientes:escribir"],
      expira_en: s.expiraEn,
    });
    const vencida = sembrarSolicitud({ vence: -1000 });
    for (const id of [vencida.id, "no-existe"]) {
      const r2 = await como(p, "GET", `/api/conexiones/solicitudes/${id}`);
      expect(r2.status, id).toBe(404);
      expect((await errorDe(r2)).codigo).toBe("no_encontrado");
    }
  }, LENTA);
});

describe("POST /api/conexiones/solicitudes/:id", () => {
  it("aceptar sin código, con código malo o sin TOTP activo → 422 en codigo y sigue pendiente", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const bueno = codigoTotp(p.secreto, AHORA);
    const malo = bueno === "000000" ? "111111" : "000000";
    for (const cuerpo of [{ decision: "aceptar" }, { decision: "aceptar", codigo: "" }, { decision: "aceptar", codigo: malo }]) {
      const r = await decidir(p, s.id, cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(422);
      expect((await errorDe(r)).campo).toBe("codigo");
    }
    expect(solicitudEnBd(s.id)).toMatchObject({ estado: "pendiente", usuario_id: null, ticket_hash: null });
    expect(conexionesDe(s.clienteId)).toEqual([]);

    const [sinTotp] = await personas([{}]);
    const r = await decidir(sinTotp, s.id, { decision: "aceptar", codigo: bueno });
    expect(r.status).toBe(422);
    expect((await errorDe(r)).campo).toBe("codigo");
    expect(solicitudEnBd(s.id).estado).toBe("pendiente");
  }, LENTA);

  it("el código con el que se entró no sirve para aceptar: 422 en codigo, cuenta y sigue pendiente", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const codigo = codigoTotp(p.secreto, AHORA);
    await iniciarSesion(p.correo, CONTRASENA_PRUEBA, codigo, AHORA);
    const r = await decidir(p, s.id, { decision: "aceptar", codigo });
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toMatchObject({ campo: "codigo", mensaje: "El código no es correcto" });
    expect(sql(`SELECT intentos_fallidos FROM usuarios WHERE id = ${lit(p.id)}`)[0].intentos_fallidos).toBe(1);
    expect(solicitudEnBd(s.id)).toMatchObject({ estado: "pendiente", ticket_hash: null });
    expect(conexionesDe(s.clienteId)).toEqual([]);
    // El del paso siguiente sí vale.
    const siguiente = await decidir(p, s.id, { decision: "aceptar", codigo: codigoTotp(p.secreto, AHORA + PASO_TOTP_MS) });
    expect(siguiente.status).toBe(200);
  }, LENTA);

  it("decisión desconocida → 422 en decision", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const r = await decidir(p, s.id, { decision: "quizas" });
    expect(r.status).toBe(422);
    expect((await errorDe(r)).campo).toBe("decision");
    expect(solicitudEnBd(s.id).estado).toBe("pendiente");
  }, LENTA);

  it("aceptar → conexión con lo pedido, ticket cuyo hash queda guardado y solicitud aprobada", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const r = await aceptar(p, s.id);
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(Object.keys(cuerpo)).toEqual(["redirigir_a"]);
    const ticket = ticketDe(cuerpo.redirigir_a, s.id);
    const [conexion] = conexionesDe(s.clienteId);
    expect(conexion).toMatchObject({
      usuario_id: p.id, scopes: AMBOS, revocada_en: null, cliente_nombre: "Claude", redirect_uri: REDIRECCION,
    });
    expect(solicitudEnBd(s.id)).toEqual({
      estado: "aprobada", usuario_id: p.id, scopes_concedidos: AMBOS, ticket_hash: SHA256(ticket), conexion_id: conexion.id,
    });
  }, LENTA);

  it("aceptar con «solo lectura» → conexión con pendientes:leer únicamente", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const r = await aceptar(p, s.id, { solo_lectura: true });
    expect(r.status).toBe(200);
    expect(conexionesDe(s.clienteId).map((c) => c.scopes)).toEqual([LEER]);
    expect(solicitudEnBd(s.id).scopes_concedidos).toBe(LEER);
  }, LENTA);

  it("una app que solo pidió leer recibe solo lectura aunque no marque «solo lectura»", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud({ scopes: LEER });
    expect((await aceptar(p, s.id, { solo_lectura: false })).status).toBe(200);
    expect(conexionesDe(s.clienteId).map((c) => c.scopes)).toEqual([LEER]);
  }, LENTA);

  it("rechazar → solicitud rechazada con su ticket y ninguna conexión", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud();
    const r = await decidir(p, s.id, { decision: "rechazar" });
    expect(r.status).toBe(200);
    const ticket = ticketDe((await r.json()).redirigir_a, s.id);
    expect(solicitudEnBd(s.id)).toEqual({
      estado: "rechazada", usuario_id: p.id, scopes_concedidos: null, ticket_hash: SHA256(ticket), conexion_id: null,
    });
    expect(conexionesDe(s.clienteId)).toEqual([]);
  }, LENTA);

  it("decidir dos veces la misma solicitud → la segunda 404 (y ya no se puede ver)", async () => {
    const p = await conTotp();
    for (const primera of ["aceptar", "rechazar"]) {
      const s = sembrarSolicitud();
      const r1 = primera === "aceptar" ? await aceptar(p, s.id) : await decidir(p, s.id, { decision: "rechazar" });
      expect(r1.status, primera).toBe(200);
      const hash = solicitudEnBd(s.id).ticket_hash;
      for (const segunda of [() => aceptar(p, s.id), () => decidir(p, s.id, { decision: "rechazar" })]) {
        expect((await segunda()).status, primera).toBe(404);
      }
      expect(solicitudEnBd(s.id).ticket_hash, primera).toBe(hash);
      expect(conexionesDe(s.clienteId).length, primera).toBe(primera === "aceptar" ? 1 : 0);
      expect((await como(p, "GET", `/api/conexiones/solicitudes/${s.id}`)).status).toBe(404);
    }
  }, LENTA);

  it("aceptar o rechazar una solicitud vencida → 404 sin conexión", async () => {
    const p = await conTotp();
    const s = sembrarSolicitud({ vence: -1000 });
    expect((await aceptar(p, s.id)).status).toBe(404);
    expect((await decidir(p, s.id, { decision: "rechazar" })).status).toBe(404);
    expect(solicitudEnBd(s.id).estado).toBe("pendiente");
    expect(conexionesDe(s.clienteId)).toEqual([]);
  }, LENTA);

  it("volver a autorizar el mismo cliente revoca la conexión anterior y deja una sola vigente", async () => {
    const p = await conTotp();
    const clienteId = `cliente-${randomUUID()}`;
    // La anterior tiene `grant_id`: avisar a `kairos-mcp` falla en las pruebas y no importa.
    const anterior = sembrarConexion(p.id, clienteId);
    const s = sembrarSolicitud({ clienteId });
    expect((await aceptar(p, s.id)).status).toBe(200);
    const filas = conexionesDe(clienteId);
    expect(filas.map((c) => [c.id === anterior, c.revocada_en === null])).toEqual([[true, false], [false, true]]);
    const lista = await (await como(p, "GET", "/api/conexiones")).json();
    expect(lista.map((c: { id: number }) => c.id)).toEqual([filas[1].id]);
  }, LENTA);
});

describe("decisiones simultáneas sobre la misma solicitud", () => {
  it("aceptar y rechazar a la vez: la que pierde responde 404 sin tocar nada y queda una sola conexión viva", async () => {
    const p = await conTotp();
    const clienteId = `cliente-${randomUUID()}`;
    let vigente = sembrarConexion(p.id, clienteId);
    // Varias rondas (cada una con su propio instante y código): en cada una gana una de las dos.
    for (let i = 1; i <= 4; i++) {
      const ahora = AHORA + i * 60_000;
      const s = sembrarSolicitud({ clienteId });
      const ruta = `/api/conexiones/solicitudes/${s.id}`;
      const [aceptada, rechazada] = await Promise.all([
        como(p, "POST", ruta, { decision: "aceptar", codigo: codigoTotp(p.secreto, ahora) }, ahora),
        como(p, "POST", ruta, { decision: "rechazar" }, ahora),
      ]);
      const estados = `ronda ${i}: ${aceptada.status}/${rechazada.status}`;
      const vivas = conexionesDe(clienteId).filter((c) => c.revocada_en === null);
      expect(vivas, estados).toHaveLength(1);
      if (aceptada.status === 200) {
        // Ganó aceptar: la nueva reemplaza a la anterior y la solicitud apunta a ella.
        expect(rechazada.status, estados).toBe(404);
        expect(vivas[0].id, estados).not.toBe(vigente);
        expect(solicitudEnBd(s.id), estados).toMatchObject({ estado: "aprobada", conexion_id: vivas[0].id });
        vigente = Number(vivas[0].id);
      } else {
        // Ganó rechazar: la aceptación perdedora no revocó la conexión que seguía viva.
        expect([aceptada.status, rechazada.status], estados).toEqual([404, 200]);
        expect(vivas[0].id, estados).toBe(vigente);
        expect(solicitudEnBd(s.id), estados).toMatchObject({ estado: "rechazada", conexion_id: null });
      }
    }
  }, 120_000);
});

describe("GET /api/conexiones y POST /api/conexiones/:id/revocar", () => {
  it("lista solo las vigentes del usuario; revocar ajena → 404; la propia → 204 y desaparece", async () => {
    const p = await conTotp();
    const [otra] = await personas([{}]);
    const s = sembrarSolicitud({ scopes: LEER });
    expect((await aceptar(p, s.id)).status).toBe(200);
    const [nueva] = conexionesDe(s.clienteId);
    const sembrada = sembrarConexion(p.id);
    const deOtra = sembrarConexion(otra.id);
    sql(`UPDATE conexiones_mcp SET ultimo_uso_en = '2026-11-10T18:00:00Z' WHERE id = ${lit(sembrada)}`);

    const r = await como(p, "GET", "/api/conexiones");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual([
      {
        id: nueva.id, cliente_nombre: "Claude", scopes: [LEER],
        autorizada_en: instante(AHORA), ultimo_uso_en: null,
      },
      {
        id: sembrada, cliente_nombre: "App sembrada", scopes: ["pendientes:leer", "pendientes:escribir"],
        autorizada_en: "2026-11-01T12:00:00Z", ultimo_uso_en: "2026-11-10T18:00:00Z",
      },
    ]);

    for (const id of [deOtra, 999_999_999, "abc"]) {
      const ajena = await como(p, "POST", `/api/conexiones/${id}/revocar`);
      expect(ajena.status, String(id)).toBe(404);
    }
    expect(sql(`SELECT revocada_en FROM conexiones_mcp WHERE id = ${lit(deOtra)}`)[0].revocada_en).toBeNull();

    // Con `grant_id`: el aviso a `kairos-mcp` falla en las pruebas y la revocación sigue valiendo.
    const propia = await como(p, "POST", `/api/conexiones/${sembrada}/revocar`);
    expect(propia.status).toBe(204);
    expect(await propia.text()).toBe("");
    expect(sql(`SELECT revocada_en FROM conexiones_mcp WHERE id = ${lit(sembrada)}`)[0].revocada_en).toBe(instante(AHORA));
    const despues = await (await como(p, "GET", "/api/conexiones")).json();
    expect(despues.map((c: { id: number }) => c.id)).toEqual([nueva.id]);
    // Ya revocada: 404.
    expect((await como(p, "POST", `/api/conexiones/${sembrada}/revocar`)).status).toBe(404);
  }, LENTA);
});

describe("bitácora de las conexiones", () => {
  it("mcp.autorizar y mcp.revocar salen con grupo=conexiones", async () => {
    const [admin] = await personas([{ rol: "admin" }]);
    const p = await conTotp();
    const s = sembrarSolicitud({ scopes: AMBOS });
    expect((await aceptar(p, s.id, { solo_lectura: true })).status).toBe(200);
    const [conexion] = conexionesDe(s.clienteId);
    expect((await como(p, "POST", `/api/conexiones/${conexion.id}/revocar`)).status).toBe(204);

    const r = await como(admin, "GET", `/api/auditoria?desde=2026-11-10&hasta=2026-11-10&usuario=${p.id}&grupo=conexiones`);
    expect(r.status).toBe(200);
    const entradas = (await r.json()).entradas as Array<{ accion: string; entidad_id: number; detalle: unknown }>;
    expect(entradas.map((e) => [e.accion, e.entidad_id, e.detalle])).toEqual([
      ["mcp.revocar", conexion.id, { conexion_id: conexion.id, cliente_nombre: "Claude" }],
      ["mcp.autorizar", conexion.id, { conexion_id: conexion.id, cliente_nombre: "Claude", scopes: [LEER] }],
    ]);
  }, LENTA);
});
