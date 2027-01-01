// Equipos, cuentas y restablecimiento de accesos (solo administrador), y el comando
// `crear-admin`. Las rutas usan un administrador con TOTP activo (obligatorio en las pruebas).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type Fila, RAIZ, lit, sql, sqlArchivo, sqlVarias } from "./bd";
import {
  CONTRASENA_PRUEBA,
  HASH_PRUEBA,
  type SesionSembrada,
  activarTotp,
  conSesionAdmin,
  cookieDe,
  correoUnico,
  iniciarSesion,
  instante,
  pedir,
  sembrarEquipo,
  sembrarUsuario,
  sembrarUsuarios,
  sesionAdmin,
} from "./semillas";

const LENTA = 60_000;
const MIN = 60 * 1000;
const INSTANTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const TEMPORAL = /^[A-HJ-NP-Z2-9]{16}$/;
const NUEVA = "otra contraseña nueva 2026";
const NO_EXISTE = 999_999_999;
/** Claves exactas de una cuenta en las respuestas de administración. */
const CLAVES_CUENTA = [
  "activo", "bloqueado", "correo", "creado_en", "debe_cambiar_contrasena", "equipo_id", "id",
  "nombre", "rol", "totp_activo",
];

interface ErrorApi { codigo: string; mensaje: string; campo?: string }
async function errorDe(respuesta: Response): Promise<ErrorApi> {
  return (await respuesta.json()).error;
}

let admin: SesionSembrada;
let jefe: SesionSembrada;
let miembro: SesionSembrada;
let equipo: number;
/** Contraseñas temporales entregadas en este archivo: no deben aparecer en la auditoría. */
const temporales: string[] = [];

/** Inicia sesión confiando en el navegador y devuelve la cookie de esa sesión confiable. */
async function entrarConfiando(correo: string): Promise<string> {
  const respuesta = await pedir("POST", "/api/sesion", {
    correo,
    cuerpo: { correo, contrasena: CONTRASENA_PRUEBA, confiar: true },
  });
  expect(respuesta.status).toBe(200);
  return cookieDe(respuesta);
}

function comoAdmin(metodo: string, ruta: string, cuerpo?: unknown): Promise<Response> {
  return pedir(metodo, ruta, { correo: admin.correo, cookie: admin.cookie, cuerpo });
}

async function crearUsuario(cuerpo: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await comoAdmin("POST", "/api/usuarios", cuerpo);
  if (r.status !== 201) throw new Error(`POST /api/usuarios: ${r.status} ${await r.text()}`);
  const creado = await r.json();
  temporales.push(creado.contrasena_temporal);
  return creado;
}

/** Consulta de las filas de auditoría del administrador sobre una entidad, en orden. */
function consultaAuditoria(entidad: string, id: number): string {
  return `SELECT accion, detalle FROM auditoria
          WHERE usuario_id = ${lit(admin.id)} AND entidad = ${lit(entidad)} AND entidad_id = ${lit(id)}
          ORDER BY id`;
}

/** Filas `usuario.crear` cuyo `detalle` lleva ese correo. */
function altasAuditadas(correo: string): number {
  return Number(sql(`SELECT count(*) AS n FROM auditoria
                     WHERE accion = 'usuario.crear' AND json_extract(detalle, '$.correo') = ${lit(correo)}`)[0].n);
}

function leerAuditoria(filas: Fila[]): Array<{ accion: string; detalle: unknown }> {
  return filas.map((f) => ({ accion: String(f.accion), detalle: JSON.parse(String(f.detalle)) }));
}

/** Acciones de auditoría del administrador sobre una entidad, en orden. */
function auditoriaDe(entidad: string, id: number): Array<{ accion: string; detalle: unknown }> {
  return leerAuditoria(sql(consultaAuditoria(entidad, id)));
}

beforeAll(async () => {
  equipo = sembrarEquipo("Equipo de catálogos");
  const [a, j, m] = sembrarUsuarios([
    { rol: "admin", nombre: "Admin de catálogos" },
    { rol: "jefe", equipoId: equipo },
    { rol: "miembro", equipoId: equipo },
  ]);
  const [sesionA, cookieJ, cookieM] = await Promise.all([
    conSesionAdmin(a), iniciarSesion(j.correo), iniciarSesion(m.correo),
  ]);
  admin = sesionA;
  jefe = { ...j, cookie: cookieJ };
  miembro = { ...m, cookie: cookieM };
}, LENTA);

