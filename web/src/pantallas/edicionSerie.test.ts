import { describe, expect, it } from "vitest";
import { aCargoDelEquipo, aCargoDeVarias, detalleSerie, serieDetalle } from "../pruebas/actividades";
import { subtareaNueva } from "../componentes/EditorSubtareas";
import { cambiosToda, fusionarEscrito, notaCorteACargo, pedidoCorte, valoresDeSerie } from "./edicionSerie";

const COMPRAS = { id: 21, nombre: "Compras", color: "verde" as const };

const detalle = detalleSerie({
  serie: serieDetalle({ titulo: "Conciliar pagos", descripcion: "Con el banco", prioridad: "alta", categoria: COMPRAS, hora: "09:00", duracion_min: 30 }),
  subtareas: [
    { id: 40, titulo: "Descargar", orden: 1 },
    { id: 41, titulo: "Cruzar", orden: 2 },
  ],
});

describe("cambiosToda", () => {
  it("sin tocar nada no hay cambios", () => {
    const { valores, idsServidor } = valoresDeSerie(detalle);
    expect(cambiosToda(detalle, valores, idsServidor)).toStrictEqual({});
  });

  it("solo lo que cambió; vacío quita la descripción y la categoría", () => {
    const { valores, idsServidor } = valoresDeSerie(detalle);
    const v = { ...valores, titulo: "  Conciliar cobros ", descripcion: "  ", categoria: "", prioridad: "alta" as const };
    expect(cambiosToda(detalle, v, idsServidor)).toStrictEqual({ titulo: "Conciliar cobros", descripcion: null, categoria_id: null });
  });

  it("las subtareas van completas: las existentes con su id y las nuevas sin él", () => {
    const { valores, idsServidor } = valoresDeSerie(detalle);
    const [descargar, cruzar] = valores.subtareas;
    const v = { ...valores, subtareas: [cruzar, { ...descargar, texto: "Descargar el estado" }, subtareaNueva("Anotar"), subtareaNueva("   ")] };
    expect(cambiosToda(detalle, v, idsServidor)).toStrictEqual({
      subtareas: [{ id: 41, titulo: "Cruzar" }, { id: 40, titulo: "Descargar el estado" }, { titulo: "Anotar" }],
    });
  });

  it("quitar una subtarea manda la lista sin ella", () => {
    const { valores, idsServidor } = valoresDeSerie(detalle);
    expect(cambiosToda(detalle, { ...valores, subtareas: valores.subtareas.slice(1) }, idsServidor)).toStrictEqual({ subtareas: [{ id: 41, titulo: "Cruzar" }] });
  });
});

