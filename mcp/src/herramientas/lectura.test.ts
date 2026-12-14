// Las cuatro herramientas de lectura, con un Kairos falso.
import { describe, expect, it } from "vitest";
import { compactarItem, hoyEnZona } from "../compacto";
import { AMBOS, entornoDePrueba, llamar } from "../../test/entorno";

function item(serieId: number, titulo: string, situacion = "pendiente"): Record<string, unknown> {
  return {
    serie_id: serieId, titulo, hora: null, duracion_min: null, prioridad: "media", fecha_original: "2026-11-10",
    fecha_efectiva: "2026-11-10", situacion, a_tiempo: null, pospuesta: false, comentario: null,
    completada_hora: null, completada_por: null, version: 1,
    a_cargo: { tipo: "personas", personas: [{ id: 5, nombre: "Yo" }] }, asignada: false, creador_nombre: "Yo",
    categoria: null, subtareas: [], motivo: null, atraso: null, puede_resolver: true, puede_editar: true,
  };
}

const ATRASADA = item(1, "Atrasada", "atrasada");
const DEL_DIA = item(2, "Del día");
const VISTA_HOY = { fecha: "2026-11-10", atrasadas: [ATRASADA], del_dia: [DEL_DIA] };

describe("pendientes_de_hoy y pendientes_atrasados", () => {
  it("pendientes_de_hoy: GET /api/hoy con su herramienta → hoy y el del_dia compacto", async () => {
    let herramienta: string | null = null;
    const { env, llamadas } = entornoDePrueba({
      "GET /api/hoy": (p) => {
        herramienta = p.headers.get("X-Mcp-Herramienta");
        return Response.json(VISTA_HOY);
      },
    });
    const r = await llamar(env, AMBOS, "pendientes_de_hoy");
    expect(r.esError).toBe(false);
    expect(r.datos).toEqual({ hoy: "2026-11-10", pendientes: [compactarItem(DEL_DIA)] });
    expect(llamadas).toEqual(["GET /api/hoy"]);
    expect(herramienta).toBe("pendientes_de_hoy");
  });

  it("pendientes_atrasados: hoy y las atrasadas compactas", async () => {
    const { env } = entornoDePrueba({ "GET /api/hoy": () => Response.json(VISTA_HOY) });
    const r = await llamar(env, AMBOS, "pendientes_atrasados");
    expect(r.datos).toEqual({ hoy: "2026-11-10", atrasados: [compactarItem(ATRASADA)] });
  });
});

describe("buscar_pendientes", () => {
  const BUSQUEDA = {
    desde: "2026-11-01", hasta: "2026-11-30", hoy: "2026-11-10", total: 1, truncada: false,
    filas: [{ ...item(3, "Factura", "completada"), equipo_nombre: null, completada_el: null, serie_eliminada: false }],
  };

  it("con texto, periodo, categoría por nombre y estado", async () => {
    const { env, llamadas } = entornoDePrueba({
      "GET /api/categorias": () => Response.json([{ id: 3, equipo_id: 1, nombre: "Soporte", color: "#000" }]),
      "GET /api/busqueda": () => Response.json(BUSQUEDA),
    });
    const r = await llamar(env, AMBOS, "buscar_pendientes", {
      texto: "factura", desde: "2026-11-01", hasta: "2026-11-30", categoria: "soporte", estado: "completada",
    });
    expect(r.esError).toBe(false);
    expect(llamadas).toEqual([
      "GET /api/categorias",
      "GET /api/busqueda?desde=2026-11-01&hasta=2026-11-30&texto=factura&categoria=3&estado=completada",
    ]);
    expect(r.datos).toEqual({
      hoy: "2026-11-10", desde: "2026-11-01", hasta: "2026-11-30", total: 1, truncada: false,
      pendientes: [compactarItem(BUSQUEDA.filas[0])],
    });
  });

  it("sin periodo: de 180 días antes a 180 después de hoy (Hermosillo)", async () => {
    const { env, llamadas } = entornoDePrueba({ "GET /api/busqueda": () => Response.json(BUSQUEDA) });
    await llamar(env, AMBOS, "buscar_pendientes", {});
    const consulta = new URLSearchParams(llamadas[0].split("?")[1]);
    const dia = (fecha: string) => Date.parse(`${fecha}T00:00:00Z`) / 86_400_000;
    const hoy = hoyEnZona();
    expect(dia(hoy) - dia(consulta.get("desde") ?? "")).toBe(180);
    expect(dia(consulta.get("hasta") ?? "") - dia(hoy)).toBe(180);
    expect(consulta.has("usuario")).toBe(false);
    expect(consulta.has("equipo")).toBe(false);
  });
});

describe("detalle_pendiente", () => {
  it("GET /api/series/:id?fecha= → detalle compacto con hoy", async () => {
    const { env, llamadas } = entornoDePrueba({
      "GET /api/series/41": () =>
        Response.json({
          serie: {
            id: 41, titulo: "X", descripcion: null, hora: null, prioridad: "baja", regla_tipo: "unica",
            regla_intervalo: null, regla_dias_semana: null, regla_dia_mes: null, regla_posicion: null,
            regla_mes: null, fecha_inicio: "2026-11-10", fecha_fin: null, categoria: null, eliminada: false,
          },
          subtareas: [], pausas: [], proximas: [], ocurrencia: null, historial: [],
          permisos: { editar: true, resolver: true, borrar_definitivo: false }, personas_del_equipo: null,
        }, { headers: { "X-Kairos-Hoy": "2031-05-06" } }),
    });
    const r = await llamar(env, AMBOS, "detalle_pendiente", { actividad_id: 41, fecha: "2026-11-10" });
    // Una sola lectura: «hoy» viene en la misma respuesta, sin pedir /api/hoy.
    expect(llamadas).toEqual(["GET /api/series/41?fecha=2026-11-10"]);
    expect(r.datos).toMatchObject({ actividad_id: 41, titulo: "X", repeticion: { tipo: "unica" } });
    // El de Kairos, no el del reloj de esta máquina.
    expect(r.datos.hoy).toBe("2031-05-06");
  });

  it("una actividad ajena o inexistente → «Esa actividad no existe»", async () => {
    const { env } = entornoDePrueba({});
    const r = await llamar(env, AMBOS, "detalle_pendiente", { actividad_id: 99 });
    expect(r.esError).toBe(true);
    expect(r.texto).toBe("Esa actividad no existe");
  });
});