describe("autorización", () => {
  it("jefe y miembro reciben 403 en cada ruta aunque el cuerpo sea inválido; sin sesión, 401", async () => {
    const rutas: Array<[string, string, unknown?]> = [
      ["GET", "/api/equipos"],
      ["POST", "/api/equipos", { nombre: 3 }],
      ["POST", "/api/equipos", { nombre: "Equipo intruso" }],
      ["PATCH", `/api/equipos/${equipo}`, { nombre: "" }],
      ["PATCH", `/api/equipos/${equipo}`, { nombre: "Renombrado por intruso" }],
      ["PATCH", `/api/equipos/${NO_EXISTE}`, { nombre: "x" }],
      ["GET", "/api/usuarios"],
      ["POST", "/api/usuarios", { correo: "sin-arroba" }],
      ["POST", "/api/usuarios", { nombre: "X", correo: admin.correo, rol: "admin" }],
      ["PATCH", `/api/usuarios/${admin.id}`, { correo: "x@y.mx" }],
      ["PATCH", `/api/usuarios/${miembro.id}`, { rol: "admin" }],
      ["PATCH", `/api/usuarios/${NO_EXISTE}`, { activo: "no" }],
      ["POST", `/api/usuarios/${admin.id}/restablecer`, { que: "nada" }],
      ["POST", `/api/usuarios/${admin.id}/restablecer`, { que: "contrasena" }],
      ["POST", `/api/usuarios/${NO_EXISTE}/restablecer`, {}],
    ];
    const peticiones = rutas.flatMap(([metodo, ruta, cuerpo]) => [
      ...[jefe, miembro].map((quien) =>
        pedir(metodo, ruta, { correo: quien.correo, cookie: quien.cookie, cuerpo })
          .then(async (r) => ({ quien: quien.correo, metodo, ruta, estado: r.status, error: await errorDe(r) }))),
      pedir(metodo, ruta, { correo: miembro.correo, cuerpo })
        .then(async (r) => ({ quien: "sin sesión", metodo, ruta, estado: r.status, error: await errorDe(r) })),
    ]);
    for (const r of await Promise.all(peticiones)) {
      const esperado = r.quien === "sin sesión" ? [401, "no_autenticado"] : [403, "sin_permiso"];
      expect([r.estado, r.error.codigo], `${r.quien} ${r.metodo} ${r.ruta}`).toEqual(esperado);
    }
    // Nada cambió.
    const [fila] = sql(
      `SELECT (SELECT nombre FROM equipos WHERE id = ${lit(equipo)}) AS equipo,
              (SELECT count(*) FROM equipos WHERE nombre = 'Equipo intruso') AS intrusos,
              (SELECT rol FROM usuarios WHERE id = ${lit(miembro.id)}) AS rol`,
    );
    expect(fila).toEqual({ equipo: "Equipo de catálogos", intrusos: 0, rol: "miembro" });
  }, LENTA);
});

describe("equipos", () => {
  it("crear (201), listar ordenado, renombrar (200) y auditar; nombre repetido permitido", async () => {
    const creados = [];
    for (const nombre of ["  Zeta de catálogos ", "Zeta de catálogos", "alfa de catálogos"]) {
      const r = await comoAdmin("POST", "/api/equipos", { nombre });
      expect(r.status).toBe(201);
      creados.push(await r.json());
    }
    const [zeta, zeta2, alfa] = creados;
    expect(Object.keys(zeta).sort()).toEqual(["creado_en", "id", "nombre"]);
    expect(zeta).toMatchObject({ nombre: "Zeta de catálogos" });
    expect(zeta.creado_en).toMatch(INSTANTE);
    expect(zeta2.id).not.toBe(zeta.id);

    const lista = await comoAdmin("GET", "/api/equipos");
    expect(lista.status).toBe(200);
    const equipos: Array<{ id: number; nombre: string }> = await lista.json();
    const mios = equipos.filter((e) => [zeta.id, zeta2.id, alfa.id].includes(e.id));
    expect(mios).toEqual([alfa, zeta, zeta2]); // Sin distinguir mayúsculas; empates por id.
    expect(equipos.find((e) => e.id === equipo)).toMatchObject({ nombre: "Equipo de catálogos" });

    const renombrado = await comoAdmin("PATCH", `/api/equipos/${zeta2.id}`, { nombre: " Beta " });
    expect(renombrado.status).toBe(200);
    expect(await renombrado.json()).toEqual({ ...zeta2, nombre: "Beta" });

    expect(auditoriaDe("equipo", zeta2.id)).toEqual([
      { accion: "equipo.crear", detalle: { nombre: "Zeta de catálogos" } },
      { accion: "equipo.editar", detalle: { nombre: "Beta" } },
    ]);
  }, LENTA);

  it("validaciones (422), id inexistente (404) y sin DELETE (404)", async () => {
    const casos: Array<[string, string, unknown, string | undefined]> = [
      ["POST", "/api/equipos", {}, "nombre"],
      ["POST", "/api/equipos", { nombre: "   " }, "nombre"],
      ["POST", "/api/equipos", { nombre: 5 }, "nombre"],
      ["POST", "/api/equipos", { nombre: "a".repeat(121) }, "nombre"],
      ["POST", "/api/equipos", ["no", "objeto"], undefined],
      ["PATCH", `/api/equipos/${equipo}`, { nombre: "" }, "nombre"],
      ["PATCH", `/api/equipos/${equipo}`, { nombre: "X", creado_en: "hoy" }, "creado_en"],
      ["POST", "/api/equipos", { nombre: "Ven\ntas" }, "nombre"],
      ["PATCH", `/api/equipos/${equipo}`, { nombre: "a\u0007b" }, "nombre"],
    ];
    const respuestas = await Promise.all(casos.map(([m, ruta, cuerpo]) => comoAdmin(m, ruta, cuerpo)));
    for (const [i, r] of respuestas.entries()) {
      expect(r.status, JSON.stringify(casos[i])).toBe(422);
      const error = await errorDe(r);
      expect(error.codigo).toBe("validacion");
      expect(error.campo, JSON.stringify(casos[i])).toBe(casos[i][3]);
    }
    const vacio = await comoAdmin("POST", "/api/equipos", { nombre: "" });
    expect(await errorDe(vacio)).toEqual({ codigo: "validacion", mensaje: "El nombre es obligatorio", campo: "nombre" });

    for (const [m, ruta] of [
      ["PATCH", `/api/equipos/${NO_EXISTE}`],
      ["PATCH", "/api/equipos/abc"],
      ["DELETE", `/api/equipos/${equipo}`],
    ]) {
      const r = await comoAdmin(m, ruta, { nombre: "Válido" });
      expect(r.status, `${m} ${ruta}`).toBe(404);
      expect((await errorDe(r)).codigo).toBe("no_encontrado");
    }
    // Ninguna de las rechazadas (422 ni 404) dejó fila en la auditoría.
    const [[fila], auditoriaNoExiste] = sqlVarias(
      `SELECT nombre FROM equipos WHERE id = ${lit(equipo)};
       SELECT id FROM auditoria WHERE entidad = 'equipo' AND entidad_id IN (${lit(equipo)}, ${lit(NO_EXISTE)})`,
    );
    expect(fila.nombre).toBe("Equipo de catálogos");
    expect(auditoriaNoExiste).toEqual([]);
  }, LENTA);
});

