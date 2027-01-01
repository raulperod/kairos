// Preferencias de avisos y correo de prueba (Tarea 9 de la fase 4): `GET/PUT /api/yo/avisos` y
// `POST /api/yo/avisos/prueba`. Los correos van al simulador de Resend (puerto 8796; los
// archivos de la suite corren de uno en uno, así que comparten puerto sin chocar). Cada prueba
// siembra su propia persona: el límite de la prueba es por persona.
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { lit, sql } from "./bd";
import * as resend from "./resend-simulado";
import { type OpcionesUsuario, iniciarSesion, pedir, sembrarEquipo, sembrarUsuario } from "./semillas";

const PUERTO_RESEND = 8796;
const RUTA = "/api/yo/avisos";
const RUTA_PRUEBA = "/api/yo/avisos/prueba";

/** Milisegundos de la hora local `HH:MM` del día `AAAA-MM-DD` en America/Hermosillo (UTC−7). */
function local(fecha: string, hora: string): number {
  const [a, m, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  return Date.UTC(a, m - 1, d, h + 7, mi);
}

const A_LAS_1042 = local("2026-11-17", "10:42");
const MINUTO = 60_000;

const GUARDADAS = {
  resumen_activo: false,
  resumen_hora: "08:15",
  previo_activo: true,
  previo_minutos: 30,
  asignacion_activo: false,
  semanal_equipo_activo: true,
};

/** Los cuatro interruptores de notificación de quien nunca los inicializó: se ven apagados. */
const SIN_NOTIFICACIONES = {
  resumen_push: false,
  asignacion_push: false,
  previo_push: false,
  semanal_push: false,
};

interface Sesion {
  id: number;
  correo: string;
  cookie: string;
}

/** Siembra a una persona con sesión iniciada en `ahora`. */
async function persona(opciones: OpcionesUsuario = {}, ahora = A_LAS_1042): Promise<Sesion> {
  const u = sembrarUsuario(opciones);
  return { ...u, cookie: await iniciarSesion(u.correo, undefined, undefined, ahora) };
}

function api(quien: Sesion, metodo: string, ruta: string, cuerpo?: unknown, ahora = A_LAS_1042): Promise<Response> {
  return pedir(metodo, ruta, { correo: quien.correo, cookie: quien.cookie, cuerpo, ahora });
}

/** Entradas de la bitácora `avisos.preferencias` de una persona. */
function bitacora(usuarioId: number): { detalle: string }[] {
  return sql(
    `SELECT detalle FROM auditoria WHERE accion = 'avisos.preferencias' AND usuario_id = ${lit(usuarioId)} ORDER BY id`,
  ) as { detalle: string }[];
}

/** Cuántas filas `prueba` tiene la persona en `avisos_enviados`. */
function pruebasRegistradas(usuarioId: number): number {
  const filas = sql(
    `SELECT count(*) AS n FROM avisos_enviados WHERE usuario_id = ${lit(usuarioId)} AND tipo = 'prueba'`,
  );
  return Number(filas[0].n);
}

beforeAll(async () => {
  await resend.arrancar(PUERTO_RESEND);
});

afterAll(async () => {
  await resend.detener();
});

beforeEach(() => {
  resend.limpiar();
});

describe("GET y PUT /api/yo/avisos", () => {
  it("sin_fila_devuelve_los_valores_por_defecto_del_rol", async () => {
    const miembro = await persona({ rol: "miembro" });
    const m = await api(miembro, "GET", RUTA);
    expect(m.status).toBe(200);
    expect(await m.json()).toEqual({
      resumen_activo: true,
      resumen_hora: "07:30",
      previo_activo: false,
      previo_minutos: 15,
      asignacion_activo: true,
      semanal_equipo_activo: false,
      ...SIN_NOTIFICACIONES,
      semanal_disponible: false,
      correo: miembro.correo,
      vapid_publica: inject("vapidPublica"),
      equipos_con_notificaciones: 0,
    });

    const jefe = await persona({ rol: "jefe", equipoId: sembrarEquipo("Equipo avisos") });
    const j = await (await api(jefe, "GET", RUTA)).json();
    expect(j).toMatchObject({ semanal_equipo_activo: true, semanal_disponible: true });
  });

  it("guardar_y_leer", async () => {
    const jefe = await persona({ rol: "jefe", equipoId: sembrarEquipo("Equipo avisos") });
    const guardado = await api(jefe, "PUT", RUTA, GUARDADAS);
    expect(guardado.status).toBe(200);
    const esperado = {
      ...GUARDADAS, ...SIN_NOTIFICACIONES, semanal_disponible: true, correo: jefe.correo,
      vapid_publica: inject("vapidPublica"), equipos_con_notificaciones: 0,
    };
    expect(await guardado.json()).toEqual(esperado);
    const leido = await (await api(jefe, "GET", RUTA)).json();
    expect(leido).toEqual(esperado);
  });

  it("get_trae_el_correo_de_la_sesion", async () => {
    const m = await persona();
    expect(await (await api(m, "GET", RUTA)).json()).toMatchObject({ correo: m.correo });
  });

  it("miembro_no_puede_activar_semanal_422", async () => {
    const m = await persona({ rol: "miembro" });
    const r = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: true });
    expect(r.status).toBe(422);
    const { error } = await r.json();
    expect(error).toMatchObject({ codigo: "validacion", campo: "semanal_equipo_activo" });
    expect(bitacora(m.id)).toHaveLength(0);
  });

  it("quien_deja_de_ser_jefe_puede_guardar_lo_que_lee", async () => {
    // Una fila guardada cuando era jefe (semanal en 1) y el rol ya es miembro.
    const m = await persona({ rol: "miembro" });
    sql(`INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
           previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
         VALUES (${lit(m.id)}, 1, '08:15', 0, 15, 1, 1)`);
    const leido = await (await api(m, "GET", RUTA)).json();
    expect(leido).toMatchObject({ semanal_equipo_activo: false, semanal_disponible: false });
    // Tal cual lo devolvió el GET (la API ignora `semanal_disponible` y `correo`).
    const guardado = await api(m, "PUT", RUTA, leido);
    expect(guardado.status).toBe(200);
    expect(await guardado.json()).toEqual(leido);
    // Para la persona nada cambió: no hay entrada en la bitácora.
    expect(bitacora(m.id)).toHaveLength(0);
  });

  it("hora_invalida_422_en_resumen_hora", async () => {
    const m = await persona();
    for (const hora of ["7:30", "07:32", "25:00", "mediodía"]) {
      const r = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, resumen_hora: hora });
      expect(r.status, hora).toBe(422);
      expect((await r.json()).error).toMatchObject({ codigo: "validacion", campo: "resumen_hora" });
    }
  });

  it("bitacora_registra_cambio_de_preferencias", async () => {
    const m = await persona();
    // Parte de los valores por defecto: solo cambian la hora y la anticipación.
    const nuevas = {
      resumen_activo: true,
      resumen_hora: "08:00",
      previo_activo: false,
      previo_minutos: 60,
      asignacion_activo: true,
      semanal_equipo_activo: false,
    };
    expect((await api(m, "PUT", RUTA, nuevas)).status).toBe(200);
    const filas = bitacora(m.id);
    expect(filas).toHaveLength(1);
    expect(JSON.parse(filas[0].detalle)).toEqual({ campos: ["resumen_hora", "previo_minutos"] });
    // Nunca los valores.
    expect(filas[0].detalle).not.toContain("08:00");
  });

  it("put_sin_cambios_no_registra_en_bitacora", async () => {
    const m = await persona();
    const iguales = {
      resumen_activo: true,
      resumen_hora: "07:30",
      previo_activo: false,
      previo_minutos: 15,
      asignacion_activo: true,
      semanal_equipo_activo: false,
    };
    // Los valores por defecto del miembro: guardarlos tal cual no cambia nada.
    expect((await api(m, "PUT", RUTA, iguales)).status).toBe(200);
    expect(bitacora(m.id)).toHaveLength(0);
    // Un cambio sí se registra; repetirlo ya no.
    const otro = { ...iguales, previo_activo: true };
    expect((await api(m, "PUT", RUTA, otro)).status).toBe(200);
    expect(bitacora(m.id)).toHaveLength(1);
    expect((await api(m, "PUT", RUTA, otro)).status).toBe(200);
    expect(bitacora(m.id)).toHaveLength(1);
  });
});

