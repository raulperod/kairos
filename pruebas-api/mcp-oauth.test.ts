// OAuth de `kairos-mcp` de punta a punta, con los dos Workers locales: registro dinámico,
// `/autorizar` → consentimiento en Kairos → `/autorizar/fin` → código → `/token`, y la
// revocación del grant que Kairos pide por su Service Binding `MCP`.
import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { como } from "./actividades";
import { BASE, MCP_INTERNO_PRUEBA, RECURSO_MCP, URL_MCP_PRUEBA } from "./base";
import { APAGAR_AVISOS, lit, sql, sqlVarias } from "./bd";
import { sembrarConexion } from "./mcp";
import {
  EMISOR,
  LENTA,
  REDIRECCION,
  type Tokens,
  conTotp,
  conectar,
  consultaDeAutorizacion,
  decidir,
  ipDePrueba,
  mcp,
  pedirAutorizacion,
  pkce,
  registrar,
  seguir,
  token,
} from "./mcp-oauth";
import { sembrarUsuarios } from "./semillas";

const AMBOS = "pendientes:leer pendientes:escribir";

describe("metadatos", () => {
  it("el recurso protegido publica exactamente https://mcp.example.com/mcp", async () => {
    const r = await mcp("/.well-known/oauth-protected-resource/mcp");
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
    expect(cuerpo.resource).toBe(RECURSO_MCP);
    expect(cuerpo.authorization_servers).toEqual([EMISOR]);
    // Los dos: los clientes MCP piden lo anunciado y el usuario puede negar la escritura al aceptar.
    expect(cuerpo.scopes_supported).toEqual(["pendientes:leer", "pendientes:escribir"]);
  });

  it("el servidor de autorización anuncia sus rutas, scopes, S256 y los Client ID Metadata Documents", async () => {
    const r = await mcp("/.well-known/oauth-authorization-server");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      issuer: EMISOR,
      authorization_endpoint: `${EMISOR}/autorizar`,
      token_endpoint: `${EMISOR}/token`,
      registration_endpoint: `${EMISOR}/registro`,
      scopes_supported: ["pendientes:leer", "pendientes:escribir"],
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
    });
  });
});

