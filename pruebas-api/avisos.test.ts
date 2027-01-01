// El revisor de avisos (Tarea 8 de la fase 4): cada pasada se dispara con
// `POST /api/dev/avisos/correr` y el instante simulado (`X-Dev-Ahora`); los correos van al
// simulador de Resend (puerto 8796), que guarda cada petición.
//
// La base es compartida con los demás archivos: antes de cada prueba se apagan los avisos de
// todas las cuentas que ya existen y se vacía `avisos_enviados`; las cuentas que siembra la
// prueba tienen sus propias preferencias.
import { request } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PUERTO } from "./base";
import { lit, sql } from "./bd";
import * as resend from "./resend-simulado";
import {
  type OpcionesUsuario,
  type UsuarioSembrado,
  iniciarSesion,
  pedir,
  quitarFestivo,
  sembrarEquipo,
  sembrarFestivo,
  sembrarUsuarios,
} from "./semillas";

const PUERTO_RESEND = 8796;
const LENTA = 120_000;
/** `AVISOS_TOPE_DIARIO` de `wrangler.toml`. */
const TOPE_DIARIO = 60;
const REMITENTE = "Kairos <avisos@example.com>";
const RUTA = "/api/dev/avisos/correr";

interface Informe {
  enviados: number;
  fallidos: number;
  permanentes: number;
  por_tope: boolean;
  por_cuota: boolean;
}

interface CuerpoResend {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
}

/** Milisegundos de la hora local `HH:MM` del día `AAAA-MM-DD` en America/Hermosillo (UTC−7). */
function local(fecha: string, hora: string): number {
  const [a, m, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  return Date.UTC(a, m - 1, d, h + 7, mi);
}

/** Una pasada del revisor en `ahora`; exige 200. */
async function pasada(ahora: number): Promise<Informe> {
  const r = await pedir("POST", RUTA, { ahora });
  if (r.status !== 200) throw new Error(`POST ${RUTA}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Las peticiones que recibió el simulador para `correo`. */
function correosDe(correo: string): { cabeceras: Record<string, unknown>; cuerpo: CuerpoResend }[] {
  return resend
    .peticiones()
    .map((p) => ({ cabeceras: p.cabeceras as Record<string, unknown>, cuerpo: p.cuerpo as CuerpoResend }))
    .filter((p) => p.cuerpo.to.includes(correo));
}

interface Preferencias {
  /** Hora del resumen (`null`: apagado). */
  resumen?: string | null;
  /** Minutos del previo (`null`: apagado). */
  previo?: number | null;
  asignacion?: boolean;
  semanal?: boolean;
}

/** SQL de las preferencias de una cuenta (lo no indicado, apagado). */
function sqlPreferencias(usuarioId: number, p: Preferencias): string {
  return `INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
            previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
          VALUES (${lit(usuarioId)}, ${lit(p.resumen != null)}, ${lit(p.resumen ?? null)},
            ${lit(p.previo != null)}, ${lit(p.previo ?? null)}, ${lit(p.asignacion ?? false)},
            ${lit(p.semanal ?? false)})`;
}

interface OpcionesSerie {
  responsable: number;
  creador?: number;
  titulo: string;
  hora?: string | null;
  desde: string;
  descripcion?: string | null;
}

/**
 * SQL de una serie diaria (sin pasar por la API: no deja entrada en la bitácora), con su fila en
 * `responsables_serie` (la fuente de verdad de quién está a cargo).
 */
function sqlSerie(s: OpcionesSerie): string {
  return `INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, descripcion, hora,
            regla_tipo, regla_intervalo, fecha_inicio, arrastrar, creado_en)
          VALUES ((SELECT equipo_id FROM usuarios WHERE id = ${lit(s.responsable)}),
            ${lit(s.creador ?? s.responsable)}, ${lit(s.responsable)}, ${lit(s.titulo)},
            ${lit(s.descripcion ?? null)}, ${lit(s.hora ?? null)}, 'diaria', 1, ${lit(s.desde)}, 1,
            '2026-11-01T12:00:00Z');
          INSERT INTO responsables_serie (serie_id, usuario_id)
          VALUES (last_insert_rowid(), ${lit(s.responsable)})`;
}

/** Siembra personas con un correo propio y un nombre único por corrida. */
function sembrar(lista: OpcionesUsuario[]): UsuarioSembrado[] {
  return sembrarUsuarios(lista);
}

interface ConSesion extends UsuarioSembrado {
  cookie: string;
}

async function conSesion(u: UsuarioSembrado, ahora: number): Promise<ConSesion> {
  return { ...u, cookie: await iniciarSesion(u.correo, undefined, undefined, ahora) };
}

async function api(quien: ConSesion, metodo: string, ruta: string, cuerpo: unknown, ahora: number): Promise<Response> {
  return pedir(metodo, ruta, { correo: quien.correo, cookie: quien.cookie, cuerpo, ahora });
}

async function exigir<T>(r: Response, estado: number): Promise<T> {
  if (r.status !== estado) throw new Error(`se esperaba ${estado}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** `POST` a la API con otro `Host` (fuera de localhost: sin modo dev). */
function postConHost(host: string, ruta: string): Promise<{ estado: number; texto: string }> {
  return new Promise((resolver, rechazar) => {
    const peticion = request(
      { host: "127.0.0.1", port: PUERTO, method: "POST", path: ruta, headers: { Host: host, Origin: `https://${host}` } },
      (respuesta) => {
        const partes: Buffer[] = [];
        respuesta.on("data", (p: Buffer) => partes.push(p));
        respuesta.on("end", () =>
          resolver({ estado: respuesta.statusCode ?? 0, texto: Buffer.concat(partes).toString("utf8") }),
        );
      },
    );
    peticion.on("error", rechazar);
    peticion.end();
  });
}

const SUFIJO = `${process.pid}-${Date.now()}`;

beforeAll(async () => {
  await resend.arrancar(PUERTO_RESEND);
});

afterAll(async () => {
  await resend.detener();
});

beforeEach(() => {
  resend.limpiar();
  sql(`DELETE FROM avisos_enviados;
       INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
         previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
       SELECT id, 0, NULL, 0, NULL, 0, 0 FROM usuarios`);
});

describe("resumen del día", () => {
  it("resumen_llega_a_su_hora_una_vez", async () => {
    const [m] = sembrar([{ nombre: "Rosa Resumen" }]);
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Verificar respaldo nocturno", hora: "08:00", desde: "2026-11-17" })}`);
    expect(await pasada(local("2026-11-17", "07:25"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2026-11-17", "07:30"))).toEqual({
      enviados: 1, fallidos: 0, permanentes: 0, por_tope: false, por_cuota: false,
    });
    expect(await pasada(local("2026-11-17", "07:35"))).toMatchObject({ enviados: 0 });
    const todas = resend.peticiones();
    expect(todas).toHaveLength(1);
    const [p] = todas;
    expect([p.metodo, p.ruta]).toEqual(["POST", "/emails"]);
    expect(p.cabeceras.authorization).toBe("Bearer prueba");
    expect(p.cabeceras["idempotency-key"]).toBe(`kairos-${m.id}-resumen-2026-11-17`);
    const cuerpo = p.cuerpo as CuerpoResend;
    expect(cuerpo.from).toBe(REMITENTE);
    expect(cuerpo.to).toEqual([m.correo]);
    expect(cuerpo.subject).toBe("Kairos · Tu día — martes 17 nov: 1 para hoy");
    expect(cuerpo.text).toContain("Verificar respaldo nocturno");
    expect(cuerpo.text).toContain("tienes el resumen del día a las 07:30");
    const [fila] = sql(`SELECT tipo, clave, enviado_en FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`);
    expect(fila).toEqual({ tipo: "resumen", clave: "2026-11-17", enviado_en: "2026-11-17T14:30:00Z" });
  }, LENTA);

  it("resumen_vacio_no_se_envia", async () => {
    const [m] = sembrar([{ nombre: "Vera Vacía" }]);
    sql(sqlPreferencias(m.id, { resumen: "07:30" }));
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 0 });
    expect(correosDe(m.correo)).toHaveLength(0);
    expect(sql(`SELECT id FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`)).toEqual([]);
  }, LENTA);

  it("desactivado_no_recibe", async () => {
    const [activa, inactiva] = sembrar([{ nombre: "Ana Activa" }, { nombre: "Ines Inactiva", activo: false }]);
    // Sin fila de preferencias: las de por defecto (resumen a las 07:30).
    sql(`DELETE FROM preferencias_avisos WHERE usuario_id IN (${lit(activa.id)}, ${lit(inactiva.id)});
         ${sqlSerie({ responsable: activa.id, titulo: "Ronda de la activa", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: inactiva.id, titulo: "Ronda de la inactiva", desde: "2026-11-17" })}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1 });
    expect(correosDe(activa.correo)).toHaveLength(1);
    expect(correosDe(inactiva.correo)).toHaveLength(0);
  }, LENTA);

  it("preferencia_apagada_no_recibe", async () => {
    const [con, sin] = sembrar([{ nombre: "Carlos Con Resumen" }, { nombre: "Sara Sin Resumen" }]);
    sql(`${sqlPreferencias(con.id, { resumen: "07:30" })};
         ${sqlPreferencias(sin.id, { asignacion: true, previo: 15 })};
         ${sqlSerie({ responsable: con.id, titulo: "Actividad de Carlos", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: sin.id, titulo: "Actividad de Sara", desde: "2026-11-17" })}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1 });
    expect(correosDe(con.correo)).toHaveLength(1);
    expect(correosDe(sin.correo)).toHaveLength(0);
  }, LENTA);

  it("preferencias_corruptas_no_tumban_la_pasada", async () => {
    const [hora, minutos, buena] = sembrar([
      { nombre: "Hugo Hora Rota" }, { nombre: "Mina Minutos Rotos" }, { nombre: "Berta Buena" },
    ]);
    sql(`INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
           previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
         VALUES (${lit(hora.id)}, 1, '25:99', 0, NULL, 1, 0), (${lit(minutos.id)}, 1, '07:30', 1, 7, 1, 0);
         ${sqlPreferencias(buena.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: hora.id, titulo: "De Hugo", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: minutos.id, titulo: "De Mina", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: buena.id, titulo: "De Berta", desde: "2026-11-17" })}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1 });
    expect(correosDe(buena.correo)).toHaveLength(1);
    expect(correosDe(hora.correo)).toHaveLength(0);
    expect(correosDe(minutos.correo)).toHaveLength(0);
  }, LENTA);
});

describe("asignaciones", () => {
  const T = local("2026-11-17", "10:00");

  it("asignacion_por_otro_avisa_y_por_si_mismo_no", async () => {
    const equipo = sembrarEquipo(`Equipo Asignaciones ${SUFIJO}`);
    const [jefa, miembro] = sembrar([
      { nombre: "Julia Asignadora", rol: "jefe", equipoId: equipo },
      { nombre: "Mario Asignado", rol: "miembro", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(jefa.id, { asignacion: true })}; ${sqlPreferencias(miembro.id, { asignacion: true })}`);
    const j = await conSesion(jefa, T);
    const m = await conSesion(miembro, T);
    const base = { regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-18", hora: "09:00" };
    const asignada = await exigir<{ id: number }>(
      await api(j, "POST", "/api/series", { ...base, titulo: "Revisar inventario", responsable_id: m.id }, T), 201);
    await exigir(await api(j, "POST", "/api/series", { ...base, titulo: "Propia de Julia" }, T), 201);
    await exigir(await api(m, "POST", "/api/series", { ...base, titulo: "Propia de Mario" }, T), 201);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 1 });
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ enviados: 0 });
    expect(resend.peticiones()).toHaveLength(1);
    const [correo] = correosDe(m.correo);
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'serie.crear' AND entidad = 'serie' AND entidad_id = ${lit(asignada.id)}`);
    expect(correo.cabeceras["idempotency-key"]).toBe(`kairos-${m.id}-asignacion-${entrada.id}`);
    expect(correo.cuerpo.subject).toBe("Kairos · Julia Asignadora te asignó «Revisar inventario»");
    expect(correo.cuerpo.text).toContain("Te la asignó: Julia Asignadora");
    expect(correo.cuerpo.text).toContain(`/actividad/${asignada.id}?fecha=2026-11-18`);
  }, LENTA);

  it("reasignacion_por_corte_avisa_al_nuevo_responsable", async () => {
    const equipo = sembrarEquipo(`Equipo Cortes ${SUFIJO}`);
    const [jefe, antes, despues] = sembrar([
      { nombre: "Jaime Cortador", rol: "jefe", equipoId: equipo },
      { nombre: "Alba Antes", rol: "miembro", equipoId: equipo },
      { nombre: "Bruno Después", rol: "miembro", equipoId: equipo },
    ]);
    // Alba ya no recibe asignaciones: el único correo es el de Bruno, por el corte.
    sql(`${sqlPreferencias(antes.id, {})}; ${sqlPreferencias(despues.id, { asignacion: true })}`);
    const j = await conSesion(jefe, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      titulo: "Ronda de seguridad", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-17", hora: "07:00",
      responsable_id: antes.id,
    }, T), 201);
    const nueva = await exigir<{ id: number }>(
      await api(j, "POST", `/api/series/${serie.id}/cortar`, { desde: "2026-11-20", responsable_id: despues.id }, T), 201);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 1 });
    expect(correosDe(antes.correo)).toHaveLength(0);
    const [correo] = correosDe(despues.correo);
    expect(correo.cuerpo.subject).toBe("Kairos · Jaime Cortador te asignó «Ronda de seguridad»");
    expect(correo.cuerpo.html).toContain("<strong>Jaime Cortador</strong> te dejó una actividad a tu cargo.");
    expect(correo.cuerpo.text).toContain("Te la asignó: Jaime Cortador");
    expect(correo.cuerpo.text).toContain("Empieza:      vie 20 nov · 07:00");
    expect(correo.cuerpo.text).toContain(`/actividad/${nueva.id}?fecha=2026-11-20`);
  }, LENTA);

  // Mensual del 15 que pasa al hábil siguiente: el 2027-05-15 es sábado y toca el lunes 17.
  const mensual15 = { regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 15, si_no_habil: "siguiente" };

  it("reasignacion_desde_una_fecha_movida_dice_cuando_toca_y_enlaza_la_original", async () => {
    const equipo = sembrarEquipo(`Equipo Corte Movido ${SUFIJO}`);
    const [jefe, antes, despues] = sembrar([
      { nombre: "Jorge Corte Movido", rol: "jefe", equipoId: equipo },
      { nombre: "Ada Anterior", rol: "miembro", equipoId: equipo },
      { nombre: "Beto Siguiente", rol: "miembro", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(antes.id, {})}; ${sqlPreferencias(despues.id, { asignacion: true })}`);
    const j = await conSesion(jefe, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      ...mensual15, titulo: "Reporte movido", fecha_inicio: "2026-12-15", hora: "07:00", responsable_id: antes.id,
    }, T), 201);
    const nueva = await exigir<{ id: number }>(
      await api(j, "POST", `/api/series/${serie.id}/cortar`, { desde: "2027-05-17", responsable_id: despues.id }, T), 201);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 1 });
    const [correo] = correosDe(despues.correo);
    expect(correo.cuerpo.text).toContain("Empieza:      lun 17 may · 07:00");
    expect(correo.cuerpo.text).toContain(`/actividad/${nueva.id}?fecha=2027-05-15`);
  }, LENTA);

  it("alta_que_inicia_en_sabado_dice_cuando_toca_y_enlaza_la_original", async () => {
    const equipo = sembrarEquipo(`Equipo Alta Movida ${SUFIJO}`);
    const [jefa, miembro] = sembrar([
      { nombre: "Jimena Alta Movida", rol: "jefe", equipoId: equipo },
      { nombre: "Memo Sabatino", rol: "miembro", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(miembro.id, { asignacion: true })}`);
    const j = await conSesion(jefa, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      ...mensual15, titulo: "Reporte sabatino", fecha_inicio: "2027-05-15", hora: "07:00", responsable_id: miembro.id,
    }, T), 201);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 1 });
    const [correo] = correosDe(miembro.correo);
    expect(correo.cuerpo.text).toContain("Empieza:      lun 17 may · 07:00");
    expect(correo.cuerpo.text).toContain(`/actividad/${serie.id}?fecha=2027-05-15`);
  }, LENTA);

  it("asignar al equipo entero manda el correo a cada miembro menos al jefe", async () => {
    const equipo = sembrarEquipo(`Equipo Entero ${SUFIJO}`);
    const otro = sembrarEquipo(`Equipo Ajeno ${SUFIJO}`);
    const [jefa, uno, dos, ajeno] = sembrar([
      { nombre: "Elena Jefa Entera", rol: "jefe", equipoId: equipo },
      { nombre: "Fede Miembro Entero", rol: "miembro", equipoId: equipo },
      { nombre: "Gala Miembro Entera", rol: "miembro", equipoId: equipo },
      { nombre: "Hugo Ajeno", rol: "miembro", equipoId: otro },
    ]);
    sql([jefa, uno, dos, ajeno].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; "));
    const j = await conSesion(jefa, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      titulo: "Limpieza de bodega", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-18", hora: "08:00",
      a_cargo: { equipo },
    }, T), 201);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 2 });
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ enviados: 0 });
    expect(resend.peticiones()).toHaveLength(2);
    expect(correosDe(jefa.correo)).toHaveLength(0);
    expect(correosDe(ajeno.correo)).toHaveLength(0);
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'serie.crear' AND entidad = 'serie' AND entidad_id = ${lit(serie.id)}`);
    for (const miembro of [uno, dos]) {
      const correos = correosDe(miembro.correo);
      expect(correos, String(miembro.id)).toHaveLength(1);
      const [correo] = correos;
      expect(correo.cabeceras["idempotency-key"]).toBe(`kairos-${miembro.id}-asignacion-${entrada.id}`);
      expect(correo.cuerpo.subject).toBe("Kairos · Elena Jefa Entera te asignó «Limpieza de bodega»");
      expect(correo.cuerpo.text).toContain(`/actividad/${serie.id}?fecha=2026-11-18`);
    }
  }, LENTA);
});