/** Los cuatro interruptores de notificación guardados de una persona (sin fila: undefined). */
function interruptoresPush(usuarioId: number): Record<string, unknown> | undefined {
  return sql(
    `SELECT resumen_push, asignacion_push, previo_push, semanal_push
       FROM preferencias_avisos WHERE usuario_id = ${lit(usuarioId)}`,
  )[0];
}

describe("interruptores de notificación en PUT /api/yo/avisos (Tarea 4 de la fase 5)", () => {
  const PUSH = { resumen_push: true, asignacion_push: false, previo_push: true, semanal_push: false };

  it("guardar_con_los_cuatro_push_los_deja_inicializados_sin_suscripcion", async () => {
    const m = await persona();
    const r = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, ...PUSH });
    expect(r.status).toBe(200);
    // Desde la Tarea 7, la respuesta trae también los interruptores de notificación.
    expect(await r.json()).toEqual({
      ...GUARDADAS, semanal_equipo_activo: false, ...PUSH, semanal_disponible: false, correo: m.correo,
      vapid_publica: inject("vapidPublica"), equipos_con_notificaciones: 0,
    });
    expect(interruptoresPush(m.id)).toEqual({
      resumen_push: 1, asignacion_push: 0, previo_push: 1, semanal_push: 0,
    });
    expect(sql(`SELECT count(*) AS n FROM suscripciones_push WHERE usuario_id = ${lit(m.id)}`))
      .toEqual([{ n: 0 }]);
  });

  it("guardar_sin_push_no_los_toca", async () => {
    const m = await persona();
    // Sin fila: el guardado de la fase 4 los deja en NULL (sin inicializar).
    expect((await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false })).status).toBe(200);
    expect(interruptoresPush(m.id)).toEqual({
      resumen_push: null, asignacion_push: null, previo_push: null, semanal_push: null,
    });
    // Ya inicializados: guardar otra vez sin ellos los conserva.
    expect((await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, ...PUSH })).status).toBe(200);
    expect((await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, resumen_activo: true })).status)
      .toBe(200);
    expect(interruptoresPush(m.id)).toEqual({
      resumen_push: 1, asignacion_push: 0, previo_push: 1, semanal_push: 0,
    });
  });

  it("miembro_con_semanal_push_422", async () => {
    const m = await persona({ rol: "miembro" });
    const r = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, ...PUSH, semanal_push: true });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toMatchObject({ codigo: "validacion", campo: "semanal_push" });
    expect(interruptoresPush(m.id)).toBeUndefined();
    // Un jefe sí puede.
    const jefe = await persona({ rol: "jefe", equipoId: sembrarEquipo("Equipo push") });
    const j = await api(jefe, "PUT", RUTA, { ...GUARDADAS, ...PUSH, semanal_push: true });
    expect(j.status).toBe(200);
    expect(interruptoresPush(jefe.id)).toMatchObject({ semanal_push: 1 });
  });

  it("push_incompleto_o_no_booleano_422_con_su_campo", async () => {
    const m = await persona();
    const sinPrevio = { resumen_push: true, asignacion_push: false, semanal_push: false };
    const r = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, ...sinPrevio });
    expect(r.status).toBe(422);
    expect((await r.json()).error).toMatchObject({ codigo: "validacion", campo: "previo_push" });
    const s = await api(m, "PUT", RUTA, { ...GUARDADAS, semanal_equipo_activo: false, ...PUSH, resumen_push: "si" });
    expect(s.status).toBe(422);
    expect((await s.json()).error).toMatchObject({ codigo: "validacion", campo: "resumen_push" });
  });
});

