// Sesión propia: inicio y cierre, guardia de sesión, modo restringido, contraseña y TOTP.
// Cada prueba siembra sus propios usuarios; el tiempo se simula con X-Dev-Ahora.
import { createDecipheriv, createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { URL_MCP_PRUEBA } from "./base";
import { lit, sql, sqlVarias } from "./bd";
import { parCliente } from "./push-simulado";
import {
  CONTRASENA_PRUEBA,
  activarTotp,
  base32ABytes,
  codigoTotp,
  cookieDe,
  iniciarSesion,
  instante,
  PASO_TOTP_MS,
  pedir,
  secretoDeUri,
  sembrarEquipo,
  sembrarUsuario,
  sesionAdmin,
} from "./semillas";

const SEG = 1000;
const MIN = 60 * SEG;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const MALA = "contraseña equivocada 1";
const NUEVA = "otra contraseña nueva 2026";
const ERROR_401 = {
  error: { codigo: "no_autenticado", mensaje: "Correo o contraseña incorrectos" },
};

/** Las pruebas con Argon2 en wasm hacen varias verificaciones seguidas. */
const LENTA = 60_000;

function iniciar(correo: string, cuerpo: unknown, ahora?: number, accessCorreo = correo) {
  return pedir("POST", "/api/sesion", { correo: accessCorreo, cuerpo, ahora });
}

async function errorDe(respuesta: Response): Promise<{ codigo: string; mensaje: string; campo?: string }> {
  return (await respuesta.json()).error;
}

/** Clave AES de prueba (bytes 0..31), la misma que pasa el globalSetup en CLAVE_TOTP. */
const CLAVE_TOTP_PRUEBA = Buffer.from([...Array(32).keys()]);

/** Descifra `totp_secreto_cifrado` (base64 de nonce || cifrado || etiqueta). */
function descifrarSecreto(cifrado: string): Buffer {
  const bytes = Buffer.from(cifrado, "base64");
  const descifrador = createDecipheriv("aes-256-gcm", CLAVE_TOTP_PRUEBA, bytes.subarray(0, 12));
  descifrador.setAuthTag(bytes.subarray(bytes.length - 16));
  return Buffer.concat([descifrador.update(bytes.subarray(12, bytes.length - 16)), descifrador.final()]);
}

/** Hash de un código de recuperación igual que `recuperacion::hash`. */
function hashRecuperacion(codigo: string): string {
  return createHash("sha256").update(codigo.replaceAll("-", "").toLowerCase()).digest("hex");
}

function intentos(usuarioId: number): { intentos_fallidos: unknown; bloqueado_hasta: unknown } {
  const [fila] = sql(`SELECT intentos_fallidos, bloqueado_hasta FROM usuarios WHERE id = ${lit(usuarioId)}`);
  return { intentos_fallidos: fila.intentos_fallidos, bloqueado_hasta: fila.bloqueado_hasta };
}

function cuenta(respuestas: Response[]): Record<number, number> {
  const total: Record<number, number> = {};
  for (const r of respuestas) total[r.status] = (total[r.status] ?? 0) + 1;
  return total;
}

/** `sesiones.id` de una cookie `__Host-sesion=...` (SHA-256 en hexadecimal de su valor). */
function idDeCookie(cookie: string): string {
  return createHash("sha256").update(cookie.slice("__Host-sesion=".length)).digest("hex");
}

/** Detalles (ya leídos como JSON) de las filas `accion` del usuario, en orden. */
function detalles(usuarioId: number, accion: string): unknown[] {
  return sql(
    `SELECT detalle FROM auditoria WHERE usuario_id = ${lit(usuarioId)} AND accion = ${lit(accion)} ORDER BY id`,
  ).map((f) => JSON.parse(String(f.detalle)));
}

function auditoria(usuarioId: number): string[] {
  return sql(
    `SELECT accion FROM auditoria WHERE usuario_id = ${lit(usuarioId)} ORDER BY id`,
  ).map((f) => String(f.accion));
}

describe("POST /api/sesion", () => {
  it("inicio correcto → 200, Set-Cookie seguro y el cuerpo de GET /api/yo", async () => {
    const equipo = sembrarEquipo("Ventas de la sesión");
    const u = sembrarUsuario({ nombre: "Ana", rol: "jefe", equipoId: equipo });
    const respuesta = await iniciar(u.correo, { correo: ` ${u.correo.toUpperCase()} `, contrasena: CONTRASENA_PRUEBA });
    expect(respuesta.status).toBe(200);
    const setCookie = respuesta.headers.get("set-cookie") ?? "";
    expect(setCookie).toMatch(/^__Host-sesion=[A-Za-z0-9_-]{43}; /);
    for (const atributo of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/", "Max-Age=604800"]) {
      expect(setCookie).toContain(atributo);
    }
    const esperado = {
      id: u.id,
      nombre: "Ana",
      correo: u.correo,
      rol: "jefe",
      equipo_id: equipo,
      equipo_nombre: "Ventas de la sesión",
      debe_cambiar_contrasena: false,
      totp_activo: false,
      totp_requerido: false,
      sesion_confiable_hasta: null,
      // `URL_MCP` con que arranca el Worker de las pruebas (global-setup.ts), más `/mcp`.
      url_mcp: `${URL_MCP_PRUEBA}/mcp`,
    };
    expect(await respuesta.json()).toEqual(esperado);

    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie: cookieDe(respuesta) });
    expect(yo.status).toBe(200);
    expect(await yo.json()).toEqual(esperado);

    // En la base se guarda el hash de la cookie, no su valor.
    const valor = cookieDe(respuesta).slice("__Host-sesion=".length);
    const filas = sql(`SELECT id FROM sesiones WHERE usuario_id = ${lit(u.id)}`);
    expect(filas).toHaveLength(1);
    expect(filas[0].id).toMatch(/^[0-9a-f]{64}$/);
    expect(filas[0].id).not.toBe(valor);
    expect(auditoria(u.id)).toEqual(["sesion.inicio"]);
  });

  it("cuerpo inválido o campos faltantes → 422 validacion", async () => {
    const correo = "nadie-validacion@pruebas.mx";
    const sinContrasena = await iniciar(correo, { correo });
    expect(sinContrasena.status).toBe(422);
    expect(await errorDe(sinContrasena)).toMatchObject({ codigo: "validacion", campo: "contrasena" });
    const correoNumero = await iniciar(correo, { correo: 3, contrasena: "x" });
    expect((await errorDe(correoNumero)).campo).toBe("correo");
    const noJson = await fetch(`http://127.0.0.1:8799/api/sesion`, {
      method: "POST",
      headers: { "X-Dev-Correo": correo, Origin: "http://127.0.0.1:8799" },
      body: "{no es json",
    });
    expect(noJson.status).toBe(422);
    expect((await errorDe(noJson)).codigo).toBe("validacion");
  });

  it("correo distinto al de Access, cuenta inexistente o contraseña mala → el mismo 401", async () => {
    const u = sembrarUsuario();
    const otro = sembrarUsuario();
    const correoAjeno = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, undefined, otro.correo);
    const inexistente = await iniciar("no-existe@pruebas.mx", { correo: "no-existe@pruebas.mx", contrasena: CONTRASENA_PRUEBA });
    const mala = await iniciar(u.correo, { correo: u.correo, contrasena: MALA });
    for (const respuesta of [correoAjeno, inexistente, mala]) {
      expect(respuesta.status).toBe(401);
      expect(respuesta.headers.get("set-cookie")).toBeNull();
      expect(await respuesta.json()).toEqual(ERROR_401);
    }
  }, LENTA);

  it("usuario desactivado no inicia sesión (401) y su sesión abierta deja de servir", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    sql(`UPDATE usuarios SET activo = 0 WHERE id = ${lit(u.id)}`);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie });
    expect(yo.status).toBe(401);
    const inicio = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    expect(inicio.status).toBe(401);
    expect(await inicio.json()).toEqual(ERROR_401);
  }, LENTA);

  it("5 contraseñas malas bloquean; la sexta da 423 aun con la correcta; el bloqueo no se prolonga", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    for (let i = 1; i <= 5; i++) {
      const r = await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t + i * SEG);
      expect(r.status, `intento ${i}`).toBe(401);
    }
    const sexta = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + 6 * SEG);
    expect(sexta.status).toBe(423);
    expect((await errorDe(sexta)).codigo).toBe("bloqueado");
    // Un intento a los 10 minutos tampoco entra ni prolonga el bloqueo.
    const bloqueo = intentos(u.id);
    expect(bloqueo.bloqueado_hasta).toBe(instante(t + 5 * SEG + 15 * MIN));
    const durante = await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t + 10 * MIN);
    expect(durante.status).toBe(423);
    // Un fallo durante el bloqueo no lo borra, no lo prolonga y no cuenta.
    expect(intentos(u.id)).toEqual(bloqueo);
    // El quinto fallo fue en t + 5 s: a los 15 min y 1 s de él ya entra.
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t + 5 * SEG + 15 * MIN + SEG);
    const acciones = auditoria(u.id);
    expect(acciones.filter((a) => a === "sesion.fallo")).toHaveLength(5);
    expect(acciones.filter((a) => a === "sesion.bloqueo")).toHaveLength(1);
    expect(acciones.at(-1)).toBe("sesion.inicio");
    const fila = sql(`SELECT intentos_fallidos, bloqueado_hasta FROM usuarios WHERE id = ${lit(u.id)}`)[0];
    expect(fila).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
  }, LENTA);
});

