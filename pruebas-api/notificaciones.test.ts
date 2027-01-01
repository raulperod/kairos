// El revisor envía también notificaciones push (Tarea 6 de la fase 5). Cada pasada se dispara
// con `POST /api/dev/avisos/correr` y el instante simulado; los correos van al simulador de
// Resend (puerto 8796) y las notificaciones al simulador de push (puerto 8795), que guarda cada
// petición cifrada para descifrarla aquí con las claves del equipo.
//
// En las pruebas del revisor las suscripciones se siembran por SQL; las de la Tarea 7 (al final)
// pasan por las rutas de suscripción y de prueba. La base es compartida: antes de cada prueba se
// apagan los dos canales de todas las cuentas y se vacían `avisos_enviados` y
// `suscripciones_push`.
import { createPublicKey, verify } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { APAGAR_AVISOS, lit, sql } from "./bd";
import * as push from "./push-simulado";
import * as resend from "./resend-simulado";
import {
  type OpcionesUsuario,
  type UsuarioSembrado,
  iniciarSesion,
  pedir,
  sembrarEquipo,
  sembrarUsuarios,
} from "./semillas";

const PUERTO_RESEND = 8796;
const PUERTO_PUSH = 8795;
const LENTA = 120_000;
/** `AVISOS_TOPE_DIARIO` de `wrangler.toml`. */
const TOPE_DIARIO = 60;
/** `URL_PUBLICA` de `wrangler.toml`: base de los enlaces y asunto (`sub`) de VAPID. */
const URL_PUBLICA = "https://kairos.example.com";
/** `push::cifrado::LARGO_RELLENO`: todo cuerpo cifrado mide esto, sea cual sea el texto. */
const LARGO_RELLENO = 2048;
const RUTA = "/api/dev/avisos/correr";
/** Corto: los nombres de equipo caben enteros en el título y el cuerpo de la notificación. */
const SUFIJO = String(Date.now() % 100_000);

interface Informe {
  enviados: number;
  fallidos: number;
  permanentes: number;
  por_tope: boolean;
  por_cuota: boolean;
  push_enviados?: number;
  push_fallidos?: number;
  push_borradas?: number;
}

interface Notificacion {
  titulo: string;
  cuerpo: string;
  url: string;
  tag: string;
}

/** Milisegundos de la hora local `HH:MM` del día `AAAA-MM-DD` en America/Hermosillo (UTC−7). */
function local(fecha: string, hora: string): number {
  const [a, m, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  return Date.UTC(a, m - 1, d, h + 7, mi);
}

/** Una pasada del revisor en `ahora`; exige 200. Sin envíos push, el JSON no trae sus campos. */
async function pasada(ahora: number): Promise<Required<Informe>> {
  const r = await pedir("POST", RUTA, { ahora });
  if (r.status !== 200) throw new Error(`POST ${RUTA}: ${r.status} ${await r.text()}`);
  const informe = (await r.json()) as Informe;
  return { push_enviados: 0, push_fallidos: 0, push_borradas: 0, ...informe };
}

interface Preferencias {
  /** Hora del resumen (la misma en los dos canales). */
  resumen?: string;
  resumenCorreo?: boolean;
  resumenPush?: boolean;
  /** Minutos del previo (los mismos en los dos canales). */
  previo?: number;
  previoCorreo?: boolean;
  previoPush?: boolean;
  asignacionCorreo?: boolean;
  asignacionPush?: boolean;
  semanalCorreo?: boolean;
  semanalPush?: boolean;
}

/** SQL de las preferencias de una cuenta, con los dos canales (lo no indicado, apagado). */
function sqlPreferencias(usuarioId: number, p: Preferencias): string {
  return `INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
            previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo,
            resumen_push, asignacion_push, previo_push, semanal_push)
          VALUES (${lit(usuarioId)}, ${lit(p.resumenCorreo ?? false)}, ${lit(p.resumen ?? null)},
            ${lit(p.previoCorreo ?? false)}, ${lit(p.previo ?? null)}, ${lit(p.asignacionCorreo ?? false)},
            ${lit(p.semanalCorreo ?? false)}, ${lit(p.resumenPush ?? false)}, ${lit(p.asignacionPush ?? false)},
            ${lit(p.previoPush ?? false)}, ${lit(p.semanalPush ?? false)})`;
}

interface OpcionesSerie {
  responsable: number;
  titulo: string;
  hora?: string | null;
  desde: string;
}

/**
 * SQL de una serie diaria (sin pasar por la API: no deja entrada en la bitácora), con su fila en
 * `responsables_serie` (la fuente de verdad de quién está a cargo).
 */
function sqlSerie(s: OpcionesSerie): string {
  return `INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, descripcion, hora,
            regla_tipo, regla_intervalo, fecha_inicio, arrastrar, creado_en)
          VALUES ((SELECT equipo_id FROM usuarios WHERE id = ${lit(s.responsable)}),
            ${lit(s.responsable)}, ${lit(s.responsable)}, ${lit(s.titulo)}, NULL, ${lit(s.hora ?? null)},
            'diaria', 1, ${lit(s.desde)}, 1, '2026-11-01T12:00:00Z');
          INSERT INTO responsables_serie (serie_id, usuario_id)
          VALUES (last_insert_rowid(), ${lit(s.responsable)})`;
}

/** Un equipo (navegador) suscrito, con sus claves para descifrar lo que le llegue. */
interface Equipo extends push.ParCliente {
  id: number;
  ruta: string;
}

let equiposSembrados = 0;

/** Siembra por SQL una suscripción de `usuarioId` que apunta al simulador de push. */
function suscribir(usuarioId: number): Equipo {
  equiposSembrados += 1;
  const par = push.parCliente();
  const ruta = `/push/${SUFIJO}-${equiposSembrados}`;
  const [fila] = sql(`INSERT INTO suscripciones_push (usuario_id, endpoint, p256dh, auth, creada_en)
       VALUES (${lit(usuarioId)}, ${lit(`http://127.0.0.1:${PUERTO_PUSH}${ruta}`)},
               ${lit(par.publicaB64url)}, ${lit(par.authB64url)}, '2026-11-10T12:00:00Z')
       RETURNING id`);
  return { ...par, id: Number(fila.id), ruta };
}

/** Las peticiones que recibió el simulador de push para `equipo`. */
function aEquipo(equipo: Equipo): push.PeticionPush[] {
  return push.peticiones().filter((p) => p.ruta === equipo.ruta);
}

/** La notificación de una petición, descifrada con las claves de `equipo`. */
function leer(p: push.PeticionPush, equipo: Equipo): Notificacion {
  return push.descifrar(p, equipo.privadaB64url, equipo.authB64url) as Notificacion;
}

/** Las notificaciones que recibió `equipo`, descifradas. */
function notificacionesDe(equipo: Equipo): Notificacion[] {
  return aEquipo(equipo).map((p) => leer(p, equipo));
}

/** Cuántos correos recibió `correo`. */
function correosA(correo: string): number {
  return resend.peticiones().filter((p) => (p.cuerpo as { to: string[] }).to.includes(correo)).length;
}

/** Tipos y claves reclamados por `usuarioId`, ordenados. */
function reclamados(usuarioId: number): { tipo: string; clave: string }[] {
  return sql(`SELECT tipo, clave FROM avisos_enviados WHERE usuario_id = ${lit(usuarioId)}
              ORDER BY tipo, clave`) as { tipo: string; clave: string }[];
}

/**
 * Comprueba la cabecera VAPID (RFC 8292): la pública del Worker, la firma ES256 válida con ella
 * y los reclamos `aud` (el origen del simulador), `exp` (12 h desde `ahora`) y `sub`.
 */
function exigirVapid(p: push.PeticionPush, ahora: number): void {
  const publica = inject("vapidPublica");
  const partes = /^vapid t=([^,\s]+), k=(\S+)$/.exec(String(p.cabeceras.authorization));
  expect(partes, "cabecera Authorization").not.toBeNull();
  const [, jwt, k] = partes ?? [];
  expect(k).toBe(publica);
  const [cabecera, reclamos, firma] = jwt.split(".");
  const bytes = Buffer.from(publica, "base64url");
  const clave = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: bytes.subarray(1, 33).toString("base64url"),
      y: bytes.subarray(33).toString("base64url"),
    },
    format: "jwk",
  });
  const valida = verify(
    "sha256",
    Buffer.from(`${cabecera}.${reclamos}`),
    { key: clave, dsaEncoding: "ieee-p1363" },
    Buffer.from(firma, "base64url"),
  );
  expect(valida, "firma ES256").toBe(true);
  expect(JSON.parse(Buffer.from(cabecera, "base64url").toString("utf8"))).toEqual({ typ: "JWT", alg: "ES256" });
  expect(JSON.parse(Buffer.from(reclamos, "base64url").toString("utf8"))).toEqual({
    aud: `http://127.0.0.1:${PUERTO_PUSH}`,
    exp: Math.floor(ahora / 1000) + 12 * 60 * 60,
    sub: URL_PUBLICA,
  });
}

function sembrar(lista: OpcionesUsuario[]): UsuarioSembrado[] {
  return sembrarUsuarios(lista);
}

interface ConSesion extends UsuarioSembrado {
  cookie: string;
}

async function conSesion(u: UsuarioSembrado, ahora: number): Promise<ConSesion> {
  return { ...u, cookie: await iniciarSesion(u.correo, undefined, undefined, ahora) };
}

async function crearSerie(quien: ConSesion, cuerpo: unknown, ahora: number): Promise<{ id: number }> {
  const r = await pedir("POST", "/api/series", { correo: quien.correo, cookie: quien.cookie, cuerpo, ahora });
  if (r.status !== 201) throw new Error(`POST /api/series: ${r.status} ${await r.text()}`);
  return r.json();
}

beforeAll(async () => {
  await resend.arrancar(PUERTO_RESEND);
  await push.arrancar(PUERTO_PUSH);
});

afterAll(async () => {
  await resend.detener();
  await push.detener();
  sql("DELETE FROM suscripciones_push");
});

beforeEach(() => {
  resend.limpiar();
  push.limpiar();
  sql(`DELETE FROM avisos_enviados;
       DELETE FROM suscripciones_push;
       ${APAGAR_AVISOS}`);
});