describe("GET /autorizar", () => {
  it("con PKCE → solicitud en D1 (vence a los 10 min) y 302 a /conectar de Kairos", async () => {
    const clienteId = await registrar("Mi IA");
    const id = await pedirAutorizacion(clienteId, pkce());
    const [fila] = sql(
      `SELECT cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, estado, peticion, creada_en, expira_en
       FROM solicitudes_mcp WHERE id = ${lit(id)}`,
    );
    expect(fila).toMatchObject({
      cliente_id: clienteId,
      cliente_nombre: "Mi IA",
      redirect_uri: REDIRECCION,
      scopes_pedidos: AMBOS,
      estado: "pendiente",
    });
    const creada = Date.parse(String(fila.creada_en));
    expect(Date.parse(String(fila.expira_en)) - creada).toBe(10 * 60_000);
    expect(Math.abs(creada - Date.now())).toBeLessThan(60_000);
    expect(JSON.parse(String(fila.peticion))).toMatchObject({
      clientId: clienteId, redirectUri: REDIRECCION, state: "estado-de-la-ia", codeChallengeMethod: "S256",
    });
  });

  it("el nombre de la app se guarda recortado; un registro enorme → 413", async () => {
    const solicitud = await pedirAutorizacion(await registrar("N".repeat(5_000)), pkce());
    const [fila] = sql(`SELECT length(cliente_nombre) AS largo FROM solicitudes_mcp WHERE id = ${lit(solicitud)}`);
    expect(fila).toEqual({ largo: 80 });
    const r = await mcp("/registro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "N".repeat(20_000), redirect_uris: [REDIRECCION] }),
    });
    expect(r.status).toBe(413);
  }, LENTA);

  it("con demasiadas solicitudes vigentes → 503 (las vencidas no cuentan) sin guardar otra; una muy larga → 400", async () => {
    const clienteId = await registrar();
    const pedirCon = (extra: Record<string, string> = {}) =>
      mcp(`/autorizar?${consultaDeAutorizacion(clienteId, { code_challenge: pkce().reto, code_challenge_method: "S256", ...extra })}`);
    expect((await pedirCon({ state: "s".repeat(9_000) })).status).toBe(400);
    sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
         INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, peticion, creada_en, expira_en)
         SELECT 'lleno-' || i, 'x', 'x', 'x', 'x', '{}', '2026-11-10T19:00:00Z', '2026-11-10T19:10:00Z' FROM n`);
    try {
      expect((await pedirCon()).status).toBe(302);
      sql("UPDATE solicitudes_mcp SET expira_en = '2099-01-01T00:00:00Z' WHERE id LIKE 'lleno-%'");
      expect((await pedirCon()).status).toBe(503);
    } finally {
      sql("DELETE FROM solicitudes_mcp WHERE id LIKE 'lleno-%'");
    }
    expect((await pedirCon()).status).toBe(302);
    expect(sql(`SELECT count(*) AS n FROM solicitudes_mcp WHERE cliente_id = ${lit(clienteId)}`)).toEqual([{ n: 2 }]);
  }, LENTA);

  it("sin PKCE → rechazada con invalid_request y sin solicitud", async () => {
    const clienteId = await registrar();
    const r = await mcp(`/autorizar?${consultaDeAutorizacion(clienteId)}`);
    expect(r.status).toBe(302);
    const destino = new URL(r.headers.get("location") ?? "");
    expect(`${destino.origin}${destino.pathname}`).toBe(REDIRECCION);
    expect(destino.searchParams.get("error")).toBe("invalid_request");
    expect(destino.searchParams.get("state")).toBe("estado-de-la-ia");
    expect(sql(`SELECT id FROM solicitudes_mcp WHERE cliente_id = ${lit(clienteId)}`)).toEqual([]);
  });

  it("un cliente confidencial sin PKCE también se rechaza (invalid_request) y no deja solicitud", async () => {
    const r = await mcp("/registro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "IA confidencial",
        redirect_uris: [REDIRECCION],
        token_endpoint_auth_method: "client_secret_basic",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    });
    expect(r.status).toBe(201);
    const cliente = (await r.json()) as { client_id: string; client_secret?: string; token_endpoint_auth_method?: string };
    // Es confidencial de verdad: el proveedor le entregó su secreto.
    expect(cliente.client_secret).toBeTruthy();
    const sinPkce = await mcp(`/autorizar?${consultaDeAutorizacion(cliente.client_id)}`);
    expect(sinPkce.status).toBe(302);
    const destino = new URL(sinPkce.headers.get("location") ?? "");
    expect(`${destino.origin}${destino.pathname}`).toBe(REDIRECCION);
    expect(destino.searchParams.get("error")).toBe("invalid_request");
    expect(sql(`SELECT id FROM solicitudes_mcp WHERE cliente_id = ${lit(cliente.client_id)}`)).toEqual([]);
  });

  it("con otro recurso (resource) que no es el de este servidor → no hay solicitud ni redirección con código", async () => {
    const clienteId = await registrar();
    const p = pkce();
    const r = await mcp(
      `/autorizar?${consultaDeAutorizacion(clienteId, {
        resource: "https://otro.example/mcp", code_challenge: p.reto, code_challenge_method: "S256",
      })}`,
    );
    // El proveedor lo rechaza (invalid_target) antes de guardar nada.
    expect([302, 400]).toContain(r.status);
    const destino = r.headers.get("location");
    if (destino) expect(new URL(destino).searchParams.get("error")).toBe("invalid_target");
    expect(sql(`SELECT id FROM solicitudes_mcp WHERE cliente_id = ${lit(clienteId)}`)).toEqual([]);
  });

  it("con una redirect_uri no registrada → página de error 400, sin redirigir", async () => {
    const clienteId = await registrar();
    const p = pkce();
    const r = await mcp(
      `/autorizar?${consultaDeAutorizacion(clienteId, {
        redirect_uri: "https://claude.ai.example/callback", code_challenge: p.reto, code_challenge_method: "S256",
      })}`,
    );
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("content-type")).toContain("text/html");
  });
});

describe("GET /autorizar/fin", () => {
  it("aceptar → código para la IA, grant en la conexión y tokens con el verificador", async () => {
    const p = await conTotp();
    const { clienteId, solicitud, destino, codigo, tokens } = await conectar(p);
    expect(destino.searchParams.get("state")).toBe("estado-de-la-ia");
    expect(destino.searchParams.get("iss")).toBe(EMISOR);
    const [conexion] = sql(
      `SELECT id, usuario_id, scopes, grant_id FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`,
    );
    expect(conexion).toMatchObject({ usuario_id: p.id, scopes: AMBOS });
    // El código es `usuario:grant:secreto`: el grant guardado es el de este código.
    expect(codigo.split(":").slice(0, 2)).toEqual([String(p.id), conexion.grant_id]);
    expect(sql(`SELECT usada_en FROM solicitudes_mcp WHERE id = ${lit(solicitud)}`)[0].usada_en).toBeTruthy();
    expect(tokens).toMatchObject({ token_type: "bearer", expires_in: 3600, scope: AMBOS });
    expect(tokens.access_token).toBeTruthy();
    expect(tokens.refresh_token).toBeTruthy();
  }, LENTA);

  it("reutilizar el ticket → 400 sin redirigir", async () => {
    const p = await conTotp();
    const { redirigirA } = await conectar(p);
    const r = await seguir(redirigirA);
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
  }, LENTA);

  it("ticket ajeno, solicitud desconocida o vencida → 400 sin redirigir", async () => {
    const p = await conTotp();
    const clienteId = await registrar();
    const solicitud = await pedirAutorizacion(clienteId, pkce());
    const redirigirA = await decidir(p, solicitud, true);
    const url = new URL(redirigirA);
    const ticket = url.searchParams.get("ticket") ?? "";
    const otroTicket = `${URL_MCP_PRUEBA}/autorizar/fin?solicitud=${solicitud}&ticket=${randomBytes(32).toString("base64url")}`;
    const otraSolicitud = `${URL_MCP_PRUEBA}/autorizar/fin?solicitud=${randomUUID()}&ticket=${ticket}`;
    for (const destino of [otroTicket, otraSolicitud, `${URL_MCP_PRUEBA}/autorizar/fin`]) {
      const r = await seguir(destino);
      expect(r.status, destino).toBe(400);
      expect(r.headers.get("location")).toBeNull();
    }
    sql(`UPDATE solicitudes_mcp SET expira_en = '2026-01-01T00:00:00Z' WHERE id = ${lit(solicitud)}`);
    const vencida = await seguir(redirigirA);
    expect(vencida.status).toBe(400);
    expect(sql(`SELECT usada_en FROM solicitudes_mcp WHERE id = ${lit(solicitud)}`)[0].usada_en).toBeNull();
  }, LENTA);

  it("«Solo lectura» → la respuesta de /token concede solo pendientes:leer", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p, true);
    expect(tokens.scope).toBe("pendientes:leer");
    expect(sql(`SELECT scopes FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`)).toEqual([
      { scopes: "pendientes:leer" },
    ]);
  }, LENTA);

  it("el ticket de una solicitud rechazada tampoco sirve dos veces", async () => {
    const p = await conTotp();
    const clienteId = await registrar();
    const solicitud = await pedirAutorizacion(clienteId, pkce());
    const redirigirA = await decidir(p, solicitud, false);
    expect((await seguir(redirigirA)).status).toBe(302);
    const otraVez = await seguir(redirigirA);
    expect(otraVez.status).toBe(400);
    expect(otraVez.headers.get("location")).toBeNull();
  }, LENTA);

  it("rechazar → 302 a la IA con error=access_denied y su state, sin conexión", async () => {
    const p = await conTotp();
    const clienteId = await registrar();
    const solicitud = await pedirAutorizacion(clienteId, pkce());
    const r = await seguir(await decidir(p, solicitud, false));
    expect(r.status).toBe(302);
    const destino = new URL(r.headers.get("location") ?? "");
    expect(`${destino.origin}${destino.pathname}`).toBe(REDIRECCION);
    expect(destino.searchParams.get("error")).toBe("access_denied");
    expect(destino.searchParams.get("state")).toBe("estado-de-la-ia");
    expect(destino.searchParams.has("code")).toBe(false);
    expect(sql(`SELECT id FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`)).toEqual([]);
  }, LENTA);
});

describe("tokens y revocación", () => {
  it("/token no emite un token para otro recurso (audiencia): invalid_target", async () => {
    const clienteId = await registrar();
    const p = pkce();
    const quien = await conTotp();
    const solicitud = await pedirAutorizacion(clienteId, p);
    const fin = await seguir(await decidir(quien, solicitud, true));
    const codigo = new URL(fin.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const r = await token({
      grant_type: "authorization_code",
      code: codigo,
      redirect_uri: REDIRECCION,
      client_id: clienteId,
      code_verifier: p.verificador,
      resource: "https://otro.example/mcp",
    });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("invalid_target");
  }, LENTA);

  it("el refresh rota y entrega un token nuevo", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p);
    const r = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clienteId });
    expect(r.status).toBe(200);
    const nuevos = (await r.json()) as Tokens;
    expect(nuevos.refresh_token).not.toBe(tokens.refresh_token);
    expect(nuevos.access_token).not.toBe(tokens.access_token);
  }, LENTA);

  it("POST /interno/revocar: sin el secreto → 404; con él → 204 y el grant deja de servir", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p);
    const [{ grant_id }] = sql(`SELECT grant_id FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`);
    const cuerpo = JSON.stringify({ grant_id, usuario_id: p.id });
    for (const secreto of [null, "otro-secreto"]) {
      const encabezados: Record<string, string> = { "Content-Type": "application/json" };
      if (secreto) encabezados["X-Kairos-Interno"] = secreto;
      const r = await mcp("/interno/revocar", { method: "POST", headers: encabezados, body: cuerpo });
      expect(r.status, String(secreto)).toBe(404);
    }
    const r = await mcp("/interno/revocar", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kairos-Interno": MCP_INTERNO_PRUEBA },
      body: cuerpo,
    });
    expect(r.status).toBe(204);
    const refresco = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clienteId });
    expect(refresco.status).toBe(400);
    expect(((await refresco.json()) as { error: string }).error).toBe("invalid_grant");
  }, LENTA);

  it("revocar la conexión en Kairos borra el grant por el Service Binding", async () => {
    const p = await conTotp();
    const { clienteId, tokens } = await conectar(p);
    const [{ id }] = sql(`SELECT id FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`);
    const r = await como(p, "POST", `/api/conexiones/${id}/revocar`);
    expect(r.status).toBe(204);
    const refresco = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clienteId });
    expect(refresco.status).toBe(400);
  }, LENTA);
});

describe("límites por IP de las rutas públicas", () => {
  it("21 /autorizar desde la misma IP → la 21.ª responde 429 con Retry-After sin guardar solicitud; otra IP sigue", async () => {
    const clienteId = await registrar();
    const ip = ipDePrueba();
    const ruta = `/autorizar?${consultaDeAutorizacion(clienteId, { code_challenge: pkce().reto, code_challenge_method: "S256" })}`;
    for (let i = 0; i < 20; i++) {
      const r = await mcp(ruta, { headers: { "CF-Connecting-IP": ip } });
      expect(r.status, `intento ${i + 1}`).toBe(302);
    }
    const antes = Number(sql(`SELECT count(*) AS n FROM solicitudes_mcp WHERE cliente_id = ${lit(clienteId)}`)[0].n);
    const r = await mcp(ruta, { headers: { "CF-Connecting-IP": ip } });
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(r.headers.get("Location")).toBeNull();
    expect(r.headers.get("Content-Type")).toMatch(/^text\/html/);
    expect(Number(sql(`SELECT count(*) AS n FROM solicitudes_mcp WHERE cliente_id = ${lit(clienteId)}`)[0].n)).toBe(antes);
    expect((await mcp(ruta)).status).toBe(302);
  }, LENTA);

  it("31 /token desde la misma IP → la 31.ª responde 429 JSON slow_down", async () => {
    const ip = ipDePrueba();
    const cuerpo = new URLSearchParams({ grant_type: "authorization_code", code: "x:y:z", client_id: "nadie" }).toString();
    const pedir = () =>
      mcp("/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip },
        body: cuerpo,
      });
    for (let i = 0; i < 30; i++) {
      const r = await pedir();
      expect(r.status, `intento ${i + 1}`).not.toBe(429);
    }
    const r = await pedir();
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("60");
    expect(((await r.json()) as { error: string }).error).toBe("slow_down");
  }, LENTA);
});

describe("Cron Trigger de Kairos", () => {
  // El cron hace además una pasada de avisos: con todo apagado no depende de lo que hayan dejado
  // en la base los demás archivos.
  beforeEach(() => {
    sql(APAGAR_AVISOS);
  });

  it("borra las solicitudes vencidas hace más de una hora y deja las demás", async () => {
    const prefijo = `poda-${randomUUID()}`;
    const filas: Array<[string, string]> = [
      ["vieja", "2026-11-10T10:59:59Z"], // venció hace una hora y un segundo → se borra
      ["limite", "2026-11-10T11:00:00Z"], // venció hace justo una hora → se queda
      ["reciente", "2026-11-10T11:30:00Z"], // venció hace media hora → se queda
      ["vigente", "2026-11-10T12:05:00Z"],
    ];
    sql(
      filas
        .map(
          ([nombre, expira]) =>
            `INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, peticion, creada_en, expira_en)
             VALUES (${lit(`${prefijo}-${nombre}`)}, 'poda', 'Poda', ${lit(REDIRECCION)}, 'pendientes:leer', '{}', '2026-11-01T00:00:00Z', ${lit(expira)})`,
        )
        .join(";"),
    );
    // El Cron Trigger con «ahora» = 2026-11-10T12:00:00Z (`wrangler dev` lo expone en local).
    const r = await fetch(`${BASE}/cdn-cgi/local/scheduled?time=${Date.parse("2026-11-10T12:00:00Z")}`);
    expect(r.status).toBe(200);
    const quedan = sql(`SELECT id FROM solicitudes_mcp WHERE id LIKE ${lit(`${prefijo}-%`)} ORDER BY id`).map((f) => f.id);
    expect(quedan).toEqual([`${prefijo}-limite`, `${prefijo}-reciente`, `${prefijo}-vigente`]);
  });

  it("borra los accesos de hace más de 90 días y los contadores de antes de anteayer (UTC)", async () => {
    const [u] = sembrarUsuarios([{}]);
    const c = sembrarConexion(u.id);
    const accesos: Array<[string, string]> = [
      ["vieja", "2026-08-12T11:59:59Z"], // 90 días y un segundo antes → se borra
      ["limite", "2026-08-12T12:00:00Z"], // justo 90 días → se queda
      ["reciente", "2026-11-10T11:00:00Z"],
    ];
    const dias = ["2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10"];
    sql(
      [
        ...accesos.map(
          ([herramienta, creado]) =>
            `INSERT INTO accesos_mcp (usuario_id, conexion_id, herramienta, resultado, creado_en)
             VALUES (${lit(u.id)}, ${lit(c)}, ${lit(herramienta)}, 'ok', ${lit(creado)})`,
        ),
        ...dias.map(
          (dia) =>
            `INSERT INTO limites_mcp (usuario_id, conexion_id, tipo, dia, cuenta)
             VALUES (${lit(u.id)}, ${lit(c)}, 'lectura', ${lit(dia)}, 1)`,
        ),
      ].join(";"),
    );
    // «Ahora» = 2026-11-10T12:00:00Z: se quedan los contadores del 8, el 9 y el 10.
    const r = await fetch(`${BASE}/cdn-cgi/local/scheduled?time=${Date.parse("2026-11-10T12:00:00Z")}`);
    expect(r.status).toBe(200);
    const [quedanAccesos, quedanDias] = sqlVarias(
      `SELECT herramienta FROM accesos_mcp WHERE conexion_id = ${lit(c)} ORDER BY id;
       SELECT dia FROM limites_mcp WHERE conexion_id = ${lit(c)} ORDER BY dia`,
    );
    expect(quedanAccesos.map((f) => f.herramienta)).toEqual(["limite", "reciente"]);
    expect(quedanDias.map((f) => f.dia)).toEqual(["2026-11-08", "2026-11-09", "2026-11-10"]);
  });
});