describe("previo", () => {
  it("previo_de_15_minutos", async () => {
    const [m] = sembrar([{ nombre: "Paula Previo" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15 })};
         ${sqlSerie({ responsable: m.id, titulo: "Verificar respaldo nocturno", hora: "08:00", desde: "2026-11-10" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    expect(await pasada(local("2026-11-17", "07:40"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 1 });
    expect(await pasada(local("2026-11-17", "07:50"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2026-11-17", "08:00"))).toMatchObject({ enviados: 0 });
    const correos = correosDe(m.correo);
    expect(correos).toHaveLength(1);
    expect(correos[0].cabeceras["idempotency-key"]).toBe(`kairos-${m.id}-previo-${serie.id}:2026-11-17`);
    expect(correos[0].cuerpo.subject).toBe("Kairos · A las 08:00: Verificar respaldo nocturno");
    expect(correos[0].cuerpo.html).toContain(">Hoy</td>");
    expect(correos[0].cuerpo.text).toContain("En 15 minutos, a las 08:00, te toca:");
  }, LENTA);

  it("previo_que_cruza_medianoche", async () => {
    const [m] = sembrar([{ nombre: "Nora Nocturna" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15 })};
         ${sqlSerie({ responsable: m.id, titulo: "Cierre de turno", hora: "00:10", desde: "2026-11-18" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    expect(await pasada(local("2026-11-17", "23:50"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2026-11-17", "23:55"))).toMatchObject({ enviados: 1 });
    expect(await pasada(local("2026-11-18", "00:05"))).toMatchObject({ enviados: 0 });
    const correos = correosDe(m.correo);
    expect(correos).toHaveLength(1);
    expect(correos[0].cabeceras["idempotency-key"]).toBe(`kairos-${m.id}-previo-${serie.id}:2026-11-18`);
    expect(correos[0].cuerpo.subject).toBe("Kairos · A las 00:10: Cierre de turno");
    expect(correos[0].cuerpo.html).toContain(">Mañana</td>");
    expect(correos[0].cuerpo.html).toContain(">mié 18 nov</td>");
    expect(correos[0].cuerpo.text).toContain("En 15 minutos, a las 00:10, te toca:");
  }, LENTA);
});

describe("festivos", () => {
  it("el_previo_de_una_diaria_no_sale_en_festivo", async () => {
    const [m] = sembrar([{ nombre: "Fabiola Festivo" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15 })};
         ${sqlSerie({ responsable: m.id, titulo: "Ronda que salta", hora: "08:00", desde: "2026-11-10" })};
         UPDATE series SET si_no_habil = 'saltar' WHERE responsable_id = ${lit(m.id)}`);
    sembrarFestivo("2026-11-17", "Festivo de los avisos");
    try {
      expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 0 });
      expect(correosDe(m.correo)).toHaveLength(0);
      // El día siguiente, que es hábil, sí.
      expect(await pasada(local("2026-11-18", "07:45"))).toMatchObject({ enviados: 1 });
    } finally {
      quitarFestivo("2026-11-17");
    }
  }, LENTA);

  it("la_mensual_movida_a_hoy_avisa_una_vez_y_sale_en_el_resumen", async () => {
    const [m] = sembrar([{ nombre: "Marcela Movida" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15, resumen: "07:00" })};
         ${sqlSerie({ responsable: m.id, titulo: "Reporte del 17", hora: "08:00", desde: "2026-11-01" })};
         UPDATE series SET regla_tipo = 'mensual_dia', regla_dia_mes = 17, si_no_habil = 'siguiente'
         WHERE responsable_id = ${lit(m.id)}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    sembrarFestivo("2026-11-17", "Festivo de los avisos");
    try {
      // El 17 no hay nada que contar ni que avisar.
      expect(await pasada(local("2026-11-17", "07:00"))).toMatchObject({ enviados: 0 });
      expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 0 });
      expect(await pasada(local("2026-11-18", "07:00"))).toMatchObject({ enviados: 1 });
      const [resumen] = correosDe(m.correo);
      expect(resumen.cuerpo.subject).toBe("Kairos · Tu día — miércoles 18 nov: 1 para hoy");
      expect(resumen.cuerpo.text).toContain("Reporte del 17");
      expect(await pasada(local("2026-11-18", "07:45"))).toMatchObject({ enviados: 1 });
      expect(await pasada(local("2026-11-18", "07:50"))).toMatchObject({ enviados: 0 });
      const correos = correosDe(m.correo);
      expect(correos).toHaveLength(2);
      // La clave lleva la fecha de la regla y, como toca otro día, también ese.
      expect(correos[1].cabeceras["idempotency-key"]).toBe(`kairos-${m.id}-previo-${serie.id}:2026-11-17:2026-11-18`);
      expect(correos[1].cuerpo.subject).toBe("Kairos · A las 08:00: Reporte del 17");
    } finally {
      quitarFestivo("2026-11-17");
    }
  }, LENTA);

  /** Las claves de idempotencia de los correos a `correo`, en el orden en que salieron. */
  const claves = (correo: string) => correosDe(correo).map((c) => c.cabeceras["idempotency-key"]);

  it("el_festivo_agregado_despues_del_previo_da_otro_el_dia_nuevo", async () => {
    const [m] = sembrar([{ nombre: "Dora Después" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15 })};
         ${sqlSerie({ responsable: m.id, titulo: "Corte del 17", hora: "08:00", desde: "2026-11-01" })};
         UPDATE series SET regla_tipo = 'mensual_dia', regla_dia_mes = 17, si_no_habil = 'siguiente'
         WHERE responsable_id = ${lit(m.id)}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    const original = `kairos-${m.id}-previo-${serie.id}:2026-11-17`;
    expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 1 });
    sembrarFestivo("2026-11-17", "Festivo de los avisos");
    try {
      expect(await pasada(local("2026-11-17", "07:50"))).toMatchObject({ enviados: 0 });
      expect(await pasada(local("2026-11-18", "07:45"))).toMatchObject({ enviados: 1 });
      expect(await pasada(local("2026-11-18", "07:50"))).toMatchObject({ enviados: 0 });
      expect(claves(m.correo)).toEqual([original, `${original}:2026-11-18`]);
    } finally {
      quitarFestivo("2026-11-17");
    }
  }, LENTA);

  it("la_pospuesta_despues_de_su_previo_avisa_otra_vez_y_la_que_no_se_mueve_no", async () => {
    const [m, quieta] = sembrar([{ nombre: "Pilar Pospuesta" }, { nombre: "Quirino Quieto" }]);
    sql(`${sqlPreferencias(m.id, { previo: 15 })};
         ${sqlPreferencias(quieta.id, { previo: 15 })};
         ${sqlSerie({ responsable: m.id, titulo: "Que se pospone", hora: "08:00", desde: "2026-11-17" })};
         UPDATE series SET regla_tipo = 'mensual_dia', regla_dia_mes = 17 WHERE responsable_id = ${lit(m.id)};
         ${sqlSerie({ responsable: quieta.id, titulo: "Que no se mueve", hora: "08:00", desde: "2026-11-17" })};
         UPDATE series SET regla_tipo = 'mensual_dia', regla_dia_mes = 17 WHERE responsable_id = ${lit(quieta.id)}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    const [otra] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(quieta.id)}`);
    const original = `kairos-${m.id}-previo-${serie.id}:2026-11-17`;
    expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 2 });
    sql(`INSERT INTO ocurrencias (serie_id, fecha_original, estado, fecha_nueva, motivo, version, actualizado_en)
         VALUES (${lit(Number(serie.id))}, '2026-11-17', 'pospuesta', '2026-11-18', 'Mañana', 1, '2026-11-17T14:46:00Z')`);
    expect(await pasada(local("2026-11-17", "07:50"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2026-11-18", "07:45"))).toMatchObject({ enviados: 1 });
    expect(await pasada(local("2026-11-18", "07:50"))).toMatchObject({ enviados: 0 });
    expect(claves(m.correo)).toEqual([original, `${original}:2026-11-18`]);
    expect(claves(quieta.correo)).toEqual([`kairos-${quieta.id}-previo-${otra.id}:2026-11-17`]);
  }, LENTA);
});

describe("semanal", () => {
  // Las semanas revisadas de la administración son de 2025: las series que siembran los demás
  // archivos empiezan en 2026, así que sus equipos no tienen nada que contar y la
  // administración recibe solo los equipos de la prueba. Cada prueba usa una semana anterior
  // a las series de las otras (siguen en la base).
  it("semanal_del_jefe_el_lunes_y_admin_un_solo_correo_con_dos_equipos", async () => {
    const norte = `Equipo Norte ${SUFIJO}`;
    const sur = `Equipo Sur ${SUFIJO}`;
    const equipoNorte = sembrarEquipo(norte);
    const equipoSur = sembrarEquipo(sur);
    const [jefeNorte, miembroNorte, jefeSur, miembroSur, admin] = sembrar([
      { nombre: "Nicolás Norte", rol: "jefe", equipoId: equipoNorte },
      { nombre: "Mateo Norteño", rol: "miembro", equipoId: equipoNorte },
      { nombre: "Susana Sur", rol: "jefe", equipoId: equipoSur },
      { nombre: "Sofía Sureña", rol: "miembro", equipoId: equipoSur },
      { nombre: "Adela Admin", rol: "admin" },
    ]);
    sql(`${sqlPreferencias(jefeNorte.id, { semanal: true })}; ${sqlPreferencias(jefeSur.id, { semanal: true })};
         ${sqlPreferencias(admin.id, { semanal: true })};
         ${sqlPreferencias(miembroNorte.id, {})}; ${sqlPreferencias(miembroSur.id, {})};
         ${sqlSerie({ responsable: jefeNorte.id, titulo: "Ronda del norte", desde: "2025-05-26" })};
         ${sqlSerie({ responsable: miembroNorte.id, titulo: "Bitácora del norte", desde: "2025-05-26" })};
         ${sqlSerie({ responsable: miembroSur.id, titulo: "Bitácora del sur", desde: "2025-05-26" })}`);
    // Martes: no toca.
    expect(await pasada(local("2025-06-10", "07:30"))).toMatchObject({ enviados: 0 });
    expect(await pasada(local("2025-06-09", "07:30"))).toMatchObject({ enviados: 3 });
    expect(await pasada(local("2025-06-09", "07:35"))).toMatchObject({ enviados: 0 });
    const delNorte = correosDe(jefeNorte.correo);
    expect(delNorte).toHaveLength(1);
    expect(delNorte[0].cuerpo.subject).toBe(`Kairos · ${norte} — semana del 2 al 8 jun`);
    expect(delNorte[0].cuerpo.html).toContain("Mateo Norteño");
    for (const ajeno of [sur, "Susana Sur", "Sofía Sureña", "Bitácora del sur"]) {
      expect(delNorte[0].cuerpo.html).not.toContain(ajeno);
      expect(delNorte[0].cuerpo.text).not.toContain(ajeno);
    }
    expect(delNorte[0].cabeceras["idempotency-key"]).toBe(`kairos-${jefeNorte.id}-semanal-2025-06-02`);
    const delSur = correosDe(jefeSur.correo);
    expect(delSur).toHaveLength(1);
    expect(delSur[0].cuerpo.subject).toBe(`Kairos · ${sur} — semana del 2 al 8 jun`);
    expect(delSur[0].cuerpo.html).toContain("Sofía Sureña");
    for (const ajeno of [norte, "Nicolás Norte", "Mateo Norteño", "Ronda del norte", "Bitácora del norte"]) {
      expect(delSur[0].cuerpo.html).not.toContain(ajeno);
      expect(delSur[0].cuerpo.text).not.toContain(ajeno);
    }
    const delAdmin = correosDe(admin.correo);
    expect(delAdmin).toHaveLength(1);
    expect(delAdmin[0].cuerpo.subject).toBe("Kairos · Tus 2 equipos — semana del 2 al 8 jun");
    expect(delAdmin[0].cuerpo.html).toContain(norte);
    expect(delAdmin[0].cuerpo.html).toContain(sur);
    expect(delAdmin[0].cuerpo.text).toContain(norte);
    expect(delAdmin[0].cuerpo.text).toContain(sur);
  }, LENTA);

  it("semanal_vacio_del_jefe_no_se_envia", async () => {
    const equipo = sembrarEquipo(`Equipo Quieto ${SUFIJO}`);
    const [jefe, miembro] = sembrar([
      { nombre: "Quintín Quieto", rol: "jefe", equipoId: equipo },
      { nombre: "Queta Quieta", rol: "miembro", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(jefe.id, { semanal: true })}; ${sqlPreferencias(miembro.id, {})}`);
    expect(await pasada(local("2026-11-23", "07:30"))).toEqual({
      enviados: 0, fallidos: 0, permanentes: 0, por_tope: false, por_cuota: false,
    });
    expect(resend.peticiones()).toHaveLength(0);
    // Queda reclamado sin enviar: las demás pasadas del lunes no lo vuelven a calcular.
    expect(sql(`SELECT tipo, clave FROM avisos_enviados WHERE usuario_id = ${lit(jefe.id)}`)).toEqual([
      { tipo: "semanal", clave: "2026-11-16" },
    ]);
    expect(await pasada(local("2026-11-23", "07:35"))).toMatchObject({ enviados: 0 });
    expect(resend.peticiones()).toHaveLength(0);
  }, LENTA);

  it("semanal_vacio_toma_un_apartado_vencido", async () => {
    // Como lo dejaría un Worker cortado entre apartar y enviar, si después ya no hay qué contar.
    const equipo = sembrarEquipo(`Equipo Callado ${SUFIJO}`);
    const [jefe, miembro] = sembrar([
      { nombre: "Calixto Callado", rol: "jefe", equipoId: equipo },
      { nombre: "Carla Callada", rol: "miembro", equipoId: equipo },
    ]);
    const filas = () =>
      sql(`SELECT tipo, clave, enviado_en, en_curso_hasta FROM avisos_enviados
           WHERE usuario_id = ${lit(jefe.id)}`);
    sql(`${sqlPreferencias(jefe.id, { semanal: true })}; ${sqlPreferencias(miembro.id, {})};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
         VALUES (${lit(jefe.id)}, 'semanal', '2026-11-16', '2026-11-23T14:00:00Z', '2026-11-23T14:15:00Z')`);
    expect(await pasada(local("2026-11-23", "07:30"))).toMatchObject({ enviados: 0 });
    expect(filas()).toEqual([
      { tipo: "semanal", clave: "2026-11-16", enviado_en: "2026-11-23T14:30:00Z", en_curso_hasta: null },
    ]);
    expect(resend.peticiones()).toHaveLength(0);
  }, LENTA);

  it("semanal_de_la_administracion_sin_el_equipo_vacio", async () => {
    // Una semana anterior a las series de la prueba de arriba (desde el 26 de mayo).
    const lleno = `Equipo Lleno ${SUFIJO}`;
    const vacio = `Equipo Desierto ${SUFIJO}`;
    const equipoLleno = sembrarEquipo(lleno);
    const equipoVacio = sembrarEquipo(vacio);
    const [miembroLleno, miembroVacio, admin] = sembrar([
      { nombre: "Lola Llena", rol: "miembro", equipoId: equipoLleno },
      { nombre: "Delia Desierta", rol: "miembro", equipoId: equipoVacio },
      { nombre: "Alba Admin", rol: "admin" },
    ]);
    sql(`${sqlPreferencias(admin.id, { semanal: true })};
         ${sqlPreferencias(miembroLleno.id, {})}; ${sqlPreferencias(miembroVacio.id, {})};
         ${sqlSerie({ responsable: miembroLleno.id, titulo: "Bitácora llena", desde: "2025-04-28" })}`);
    expect(await pasada(local("2025-05-12", "07:30"))).toMatchObject({ enviados: 1 });
    expect(resend.peticiones()).toHaveLength(1);
    const delAdmin = correosDe(admin.correo);
    expect(delAdmin).toHaveLength(1);
    // Un solo equipo: el asunto y el cuerpo son los del correo de un equipo.
    expect(delAdmin[0].cuerpo.subject).toBe(`Kairos · ${lleno} — semana del 5 al 11 may`);
    for (const parte of [delAdmin[0].cuerpo.html, delAdmin[0].cuerpo.text]) {
      expect(parte).toContain(lleno);
      expect(parte).toContain("Lola Llena");
      expect(parte).not.toContain(vacio);
      expect(parte).not.toContain("Delia Desierta");
      expect(parte).not.toContain("Así les fue a tus");
    }
  }, LENTA);
});

describe("semanal con ausencias", () => {
  it("lista las ausencias de la semana que empieza, no las de la revisada", async () => {
    // El lunes 14 de abril de 2025 revisa del 7 al 13; las ausencias son del 14 al 20. Un equipo
    // sin series: solo las ausencias hacen que el semanal salga.
    const nombre = `Equipo Ausencias ${SUFIJO}`;
    const equipo = sembrarEquipo(nombre);
    const [jefa, viene, paso, admin] = sembrar([
      { nombre: "Jimena Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Valeria Viene", rol: "miembro", equipoId: equipo },
      { nombre: "Pablo Pasado", rol: "miembro", equipoId: equipo },
      { nombre: "Amalia Admin", rol: "admin" },
    ]);
    sql(`${sqlPreferencias(jefa.id, { semanal: true })}; ${sqlPreferencias(admin.id, { semanal: true })};
         ${sqlPreferencias(viene.id, {})}; ${sqlPreferencias(paso.id, {})};
         ${sqlAusencia(viene.id, "2025-04-17", "2025-04-25")};
         ${sqlAusencia(paso.id, "2025-04-08", "2025-04-13")}`);
    expect(await pasada(local("2025-04-14", "07:30"))).toMatchObject({ enviados: 2 });
    for (const u of [jefa, admin]) {
      const [correo] = correosDe(u.correo);
      expect(correo.cuerpo.subject).toBe(`Kairos · ${nombre} — semana del 7 al 13 abr`);
      expect(correo.cuerpo.html).toContain("Ausencias de esta semana · 1");
      expect(correo.cuerpo.text).toContain("AUSENCIAS DE ESTA SEMANA (1)\n  · Valeria Viene — del 17 al 25 de abril");
      expect(correo.cuerpo.html).not.toContain("Pablo Pasado");
      expect(correo.cuerpo.text).not.toContain("Pablo Pasado");
    }
  }, LENTA);
});

/** SQL de una ausencia aprobada de `usuario` (sin pasar por la API: no deja entrada en la bitácora). */
function sqlAusencia(usuario: number, desde: string, hasta: string): string {
  return `INSERT INTO ausencias (usuario_id, desde, hasta, estado, creada_por, creada_en, actualizada_en)
          VALUES (${lit(usuario)}, ${lit(desde)}, ${lit(hasta)}, 'aprobada', ${lit(usuario)},
            '2026-11-01T12:00:00Z', '2026-11-01T12:00:00Z')`;
}

/** SQL del tramo en que `suplente` cubre la única serie de `titular` en su última ausencia. */
function sqlSuplencia(titular: number, suplente: number, desde: string, hasta: string): string {
  return `INSERT INTO suplencias (ausencia_id, serie_id, suplente_id, desde, hasta)
          VALUES ((SELECT max(id) FROM ausencias WHERE usuario_id = ${lit(titular)}),
            (SELECT id FROM series WHERE responsable_id = ${lit(titular)}), ${lit(suplente)},
            ${lit(desde)}, ${lit(hasta)})`;
}

describe("ausencias", () => {
  const T = local("2026-11-17", "10:00");

  it("el resumen no sale para la persona ausente", async () => {
    const equipo = sembrarEquipo(`Equipo Ausente ${SUFIJO}`);
    const [ausente, presente] = sembrar([
      { nombre: "Aurora Ausente", equipoId: equipo },
      { nombre: "Pedro Presente", equipoId: equipo },
    ]);
    // Aurora tiene algo atrasado de antes de la ausencia (el 16): ni así se le manda.
    sql(`${sqlPreferencias(ausente.id, { resumen: "07:30", previo: 15 })};
         ${sqlPreferencias(presente.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: ausente.id, titulo: "Ronda de Aurora", hora: "08:00", desde: "2026-11-16" })};
         ${sqlSerie({ responsable: presente.id, titulo: "Ronda de Pedro", desde: "2026-11-17" })};
         ${sqlAusencia(ausente.id, "2026-11-17", "2026-11-20")}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1 });
    // Tampoco el previo de las 07:45.
    expect(await pasada(local("2026-11-17", "07:45"))).toMatchObject({ enviados: 0 });
    expect(correosDe(presente.correo)).toHaveLength(1);
    expect(correosDe(ausente.correo)).toHaveLength(0);
    expect(sql(`SELECT id FROM avisos_enviados WHERE usuario_id = ${lit(ausente.id)}`)).toEqual([]);
    // Al día siguiente de que termina, vuelve a recibirlo.
    expect(await pasada(local("2026-11-21", "07:30"))).toMatchObject({ enviados: 2 });
    expect(correosDe(ausente.correo)).toHaveLength(1);
  }, LENTA);

  it("el resumen de la suplente incluye lo cubierto", async () => {
    const equipo = sembrarEquipo(`Equipo Suplencia ${SUFIJO}`);
    const [titular, suplente] = sembrar([
      { nombre: "Teresa Titular", equipoId: equipo },
      { nombre: "Sonia Suplente", equipoId: equipo },
    ]);
    sql(`${sqlPreferencias(titular.id, {})}; ${sqlPreferencias(suplente.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: titular.id, titulo: "Conciliar caja chica", desde: "2026-11-17" })};
         ${sqlAusencia(titular.id, "2026-11-17", "2026-11-20")};
         ${sqlSuplencia(titular.id, suplente.id, "2026-11-17", "2026-11-20")}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1 });
    const [correo] = correosDe(suplente.correo);
    expect(correo.cuerpo.subject).toBe("Kairos · Tu día — martes 17 nov: 1 para hoy");
    expect(correo.cuerpo.text).toContain("Conciliar caja chica · cubre a Teresa Titular");
    expect(correo.cuerpo.html).toContain("Cubre a Teresa Titular");
    expect(correosDe(titular.correo)).toHaveLength(0);
  }, LENTA);

  it("la solicitud genera un aviso al jefe", async () => {
    const equipo = sembrarEquipo(`Equipo Solicitud ${SUFIJO}`);
    const otro = sembrarEquipo(`Equipo Ajeno Solicitud ${SUFIJO}`);
    const [jefa, miembro, ajeno] = sembrar([
      { nombre: "Josefina Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Laura Solicitante", equipoId: equipo },
      { nombre: "Jacinto Ajeno", rol: "jefe", equipoId: otro },
    ]);
    sql([jefa, miembro, ajeno].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; "));
    const m = await conSesion(miembro, T);
    const creada = await exigir<{ id: number; estado: string }>(await api(m, "POST", "/api/ausencias", {
      usuario_id: miembro.id, desde: "2026-11-23", hasta: "2026-11-27", nota: "Vacaciones",
    }, T), 201);
    expect(creada.estado).toBe("solicitada");
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 1 });
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ enviados: 0 });
    expect(correosDe(ajeno.correo)).toHaveLength(0);
    expect(correosDe(miembro.correo)).toHaveLength(0);
    const [correo] = correosDe(jefa.correo);
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'ausencia.solicitar' AND entidad = 'ausencia' AND entidad_id = ${lit(creada.id)}`);
    expect(correo.cabeceras["idempotency-key"]).toBe(`kairos-${jefa.id}-asignacion-ausencia-${entrada.id}`);
    expect(correo.cuerpo.subject).toBe("Kairos · Laura Solicitante pidió ausencia del 23 al 27 de noviembre");
    expect(correo.cuerpo.text).toContain("/administracion#ausencias");
    // La nota no va en el aviso.
    expect(correo.cuerpo.html).not.toContain("Vacaciones");
    expect(correo.cuerpo.text).not.toContain("Vacaciones");
  }, LENTA);

  it("la aprobación avisa a la persona y a la suplente, y la solicitud ya decidida no", async () => {
    const equipo = sembrarEquipo(`Equipo Aprobación ${SUFIJO}`);
    const [jefa, miembro, suplente] = sembrar([
      { nombre: "Jimena Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Lidia Titular", equipoId: equipo },
      { nombre: "Ana Cubre", equipoId: equipo },
    ]);
    sql(`${[jefa, miembro, suplente].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; ")};
         ${sqlSerie({ responsable: miembro.id, titulo: "Reporte de caja", desde: "2026-11-17" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(miembro.id)}`);
    const m = await conSesion(miembro, T);
    const j = await conSesion(jefa, T);
    const creada = await exigir<{ id: number; version: number }>(await api(m, "POST", "/api/ausencias", {
      usuario_id: miembro.id, desde: "2026-11-23", hasta: "2026-11-27",
    }, T), 201);
    await exigir(await api(j, "PUT", `/api/ausencias/${creada.id}`, {
      version: creada.version, aprobar: true, suplencias: [{ serie_id: serie.id, suplente_id: suplente.id }],
    }, T), 200);
    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 2 });
    expect(await pasada(T + 10 * 60_000)).toMatchObject({ enviados: 0 });
    expect(correosDe(jefa.correo)).toHaveLength(0);
    const [decision] = correosDe(miembro.correo);
    expect(decision.cuerpo.subject).toBe("Kairos · Tu ausencia del 23 al 27 de noviembre fue aprobada");
    const [cubre] = correosDe(suplente.correo);
    expect(cubre.cuerpo.subject).toBe("Kairos · Cubrirás 1 actividad de Lidia Titular del 23 al 27 de noviembre");
  }, LENTA);

  it("lo que cambió antes de la pasada ya no se avisa como era", async () => {
    const equipo = sembrarEquipo(`Equipo Cambio ${SUFIJO}`);
    const [jefa, miembro, ana, luis, otra] = sembrar([
      { nombre: "Jovita Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Lorena Titular", equipoId: equipo },
      { nombre: "Ana Quitada", equipoId: equipo },
      { nombre: "Luis Puesto", equipoId: equipo },
      { nombre: "Olga Cancelada", equipoId: equipo },
    ]);
    sql(`${[jefa, miembro, ana, luis, otra].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; ")};
         ${sqlSerie({ responsable: miembro.id, titulo: "Reporte de caja", desde: "2026-11-17" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(miembro.id)}`);
    const [m, o, j] = [await conSesion(miembro, T), await conSesion(otra, T), await conSesion(jefa, T)];
    // Se aprueba con Ana y, antes de la pasada, se cambia a Luis.
    const deLorena = await exigir<{ id: number }>(await api(m, "POST", "/api/ausencias", {
      usuario_id: miembro.id, desde: "2026-11-23", hasta: "2026-11-27",
    }, T), 201);
    await exigir(await api(j, "PUT", `/api/ausencias/${deLorena.id}`, {
      version: 0, aprobar: true, suplencias: [{ serie_id: serie.id, suplente_id: ana.id }],
    }, T), 200);
    await exigir(await api(j, "PUT", `/api/ausencias/${deLorena.id}`, {
      version: 1, suplencias: [{ serie_id: serie.id, suplente_id: luis.id }],
    }, T), 200);
    // Se aprueba y, antes de la pasada, se cancela.
    const deOlga = await exigir<{ id: number }>(await api(o, "POST", "/api/ausencias", {
      usuario_id: otra.id, desde: "2026-11-23", hasta: "2026-11-24",
    }, T), 201);
    await exigir(await api(j, "PUT", `/api/ausencias/${deOlga.id}`, { version: 0, aprobar: true, suplencias: [] }, T), 200);
    await exigir(await api(j, "POST", `/api/ausencias/${deOlga.id}/cancelar`, { version: 1 }, T), 200);

    expect(await pasada(T + 5 * 60_000)).toMatchObject({ enviados: 2 });
    expect(correosDe(ana.correo)).toHaveLength(0);
    expect(correosDe(otra.correo)).toHaveLength(0);
    expect(correosDe(miembro.correo).map((c) => c.cuerpo.subject))
      .toEqual(["Kairos · Tu ausencia del 23 al 27 de noviembre fue aprobada"]);
    expect(correosDe(luis.correo).map((c) => c.cuerpo.subject))
      .toEqual(["Kairos · Cubrirás 1 actividad de Lorena Titular del 23 al 27 de noviembre"]);
  }, LENTA);
});

describe("fallos de Resend", () => {
  it("fallo_500_se_reintenta_en_la_siguiente_pasada", async () => {
    const [m] = sembrar([{ nombre: "Rita Reintento" }]);
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Con reintento", desde: "2026-11-17" })}`);
    resend.programar(500, { statusCode: 500, name: "internal_server_error", message: "falla" });
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 0, fallidos: 1 });
    expect(sql(`SELECT id FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`)).toEqual([]);
    expect(await pasada(local("2026-11-17", "07:35"))).toMatchObject({ enviados: 1, fallidos: 0 });
    const correos = correosDe(m.correo);
    expect(correos).toHaveLength(2);
    expect(correos[0].cabeceras["idempotency-key"]).toBe(correos[1].cabeceras["idempotency-key"]);
  }, LENTA);

  it("fallo_403_no_se_reintenta", async () => {
    const [m] = sembrar([{ nombre: "Pedro Permanente" }]);
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Sin reintento", desde: "2026-11-17" })}`);
    resend.programar(403, { statusCode: 403, name: "validation_error", message: "dominio sin verificar" });
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 0, permanentes: 1 });
    expect(sql(`SELECT clave FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`)).toEqual([{ clave: "2026-11-17" }]);
    expect(await pasada(local("2026-11-17", "07:35"))).toMatchObject({ enviados: 0, permanentes: 0 });
    expect(correosDe(m.correo)).toHaveLength(1);
  }, LENTA);

  it("cuota_429_detiene_la_pasada", async () => {
    const [uno, dos] = sembrar([{ nombre: "Cuota Uno" }, { nombre: "Cuota Dos" }]);
    sql(`${sqlPreferencias(uno.id, { resumen: "07:30" })}; ${sqlPreferencias(dos.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: uno.id, titulo: "De uno", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: dos.id, titulo: "De dos", desde: "2026-11-17" })}`);
    resend.programar(429, { statusCode: 429, name: "daily_quota_exceeded", message: "cuota" });
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 0, por_cuota: true });
    expect(resend.peticiones()).toHaveLength(1);
    expect(sql(`SELECT id FROM avisos_enviados WHERE usuario_id IN (${lit(uno.id)}, ${lit(dos.id)})`)).toEqual([]);
    expect(await pasada(local("2026-11-17", "07:35"))).toMatchObject({ enviados: 2, por_cuota: false });
  }, LENTA);

  it("tope_diario_detiene_la_pasada", async () => {
    const [uno, dos, otro] = sembrar([{ nombre: "Tomás Tope" }, { nombre: "Tina Tope" }, { nombre: "Otro Remitido" }]);
    // Falta uno para el tope: sale el primer resumen y el segundo ya no (el tope se compara
    // antes de cada envío).
    const enviados = Array.from({ length: TOPE_DIARIO - 1 }, (_, i) =>
      `(${lit(otro.id)}, 'resumen', ${lit(`sembrado-${i}`)}, '2026-11-17T00:00:00Z')`).join(", ");
    sql(`${sqlPreferencias(uno.id, { resumen: "07:30" })}; ${sqlPreferencias(dos.id, { resumen: "07:30" })};
         ${sqlPreferencias(otro.id, {})};
         ${sqlSerie({ responsable: uno.id, titulo: "Antes del tope", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: dos.id, titulo: "Sobre el tope", desde: "2026-11-17" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${enviados}`);
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1, por_tope: true });
    expect(resend.peticiones()).toHaveLength(1);
    expect(correosDe(uno.correo)).toHaveLength(1);
    expect(correosDe(dos.correo)).toHaveLength(0);
    // Un día UTC después, el tope vuelve a empezar: salen los dos resúmenes del 18.
    expect(await pasada(local("2026-11-18", "07:30"))).toMatchObject({ enviados: 2, por_tope: false });
  }, LENTA);
});

describe("reparto del tope diario", () => {
  const DIA = "2026-11-17";
  const AHORA = local(DIA, "07:30");
  const ENVIADO = `${DIA}T01:00:00Z`;
  /** Lo que una sola cuenta puede causar, y lo que queda para previos y asignaciones entre todas. */
  const POR_CUENTA = 20;
  const A_PEDIDO = 40;

  /** Cada persona con un previo que toca en `AHORA` y el resumen a esa misma hora. */
  function conPrevioYResumen(...nombres: string[]): UsuarioSembrado[] {
    const lista = sembrar(nombres.map((nombre) => ({ nombre })));
    sql(lista.map((u, i) => `${sqlPreferencias(u.id, { resumen: "07:30", previo: 15 })};
      ${sqlSerie({ responsable: u.id, titulo: nombres[i], hora: "07:45", desde: DIA })}`).join(";\n"));
    return lista;
  }

  const sembrarEnviados = (filas: string[]) =>
    sql(`INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${filas.join(", ")}`);
  const previos = (u: UsuarioSembrado, n: number) =>
    Array.from({ length: n }, (_, i) => `(${lit(u.id)}, 'previo', ${lit(`sembrado-${i}`)}, ${lit(ENVIADO)})`);
  const asuntos = (u: UsuarioSembrado) => correosDe(u.correo).map((c) => c.cuerpo.subject);

  it("quien gasta su parte en previos no deja sin avisos a los demás", async () => {
    const [una, otra] = conPrevioYResumen("Uma Muchos Previos", "Otilia Con Previo");
    sembrarEnviados(previos(una, POR_CUENTA));
    expect(await pasada(AHORA)).toMatchObject({ enviados: 3, por_tope: false, problema: "tope_diario" });
    expect(asuntos(una)).toHaveLength(1);
    expect(asuntos(una)[0]).toContain("Tu día");
    expect(asuntos(otra)).toHaveLength(2);
  }, LENTA);

  it("entre todas no se gastan lo reservado para los resúmenes", async () => {
    const [a, b] = sembrar([{ nombre: "Relleno Previos Uno" }, { nombre: "Relleno Previos Dos" }]);
    const [m] = conPrevioYResumen("Mina Con Resumen");
    sembrarEnviados([...previos(a, A_PEDIDO / 2), ...previos(b, A_PEDIDO / 2)]);
    expect(await pasada(AHORA)).toMatchObject({ enviados: 1, por_tope: false });
    expect(asuntos(m)).toHaveLength(1);
    expect(asuntos(m)[0]).toContain("Tu día");
  }, LENTA);

  it("una asignación a un equipo grande llega a todas las personas", async () => {
    const equipo = sembrarEquipo(`Equipo Grande ${SUFIJO}`);
    const [jefa, ...miembros] = sembrar([
      { nombre: "Gina Jefa", rol: "jefe", equipoId: equipo },
      ...Array.from({ length: POR_CUENTA + 2 }, (_, i) => ({ nombre: `Miembro Grande ${i}`, equipoId: equipo })),
    ]);
    sql(miembros.map((m) => sqlPreferencias(m.id, { asignacion: true })).join(";\n"));
    const j = await conSesion(jefa, AHORA);
    await exigir(await api(j, "POST", "/api/series", {
      titulo: "Para todo el equipo", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-18",
      a_cargo: { equipo },
    }, AHORA), 201);
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'serie.crear' AND usuario_id = ${lit(jefa.id)}`);
    // Ya les salió a casi todas: las dos que faltan no se quedan sin el suyo.
    sembrarEnviados(miembros.slice(2).map((m) => `(${lit(m.id)}, 'asignacion', ${lit(String(entrada.id))}, ${lit(ENVIADO)})`));
    expect(await pasada(AHORA + 5 * 60_000)).toMatchObject({ enviados: 2 });
  }, LENTA);

  it("las solicitudes de ausencia cuentan para quien las hace, no para quien las recibe", async () => {
    const equipo = sembrarEquipo(`Equipo Reparto ${SUFIJO}`);
    const [jefa, insistente, otra] = sembrar([
      { nombre: "Jimena Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Inés Insistente", equipoId: equipo },
      { nombre: "Olga Solicitante", equipoId: equipo },
    ]);
    sql(sqlPreferencias(jefa.id, { asignacion: true }));
    const entradas = sql(`INSERT INTO auditoria (usuario_id, accion, entidad, creado_en) VALUES
      ${Array.from({ length: POR_CUENTA }, () => `(${lit(insistente.id)}, 'prueba.tope', 'ausencia', ${lit(ENVIADO)})`).join(", ")}
      RETURNING id`);
    sembrarEnviados(entradas.map((e) => `(${lit(jefa.id)}, 'asignacion', ${lit(`ausencia-${e.id}`)}, ${lit(ENVIADO)})`));
    for (const u of [insistente, otra]) {
      const quien = await conSesion(u, AHORA);
      await exigir(await api(quien, "POST", "/api/ausencias", {
        usuario_id: u.id, desde: "2026-11-23", hasta: "2026-11-27", nota: "",
      }, AHORA), 201);
    }
    await pasada(AHORA + 5 * 60_000);
    expect(asuntos(jefa)).toHaveLength(1);
    expect(asuntos(jefa)[0]).toContain("Olga Solicitante");
  }, LENTA);
});

describe("apartados que vencen", () => {
  /** Instante ISO sin milisegundos, como el de la API. */
  const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
  const MINUTO = 60_000;

  /**
   * Una asignación recién hecha cuyo aviso ya está apartado hasta `vence` (relativo a la
   * pasada), como lo dejaría un Worker cortado entre apartar y enviar.
   */
  async function asignacionApartada(nombre: string, vence: number) {
    const T = local("2026-11-17", "10:00");
    const ahora = T + 20 * MINUTO;
    const equipo = sembrarEquipo(`Equipo ${nombre} ${SUFIJO}`);
    const [jefa, miembro] = sembrar([
      { nombre: `Jefa ${nombre}`, rol: "jefe", equipoId: equipo },
      { nombre: `Miembro ${nombre}`, rol: "miembro", equipoId: equipo },
    ]);
    sql(sqlPreferencias(miembro.id, { asignacion: true }));
    const j = await conSesion(jefa, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      titulo: "Revisar bitácora", regla_tipo: "diaria", regla_intervalo: 1,
      fecha_inicio: "2026-11-18", hora: "09:00", responsable_id: miembro.id,
    }, T), 201);
    const [entrada] = sql(`SELECT id FROM auditoria WHERE accion = 'serie.crear' AND entidad = 'serie' AND entidad_id = ${lit(serie.id)}`);
    sql(`INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
         VALUES (${lit(miembro.id)}, 'asignacion', ${lit(String(entrada.id))}, ${lit(iso(T))},
                 ${lit(iso(ahora + vence))})`);
    const filas = () =>
      sql(`SELECT enviado_en, en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(miembro.id)}`);
    return { T, ahora, miembro, filas };
  }

  it("apartado_vencido_se_retoma", async () => {
    const { ahora, miembro, filas } = await asignacionApartada("Vencido", -16 * MINUTO);
    expect(await pasada(ahora)).toMatchObject({ enviados: 1 });
    expect(correosDe(miembro.correo)).toHaveLength(1);
    expect(filas()).toEqual([{ enviado_en: iso(ahora), en_curso_hasta: null }]);
  }, LENTA);

  it("apartado_vigente_no_se_toca", async () => {
    const { T, ahora, miembro, filas } = await asignacionApartada("Vigente", 5 * MINUTO);
    expect(await pasada(ahora)).toMatchObject({ enviados: 0 });
    expect(correosDe(miembro.correo)).toHaveLength(0);
    expect(filas()).toEqual([{ enviado_en: iso(T), en_curso_hasta: iso(ahora + 5 * MINUTO) }]);
  }, LENTA);

  it("resumen_apartado_vencido_sale", async () => {
    const [m] = sembrar([{ nombre: "Renata Retomada" }]);
    const ahora = local("2026-11-17", "07:35");
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Pendiente del resumen", desde: "2026-11-17" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
         VALUES (${lit(m.id)}, 'resumen', '2026-11-17', ${lit(iso(ahora - 20 * MINUTO))},
                 ${lit(iso(ahora - 5 * MINUTO))})`);
    expect(await pasada(ahora)).toMatchObject({ enviados: 1 });
    expect(correosDe(m.correo)).toHaveLength(1);
    expect(sql(`SELECT en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`))
      .toEqual([{ en_curso_hasta: null }]);
  }, LENTA);

  it("previo_apartado_vencido_sale", async () => {
    const [m] = sembrar([{ nombre: "Pilar Previa" }]);
    // A las 07:45, con 30 minutos de anticipación, el previo de las 08:00 sigue a tiempo.
    const ahora = local("2026-11-17", "07:45");
    sql(`${sqlPreferencias(m.id, { previo: 30 })};
         ${sqlSerie({ responsable: m.id, titulo: "Previo retomado", hora: "08:00", desde: "2026-11-17" })}`);
    const [serie] = sql(`SELECT id FROM series WHERE responsable_id = ${lit(m.id)}`);
    sql(`INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
         VALUES (${lit(m.id)}, 'previo', ${lit(`${serie.id}:2026-11-17`)}, ${lit(iso(ahora - 16 * MINUTO))},
                 ${lit(iso(ahora - MINUTO))})`);
    expect(await pasada(ahora)).toMatchObject({ enviados: 1 });
    expect(correosDe(m.correo)).toHaveLength(1);
    expect(sql(`SELECT enviado_en, en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(m.id)}`))
      .toEqual([{ enviado_en: iso(ahora), en_curso_hasta: null }]);
  }, LENTA);

  it("envio_entregado_queda_hecho", async () => {
    const [bien, rechazado] = sembrar([{ nombre: "Elena Entregada" }, { nombre: "Ramón Rechazado" }]);
    sql(`${sqlPreferencias(bien.id, { resumen: "07:30" })};
         ${sqlPreferencias(rechazado.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: bien.id, titulo: "Se entrega", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: rechazado.id, titulo: "Se rechaza", desde: "2026-11-17" })}`);
    // Uno de los dos correos falla de forma permanente: también queda hecho.
    resend.programar(403, { statusCode: 403, name: "validation_error", message: "dominio sin verificar" });
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 1, permanentes: 1 });
    expect(sql(`SELECT tipo, en_curso_hasta FROM avisos_enviados
                WHERE usuario_id IN (${lit(bien.id)}, ${lit(rechazado.id)})`))
      .toEqual([{ tipo: "resumen", en_curso_hasta: null }, { tipo: "resumen", en_curso_hasta: null }]);
    expect(sql(`SELECT id FROM avisos_enviados WHERE en_curso_hasta IS NOT NULL`)).toEqual([]);
  }, LENTA);

  it("prueba_de_correo_queda_hecha", async () => {
    const [u] = sembrar([{ nombre: "Paula Prueba" }]);
    const T = local("2026-11-17", "10:00");
    const s = await conSesion(u, T);
    await exigir(await api(s, "POST", "/api/yo/avisos/prueba", undefined, T), 202);
    expect(sql(`SELECT tipo, en_curso_hasta FROM avisos_enviados WHERE usuario_id = ${lit(u.id)}`))
      .toEqual([{ tipo: "prueba", en_curso_hasta: null }]);
    await exigir(await api(s, "POST", "/api/yo/avisos/prueba", undefined, T + 9 * MINUTO), 429);
    expect(correosDe(u.correo)).toHaveLength(1);
  }, LENTA);
});