describe("POST /api/usuarios", () => {
  it("crea con temporal; correo normalizado; entra con la temporal y queda obligado a cambiarla", async () => {
    const correo = correoUnico("nuevo");
    const creado = await crearUsuario({
      nombre: "  Nueva Persona ", correo: `  ${correo.toUpperCase()}  `, rol: "miembro", equipo_id: equipo,
    });
    expect(Object.keys(creado).sort()).toEqual([...CLAVES_CUENTA, "contrasena_temporal"].sort());
    expect(creado).toMatchObject({
      nombre: "Nueva Persona", correo, rol: "miembro", equipo_id: equipo, activo: true,
      totp_activo: false, debe_cambiar_contrasena: true, bloqueado: false,
    });
    expect(creado.creado_en).toMatch(INSTANTE);
    const temporal = String(creado.contrasena_temporal);
    expect(temporal).toMatch(TEMPORAL);

    const [[fila], auditoria] = sqlVarias(
      `SELECT correo, hash_contrasena, debe_cambiar_contrasena FROM usuarios WHERE id = ${lit(Number(creado.id))};
       ${consultaAuditoria("usuario", Number(creado.id))}`,
    );
    expect(fila.correo).toBe(correo);
    expect(fila.debe_cambiar_contrasena).toBe(1);
    expect(String(fila.hash_contrasena)).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(String(fila.hash_contrasena)).not.toContain(temporal);

    const cookie = await iniciarSesion(correo, temporal);
    const yo = await pedir("GET", "/api/yo", { correo, cookie });
    expect(await yo.json()).toMatchObject({ debe_cambiar_contrasena: true, rol: "miembro" });
    expect((await pedir("GET", "/api/hoy", { correo, cookie })).status).toBe(403);
    const cambio = await pedir("POST", "/api/yo/contrasena", { correo, cookie, cuerpo: { actual: temporal, nueva: NUEVA } });
    expect(cambio.status).toBe(200);

    expect(leerAuditoria(auditoria)).toEqual([
      { accion: "usuario.crear", detalle: { nombre: "Nueva Persona", correo, rol: "miembro", equipo_id: equipo } },
    ]);
  }, LENTA);

  it("validaciones con su campo (422) y ninguna cuenta creada", async () => {
    const correo = correoUnico("invalido");
    const base = { nombre: "Persona", correo, rol: "miembro", equipo_id: equipo };
    const casos: Array<[unknown, string | undefined, string?]> = [
      [{ ...base, nombre: "" }, "nombre", "El nombre es obligatorio"],
      [{ ...base, nombre: 7 }, "nombre"],
      [{ ...base, nombre: "Ana\nLópez" }, "nombre", "El nombre no puede tener saltos de línea ni caracteres de control"],
      [{ ...base, correo: "sin-arroba.mx" }, "correo"],
      [{ ...base, correo: "dos@@arrobas.mx" }, "correo"],
      [{ ...base, correo: "con espacio@x.mx" }, "correo"],
      [{ ...base, correo: 12 }, "correo"],
      [{ ...base, rol: "superusuario" }, "rol"],
      [{ ...base, rol: null }, "rol"],
      [{ ...base, rol: "jefe", equipo_id: undefined }, "equipo_id", "El equipo es obligatorio para este rol"],
      [{ ...base, equipo_id: null }, "equipo_id", "El equipo es obligatorio para este rol"],
      [{ ...base, equipo_id: NO_EXISTE }, "equipo_id"],
      [{ ...base, equipo_id: "1" }, "equipo_id"],
      [{ ...base, contrasena: "elegida por mí" }, "contrasena"],
      ["no es un objeto", undefined],
    ];
    const respuestas = await Promise.all(casos.map(([cuerpo]) => comoAdmin("POST", "/api/usuarios", cuerpo)));
    for (const [i, r] of respuestas.entries()) {
      const [cuerpo, campo, mensaje] = casos[i];
      expect(r.status, JSON.stringify(cuerpo)).toBe(422);
      const error = await errorDe(r);
      expect(error.codigo).toBe("validacion");
      expect(error.campo, JSON.stringify(cuerpo)).toBe(campo);
      if (mensaje) expect(error.mensaje).toBe(mensaje);
    }
    expect(sql(`SELECT count(*) AS n FROM usuarios WHERE correo = ${lit(correo)}`)[0].n).toBe(0);
  }, LENTA);

  it("correo repetido → 409 (también con otras mayúsculas); un admin sin equipo se puede crear", async () => {
    const correo = correoUnico("repetido");
    const primero = await crearUsuario({ nombre: "Admin dos", correo, rol: "admin" });
    expect(primero).toMatchObject({ rol: "admin", equipo_id: null });
    for (const otro of [correo, correo.toUpperCase()]) {
      const r = await comoAdmin("POST", "/api/usuarios", { nombre: "Otra", correo: otro, rol: "admin" });
      expect(r.status).toBe(409);
      expect(await errorDe(r)).toEqual({ codigo: "conflicto", mensaje: "Ya existe una cuenta con ese correo" });
    }
    // Una fila por el alta; ninguna por los dos 409 (la sentencia de auditoría está condicionada).
    expect(altasAuditadas(correo)).toBe(1);
  }, LENTA);

  it("dos altas simultáneas con el mismo correo → exactamente un 201 y un 409", async () => {
    const correo = correoUnico("simultaneo");
    const alta = () => comoAdmin("POST", "/api/usuarios", { nombre: "Doble", correo, rol: "miembro", equipo_id: equipo });
    const respuestas = await Promise.all([alta(), alta()]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
    const ganadora = respuestas.find((r) => r.status === 201);
    temporales.push((await ganadora?.json()).contrasena_temporal);
    expect(sql(`SELECT count(*) AS n FROM usuarios WHERE correo = ${lit(correo)}`)[0].n).toBe(1);
    expect(altasAuditadas(correo)).toBe(1);
  }, LENTA);
});

describe("GET /api/usuarios", () => {
  it("lista ordenada por nombre, sin secretos y con el bloqueo vigente", async () => {
    const t = Date.now();
    const [bloqueada, vencida] = sembrarUsuarios([
      { nombre: "Zz Bloqueada", equipoId: equipo },
      { nombre: "Aa Bloqueo vencido", equipoId: equipo },
    ]);
    sql(`UPDATE usuarios SET bloqueado_hasta = ${lit(instante(t + 10 * MIN))}, intentos_fallidos = 0,
           totp_secreto_cifrado = 'secreto-cifrado-de-prueba'
         WHERE id = ${lit(bloqueada.id)};
         UPDATE usuarios SET bloqueado_hasta = ${lit(instante(t - MIN))}, intentos_fallidos = 3
         WHERE id = ${lit(vencida.id)}`);
    const r = await comoAdmin("GET", "/api/usuarios");
    expect(r.status).toBe(200);
    const texto = await r.text();
    for (const clave of ["hash_contrasena", "totp_secreto_cifrado", "intentos_fallidos", "bloqueado_hasta", "argon2"]) {
      expect(texto).not.toContain(clave);
    }
    const lista: Array<Record<string, unknown>> = JSON.parse(texto);
    for (const u of lista) expect(Object.keys(u).sort()).toEqual(CLAVES_CUENTA);
    const nombres = lista.map((u) => String(u.nombre).toLowerCase());
    expect(nombres).toEqual([...nombres].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(lista.find((u) => u.id === bloqueada.id)).toMatchObject({ bloqueado: true, correo: bloqueada.correo });
    expect(lista.find((u) => u.id === vencida.id)).toMatchObject({ bloqueado: false });
    expect(lista.find((u) => u.id === admin.id)).toMatchObject({ rol: "admin", totp_activo: true });
  }, LENTA);
});

describe("PATCH /api/usuarios/:id", () => {
  it("cambia solo lo indicado; null quita el equipo; el correo no se cambia; 404", async () => {
    const [u, otroAdmin] = sembrarUsuarios([{ nombre: "Persona a editar", equipoId: equipo }, { rol: "admin" }]);
    const nombre = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { nombre: " Nombre nuevo " });
    expect(nombre.status).toBe(200);
    const cuerpo = await nombre.json();
    expect(Object.keys(cuerpo).sort()).toEqual(CLAVES_CUENTA);
    expect(cuerpo).toMatchObject({ id: u.id, nombre: "Nombre nuevo", correo: u.correo, rol: "miembro", equipo_id: equipo, activo: true });

    const correo = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { correo: "nuevo@x.mx" });
    expect(correo.status).toBe(422);
    expect(await errorDe(correo)).toEqual({ codigo: "validacion", mensaje: "El correo no se puede cambiar", campo: "correo" });

    const aJefe = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { rol: "jefe" });
    expect(await aJefe.json()).toMatchObject({ rol: "jefe", equipo_id: equipo, nombre: "Nombre nuevo" });
    const sinEquipo = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { equipo_id: null });
    expect(sinEquipo.status).toBe(422);
    expect((await errorDe(sinEquipo)).campo).toBe("equipo_id");

    // Admin sin equipo → miembro sin indicar equipo: 422 (la regla mira el resultado).
    const aMiembro = await comoAdmin("PATCH", `/api/usuarios/${otroAdmin.id}`, { rol: "miembro" });
    expect(aMiembro.status).toBe(422);
    expect(await errorDe(aMiembro)).toMatchObject({ campo: "equipo_id", mensaje: "El equipo es obligatorio para este rol" });
    const conEquipo = await comoAdmin("PATCH", `/api/usuarios/${otroAdmin.id}`, { equipo_id: equipo });
    expect(await conEquipo.json()).toMatchObject({ rol: "admin", equipo_id: equipo });
    const quitar = await comoAdmin("PATCH", `/api/usuarios/${otroAdmin.id}`, { equipo_id: null });
    expect(quitar.status).toBe(200);
    expect(await quitar.json()).toMatchObject({ rol: "admin", equipo_id: null });

    for (const [cuerpo, campo] of [
      [{ equipo_id: NO_EXISTE }, "equipo_id"],
      [{ activo: "false" }, "activo"],
      [{ rol: "dios" }, "rol"],
      [{ nombre: null }, "nombre"],
      [{ hash_contrasena: "x" }, "hash_contrasena"],
    ] as const) {
      const r = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(422);
      expect((await errorDe(r)).campo).toBe(campo);
    }
    for (const [m, ruta] of [
      ["PATCH", `/api/usuarios/${NO_EXISTE}`],
      ["PATCH", "/api/usuarios/uno"],
      ["DELETE", `/api/usuarios/${u.id}`],
    ]) {
      expect((await comoAdmin(m, ruta, { nombre: "X" })).status, `${m} ${ruta}`).toBe(404);
    }
    const [[fila], auditoriaU, auditoriaOtro] = sqlVarias(
      `SELECT nombre, correo, rol, equipo_id, activo FROM usuarios WHERE id = ${lit(u.id)};
       ${consultaAuditoria("usuario", u.id)};
       ${consultaAuditoria("usuario", otroAdmin.id)}`,
    );
    expect(fila).toEqual({ nombre: "Nombre nuevo", correo: u.correo, rol: "jefe", equipo_id: equipo, activo: 1 });
    expect(leerAuditoria(auditoriaU)).toEqual([
      { accion: "usuario.editar", detalle: { nombre: "Nombre nuevo" } },
      { accion: "usuario.editar", detalle: { rol: "jefe" } },
    ]);
    expect(leerAuditoria(auditoriaOtro).map((a) => a.detalle)).toEqual([
      { equipo_id: equipo },
      { equipo_id: null },
    ]);
  }, LENTA);

  it("el administrador no puede desactivarse ni quitarse el rol a sí mismo", async () => {
    const desactivar = await comoAdmin("PATCH", `/api/usuarios/${admin.id}`, { activo: false });
    expect(desactivar.status).toBe(422);
    expect(await errorDe(desactivar)).toEqual({
      codigo: "validacion", mensaje: "No puedes desactivar tu propia cuenta", campo: "activo",
    });
    const degradar = await comoAdmin("PATCH", `/api/usuarios/${admin.id}`, { rol: "jefe", equipo_id: equipo });
    expect(degradar.status).toBe(422);
    expect(await errorDe(degradar)).toEqual({
      codigo: "validacion", mensaje: "No puedes quitarte el rol de administrador", campo: "rol",
    });
    const [fila] = sql(`SELECT rol, activo, equipo_id FROM usuarios WHERE id = ${lit(admin.id)}`);
    expect(fila).toEqual({ rol: "admin", activo: 1, equipo_id: null });
    expect((await comoAdmin("GET", "/api/equipos")).status).toBe(200);
  }, LENTA);

  it("desactivar deja fuera la sesión abierta y borra sus sesiones; reactivar no la restaura", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    const cookie = await iniciarSesion(u.correo);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(200);
    const r = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { activo: false });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ activo: false });
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    expect(sql(`SELECT count(*) AS n FROM sesiones WHERE usuario_id = ${lit(u.id)}`)[0].n).toBe(0);
    const reactivar = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { activo: true });
    expect(await reactivar.json()).toMatchObject({ activo: true });
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    expect(auditoriaDe("usuario", u.id).map((a) => a.detalle)).toEqual([{ activo: false }, { activo: true }]);
  }, LENTA);

  it("desactivar también cierra la sesión confiable", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    const cookie = await entrarConfiando(u.correo);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(200);
    const r = await comoAdmin("PATCH", `/api/usuarios/${u.id}`, { activo: false });
    expect(r.status).toBe(200);
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    expect(sql(`SELECT count(*) AS n FROM sesiones WHERE usuario_id = ${lit(u.id)}`)[0].n).toBe(0);
  }, LENTA);

  it("el cambio de rol surte efecto en la siguiente petición", async () => {
    const otro = await sesionAdmin();
    expect((await pedir("GET", "/api/equipos", { correo: otro.correo, cookie: otro.cookie })).status).toBe(200);
    const r = await comoAdmin("PATCH", `/api/usuarios/${otro.id}`, { rol: "miembro", equipo_id: equipo });
    expect(r.status).toBe(200);
    const despues = await pedir("GET", "/api/equipos", { correo: otro.correo, cookie: otro.cookie });
    expect(despues.status).toBe(403);
    const yo = await pedir("GET", "/api/yo", { correo: otro.correo, cookie: otro.cookie });
    expect(await yo.json()).toMatchObject({ rol: "miembro", equipo_id: equipo });
  }, LENTA);
});