describe("asignación", () => {
  it("asignacion_llega_a_dos_equipos", async () => {
    const T = local("2026-12-01", "10:00");
    const equipo = sembrarEquipo(`Equipo Avisados ${SUFIJO}`);
    const [jefa, miembro] = sembrar([
      { nombre: "Julia Asignadora", rol: "jefe", equipoId: equipo },
      { nombre: "Mario Asignado", rol: "miembro", equipoId: equipo },
    ]);
    sql(sqlPreferencias(miembro.id, { asignacionPush: true }));
    const portatil = suscribir(miembro.id);
    const telefono = suscribir(miembro.id);
    const j = await conSesion(jefa, T);
    const serie = await crearSerie(j, {
      titulo: "Revisar inventario", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-12-02",
      hora: "09:00", responsable_id: miembro.id,
    }, T);
    const ahora = T + 5 * 60_000;
    expect(await pasada(ahora)).toEqual({
      enviados: 0, fallidos: 0, permanentes: 0, por_tope: false, por_cuota: false,
      push_enviados: 2, push_fallidos: 0, push_borradas: 0,
    });
    expect(resend.peticiones()).toHaveLength(0);
    expect(push.peticiones()).toHaveLength(2);
    for (const equipoDe of [portatil, telefono]) {
      const [p] = aEquipo(equipoDe);
      expect(p.metodo).toBe("POST");
      exigirVapid(p, ahora);
      expect(p.cabeceras["content-encoding"]).toBe("aes128gcm");
      expect(p.cabeceras.ttl).toBe(String(24 * 60 * 60));
      expect(p.cabeceras.urgency).toBe("normal");
      expect(leer(p, equipoDe)).toEqual({
        titulo: "Julia Asignadora te asignó una actividad",
        cuerpo: "Revisar inventario · empieza el mié 2 dic, 09:00",
        url: `${URL_PUBLICA}/actividad/${serie.id}?fecha=2026-12-02`,
        tag: `kairos-asignacion-${serie.id}:2026-12-02`,
      });
    }
    // La clave es la del correo: el id de la auditoría.
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'serie.crear' AND entidad = 'serie' AND entidad_id = ${lit(serie.id)}`);
    expect(reclamados(miembro.id)).toEqual([{ tipo: "asignacion_push", clave: String(entrada.id) }]);
    const marcadas = sql(`SELECT ultimo_envio_en FROM suscripciones_push WHERE usuario_id = ${lit(miembro.id)}`);
    expect(marcadas).toEqual([{ ultimo_envio_en: "2026-12-01T17:05:00Z" }, { ultimo_envio_en: "2026-12-01T17:05:00Z" }]);
    // No se repite.
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ push_enviados: 0 });
    expect(push.peticiones()).toHaveLength(2);
  }, LENTA);
});

describe("canales", () => {
  it("solo_correo_o_solo_notificacion", async () => {
    const [ambos, correo, notificacion, ninguno] = sembrar([
      { nombre: "Ana Ambos" }, { nombre: "Carla Correo" }, { nombre: "Nico Notificación" }, { nombre: "Nadia Nada" },
    ]);
    const canales: [UsuarioSembrado, boolean, boolean][] = [
      [ambos, true, true], [correo, true, false], [notificacion, false, true], [ninguno, false, false],
    ];
    const equipos = new Map<number, Equipo>();
    for (const [u, porCorreo, porPush] of canales) {
      sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: porCorreo, resumenPush: porPush })};
           ${sqlSerie({ responsable: u.id, titulo: "Verificar respaldo nocturno", hora: "08:00", desde: "2026-12-01" })}`);
      equipos.set(u.id, suscribir(u.id));
    }
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ enviados: 2, push_enviados: 2 });
    for (const [u, porCorreo, porPush] of canales) {
      expect(correosA(u.correo), `correo de ${u.id}`).toBe(porCorreo ? 1 : 0);
      const recibidas = notificacionesDe(equipos.get(u.id) as Equipo);
      expect(recibidas, `notificación de ${u.id}`).toHaveLength(porPush ? 1 : 0);
      const esperados = [
        ...(porCorreo ? [{ tipo: "resumen", clave: "2026-12-01" }] : []),
        ...(porPush ? [{ tipo: "resumen_push", clave: "2026-12-01" }] : []),
      ];
      expect(reclamados(u.id)).toEqual(esperados);
    }
    const [p] = aEquipo(equipos.get(ambos.id) as Equipo);
    expect(p.cabeceras.ttl).toBe(String(4 * 60 * 60));
    expect(p.cabeceras.urgency).toBe("normal");
    expect(leer(p, equipos.get(ambos.id) as Equipo)).toEqual({
      titulo: "Tu día: 1 para hoy",
      cuerpo: "Lo primero, a las 08:00: Verificar respaldo nocturno",
      url: `${URL_PUBLICA}/`,
      tag: "kairos-resumen-2026-12-01",
    });
    // Ninguno de los dos canales se repite.
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ enviados: 0, push_enviados: 0 });
  }, LENTA);

  it("sin_equipos_no_se_reclama_la_notificacion", async () => {
    const [u] = sembrar([{ nombre: "Sin Equipo" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Nadie la ve", desde: "2026-12-01" })}`);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ enviados: 0, push_enviados: 0 });
    expect(reclamados(u.id)).toEqual([]);
  }, LENTA);
});

describe("tope de Resend", () => {
  it("push_no_cuenta_para_el_tope_de_resend", async () => {
    const [uno, dos, otro] = sembrar([{ nombre: "Tomás Tope" }, { nombre: "Tina Tope" }, { nombre: "Otro Remitido" }]);
    // Falta un correo para el tope; las notificaciones de hoy no cuentan. Si contaran, el tope
    // ya estaría pasado y no saldría ningún correo.
    const correos = Array.from({ length: TOPE_DIARIO - 1 }, (_, i) =>
      `(${lit(otro.id)}, 'resumen', ${lit(`sembrado-${i}`)}, '2026-12-01T00:00:00Z')`);
    const notificaciones = ["resumen_push", "previo_push", "asignacion_push", "semanal_push"].map((tipo) =>
      `(${lit(otro.id)}, ${lit(tipo)}, 'sembrado', '2026-12-01T00:00:00Z')`);
    sql(`${sqlPreferencias(uno.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
         ${sqlPreferencias(dos.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
         ${sqlSerie({ responsable: uno.id, titulo: "Antes del tope", desde: "2026-12-01" })};
         ${sqlSerie({ responsable: dos.id, titulo: "Sobre el tope", desde: "2026-12-01" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en)
         VALUES ${[...correos, ...notificaciones].join(", ")}`);
    const equipoUno = suscribir(uno.id);
    const equipoDos = suscribir(dos.id);
    // El correo de Tina choca con el tope; su notificación sale igual, sin la pausa de Resend.
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({
      enviados: 1, por_tope: true, push_enviados: 2, push_fallidos: 0,
    });
    expect(correosA(uno.correo)).toBe(1);
    expect(correosA(dos.correo)).toBe(0);
    expect(notificacionesDe(equipoUno)).toHaveLength(1);
    expect(notificacionesDe(equipoDos)).toHaveLength(1);
  }, LENTA);
});

describe("fallos por equipo", () => {
  it("equipo_410_se_borra_y_los_demas_reciben", async () => {
    const [u] = sembrar([{ nombre: "Tres Equipos" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Para todos", desde: "2026-12-01" })}`);
    const [vivo, muerto, otroVivo] = [suscribir(u.id), suscribir(u.id), suscribir(u.id)];
    // Se envían en orden de id: el segundo ya no existe.
    push.programar(201);
    push.programar(410);
    push.programar(201);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({
      push_enviados: 2, push_fallidos: 0, push_borradas: 1,
    });
    expect(notificacionesDe(vivo)).toHaveLength(1);
    expect(aEquipo(muerto)).toHaveLength(1);
    expect(notificacionesDe(otroVivo)).toHaveLength(1);
    const quedan = sql(`SELECT id FROM suscripciones_push WHERE usuario_id = ${lit(u.id)} ORDER BY id`);
    expect(quedan.map((f) => Number(f.id))).toEqual([vivo.id, otroVivo.id]);
    // El aviso queda reclamado y no se repite.
    expect(reclamados(u.id)).toEqual([{ tipo: "resumen_push", clave: "2026-12-01" }]);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 0 });
    expect(push.peticiones()).toHaveLength(3);
  }, LENTA);

  it("todos_500_suelta_y_reintenta_en_la_siguiente_pasada", async () => {
    const [u] = sembrar([{ nombre: "Rita Reintento" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Con reintento", desde: "2026-12-01" })}`);
    const [a, b] = [suscribir(u.id), suscribir(u.id)];
    push.programar(500);
    push.programar(503);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 0, push_fallidos: 2 });
    expect(reclamados(u.id)).toEqual([]);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 2, push_fallidos: 0 });
    expect(aEquipo(a)).toHaveLength(2);
    expect(aEquipo(b)).toHaveLength(2);
    expect(reclamados(u.id)).toEqual([{ tipo: "resumen_push", clave: "2026-12-01" }]);
  }, LENTA);

  it("push_redirigido_no_se_sigue", async () => {
    const [u] = sembrar([{ nombre: "Rodrigo Redirigido" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Sin seguir", desde: "2026-12-01" })}`);
    const [redirige, falla] = [suscribir(u.id), suscribir(u.id)];
    // 302 a /push/redirigido (permanente) y 500 (reintentable): como uno fue permanente, el
    // reclamo se queda.
    push.programar(302);
    push.programar(500);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 0, push_fallidos: 2 });
    expect(push.peticiones().map((p) => p.ruta)).toEqual([redirige.ruta, falla.ruta]);
    expect(reclamados(u.id)).toEqual([{ tipo: "resumen_push", clave: "2026-12-01" }]);
    // Ninguna se borra: un permanente se registra y la suscripción sigue.
    expect(sql(`SELECT count(*) AS n FROM suscripciones_push WHERE usuario_id = ${lit(u.id)}`)).toEqual([{ n: 2 }]);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 0, push_fallidos: 0 });
    expect(push.peticiones()).toHaveLength(2);
  }, LENTA);

  it("fallo_de_push_no_frena_el_correo", async () => {
    const [uno, dos] = sembrar([{ nombre: "Pía Push Caído" }, { nombre: "Pepe Push Caído" }]);
    for (const u of [uno, dos]) {
      sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
           ${sqlSerie({ responsable: u.id, titulo: "Correo sí", desde: "2026-12-01" })}`);
      suscribir(u.id);
    }
    push.programar(500);
    push.programar(413);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({
      enviados: 2, fallidos: 0, push_enviados: 0, push_fallidos: 2,
    });
    expect(correosA(uno.correo)).toBe(1);
    expect(correosA(dos.correo)).toBe(1);
    // El 500 (reintentable) suelta su reclamo; el 413 (permanente) lo conserva.
    expect(reclamados(uno.id)).toEqual([{ tipo: "resumen", clave: "2026-12-01" }]);
    expect(reclamados(dos.id)).toEqual([
      { tipo: "resumen", clave: "2026-12-01" },
      { tipo: "resumen_push", clave: "2026-12-01" },
    ]);
  }, LENTA);

  it("vencido_de_push_suelta_el_reclamo", async () => {
    const [u] = sembrar([{ nombre: "Vicente Vencido" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Sin respuesta", desde: "2026-12-01" })}`);
    const equipo = suscribir(u.id);
    // El servicio tarda más que `LIMITE_ENVIO_MS` (10 s): el Worker aborta y es `Vencido`.
    push.programar(201, 12_000);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 0, push_fallidos: 1 });
    expect(reclamados(u.id)).toEqual([]);
    // Se reintenta en la siguiente pasada.
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 1, push_fallidos: 0 });
    expect(aEquipo(equipo)).toHaveLength(2);
    expect(reclamados(u.id)).toEqual([{ tipo: "resumen_push", clave: "2026-12-01" }]);
  }, LENTA);

  it("push_colgado_no_retrasa_los_correos_y_el_resto_sale_en_la_siguiente_pasada", async () => {
    const [uno, dos] = sembrar([{ nombre: "Primera Colgada" }, { nombre: "Segunda Sigue" }]);
    for (const u of [uno, dos]) {
      sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
           ${sqlSerie({ responsable: u.id, titulo: "Con fusible", desde: "2026-12-01" })}`);
    }
    const [equipoUno, equipoDos] = [suscribir(uno.id), suscribir(dos.id)];
    // 7 s: con el límite propio del push (5 s) es `Vencido`; con el del correo (10 s) llegaría.
    push.programar(201, 7_000);
    expect(await pasada(local("2026-12-01", "07:30"))).toEqual({
      enviados: 2, fallidos: 0, permanentes: 0, por_tope: false, por_cuota: false,
      push_enviados: 0, push_fallidos: 1, push_borradas: 0,
    });
    // El correo de la segunda persona salió en la misma pasada; su notificación no se intentó.
    expect(correosA(uno.correo)).toBe(1);
    expect(correosA(dos.correo)).toBe(1);
    expect(push.peticiones().map((p) => p.ruta)).toEqual([equipoUno.ruta]);
    // El vencido se soltó y el de la segunda persona ni se reclamó.
    expect(reclamados(uno.id)).toEqual([{ tipo: "resumen", clave: "2026-12-01" }]);
    expect(reclamados(dos.id)).toEqual([{ tipo: "resumen", clave: "2026-12-01" }]);
    // La pasada siguiente empieza con el fusible apagado: salen las dos notificaciones.
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ enviados: 0, push_enviados: 2 });
    expect(notificacionesDe(equipoDos)).toHaveLength(1);
    expect(aEquipo(equipoUno)).toHaveLength(2);
    expect(reclamados(dos.id)).toEqual([
      { tipo: "resumen", clave: "2026-12-01" },
      { tipo: "resumen_push", clave: "2026-12-01" },
    ]);
  }, LENTA);

  it("un_servicio_colgado_no_frena_a_los_demas_servicios", async () => {
    const [uno, dos] = sembrar([{ nombre: "Uno Colgado" }, { nombre: "Dos En Otro Servicio" }]);
    for (const u of [uno, dos]) {
      sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
           ${sqlSerie({ responsable: u.id, titulo: "Otro servicio", desde: "2026-12-01" })}`);
    }
    suscribir(uno.id);
    const equipoDos = suscribir(dos.id);
    // El mismo simulador con otro nombre de host: para la pasada es otro servicio.
    sql(`UPDATE suscripciones_push SET endpoint = replace(endpoint, '127.0.0.1', 'localhost') WHERE id = ${lit(equipoDos.id)}`);
    push.programar(201, 7_000);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 1, push_fallidos: 1 });
    expect(aEquipo(equipoDos)).toHaveLength(1);
    expect(reclamados(uno.id)).toEqual([]);
  }, LENTA);

  it("muchas_actividades_a_la_misma_hora_salen_en_varias_pasadas_y_no_frenan_a_los_demas", async () => {
    const [una, otra] = sembrar([{ nombre: "Una Con Muchas" }, { nombre: "Otra Con Una" }]);
    const previo = (id: number) => sqlPreferencias(id, { previo: 60, previoPush: true });
    sql([previo(una.id), previo(otra.id), ...Array.from({ length: 55 }, (_, i) =>
      sqlSerie({ responsable: una.id, titulo: `Muchas ${i}`, hora: "08:30", desde: "2026-12-01" })),
      sqlSerie({ responsable: otra.id, titulo: "La única", hora: "08:30", desde: "2026-12-01" })].join(";\n"));
    const [equipoUna, equipoOtra] = [suscribir(una.id), suscribir(otra.id)];
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 51 });
    expect(aEquipo(equipoOtra)).toHaveLength(1);
    expect(await pasada(local("2026-12-01", "07:40"))).toMatchObject({ push_enviados: 5 });
    // Cada una llegó una vez.
    expect(aEquipo(equipoUna)).toHaveLength(55);
    expect(await pasada(local("2026-12-01", "07:45"))).toMatchObject({ push_enviados: 0 });
  }, LENTA);

  it("muchas_asignaciones_de_una_persona_no_frenan_las_de_otra_ni_los_previos", async () => {
    const T = local("2026-12-01", "07:30");
    const equipo = sembrarEquipo(`Equipo Muchas ${SUFIJO}`);
    const [jefa, otra, miembro] = sembrar([
      { nombre: "Jefa De Muchas", rol: "jefe", equipoId: equipo },
      { nombre: "Otra Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Recibe Muchas", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(miembro.id, { asignacionPush: true, previo: 5, previoPush: true })};
         ${sqlSerie({ responsable: miembro.id, titulo: "Con previo", hora: "07:40", desde: "2026-12-01" })}`);
    const suyo = suscribir(miembro.id);
    const crear = async (quien: typeof jefa, titulo: string) => crearSerie(await conSesion(quien, T), {
      titulo, regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-12-02", responsable_id: miembro.id,
    }, T);
    const primera = await crear(jefa, "Muchas");
    // Otras 29 altas de la misma jefa, antes que la de la otra.
    sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
         INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en)
         SELECT a.usuario_id, a.accion, a.entidad, a.entidad_id, a.detalle, a.creado_en FROM auditoria a, n
         WHERE a.accion = 'serie.crear' AND a.entidad_id = ${lit(primera.id)}`);
    await crear(otra, "Una");
    // 25 de la primera jefa, la de la otra y el previo.
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ push_enviados: 27 });
    expect(reclamados(miembro.id).filter((r) => r.tipo === "previo_push")).toHaveLength(1);
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ push_enviados: 5 });
    expect(await pasada(T + 15 * 60_000)).toMatchObject({ push_enviados: 0 });
    expect(aEquipo(suyo)).toHaveLength(32);
  }, LENTA);

  it("quien_no_puede_recibir_no_frena_los_avisos_de_la_misma_jefa_a_otros", async () => {
    const T = local("2026-12-01", "11:00");
    const equipo = sembrarEquipo(`Equipo Colgado ${SUFIJO}`);
    const [jefa, colgado, sano] = sembrar([
      { nombre: "Jefa De Ambos", rol: "jefe", equipoId: equipo },
      { nombre: "No Responde", equipoId: equipo },
      { nombre: "Si Responde", equipoId: equipo },
    ]);
    sql([colgado, sano].map((u) => sqlPreferencias(u.id, { asignacionPush: true })).join(";\n"));
    suscribir(colgado.id);
    const suyo = suscribir(sano.id);
    sql(`UPDATE suscripciones_push SET endpoint = replace(endpoint, '127.0.0.1', 'localhost') WHERE id = ${lit(suyo.id)}`);
    const j = await conSesion(jefa, T);
    const crear = (responsable_id: number) => crearSerie(j, {
      titulo: "De la jefa", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-12-02", responsable_id,
    }, T);
    const primera = await crear(colgado.id);
    sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 29)
         INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en)
         SELECT a.usuario_id, a.accion, a.entidad, a.entidad_id, a.detalle, a.creado_en FROM auditoria a, n
         WHERE a.accion = 'serie.crear' AND a.entidad_id = ${lit(primera.id)}`);
    await crear(sano.id);
    push.programar(201, 7_000);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ push_enviados: 1, push_fallidos: 1 });
    expect(aEquipo(suyo)).toHaveLength(1);
  }, LENTA);

  it("un_equipo_muerto_no_se_reintenta_en_el_siguiente_previo", async () => {
    const [u] = sembrar([{ nombre: "Con Equipo Muerto" }]);
    sql([sqlPreferencias(u.id, { previo: 60, previoPush: true }), ...["Uno", "Dos"].map((titulo) =>
      sqlSerie({ responsable: u.id, titulo, hora: "08:30", desde: "2026-12-01" }))].join(";\n"));
    suscribir(u.id);
    push.programar(410);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 0, push_borradas: 1 });
    expect(push.peticiones()).toHaveLength(1);
  }, LENTA);

  it("muerta_y_reintentable_borra_la_muerta_y_suelta", async () => {
    const [u] = sembrar([{ nombre: "Mora Muerta" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Una muerta", desde: "2026-12-01" })}`);
    const [muerto, caido] = [suscribir(u.id), suscribir(u.id)];
    push.programar(410);
    push.programar(500);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({
      push_enviados: 0, push_fallidos: 1, push_borradas: 1,
    });
    const quedan = sql(`SELECT id FROM suscripciones_push WHERE usuario_id = ${lit(u.id)}`);
    expect(quedan.map((f) => Number(f.id))).toEqual([caido.id]);
    // Todos los que quedaban fallaron de forma reintentable: el aviso se suelta.
    expect(reclamados(u.id)).toEqual([]);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 1, push_borradas: 0 });
    expect(aEquipo(muerto)).toHaveLength(1);
    // El 500 de la primera pasada y la entrega de la segunda.
    expect(notificacionesDe(caido)).toHaveLength(2);
  }, LENTA);

  it("fallo_del_correo_no_frena_la_notificacion", async () => {
    const [uno, dos] = sembrar([{ nombre: "Cuota Uno" }, { nombre: "Cuota Dos" }]);
    const equipos = [uno, dos].map((u) => {
      sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
           ${sqlSerie({ responsable: u.id, titulo: "Notificación sí", desde: "2026-12-01" })}`);
      return suscribir(u.id);
    });
    // Resend agota su cuota en el primer correo: la pasada del correo se detiene; la de push no.
    resend.programar(429, { statusCode: 429, name: "daily_quota_exceeded", message: "cuota" });
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({
      enviados: 0, por_cuota: true, push_enviados: 2,
    });
    expect(resend.peticiones()).toHaveLength(1);
    for (const e of equipos) expect(notificacionesDe(e)).toHaveLength(1);
  }, LENTA);
});

describe("lecturas que fallan", () => {
  it("equipos_ilegibles_quedan_como_problema_sin_contar_para_el_fusible", async () => {
    const [u] = sembrar([{ nombre: "Ileana Ilegible" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: true, resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Con equipo roto", desde: "2026-11-17" })}`);
    const equipo = suscribir(u.id);
    // Un blob donde se espera texto: la suscripción ya no se puede leer.
    sql(`UPDATE suscripciones_push SET p256dh = X'41' WHERE id = ${lit(equipo.id)}`);
    try {
      const informe = await pasada(local("2026-11-17", "07:30"));
      // El correo sale igual y no hay errores que acerquen el fusible.
      expect(informe).toMatchObject({ enviados: 1, push_enviados: 0, problema: "base_de_datos:resumenes" });
      expect(informe).not.toHaveProperty("errores_bd");
      expect(correosA(u.correo)).toBe(1);
    } finally {
      sql(`DELETE FROM suscripciones_push WHERE id = ${lit(equipo.id)}`);
    }
  }, LENTA);
});

