// Guardia de Cloudflare Access en modo desarrollo (`ACCESS_MODO=dev` y host 127.0.0.1).
// El camino de producción (JWT firmado + descarga de claves) se prueba en nativo (`auth::access`).
import { describe, expect, it } from "vitest";
import { BASE } from "./base";

async function codigoDeError(respuesta: Response): Promise<string> {
  const cuerpo = await respuesta.json();
  return cuerpo.error.codigo;
}

/**
 * `POST /api/sesion` con cuerpo vacío y `Origin` correcto: exige Access pero no sesión, así
 * que 401 (mensaje genérico) = Access lo rechazó y 422 = Access lo dejó pasar.
 */
function postSesion(encabezados: Record<string, string>): Promise<Response> {
  return fetch(`${BASE}/api/sesion`, { method: "POST", headers: { Origin: BASE, ...encabezados } });
}

const RECHAZO_ACCESS = {
  error: { codigo: "no_autenticado", mensaje: "Inicia sesión para continuar" },
};

describe("guardia de Access", () => {
  it("sin X-Dev-Correo, POST /api/sesion responde 401 no_autenticado (Access lo rechaza)", async () => {
    const respuesta = await postSesion({});
    expect(respuesta.status).toBe(401);
    expect(respuesta.headers.get("content-type")).toContain("application/json");
    expect(await respuesta.json()).toEqual(RECHAZO_ACCESS);
  });

  it("sin X-Dev-Correo, GET /api/salud sigue respondiendo 200", async () => {
    const respuesta = await fetch(`${BASE}/api/salud`);
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ ok: true });
  });

  it("con X-Dev-Correo pasa la guardia de Access: POST /api/sesion vacío responde 422", async () => {
    const respuesta = await postSesion({ "X-Dev-Correo": "alguien@ejemplo.mx" });
    expect(respuesta.status).toBe(422);
    expect(await codigoDeError(respuesta)).toBe("validacion");
  });

  it("X-Dev-Correo vacío o solo con espacios responde 401", async () => {
    for (const valor of ["", "   "]) {
      const respuesta = await postSesion({ "X-Dev-Correo": valor });
      expect(respuesta.status, JSON.stringify(valor)).toBe(401);
      expect(await respuesta.json()).toEqual(RECHAZO_ACCESS);
    }
  });

  it("un JWT de Access inventado no sustituye a X-Dev-Correo", async () => {
    const respuesta = await postSesion({ "Cf-Access-Jwt-Assertion": "a.b.c" });
    expect(respuesta.status).toBe(401);
    expect(await respuesta.json()).toEqual(RECHAZO_ACCESS);
  });

  it("la SPA (GET /cualquier/ruta) no pasa por la guardia: 200 sin encabezados", async () => {
    const respuesta = await fetch(`${BASE}/cualquier/ruta`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.headers.get("content-type")).toContain("text/html");
  });
});