describe("POST /api/usuarios/:id/restablecer", () => {
  it("contraseña: nueva temporal, cierra sesiones, quita el bloqueo y la vieja ya no entra", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    const cookie = await iniciarSesion(u.correo);
    const otra = await iniciarSesion(u.correo);
    sql(`UPDATE usuarios SET intentos_fallidos = 3, bloqueado_hasta = ${lit(instante(Date.now() + 10 * MIN))}
         WHERE id = ${lit(u.id)}`);
    const r = await comoAdmin("POST", `/api/usuarios/${u.id}/restablecer`, { que: "contrasena" });
    expect(r.status).toBe(200);
    const cuerpo = await r.json();
    expect(Object.keys(cuerpo)).toEqual(["contrasena_temporal"]);
    const temporal = String(cuerpo.contrasena_temporal);
    expect(temporal).toMatch(TEMPORAL);
    temporales.push(temporal);

    const [[fila], auditoria] = sqlVarias(
      `SELECT intentos_fallidos, bloqueado_hasta, debe_cambiar_contrasena,
         (SELECT count(*) FROM sesiones WHERE usuario_id = ${lit(u.id)}) AS sesiones
       FROM usuarios WHERE id = ${lit(u.id)};
       ${consultaAuditoria("usuario", u.id)}`,
    );
    expect(fila).toEqual({ intentos_fallidos: 0, bloqueado_hasta: null, debe_cambiar_contrasena: 1, sesiones: 0 });
    for (const c of [cookie, otra]) {
      expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie: c })).status).toBe(401);
    }
    const vieja = await pedir("POST", "/api/sesion", {
      correo: u.correo, cuerpo: { correo: u.correo, contrasena: CONTRASENA_PRUEBA },
    });
    expect(vieja.status).toBe(401);
    expect(vieja.headers.get("set-cookie")).toBeNull();
    expect(sql(`SELECT count(*) AS n FROM sesiones WHERE usuario_id = ${lit(u.id)}`)[0].n).toBe(0);
    const nueva = await iniciarSesion(u.correo, temporal);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie: nueva });
    expect(await yo.json()).toMatchObject({ debe_cambiar_contrasena: true });
    expect(leerAuditoria(auditoria)).toEqual([{ accion: "usuario.restablecer_contrasena", detalle: {} }]);
  }, LENTA);

  it("contraseña: también cierra la sesión confiable", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    const cookie = await entrarConfiando(u.correo);
    const r = await comoAdmin("POST", `/api/usuarios/${u.id}/restablecer`, { que: "contrasena" });
    expect(r.status).toBe(200);
    temporales.push(String((await r.json()).contrasena_temporal));
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    expect(sql(`SELECT count(*) AS n FROM sesiones WHERE usuario_id = ${lit(u.id)}`)[0].n).toBe(0);
  }, LENTA);

  it("TOTP: lo desactiva, borra los códigos y las sesiones; entra sin código", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    const t = Date.now();
    const cookie = await iniciarSesion(u.correo, CONTRASENA_PRUEBA, undefined, t);
    await activarTotp(u.correo, cookie, t);
    const r = await comoAdmin("POST", `/api/usuarios/${u.id}/restablecer`, { que: "totp" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    const [[fila], auditoria] = sqlVarias(
      `SELECT totp_activo, totp_secreto_cifrado,
         (SELECT count(*) FROM codigos_recuperacion WHERE usuario_id = ${lit(u.id)}) AS codigos,
         (SELECT count(*) FROM sesiones WHERE usuario_id = ${lit(u.id)}) AS sesiones
       FROM usuarios WHERE id = ${lit(u.id)};
       ${consultaAuditoria("usuario", u.id)}`,
    );
    expect(fila).toEqual({ totp_activo: 0, totp_secreto_cifrado: null, codigos: 0, sesiones: 0 });
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(401);
    const nueva = await iniciarSesion(u.correo);
    const yo = await pedir("GET", "/api/yo", { correo: u.correo, cookie: nueva });
    expect(await yo.json()).toMatchObject({ totp_activo: false });
    expect(leerAuditoria(auditoria)).toEqual([{ accion: "usuario.restablecer_totp", detalle: {} }]);
  }, LENTA);

  it("el administrador no restablece su propia contraseña aquí (422), pero sí su propio TOTP", async () => {
    const sembrado = sembrarUsuario({ rol: "admin" });
    const yo = { ...sembrado, cookie: await iniciarSesion(sembrado.correo) };
    const { codigos } = await activarTotp(yo.correo, yo.cookie, Date.now());
    const propia = await pedir("POST", `/api/usuarios/${yo.id}/restablecer`, {
      correo: yo.correo, cookie: yo.cookie, cuerpo: { que: "contrasena" },
    });
    expect(propia.status).toBe(422);
    expect(await errorDe(propia)).toEqual({
      codigo: "validacion", mensaje: "Para cambiar tu propia contraseña usa Mi cuenta", campo: "que",
    });
    const totp = await pedir("POST", `/api/usuarios/${yo.id}/restablecer`, {
      correo: yo.correo, cookie: yo.cookie, cuerpo: { que: "totp", contrasena: CONTRASENA_PRUEBA, codigo: codigos[0] },
    });
    expect(totp.status).toBe(200);
    const [[fila], acciones] = sqlVarias(
      `SELECT hash_contrasena, totp_activo, (SELECT count(*) FROM sesiones WHERE usuario_id = ${lit(yo.id)}) AS sesiones
       FROM usuarios WHERE id = ${lit(yo.id)};
       SELECT accion FROM auditoria WHERE usuario_id = ${lit(yo.id)} AND entidad_id = ${lit(yo.id)}
         AND accion LIKE 'usuario.%' ORDER BY id`,
    );
    expect(fila).toEqual({ hash_contrasena: HASH_PRUEBA, totp_activo: 0, sesiones: 0 });
    expect(acciones.map((f) => f.accion)).toEqual(["usuario.restablecer_totp"]);
    // Su propia sesión también se cerró.
    expect((await pedir("GET", "/api/yo", { correo: yo.correo, cookie: yo.cookie })).status).toBe(401);
  }, LENTA);

  it("qué inválido → 422 en que; id inexistente → 404", async () => {
    const u = sembrarUsuario({ equipoId: equipo });
    for (const cuerpo of [{}, { que: "todo" }, { que: 1 }]) {
      const r = await comoAdmin("POST", `/api/usuarios/${u.id}/restablecer`, cuerpo);
      expect(r.status).toBe(422);
      expect((await errorDe(r)).campo).toBe("que");
    }
    const r = await comoAdmin("POST", `/api/usuarios/${NO_EXISTE}/restablecer`, { que: "contrasena" });
    expect(r.status).toBe(404);
  }, LENTA);
});