describe("sesión condicionada al hash verificado", () => {
  it("si la contraseña cambia entre la verificación y la inserción, no se crea la sesión (401)", async () => {
    const u = sembrarUsuario();
    // Trigger SOLO de esta prueba: cuando el lote del inicio de sesión reinicia el contador
    // (1 → 0, después de verificar Argon2), cambia el hash en ese mismo instante. Así se
    // reproduce, sin carreras, un restablecimiento que llega entre la lectura y la inserción.
    // (`reservar_intento` hace 0 → 1 antes de verificar y no lo dispara.)
    sql(`CREATE TRIGGER prueba_cambia_hash AFTER UPDATE OF intentos_fallidos ON usuarios
         WHEN NEW.id = ${lit(u.id)} AND OLD.intentos_fallidos = 1 AND NEW.intentos_fallidos = 0
         BEGIN UPDATE usuarios SET hash_contrasena = 'cambiado-en-prueba' WHERE id = ${lit(u.id)}; END`);
    let respuesta: Response | undefined;
    let comprobacion: Array<Array<Record<string, unknown>>> = [];
    try {
      respuesta = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    } finally {
      comprobacion = sqlVarias(
        `DROP TRIGGER IF EXISTS prueba_cambia_hash;
         SELECT hash_contrasena, (SELECT count(*) FROM sesiones WHERE usuario_id = ${lit(u.id)}) AS sesiones
         FROM usuarios WHERE id = ${lit(u.id)};
         SELECT detalle FROM auditoria WHERE usuario_id = ${lit(u.id)} ORDER BY id`,
      );
    }
    expect(respuesta?.status).toBe(401);
    expect(respuesta?.headers.get("set-cookie")).toBeNull();
    expect(await respuesta?.json()).toEqual(ERROR_401);
    const [, [fila], auditoriaU] = comprobacion;
    expect(fila).toEqual({ hash_contrasena: "cambiado-en-prueba", sesiones: 0 });
    expect(auditoriaU.map((f) => JSON.parse(String(f.detalle)).motivo)).toEqual(["cuenta_cambiada"]);
  }, LENTA);
});

describe("origen de las peticiones que modifican", () => {
  it("POST con Origin ajeno o sin Origin → 403 sin_permiso", async () => {
    const u = sembrarUsuario();
    const cuerpo = { correo: u.correo, contrasena: CONTRASENA_PRUEBA };
    for (const origen of ["https://otro.mx", "http://127.0.0.1:8799.evil.com", "null", null]) {
      const r = await pedir("POST", "/api/sesion", { correo: u.correo, cuerpo, origen });
      expect(r.status, String(origen)).toBe(403);
      expect((await errorDe(r)).codigo).toBe("sin_permiso");
    }
  });
});

describe("guardia de sesión", () => {
  it("GET /api/yo sin cookie o con una cookie inventada → 401", async () => {
    const u = sembrarUsuario();
    const sinCookie = await pedir("GET", "/api/yo", { correo: u.correo });
    expect(sinCookie.status).toBe(401);
    const inventada = await pedir("GET", "/api/yo", {
      correo: u.correo,
      cookie: "otra=1; __Host-sesion=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });
    expect(inventada.status).toBe(401);
    expect((await errorDe(inventada)).codigo).toBe("no_autenticado");
  });

  it("la cookie de una persona no sirve con el correo de Access de otra", async () => {
    const u = sembrarUsuario();
    const otro = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const r = await pedir("GET", "/api/yo", { correo: otro.correo, cookie });
    expect(r.status).toBe(401);
  });

  it("vence tras 8 h sin uso: 7 h 59 min → 200, 8 h y 1 s → 401 y se borra", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const uso = t + 7 * HORA + 59 * MIN;
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: uso })).status).toBe(200);
    // El uso anterior renovó la inactividad.
    const vencida = await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: uso + 8 * HORA + SEG });
    expect(vencida.status).toBe(401);
    expect(sql(`SELECT id FROM sesiones WHERE usuario_id = ${lit(u.id)}`)).toHaveLength(0);
  });

  it("una sesión sin uso desde hace 9 h → 401", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: t + 9 * HORA })).status).toBe(401);
  });

  it("más de 7 días → 401 aunque se haya usado hace poco", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    sql(`UPDATE sesiones SET ultimo_uso_en = ${lit(instante(t + 7 * DIA - HORA))}
         WHERE usuario_id = ${lit(u.id)}`);
    const antes = await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: t + 7 * DIA - MIN });
    expect(antes.status).toBe(200);
    const despues = await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: t + 7 * DIA + SEG });
    expect(despues.status).toBe(401);
  });

  it("tras DELETE /api/sesion la cookie ya no sirve", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const cierre = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie });
    expect(cierre.status).toBe(200);
    expect(await cierre.json()).toEqual({ ok: true });
    expect(cierre.headers.get("set-cookie")).toBe(
      "__Host-sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0",
    );
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    expect((await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie })).status).toBe(401);
  });

  it("con sesión, una ruta que no existe responde 404", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const r = await pedir("GET", "/api/no-existe", { correo: u.correo, cookie });
    expect(r.status).toBe(404);
  });
});

