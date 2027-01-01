// Llamadas a Kairos por el Service Binding en modo interno MCP.
import { describe, expect, it } from "vitest";
import { ErrorDeConexion, ErrorDeHerramienta, ErrorDeLimite, pedirKairos } from "./kairos";
import type { Env, PropsMcp } from "./tipos";

const SECRETO = "secreto-de-prueba-unitaria";
const PROPS: PropsMcp = { usuario_id: 12, conexion_id: 34, scopes: ["pendientes:leer", "pendientes:escribir"] };

/** `Env` con un `KAIROS` falso que anota cada petición y responde con `responder`. */
function entorno(responder: (r: Request) => Response | Promise<Response>) {
  const peticiones: Request[] = [];
  const env = {
    MCP_INTERNO: SECRETO,
    KAIROS: {
      fetch: async (entrada: RequestInfo, init?: RequestInit) => {
        const peticion = new Request(entrada, init);
        peticiones.push(peticion.clone());
        return responder(peticion);
      },
    },
  } as unknown as Env;
  return { env, peticiones };
}

function error(estado: number, mensaje: string, encabezados: Record<string, string> = {}): Response {
  return Response.json({ error: { codigo: "x", mensaje } }, { status: estado, headers: encabezados });
}

describe("pedirKairos", () => {
  it("devuelve «hoy» de X-Kairos-Hoy si Kairos lo manda", async () => {
    const { env } = entorno(() => Response.json([], { headers: { "X-Kairos-Hoy": "2026-11-10" } }));
    const r = await pedirKairos(env, PROPS, "pendientes_de_hoy", "GET", "/api/categorias");
    expect(r.hoy).toBe("2026-11-10");
  });

  it("llama a https://kairos.interno + ruta con las cuatro cabeceras internas y el cuerpo JSON", async () => {
    const { env, peticiones } = entorno(() => Response.json({ id: 1 }, { status: 201 }));
    const r = await pedirKairos(env, PROPS, "crear_pendiente", "POST", "/api/series", { titulo: "x" });
    expect(r).toEqual({ estado: 201, cuerpo: { id: 1 } });
    const [p] = peticiones;
    expect(p.url).toBe("https://kairos.interno/api/series");
    expect(p.method).toBe("POST");
    expect(p.headers.get("X-Kairos-Interno")).toBe(SECRETO);
    expect(p.headers.get("X-Mcp-Usuario")).toBe("12");
    expect(p.headers.get("X-Mcp-Conexion")).toBe("34");
    expect(p.headers.get("X-Mcp-Herramienta")).toBe("crear_pendiente");
    expect(p.headers.get("Content-Type")).toBe("application/json");
    expect(await p.json()).toEqual({ titulo: "x" });
  });

  it("manda la fecha de la autorización si el permiso la trae", async () => {
    const { env, peticiones } = entorno(() => Response.json({}));
    await pedirKairos(env, { ...PROPS, autorizada_en: "2026-12-31T10:00:00Z" }, "pendientes_de_hoy", "GET", "/api/hoy");
    await pedirKairos(env, PROPS, "pendientes_de_hoy", "GET", "/api/hoy");
    expect(peticiones.map((p) => p.headers.get("X-Mcp-Autorizada"))).toEqual(["2026-12-31T10:00:00Z", null]);
  });

  it("sin cuerpo no manda Content-Type ni cuerpo", async () => {
    const { env, peticiones } = entorno(() => Response.json({ fecha: "2026-11-10" }));
    await pedirKairos(env, PROPS, "pendientes_de_hoy", "GET", "/api/hoy");
    expect(peticiones[0].headers.get("Content-Type")).toBeNull();
    expect(peticiones[0].body).toBeNull();
  });

  it("401 → error de conexión (la IA vuelve a pedir token)", async () => {
    const { env } = entorno(() => error(401, "Inicia sesión para continuar"));
    await expect(pedirKairos(env, PROPS, "pendientes_de_hoy", "GET", "/api/hoy")).rejects.toBeInstanceOf(ErrorDeConexion);
  });

  it("404 → «Esa actividad no existe»", async () => {
    const { env } = entorno(() => error(404, "No se encontró lo que buscas"));
    const intento = pedirKairos(env, PROPS, "detalle_pendiente", "GET", "/api/series/9");
    await expect(intento).rejects.toBeInstanceOf(ErrorDeHerramienta);
    await expect(intento).rejects.toThrow("Esa actividad no existe");
  });

  it("404 con `noExiste` → ese mensaje", async () => {
    const { env } = entorno(() => error(404, "No se encontró lo que buscas"));
    const intento = pedirKairos(env, PROPS, "x", "PATCH", "/api/subtareas/9", {}, { noExiste: "Esa subtarea no existe" });
    await expect(intento).rejects.toThrow("Esa subtarea no existe");
  });

  it("404 con `soloSiKairosLoDice` → `noExiste` solo si Kairos dijo eso", async () => {
    const opciones = { noExiste: "Ese equipo no existe", soloSiKairosLoDice: true };
    const igual = entorno(() => error(404, "Ese equipo no existe"));
    await expect(pedirKairos(igual.env, PROPS, "x", "GET", "/api/mcp/cumplimiento", undefined, opciones))
      .rejects.toThrow("Ese equipo no existe");
    const otro = entorno(() => error(404, "No se encontró lo que buscas"));
    await expect(pedirKairos(otro.env, PROPS, "x", "GET", "/api/mcp/cumplimiento", undefined, opciones))
      .rejects.toThrow("Kairos no pudo atender la petición; intenta de nuevo en un momento");
  });

  it.each([403, 409, 422])("%i → el mensaje de Kairos", async (estado) => {
    const { env } = entorno(() => error(estado, `Mensaje de Kairos ${estado}`));
    const intento = pedirKairos(env, PROPS, "editar_pendiente", "PATCH", "/api/series/9", {});
    await expect(intento).rejects.toBeInstanceOf(ErrorDeHerramienta);
    await expect(intento).rejects.toThrow(`Mensaje de Kairos ${estado}`);
  });

  it("429 → error de límite con su Retry-After", async () => {
    const { env } = entorno(() => error(429, "límite", { "Retry-After": "3600" }));
    const intento = pedirKairos(env, PROPS, "crear_pendiente", "POST", "/api/series", {});
    await expect(intento).rejects.toBeInstanceOf(ErrorDeLimite);
    await expect(intento).rejects.toMatchObject({ reintentarEnSeg: 3600 });
    await expect(intento).rejects.toThrow("Llegaste al límite de uso; intenta de nuevo en 3600 segundos");
  });

  it("un 500 o una caída no muestran detalles internos ni el secreto", async () => {
    for (const responder of [
      () => error(500, "Ocurrió un error inesperado"),
      () => {
        throw new Error(`fallo con ${SECRETO}`);
      },
    ]) {
      const { env } = entorno(responder);
      const intento = pedirKairos(env, PROPS, "pendientes_de_hoy", "GET", "/api/hoy");
      await expect(intento).rejects.toBeInstanceOf(ErrorDeHerramienta);
      const mensaje = await intento.catch((e: Error) => e.message);
      expect(mensaje).not.toContain(SECRETO);
      expect(mensaje).not.toContain("X-Kairos");
    }
  });
});
