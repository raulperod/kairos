import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIN_PERMISO, simularApi, validacion } from "../pruebas/api";
import { alPerderSesion, alSinPermiso, descargar, ErrorApi, MARCA_RECARGA_ACCESS, MENSAJE_SIN_CONEXION, pedir } from "./cliente";

vi.mock("../navegador", () => ({ recargarPagina: vi.fn() }));

/** Ejecuta `promesa` y devuelve el `ErrorApi` con que falla. */
async function errorDe(promesa: Promise<unknown>): Promise<ErrorApi> {
  try {
    await promesa;
  } catch (error) {
    if (error instanceof ErrorApi) return error;
    throw error;
  }
  throw new Error("La petición no falló");
}

describe("pedir", () => {
  it("devuelve el JSON de una respuesta 200", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: { id: 7 } } });
    await expect(pedir("GET", "/api/yo")).resolves.toEqual({ id: 7 });
    expect(llamadas[0].credenciales).toBe("same-origin");
  });

  it("devuelve undefined si la respuesta no trae cuerpo (204 o 200 vacío)", async () => {
    simularApi({ "DELETE /api/sesion": { estado: 204 }, "POST /api/algo": { estado: 200 } });
    await expect(pedir("DELETE", "/api/sesion")).resolves.toBeUndefined();
    await expect(pedir("POST", "/api/algo")).resolves.toBeUndefined();
  });

  it("convierte el formato único de error en ErrorApi con codigo, mensaje, campo y estado", async () => {
    simularApi({ "POST /api/yo/contrasena": validacion("La contraseña actual no es correcta", "actual") });
    const error = await errorDe(pedir("POST", "/api/yo/contrasena", { actual: "x", nueva: "y" }));
    expect(error).toBeInstanceOf(Error);
    expect(error.codigo).toBe("validacion");
    expect(error.mensaje).toBe("La contraseña actual no es correcta");
    expect(error.message).toBe("La contraseña actual no es correcta");
    expect(error.campo).toBe("actual");
    expect(error.estado).toBe(422);
  });

  it("un error sin campo deja campo sin definir", async () => {
    simularApi({ "POST /api/sesion": validacion("Datos inválidos") });
    const error = await errorDe(pedir("POST", "/api/sesion", {}));
    expect(error.campo).toBeUndefined();
  });

  it("conserva en datos los campos extra del error (el 429 de la prueba trae sus horas)", async () => {
    simularApi({
      "POST /api/yo/avisos/prueba": {
        estado: 429,
        cuerpo: { error: { codigo: "demasiadas", mensaje: "Ya te enviamos uno a las 10:42.", enviado_a_las: "10:42", otra_desde: "10:52" } },
      },
    });
    const error = await errorDe(pedir("POST", "/api/yo/avisos/prueba"));
    expect(error.codigo).toBe("demasiadas");
    expect(error.datos).toEqual({ enviado_a_las: "10:42", otra_desde: "10:52" });
  });

  it("sin campos extra, datos queda vacío", async () => {
    simularApi({ "POST /api/sesion": validacion("Datos inválidos", "correo") });
    expect((await errorDe(pedir("POST", "/api/sesion", {}))).datos).toEqual({});
  });

  it("un error que no es JSON (502 del proxy, HTML de Access) es interno", async () => {
    simularApi({
      "GET /api/yo": { estado: 502, texto: "<html>Bad gateway</html>" },
      "GET /api/hoy": { estado: 500, cuerpo: { otra: "forma" } },
    });
    for (const ruta of ["/api/yo", "/api/hoy"]) {
      const error = await errorDe(pedir("GET", ruta));
      expect(error.codigo).toBe("interno");
      expect(error.mensaje).toBe(MENSAJE_SIN_CONEXION);
    }
    expect((await errorDe(pedir("GET", "/api/yo"))).estado).toBe(502);
  });

  it("una respuesta 200 que no es JSON (página de Access) es interno", async () => {
    simularApi({ "GET /api/yo": { estado: 200, texto: "<!doctype html><title>Access</title>" } });
    const error = await errorDe(pedir("GET", "/api/yo"));
    expect(error.codigo).toBe("interno");
  });

  it("si fetch rechaza es un error de red con estado 0", async () => {
    simularApi({ "GET /api/yo": "red" });
    const error = await errorDe(pedir("GET", "/api/yo"));
    expect(error.codigo).toBe("red");
    expect(error.estado).toBe(0);
    expect(error.mensaje).toBe("No se pudo conectar con el servidor. Inténtalo de nuevo.");
  });

  it("manda Content-Type JSON solo cuando hay cuerpo, y nunca encabezados X-Dev", async () => {
    const { llamadas } = simularApi({
      "POST /api/sesion": { estado: 200, cuerpo: {} },
      "GET /api/yo": { estado: 200, cuerpo: {} },
    });
    await pedir("POST", "/api/sesion", { correo: "a@b.mx", contrasena: "x" });
    await pedir("GET", "/api/yo");
    expect(llamadas[0].encabezados.get("Content-Type")).toBe("application/json");
    expect(llamadas[0].cuerpo).toEqual({ correo: "a@b.mx", contrasena: "x" });
    expect(llamadas[1].encabezados.has("Content-Type")).toBe(false);
    for (const llamada of llamadas) {
      expect([...llamada.encabezados.keys()].some((k) => k.startsWith("x-dev"))).toBe(false);
    }
  });

  it("un 401 fuera de POST /api/sesion avisa al suscriptor; en POST /api/sesion no", async () => {
    const no401 = { error: { codigo: "no_autenticado", mensaje: "Inicia sesión para continuar" } };
    simularApi({
      "GET /api/hoy": { estado: 401, cuerpo: no401 },
      "POST /api/sesion": { estado: 401, cuerpo: no401 },
      "GET /api/yo": validacion("x"),
    });
    const suscriptor = vi.fn();
    const cancelar = alPerderSesion(suscriptor);

    await errorDe(pedir("POST", "/api/sesion", { correo: "a", contrasena: "b" }));
    await errorDe(pedir("GET", "/api/yo"));
    expect(suscriptor).not.toHaveBeenCalled();

    await errorDe(pedir("GET", "/api/hoy"));
    expect(suscriptor).toHaveBeenCalledTimes(1);

    cancelar();
    await errorDe(pedir("GET", "/api/hoy"));
    expect(suscriptor).toHaveBeenCalledTimes(1);
  });
});