describe("POST /api/yo/avisos/prueba", () => {
  it("prueba_envia_al_correo_propio_y_limita_a_una_cada_10_min", async () => {
    const m = await persona();
    const primera = await api(m, "POST", RUTA_PRUEBA);
    expect(primera.status).toBe(202);
    expect(await primera.json()).toEqual({ enviado_a_las: "10:42", otra_desde: "10:52" });
    const enviados = resend.peticiones();
    expect(enviados).toHaveLength(1);
    expect(enviados[0].cuerpo).toMatchObject({ to: [m.correo], subject: "Kairos · Correo de prueba" });
    expect(pruebasRegistradas(m.id)).toBe(1);

    // A las 10:51 todavía no: 429 con el mismo cuerpo de error de siempre más las dos horas.
    const pronto = await api(m, "POST", RUTA_PRUEBA, undefined, A_LAS_1042 + 9 * MINUTO);
    expect(pronto.status).toBe(429);
    expect(await pronto.json()).toEqual({
      error: {
        codigo: "demasiadas",
        mensaje: "Ya te enviamos uno a las 10:42. Puedes pedir otro desde las 10:52.",
        enviado_a_las: "10:42",
        otra_desde: "10:52",
      },
    });
    expect(resend.peticiones()).toHaveLength(1);

    // El límite es real (10 minutos desde el envío), no por cubetas de reloj: a las 10:52 sí.
    const despues = await api(m, "POST", RUTA_PRUEBA, undefined, A_LAS_1042 + 10 * MINUTO);
    expect(despues.status).toBe(202);
    expect(await despues.json()).toEqual({ enviado_a_las: "10:52", otra_desde: "11:02" });
    expect(resend.peticiones()).toHaveLength(2);
  });

  it("dos_peticiones_en_el_mismo_minuto_envian_solo_una", async () => {
    const m = await persona();
    const respuestas = await Promise.all([api(m, "POST", RUTA_PRUEBA), api(m, "POST", RUTA_PRUEBA)]);
    expect(respuestas.map((r) => r.status).sort()).toEqual([202, 429]);
    expect(resend.peticiones()).toHaveLength(1);
  });

  it("prueba_con_resend_caido_502", async () => {
    const m = await persona();
    resend.programar(500, { message: "caído" });
    const r = await api(m, "POST", RUTA_PRUEBA);
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({
      error: {
        codigo: "servicio_correo",
        mensaje: "No se pudo enviar: el servicio de correo no respondió. Inténtalo en unos minutos.",
      },
    });
  });

  it("prueba_se_puede_reintentar_si_resend_fallo", async () => {
    const m = await persona();
    resend.programar(500, { message: "caído" });
    expect((await api(m, "POST", RUTA_PRUEBA)).status).toBe(502);
    expect(pruebasRegistradas(m.id)).toBe(0);
    // Sin esperar 10 minutos: el reclamo se soltó.
    expect((await api(m, "POST", RUTA_PRUEBA)).status).toBe(202);
    expect(resend.peticiones()).toHaveLength(2);
    expect(pruebasRegistradas(m.id)).toBe(1);
  });

  it("el_202_redondea_otra_desde_hacia_arriba_con_segundos", async () => {
    const m = await persona();
    const enSegundos = (ms: number) => ms;
    const primera = await api(m, "POST", RUTA_PRUEBA, undefined, enSegundos(A_LAS_1042 + 30_000));
    expect(primera.status).toBe(202);
    expect(await primera.json()).toEqual({ enviado_a_las: "10:42", otra_desde: "10:53" });
    // 10:52:00 son 9,5 minutos: todavía no. A las 10:53:00 ya sí.
    expect((await api(m, "POST", RUTA_PRUEBA, undefined, A_LAS_1042 + 10 * MINUTO)).status).toBe(429);
    expect((await api(m, "POST", RUTA_PRUEBA, undefined, A_LAS_1042 + 11 * MINUTO)).status).toBe(202);
  });

  it("las_pruebas_tienen_un_maximo_al_dia_por_persona_y_entre_todas", async () => {
    const [m, otra, tercera] = [await persona(), await persona(), await persona()];
    // Hoy en UTC empezó a las 17:00 de ayer; A_LAS_1042 es de la mañana.
    const hora = new Date(A_LAS_1042 - 5 * 60 * MINUTO).toISOString().slice(0, 19) + "Z";
    const sembrar = (id: number, n: number) =>
      sql(`INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${Array.from({ length: n },
        (_, i) => `(${lit(id)}, 'prueba', ${lit(`sembrada-${i}`)}, ${lit(hora)})`).join(", ")}`);
    const agotadas = async (quien: typeof m) => {
      const r = await api(quien, "POST", RUTA_PRUEBA);
      expect(r.status).toBe(429);
      expect((await r.json()).error).toEqual({
        codigo: "demasiadas", mensaje: "Ya no quedan correos de prueba por hoy. Puedes pedir otro desde las 17:00.",
      });
    };
    sql("DELETE FROM avisos_enviados WHERE tipo = 'prueba'");
    try {
      sembrar(m.id, 5);
      await agotadas(m);
      expect((await api(otra, "POST", RUTA_PRUEBA)).status).toBe(202);
      sembrar(otra.id, 14);
      await agotadas(tercera);
      expect(resend.peticiones()).toHaveLength(1);
      // Al empezar el siguiente día UTC vuelve a haber.
      expect((await api(m, "POST", RUTA_PRUEBA, undefined, A_LAS_1042 + 7 * 60 * MINUTO)).status).toBe(202);
    } finally {
      sql("DELETE FROM avisos_enviados WHERE tipo = 'prueba'");
    }
  });

  it("la_prueba_no_cuenta_para_el_tope_diario", async () => {
    // wrangler.toml fija AVISOS_TOPE_DIARIO = 60. Con 59 avisos de hoy y la prueba ya enviada,
    // si la prueba contara, el revisor se detendría por el tope en vez de enviar el resumen.
    const ahora = local("2026-11-17", "07:30");
    sql(`DELETE FROM avisos_enviados;
         INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
           previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
         SELECT id, 0, NULL, 0, NULL, 0, 0 FROM usuarios`);
    const m = await persona({}, ahora);
    const relleno = Array.from(
      { length: 59 },
      (_, i) => `(${lit(m.id)}, 'previo', ${lit(`relleno-${i}`)}, '2026-11-17T01:00:00Z')`,
    ).join(", ");
    sql(`INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${relleno};
         INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
           previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
         VALUES (${lit(m.id)}, 1, '07:30', 0, NULL, 0, 0);
         INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, hora, regla_tipo,
           regla_intervalo, fecha_inicio, arrastrar, creado_en)
         VALUES (NULL, ${lit(m.id)}, ${lit(m.id)}, 'Revisar el tope', '08:00', 'diaria', 1,
           '2026-11-17', 1, '2026-11-01T12:00:00Z');
         INSERT INTO responsables_serie (serie_id, usuario_id) VALUES (last_insert_rowid(), ${lit(m.id)})`);
    expect((await api(m, "POST", RUTA_PRUEBA, undefined, ahora)).status).toBe(202);
    const r = await pedir("POST", "/api/dev/avisos/correr", { ahora });
    expect(await r.json()).toMatchObject({ enviados: 1, por_tope: false });
    expect(resend.peticiones()).toHaveLength(2);
  });
});

describe("modo restringido", () => {
  it("restringido_no_puede", async () => {
    const r = await persona({ debeCambiarContrasena: true });
    for (const [metodo, ruta, cuerpo] of [
      ["GET", RUTA, undefined],
      ["PUT", RUTA, GUARDADAS],
      ["POST", RUTA_PRUEBA, undefined],
    ] as const) {
      const respuesta = await api(r, metodo, ruta, cuerpo);
      expect(respuesta.status, `${metodo} ${ruta}`).toBe(403);
    }
    expect(resend.peticiones()).toHaveLength(0);
  });
});