describe("lecturas que fallan", () => {
  // Un blob donde se espera texto: la fila ya no se puede deserializar y el error no es pasajero.
  // La base es compartida: cada prueba deja la fila como estaba.

  it("asignacion_ilegible_cuenta_un_error_y_las_demas_secciones_siguen", async () => {
    const T = local("2026-11-17", "07:00");
    const equipo = sembrarEquipo(`Equipo Ilegible ${SUFIJO}`);
    const [jefa, uno, dos, tres, aparte] = sembrar([
      { nombre: "Irma Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Ilse Primera", rol: "miembro", equipoId: equipo },
      { nombre: "Iván Segundo", rol: "miembro", equipoId: equipo },
      { nombre: "Inés Tercera", rol: "miembro", equipoId: equipo },
      { nombre: "Rosa Resumen" },
    ]);
    sql([uno, dos, tres].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; "));
    sql(`${sqlPreferencias(aparte.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: aparte.id, titulo: "Sigue saliendo", desde: "2026-11-17" })}`);
    const j = await conSesion(jefa, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      titulo: "Serie ilegible", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-18",
      a_cargo: { equipo },
    }, T), 201);
    sql(`UPDATE series SET titulo = X'41' WHERE id = ${lit(serie.id)}`);
    try {
      expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({
        enviados: 1, errores_bd: 1, problema: "base_de_datos:asignaciones",
      });
      expect(correosDe(aparte.correo)).toHaveLength(1);
    } finally {
      sql(`UPDATE series SET titulo = 'Serie ilegible' WHERE id = ${lit(serie.id)}`);
    }
  }, LENTA);

  it("ausencia_ilegible_no_corta_las_demas", async () => {
    const T = local("2026-11-17", "10:00");
    const equipo = sembrarEquipo(`Equipo Ausencia Ilegible ${SUFIJO}`);
    const [jefa, uno, dos] = sembrar([
      { nombre: "Julia Jefa", rol: "jefe", equipoId: equipo },
      { nombre: "Nadia Ilegible", equipoId: equipo },
      { nombre: "Noé Legible", equipoId: equipo },
    ]);
    sql(sqlPreferencias(jefa.id, { asignacion: true }));
    const ids: number[] = [];
    for (const quien of [uno, dos]) {
      const s = await conSesion(quien, T);
      const creada = await exigir<{ id: number }>(await api(s, "POST", "/api/ausencias", {
        usuario_id: quien.id, desde: "2026-11-23", hasta: "2026-11-27",
      }, T), 201);
      ids.push(creada.id);
    }
    sql(`UPDATE ausencias SET nota = X'41' WHERE id = ${lit(ids[0])}`);
    try {
      expect(await pasada(T + 5 * 60_000)).toMatchObject({
        enviados: 1, errores_bd: 1, problema: "base_de_datos:ausencias",
      });
      expect(correosDe(jefa.correo).map((c) => c.cuerpo.subject))
        .toEqual(["Kairos · Noé Legible pidió ausencia del 23 al 27 de noviembre"]);
    } finally {
      sql(`UPDATE ausencias SET nota = NULL WHERE id = ${lit(ids[0])}`);
    }
  }, LENTA);

  /**
   * Una ausencia del 23 al 27 aprobada con `suplentes` personas (una serie cada una), con todo
   * en la ventana de la pasada de las 07:30, y aparte alguien con resumen a esa hora.
   */
  async function ausenciaConSuplentes(fecha: string, marca: string, suplentes: number) {
    const T = local(fecha, "07:00");
    const equipo = sembrarEquipo(`Equipo ${marca} ${SUFIJO}`);
    const [jefa, titular, aparte, ...cubren] = sembrar([
      { nombre: `Jefa ${marca}`, rol: "jefe", equipoId: equipo },
      { nombre: `Titular ${marca}`, equipoId: equipo },
      { nombre: `Resumen ${marca}` },
      ...Array.from({ length: suplentes }, (_, i) => ({ nombre: `Suplente ${i + 1} ${marca}`, equipoId: equipo })),
    ]);
    sql([jefa, titular, ...cubren].map((u) => sqlPreferencias(u.id, { asignacion: true })).join("; "));
    sql(`${sqlPreferencias(aparte.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: aparte.id, titulo: "Sigue saliendo", desde: fecha })};
         ${cubren.map((_, i) => sqlSerie({ responsable: titular.id, titulo: `Por cubrir ${i + 1}`, desde: fecha })).join(";\n")}`);
    const series = sql(`SELECT id FROM series WHERE responsable_id = ${lit(titular.id)} ORDER BY id`);
    const m = await conSesion(titular, T);
    const j = await conSesion(jefa, T);
    const creada = await exigir<{ id: number; version: number }>(await api(m, "POST", "/api/ausencias", {
      usuario_id: titular.id, desde: "2026-11-23", hasta: "2026-11-27",
    }, T), 201);
    await exigir(await api(j, "PUT", `/api/ausencias/${creada.id}`, {
      version: creada.version, aprobar: true,
      suplencias: cubren.map((u, i) => ({ serie_id: series[i].id, suplente_id: u.id })),
    }, T), 200);
    return { id: creada.id, titular, aparte, cubren, ahora: local(fecha, "07:30") };
  }

  it("ausencia_ilegible_con_varios_avisos_cuenta_un_solo_error", async () => {
    // Solicitud, decisión y dos suplencias: cuatro avisos de la misma ausencia.
    const a = await ausenciaConSuplentes("2026-11-19", "Varios Avisos", 2);
    sql(`UPDATE ausencias SET nota = X'41' WHERE id = ${lit(a.id)}`);
    try {
      const informe = await pasada(a.ahora);
      expect(informe).toMatchObject({ enviados: 1, errores_bd: 1, problema: "base_de_datos:ausencias" });
      expect(correosDe(a.aparte.correo)).toHaveLength(1);
    } finally {
      sql(`UPDATE ausencias SET nota = NULL WHERE id = ${lit(a.id)}`);
    }
  }, LENTA);

  it("tramos_ilegibles_cuentan_un_solo_error", async () => {
    // La ausencia se lee bien (la decisión sale); fallan los tramos de las dos suplencias.
    const a = await ausenciaConSuplentes("2026-11-20", "Tramos Ilegibles", 2);
    sql(`UPDATE suplencias SET desde = X'41' WHERE ausencia_id = ${lit(a.id)}`);
    try {
      const informe = await pasada(a.ahora);
      expect(informe).toMatchObject({ enviados: 2, errores_bd: 1, problema: "base_de_datos:ausencias" });
      expect(correosDe(a.titular.correo)).toHaveLength(1);
      expect(correosDe(a.aparte.correo)).toHaveLength(1);
      for (const u of a.cubren) expect(correosDe(u.correo)).toHaveLength(0);
    } finally {
      sql(`UPDATE suplencias SET desde = '2026-11-23' WHERE ausencia_id = ${lit(a.id)}`);
    }
  }, LENTA);

  it("semanal_de_un_equipo_ilegible_cuenta_un_solo_error", async () => {
    // Una semana anterior a las series de las demás pruebas del semanal.
    const roto = sembrarEquipo(`Equipo Roto ${SUFIJO}`);
    const sano = sembrarEquipo(`Equipo Sano ${SUFIJO}`);
    const [jefeRoto, adminUno, adminDos, jefeSano] = sembrar([
      { nombre: "Ramiro Roto", rol: "jefe", equipoId: roto },
      { nombre: "Ada Admin", rol: "admin" },
      { nombre: "Abel Admin", rol: "admin" },
      { nombre: "Sandra Sana", rol: "jefe", equipoId: sano },
    ]);
    sql([jefeRoto, adminUno, adminDos, jefeSano].map((u) => sqlPreferencias(u.id, { semanal: true })).join("; "));
    sql(`${sqlSerie({ responsable: jefeRoto.id, titulo: "Semana ilegible", desde: "2025-03-03" })};
         ${sqlSerie({ responsable: jefeSano.id, titulo: "Semana legible", desde: "2025-03-03" })}`);
    sql(`UPDATE series SET titulo = X'41' WHERE responsable_id = ${lit(jefeRoto.id)}`);
    try {
      expect(await pasada(local("2025-03-10", "07:30"))).toMatchObject({
        enviados: 1, errores_bd: 1, problema: "base_de_datos:semanales",
      });
      expect(correosDe(jefeSano.correo)).toHaveLength(1);
      // Quien necesita el equipo que falló no recibe nada a medias: se intenta en otra pasada.
      expect(sql(`SELECT id FROM avisos_enviados
                  WHERE usuario_id IN (${lit(jefeRoto.id)}, ${lit(adminUno.id)}, ${lit(adminDos.id)})`)).toEqual([]);
    } finally {
      sql(`UPDATE series SET titulo = 'Semana ilegible' WHERE responsable_id = ${lit(jefeRoto.id)}`);
      // Las series diarias siguen después de esta semana: sin personas activas, estos equipos
      // no entran en el semanal de la administración de notificaciones.test.ts.
      sql(`UPDATE usuarios SET activo = 0 WHERE id IN (${[jefeRoto, adminUno, adminDos, jefeSano]
        .map((u) => lit(u.id)).join(", ")})`);
    }
  }, LENTA);
});