describe("403 sin_permiso", () => {
  it("avisa al suscriptor solo con 403 sin_permiso, no con otro 403 ni con 401", async () => {
    simularApi({
      "GET /api/hoy": SIN_PERMISO,
      "POST /api/salud": { estado: 403, cuerpo: { error: { codigo: "otro", mensaje: "x" } } },
      "GET /api/yo": { estado: 401, cuerpo: { error: { codigo: "no_autenticado", mensaje: "x" } } },
    });
    const suscriptor = vi.fn();
    const cancelar = alSinPermiso(suscriptor);
    await errorDe(pedir("POST", "/api/salud"));
    await errorDe(pedir("GET", "/api/yo"));
    expect(suscriptor).not.toHaveBeenCalled();
    const error = await errorDe(pedir("GET", "/api/hoy"));
    expect([error.estado, error.codigo, error.mensaje]).toEqual([403, "sin_permiso", "No tienes permiso para hacer esto"]);
    expect(suscriptor).toHaveBeenCalledTimes(1);
    cancelar();
    await errorDe(pedir("GET", "/api/hoy"));
    expect(suscriptor).toHaveBeenCalledTimes(1);
  });
});

describe("redirección opaca (sesión de Access caducada)", () => {
  // La preparación común ya cargó `cliente` con el `navegador` real: para que use el simulado
  // se vuelve a importar en limpio.
  async function clienteNuevo() {
    vi.resetModules();
    const navegador = await import("../navegador");
    const cliente = await import("./cliente");
    return { recargar: vi.mocked(navegador.recargarPagina), ...cliente };
  }

  async function fallo(promesa: Promise<unknown>): Promise<{ estado: number; codigo: string; mensaje: string }> {
    try {
      await promesa;
    } catch (error) {
      return error as { estado: number; codigo: string; mensaje: string };
    }
    throw new Error("La petición no falló");
  }

  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    sessionStorage.clear();
  });

  it("pide con redirect: manual", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: {} } });
    await pedir("GET", "/api/yo");
    expect(llamadas[0].redireccion).toBe("manual");
  });

  it("recarga la página una vez y devuelve el error de conexión; otra en menos de 30 s no recarga", async () => {
    const { pedir: pedirNuevo, recargar } = await clienteNuevo();
    const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    simularApi({ "GET /api/hoy": "redireccion" });
    const primero = await fallo(pedirNuevo("GET", "/api/hoy"));
    expect([primero.estado, primero.codigo, primero.mensaje]).toEqual([0, "red", MENSAJE_SIN_CONEXION]);
    expect(recargar).toHaveBeenCalledTimes(1);
    ahora.mockReturnValue(1_000_000 + 29_000);
    expect((await fallo(pedirNuevo("GET", "/api/hoy"))).codigo).toBe("red");
    expect(recargar).toHaveBeenCalledTimes(1);
    // Pasados 30 s desde la última recarga, vuelve a intentarlo.
    ahora.mockReturnValue(1_000_000 + 31_000);
    await fallo(pedirNuevo("GET", "/api/hoy"));
    expect(recargar).toHaveBeenCalledTimes(2);
    expect(sessionStorage.getItem(MARCA_RECARGA_ACCESS)).toBe(String(1_000_000 + 31_000));
  });

  it("sin sessionStorage (no hay cómo evitar un bucle) no recarga", async () => {
    const { pedir: pedirNuevo, recargar } = await clienteNuevo();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("bloqueado");
    });
    simularApi({ "GET /api/hoy": "redireccion" });
    expect((await fallo(pedirNuevo("GET", "/api/hoy"))).codigo).toBe("red");
    expect(recargar).not.toHaveBeenCalled();
  });
});

