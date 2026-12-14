import { describe, expect, it } from "vitest";
import { BASE } from "./base";
import { correoUnico, iniciarSesion, pedir, sembrarEquipo, sembrarUsuario, sesionAdmin } from "./semillas";

describe("esqueleto del Worker", () => {
  it("GET /api/salud responde 200 { ok: true }", async () => {
    const respuesta = await fetch(`${BASE}/api/salud`);
    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({ ok: true });
  });

  it("GET /api/no-existe (con sesión) responde 404 no_encontrado", async () => {
    // Sin Access o sin sesión las guardias responderían 401 antes de buscar la ruta.
    const usuario = sembrarUsuario();
    const respuesta = await pedir("GET", "/api/no-existe", {
      correo: usuario.correo,
      cookie: await iniciarSesion(usuario.correo),
    });
    expect(respuesta.status).toBe(404);
    const cuerpo = await respuesta.json();
    expect(cuerpo.error.codigo).toBe("no_encontrado");
    expect(cuerpo.error.mensaje).toBe("No se encontró lo que buscas");
  });

  it("POST /api/salud (método no permitido) responde 404 no_encontrado en JSON", async () => {
    const respuesta = await fetch(`${BASE}/api/salud`, { method: "POST", headers: { Origin: BASE } });
    expect(respuesta.status).toBe(404);
    expect(respuesta.headers.get("content-type")).toContain("application/json");
    const cuerpo = await respuesta.json();
    expect(cuerpo).toEqual({
      error: { codigo: "no_encontrado", mensaje: "No se encontró lo que buscas" },
    });
  });

  it("POST /api/salud sin Origin responde 403 sin_permiso (guardia de origen)", async () => {
    const respuesta = await fetch(`${BASE}/api/salud`, { method: "POST" });
    expect(respuesta.status).toBe(403);
    expect((await respuesta.json()).error.codigo).toBe("sin_permiso");
  });

  it("GET /cualquier/ruta sirve el documento HTML de la interfaz (build real o marcador)", async () => {
    const respuesta = await fetch(`${BASE}/cualquier/ruta`);
    expect(respuesta.status).toBe(200);
    expect(respuesta.headers.get("content-type")).toContain("text/html");
    expect((await respuesta.text()).trimStart()).toMatch(/^<!doctype html>/i);
  });
});

describe("cabeceras de toda respuesta de /api/*", () => {
  function exigirCabeceras(respuesta: Response, caso: string): void {
    expect(respuesta.headers.get("cache-control"), caso).toBe("no-store");
    expect(respuesta.headers.get("x-content-type-options"), caso).toBe("nosniff");
  }

  it("éxito, errores (de las guardias, del Router y de un manejador) y una con secreto", async () => {
    exigirCabeceras(await fetch(`${BASE}/api/salud`), "salud 200");
    exigirCabeceras(await fetch(`${BASE}/api/salud`, { method: "POST" }), "origen 403");
    exigirCabeceras(await fetch(`${BASE}/api/salud`, { method: "POST", headers: { Origin: BASE } }), "405 → 404");
    exigirCabeceras(await fetch(`${BASE}/api/yo`), "sin Access 401");
    const admin = await sesionAdmin();
    const alta = await pedir("POST", "/api/usuarios", {
      correo: admin.correo,
      cookie: admin.cookie,
      cuerpo: { nombre: "Con temporal", correo: correoUnico("cabeceras"), rol: "miembro", equipo_id: sembrarEquipo() },
    });
    expect(alta.status).toBe(201);
    expect(await alta.json()).toHaveProperty("contrasena_temporal");
    exigirCabeceras(alta, "alta con contraseña temporal");
    const invalida = await pedir("POST", "/api/usuarios", {
      correo: admin.correo, cookie: admin.cookie, cuerpo: { nombre: "X" },
    });
    expect(invalida.status).toBe(422);
    exigirCabeceras(invalida, "422 del manejador");
  });
});