describe("cambio de contraseña y modo restringido", () => {
  it("debe_cambiar_contrasena: 403 en GET /api/hoy hasta cambiarla; luego 200", async () => {
    const u = sembrarUsuario({ debeCambiarContrasena: true });
    const cookie = await iniciarSesion(u.correo);
    const hoy = await pedir("GET", "/api/hoy", { correo: u.correo, cookie });
    expect(hoy.status).toBe(403);
    expect((await errorDe(hoy)).codigo).toBe("sin_permiso");
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie });
    expect(yo.status).toBe(200);
    expect((await yo.json()).debe_cambiar_contrasena).toBe(true);

    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo,
      cookie,
      cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
    });
    expect(cambio.status).toBe(200);
    expect((await cambio.json()).debe_cambiar_contrasena).toBe(false);
    const despues = await pedir("GET", "/api/hoy", { correo: u.correo, cookie });
    expect(despues.status).toBe(200);
  }, LENTA);

  it("validaciones: actual incorrecta (cuenta intento), nueva corta, nueva igual", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const cambiar = (cuerpo: unknown) =>
      pedir("POST", "/api/yo/contrasena", { correo: u.correo, cookie, cuerpo });

    const actualMala = await cambiar({ actual: MALA, nueva: NUEVA });
    expect(actualMala.status).toBe(422);
    expect((await errorDe(actualMala)).campo).toBe("actual");
    const fila = sql(`SELECT intentos_fallidos FROM usuarios WHERE id = ${lit(u.id)}`)[0];
    expect(fila.intentos_fallidos).toBe(1);

    const corta = await cambiar({ actual: CONTRASENA_PRUEBA, nueva: "corta" });
    expect(corta.status).toBe(422);
    expect(await errorDe(corta)).toMatchObject({
      campo: "nueva",
      mensaje: "La contraseña debe tener al menos 12 caracteres",
    });
    const igual = await cambiar({ actual: CONTRASENA_PRUEBA, nueva: CONTRASENA_PRUEBA });
    expect(igual.status).toBe(422);
    expect((await errorDe(igual)).campo).toBe("nueva");
  }, LENTA);

  it("cambiar la contraseña cierra las demás sesiones y conserva la actual", async () => {
    const u = sembrarUsuario();
    const actual = await iniciarSesion(u.correo);
    const otra = await iniciarSesion(u.correo);
    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo,
      cookie: actual,
      cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
    });
    expect(cambio.status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: actual })).status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: otra })).status).toBe(401);
    // La nueva sirve para entrar; la anterior ya no.
    await iniciarSesion(u.correo, NUEVA);
    const vieja = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    expect(vieja.status).toBe(401);
    expect(auditoria(u.id)).toContain("contrasena.cambio");
  }, LENTA);

  it("cambiar la contraseña desde otra sesión cierra la confiable y conserva la que cambió", async () => {
    const u = sembrarUsuario();
    const confiable = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, confiar: true });
    expect(confiable.status).toBe(200);
    const cookieConfiable = cookieDe(confiable);
    const actual = await iniciarSesion(u.correo);
    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo,
      cookie: actual,
      cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
    });
    expect(cambio.status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: actual })).status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: cookieConfiable })).status).toBe(401);
  }, LENTA);
});

