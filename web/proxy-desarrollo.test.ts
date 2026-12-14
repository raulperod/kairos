import { describe, expect, it } from "vitest";
import { ajustarPeticion, type PeticionProxy } from "./proxy-desarrollo.ts";

const DESTINO = "http://127.0.0.1:8787";

/** Petición falsa con la parte de `http.ClientRequest` que usa el proxy (nombres en minúsculas). */
function peticion(inicial: Record<string, string>): PeticionProxy & { encabezados: Map<string, string> } {
  const encabezados = new Map(Object.entries(inicial).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    encabezados,
    getHeader: (nombre) => encabezados.get(nombre.toLowerCase()),
    getHeaderNames: () => [...encabezados.keys()],
    setHeader: (nombre, valor) => void encabezados.set(nombre.toLowerCase(), String(valor)),
    removeHeader: (nombre) => void encabezados.delete(nombre.toLowerCase()),
  };
}

describe("proxy de desarrollo", () => {
  it("con DEV_CORREO agrega X-Dev-Correo y reescribe Origin al del destino", () => {
    const p = peticion({ Origin: "http://localhost:5173", Cookie: "sesion=abc" });
    ajustarPeticion("ana@ejemplo.mx", DESTINO)(p);
    expect(p.encabezados.get("x-dev-correo")).toBe("ana@ejemplo.mx");
    expect(p.encabezados.get("origin")).toBe(DESTINO);
    expect(p.encabezados.get("cookie")).toBe("sesion=abc");
  });

  it.each([undefined, "", "   "])("sin DEV_CORREO (%j) nunca agrega X-Dev-Correo", (correo) => {
    const p = peticion({ Origin: "http://localhost:5173" });
    ajustarPeticion(correo, DESTINO)(p);
    expect(p.encabezados.has("x-dev-correo")).toBe(false);
    expect(p.encabezados.get("origin")).toBe(DESTINO);
  });

  it("elimina los X-Dev-* que mande el cliente antes de poner (o no) el suyo", () => {
    const conCorreo = peticion({ "X-Dev-Correo": "intrusa@ejemplo.mx", "X-Dev-Ahora": "0" });
    ajustarPeticion("ana@ejemplo.mx", DESTINO)(conCorreo);
    expect(conCorreo.encabezados.get("x-dev-correo")).toBe("ana@ejemplo.mx");
    expect(conCorreo.encabezados.has("x-dev-ahora")).toBe(false);

    const sinCorreo = peticion({ "X-Dev-Correo": "intrusa@ejemplo.mx", "x-dev-ahora": "0" });
    ajustarPeticion(undefined, DESTINO)(sinCorreo);
    expect(sinCorreo.encabezados.has("x-dev-correo")).toBe(false);
    expect(sinCorreo.encabezados.has("x-dev-ahora")).toBe(false);
  });

  it("sin Origin (un GET del mismo origen) no lo inventa", () => {
    const p = peticion({});
    ajustarPeticion("ana@ejemplo.mx", DESTINO)(p);
    expect(p.encabezados.has("origin")).toBe(false);
  });
});