describe("auditoría en el mismo lote", () => {
  it("si la fila de auditoría no se puede escribir, la operación tampoco se aplica (500)", async () => {
    const u = sembrarUsuario({ nombre: "Persona intacta", equipoId: equipo });
    const cookie = await iniciarSesion(u.correo);
    const correo = correoUnico("falla-auditoria");
    // Trigger SOLO de esta prueba: hace fallar el INSERT en `auditoria` de estas operaciones.
    sql(`CREATE TRIGGER prueba_falla_auditoria BEFORE INSERT ON auditoria
         WHEN NEW.usuario_id = ${lit(admin.id)}
           AND (NEW.detalle LIKE '%falla-auditoria%' OR NEW.entidad_id = ${lit(u.id)})
         BEGIN SELECT RAISE(ABORT, 'falla de prueba'); END`);
    const estados: number[] = [];
    let comprobacion: Fila[][] = [];
    try {
      for (const [metodo, ruta, cuerpo] of [
        ["POST", "/api/equipos", { nombre: "Equipo falla-auditoria" }],
        ["POST", "/api/usuarios", { nombre: "Persona", correo, rol: "miembro", equipo_id: equipo }],
        ["PATCH", `/api/usuarios/${u.id}`, { nombre: "Nombre que no queda" }],
        ["PATCH", `/api/usuarios/${u.id}`, { activo: false }],
        ["POST", `/api/usuarios/${u.id}/restablecer`, { que: "contrasena" }],
        ["POST", `/api/usuarios/${u.id}/restablecer`, { que: "totp" }],
      ] as const) {
        estados.push((await comoAdmin(metodo, ruta, cuerpo)).status);
      }
    } finally {
      comprobacion = sqlVarias(
        `DROP TRIGGER IF EXISTS prueba_falla_auditoria;
         SELECT count(*) AS n FROM equipos WHERE nombre = 'Equipo falla-auditoria';
         SELECT count(*) AS n FROM usuarios WHERE correo = ${lit(correo)};
         SELECT nombre, activo, hash_contrasena, intentos_fallidos,
           (SELECT count(*) FROM sesiones WHERE usuario_id = ${lit(u.id)}) AS sesiones
         FROM usuarios WHERE id = ${lit(u.id)}`,
      );
    }
    expect(estados).toEqual([500, 500, 500, 500, 500, 500]);
    const [, [equipos], [cuentas], [fila]] = comprobacion;
    expect(equipos.n).toBe(0);
    expect(cuentas.n).toBe(0);
    expect(fila).toEqual({ nombre: "Persona intacta", activo: 1, hash_contrasena: HASH_PRUEBA, intentos_fallidos: 0, sesiones: 1 });
    // La sesión del usuario sigue sirviendo y el alta se puede reintentar (no da 409).
    expect((await pedir("GET", "/api/yo", { correo: u.correo, cookie })).status).toBe(200);
    await crearUsuario({ nombre: "Persona", correo, rol: "miembro", equipo_id: equipo });
    expect(altasAuditadas(correo)).toBe(1);
  }, LENTA);
});