describe("TOTP", () => {
  it("flujo completo: activar, iniciar sin código (422), con TOTP, con recuperación una sola vez", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);

    // Código incorrecto al activar → 422, cuenta intento y no activa.
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    expect(inicio.status).toBe(200);
    const { uri } = await inicio.json();
    expect(uri).toMatch(/^otpauth:\/\/totp\/Kairos:/);
    const secreto = new URL(uri).searchParams.get("secret") ?? "";
    const correcto = codigoTotp(secreto, t);
    const incorrecto = correcto === "000000" ? "111111" : "000000";
    const mal = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { codigo: incorrecto, contrasena: CONTRASENA_PRUEBA } });
    expect(mal.status).toBe(422);
    expect(await errorDe(mal)).toMatchObject({ campo: "codigo", mensaje: "El código no es correcto" });
    expect(sql(`SELECT totp_activo, intentos_fallidos FROM usuarios WHERE id = ${lit(u.id)}`)[0])
      .toEqual({ totp_activo: 0, intentos_fallidos: 1 });

    const bien = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { codigo: correcto, contrasena: CONTRASENA_PRUEBA } });
    expect(bien.status).toBe(200);
    const codigos: string[] = (await bien.json()).codigos_recuperacion;
    expect(codigos).toHaveLength(10);
    expect(new Set(codigos).size).toBe(10);
    for (const c of codigos) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    // Ya activo: otra activación es conflicto.
    expect((await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t })).status).toBe(409);
    // En la base solo hay hashes.
    const guardados = sql(`SELECT hash_codigo FROM codigos_recuperacion WHERE usuario_id = ${lit(u.id)}`);
    expect(guardados).toHaveLength(10);
    for (const f of guardados) expect(codigos).not.toContain(f.hash_codigo);

    // La activación correcta reinició el contador.
    expect(intentos(u.id).intentos_fallidos).toBe(0);
    // Sin código → 422 en codigo; la contraseña era correcta, así que el intento reservado
    // se devuelve y no cuenta.
    const sinCodigo = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + MIN);
    expect(sinCodigo.status).toBe(422);
    expect(await errorDe(sinCodigo)).toEqual({
      codigo: "validacion",
      mensaje: "Ingresa tu código de verificación",
      campo: "codigo",
    });
    expect(intentos(u.id).intentos_fallidos).toBe(0);
    // Código TOTP incorrecto → mismo 401 que una contraseña mala, y cuenta.
    const t2 = t + 2 * MIN;
    const otroCodigo = codigoTotp(secreto, t2) === "000000" ? "111111" : "000000";
    const totpMal = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo: otroCodigo }, t2);
    expect(totpMal.status).toBe(401);
    expect(await totpMal.json()).toEqual(ERROR_401);
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    // Con el código del momento → 200 y el contador vuelve a 0.
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, codigoTotp(secreto, t2), t2);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });

    // Cada código de recuperación sirve una sola vez (en mayúsculas también vale).
    for (const [i, c] of codigos.entries()) {
      const ahora = t + 3 * MIN + i * SEG;
      await iniciarSesion(u.correo, CONTRASENA_PRUEBA, i === 0 ? c.toUpperCase() : c, ahora);
      const repetido = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo: c }, ahora);
      expect(repetido.status, c).toBe(401);
    }
    const usados = sql(`SELECT count(*) AS n FROM codigos_recuperacion
                        WHERE usuario_id = ${lit(u.id)} AND usado_en IS NOT NULL`);
    expect(usados[0].n).toBe(10);
  }, 180_000);

  it("un código TOTP ya aceptado no vale otra vez: mismo 401 que uno incorrecto y cuenta", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    // `activarTotp` confirma con el código del paso anterior a `t`: ese ya quedó usado.
    const { secreto } = await activarTotp(u.correo, cookie, t);
    const conCodigo = (codigo: string, ahora: number) =>
      iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo }, ahora);

    const deLaActivacion = await conCodigo(codigoTotp(secreto, t - PASO_TOTP_MS), t);
    expect(deLaActivacion.status).toBe(401);
    expect(await deLaActivacion.json()).toEqual(ERROR_401);
    expect(intentos(u.id).intentos_fallidos).toBe(1);

    const codigo = codigoTotp(secreto, t);
    expect((await conCodigo(codigo, t)).status).toBe(200);
    expect(intentos(u.id).intentos_fallidos).toBe(0);
    // El mismo código unos segundos después, todavía dentro de su ventana → 401 y cuenta.
    const repetido = await conCodigo(codigo, t + 5 * SEG);
    expect(repetido.status).toBe(401);
    expect(await repetido.json()).toEqual(ERROR_401);
    expect(repetido.headers.get("set-cookie")).toBeNull();
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    expect(detalles(u.id, "sesion.fallo").at(-1)).toEqual({ motivo: "codigo" });
    // El del paso siguiente sí vale (es posterior al último aceptado).
    expect((await conCodigo(codigoTotp(secreto, t + PASO_TOTP_MS), t + 5 * SEG)).status).toBe(200);
    // Y uno de un paso anterior al último aceptado, aunque nunca se haya usado, ya no.
    const viejo = await conCodigo(codigoTotp(secreto, t), t + PASO_TOTP_MS);
    expect(viejo.status).toBe(401);
    expect(intentos(u.id).intentos_fallidos).toBe(1);
  }, LENTA);

  it("el mismo código en dos inicios simultáneos: solo uno entra", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const { secreto } = await activarTotp(u.correo, cookie, t);
    const cuerpo = { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo: codigoTotp(secreto, t) };
    const respuestas = await Promise.all([iniciar(u.correo, cuerpo, t), iniciar(u.correo, cuerpo, t)]);
    // En cualquier orden: una entra y la otra recibe el 401 de un código incorrecto. El contador
    // no se afirma: depende de si la ganadora lo reinició antes o después de la reserva de la otra.
    expect(respuestas.map((r) => r.status).sort()).toEqual([200, 401]);
    const perdedora = respuestas.find((r) => r.status === 401);
    expect(await perdedora?.json()).toEqual(ERROR_401);
    expect(perdedora?.headers.get("set-cookie")).toBeNull();
    expect(detalles(u.id, "sesion.fallo")).toEqual([{ motivo: "codigo" }]);
    expect(detalles(u.id, "sesion.inicio").filter((d) => (d as { segundo_factor?: string }).segundo_factor === "totp"))
      .toHaveLength(1);
  }, LENTA);

  it("un secreto nuevo empieza sin último paso: tras desactivar o restablecer, su primer código vale", async () => {
    const admin = await sesionAdmin();
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const reactivar = async (como: string) => {
      const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
      expect(inicio.status, como).toBe(200);
      const secreto = secretoDeUri((await inicio.json()).uri);
      // El paso actual: menor que el último aceptado del secreto anterior (el siguiente).
      const r = await pedir("POST", "/api/yo/totp", {
        correo: u.correo, cookie, ahora: t, cuerpo: { codigo: codigoTotp(secreto, t), contrasena: CONTRASENA_PRUEBA },
      });
      expect(r.status, como).toBe(200);
      return secreto;
    };
    const primero = await reactivar("primera activación");
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, codigoTotp(primero, t + PASO_TOTP_MS), t);
    const desactivar = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: CONTRASENA_PRUEBA } });
    expect(desactivar.status).toBe(200);
    expect(sql(`SELECT totp_ultimo_paso FROM usuarios WHERE id = ${lit(u.id)}`)[0].totp_ultimo_paso).toBeNull();
    const segundo = await reactivar("tras desactivar");
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, codigoTotp(segundo, t + PASO_TOTP_MS), t);
    const restablecer = await pedir("POST", `/api/usuarios/${u.id}/restablecer`, {
      correo: admin.correo, cookie: admin.cookie, cuerpo: { que: "totp" },
    });
    expect(restablecer.status).toBe(200);
    expect(sql(`SELECT totp_ultimo_paso FROM usuarios WHERE id = ${lit(u.id)}`)[0].totp_ultimo_paso).toBeNull();
    // El restablecimiento cierra las sesiones: se entra otra vez (sin TOTP) y se reactiva.
    const otra = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie: otra, ahora: t });
    const tercero = secretoDeUri((await inicio.json()).uri);
    const r = await pedir("POST", "/api/yo/totp", {
      correo: u.correo, cookie: otra, ahora: t, cuerpo: { codigo: codigoTotp(tercero, t), contrasena: CONTRASENA_PRUEBA },
    });
    expect(r.status).toBe(200);
  }, LENTA);

  it("rol con TOTP obligatorio (admin): restringido hasta activarlo y no puede desactivarlo", async () => {
    const u = sembrarUsuario({ rol: "admin" });
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: t });
    expect(await yo.json()).toMatchObject({ rol: "admin", totp_requerido: true, totp_activo: false });
    expect((await pedir("GET", "/api/hoy", { correo: u.correo, cookie, ahora: t })).status).toBe(403);
    // DELETE /api/yo/totp no está entre las rutas del modo restringido.
    const borrarAntes = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: CONTRASENA_PRUEBA } });
    expect(borrarAntes.status).toBe(403);

    await activarTotp(u.correo, cookie, t);
    expect((await pedir("GET", "/api/hoy", { correo: u.correo, cookie, ahora: t })).status).toBe(200);
    const borrar = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: CONTRASENA_PRUEBA } });
    expect(borrar.status).toBe(403);
    expect((await errorDe(borrar)).codigo).toBe("sin_permiso");
    // El cierre de sesión sí se permite siempre.
    expect((await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie, ahora: t })).status).toBe(200);
  }, LENTA);

  it("rol con TOTP opcional (miembro): sin restricción y puede desactivarlo con su contraseña", async () => {
    const u = sembrarUsuario({ rol: "miembro" });
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    expect((await pedir("GET", "/api/hoy", { correo: u.correo, cookie, ahora: t })).status).toBe(200);
    await activarTotp(u.correo, cookie, t);

    const mala = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: MALA } });
    expect(mala.status).toBe(422);
    expect((await errorDe(mala)).campo).toBe("contrasena");
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    const bien = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: CONTRASENA_PRUEBA } });
    expect(bien.status).toBe(200);
    expect(await bien.json()).toMatchObject({ totp_activo: false, totp_requerido: false });
    expect(intentos(u.id).intentos_fallidos).toBe(0);
    const fila = sql(`SELECT totp_activo, totp_secreto_cifrado,
                       (SELECT count(*) FROM codigos_recuperacion WHERE usuario_id = ${lit(u.id)}) AS codigos
                     FROM usuarios WHERE id = ${lit(u.id)}`)[0];
    expect(fila).toEqual({ totp_activo: 0, totp_secreto_cifrado: null, codigos: 0 });
    // Ya sin TOTP, entra solo con la contraseña.
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t + MIN);
  }, LENTA);
});

