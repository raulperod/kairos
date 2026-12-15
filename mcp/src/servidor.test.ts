// El servidor MCP: la lista exacta de herramientas, sus anotaciones, los scopes y los estados HTTP
// de los límites y de la conexión revocada.
import { describe, expect, it } from "vitest";
import {
  AMBOS,
  SECRETO_PRUEBA,
  SOLO_LECTURA,
  entornoDePrueba,
  enviar,
  llamar,
  mensajeDe,
  peticionMcp,
} from "../test/entorno";
import { desafio401 } from "./servidor";
import type { PropsMcp } from "./tipos";

const HERRAMIENTAS = [
  "pendientes_de_hoy",
  "pendientes_atrasados",
  "buscar_pendientes",
  "detalle_pendiente",
  "crear_pendiente",
  "editar_pendiente",
  "completar_pendiente",
  "reabrir_pendiente",
  "agregar_subtareas",
  "editar_subtarea",
  "eliminar_subtarea",
  "reordenar_subtareas",
];
const LECTURA = HERRAMIENTAS.slice(0, 4);
const ESCRITURA = HERRAMIENTAS.slice(4);

const HOY = { fecha: "2026-11-10", atrasadas: [], del_dia: [] };

async function listar() {
  const { env } = entornoDePrueba({});
  const respuesta = await enviar(env, AMBOS, peticionMcp("tools/list"));
  expect(respuesta.status).toBe(200);
  return (await mensajeDe(respuesta)).result.tools as Array<Record<string, any>>;
}

describe("tools/list", () => {
  it("registra exactamente las doce herramientas", async () => {
    const nombres = (await listar()).map((h) => h.name).sort();
    expect(nombres).toEqual([...HERRAMIENTAS].sort());
  });

  it("ninguna se llama ni se describe como borrar", async () => {
    // `eliminar_subtarea` es la única que quita algo (y solo una subtarea).
    for (const h of (await listar()).filter((x) => x.name !== "eliminar_subtarea")) {
      const texto = `${h.name} ${h.title ?? ""} ${h.description ?? ""}`;
      expect(texto, h.name).not.toMatch(/borr|elimin|delete|remove|suprim/i);
    }
  });

  it("anotaciones exactas del diseño; todas con openWorldHint false", async () => {
    const porNombre = Object.fromEntries((await listar()).map((h) => [h.name, h.annotations]));
    for (const nombre of LECTURA) {
      expect(porNombre[nombre], nombre).toEqual({ readOnlyHint: true, openWorldHint: false });
    }
    for (const nombre of ESCRITURA) {
      expect(porNombre[nombre].destructiveHint, nombre).toBe(nombre === "eliminar_subtarea");
    }
    expect(porNombre.crear_pendiente).toEqual({
      readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false,
    });
    for (const nombre of [
      "editar_pendiente", "completar_pendiente", "reabrir_pendiente", "editar_subtarea", "reordenar_subtareas",
    ]) {
      expect(porNombre[nombre], nombre).toEqual({ destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    expect(porNombre.agregar_subtareas).toEqual({
      readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false,
    });
    expect(porNombre.eliminar_subtarea.destructiveHint).toBe(true);
  });
});

describe("scopes", () => {
  it("solo lectura: crear_pendiente responde el error de permiso sin llamar a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, SOLO_LECTURA, "crear_pendiente", { titulo: "Nueva", fecha: "2026-11-10" });
    expect(r.estado).toBe(200);
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esta conexión no tiene permiso de escritura");
    expect(llamadas).toEqual([]);
  });

  it("sin lectura: pendientes_de_hoy responde el error de permiso de lectura", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const soloEscritura: PropsMcp = { ...AMBOS, scopes: ["pendientes:escribir"] };
    const r = await llamar(env, soloEscritura, "pendientes_de_hoy");
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esta conexión no tiene permiso de lectura");
    expect(llamadas).toEqual([]);
  });
});

describe("límites y conexión", () => {
  it("límite por minuto excedido → HTTP 429 con Retry-After y el mensaje, sin llamar a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({ "GET /api/hoy": () => Response.json(HOY) }, ["LIMITE_APP_LECTURA"]);
    const r = await llamar(env, AMBOS, "pendientes_de_hoy");
    expect(r.estado).toBe(429);
    expect(r.encabezados.get("Retry-After")).toBe("60");
    expect(r.mensaje.error.message).toBe("Llegaste al límite de uso; intenta de nuevo en 60 segundos");
    expect(r.mensaje.id).toBe(1);
    expect(llamadas).toEqual([]);
  });

  it("límite diario de Kairos (429) → HTTP 429 con su Retry-After", async () => {
    const { env } = entornoDePrueba({
      "GET /api/hoy": () =>
        Response.json({ error: { codigo: "limite", mensaje: "x" } }, { status: 429, headers: { "Retry-After": "500" } }),
    });
    const r = await llamar(env, AMBOS, "pendientes_de_hoy");
    expect(r.estado).toBe(429);
    expect(r.encabezados.get("Retry-After")).toBe("500");
    expect(r.mensaje.error.message).toBe("Llegaste al límite de uso; intenta de nuevo en 500 segundos");
  });

  it("Kairos responde 401 (conexión revocada) → HTTP 401 con WWW-Authenticate, sin secretos", async () => {
    const { env } = entornoDePrueba({
      "GET /api/hoy": () => Response.json({ error: { codigo: "no_autenticado", mensaje: "x" } }, { status: 401 }),
    });
    const r = await llamar(env, AMBOS, "pendientes_de_hoy");
    expect(r.estado).toBe(401);
    const desafio = r.encabezados.get("WWW-Authenticate") ?? "";
    expect(desafio).toBe(desafio401(env));
    expect(desafio).toContain('resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/mcp"');
    expect(desafio).toContain('error="invalid_token"');
    expect(JSON.stringify(r.mensaje)).not.toContain(SECRETO_PRUEBA);
  });
});
