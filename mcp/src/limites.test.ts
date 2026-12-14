// Límites por minuto con los bindings de Rate Limiting.
import { describe, expect, it } from "vitest";
import { limitar } from "./limites";
import type { Env, PropsMcp } from "./tipos";

const PROPS: PropsMcp = { usuario_id: 5, conexion_id: 6, scopes: [] };

/** Cuatro limitadores falsos: anotan las llaves y responden según `rechaza`. */
function entorno(rechaza: string[] = []) {
  const llamadas: string[] = [];
  const limitador = (nombre: string) => ({
    limit: async ({ key }: { key: string }) => {
      llamadas.push(`${nombre} ${key}`);
      return { success: !rechaza.includes(nombre) };
    },
  });
  const env = {
    LIMITE_APP_LECTURA: limitador("LIMITE_APP_LECTURA"),
    LIMITE_APP_ESCRITURA: limitador("LIMITE_APP_ESCRITURA"),
    LIMITE_USUARIO_LECTURA: limitador("LIMITE_USUARIO_LECTURA"),
    LIMITE_USUARIO_ESCRITURA: limitador("LIMITE_USUARIO_ESCRITURA"),
  } as unknown as Env;
  return { env, llamadas };
}

describe("limitar", () => {
  it("lectura: cuenta por app («usuario:conexión») y por usuario; dentro del límite → null", async () => {
    const { env, llamadas } = entorno();
    expect(await limitar(env, PROPS, "lectura")).toBeNull();
    expect(llamadas.sort()).toEqual(["LIMITE_APP_LECTURA 5:6", "LIMITE_USUARIO_LECTURA 5"]);
  });

  it("escritura usa sus propios limitadores", async () => {
    const { env, llamadas } = entorno();
    expect(await limitar(env, PROPS, "escritura")).toBeNull();
    expect(llamadas.sort()).toEqual(["LIMITE_APP_ESCRITURA 5:6", "LIMITE_USUARIO_ESCRITURA 5"]);
  });

  it.each(["LIMITE_APP_ESCRITURA", "LIMITE_USUARIO_ESCRITURA"])("si %s rechaza → reintentar en 60 s", async (nombre) => {
    const { env } = entorno([nombre]);
    expect(await limitar(env, PROPS, "escritura")).toEqual({ reintentarEnSeg: 60 });
  });
});
