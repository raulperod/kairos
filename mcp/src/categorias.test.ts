// Resolver el nombre de la categoría contra `GET /api/categorias` (decisión R4).
import { describe, expect, it } from "vitest";
import { normalizar, resolverCategoria } from "./categorias";
import { ErrorDeHerramienta } from "./kairos";
import type { Env, PropsMcp } from "./tipos";

const PROPS: PropsMcp = { usuario_id: 5, conexion_id: 6, scopes: ["pendientes:leer"] };

function entorno(categorias: { id: number; nombre: string }[]) {
  const rutas: string[] = [];
  const env = {
    MCP_INTERNO: "s",
    KAIROS: {
      fetch: async (entrada: RequestInfo, init?: RequestInit) => {
        const peticion = new Request(entrada, init);
        rutas.push(`${peticion.method} ${new URL(peticion.url).pathname}${new URL(peticion.url).search}`);
        return Response.json(categorias.map((c) => ({ ...c, equipo_id: 1, color: "#000" })));
      },
    },
  } as unknown as Env;
  return { env, rutas };
}

describe("normalizar", () => {
  it("sin mayúsculas, acentos ni espacios de más", () => {
    expect(normalizar("  Administración   General ")).toBe("administracion general");
    expect(normalizar("Diseño")).toBe("diseno");
  });
});

describe("resolverCategoria", () => {
  it("«Soporte» encuentra «soporte» (GET /api/categorias del equipo del usuario)", async () => {
    const { env, rutas } = entorno([{ id: 3, nombre: "soporte" }, { id: 4, nombre: "Administración" }]);
    expect(await resolverCategoria(env, PROPS, "Soporte", "crear_pendiente")).toBe(3);
    expect(await resolverCategoria(env, PROPS, "administracion", "crear_pendiente")).toBe(4);
    expect(rutas).toEqual(["GET /api/categorias", "GET /api/categorias"]);
  });

  it("un nombre inexistente → error que lista los nombres válidos", async () => {
    const { env } = entorno([{ id: 3, nombre: "soporte" }, { id: 4, nombre: "Administración" }]);
    const intento = resolverCategoria(env, PROPS, "Ventas", "crear_pendiente");
    await expect(intento).rejects.toBeInstanceOf(ErrorDeHerramienta);
    const mensaje = await intento.catch((e: Error) => e.message);
    expect(mensaje).toContain("Ventas");
    expect(mensaje).toContain("soporte");
    expect(mensaje).toContain("Administración");
  });

  it("varias con el mismo nombre → error con los nombres válidos", async () => {
    const { env } = entorno([{ id: 3, nombre: "Soporte" }, { id: 9, nombre: "soporte" }]);
    await expect(resolverCategoria(env, PROPS, "SOPORTE", "buscar_pendientes")).rejects.toThrow(/Soporte/);
  });

  it("sin categorías → lo dice", async () => {
    const { env } = entorno([]);
    await expect(resolverCategoria(env, PROPS, "Soporte", "crear_pendiente")).rejects.toThrow(
      "No hay categorías en tu equipo",
    );
  });
});