const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const RUTA_XLSX = "/api/reportes/xlsx?desde=2026-09-01&hasta=2026-09-03";

/** Un .xlsx simulado: un zip empieza con "PK". */
function libroSimulado(nombre = "kairos-2026-09-01-a-2026-09-03.xlsx") {
  return {
    estado: 200,
    texto: "PK\u0003\u0004contenido",
    tipo: TIPO_XLSX,
    encabezados: { "Content-Disposition": `attachment; filename="${nombre}"` },
  };
}

describe("descargar", () => {
  it("devuelve el archivo y el nombre de Content-Disposition, con las mismas opciones que pedir", async () => {
    const { llamadas } = simularApi({ [`GET ${RUTA_XLSX}`]: libroSimulado() });
    const { blob, nombre } = await descargar(RUTA_XLSX);
    expect(nombre).toBe("kairos-2026-09-01-a-2026-09-03.xlsx");
    expect(blob.type).toBe(TIPO_XLSX);
    expect(await blob.text()).toBe("PK\u0003\u0004contenido");
    expect([llamadas[0].metodo, llamadas[0].credenciales, llamadas[0].redireccion]).toEqual(["GET", "same-origin", "manual"]);
  });

  it("con 422 lanza ErrorApi con su campo", async () => {
    simularApi({ [`GET ${RUTA_XLSX}`]: validacion("El periodo no puede pasar de 366 días", "hasta") });
    const error = await errorDe(descargar(RUTA_XLSX));
    expect([error.estado, error.codigo, error.campo, error.mensaje]).toEqual([422, "validacion", "hasta", "El periodo no puede pasar de 366 días"]);
  });

  it("un 401 avisa al suscriptor y un 403 sin_permiso también, como en pedir", async () => {
    simularApi({
      "GET /api/reportes/xlsx?a=1": { estado: 401, cuerpo: { error: { codigo: "no_autenticado", mensaje: "Inicia sesión para continuar" } } },
      "GET /api/reportes/xlsx?a=2": SIN_PERMISO,
    });
    const caducar = vi.fn();
    const negar = vi.fn();
    const cancelar = [alPerderSesion(caducar), alSinPermiso(negar)];
    expect((await errorDe(descargar("/api/reportes/xlsx?a=1"))).estado).toBe(401);
    expect((await errorDe(descargar("/api/reportes/xlsx?a=2"))).codigo).toBe("sin_permiso");
    expect([caducar.mock.calls.length, negar.mock.calls.length]).toEqual([1, 1]);
    cancelar.forEach((c) => c());
  });

  it("una página HTML con 200 (inicio de Access) no se da por archivo: es interno", async () => {
    simularApi({ [`GET ${RUTA_XLSX}`]: { estado: 200, texto: "<!doctype html><title>Access</title>" } });
    const error = await errorDe(descargar(RUTA_XLSX));
    expect([error.codigo, error.mensaje]).toEqual(["interno", MENSAJE_SIN_CONEXION]);
  });

  it("sin nombre en Content-Disposition usa «descarga»", async () => {
    simularApi({ [`GET ${RUTA_XLSX}`]: { estado: 200, texto: "PK", tipo: TIPO_XLSX, encabezados: { "Content-Disposition": "attachment" } } });
    expect((await descargar(RUTA_XLSX)).nombre).toBe("descarga");
  });

  it("si fetch rechaza es un error de red", async () => {
    simularApi({ [`GET ${RUTA_XLSX}`]: "red" });
    expect((await errorDe(descargar(RUTA_XLSX))).codigo).toBe("red");
  });

  it("con cuerpo manda POST con JSON y entrega también los encabezados", async () => {
    const { llamadas } = simularApi({
      "POST /api/respaldo": { estado: 200, texto: "PRAGMA defer_foreign_keys=TRUE;", tipo: "application/sql", encabezados: { "Content-Disposition": 'attachment; filename="kairos-respaldo-2026-12-24.sql"', "X-Respaldo-Filas": "12" } },
    });
    const { blob, nombre, encabezados } = await descargar("/api/respaldo", { contrasena: "secreta" });
    expect([nombre, await blob.text(), encabezados.get("X-Respaldo-Filas")]).toEqual(["kairos-respaldo-2026-12-24.sql", "PRAGMA defer_foreign_keys=TRUE;", "12"]);
    expect([llamadas[0].metodo, llamadas[0].cuerpo, llamadas[0].encabezados.get("Content-Type"), llamadas[0].credenciales, llamadas[0].redireccion]).toEqual([
      "POST",
      { contrasena: "secreta" },
      "application/json",
      "same-origin",
      "manual",
    ]);
  });

  it("con cuerpo, un 200 sin attachment tampoco se da por archivo", async () => {
    simularApi({ "POST /api/respaldo": { estado: 200, texto: "<!doctype html><title>Access</title>" } });
    const error = await errorDe(descargar("/api/respaldo", { contrasena: "secreta" }));
    expect([error.codigo, error.mensaje]).toEqual(["interno", MENSAJE_SIN_CONEXION]);
  });

  it("con cuerpo, un 422 lanza ErrorApi con su campo", async () => {
    simularApi({ "POST /api/respaldo": validacion("Código incorrecto", "codigo_totp") });
    const error = await errorDe(descargar("/api/respaldo", { contrasena: "secreta", codigo_totp: "000000" }));
    expect([error.estado, error.campo]).toEqual([422, "codigo_totp"]);
  });
});

describe("descargar con redirección opaca (Punto de revisión 5)", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    sessionStorage.clear();
  });

  it("recarga para volver a entrar por Access y no devuelve ningún archivo", async () => {
    vi.resetModules();
    const navegador = await import("../navegador");
    const cliente = await import("./cliente");
    const recargar = vi.mocked(navegador.recargarPagina);
    simularApi({ [`GET ${RUTA_XLSX}`]: "redireccion" });
    let resultado: unknown = "sin resolver";
    let error: unknown;
    try {
      resultado = await cliente.descargar(RUTA_XLSX);
    } catch (e) {
      error = e;
    }
    expect(resultado).toBe("sin resolver");
    expect(error).toBeInstanceOf(cliente.ErrorApi);
    expect([(error as ErrorApi).estado, (error as ErrorApi).codigo, (error as ErrorApi).mensaje]).toEqual([0, "red", MENSAJE_SIN_CONEXION]);
    expect(recargar).toHaveBeenCalledTimes(1);
  });
});
