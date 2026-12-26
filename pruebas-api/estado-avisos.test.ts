// El estado de los avisos para la administración: `GET /api/administracion/avisos/estado`.
// "Hoy" es el martes 2026-11-10. La base es compartida con los demás archivos: antes de cada prueba
// se vacían `estado_avisos` y `avisos_enviados` y se apagan los avisos de todas las cuentas.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { AHORA, type Cuadrilla, como, cuadrilla, errorDe } from "./actividades";
import { pedir } from "./semillas";

const RUTA = "/api/administracion/avisos/estado";
const MIN = 60_000;

interface Estado {
  activos: boolean;
  ultima_pasada_en: string | null;
  alerta: { codigo: string; mensaje: string; desde: string | null } | null;
  dias: Record<string, unknown>[];
}

/** Instante ISO sin milisegundos, como los guarda el Worker. */
function iso(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

let c: Cuadrilla;

beforeAll(async () => {
  c = await cuadrilla();
}, 120_000);

beforeEach(() => {
  sql(`DELETE FROM estado_avisos;
       DELETE FROM avisos_enviados;
       INSERT OR REPLACE INTO preferencias_avisos (usuario_id, resumen_activo, resumen_hora,
         previo_activo, previo_minutos, asignacion_activo, semanal_equipo_activo)
       SELECT id, 0, NULL, 0, NULL, 0, 0 FROM usuarios`);
});

async function estado(ahora: number = AHORA): Promise<Estado> {
  const r = await como(c.admin, "GET", RUTA, undefined, ahora);
  expect(r.status).toBe(200);
  return r.json();
}

describe(`GET ${RUTA}`, () => {
  it("jefe_y_persona_reciben_403", async () => {
    for (const quien of [c.jefe1, c.miembro1]) {
      const r = await como(quien, "GET", RUTA);
      expect(r.status).toBe(403);
      expect((await errorDe(r)).codigo).toBe("sin_permiso");
    }
  });

  it("sin_filas_alerta_sin_pasadas", async () => {
    expect(await estado()).toEqual({
      activos: true,
      ultima_pasada_en: null,
      alerta: {
        codigo: "sin_pasadas",
        mensaje: "Los avisos no han corrido en los últimos 30 minutos",
        desde: null,
      },
      dias: [],
    });
  });

  it("forma_y_siete_dias", async () => {
    const reciente = iso(AHORA - MIN);
    const problemaEn = iso(AHORA - 5 * MIN);
    const vieja = "2026-11-04T20:00:00Z";
    sql(`INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, correos_enviados,
           correos_fallidos, correos_permanentes, push_enviados, push_fallidos, push_borradas,
           errores_bd, por_tope, por_cuota, ultimo_problema, ultimo_problema_en)
         VALUES ('2026-11-10', 12, ${lit(reciente)}, 1, 2, 3, 4, 5, 6, 7, 1, 0,
                   'tope_diario', ${lit(problemaEn)}),
                ('2026-11-04', 1, ${lit(vieja)}, 0, 0, 0, 0, 0, 0, 0, 0, 1, NULL, NULL),
                ('2026-11-03', 1, '2026-11-03T20:00:00Z', 9, 0, 0, 0, 0, 0, 0, 0, 0, NULL, NULL)`);
    expect(await estado()).toEqual({
      activos: true,
      ultima_pasada_en: reciente,
      alerta: {
        codigo: "tope_diario",
        mensaje: "Se alcanzó el tope diario de correos",
        desde: problemaEn,
      },
      dias: [
        {
          fecha: "2026-11-10", pasadas: 12, correos_enviados: 1, correos_fallidos: 2,
          correos_permanentes: 3, push_enviados: 4, push_fallidos: 5, push_borradas: 6,
          errores_bd: 7, por_tope: true, por_cuota: false, ultimo_problema: "tope_diario",
          ultimo_problema_en: problemaEn,
          ultimo_problema_mensaje: "Se alcanzó el tope diario de correos",
        },
        {
          fecha: "2026-11-04", pasadas: 1, correos_enviados: 0, correos_fallidos: 0,
          correos_permanentes: 0, push_enviados: 0, push_fallidos: 0, push_borradas: 0,
          errores_bd: 0, por_tope: false, por_cuota: true, ultimo_problema: null,
          ultimo_problema_en: null, ultimo_problema_mensaje: null,
        },
      ],
    });
  });

  it("pasada_reciente_sin_alerta", async () => {
    const r = await pedir("POST", "/api/dev/avisos/correr", { ahora: AHORA });
    expect(r.status).toBe(200);
    const vista = await estado();
    expect(vista.alerta).toBeNull();
    expect(vista.ultima_pasada_en).toBe(iso(AHORA));
    expect(vista.dias).toEqual([expect.objectContaining({ fecha: "2026-11-10", pasadas: 1 })]);
  }, 120_000);
});