describe("pedidoCorte", () => {
  it("sin cambios solo lleva la fecha", () => {
    const { valores } = valoresDeSerie(detalle);
    expect(pedidoCorte(detalle.serie, valores, "2026-11-20")).toStrictEqual({ desde: "2026-11-20" });
  });

  it("una regla distinta va completa, con su tipo", () => {
    const { valores } = valoresDeSerie(detalle);
    const v = { ...valores, regla: { ...valores.regla, tipo: "semanal" as const, dias: 1 | 8 } };
    expect(pedidoCorte(detalle.serie, v, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 9 });
  });

  it("quitar la hora quita también la duración", () => {
    const { valores } = valoresDeSerie(detalle);
    expect(pedidoCorte(detalle.serie, { ...valores, hora: "", duracion: "" }, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", hora: null, duracion_min: null });
  });

  it("hora, duración, fin, a cargo y arrastre cuando cambian", () => {
    const { valores } = valoresDeSerie(detalle);
    const v = { ...valores, hora: "10:30", duracion: "45", fechas: { ...valores.fechas, fin: "2027-01-31" }, responsables: [9], arrastrar: false };
    expect(pedidoCorte(detalle.serie, v, "2026-11-20")).toStrictEqual({
      desde: "2026-11-20",
      hora: "10:30",
      duracion_min: 45,
      fecha_fin: "2027-01-31",
      a_cargo: { personas: [9] },
      arrastrar: false,
    });
  });

  it("el plazo va solo si cambió", () => {
    const conPlazo = detalleSerie({ serie: serieDetalle({ regla_tipo: "semanal", regla_dias_semana: 1, plazo_dias: 3 }) });
    const { valores } = valoresDeSerie(conPlazo);
    expect(valores.plazoDias).toBe("3");
    expect(pedidoCorte(conPlazo.serie, valores, "2026-11-20")).toStrictEqual({ desde: "2026-11-20" });
    expect(pedidoCorte(conPlazo.serie, { ...valores, plazoDias: "5" }, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", plazo_dias: 5 });
    // Vacío vale 1.
    expect(pedidoCorte(conPlazo.serie, { ...valores, plazoDias: "" }, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", plazo_dias: 1 });
  });

  it("al cortar, la fecha límite cuenta desde `desde`, no desde el inicio de la serie", () => {
    // Diaria desde el 10 de noviembre, cortada el 20 y pasada a "Una sola vez" con límite el 22.
    const diaria = detalleSerie({ serie: serieDetalle({ fecha_inicio: "2026-11-10" }) });
    const { valores } = valoresDeSerie(diaria);
    expect(valores.fechas.inicio).toBe("2026-11-10");
    const v = { ...valores, regla: { ...valores.regla, tipo: "unica" as const }, fechaLimite: "2026-11-22" };
    expect(pedidoCorte(diaria.serie, v, "2026-11-20")).toMatchObject({ desde: "2026-11-20", regla_tipo: "unica", plazo_dias: 3 });
    // Lo mismo si el formulario ya trae el inicio fijado en `desde`.
    expect(pedidoCorte(diaria.serie, { ...v, fechas: { ...v.fechas, inicio: "2026-11-20" } }, "2026-11-20")).toMatchObject({ plazo_dias: 3 });
  });

  it("de una sola vez, el plazo sale de la fecha límite", () => {
    const unica = detalleSerie({ serie: serieDetalle({ regla_tipo: "unica", regla_intervalo: null, fecha_inicio: "2026-11-10", plazo_dias: 3 }) });
    const { valores } = valoresDeSerie(unica);
    expect(valores.fechaLimite).toBe("2026-11-12");
    expect(pedidoCorte(unica.serie, valores, "2026-11-10")).toStrictEqual({ desde: "2026-11-10" });
    expect(pedidoCorte(unica.serie, { ...valores, fechaLimite: "" }, "2026-11-10")).toStrictEqual({ desde: "2026-11-10", plazo_dias: 1 });
    // Con plazo 1 no hay fecha límite escrita.
    expect(valoresDeSerie(detalleSerie({ serie: serieDetalle({ regla_tipo: "unica", regla_intervalo: null }) })).valores.fechaLimite).toBe("");
  });
});

describe("a cargo al cortar", () => {
  const ANA = { id: 7, nombre: "Ana López" };
  const IVAN = { id: 8, nombre: "Iván Soto" };
  const LUIS = { id: 9, nombre: "Luis Mora" };
  const compartida = serieDetalle({ a_cargo: aCargoDeVarias(ANA, IVAN), equipo_id: 1 });

  it("arranca con las personas de la serie y su equipo", () => {
    const { valores } = valoresDeSerie({ serie: compartida, subtareas: [] });
    expect(valores).toMatchObject({ responsables: [7, 8], paraEquipo: false, equipo: 1 });
    const delEquipo = valoresDeSerie({ serie: serieDetalle({ a_cargo: aCargoDelEquipo(4, "Soporte"), equipo_id: 4 }), subtareas: [] });
    expect(delEquipo.valores).toMatchObject({ responsables: [], paraEquipo: true, equipo: 4 });
  });

  it("cambiar la lista arma el corte con a_cargo; la misma lista en otro orden no", () => {
    const { valores } = valoresDeSerie({ serie: compartida, subtareas: [] });
    expect(pedidoCorte(compartida, { ...valores, responsables: [9, 7, 8] }, "2026-12-03")).toStrictEqual({ desde: "2026-12-03", a_cargo: { personas: [7, 8, 9] } });
    expect(pedidoCorte(compartida, { ...valores, responsables: [8, 7] }, "2026-12-03")).toStrictEqual({ desde: "2026-12-03" });
  });

  it("pasar al equipo entero manda a_cargo.equipo; volver a la misma lista, nada", () => {
    const { valores } = valoresDeSerie({ serie: compartida, subtareas: [] });
    expect(pedidoCorte(compartida, { ...valores, paraEquipo: true }, "2026-12-03")).toStrictEqual({ desde: "2026-12-03", a_cargo: { equipo: 1 } });
    const delEquipo = serieDetalle({ a_cargo: aCargoDelEquipo(4, "Soporte"), equipo_id: 4 });
    const deEquipo = valoresDeSerie({ serie: delEquipo, subtareas: [] }).valores;
    expect(pedidoCorte(delEquipo, deEquipo, "2026-12-03")).toStrictEqual({ desde: "2026-12-03" });
  });

  describe("notaCorteACargo", () => {
    const personas = [
      { ...ANA, equipo_id: 1, equipo_nombre: "Soporte" },
      { ...IVAN, equipo_id: 1, equipo_nombre: "Soporte" },
      { ...LUIS, equipo_id: 1, equipo_nombre: "Soporte" },
      { id: 2, nombre: "Marta Vega", equipo_id: 1, equipo_nombre: "Soporte" },
    ];
    const valores = valoresDeSerie({ serie: { ...compartida, fecha_inicio: "2026-11-01" }, subtareas: [] }).valores;
    const serie = { ...compartida, fecha_inicio: "2026-11-01" };

    it("sin cambio en quién la lleva, no hay nota", () => {
      expect(notaCorteACargo(serie, valores, "2026-12-03", 2, personas)).toBeNull();
    });

    it("se suma alguien: desde cuándo, cómo queda lo anterior y a quién se avisa", () => {
      expect(notaCorteACargo(serie, { ...valores, responsables: [7, 8, 9] }, "2026-12-03", 2, personas)).toStrictEqual({
        desde: "2026-12-03",
        ahora: "la llevan Ana, Iván y Luis",
        hasta: "2026-12-02",
        antes: "Ana e Iván",
        aviso: "A Luis Mora le llega un aviso.",
      });
    });

    it("a quien edita no se le avisa; quitar a alguien no avisa a nadie", () => {
      expect(notaCorteACargo(serie, { ...valores, responsables: [2, 7, 8] }, "2026-12-03", 2, personas)?.aviso).toBe("Nadie recibe aviso.");
      expect(notaCorteACargo(serie, { ...valores, responsables: [2, 7, 8] }, "2026-12-03", 2, personas)?.ahora).toBe("la llevan tú, Ana e Iván");
      expect(notaCorteACargo(serie, { ...valores, responsables: [7] }, "2026-12-03", 2, personas)).toMatchObject({ ahora: "la lleva Ana López", aviso: "Nadie recibe aviso." });
    });

    it("al equipo entero se avisa a quien no la tenía; desde su inicio no hay «hasta»", () => {
      expect(notaCorteACargo(serie, { ...valores, paraEquipo: true }, "2026-11-01", 2, personas)).toStrictEqual({
        desde: "2026-11-01",
        ahora: "la lleva todo Equipo Soporte",
        hasta: null,
        antes: "Ana e Iván",
        aviso: "A Luis Mora le llega un aviso.",
      });
    });

    it("del equipo entero a una lista: se avisa a quien no es del equipo, nunca a quien edita (la regla de la API)", () => {
      const delEquipo = { ...serieDetalle({ a_cargo: aCargoDelEquipo(1, "Soporte"), equipo_id: 1 }), fecha_inicio: "2026-11-01" };
      const deOtro = { id: 30, nombre: "Rosa Díaz", equipo_id: 5, equipo_nombre: "Ventas" };
      const conOtro = [...personas, deOtro];
      const v = { ...valoresDeSerie({ serie: delEquipo, subtareas: [] }).valores, paraEquipo: false };
      // Solo gente del equipo (y quien edita): ya la tenían.
      expect(notaCorteACargo(delEquipo, { ...v, responsables: [2, 7, 8] }, "2026-12-03", 2, conOtro)?.aviso).toBe("Nadie recibe aviso.");
      // Alguien de otro equipo: a ella sí.
      expect(notaCorteACargo(delEquipo, { ...v, responsables: [7, 30] }, "2026-12-03", 2, conOtro)).toMatchObject({
        ahora: "la llevan Ana y Rosa",
        aviso: "A Rosa Díaz le llega un aviso.",
      });
    });
  });
});

describe("fusionarEscrito", () => {
  const reciente = detalleSerie({
    serie: serieDetalle({ ...detalle.serie, titulo: "Conciliar pagos y cobros" }),
    subtareas: [
      { id: 41, titulo: "Cruzar", orden: 1 },
      { id: 42, titulo: "Archivar", orden: 2 },
    ],
  });

  it("conserva lo escrito sobre lo más reciente y nombra lo que cambió otra persona", () => {
    const antes = valoresDeSerie(detalle);
    const ahora = valoresDeSerie(reciente);
    const [descargar, cruzar] = antes.valores.subtareas;
    const escrito = { ...antes.valores, prioridad: "baja" as const, subtareas: [descargar, { ...cruzar, texto: "Cruzar todo" }, subtareaNueva("Anotar")] };
    const { valores, cambiados } = fusionarEscrito(antes, escrito, ahora, "toda");
    expect(valores.titulo).toBe("Conciliar pagos y cobros");
    expect(valores.prioridad).toBe("baja");
    // «Descargar» la borró la otra persona y aquí no se tocó: no revive. «Archivar» la agregó: se queda.
    expect(cambiosToda(reciente, valores, ahora.idsServidor).subtareas).toStrictEqual([{ id: 41, titulo: "Cruzar todo" }, { titulo: "Anotar" }, { id: 42, titulo: "Archivar" }]);
    expect(cambiados).toStrictEqual(["el título", "las subtareas"]);
  });
});

describe("pedidoCorte y si_no_habil", () => {
  it("volver al valor de omisión se manda explícito, o la API conservaría el anterior", () => {
    const movida = detalleSerie({ serie: serieDetalle({ si_no_habil: "siguiente" }) });
    const { valores } = valoresDeSerie(movida);
    const v = { ...valores, regla: { ...valores.regla, siNoHabil: "saltar" as const } };
    expect(pedidoCorte(movida.serie, v, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", regla_tipo: "diaria", regla_intervalo: 1, si_no_habil: "saltar" });
  });

  it("cambiar otra cosa de la regla no repite el valor que la API ya conserva", () => {
    const { valores } = valoresDeSerie(detalle);
    const v = { ...valores, regla: { ...valores.regla, intervalo: "2" } };
    expect(pedidoCorte(detalle.serie, v, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", regla_tipo: "diaria", regla_intervalo: 2 });
  });

  it("de «Cada día hábil» a «Cada semana» con los mismos días y «igual»", () => {
    const habiles = detalleSerie({ serie: serieDetalle({ regla_tipo: "semanal", regla_dias_semana: 31 }) });
    const { valores } = valoresDeSerie(habiles);
    expect(valores.regla.tipo).toBe("habil");
    expect(pedidoCorte(habiles.serie, valores, "2026-11-20")).toStrictEqual({ desde: "2026-11-20" });
    const v = { ...valores, regla: { ...valores.regla, tipo: "semanal" as const, siNoHabil: "igual" as const } };
    expect(pedidoCorte(habiles.serie, v, "2026-11-20")).toStrictEqual({ desde: "2026-11-20", regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 31, si_no_habil: "igual" });
  });
});