describe("estado de los avisos", () => {
  /** Instante ISO sin milisegundos, como el de la API. */
  const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
  const filas = () => sql("SELECT * FROM estado_avisos ORDER BY fecha");

  beforeEach(() => {
    sql("DELETE FROM estado_avisos");
  });

  it("dos_pasadas_suman_en_la_fila_del_dia", async () => {
    const [uno, dos] = sembrar([{ nombre: "Sara Suma" }, { nombre: "Saúl Suma" }]);
    sql(`${sqlPreferencias(uno.id, { resumen: "07:30" })}; ${sqlPreferencias(dos.id, { resumen: "07:35" })};
         ${sqlSerie({ responsable: uno.id, titulo: "Primera pasada", desde: "2026-11-17" })};
         ${sqlSerie({ responsable: dos.id, titulo: "Segunda pasada", desde: "2026-11-17" })}`);
    const primera = await pasada(local("2026-11-17", "07:30"));
    const segunda = await pasada(local("2026-11-17", "07:35"));
    expect([primera.enviados, segunda.enviados]).toEqual([1, 1]);
    expect(filas()).toEqual([{
      fecha: "2026-11-17", pasadas: 2, ultima_pasada_en: iso(local("2026-11-17", "07:35")),
      correos_enviados: primera.enviados + segunda.enviados, correos_fallidos: 0, correos_permanentes: 0,
      push_enviados: 0, push_fallidos: 0, push_borradas: 0, errores_bd: 0, por_tope: 0, por_cuota: 0,
      ultimo_problema: null, ultimo_problema_en: null,
    }]);
  }, LENTA);

  it("pasada_sin_problema_conserva_las_marcas_del_dia", async () => {
    const antes = iso(local("2026-11-17", "09:00"));
    sql(`INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, por_tope, por_cuota,
           ultimo_problema, ultimo_problema_en)
         VALUES ('2026-11-17', 1, ${lit(antes)}, 1, 1, 'tope_diario', ${lit(antes)})`);
    await pasada(local("2026-11-17", "12:00"));
    expect(filas()).toMatchObject([{
      pasadas: 2, ultima_pasada_en: iso(local("2026-11-17", "12:00")), por_tope: 1, por_cuota: 1,
      ultimo_problema: "tope_diario", ultimo_problema_en: antes,
    }]);
  }, LENTA);

  it("pasada_a_las_23_59_es_del_dia_local", async () => {
    // En UTC ya son las 06:59 del día 18.
    await pasada(local("2026-11-17", "23:59"));
    expect(filas()).toMatchObject([{ fecha: "2026-11-17", ultima_pasada_en: "2026-11-18T06:59:00Z" }]);
  }, LENTA);

  it("borra_lo_de_mas_de_30_dias", async () => {
    sql(`INSERT INTO estado_avisos (fecha, ultima_pasada_en)
         VALUES ('2026-10-17', '2026-10-17T12:00:00Z'), ('2026-10-18', '2026-10-18T12:00:00Z')`);
    await pasada(local("2026-11-17", "12:00"));
    expect(filas().map((f) => f.fecha)).toEqual(["2026-10-18", "2026-11-17"]);
  }, LENTA);

  it("tope_queda_anotado", async () => {
    const [m, otro] = sembrar([{ nombre: "Teo Tope" }, { nombre: "Otro Anotado" }]);
    const enviados = Array.from({ length: TOPE_DIARIO }, (_, i) =>
      `(${lit(otro.id)}, 'resumen', ${lit(`anotado-${i}`)}, '2026-11-17T00:00:00Z')`).join(", ");
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Sin lugar en el tope", desde: "2026-11-17" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${enviados}`);
    const ahora = local("2026-11-17", "07:30");
    expect(await pasada(ahora)).toMatchObject({ enviados: 0, por_tope: true });
    expect(filas()).toMatchObject([{ por_tope: 1, ultimo_problema: "tope_diario", ultimo_problema_en: iso(ahora) }]);
  }, LENTA);

  /** Deja lleno el tope del 17 (día UTC) con un resumen pendiente: cada pasada lo anota. */
  function llenarTope(marca: string): void {
    const [m, otro] = sembrar([{ nombre: `Desde ${marca}` }, { nombre: `Relleno ${marca}` }]);
    const enviados = Array.from({ length: TOPE_DIARIO }, (_, i) =>
      `(${lit(otro.id)}, 'resumen', ${lit(`${marca}-${i}`)}, '2026-11-17T00:00:00Z')`).join(", ");
    sql(`${sqlPreferencias(m.id, { resumen: "07:30" })};
         ${sqlSerie({ responsable: m.id, titulo: "Sin lugar", desde: "2026-11-17" })};
         INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en) VALUES ${enviados}`);
  }

  it("el_mismo_problema_conserva_desde_cuando_empezo", async () => {
    llenarTope("igual");
    await pasada(local("2026-11-17", "07:30"));
    await pasada(local("2026-11-17", "07:35"));
    expect(filas()).toMatchObject([{
      pasadas: 2, ultimo_problema: "tope_diario", ultimo_problema_en: iso(local("2026-11-17", "07:30")),
    }]);
  }, LENTA);

  it("un_problema_distinto_reemplaza_codigo_e_instante", async () => {
    const antes = iso(local("2026-11-17", "07:00"));
    sql(`INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, ultimo_problema, ultimo_problema_en)
         VALUES ('2026-11-17', 1, ${lit(antes)}, 'claves_vapid', ${lit(antes)})`);
    llenarTope("distinto");
    await pasada(local("2026-11-17", "07:30"));
    expect(filas()).toMatchObject([{
      ultimo_problema: "tope_diario", ultimo_problema_en: iso(local("2026-11-17", "07:30")),
    }]);
  }, LENTA);
});

