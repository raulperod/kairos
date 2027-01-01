// Funciones puras de la autorización de `kairos-mcp`.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  finalizar,
  grantIdDelCodigo,
  hashTicket,
  instante,
  redireccionDeRechazo,
  recortar,
  scopesPedidos,
  urlDeConsentimiento,
} from "./autorizacion";
import type { Env } from "./tipos";

describe("hashTicket", () => {
  it("es el SHA-256 en hexadecimal minúsculo del texto del ticket", async () => {
    // SHA-256 de "abc" (FIPS 180-2), el mismo vector que usa Kairos en Rust.
    expect(await hashTicket("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    const ticket = "q1w2e3r4t5y6u7i8o9p0-_ASDFGHJKLZXCVBNMqwertyu";
    expect(await hashTicket(ticket)).toBe(createHash("sha256").update(ticket).digest("hex"));
  });
});

describe("urlDeConsentimiento", () => {
  it("lleva a /conectar de Kairos con el id de la solicitud", () => {
    expect(urlDeConsentimiento("https://kairos.example.com", "abc_-9")).toBe(
      "https://kairos.example.com/conectar?solicitud=abc_-9",
    );
  });

  it("no duplica la barra final y codifica lo raro del id", () => {
    expect(urlDeConsentimiento("http://127.0.0.1:8799/", "a&b=c d")).toBe(
      "http://127.0.0.1:8799/conectar?solicitud=a%26b%3Dc%20d",
    );
  });
});

describe("redireccionDeRechazo", () => {
  it("agrega error=access_denied y conserva el state", () => {
    const url = new URL(redireccionDeRechazo("https://claude.ai/api/mcp/auth_callback", "xyz 1"));
    expect(url.origin + url.pathname).toBe("https://claude.ai/api/mcp/auth_callback");
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("xyz 1");
  });

  it("respeta la consulta que ya traía la redirección y agrega el emisor si lo hay", () => {
    const url = new URL(
      redireccionDeRechazo("https://ia.example/cb?app=1", "s", "https://mcp.example.com"),
    );
    expect(url.searchParams.get("app")).toBe("1");
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("state")).toBe("s");
    expect(url.searchParams.get("iss")).toBe("https://mcp.example.com");
  });

  it("sin state no inventa uno", () => {
    const url = new URL(redireccionDeRechazo("https://ia.example/cb", ""));
    expect(url.searchParams.has("state")).toBe(false);
    expect(url.searchParams.has("iss")).toBe(false);
  });
});

describe("grantIdDelCodigo", () => {
  it("toma el grant del código de la redirección (`usuario:grant:secreto`)", () => {
    const destino = "https://ia.example/cb?code=7%3AAbCdEfGhIjKlMn_-%3Asecreto&state=s";
    expect(grantIdDelCodigo(destino)).toBe("AbCdEfGhIjKlMn_-");
  });

  it("sin código o con otra forma → null", () => {
    expect(grantIdDelCodigo("https://ia.example/cb?state=s")).toBeNull();
    expect(grantIdDelCodigo("https://ia.example/cb?code=solo-una-parte")).toBeNull();
  });
});

describe("recortar", () => {
  it("solo toca lo que pasa del máximo, sin partir emojis", () => {
    expect(recortar("Claude", 6)).toBe("Claude");
    expect(recortar("Claude Desktop", 7)).toBe("Claude…");
    expect(recortar("🎯🎯🎯", 2)).toBe("🎯…");
  });
});

describe("scopesPedidos", () => {
  it("se queda con los scopes conocidos, sin repetir y en orden fijo", () => {
    expect(scopesPedidos(["pendientes:escribir", "otro", "pendientes:leer", "pendientes:leer"])).toBe(
      "pendientes:leer pendientes:escribir",
    );
    expect(scopesPedidos(["pendientes:leer"])).toBe("pendientes:leer");
  });

  it("con solo escribir guarda también leer: es lo que se concede y la pantalla lo enseña", () => {
    expect(scopesPedidos(["pendientes:escribir"])).toBe("pendientes:leer pendientes:escribir");
  });

  it("sin ninguno conocido pide los dos: la pantalla de consentimiento decide", () => {
    expect(scopesPedidos([])).toBe("pendientes:leer pendientes:escribir");
    expect(scopesPedidos(["offline_access"])).toBe("pendientes:leer pendientes:escribir");
  });
});

const REDIRECCION = "https://claude.ai/api/mcp/auth_callback";
const PETICION = { clientId: "cliente-1", redirectUri: REDIRECCION, state: "s", scope: [], responseType: "code" };
const AUTORIZADA = "2026-12-31T10:00:00Z";
const FIN = "https://mcp.example.com/autorizar/fin?solicitud=sol-1&ticket=t";

interface OpcionesFin {
  estado: "aprobada" | "rechazada";
  /** Lo que responde `lookupClient` (o lo que lanza). */
  cliente?: { redirectUris: string[] } | null | Error;
  /** Lo que hace `completeAuthorization`. */
  completar?: () => Promise<{ redirectTo: string }>;
}

/** `Env` falso para `finalizar`: el consumo del ticket devuelve una solicitud ya decidida. */
function entornoDeFin(o: OpcionesFin) {
  const sentencias: Array<{ sql: string; valores: unknown[] }> = [];
  const fila = {
    estado: o.estado,
    peticion: JSON.stringify(PETICION),
    usuario_id: o.estado === "aprobada" ? 5 : null,
    scopes_concedidos: o.estado === "aprobada" ? "pendientes:leer" : null,
    conexion_id: o.estado === "aprobada" ? 6 : null,
  };
  const DB = {
    prepare: (sql: string) => ({
      bind: (...valores: unknown[]) => {
        sentencias.push({ sql: sql.replace(/\s+/g, " ").trim(), valores });
        return {
          first: async () => {
            if (sql.includes("UPDATE solicitudes_mcp")) return fila;
            return sql.includes("SELECT autorizada_en") ? { autorizada_en: AUTORIZADA } : null;
          },
          run: async () => ({ meta: { changes: 1 } }),
        };
      },
    }),
  };
  const proveedor = {
    lookupClient: vi.fn(async () => {
      if (o.cliente instanceof Error) throw o.cliente;
      return o.cliente === undefined ? { redirectUris: [REDIRECCION] } : o.cliente;
    }),
    completeAuthorization: vi.fn(o.completar ?? (async () => ({ redirectTo: `${REDIRECCION}?code=5:grant1:secreto` }))),
    revokeGrant: vi.fn(async () => {}),
  };
  return { env: { DB, OAUTH_PROVIDER: proveedor } as unknown as Env, sentencias, proveedor };
}

describe("finalizar", () => {
  it("si completar la autorización falla, la conexión de Kairos queda revocada (sin grant vivo a medias)", async () => {
    const { env, sentencias } = entornoDeFin({
      estado: "aprobada",
      completar: async () => {
        throw new Error("KV caído");
      },
    });
    const r = await finalizar(new Request(FIN), env);
    expect(r.status).toBe(400);
    expect(r.headers.get("Location")).toBeNull();
    const revocar = sentencias.find((s) => s.sql.startsWith("UPDATE conexiones_mcp SET revocada_en"));
    expect(revocar?.sql).toContain("WHERE id = ? AND usuario_id = ? AND revocada_en IS NULL");
    expect(revocar?.valores.slice(1)).toEqual([6, 5]);
    expect(sentencias.some((s) => s.sql.includes("SET grant_id"))).toBe(false);
  });

  it("si el código no trae el grant, también revoca la conexión", async () => {
    const { env, sentencias } = entornoDeFin({
      estado: "aprobada",
      completar: async () => ({ redirectTo: `${REDIRECCION}?code=sin-forma` }),
    });
    const r = await finalizar(new Request(FIN), env);
    expect(r.status).toBe(400);
    expect(sentencias.some((s) => s.sql.startsWith("UPDATE conexiones_mcp SET revocada_en"))).toBe(true);
  });

  it("aprobada y completa: guarda el grant y redirige, sin revocar nada", async () => {
    const { env, sentencias, proveedor } = entornoDeFin({ estado: "aprobada" });
    const r = await finalizar(new Request(FIN), env);
    expect(r.status).toBe(302);
    expect(r.headers.get("Location")).toBe(`${REDIRECCION}?code=5:grant1:secreto`);
    expect(sentencias.some((s) => s.sql.includes("SET grant_id"))).toBe(true);
    // El grant queda ligado a esta autorización, no solo al id de la conexión.
    const props = { usuario_id: 5, conexion_id: 6, scopes: ["pendientes:leer"], autorizada_en: AUTORIZADA };
    expect(proveedor.completeAuthorization).toHaveBeenCalledWith(expect.objectContaining({ props }));
    expect(sentencias.some((s) => s.sql.includes("SET revocada_en"))).toBe(false);
  });

  it("rechazada con el cliente registrado y su redirección → 302 con access_denied", async () => {
    const { env, proveedor } = entornoDeFin({ estado: "rechazada" });
    const r = await finalizar(new Request(FIN), env);
    expect(r.status).toBe(302);
    expect(new URL(r.headers.get("Location") ?? "").searchParams.get("error")).toBe("access_denied");
    expect(proveedor.lookupClient).toHaveBeenCalledWith("cliente-1");
  });

  it.each([
    ["el cliente ya no existe", null],
    ["la redirección ya no es una de las suyas", { redirectUris: ["https://otra.example/cb"] }],
    ["no se pudo leer el cliente", new Error("KV caído")],
  ])("rechazada pero %s → página de error, sin redirigir", async (_caso, cliente) => {
    const { env } = entornoDeFin({ estado: "rechazada", cliente });
    const r = await finalizar(new Request(FIN), env);
    expect(r.status).toBe(400);
    expect(r.headers.get("Location")).toBeNull();
    expect(r.headers.get("Content-Type")).toContain("text/html");
  });
});

describe("instante", () => {
  it("es ISO UTC sin milisegundos, comparable como texto con los de Kairos", () => {
    expect(instante(Date.UTC(2026, 11, 13, 9, 5, 7, 999))).toBe("2026-12-13T09:05:07Z");
  });
});
