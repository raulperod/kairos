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
  "cumplimiento_del_equipo",
  "crear_pendiente",
  "editar_pendiente",
  "completar_pendiente",
  "reabrir_pendiente",
  "posponer_pendiente",
  "omitir_pendiente",
  "comentar_pendiente",
  "agregar_subtareas",
  "editar_subtarea",
  "eliminar_subtarea",
  "reordenar_subtareas",
];
const LECTURA = HERRAMIENTAS.slice(0, 5);
const ESCRITURA = HERRAMIENTAS.slice(5);

const HOY = { fecha: "2026-11-10", atrasadas: [], del_dia: [] };

async function listar(props: PropsMcp = AMBOS) {
  const { env } = entornoDePrueba({});
  const respuesta = await enviar(env, props, peticionMcp("tools/list"));
  expect(respuesta.status).toBe(200);
  return (await mensajeDe(respuesta)).result.tools as Array<Record<string, any>>;
}

describe("un token con menos scopes que su grant", () => {
  const LEER = ["pendientes:leer"];

  it("solo para leer: ve las de lectura y no escribe en Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const lista = await mensajeDe(await enviar(env, AMBOS, peticionMcp("tools/list"), LEER));
    expect(lista.result.tools.map((h: { name: string }) => h.name).sort()).toEqual([...LECTURA].sort());
    const params = { name: "completar_pendiente", arguments: { actividad_id: 1, fecha: "2026-11-10" } };
    await enviar(env, AMBOS, peticionMcp("tools/call", params), LEER);
    expect(llamadas).toEqual([]);
  });

  it("no gana lo que su grant no tiene; sin scopes no ve ninguna", async () => {
    const { env } = entornoDePrueba({});
    const de = async (props: PropsMcp, token: string[]) =>
      (await mensajeDe(await enviar(env, props, peticionMcp("tools/list"), token))).result?.tools ?? [];
    expect(await de(SOLO_LECTURA, AMBOS.scopes)).toHaveLength(LECTURA.length);
    expect(await de(AMBOS, [])).toHaveLength(0);
  });
});

describe("tools/list", () => {
  it("registra exactamente las dieciséis herramientas", async () => {
    const nombres = (await listar()).map((h) => h.name).sort();
    expect(HERRAMIENTAS).toHaveLength(16);
    expect(nombres).toEqual([...HERRAMIENTAS].sort());
  });

  it("las tres nuevas de escritura son de escritura y cumplimiento_del_equipo es de lectura", () => {
    for (const nombre of ["posponer_pendiente", "omitir_pendiente", "comentar_pendiente"]) {
      expect(ESCRITURA, nombre).toContain(nombre);
    }
    expect(LECTURA).toContain("cumplimiento_del_equipo");
  });

  it("una conexión de solo lectura solo ve las de lectura", async () => {
    const nombres = (await listar(SOLO_LECTURA)).map((h) => h.name).sort();
    expect(nombres).toEqual([...LECTURA].sort());
    for (const nombre of ["posponer_pendiente", "omitir_pendiente", "comentar_pendiente"]) {
      expect(nombres, nombre).not.toContain(nombre);
    }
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
      "comentar_pendiente",
    ]) {
      expect(porNombre[nombre], nombre).toEqual({ destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    // Repetirlas da error (ya pospuesta u omitida): no se anuncian como idempotentes.
    for (const nombre of ["posponer_pendiente", "omitir_pendiente"]) {
      expect(porNombre[nombre], nombre).toEqual({ destructiveHint: false, idempotentHint: false, openWorldHint: false });
    }
    expect(porNombre.agregar_subtareas).toEqual({
      readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false,
    });
    expect(porNombre.eliminar_subtarea.destructiveHint).toBe(true);
  });
});

describe("scopes", () => {
  it.each([
    ["crear_pendiente", { titulo: "Nueva", fecha: "2026-11-10" }],
    ["posponer_pendiente", { actividad_id: 41, fecha: "2026-11-10", fecha_nueva: "2026-11-12", motivo: "Viaje" }],
    ["omitir_pendiente", { actividad_id: 41, fecha: "2026-11-10", motivo: "No aplica" }],
    ["comentar_pendiente", { actividad_id: 41, fecha: "2026-11-10", comentario: "Hola" }],
  ])("solo lectura: %s no existe para la conexión y no llama a Kairos", async (nombre, args) => {
    const { env, llamadas } = entornoDePrueba({});
    const r = await llamar(env, SOLO_LECTURA, nombre, args);
    expect(r.mensaje.error?.message).toBe(`Tool ${nombre} not found`);
    expect(llamadas).toEqual([]);
  });

  it("sin lectura: pendientes_de_hoy no existe para la conexión y no llama a Kairos", async () => {
    const { env, llamadas } = entornoDePrueba({});
    const soloEscritura: PropsMcp = { ...AMBOS, scopes: ["pendientes:escribir"] };
    const r = await llamar(env, soloEscritura, "pendientes_de_hoy");
    expect(r.mensaje.error?.message).toBe("Tool pendientes_de_hoy not found");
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