describe("auditoría", () => {
  it("ninguna fila contiene una temporal ni un hash", () => {
    expect(temporales.length).toBeGreaterThanOrEqual(4);
    const condiciones = [...temporales, "argon2", "$argon2id$"]
      .map((s) => `(coalesce(detalle, '') || accion || entidad) LIKE ${lit(`%${s}%`)}`)
      .join(" OR ");
    const [conSecretos, distintas] = sqlVarias(
      `SELECT id, accion, detalle FROM auditoria WHERE ${condiciones};
       SELECT DISTINCT accion FROM auditoria WHERE usuario_id = ${lit(admin.id)}`,
    );
    expect(conSecretos).toEqual([]);
    const acciones = distintas.map((f) => String(f.accion));
    for (const accion of [
      "equipo.crear", "equipo.editar", "usuario.crear", "usuario.editar",
      "usuario.restablecer_contrasena", "usuario.restablecer_totp",
    ]) {
      expect(acciones).toContain(accion);
    }
  });
});

/**
 * Deja como únicos administradores a `conservar` (los demás pasan a `miembro`), ejecuta
 * `prueba` y restablece el rol de los demás aunque la prueba falle. Las pruebas de esta
 * sección necesitan una base sin (otros) administradores; los archivos y las pruebas corren
 * de uno en uno, así que nadie más ve el cambio.
 */