describe("escrituras que fallan", () => {
  // Un TRIGGER en la base local hace fallar justo una escritura de la persona de la prueba. El
  // problema queda en el estado sin contar para el fusible, y la pasada sigue: a otra persona, que
  // va después de la escritura rota en la misma sección (su id es mayor), le llega su correo.

  /** Instante ISO sin milisegundos, como el de la API. */
  const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
  const MINUTO = 60_000;
  const PROBLEMA = "base_de_datos:resumenes";

  beforeEach(() => {
    sql("DELETE FROM estado_avisos");
  });

  /** Corre `prueba` con un trigger que aborta las escrituras `cuando` (p. ej. `INSERT ON t`). */
  async function rompiendo(cuando: string, condicion: string, prueba: () => Promise<void>): Promise<void> {
    // Una prueba que venció por tiempo pudo no llegar a su `finally`.
    sql("DROP TRIGGER IF EXISTS prueba_romper");
    sql(`CREATE TRIGGER prueba_romper BEFORE ${cuando} WHEN ${condicion}
         BEGIN SELECT RAISE(ABORT, 'prueba'); END`);
    try {
      await prueba();
    } finally {
      sql("DROP TRIGGER prueba_romper");
    }
  }

  /** Alguien con resumen a las 07:30 por los canales pedidos, una actividad y un equipo. */
  function conResumen(nombre: string, canales: Preferencias) {
    const [u] = sembrar([{ nombre }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", ...canales })};
         ${sqlSerie({ responsable: u.id, titulo: nombre, desde: "2026-12-01" })}`);
    return { u, equipo: suscribir(u.id) };
  }

  const AMBOS: Preferencias = { resumenCorreo: true, resumenPush: true };

  /** Otra persona con resumen solo por correo; llamarla DESPUÉS de sembrar a la de la escritura rota. */
  const despues = (nombre: string) => conResumen(nombre, { resumenCorreo: true }).u;

  /** El problema quedó anotado en el día y no hay errores que acerquen el fusible. */
  function exigirProblema(informe: Informe): void {
    expect(informe).toMatchObject({ problema: PROBLEMA });
    expect(informe).not.toHaveProperty("errores_bd");
    expect(sql("SELECT errores_bd, ultimo_problema FROM estado_avisos"))
      .toEqual([{ errores_bd: 0, ultimo_problema: PROBLEMA }]);
  }

  const filas = (usuarioId: number) =>
    sql(`SELECT tipo, en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(usuarioId)} ORDER BY tipo`);

  it("apartar_la_notificacion_falla", async () => {
    const { u, equipo } = conResumen("Alma Sin Apartado", AMBOS);
    const otra = despues("Zoe Tras Apartar");
    await rompiendo("INSERT ON avisos_enviados", `NEW.usuario_id = ${lit(u.id)} AND NEW.tipo = 'resumen_push'`,
      async () => {
        const informe = await pasada(local("2026-12-01", "07:30"));
        exigirProblema(informe);
        expect(informe).toMatchObject({ enviados: 2, push_enviados: 0 });
        expect(correosA(u.correo)).toBe(1);
        expect(correosA(otra.correo)).toBe(1);
        expect(aEquipo(equipo)).toHaveLength(0);
      });
  }, LENTA);

  it("anotar_el_envio_del_equipo_falla", async () => {
    const { u, equipo } = conResumen("Marta Sin Marca", AMBOS);
    const otra = despues("Zoe Tras Marcar");
    await rompiendo("UPDATE ON suscripciones_push", `OLD.usuario_id = ${lit(u.id)}`, async () => {
      const informe = await pasada(local("2026-12-01", "07:30"));
      exigirProblema(informe);
      expect(informe).toMatchObject({ enviados: 2, push_enviados: 1 });
      expect(correosA(u.correo)).toBe(1);
      expect(correosA(otra.correo)).toBe(1);
      expect(aEquipo(equipo)).toHaveLength(1);
    });
  }, LENTA);

  it("borrar_el_equipo_muerto_falla", async () => {
    const { u, equipo } = conResumen("Benita Sin Borrado", AMBOS);
    const otra = despues("Zoe Tras Borrar");
    push.programar(410);
    await rompiendo("DELETE ON suscripciones_push", `OLD.usuario_id = ${lit(u.id)}`, async () => {
      const informe = await pasada(local("2026-12-01", "07:30"));
      exigirProblema(informe);
      expect(informe).toMatchObject({ enviados: 2, push_borradas: 1 });
      expect(correosA(u.correo)).toBe(1);
      expect(correosA(otra.correo)).toBe(1);
      expect(sql(`SELECT id FROM suscripciones_push WHERE usuario_id = ${lit(u.id)}`))
        .toEqual([{ id: equipo.id }]);
    });
  }, LENTA);

  it("reclamar_el_semanal_vacio_falla", async () => {
    // El lunes 30 de noviembre: un equipo sin series no tiene nada que contar. El otro equipo sí, y
    // su jefatura, con id mayor, recibe el semanal por correo en la misma sección.
    const mudo = sembrarEquipo(`Equipo Mudo ${SUFIJO}`);
    const activo = sembrarEquipo(`Equipo Activo ${SUFIJO}`);
    const [jefe, miembro, otra, suMiembro] = sembrar([
      { nombre: "Mudo Jefe", rol: "jefe", equipoId: mudo },
      { nombre: "Muda Miembro", rol: "miembro", equipoId: mudo },
      { nombre: "Activa Jefa", rol: "jefe", equipoId: activo },
      { nombre: "Activo Miembro", rol: "miembro", equipoId: activo },
    ]);
    sql(`${sqlPreferencias(jefe.id, { semanalPush: true })}; ${sqlPreferencias(miembro.id, {})};
         ${sqlPreferencias(otra.id, { semanalCorreo: true })}; ${sqlPreferencias(suMiembro.id, {})};
         ${sqlSerie({ responsable: suMiembro.id, titulo: "Algo que contar", desde: "2026-11-23" })}`);
    const equipo = suscribir(jefe.id);
    try {
      await rompiendo("INSERT ON avisos_enviados", `NEW.usuario_id = ${lit(jefe.id)} AND NEW.tipo = 'semanal_push'`,
        async () => {
          const informe = await pasada(local("2026-11-30", "07:30"));
          expect(informe).toMatchObject({ enviados: 1, push_enviados: 0, problema: "base_de_datos:semanales" });
          expect(informe).not.toHaveProperty("errores_bd");
          expect(sql("SELECT errores_bd, ultimo_problema FROM estado_avisos"))
            .toEqual([{ errores_bd: 0, ultimo_problema: "base_de_datos:semanales" }]);
          expect(correosA(otra.correo)).toBe(1);
          expect(aEquipo(equipo)).toHaveLength(0);
          expect(filas(jefe.id)).toEqual([]);
        });
    } finally {
      sql(`UPDATE usuarios SET activo = 0 WHERE id IN (${[jefe, miembro, otra, suMiembro]
        .map((u) => lit(u.id)).join(", ")})`);
    }
  }, LENTA);

  for (const [canal, tipo] of [["correo", "resumen"], ["notificacion", "resumen_push"]] as const) {
    it(`confirmar_falla_y_el_aviso_se_reintenta_al_vencer (${canal})`, async () => {
      const { u, equipo } = conResumen(`Confirmar ${canal}`, AMBOS);
      const otra = despues(`Zoe Tras Confirmar ${canal}`);
      const ahora = local("2026-12-01", "07:30");
      const enviados = () => (canal === "correo" ? correosA(u.correo) : aEquipo(equipo).length);
      await rompiendo(
        "UPDATE ON avisos_enviados",
        `OLD.usuario_id = ${lit(u.id)} AND OLD.tipo = ${lit(tipo)} AND NEW.en_curso_hasta IS NULL`,
        async () => {
          const informe = await pasada(ahora);
          exigirProblema(informe);
          // Los dos canales salen: el fallo es posterior al envío.
          expect(informe).toMatchObject({ enviados: 2, push_enviados: 1 });
          expect(correosA(u.correo)).toBe(1);
          expect(correosA(otra.correo)).toBe(1);
          expect(filas(u.id).find((f) => f.tipo === tipo)).toEqual({ tipo, en_curso_hasta: iso(ahora + 15 * MINUTO) });
        },
      );
      // Vigente todavía no se repite; vencido, sí.
      await pasada(ahora + 5 * MINUTO);
      expect(enviados()).toBe(1);
      await pasada(ahora + 20 * MINUTO);
      expect(enviados()).toBe(2);
      expect(filas(u.id).find((f) => f.tipo === tipo)).toEqual({ tipo, en_curso_hasta: null });
    }, LENTA);
  }
});

describe("estado de los avisos con todos los contadores", () => {
  it("dos_pasadas_suman_cada_contador", async () => {
    sql("DELETE FROM estado_avisos");
    // Se parte de una fila con un valor distinto por columna: una suma que falte o que tome la
    // columna equivocada se nota.
    sql(`INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, correos_enviados,
           correos_fallidos, correos_permanentes, push_enviados, push_fallidos, push_borradas,
           errores_bd, por_tope, por_cuota)
         VALUES ('2026-12-02', 1, '2026-12-02T12:00:00Z', 10, 20, 30, 40, 50, 60, 70, 1, 0)`);
    // En orden de id: así les tocan las respuestas programadas de cada simulador.
    const [falla, rechazado, bien, llega, caido, muerto, ilegible] = sembrar(
      ["Falla", "Rechazado", "Bien", "Llega", "Caído", "Muerto", "Ilegible"].map((n) => ({ nombre: `Suma ${n}` })),
    );
    const todos = [falla, rechazado, bien, llega, caido, muerto, ilegible];
    // La ilegible va por notificación: tras la cuota el correo ya no se revisa.
    const porCorreo = [falla, rechazado, bien];
    sql(todos
      .map((u) => `${sqlPreferencias(u.id, {
        resumen: "07:30",
        resumenCorreo: porCorreo.includes(u),
        resumenPush: !porCorreo.includes(u),
      })}; ${sqlSerie({ responsable: u.id, titulo: "Para sumar", desde: "2026-12-02" })}`)
      .join("; "));
    for (const u of [llega, caido, muerto, ilegible]) suscribir(u.id);
    sql(`UPDATE series SET titulo = X'41' WHERE responsable_id = ${lit(ilegible.id)}`);
    try {
      resend.programar(500, { message: "caído" });
      resend.programar(403, { statusCode: 403, name: "validation_error", message: "sin verificar" });
      for (const estado of [201, 500, 410]) push.programar(estado);
      expect(await pasada(local("2026-12-02", "07:30"))).toMatchObject({
        enviados: 1, fallidos: 1, permanentes: 1, push_enviados: 1, push_fallidos: 1, push_borradas: 1,
        errores_bd: 1, por_cuota: false,
      });
      // Se reintentan el correo y la notificación soltados; Resend ya no tiene cuota.
      resend.programar(429, { statusCode: 429, name: "daily_quota_exceeded", message: "cuota" });
      push.programar(500);
      expect(await pasada(local("2026-12-02", "07:35"))).toMatchObject({
        enviados: 0, push_fallidos: 1, errores_bd: 1, por_cuota: true,
      });
    } finally {
      sql(`UPDATE series SET titulo = 'Para sumar' WHERE responsable_id = ${lit(ilegible.id)}`);
    }
    expect(sql(`SELECT pasadas, correos_enviados, correos_fallidos, correos_permanentes, push_enviados,
                  push_fallidos, push_borradas, errores_bd, por_tope, por_cuota
                FROM estado_avisos WHERE fecha = '2026-12-02'`)).toEqual([{
      pasadas: 3, correos_enviados: 11, correos_fallidos: 21, correos_permanentes: 31, push_enviados: 41,
      push_fallidos: 52, push_borradas: 61, errores_bd: 72, por_tope: 1, por_cuota: 1,
    }]);
  }, LENTA);

  it("las_marcas_de_tope_y_cuota_duran_todo_el_dia", async () => {
    sql(`DELETE FROM estado_avisos;
         INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, por_tope, por_cuota)
         VALUES ('2026-12-03', 1, '2026-12-03T12:00:00Z', 0, 0)`);
    const [u] = sembrar([{ nombre: "Marcela Marcas" }]);
    const relleno = Array.from({ length: TOPE_DIARIO }, (_, i) =>
      `(${lit(u.id)}, 'resumen', ${lit(`relleno-${i}`)}, '2026-12-03T00:00:00Z')`).join(", ");
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenCorreo: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Para marcar", desde: "2026-12-03" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${relleno}`);
    const marcas = () => sql("SELECT por_tope, por_cuota FROM estado_avisos WHERE fecha = '2026-12-03'");

    expect(await pasada(local("2026-12-03", "07:30"))).toMatchObject({ por_tope: true, por_cuota: false });
    expect(marcas()).toEqual([{ por_tope: 1, por_cuota: 0 }]);
    // Ya sin el tope, se agota la cuota: la marca del tope sigue.
    sql("DELETE FROM avisos_enviados");
    resend.programar(429, { statusCode: 429, name: "daily_quota_exceeded", message: "cuota" });
    expect(await pasada(local("2026-12-03", "07:35"))).toMatchObject({ por_tope: false, por_cuota: true });
    expect(marcas()).toEqual([{ por_tope: 1, por_cuota: 1 }]);
    // Una pasada sana no borra ninguna de las dos.
    expect(await pasada(local("2026-12-03", "07:40")))
      .toMatchObject({ enviados: 1, por_tope: false, por_cuota: false });
    expect(marcas()).toEqual([{ por_tope: 1, por_cuota: 1 }]);
  }, LENTA);
});