describe("contraseña correcta sin código: el intento se devuelve", () => {
  /** Cuenta con TOTP activo, sin sesiones abiertas y con el contador en 0. */
  async function conTotp(t: number): Promise<{ id: number; correo: string; secreto: string }> {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const { secreto } = await activarTotp(u.correo, cookie, t);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
    return { ...u, secreto };
  }

  it("4 contraseñas malas, la correcta sin código (422) y luego con el código → 200, no 423", async () => {
    const t = Date.now();
    const u = await conTotp(t);
    for (let i = 1; i <= 4; i++) {
      const r = await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t + i * SEG);
      expect(r.status, `intento ${i}`).toBe(401);
    }
    // Esta reserva es la quinta y bloquea; al ser la contraseña correcta se deshace.
    const sinCodigo = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + 5 * SEG);
    expect(sinCodigo.status).toBe(422);
    expect((await errorDe(sinCodigo)).campo).toBe("codigo");
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 4, bloqueado_hasta: null });
    const conCodigo = await iniciar(
      u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo: codigoTotp(u.secreto, t + 6 * SEG) }, t + 6 * SEG,
    );
    expect(conCodigo.status).toBe(200);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
    expect(auditoria(u.id)).not.toContain("sesion.bloqueo");
  }, LENTA);

  it("10 veces seguidas la correcta sin código → siempre 422 y el contador no crece", async () => {
    const t = Date.now();
    const u = await conTotp(t);
    for (let i = 1; i <= 10; i++) {
      const r = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + i * SEG);
      expect(r.status, `vez ${i}`).toBe(422);
    }
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
  }, 120_000);

  it("la contraseña mala sigue contando y bloquea al quinto fallo; el código malo también cuenta", async () => {
    const t = Date.now();
    const u = await conTotp(t);
    const codigoMalo = codigoTotp(u.secreto, t + SEG) === "000000" ? "111111" : "000000";
    const conCodigoMalo = await iniciar(
      u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, codigo: codigoMalo }, t + SEG,
    );
    expect(conCodigoMalo.status).toBe(401);
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    // Una correcta sin código en medio no cambia la cuenta.
    const sinCodigo = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + 2 * SEG);
    expect(sinCodigo.status).toBe(422);
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    for (let i = 3; i <= 5; i++) {
      const r = await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t + i * SEG);
      expect(r.status, `intento ${i}`).toBe(401);
    }
    expect(intentos(u.id).intentos_fallidos).toBe(4);
    const quinto = await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t + 6 * SEG);
    expect(quinto.status).toBe(401);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: instante(t + 6 * SEG + 15 * MIN) });
    // Bloqueada: ni la correcta sin código pasa (423) ni devuelve nada.
    const despues = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA }, t + 7 * SEG);
    expect(despues.status).toBe(423);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: instante(t + 6 * SEG + 15 * MIN) });
  }, 120_000);
});

describe("bloqueo atómico de intentos", () => {
  it("20 inicios en paralelo con contraseña mala: como mucho 5 son 401 y el resto 423", async () => {
    const u = sembrarUsuario();
    const respuestas = await Promise.all(
      Array.from({ length: 20 }, () => iniciar(u.correo, { correo: u.correo, contrasena: MALA })),
    );
    const total = cuenta(respuestas);
    expect((total[401] ?? 0) + (total[423] ?? 0), JSON.stringify(total)).toBe(20);
    expect(total[401] ?? 0, JSON.stringify(total)).toBeLessThanOrEqual(5);
    expect(intentos(u.id).bloqueado_hasta).not.toBeNull();
    const correcta = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    expect(correcta.status).toBe(423);
  }, LENTA);

  it("en paralelo alternando las tres rutas que verifican: como mucho 5 cuentan y luego 423", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const peticiones = Array.from({ length: 21 }, (_, i) => {
      if (i % 3 === 0) return iniciar(u.correo, { correo: u.correo, contrasena: MALA });
      if (i % 3 === 1) {
        return pedir("POST", "/api/yo/contrasena", {
          correo: u.correo, cookie, cuerpo: { actual: MALA, nueva: NUEVA },
        });
      }
      return pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, cuerpo: { contrasena: MALA } });
    });
    const total = cuenta(await Promise.all(peticiones));
    const contadas = (total[401] ?? 0) + (total[422] ?? 0);
    expect(contadas + (total[423] ?? 0), JSON.stringify(total)).toBe(21);
    expect(contadas, JSON.stringify(total)).toBeLessThanOrEqual(5);
    expect(intentos(u.id).bloqueado_hasta).not.toBeNull();
    const correcta = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    expect(correcta.status).toBe(423);
  }, LENTA);

  it("con la cuenta bloqueada, las rutas /yo responden 423 sin comprobar ni contar", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    const secreto = (await inicio.json()).uri.match(/secret=([A-Z2-7]+)/)[1];
    const hasta = instante(t + 10 * MIN);
    sql(`UPDATE usuarios SET bloqueado_hasta = ${lit(hasta)} WHERE id = ${lit(u.id)}`);
    const casos = [
      pedir("POST", "/api/yo/contrasena", {
        correo: u.correo, cookie, ahora: t, cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
      }),
      pedir("POST", "/api/yo/totp", {
        correo: u.correo, cookie, ahora: t, cuerpo: { codigo: codigoTotp(secreto, t), contrasena: CONTRASENA_PRUEBA },
      }),
      pedir("DELETE", "/api/yo/totp", {
        correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: CONTRASENA_PRUEBA },
      }),
    ];
    for (const r of await Promise.all(casos)) {
      expect(r.status).toBe(423);
      expect((await errorDe(r)).codigo).toBe("bloqueado");
    }
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: hasta });
    expect(sql(`SELECT totp_activo FROM usuarios WHERE id = ${lit(u.id)}`)[0].totp_activo).toBe(0);
  }, LENTA);

  it("una contraseña de más de 256 caracteres es incorrecta (mismo 401 / 422) y cuenta", async () => {
    const u = sembrarUsuario();
    const enorme = CONTRASENA_PRUEBA + "x".repeat(300);
    const inicio = await iniciar(u.correo, { correo: u.correo, contrasena: enorme });
    expect(inicio.status).toBe(401);
    expect(await inicio.json()).toEqual(ERROR_401);
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    const cookie = await iniciarSesion(u.correo);
    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo, cookie, cuerpo: { actual: enorme, nueva: NUEVA },
    });
    expect(cambio.status).toBe(422);
    expect((await errorDe(cambio)).campo).toBe("actual");
    expect(intentos(u.id).intentos_fallidos).toBe(1);
  }, LENTA);
});

describe("contraseña al confirmar TOTP", () => {
  it("sin contraseña → 422 sin contar; incorrecta → 422 contrasena y cuenta; código malo → 422 codigo", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    // Generar el secreto no pide contraseña.
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: {} });
    expect(inicio.status).toBe(200);
    const secreto = secretoDeUri((await inicio.json()).uri);
    const correcto = codigoTotp(secreto, t);
    const incorrecto = correcto === "000000" ? "111111" : "000000";
    const confirmar = (cuerpo: unknown) => pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo });

    const sinContrasena = await confirmar({ codigo: correcto });
    expect(sinContrasena.status).toBe(422);
    expect((await errorDe(sinContrasena)).campo).toBe("contrasena");
    const contrasenaNumero = await confirmar({ codigo: correcto, contrasena: 3 });
    expect((await errorDe(contrasenaNumero)).campo).toBe("contrasena");
    expect(intentos(u.id).intentos_fallidos).toBe(0);

    const mala = await confirmar({ codigo: correcto, contrasena: MALA });
    expect(mala.status).toBe(422);
    expect(await errorDe(mala)).toMatchObject({ campo: "contrasena", mensaje: "La contraseña no es correcta" });
    expect(intentos(u.id).intentos_fallidos).toBe(1);
    const codigoMalo = await confirmar({ codigo: incorrecto, contrasena: CONTRASENA_PRUEBA });
    expect(codigoMalo.status).toBe(422);
    expect((await errorDe(codigoMalo)).campo).toBe("codigo");
    expect(intentos(u.id).intentos_fallidos).toBe(2);
    expect(sql(`SELECT totp_activo FROM usuarios WHERE id = ${lit(u.id)}`)[0].totp_activo).toBe(0);

    const bien = await confirmar({ codigo: correcto, contrasena: CONTRASENA_PRUEBA });
    expect(bien.status).toBe(200);
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
  }, LENTA);
});

