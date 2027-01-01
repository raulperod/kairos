// Límites por IP de las rutas públicas sin autenticar.
import { describe, expect, it } from "vitest";
import { acotarRegistro, IP_DESCONOCIDA, limitarPorIp, MAXIMO_REGISTRO_BYTES, origenDe } from "./limite-ip";
import type { Env } from "./tipos";

/** Los dos limitadores por IP, falsos: anotan «limitador llave» y rechazan los de `rechaza`. */
function entorno(rechaza: string[] = []) {
  const llamadas: string[] = [];
  const limitador = (nombre: string) => ({
    limit: async ({ key }: { key: string }) => {
      llamadas.push(`${nombre} ${key}`);
      return { success: !rechaza.includes(nombre) };
    },
  });
  const env = {
    LIMITE_IP_AUTORIZAR: limitador("LIMITE_IP_AUTORIZAR"),
    LIMITE_IP_TOKEN: limitador("LIMITE_IP_TOKEN"),
  } as unknown as Env;
  return { env, llamadas };
}

function peticion(ruta: string, metodo = "GET", ip: string | null = "203.0.113.7"): Request {
  const headers = new Headers();
  if (ip !== null) headers.set("CF-Connecting-IP", ip);
  return new Request(`https://mcp.example.com${ruta}`, { method: metodo, headers });
}

describe("origenDe", () => {
  it("las direcciones de un mismo /48 de IPv6 son un solo origen", () => {
    for (const ip of ["2001:db8:1:2::3", "2001:db8:1:ffff:1:2:3:4", "2001:0DB8:0001::", "2001:db8:1::9"]) {
      expect(origenDe(ip), ip).toBe("2001:db8:1::/48");
    }
    expect(origenDe("2001:db8:2::1")).toBe("2001:db8:2::/48");
    expect(origenDe("2001:db8::1")).toBe("2001:db8:0::/48");
    expect(origenDe("::1")).toBe("0:0:0::/48");
  });

  it("una IPv4 cuenta completa, también escrita como IPv6", () => {
    expect(origenDe("203.0.113.7")).toBe("203.0.113.7");
    expect(origenDe("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(origenDe(IP_DESCONOCIDA)).toBe(IP_DESCONOCIDA);
  });
});

describe("acotarRegistro", () => {
  const registro = (largo: number, ruta = "/registro") =>
    new Request(`https://mcp.example.com${ruta}`, { method: "POST", body: "x".repeat(largo) });

  it("deja pasar un registro hasta el máximo, con su cuerpo", async () => {
    const r = await acotarRegistro(registro(MAXIMO_REGISTRO_BYTES));
    expect(r).toBeInstanceOf(Request);
    expect(await r.text()).toHaveLength(MAXIMO_REGISTRO_BYTES);
  });

  it("más grande → 413; las demás rutas no cambian", async () => {
    expect(await acotarRegistro(registro(MAXIMO_REGISTRO_BYTES + 1))).toMatchObject({ status: 413 });
    const otra = registro(MAXIMO_REGISTRO_BYTES + 1, "/mcp");
    expect(await acotarRegistro(otra)).toBe(otra);
  });
});

describe("limitarPorIp", () => {
  it.each([
    ["/autorizar", "GET", "LIMITE_IP_AUTORIZAR"],
    ["/registro", "POST", "LIMITE_IP_AUTORIZAR"],
    ["/token", "POST", "LIMITE_IP_TOKEN"],
    ["/autorizar/fin", "GET", "LIMITE_IP_TOKEN"],
  ])("%s cuenta en %s por ruta e IP; dentro del límite → null", async (ruta, metodo, limitador) => {
    const { env, llamadas } = entorno();
    expect(await limitarPorIp(peticion(`${ruta}?a=1`, metodo), env)).toBeNull();
    expect(llamadas).toEqual([`${limitador} ${ruta}:203.0.113.7`]);
  });

  it("dos direcciones del mismo /48 comparten la llave", async () => {
    const { env, llamadas } = entorno();
    await limitarPorIp(peticion("/token", "POST", "2001:db8:1:2::3"), env);
    await limitarPorIp(peticion("/token", "POST", "2001:db8:1:9::4"), env);
    expect(new Set(llamadas)).toEqual(new Set(["LIMITE_IP_TOKEN /token:2001:db8:1::/48"]));
  });

  it("sin CF-Connecting-IP la llave es «desconocida»", async () => {
    const { env, llamadas } = entorno();
    await limitarPorIp(peticion("/token", "POST", null), env);
    expect(llamadas).toEqual([`LIMITE_IP_TOKEN /token:${IP_DESCONOCIDA}`]);
  });

  it.each(["/mcp", "/.well-known/oauth-authorization-server", "/interno/revocar", "/autorizar/otra"])(
    "%s no se limita por IP",
    async (ruta) => {
      const { env, llamadas } = entorno(["LIMITE_IP_AUTORIZAR", "LIMITE_IP_TOKEN"]);
      expect(await limitarPorIp(peticion(ruta, "POST"), env)).toBeNull();
      expect(llamadas).toEqual([]);
    },
  );

  it("el preflight OPTIONS no cuenta", async () => {
    const { env, llamadas } = entorno(["LIMITE_IP_TOKEN"]);
    expect(await limitarPorIp(peticion("/token", "OPTIONS"), env)).toBeNull();
    expect(llamadas).toEqual([]);
  });

  it.each([
    ["/token", "LIMITE_IP_TOKEN"],
    ["/registro", "LIMITE_IP_AUTORIZAR"],
  ])("%s fuera del límite → 429 JSON slow_down con Retry-After: 60", async (ruta, limitador) => {
    const { env } = entorno([limitador]);
    const r = await limitarPorIp(peticion(ruta, "POST"), env);
    expect(r?.status).toBe(429);
    expect(r?.headers.get("Retry-After")).toBe("60");
    expect(r?.headers.get("Content-Type")).toMatch(/^application\/json/);
    expect(r?.headers.get("Cache-Control")).toBe("no-store");
    const cuerpo = (await r?.json()) as { error: string; error_description: string };
    expect(cuerpo.error).toBe("slow_down");
    expect(cuerpo.error_description).toBeTruthy();
  });

  it.each([
    ["/autorizar", "LIMITE_IP_AUTORIZAR"],
    ["/autorizar/fin", "LIMITE_IP_TOKEN"],
  ])("%s fuera del límite → página 429 con Retry-After: 60", async (ruta, limitador) => {
    const { env } = entorno([limitador]);
    const r = await limitarPorIp(peticion(ruta), env);
    expect(r?.status).toBe(429);
    expect(r?.headers.get("Retry-After")).toBe("60");
    expect(r?.headers.get("Content-Type")).toMatch(/^text\/html/);
    expect(r?.headers.get("Location")).toBeNull();
    expect(await r?.text()).toContain("Demasiados intentos");
  });
});