describe("contenido y ruta", () => {
  it("correo_no_lleva_descripcion_ni_comentario", async () => {
    const T = local("2026-11-17", "07:00");
    const equipo = sembrarEquipo(`Equipo Privado ${SUFIJO}`);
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
    sql(sqlPreferencias(miembro.id, { resumen: "07:30", previo: 30, asignacion: true }));
    const j = await conSesion(jefa, T);
    const serie = await exigir<{ id: number }>(await api(j, "POST", "/api/series", {
      titulo: "Conciliar caja", descripcion: secretos.descripcion, regla_tipo: "diaria", regla_intervalo: 1,
      fecha_inicio: "2026-11-15", hora: "08:00", arrastrar: true, responsable_id: miembro.id,
      subtareas: [secretos.subtarea],
    }, T), 201);
    sql(`INSERT INTO ocurrencias (serie_id, fecha_original, estado, fecha_nueva, motivo, comentario, version, actualizado_en)
         VALUES (${lit(serie.id)}, '2026-11-15', 'pendiente', NULL, NULL, ${lit(secretos.comentario)}, 1, '2026-11-15T20:00:00Z'),
                (${lit(serie.id)}, '2026-11-16', 'pospuesta', '2026-11-17', ${lit(secretos.motivo)},
                 ${lit(secretos.comentario)}, 1, '2026-11-16T20:00:00Z')`);
    // Dos previos: la ocurrencia de hoy y la del 16 pospuesta a hoy (su clave lleva las dos fechas).
    expect(await pasada(local("2026-11-17", "07:30"))).toMatchObject({ enviados: 4 });
    const correos = correosDe(miembro.correo);
    expect(correos.map((c) => c.cabeceras["idempotency-key"]).sort()).toEqual([
      expect.stringMatching(new RegExp(`^kairos-${miembro.id}-asignacion-\\d+$`)),
      `kairos-${miembro.id}-previo-${serie.id}:2026-11-16:2026-11-17`,
      `kairos-${miembro.id}-previo-${serie.id}:2026-11-17`,
      `kairos-${miembro.id}-resumen-2026-11-17`,
    ]);
    for (const { cuerpo } of correos) {
      expect(cuerpo.text).toContain("Conciliar caja");
      for (const secreto of Object.values(secretos)) {
        expect(cuerpo.html).not.toContain(secreto);
        expect(cuerpo.text).not.toContain(secreto);
      }
    }
  }, LENTA);

  it("sin_modo_dev_la_ruta_es_404", async () => {
    const fuera = await postConHost("kairos.ejemplo.mx", RUTA);
    expect(fuera.estado).toBe(404);
    expect(JSON.parse(fuera.texto).error.codigo).toBe("no_encontrado");
    // En modo dev solo existe con POST.
    const conGet = await pedir("GET", RUTA, {});
    expect(conGet.status).toBe(404);
    expect(resend.peticiones()).toHaveLength(0);
  }, LENTA);
});