describe("activación de TOTP condicionada", () => {
  it("dos confirmaciones simultáneas con códigos distintos: una activa y devuelve los códigos válidos; la otra no", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    const secreto = new URL((await inicio.json()).uri).searchParams.get("secret") ?? "";
    // Códigos distintos (paso actual y siguiente): con el mismo, el anti-replay ya decide.
    const confirmar = (ahoraCodigo: number) =>
      pedir("POST", "/api/yo/totp", {
        correo: u.correo, cookie, ahora: t, cuerpo: { codigo: codigoTotp(secreto, ahoraCodigo), contrasena: CONTRASENA_PRUEBA },
      });
    const respuestas = await Promise.all([confirmar(t), confirmar(t + PASO_TOTP_MS)]);
    // La perdedora: 409 si ya había pasado su código cuando la otra activó; 422 si la otra
    // registró antes el paso siguiente y el suyo (el actual) quedó viejo.
    const [ganadora, perdedora] = [...respuestas].sort((a, b) => a.status - b.status);
    expect(ganadora.status).toBe(200);
    expect([409, 422]).toContain(perdedora.status);
    const codigos: string[] = (await ganadora.json()).codigos_recuperacion;
    const guardados = sql(`SELECT hash_codigo FROM codigos_recuperacion WHERE usuario_id = ${lit(u.id)}`)
      .map((f) => String(f.hash_codigo)).sort();
    expect(guardados).toEqual(codigos.map(hashRecuperacion).sort());
    expect(auditoria(u.id).filter((a) => a === "totp.activar")).toHaveLength(1);
  }, LENTA);

  it("confirmar mientras se genera otro secreto: nunca queda activo un secreto no verificado", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const inicio = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    const secreto = new URL((await inicio.json()).uri).searchParams.get("secret") ?? "";
    const [confirmacion, regenerado] = await Promise.all([
      pedir("POST", "/api/yo/totp", {
        correo: u.correo, cookie, ahora: t, cuerpo: { codigo: codigoTotp(secreto, t), contrasena: CONTRASENA_PRUEBA },
      }),
      pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t }),
    ]);
    const [fila] = sql(`SELECT totp_activo, totp_secreto_cifrado,
                         (SELECT count(*) FROM codigos_recuperacion WHERE usuario_id = ${lit(u.id)}) AS codigos
                       FROM usuarios WHERE id = ${lit(u.id)}`);
    const estados = `${confirmacion.status}/${regenerado.status}/${fila.totp_activo}`;
    if (fila.totp_activo === 1) {
      // Ganó la confirmación: el secreto activo es el que se verificó.
      expect(confirmacion.status, estados).toBe(200);
      expect(regenerado.status, estados).toBe(409);
      expect(descifrarSecreto(String(fila.totp_secreto_cifrado))).toEqual(base32ABytes(secreto));
      expect(fila.codigos).toBe(10);
    } else {
      // Ganó la regeneración: nada activado ni códigos entregados.
      expect([409, 422], estados).toContain(confirmacion.status);
      expect(regenerado.status, estados).toBe(200);
      expect(fila.codigos).toBe(0);
    }
  }, LENTA);

  it("un secreto cambiado entre generar y confirmar no se activa (422)", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const primero = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    const viejo = new URL((await primero.json()).uri).searchParams.get("secret") ?? "";
    await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t });
    const r = await pedir("POST", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { codigo: codigoTotp(viejo, t), contrasena: CONTRASENA_PRUEBA } });
    expect(r.status).toBe(422);
    expect(sql(`SELECT totp_activo FROM usuarios WHERE id = ${lit(u.id)}`)[0].totp_activo).toBe(0);
  }, LENTA);
});

describe("auditoría", () => {
  it("cada operación deja su fila y ninguna contiene contraseñas ni códigos", async () => {
    const u = sembrarUsuario();
    const t = Date.now();
    expect((await iniciar(u.correo, { correo: u.correo, contrasena: MALA }, t)).status).toBe(401);
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo, cookie, ahora: t, cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
    });
    expect(cambio.status).toBe(200);
    const { secreto, codigos } = await activarTotp(u.correo, cookie, t, NUEVA);
    const totp = codigoTotp(secreto, t);
    await iniciarSesion(u.correo, NUEVA, totp, t);
    await iniciarSesion(u.correo, NUEVA, codigos[0], t);
    const desactivar = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, ahora: t, cuerpo: { contrasena: NUEVA } });
    expect(desactivar.status).toBe(200);
    expect((await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie, ahora: t })).status).toBe(200);

    expect(auditoria(u.id)).toEqual([
      "sesion.fallo",
      "sesion.inicio",
      "contrasena.cambio",
      "totp.activar",
      "sesion.inicio",
      "sesion.inicio",
      "totp.desactivar",
      "sesion.cierre",
    ]);
    const secretos = [CONTRASENA_PRUEBA, MALA, NUEVA, totp, codigos[0], secreto, cookie.slice("__Host-sesion=".length)];
    const condiciones = secretos
      .map((s) => `(coalesce(detalle, '') || accion || entidad) LIKE ${lit(`%${s}%`)}`)
      .join(" OR ");
    expect(sql(`SELECT id, detalle FROM auditoria WHERE ${condiciones}`)).toEqual([]);
  }, LENTA);
});

describe("equipo_nombre en el cuerpo de la sesión", () => {
  it("con equipo trae su nombre en todas las respuestas que devuelven el cuerpo; sin equipo, null; tras renombrar, el nuevo", async () => {
    const equipo = sembrarEquipo("Almacén de la sesión");
    const u = sembrarUsuario({ rol: "miembro", equipoId: equipo });
    const inicio = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA });
    expect((await inicio.json()).equipo_nombre).toBe("Almacén de la sesión");
    const cookie = cookieDe(inicio);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie });
    expect((await yo.json()).equipo_nombre).toBe("Almacén de la sesión");

    // Desactivar TOTP (opcional para miembro) y cambiar la contraseña devuelven el mismo cuerpo.
    const desactivar = await pedir("DELETE", "/api/yo/totp", { correo: u.correo, cookie, cuerpo: { contrasena: CONTRASENA_PRUEBA } });
    expect(desactivar.status).toBe(200);
    expect((await desactivar.json()).equipo_nombre).toBe("Almacén de la sesión");
    const cambio = await pedir("POST", "/api/yo/contrasena", { correo: u.correo, cookie, cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA } });
    expect(cambio.status).toBe(200);
    expect((await cambio.json()).equipo_nombre).toBe("Almacén de la sesión");

    // El administrador (sin equipo) lo renombra por la API.
    const admin = await sesionAdmin();
    const yoAdmin = await pedir("GET", "/api/yo", { correo: admin.correo, cookie: admin.cookie });
    expect((await yoAdmin.json()).equipo_nombre).toBeNull();
    const renombrar = await pedir("PATCH", `/api/equipos/${equipo}`, {
      correo: admin.correo,
      cookie: admin.cookie,
      cuerpo: { nombre: "Almacén norte de la sesión" },
    });
    expect(renombrar.status).toBe(200);
    const despues = await pedir("GET", "/api/yo", { correo: u.correo, cookie });
    expect((await despues.json()).equipo_nombre).toBe("Almacén norte de la sesión");
  }, LENTA);
});