async function conSoloEstosAdministradores(conservar: number[], prueba: () => Promise<void>): Promise<void> {
  const excluidos = conservar.length ? `AND id NOT IN (${conservar.map(lit).join(", ")})` : "";
  const degradados = sql(`UPDATE usuarios SET rol = 'miembro' WHERE rol = 'admin' ${excluidos} RETURNING id`)
    .map((f) => Number(f.id));
  try {
    await prueba();
  } finally {
    if (degradados.length) {
      sql(`UPDATE usuarios SET rol = 'admin' WHERE id IN (${degradados.map(lit).join(", ")})`);
    }
  }
}

describe("siempre queda un administrador activo", () => {
  /**
   * Dos administradores (los únicos) se aplican `cuerpo` el uno al otro a la vez. Devuelve los
   * estados; afirma que queda al menos un administrador activo y que la auditoría tiene una
   * fila `usuario.editar` por cada respuesta 200 y ninguna por las rechazadas.
   */
  async function cruzado(cuerpo: Record<string, unknown>): Promise<number[]> {
    const [a, b] = await Promise.all(sembrarUsuarios([{ rol: "admin" }, { rol: "admin" }]).map(conSesionAdmin));
    let estados: number[] = [];
    await conSoloEstosAdministradores([a.id, b.id], async () => {
      const respuestas = await Promise.all([
        pedir("PATCH", `/api/usuarios/${b.id}`, { correo: a.correo, cookie: a.cookie, cuerpo }),
        pedir("PATCH", `/api/usuarios/${a.id}`, { correo: b.correo, cookie: b.cookie, cuerpo }),
      ]);
      estados = respuestas.map((r) => r.status);
      // La que pierde: o ya no puede (401 sin sesión / 403 sin rol) o la sentencia la frenó (422).
      // En local, wrangler atiende las dos casi en serie y suele ser lo primero.
      for (const r of respuestas) {
        if (r.status === 200) continue;
        expect([401, 403, 422], JSON.stringify(estados)).toContain(r.status);
        if (r.status === 422) {
          expect((await errorDe(r)).mensaje).toBe("Debe quedar al menos un administrador activo");
        }
      }
      const [[activos], [ediciones]] = sqlVarias(
        `SELECT count(*) AS n FROM usuarios WHERE rol = 'admin' AND activo = 1;
         SELECT count(*) AS n FROM auditoria WHERE accion = 'usuario.editar'
           AND usuario_id IN (${lit(a.id)}, ${lit(b.id)})`,
      );
      expect(Number(activos.n), JSON.stringify(estados)).toBeGreaterThanOrEqual(1);
      expect(ediciones.n).toBe(estados.filter((e) => e === 200).length);
    });
    return estados;
  }

  it("dos administradores que se desactivan entre sí a la vez: queda exactamente uno activo", async () => {
    const estados = await cruzado({ activo: false });
    expect(estados.filter((e) => e === 200), JSON.stringify(estados)).toHaveLength(1);
  }, LENTA);

  it("dos administradores que se quitan el rol entre sí a la vez: queda al menos uno", async () => {
    const estados = await cruzado({ rol: "miembro", equipo_id: equipo });
    expect(estados.filter((e) => e === 200), JSON.stringify(estados)).toHaveLength(1);
  }, LENTA);
});