describe("apartados que vencen", () => {
  /** El `en_curso_hasta` de las filas de `usuarioId`. */
  const apartados = (usuarioId: number) =>
    sql(`SELECT tipo, en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(usuarioId)}`);

  it("notificacion_entregada_queda_hecha", async () => {
    const [u] = sembrar([{ nombre: "Nora Entregada" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Se entrega", desde: "2026-12-01" })}`);
    suscribir(u.id);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 1 });
    expect(apartados(u.id)).toEqual([{ tipo: "resumen_push", en_curso_hasta: null }]);
  }, LENTA);

  it("notificacion_apartada_y_vencida_se_retoma", async () => {
    const [u] = sembrar([{ nombre: "Néstor Retomado" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Se retoma", desde: "2026-12-01" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
         VALUES (${lit(u.id)}, 'resumen_push', '2026-12-01', '2026-12-01T14:15:00Z',
                 '2026-12-01T14:30:00Z')`);
    const equipo = suscribir(u.id);
    expect(await pasada(local("2026-12-01", "07:35"))).toMatchObject({ push_enviados: 1 });
    expect(notificacionesDe(equipo)).toHaveLength(1);
    expect(apartados(u.id)).toEqual([{ tipo: "resumen_push", en_curso_hasta: null }]);
  }, LENTA);

  it("todos_los_equipos_muertos_queda_hecha", async () => {
    const [u] = sembrar([{ nombre: "Muriel Sin Equipos" }]);
    sql(`${sqlPreferencias(u.id, { resumen: "07:30", resumenPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Sin a dónde llegar", desde: "2026-12-01" })}`);
    suscribir(u.id);
    suscribir(u.id);
    push.programar(410);
    push.programar(404);
    expect(await pasada(local("2026-12-01", "07:30"))).toMatchObject({ push_enviados: 0, push_borradas: 2 });
    expect(apartados(u.id)).toEqual([{ tipo: "resumen_push", en_curso_hasta: null }]);
  }, LENTA);
});

describe("previo", () => {
  it("previo_ttl_hasta_la_actividad_y_urgency_high", async () => {
    const [u] = sembrar([{ nombre: "Paula Previo" }]);
    sql(`${sqlPreferencias(u.id, { previo: 15, previoPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "Verificar respaldo nocturno", hora: "08:00", desde: "2026-11-25" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(u.id)}`);
    const equipo = suscribir(u.id);
    expect(await pasada(local("2026-12-01", "07:40"))).toMatchObject({ push_enviados: 0 });
    expect(await pasada(local("2026-12-01", "07:47"))).toMatchObject({ push_enviados: 1 });
    expect(await pasada(local("2026-12-01", "07:50"))).toMatchObject({ push_enviados: 0 });
    const [p] = aEquipo(equipo);
    expect(aEquipo(equipo)).toHaveLength(1);
    // De las 07:47 a las 08:00.
    expect(p.cabeceras.ttl).toBe(String(13 * 60));
    expect(p.cabeceras.urgency).toBe("high");
    expect(leer(p, equipo)).toEqual({
      titulo: "En 15 minutos, a las 08:00",
      cuerpo: "Verificar respaldo nocturno",
      url: `${URL_PUBLICA}/`,
      tag: `kairos-previo-${serie.id}:2026-12-01`,
    });
    expect(reclamados(u.id)).toEqual([{ tipo: "previo_push", clave: `${serie.id}:2026-12-01` }]);
  }, LENTA);
});

describe("semanal", () => {
  it("semanal_de_la_administracion_es_una_sola_notificacion", async () => {
    // Una semana de 2025 anterior a las series de los demás archivos: solo cuentan estos equipos.
    const norte = `Equipo Boreal ${SUFIJO}`;
    const sur = `Equipo Austral ${SUFIJO}`;
    const vacio = `Equipo Yermo ${SUFIJO}`;
    const [equipoNorte, equipoSur, equipoVacio] = [sembrarEquipo(norte), sembrarEquipo(sur), sembrarEquipo(vacio)];
    const [jefeNorte, miembroNorte, miembroSur, miembroVacio, admin] = sembrar([
      { nombre: "Bruno Boreal", rol: "jefe", equipoId: equipoNorte },
      { nombre: "Berta Boreal", rol: "miembro", equipoId: equipoNorte },
      { nombre: "Aurora Austral", rol: "miembro", equipoId: equipoSur },
      { nombre: "Yago Yermo", rol: "miembro", equipoId: equipoVacio },
      { nombre: "Adela Admin", rol: "admin" },
    ]);
    // Los miembros, sin avisos (sin fila tendrían el resumen por correo de por defecto).
    sql(`${sqlPreferencias(jefeNorte.id, { semanalPush: true })}; ${sqlPreferencias(admin.id, { semanalPush: true })};
         ${[miembroNorte, miembroSur, miembroVacio].map((m) => sqlPreferencias(m.id, {})).join("; ")};
         ${sqlSerie({ responsable: miembroNorte.id, titulo: "Bitácora boreal", desde: "2025-03-03" })};
         ${sqlSerie({ responsable: miembroSur.id, titulo: "Bitácora austral", desde: "2025-03-03" })}`);
    const delJefe = suscribir(jefeNorte.id);
    const delAdmin = suscribir(admin.id);
    const informe = await pasada(local("2025-03-17", "07:30")).finally(() => {
      // Las series diarias siguen después de esta semana: sin personas activas, estos equipos
      // ya no entran en el semanal de la administración de otras pruebas (avisos.test.ts).
      sql(`UPDATE usuarios SET activo = 0 WHERE id IN (${[jefeNorte, miembroNorte, miembroSur, miembroVacio, admin]
        .map((u) => lit(u.id)).join(", ")})`);
    });
    expect(informe).toMatchObject({ enviados: 0, push_enviados: 2 });
    const [deJefe] = notificacionesDe(delJefe);
    expect(notificacionesDe(delJefe)).toHaveLength(1);
    expect(deJefe.titulo).toMatch(new RegExp(`^Equipo Boreal ${SUFIJO}: .+ la semana pasada$`));
    expect(deJefe.url).toBe(`${URL_PUBLICA}/seguimiento/estadisticas?desde=2025-03-10&hasta=2025-03-16`);
    expect(deJefe.tag).toBe("kairos-semanal-2025-03-17");
    const deAdmin = notificacionesDe(delAdmin);
    expect(deAdmin).toHaveLength(1);
    expect(deAdmin[0].titulo).toBe("Tus 2 equipos la semana pasada");
    expect(deAdmin[0].cuerpo).toContain(`Boreal ${SUFIJO}`);
    expect(deAdmin[0].cuerpo).toContain(`Austral ${SUFIJO}`);
    expect(deAdmin[0].cuerpo).not.toContain("Yermo");
    const [p] = aEquipo(delAdmin);
    expect(p.cabeceras.ttl).toBe(String(4 * 60 * 60));
    expect(reclamados(admin.id)).toEqual([{ tipo: "semanal_push", clave: "2025-03-10" }]);
  }, LENTA);
});

describe("contenido", () => {
  it("relleno_real_se_quita_al_descifrar", async () => {
    const [u] = sembrar([{ nombre: "Corta" }]);
    sql(`${sqlPreferencias(u.id, { previo: 5, previoPush: true })};
         ${sqlSerie({ responsable: u.id, titulo: "A", hora: "09:00", desde: "2026-12-01" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(u.id)}`);
    const equipo = suscribir(u.id);
    expect(await pasada(local("2026-12-01", "08:55"))).toMatchObject({ push_enviados: 1 });
    const [p] = aEquipo(equipo);
    // El tamaño no revela el largo del texto: siempre el relleno fijo.
    expect(p.cuerpo.length).toBe(LARGO_RELLENO);
    expect(leer(p, equipo)).toEqual({
      titulo: "En 5 minutos, a las 09:00",
      cuerpo: "A",
      url: `${URL_PUBLICA}/`,
      tag: `kairos-previo-${serie.id}:2026-12-01`,
    });
  }, LENTA);

  it("nunca_lleva_descripcion_ni_comentario", async () => {
    const T = local("2026-12-03", "07:00");
    const equipo = sembrarEquipo(`Equipo Discreto ${SUFIJO}`);
    const [jefa, miembro] = sembrar([
      { nombre: "Daniela Discreta", rol: "jefe", equipoId: equipo },
      { nombre: "Marco Reservado", rol: "miembro", equipoId: equipo },
    ]);
    const secretos = {
      descripcion: `DESCRIPCION-SECRETA-${SUFIJO}`,
      comentario: `COMENTARIO-SECRETO-${SUFIJO}`,
      motivo: `MOTIVO-SECRETO-${SUFIJO}`,
      subtarea: `SUBTAREA-SECRETA-${SUFIJO}`,
    };
    sql(sqlPreferencias(miembro.id, { resumen: "07:30", resumenPush: true, previo: 30, previoPush: true, asignacionPush: true }));
    const dispositivo = suscribir(miembro.id);
    const j = await conSesion(jefa, T);
    const serie = await crearSerie(j, {
      titulo: "Conciliar caja", descripcion: secretos.descripcion, regla_tipo: "diaria", regla_intervalo: 1,
      fecha_inicio: "2026-12-01", hora: "08:00", arrastrar: true, responsable_id: miembro.id,
      subtareas: [secretos.subtarea],
    }, T);
    sql(`INSERT INTO ocurrencias (serie_id, fecha_original, estado, fecha_nueva, motivo, comentario, version, actualizado_en)
         VALUES (${lit(serie.id)}, '2026-12-01', 'pendiente', NULL, NULL, ${lit(secretos.comentario)}, 1, '2026-12-01T20:00:00Z'),
                (${lit(serie.id)}, '2026-12-02', 'pospuesta', '2026-12-03', ${lit(secretos.motivo)},
                 ${lit(secretos.comentario)}, 1, '2026-12-02T20:00:00Z')`);
    // Asignación, dos previos (hoy y la del 2 pospuesta a hoy) y el resumen. Los previos se
    // reclaman como el correo: la pospuesta, con su fecha original y el día en que toca.
    expect(await pasada(local("2026-12-03", "07:30"))).toMatchObject({ enviados: 0, push_enviados: 4 });
    const recibidas = notificacionesDe(dispositivo);
    expect(recibidas.map((n) => n.tag).sort()).toEqual([
      `kairos-asignacion-${serie.id}:2026-12-01`,
      // La etiqueta es la clave del reclamo: la pospuesta a hoy no reemplaza a la de hoy en
      // el equipo.
      `kairos-previo-${serie.id}:2026-12-02:2026-12-03`,
      `kairos-previo-${serie.id}:2026-12-03`,
      "kairos-resumen-2026-12-03",
    ]);
    for (const n of recibidas) {
      expect(Object.keys(n).sort()).toEqual(["cuerpo", "tag", "titulo", "url"]);
      const texto = JSON.stringify(n);
      for (const secreto of Object.values(secretos)) expect(texto).not.toContain(secreto);
    }
    expect(recibidas.some((n) => n.cuerpo.includes("Conciliar caja"))).toBe(true);
    expect(reclamados(miembro.id).filter((r) => r.tipo === "previo_push").map((r) => r.clave)).toEqual([
      `${serie.id}:2026-12-02:2026-12-03`, `${serie.id}:2026-12-03`,
    ]);
  }, LENTA);
});

// ---------- Rutas de suscripción y notificación de prueba (Tarea 7) ----------

const RUTA_AVISOS = "/api/yo/avisos";
const RUTA_SUSCRIPCION = "/api/yo/notificaciones/suscripcion";
const RUTA_PRUEBA_PUSH = "/api/yo/notificaciones/prueba";

let equiposPorRuta = 0;

/** Un equipo que todavía no se suscribe: su `endpoint` apunta al simulador de push. */
function equipoNuevo(): Equipo {
  equiposPorRuta += 1;
  return { ...push.parCliente(), id: 0, ruta: `/push/${SUFIJO}-r${equiposPorRuta}` };
}

function endpointDe(equipo: Equipo): string {
  return `http://127.0.0.1:${PUERTO_PUSH}${equipo.ruta}`;
}

interface CuerpoSuscripcion {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** El cuerpo que manda el navegador (`PushSubscription.toJSON()`, sin `expirationTime`). */
function cuerpoSuscripcion(equipo: Equipo): CuerpoSuscripcion {
  return { endpoint: endpointDe(equipo), keys: { p256dh: equipo.publicaB64url, auth: equipo.authB64url } };
}

function api(quien: ConSesion, metodo: string, ruta: string, cuerpo: unknown, ahora: number): Promise<Response> {
  return pedir(metodo, ruta, { correo: quien.correo, cookie: quien.cookie, cuerpo, ahora });
}

/** Suscribe `equipo` por la ruta; exige 201 y devuelve el cuerpo. */
async function activar(quien: ConSesion, equipo: Equipo, ahora: number): Promise<Record<string, unknown>> {
  const r = await api(quien, "POST", RUTA_SUSCRIPCION, cuerpoSuscripcion(equipo), ahora);
  if (r.status !== 201) throw new Error(`POST ${RUTA_SUSCRIPCION}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** `endpoint` de las suscripciones de `usuarioId`, por id. */
function suscripcionesDe(usuarioId: number): string[] {
  return sql(`SELECT endpoint FROM suscripciones_push WHERE usuario_id = ${lit(usuarioId)} ORDER BY id`)
    .map((f) => String(f.endpoint));
}

/** Las seis claves de correo de la fase 4: resumen y previo, sin asignación ni semanal. */
const CORREO = {
  resumen_activo: true, resumen_hora: "07:30", previo_activo: true, previo_minutos: 15,
  asignacion_activo: false, semanal_equipo_activo: false,
};

describe("GET /api/yo/avisos con notificaciones", () => {
  it("get_trae_vapid_y_equipos", async () => {
    const T = local("2026-12-05", "10:00");
    const [u, otra] = sembrar([{ nombre: "Vera Vapid" }, { nombre: "Otra Persona" }]);
    const s = await conSesion(u, T);
    const o = await conSesion(otra, T);
    const inicial = await api(s, "GET", RUTA_AVISOS, undefined, T);
    expect(inicial.status).toBe(200);
    // Sin fila: los cuatro `*_push` en NULL se ven apagados.
    expect(await inicial.json()).toEqual({
      resumen_activo: true, resumen_hora: "07:30", previo_activo: false, previo_minutos: 15,
      asignacion_activo: true, semanal_equipo_activo: false,
      resumen_push: false, asignacion_push: false, previo_push: false, semanal_push: false,
      semanal_disponible: false, correo: u.correo,
      vapid_publica: inject("vapidPublica"), equipos_con_notificaciones: 0,
    });
    await activar(s, equipoNuevo(), T);
    await activar(s, equipoNuevo(), T);
    await activar(o, equipoNuevo(), T);
    const despues = await (await api(s, "GET", RUTA_AVISOS, undefined, T)).json();
    expect(despues).toMatchObject({ equipos_con_notificaciones: 2, resumen_push: true, asignacion_push: true });
    // El PUT responde lo mismo que el GET.
    const put = await api(s, "PUT", RUTA_AVISOS, { ...CORREO, previo_activo: false, asignacion_activo: true }, T);
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual(despues);
  }, LENTA);

  it("put_sin_push_muestra_los_guardados_y_no_los_cuenta_como_cambio", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Gema Guardada" }]);
    const s = await conSesion(u, T);
    const conPush = { ...CORREO, resumen_push: false, asignacion_push: true, previo_push: true, semanal_push: false };
    expect((await api(s, "PUT", RUTA_AVISOS, conPush, T)).status).toBe(200);
    const bitacora = () =>
      sql(`SELECT detalle FROM auditoria WHERE accion = 'avisos.preferencias' AND usuario_id = ${lit(u.id)}
           ORDER BY id`).map((f) => JSON.parse(String(f.detalle)));
    expect(bitacora()).toHaveLength(1);
    // El cuerpo de la fase 4 (sin `*_push`): D1 los conserva y la respuesta los muestra así.
    const r = await api(s, "PUT", RUTA_AVISOS, { ...CORREO, resumen_hora: "08:00" }, T);
    expect(await r.json()).toMatchObject({
      resumen_hora: "08:00", resumen_push: false, asignacion_push: true, previo_push: true, semanal_push: false,
    });
    expect(bitacora().at(-1)).toEqual({ campos: ["resumen_hora"] });
    // Un PUT que solo cambia notificaciones también deja su entrada.
    await api(s, "PUT", RUTA_AVISOS, { ...conPush, resumen_hora: "08:00", previo_push: false }, T);
    expect(bitacora().at(-1)).toEqual({ campos: ["previo_push"] });
  }, LENTA);
});

describe("POST y DELETE /api/yo/notificaciones/suscripcion", () => {
  it("primera_suscripcion_copia_el_correo_una_sola_vez", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Paco Primera" }]);
    const s = await conSesion(u, T);
    // Por correo: resumen y previo, sin asignación. Los `*_push` siguen en NULL.
    expect((await api(s, "PUT", RUTA_AVISOS, CORREO, T)).status).toBe(200);
    const equipo = equipoNuevo();
    const primera = await activar(s, equipo, T);
    expect(primera).toMatchObject({
      resumen_push: true, previo_push: true, asignacion_push: false, semanal_push: false,
      equipos_con_notificaciones: 1,
    });
    // Apaga el previo por notificación, desactiva el equipo y lo vuelve a activar.
    const apagar = { ...CORREO, resumen_push: true, asignacion_push: false, previo_push: false, semanal_push: false };
    expect(await (await api(s, "PUT", RUTA_AVISOS, apagar, T)).json()).toMatchObject({ previo_push: false });
    const baja = await api(s, "DELETE", RUTA_SUSCRIPCION, { endpoint: endpointDe(equipo) }, T);
    expect(baja.status).toBe(204);
    expect(await baja.text()).toBe("");
    expect(suscripcionesDe(u.id)).toEqual([]);
    const otraVez = await activar(s, equipo, T);
    expect(otraVez).toMatchObject({ resumen_push: true, previo_push: false, equipos_con_notificaciones: 1 });
    // Un segundo equipo tampoco copia nada.
    expect(await activar(s, equipoNuevo(), T)).toMatchObject({ previo_push: false, equipos_con_notificaciones: 2 });
    // Suscribir nunca hace una petición al `endpoint`.
    expect(push.peticiones()).toHaveLength(0);
  }, LENTA);

  it("sin_fila_de_preferencias_crea_las_del_rol_y_las_copia", async () => {
    const T = local("2026-12-05", "10:00");
    const equipo = sembrarEquipo(`Equipo Copia ${SUFIJO}`);
    const [jefe] = sembrar([{ nombre: "Jaime Jefe", rol: "jefe", equipoId: equipo }]);
    const s = await conSesion(jefe, T);
    expect(await activar(s, equipoNuevo(), T)).toMatchObject({
      resumen_activo: true, asignacion_activo: true, previo_activo: false, semanal_equipo_activo: true,
      resumen_push: true, asignacion_push: true, previo_push: false, semanal_push: true,
    });
  }, LENTA);

  it("el_mismo_navegador_cambia_de_cuenta", async () => {
    const T = local("2026-12-05", "10:00");
    const [ana, beto] = sembrar([{ nombre: "Ana Antes" }, { nombre: "Beto Después" }]);
    const a = await conSesion(ana, T);
    const b = await conSesion(beto, T);
    const navegador = equipoNuevo();
    await activar(a, navegador, T);
    expect(await activar(b, navegador, T)).toMatchObject({ equipos_con_notificaciones: 1 });
    // Una sola fila, ahora de la cuenta nueva: la anterior deja de recibir en ese equipo.
    const filas = sql(`SELECT usuario_id FROM suscripciones_push WHERE endpoint = ${lit(endpointDe(navegador))}`);
    expect(filas).toEqual([{ usuario_id: beto.id }]);
    expect(await (await api(a, "GET", RUTA_AVISOS, undefined, T)).json()).toMatchObject({
      equipos_con_notificaciones: 0,
    });
    // Ana ya no puede borrarla.
    expect((await api(a, "DELETE", RUTA_SUSCRIPCION, { endpoint: endpointDe(navegador) }, T)).status).toBe(204);
    expect(suscripcionesDe(beto.id)).toEqual([endpointDe(navegador)]);
    // La prueba de Beto llega a ese equipo; la de Ana no tiene a dónde ir.
    expect((await api(b, "POST", RUTA_PRUEBA_PUSH, undefined, T)).status).toBe(202);
    expect(notificacionesDe(navegador)).toHaveLength(1);
    expect((await api(a, "POST", RUTA_PRUEBA_PUSH, undefined, T)).status).toBe(422);
  }, LENTA);

  it("endpoint_no_permitido_422_sin_ninguna_peticion", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Eva Evil" }]);
    const s = await conSesion(u, T);
    const { keys } = cuerpoSuscripcion(equipoNuevo());
    for (const endpoint of [
      "https://169.254.169.254/latest/meta-data",
      "https://evil.com/fcm.googleapis.com",
      "https://fcm.googleapis.com.evil.com/x",
      "https://fcm.googleapis.com:8443/fcm/send/x",
      "http://fcm.googleapis.com/fcm/send/x",
      "http://127.0.0.2:8795/push/x",
      "",
      42,
    ]) {
      const r = await api(s, "POST", RUTA_SUSCRIPCION, { endpoint, keys }, T);
      expect(r.status, String(endpoint)).toBe(422);
      expect((await r.json()).error, String(endpoint)).toMatchObject({ codigo: "validacion", campo: "endpoint" });
    }
    const sinEndpoint = await api(s, "POST", RUTA_SUSCRIPCION, { keys }, T);
    expect(sinEndpoint.status).toBe(422);
    expect((await sinEndpoint.json()).error).toMatchObject({ campo: "endpoint" });
    expect(suscripcionesDe(u.id)).toEqual([]);
    expect(push.peticiones()).toHaveLength(0);
  }, LENTA);

  it("claves_invalidas_422_con_su_campo", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Clara Claves" }]);
    const s = await conSesion(u, T);
    const bueno = cuerpoSuscripcion(equipoNuevo());
    const casos: [unknown, string][] = [
      [{ ...bueno.keys, p256dh: "no-es-una-clave" }, "p256dh"],
      // 65 bytes que no son un punto de la curva.
      [{ ...bueno.keys, p256dh: Buffer.alloc(65, 4).toString("base64url") }, "p256dh"],
      [{ ...bueno.keys, auth: Buffer.alloc(8).toString("base64url") }, "auth"],
      [{ auth: bueno.keys.auth }, "p256dh"],
      [undefined, "p256dh"],
    ];
    for (const [keys, campo] of casos) {
      const r = await api(s, "POST", RUTA_SUSCRIPCION, { endpoint: bueno.endpoint, keys }, T);
      expect(r.status, campo).toBe(422);
      expect((await r.json()).error).toMatchObject({ codigo: "validacion", campo });
    }
    expect(suscripcionesDe(u.id)).toEqual([]);
  }, LENTA);

  it("una_cuenta_conserva_solo_diez_equipos_y_el_fragmento_no_da_otro", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Muchos Equipos" }]);
    const s = await conSesion(u, T);
    const equipos = Array.from({ length: 12 }, () => equipoNuevo());
    for (const [i, e] of equipos.entries()) {
      expect((await api(s, "POST", RUTA_SUSCRIPCION, cuerpoSuscripcion(e), T + i * 60_000)).status).toBe(201);
    }
    const ultimo = cuerpoSuscripcion(equipos[11]);
    const r = await api(s, "POST", RUTA_SUSCRIPCION, { ...ultimo, endpoint: `${ultimo.endpoint}#otro` }, T);
    expect(await r.json()).toMatchObject({ equipos_con_notificaciones: 10 });
    const quedan = sql(`SELECT endpoint FROM suscripciones_push WHERE usuario_id = ${lit(u.id)} ORDER BY id`);
    expect(quedan.map((f) => f.endpoint)).toEqual(equipos.slice(2).map((e) => cuerpoSuscripcion(e).endpoint));
  }, LENTA);

  it("mismo_endpoint_con_el_host_en_mayusculas_no_crea_otra_fila", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Mayra Mayúsculas" }]);
    const s = await conSesion(u, T);
    const { keys } = cuerpoSuscripcion(equipoNuevo());
    const ruta = `/fcm/send/Mayusculas-${SUFIJO}`;
    for (const endpoint of [`https://fcm.googleapis.com${ruta}`, `https://FCM.GoogleAPIs.com${ruta}`]) {
      expect((await api(s, "POST", RUTA_SUSCRIPCION, { endpoint, keys }, T)).status).toBe(201);
    }
    expect(suscripcionesDe(u.id)).toEqual([`https://fcm.googleapis.com${ruta}`]);
    // Desactivar con otra escritura del mismo `endpoint` también la encuentra.
    const baja = await api(s, "DELETE", RUTA_SUSCRIPCION, { endpoint: `https://Fcm.GoogleApis.COM:443${ruta}` }, T);
    expect(baja.status).toBe(204);
    expect(suscripcionesDe(u.id)).toEqual([]);
  }, LENTA);
});

describe("POST /api/yo/notificaciones/estado (Tarea 8a)", () => {
  const RUTA_ESTADO = "/api/yo/notificaciones/estado";
  const T = local("2026-12-05", "10:00");

  async function estado(quien: ConSesion, endpoint: unknown): Promise<Response> {
    return api(quien, "POST", RUTA_ESTADO, endpoint === undefined ? {} : { endpoint }, T);
  }

  it("estado_de_un_endpoint_propio_es_activo", async () => {
    const [u] = sembrar([{ nombre: "Esteban Estado" }]);
    const s = await conSesion(u, T);
    const { keys } = cuerpoSuscripcion(equipoNuevo());
    const ruta = `/fcm/send/Estado-${SUFIJO}`;
    const antes = await estado(s, `https://fcm.googleapis.com${ruta}`);
    expect(antes.status).toBe(200);
    expect(await antes.json()).toEqual({ activo: false });
    expect((await api(s, "POST", RUTA_SUSCRIPCION, { endpoint: `https://fcm.googleapis.com${ruta}`, keys }, T)).status)
      .toBe(201);
    for (const endpoint of [
      `https://fcm.googleapis.com${ruta}`,
      `https://FCM.GoogleAPIs.com${ruta}`,
      `https://fcm.googleapis.com:443${ruta}`,
    ]) {
      const r = await estado(s, endpoint);
      expect(r.status, endpoint).toBe(200);
      expect(await r.json(), endpoint).toEqual({ activo: true });
    }
    // Un `endpoint` no permitido o que no es URL: simplemente no está.
    for (const endpoint of ["https://evil.com/x", "no es una url"]) {
      expect(await (await estado(s, endpoint)).json(), endpoint).toEqual({ activo: false });
    }
    // Consultar no escribe nada ni hace peticiones.
    expect(sql(`SELECT ultimo_envio_en FROM suscripciones_push WHERE usuario_id = ${lit(u.id)}`))
      .toEqual([{ ultimo_envio_en: null }]);
    expect(push.peticiones()).toHaveLength(0);
  }, LENTA);

  it("estado_tras_cerrar_en_todos_es_inactivo", async () => {
    const [u] = sembrar([{ nombre: "Tomasa Todos" }]);
    const s = await conSesion(u, T);
    const equipo = equipoNuevo();
    await activar(s, equipo, T);
    expect(await (await estado(s, endpointDe(equipo))).json()).toEqual({ activo: true });
    const cierre = await pedir("DELETE", "/api/sesiones", { correo: u.correo, cookie: s.cookie, ahora: T });
    expect(cierre.status).toBe(204);
    const nueva = await conSesion(u, T);
    const r = await estado(nueva, endpointDe(equipo));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ activo: false });
  }, LENTA);

  it("estado_de_endpoint_de_otra_cuenta_es_inactivo", async () => {
    const [ana, beto] = sembrar([{ nombre: "Ana Dueña" }, { nombre: "Beto Curioso" }]);
    const a = await conSesion(ana, T);
    const b = await conSesion(beto, T);
    const equipo = equipoNuevo();
    await activar(a, equipo, T);
    expect(await (await estado(b, endpointDe(equipo))).json()).toEqual({ activo: false });
    expect(suscripcionesDe(ana.id)).toEqual([endpointDe(equipo)]);
    expect(await (await estado(a, endpointDe(equipo))).json()).toEqual({ activo: true });
  }, LENTA);

  it("estado_sin_endpoint_es_422", async () => {
    const [u] = sembrar([{ nombre: "Sin Dirección" }]);
    const s = await conSesion(u, T);
    for (const endpoint of [undefined, 42, null]) {
      const r = await estado(s, endpoint);
      expect(r.status, String(endpoint)).toBe(422);
      expect((await r.json()).error, String(endpoint)).toEqual({
        codigo: "validacion",
        mensaje: "La dirección de notificaciones del navegador no es válida",
        campo: "endpoint",
      });
    }
  }, LENTA);
});

describe("POST /api/yo/notificaciones/prueba", () => {
  const A_LAS_1042 = local("2026-11-17", "10:42");
  const MINUTO = 60_000;

  it("prueba_de_notificacion_llega_a_todos_los_equipos_y_limita_a_10_min", async () => {
    const [u] = sembrar([{ nombre: "Pedro Prueba" }]);
    const s = await conSesion(u, A_LAS_1042);
    const [portatil, telefono] = [equipoNuevo(), equipoNuevo()];
    await activar(s, portatil, A_LAS_1042);
    await activar(s, telefono, A_LAS_1042);
    const primera = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042);
    expect(primera.status).toBe(202);
    expect(await primera.json()).toEqual({ enviado_a_las: "10:42", otra_desde: "10:52", equipos: 2 });
    for (const equipo of [portatil, telefono]) {
      const recibidas = aEquipo(equipo);
      expect(recibidas).toHaveLength(1);
      const [p] = recibidas;
      exigirVapid(p, A_LAS_1042);
      expect(p.cabeceras["content-encoding"]).toBe("aes128gcm");
      expect(p.cabeceras.ttl).toBe("600");
      expect(p.cabeceras.urgency).toBe("normal");
      expect(leer(p, equipo)).toEqual({
        titulo: "Las notificaciones de Kairos funcionan",
        cuerpo: "Te llegarán aquí, en este navegador.",
        url: `${URL_PUBLICA}/cuenta#avisos`,
        tag: "kairos-prueba-2026-11-17T17:42",
      });
    }
    expect(reclamados(u.id)).toEqual([{ tipo: "prueba_push", clave: "2026-11-17T17:42" }]);
    // Ni un correo.
    expect(resend.peticiones()).toHaveLength(0);

    const pronto = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042 + 9 * MINUTO);
    expect(pronto.status).toBe(429);
    expect((await pronto.json()).error).toMatchObject({
      codigo: "demasiadas", enviado_a_las: "10:42", otra_desde: "10:52",
    });
    expect(push.peticiones()).toHaveLength(2);
    // El correo de prueba lleva su propia cuenta: la notificación no lo frena.
    expect((await api(s, "POST", "/api/yo/avisos/prueba", undefined, A_LAS_1042 + 9 * MINUTO)).status).toBe(202);

    const despues = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042 + 10 * MINUTO);
    expect(despues.status).toBe(202);
    expect(await despues.json()).toEqual({ enviado_a_las: "10:52", otra_desde: "11:02", equipos: 2 });
    expect(push.peticiones()).toHaveLength(4);
  }, LENTA);

  it("prueba_sin_equipos_422", async () => {
    const [u] = sembrar([{ nombre: "Sonia Sin Equipos" }]);
    const s = await conSesion(u, A_LAS_1042);
    const r = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042);
    expect(r.status).toBe(422);
    expect((await r.json()).error).toMatchObject({
      codigo: "validacion", mensaje: "Activa las notificaciones en este navegador primero.",
    });
    expect(reclamados(u.id)).toEqual([]);
  }, LENTA);

  it("prueba_con_el_servicio_caido_502_y_se_puede_reintentar", async () => {
    const [u] = sembrar([{ nombre: "Caída Total" }]);
    const s = await conSesion(u, A_LAS_1042);
    await activar(s, equipoNuevo(), A_LAS_1042);
    await activar(s, equipoNuevo(), A_LAS_1042);
    push.programar(500);
    push.programar(413);
    const r = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042);
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({
      error: {
        codigo: "servicio_push",
        mensaje: "No se pudo enviar: el servicio de notificaciones no respondió. Inténtalo en unos minutos.",
      },
    });
    // El reclamo se soltó: se puede reintentar enseguida.
    expect(reclamados(u.id)).toEqual([]);
    expect(suscripcionesDe(u.id)).toHaveLength(2);
    const otra = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042);
    expect(otra.status).toBe(202);
    expect(await otra.json()).toMatchObject({ equipos: 2 });
  }, LENTA);

  it("prueba_con_un_equipo_muerto_cuenta_solo_los_que_la_recibieron", async () => {
    const [u] = sembrar([{ nombre: "Medio Muerto" }]);
    const s = await conSesion(u, A_LAS_1042);
    const [vivo, muerto] = [equipoNuevo(), equipoNuevo()];
    await activar(s, vivo, A_LAS_1042);
    await activar(s, muerto, A_LAS_1042);
    push.programar(201);
    push.programar(410);
    const r = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042);
    expect(r.status).toBe(202);
    expect(await r.json()).toMatchObject({ equipos: 1 });
    expect(suscripcionesDe(u.id)).toEqual([endpointDe(vivo)]);
    // Si el único que queda también murió, ya no hay equipos: 422 y el reclamo se suelta.
    push.programar(410);
    const sola = await api(s, "POST", RUTA_PRUEBA_PUSH, undefined, A_LAS_1042 + 10 * MINUTO);
    expect(sola.status).toBe(422);
    expect(suscripcionesDe(u.id)).toEqual([]);
    expect(reclamados(u.id)).toEqual([{ tipo: "prueba_push", clave: "2026-11-17T17:42" }]);
  }, LENTA);
});

describe("modo restringido", () => {
  it("restringido_no_puede_usar_las_rutas_de_notificaciones", async () => {
    const T = local("2026-12-05", "10:00");
    const [u] = sembrar([{ nombre: "Rosa Restringida", debeCambiarContrasena: true }]);
    const s = await conSesion(u, T);
    const equipo = equipoNuevo();
    const casos: [string, string, unknown][] = [
      ["POST", RUTA_SUSCRIPCION, cuerpoSuscripcion(equipo)],
      ["DELETE", RUTA_SUSCRIPCION, { endpoint: endpointDe(equipo) }],
      ["POST", RUTA_PRUEBA_PUSH, undefined],
      ["POST", "/api/yo/notificaciones/estado", { endpoint: endpointDe(equipo) }],
    ];
    for (const [metodo, ruta, cuerpo] of casos) {
      expect((await api(s, metodo, ruta, cuerpo, T)).status, `${metodo} ${ruta}`).toBe(403);
    }
    expect(suscripcionesDe(u.id)).toEqual([]);
    expect(push.peticiones()).toHaveLength(0);
  }, LENTA);
});