describe("navegador de confianza", () => {
  // 03:00 UTC del 21 son las 20:00 del 20 en Hermosillo: la fecha local no es la UTC.
  const T = Date.UTC(2026, 10, 21, 3, 0, 0);

  async function entrarConfiando(correo: string, ahora: number): Promise<string> {
    const respuesta = await iniciar(correo, { correo, contrasena: CONTRASENA_PRUEBA, confiar: true }, ahora);
    expect(respuesta.status).toBe(200);
    return cookieDe(respuesta);
  }

  it("confiar_crea_sesion_confiable: a las 9 h sin uso sigue (200) hasta el 27; la normal da 401", async () => {
    const u = sembrarUsuario();
    const inicio = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, confiar: true }, T);
    expect(inicio.status).toBe(200);
    expect((await inicio.json()).sesion_confiable_hasta).toBe("2026-11-27");
    const confiable = cookieDe(inicio);
    const normal = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    expect(sql(`SELECT confiable FROM sesiones WHERE id = ${lit(idDeCookie(confiable))}`)).toEqual([{ confiable: 1 }]);

    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie: confiable, ahora: T + 9 * HORA });
    expect(yo.status).toBe(200);
    expect((await yo.json()).sesion_confiable_hasta).toBe("2026-11-27");
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: normal, ahora: T + 9 * HORA })).status).toBe(401);
  }, LENTA);

  it("sin confiar o con confiar: false, sesion_confiable_hasta es null", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T + MIN });
    expect((await yo.json()).sesion_confiable_hasta).toBeNull();
    const conFalse = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, confiar: false }, T);
    expect(conFalse.status).toBe(200);
    expect((await conFalse.json()).sesion_confiable_hasta).toBeNull();
    expect(sql(`SELECT confiable FROM sesiones WHERE id = ${lit(idDeCookie(cookieDe(conFalse)))}`)).toEqual([
      { confiable: 0 },
    ]);
  }, LENTA);

  it("confiar_no_booleano_es_422: 'si' y 1 → 422 en confiar, sin contar intento ni crear sesión", async () => {
    const u = sembrarUsuario();
    for (const confiar of ["si", 1]) {
      const r = await iniciar(u.correo, { correo: u.correo, contrasena: CONTRASENA_PRUEBA, confiar }, T);
      expect(r.status, String(confiar)).toBe(422);
      expect(await errorDe(r)).toMatchObject({ codigo: "validacion", campo: "confiar", mensaje: "Debe ser verdadero o falso" });
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(intentos(u.id)).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null });
    expect(sql(`SELECT id FROM sesiones WHERE usuario_id = ${lit(u.id)}`)).toHaveLength(0);
    expect(auditoria(u.id)).toEqual([]);
  });

  it("confiable_vence_a_los_siete_dias: sin uso en 3 días sigue; a los 7 días + 1 minuto → 401", async () => {
    const u = sembrarUsuario();
    const cookie = await entrarConfiando(u.correo, T);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T + 3 * DIA + HORA })).status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T + 6 * DIA + 23 * HORA })).status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T + 7 * DIA + MIN })).status).toBe(401);
  }, LENTA);

  it("al entrar de nuevo a las 9 h, la limpieza conserva la confiable y borra la normal vieja", async () => {
    const u = sembrarUsuario();
    const confiable = await entrarConfiando(u.correo, T);
    const normal = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    // Nadie usa ninguna de las dos; la misma persona entra otra vez pasadas 9 horas.
    const nueva = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T + 9 * HORA);
    const ids = sql(`SELECT id FROM sesiones WHERE usuario_id = ${lit(u.id)}`).map((f) => String(f.id));
    expect(ids.sort()).toEqual([idDeCookie(confiable), idDeCookie(nueva)].sort());
    expect(ids).not.toContain(idDeCookie(normal));
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: confiable, ahora: T + 9 * HORA })).status).toBe(200);
  }, LENTA);

  it("cerrar_todas_cierra_los_dos_navegadores: 204, cookie borrada, las dos 401 y queda en la bitácora", async () => {
    const u = sembrarUsuario();
    const otro = sembrarUsuario();
    const primera = await entrarConfiando(u.correo, T);
    const segunda = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    const ajena = await iniciarSesion(otro.correo, CONTRASENA_PRUEBA, undefined, T);
    const cierre = await pedir("DELETE", "/api/sesiones", { correo: u.correo, cookie: segunda, ahora: T + MIN });
    expect(cierre.status).toBe(204);
    expect(await cierre.text()).toBe("");
    expect(cierre.headers.get("set-cookie")).toBe("__Host-sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    for (const cookie of [primera, segunda]) {
      expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T + 2 * MIN })).status).toBe(401);
    }
    expect(sql(`SELECT id FROM sesiones WHERE usuario_id = ${lit(u.id)}`)).toHaveLength(0);
    // Las sesiones de otra persona no se tocan.
    expect((await pedir("GET", "/api/yo", { correo: otro.correo, cookie: ajena, ahora: T + 2 * MIN })).status).toBe(200);
    expect(auditoria(u.id).at(-1)).toBe("sesion.cierre_todas");
    expect(detalles(u.id, "sesion.cierre_todas")).toEqual([{}]);
  }, LENTA);

  it("cerrar_todas_en_modo_restringido: con la contraseña temporal también se puede", async () => {
    const u = sembrarUsuario({ debeCambiarContrasena: true });
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    expect((await pedir("GET", "/api/hoy", { correo: u.correo, cookie, ahora: T })).status).toBe(403);
    const cierre = await pedir("DELETE", "/api/sesiones", { correo: u.correo, cookie, ahora: T });
    expect(cierre.status).toBe(204);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie, ahora: T })).status).toBe(401);
  }, LENTA);

  it("inicio_confiable_queda_en_la_bitacora: confiable: true solo en la confiable", async () => {
    const u = sembrarUsuario();
    await entrarConfiando(u.correo, T);
    await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, T);
    expect(detalles(u.id, "sesion.inicio")).toEqual([
      { segundo_factor: "ninguno", confiable: true },
      { segundo_factor: "ninguno" },
    ]);
  }, LENTA);
});