describe("crear-admin", () => {
  const cargo = (args: string[]) =>
    spawnSync("cargo", ["run", "--quiet", "--manifest-path", join(RAIZ, "api", "Cargo.toml"),
      "--bin", "crear-admin", "--", ...args], { cwd: RAIZ, encoding: "utf8" });

  it("sin argumentos o con uno desconocido: uso por stderr y código distinto de 0", () => {
    for (const args of [[], ["--nombre", "A", "--correo", "a@x.mx", "--salida", "x", "--rol", "jefe"]]) {
      const r = cargo(args);
      expect(r.status, r.stderr).not.toBe(0);
      expect(r.stderr).toContain("cargo run --manifest-path api/Cargo.toml --bin crear-admin -- --nombre");
      expect(r.stdout).toBe("");
    }
  }, 300_000);

  it("genera el SQL, crea al administrador una sola vez y obliga a cambiar la temporal", async () => {
    const ruta = join(tmpdir(), `admin-${process.pid}-${Date.now()}.sql.tmp`);
    const correo = correoUnico("primer-admin");
    try {
      const r = cargo(["--nombre", "Raúl O'Brien", "--correo", `  ${correo.toUpperCase()} `, "--salida", ruta]);
      expect(r.status, r.stderr).toBe(0);
      const temporal = /Contraseña temporal[^:\n]*: ([A-Z2-9]{16})/.exec(r.stdout)?.[1] ?? "";
      expect(temporal, r.stdout).toMatch(TEMPORAL);
      expect(r.stdout.match(new RegExp(temporal, "g"))).toHaveLength(1);
      expect(r.stdout).toContain(`npx wrangler d1 execute kairos --remote --file "${ruta}"`);
      expect(r.stdout).toContain("--local");
      // No promete que la cuenta se cree: dice cuándo surte efecto y cómo comprobarlo.
      expect(r.stdout).toContain("si todavía no existe ningún administrador");
      expect(r.stdout).toContain(`--remote --command "SELECT correo FROM usuarios WHERE rol = 'admin'"`);
      const contenido = readFileSync(ruta, "utf8");
      expect(contenido).not.toContain(temporal);
      expect(contenido).toContain("'Raúl O''Brien'");
      expect(contenido).toContain(`'${correo}'`);

      // Un segundo intento no sobrescribe el archivo.
      const otra = cargo(["--nombre", "Otra", "--correo", correoUnico("otra"), "--salida", ruta]);
      expect(otra.status).not.toBe(0);
      expect(readFileSync(ruta, "utf8")).toBe(contenido);

      await conSoloEstosAdministradores([], async () => {
        sqlArchivo(ruta);
        sqlArchivo(ruta); // Aplicarlo otra vez no crea un segundo administrador.
        const admins = sql(`SELECT nombre, correo, equipo_id, debe_cambiar_contrasena, activo, totp_activo,
                              intentos_fallidos, creado_en FROM usuarios WHERE rol = 'admin'`);
        expect(admins).toHaveLength(1);
        expect(admins[0]).toMatchObject({
          nombre: "Raúl O'Brien", correo, equipo_id: null, debe_cambiar_contrasena: 1, activo: 1,
          totp_activo: 0, intentos_fallidos: 0,
        });
        expect(String(admins[0].creado_en)).toMatch(INSTANTE);
        const cookie = await iniciarSesion(correo, temporal);
        const yo = await pedir("GET", "/api/yo", { correo, cookie });
        expect(await yo.json()).toMatchObject({ rol: "admin", debe_cambiar_contrasena: true });
        expect((await pedir("GET", "/api/equipos", { correo, cookie })).status).toBe(403);
      });
    } finally {
      if (existsSync(ruta)) rmSync(ruta);
    }
  }, 300_000);

  it("si el archivo de salida ya existe, no lo toca", () => {
    const ruta = join(tmpdir(), `admin-existe-${process.pid}-${Date.now()}.sql.tmp`);
    writeFileSync(ruta, "previo");
    try {
      const r = cargo(["--nombre", "Ana", "--correo", correoUnico("ana"), "--salida", ruta]);
      expect(r.status).not.toBe(0);
      expect(r.stdout).toBe("");
      expect(readFileSync(ruta, "utf8")).toBe("previo");
    } finally {
      rmSync(ruta);
    }
  }, 300_000);
});