// Fase 5, Tarea 7: salir de la cuenta deja de mandar notificaciones a ese equipo (o a todos).
// Los `endpoint` son de FCM: aquí nunca se envía nada, solo se suscribe y se borra.
describe("cerrar sesión y suscripciones push", () => {
  const RUTA_SUSCRIPCION = "/api/yo/notificaciones/suscripcion";
  let equipos = 0;

  /** Un `endpoint` de FCM nuevo, con claves válidas de equipo. */
  function equipoNuevo(): { endpoint: string; keys: { p256dh: string; auth: string } } {
    equipos += 1;
    const par = parCliente();
    return {
      endpoint: `https://fcm.googleapis.com/fcm/send/sesion-${process.pid}-${Date.now()}-${equipos}`,
      keys: { p256dh: par.publicaB64url, auth: par.authB64url },
    };
  }

  async function suscribir(correo: string, cookie: string): Promise<string> {
    const equipo = equipoNuevo();
    const r = await pedir("POST", RUTA_SUSCRIPCION, { correo, cookie, cuerpo: equipo });
    expect(r.status, await r.clone().text()).toBe(201);
    return equipo.endpoint;
  }

  /** `endpoint` de las suscripciones de `usuarioId`, por id. */
  function suscripciones(usuarioId: number): string[] {
    return sql(`SELECT endpoint FROM suscripciones_push WHERE usuario_id = ${lit(usuarioId)} ORDER BY id`)
      .map((f) => String(f.endpoint));
  }

  it("cerrar_sesion_borra_solo_la_suscripcion_propia_de_ese_equipo", async () => {
    const u = sembrarUsuario();
    const otra = sembrarUsuario();
    const [sinCuerpo, conAjeno, conPropio] = [
      await iniciarSesion(u.correo), await iniciarSesion(u.correo), await iniciarSesion(u.correo),
    ];
    const deOtra = await iniciarSesion(otra.correo);
    const [este, aquel] = [await suscribir(u.correo, sinCuerpo), await suscribir(u.correo, sinCuerpo)];
    const ajeno = await suscribir(otra.correo, deOtra);

    // Sin cuerpo: cierra la sesión y no borra ninguna suscripción.
    const r1 = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie: sinCuerpo });
    expect(r1.status).toBe(200);
    expect(suscripciones(u.id)).toEqual([este, aquel]);
    // Con el `endpoint` de otra persona: no se toca.
    const r2 = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie: conAjeno, cuerpo: { endpoint: ajeno } });
    expect(r2.status).toBe(200);
    expect(suscripciones(otra.id)).toEqual([ajeno]);
    expect(suscripciones(u.id)).toEqual([este, aquel]);
    // Con el suyo: solo ese equipo deja de recibir.
    const r3 = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie: conPropio, cuerpo: { endpoint: este } });
    expect(r3.status).toBe(200);
    expect(await r3.json()).toEqual({ ok: true });
    expect(r3.headers.get("set-cookie")).toBe("__Host-sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    expect(suscripciones(u.id)).toEqual([aquel]);
    expect(suscripciones(otra.id)).toEqual([ajeno]);
    for (const cookie of [sinCuerpo, conAjeno, conPropio]) {
      expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    }
  }, LENTA);

  it("cerrar_sesion_en_modo_restringido_tambien_borra_la_suscripcion", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const endpoint = await suscribir(u.correo, cookie);
    sql(`UPDATE usuarios SET debe_cambiar_contrasena = 1 WHERE id = ${lit(u.id)}`);
    expect((await pedir("POST", RUTA_SUSCRIPCION, { correo: u.correo, cookie, cuerpo: equipoNuevo() })).status)
      .toBe(403);
    const cierre = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie, cuerpo: { endpoint } });
    expect(cierre.status).toBe(200);
    expect(suscripciones(u.id)).toEqual([]);
  }, LENTA);

  it("cerrar_sesion_aunque_falle_el_borrado_del_endpoint", async () => {
    const u = sembrarUsuario();
    const cookie = await iniciarSesion(u.correo);
    const endpoint = await suscribir(u.correo, cookie);
    // Trigger SOLO de esta prueba: D1 falla al borrar la suscripción de esta persona.
    sql(`CREATE TRIGGER prueba_falla_borrar_suscripcion BEFORE DELETE ON suscripciones_push
         WHEN OLD.usuario_id = ${lit(u.id)}
         BEGIN SELECT RAISE(ABORT, 'falla de prueba'); END`);
    let cierre: Response;
    try {
      cierre = await pedir("DELETE", "/api/sesion", { correo: u.correo, cookie, cuerpo: { endpoint } });
    } finally {
      sql("DROP TRIGGER IF EXISTS prueba_falla_borrar_suscripcion");
    }
    // Cerrar la sesión manda: responde como siempre, borra la cookie y la sesión ya no sirve.
    expect(cierre.status).toBe(200);
    expect(await cierre.json()).toEqual({ ok: true });
    expect(cierre.headers.get("set-cookie")).toBe("__Host-sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0");
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    // La suscripción quedó (el borrado falló); "Cerrar en todos" o el 410 la limpian después.
    expect(suscripciones(u.id)).toEqual([endpoint]);
    expect(auditoria(u.id).at(-1)).toBe("sesion.cierre");
  }, LENTA);

  it("cerrar_todas_y_contrasena_borran_suscripciones", async () => {
    const u = sembrarUsuario();
    const otra = sembrarUsuario();
    const deOtra = await iniciarSesion(otra.correo);
    const ajeno = await suscribir(otra.correo, deOtra);
    const primera = await iniciarSesion(u.correo);
    await suscribir(u.correo, primera);
    await suscribir(u.correo, primera);
    expect(suscripciones(u.id)).toHaveLength(2);
    // "Cerrar sesión en todos mis dispositivos": todas las de la persona.
    expect((await pedir("DELETE", "/api/sesiones", { correo: u.correo, cookie: primera })).status).toBe(204);
    expect(suscripciones(u.id)).toEqual([]);
    expect(suscripciones(otra.id)).toEqual([ajeno]);

    // Cambiar la contraseña: también todas, la de este equipo incluida.
    const segunda = await iniciarSesion(u.correo);
    await suscribir(u.correo, segunda);
    await suscribir(u.correo, segunda);
    const cambio = await pedir("POST", "/api/yo/contrasena", {
      correo: u.correo,
      cookie: segunda,
      cuerpo: { actual: CONTRASENA_PRUEBA, nueva: NUEVA },
    });
    expect(cambio.status).toBe(200);
    expect(suscripciones(u.id)).toEqual([]);
    expect(suscripciones(otra.id)).toEqual([ajeno]);
    // La sesión que cambió sigue abierta y puede volver a activar el equipo.
    await suscribir(u.correo, segunda);
    expect(suscripciones(u.id)).toHaveLength(1);
  }, LENTA);

  it("restablecer_y_desactivar_borran_suscripciones", async () => {
    const admin = await sesionAdmin();
    const comoAdmin = (metodo: string, ruta: string, cuerpo: unknown) =>
      pedir(metodo, ruta, { correo: admin.correo, cookie: admin.cookie, cuerpo });
    // Con equipo: un miembro sin equipo no admite ningún cambio de su cuenta.
    const u = sembrarUsuario({ equipoId: sembrarEquipo("Equipo que se desactiva") });
    const otra = sembrarUsuario();
    const ajeno = await suscribir(otra.correo, await iniciarSesion(otra.correo));
    const cookie = await iniciarSesion(u.correo);
    await suscribir(u.correo, cookie);
    await suscribir(u.correo, cookie);
    // Restablecer la contraseña.
    const r = await comoAdmin("POST", `/api/usuarios/${u.id}/restablecer`, { que: "contrasena" });
    expect(r.status).toBe(200);
    expect(suscripciones(u.id)).toEqual([]);
    expect(suscripciones(otra.id)).toEqual([ajeno]);

    // Desactivar la cuenta (la suscripción se siembra: con la contraseña temporal la sesión
    // está restringida y no puede suscribir).
    const par = parCliente();
    sql(`INSERT INTO suscripciones_push (usuario_id, endpoint, p256dh, auth, creada_en)
         VALUES (${lit(u.id)}, ${lit(equipoNuevo().endpoint)}, ${lit(par.publicaB64url)}, ${lit(par.authB64url)},
                 '2026-11-10T12:00:00Z')`);
    expect(suscripciones(u.id)).toHaveLength(1);
    const d = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { activo: false });
    expect(d.status).toBe(200);
    expect(suscripciones(u.id)).toEqual([]);
    expect(suscripciones(otra.id)).toEqual([ajeno]);
  }, LENTA);
});
