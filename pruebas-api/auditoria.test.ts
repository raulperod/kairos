// `GET /api/auditoria` (Tarea 10 de la fase 3). Zona: America/Hermosillo (UTC−7).
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { sembrarEquipo, sembrarUsuario } from "./semillas";
import { type Cuadrilla, como, crearSerie, cuadrilla, errorDe, resolver } from "./actividades";

const LENTA = 60_000;

interface Entrada {
  id: number;
  creado_en: string;
  fecha: string;
  hora: string;
  usuario_id: number | null;
  usuario_nombre: string | null;
  accion: string;
  entidad: string;
  entidad_id: number | null;
  detalle: unknown;
  nombres: Nombres;
}

interface Nombres {
  equipo: string | null;
  categoria: string | null;
  cuenta: string | null;
  actividad: string | null;
  responsables: string[];
}

interface Pagina {
  entradas: Entrada[];
  siguiente: number | null;
}

/** Claves exactas de una `EntradaBitacora`. */
const CLAVES_ENTRADA = [
  "accion", "creado_en", "detalle", "entidad", "entidad_id", "fecha", "hora", "id",
  "nombres", "usuario_id", "usuario_nombre",
].sort();

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

async function bitacora(consulta: string): Promise<Pagina> {
  const r = await como(c.admin, "GET", `/api/auditoria${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

/** Inserta filas de auditoría `[usuario_id, accion, detalle, creado_en]` en una sola llamada. */
function sembrarFilas(filas: [number | null, string, string | null, string][]): void {
  const valores = filas
    .map(([usuario, accion, detalle, creado]) =>
      `(${lit(usuario)}, ${lit(accion)}, 'usuario', ${lit(usuario)}, ${lit(detalle)}, ${lit(creado)})`)
    .join(",\n");
  sql(`INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en) VALUES ${valores}`);
}

describe("GET /api/auditoria", () => {
  it("solo_admin_403_para_jefe_y_miembro", async () => {
    for (const quien of [c.jefe1, c.miembro1]) {
      // 403 antes de leer parámetros: aun con parámetros inválidos o ausentes.
      for (const consulta of ["?desde=2026-11-10&hasta=2026-11-10", "?desde=mal", ""]) {
        const r = await como(quien, "GET", `/api/auditoria${consulta}`);
        expect(r.status, consulta).toBe(403);
        expect((await errorDe(r)).codigo).toBe("sin_permiso");
      }
    }
    // El administrador sí recibe la validación (422).
    const r = await como(c.admin, "GET", "/api/auditoria?desde=mal&hasta=2026-11-10");
    expect(r.status).toBe(422);
    expect((await errorDe(r)).campo).toBe("desde");
  });

  it("admin_ve_inicio_de_sesion_con_nombre", async () => {
    const p = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.miembro1.id}&grupo=sesiones`);
    expect(p.siguiente).toBeNull();
    expect(p.entradas).toHaveLength(1);
    const e = p.entradas[0];
    expect(Object.keys(e).sort()).toEqual(CLAVES_ENTRADA);
    expect(e).toMatchObject({
      creado_en: "2026-11-10T19:00:00Z",
      fecha: "2026-11-10",
      hora: "12:00",
      usuario_id: c.miembro1.id,
      usuario_nombre: "Beto Miembro Uno",
      accion: "sesion.inicio",
      entidad: "usuario",
      entidad_id: c.miembro1.id,
    });
    expect(e.detalle).toHaveProperty("segundo_factor");
  });

  it("filtra_por_persona_y_por_grupo", async () => {
    const a = sembrarUsuario({ nombre: "Persona A" });
    const b = sembrarUsuario({ nombre: "Persona B" });
    const t = "2026-05-20T18:00:00Z";
    sembrarFilas([
      [a.id, "sesion.inicio", "{}", t],
      [a.id, "serie.crear", "{}", t],
      [a.id, "categoria.crear", "{}", t],
      [a.id, "usuario.editar", "{}", t],
      [a.id, "equipo.crear", "{}", t],
      [b.id, "sesion.inicio", "{}", t],
    ]);
    const rango = "?desde=2026-05-20&hasta=2026-05-20";
    const acciones = async (extra: string) =>
      (await bitacora(`${rango}${extra}`)).entradas.map((e) => [e.usuario_nombre, e.accion]);

    expect(await acciones(`&usuario=${a.id}`)).toEqual([
      ["Persona A", "equipo.crear"],
      ["Persona A", "usuario.editar"],
      ["Persona A", "categoria.crear"],
      ["Persona A", "serie.crear"],
      ["Persona A", "sesion.inicio"],
    ]);
    expect(await acciones(`&usuario=${a.id}&grupo=actividades`)).toEqual([["Persona A", "serie.crear"]]);
    // Un grupo con varios patrones: `equipo.%` o `usuario.%`.
    expect(await acciones(`&usuario=${a.id}&grupo=cuentas`)).toEqual([
      ["Persona A", "equipo.crear"],
      ["Persona A", "usuario.editar"],
    ]);
    expect(await acciones(`&usuario=${b.id}&grupo=sesiones`)).toEqual([["Persona B", "sesion.inicio"]]);
    expect(await acciones(`&usuario=${b.id}&grupo=categorias`)).toEqual([]);
    // Sin persona: las dos.
    expect(await acciones("&grupo=sesiones")).toEqual([
      ["Persona B", "sesion.inicio"],
      ["Persona A", "sesion.inicio"],
    ]);
  });

  it("pagina_de_50_con_siguiente", async () => {
    const u = sembrarUsuario({ nombre: "Persona Paginada" });
    sembrarFilas(
      Array.from({ length: 55 }, (_, i) => [u.id, "ocurrencia.completar", `{"n":${i}}`, "2026-04-15T17:00:00Z"]),
    );
    const consulta = `?desde=2026-04-15&hasta=2026-04-15&usuario=${u.id}`;
    const primera = await bitacora(consulta);
    expect(primera.entradas).toHaveLength(50);
    const ids = primera.entradas.map((e) => e.id);
    expect(ids).toEqual([...ids].sort((x, y) => y - x));
    // Lo más reciente primero: la última sembrada (n = 54) va primero.
    expect(primera.entradas[0].detalle).toEqual({ n: 54 });
    expect(primera.siguiente).toBe(ids[49]);

    const segunda = await bitacora(`${consulta}&antes=${primera.siguiente}`);
    expect(segunda.entradas).toHaveLength(5);
    expect(segunda.siguiente).toBeNull();
    expect(segunda.entradas.map((e) => e.detalle)).toEqual([4, 3, 2, 1, 0].map((n) => ({ n })));
    expect(segunda.entradas.every((e) => e.id < ids[49])).toBe(true);
  });

  it("fecha_y_hora_en_zona_local", async () => {
    const u = sembrarUsuario({ nombre: "Persona Nocturna" });
    sembrarFilas([
      // 2026-03-10 23:59:59 local: es del día 10, aunque en UTC ya sea el 11.
      [u.id, "serie.editar", "{}", "2026-03-11T06:59:59Z"],
      // 2026-03-11 00:00 local: primer instante del 11.
      [u.id, "serie.crear", "{}", "2026-03-11T07:00:00Z"],
      // 2026-03-10 19:30 local.
      [u.id, "serie.cortar", "{}", "2026-03-11T02:30:00Z"],
      // 2026-03-09 23:59 local: fuera del rango del día 10.
      [u.id, "serie.pausar", "{}", "2026-03-10T06:59:00Z"],
    ]);
    const del10 = await bitacora(`?desde=2026-03-10&hasta=2026-03-10&usuario=${u.id}`);
    expect(del10.entradas.map((e) => [e.accion, e.fecha, e.hora])).toEqual([
      ["serie.cortar", "2026-03-10", "19:30"],
      ["serie.editar", "2026-03-10", "23:59"],
    ]);
    const del11 = await bitacora(`?desde=2026-03-11&hasta=2026-03-11&usuario=${u.id}`);
    expect(del11.entradas.map((e) => [e.accion, e.creado_en, e.fecha, e.hora])).toEqual([
      ["serie.crear", "2026-03-11T07:00:00Z", "2026-03-11", "00:00"],
    ]);
  });

  it("detalle_ilegible_sale_como_objeto_vacio", async () => {
    const u = sembrarUsuario({ nombre: "Persona Ilegible" });
    sembrarFilas([
      [u.id, "serie.crear", "esto no es JSON", "2026-02-10T18:00:00Z"],
      [u.id, "serie.editar", null, "2026-02-10T18:00:00Z"],
      [u.id, "serie.cortar", '{"motivo":"ok"}', "2026-02-10T18:00:00Z"],
    ]);
    const p = await bitacora(`?desde=2026-02-10&hasta=2026-02-10&usuario=${u.id}`);
    expect(p.entradas.map((e) => [e.accion, e.detalle])).toEqual([
      ["serie.cortar", { motivo: "ok" }],
      ["serie.editar", {}],
      ["serie.crear", {}],
    ]);
  });

  it("las_entradas_traen_los_nombres_actuales_y_null_si_ya_no_existen", async () => {
    const equipo = sembrarEquipo("Equipo Soporte");
    const r = await como(c.admin, "POST", "/api/categorias", { equipo_id: equipo, nombre: "Redes", color: "azul" });
    expect(r.status).toBe(201);
    const id: number = (await r.json()).id;
    const de = async (accion: string) => {
      const p = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.admin.id}&grupo=categorias`);
      return p.entradas.find((e) => e.accion === accion && e.entidad_id === id);
    };

    expect((await de("categoria.crear"))?.nombres).toEqual({
      equipo: "Equipo Soporte", categoria: "Redes", cuenta: null, actividad: null, responsables: [],
    });

    // Renombrada: la entrada vieja muestra el nombre de ahora.
    const e = await como(c.admin, "PATCH", `/api/categorias/${id}`, { nombre: "Redes y voz" });
    expect(e.status).toBe(200);
    expect((await de("categoria.crear"))?.nombres.categoria).toBe("Redes y voz");
    expect((await de("categoria.editar"))?.nombres.categoria).toBe("Redes y voz");

    // Eliminada: sale null, pero el equipo sigue.
    const b = await como(c.admin, "DELETE", `/api/categorias/${id}`);
    expect(b.status).toBeLessThan(300);
    expect((await de("categoria.eliminar"))?.nombres).toEqual({
      equipo: "Equipo Soporte", categoria: null, cuenta: null, actividad: null, responsables: [],
    });
  });

  it("serie_crear_trae_la_actividad_y_los_responsables", async () => {
    const s = await crearSerie(c.jefe1, {
      titulo: "Revisar bodega", regla_tipo: "unica", fecha_inicio: "2026-11-10",
      a_cargo: { personas: [c.miembro1.id, c.jefe1.id] },
    });
    const p = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.jefe1.id}&grupo=actividades`);
    const entrada = p.entradas.find((x) => x.accion === "serie.crear" && x.entidad_id === s.id);
    // En el orden del detalle (por id).
    const esperados = [[c.jefe1.id, "Ana Jefa Uno"], [c.miembro1.id, "Beto Miembro Uno"]] as const;
    const enOrden = [...esperados].sort((a, b) => a[0] - b[0]).map(([, nombre]) => nombre);
    expect(entrada?.detalle).toMatchObject({ responsables: [c.jefe1.id, c.miembro1.id].sort((a, b) => a - b) });
    expect(entrada?.detalle).not.toHaveProperty("responsable_id");
    expect(entrada?.nombres).toEqual({
      equipo: null, categoria: null, cuenta: null, actividad: "Revisar bodega", responsables: enOrden,
    });

    // Del equipo entero: se nombra al equipo, sin personas.
    const deEquipo = await crearSerie(c.jefe1, {
      titulo: "Inventario", regla_tipo: "unica", fecha_inicio: "2026-11-10", a_cargo: { equipo: c.equipo1 },
    });
    const p2 = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.jefe1.id}&grupo=actividades`);
    const delEquipo = p2.entradas.find((x) => x.accion === "serie.crear" && x.entidad_id === deEquipo.id);
    expect(delEquipo?.nombres).toEqual({
      equipo: "Equipo uno", categoria: null, cuenta: null, actividad: "Inventario", responsables: [],
    });
  });

  it("una entrada vieja con responsable_id sigue nombrando la cuenta", async () => {
    const s = await crearSerie(c.jefe1, { titulo: "Entrada vieja", regla_tipo: "unica", fecha_inicio: "2026-11-10" });
    sql(`INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en)
         VALUES (${lit(c.jefe1.id)}, 'serie.crear', 'serie', ${lit(s.id)},
                 ${lit(`{"responsable_id":${c.miembro1.id},"fecha_inicio":"2026-11-10"}`)}, '2026-11-10T21:00:00Z')`);
    const p = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.jefe1.id}&grupo=actividades`);
    const entrada = p.entradas.find((x) => x.accion === "serie.crear" && x.creado_en === "2026-11-10T21:00:00Z");
    expect(entrada?.nombres).toEqual({
      equipo: null, categoria: null, cuenta: "Beto Miembro Uno", actividad: "Entrada vieja", responsables: [],
    });
  });

  it("ocurrencia_y_cuenta_afectada_dan_su_actividad_y_su_cuenta", async () => {
    const s = await crearSerie(c.jefe1, { titulo: "Cerrar caja", regla_tipo: "unica", fecha_inicio: "2026-11-10" });
    const r = await resolver(c.jefe1, s.id, "2026-11-10", { accion: "completar", version: 0 });
    expect(r.status, await r.clone().text()).toBeLessThan(300);
    const oc = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.jefe1.id}&grupo=ocurrencias`);
    expect(oc.entradas.find((x) => (x.detalle as { serie_id?: number }).serie_id === s.id)?.nombres.actividad).toBe("Cerrar caja");

    // `usuario.editar`: la cuenta es la afectada, no quien actúa (el equipo, el de su detalle).
    const u = sembrarUsuario({ nombre: "Persona Afectada" });
    sembrarFilas([[null, "usuario.editar", `{"equipo_id":${c.equipo1}}`, "2026-11-10T20:00:00Z"]]);
    sql(`UPDATE auditoria SET entidad_id = ${lit(u.id)}, usuario_id = ${lit(c.admin.id)} WHERE accion = 'usuario.editar' AND creado_en = '2026-11-10T20:00:00Z'`);
    const cu = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.admin.id}&grupo=cuentas`);
    expect(cu.entradas.find((x) => x.entidad_id === u.id)?.nombres).toEqual({
      equipo: "Equipo uno", categoria: null, cuenta: "Persona Afectada", actividad: null, responsables: [],
    });
  });

  it("grupo_cambios_excluye_sesiones_contrasenas_y_totp", async () => {
    const u = sembrarUsuario({ nombre: "Persona Cambios" });
    const t = "2026-06-05T18:00:00Z";
    sembrarFilas([
      [u.id, "sesion.inicio", "{}", t],
      [u.id, "sesion.fallo", "{}", t],
      [u.id, "contrasena.cambio", "{}", t],
      [u.id, "totp.activar", "{}", t],
      [u.id, "categoria.crear", "{}", t],
      [u.id, "serie.crear", "{}", t],
      [u.id, "usuario.editar", "{}", t],
      [u.id, "avisos.preferencias", "{}", t],
    ]);
    const p = await bitacora(`?desde=2026-06-05&hasta=2026-06-05&usuario=${u.id}&grupo=cambios`);
    expect(p.entradas.map((e) => e.accion).sort()).toEqual([
      "avisos.preferencias", "categoria.crear", "serie.crear", "usuario.editar",
    ]);
    // Cualquier acción de sesión que aparezca queda fuera, sin más.
    expect(p.entradas.some((e) => /^(sesion|contrasena|totp)\./.test(e.accion))).toBe(false);
  });

  it("jefe_recibe_403_con_el_grupo_cambios", async () => {
    const r = await como(c.jefe1, "GET", "/api/auditoria?desde=2026-11-10&hasta=2026-11-10&grupo=cambios");
    expect(r.status).toBe(403);
  });
});

describe("bitácora de las consultas", () => {
  const vistas = () =>
    sql(`SELECT detalle FROM auditoria WHERE usuario_id = ${lit(c.admin.id)} AND accion = 'auditoria.ver' ORDER BY id`).map((f) =>
      JSON.parse(String(f.detalle)),
    );

  it("consultar_la_bitacora_anota_solo_la_primera_pagina", async () => {
    const antes = vistas().length;
    await bitacora(`?desde=2026-07-01&hasta=2026-07-02&usuario=${c.admin.id}&grupo=sesiones`);
    await bitacora("?desde=2026-07-01&hasta=2026-07-02&antes=999999");
    const despues = vistas();
    expect(despues.length).toBe(antes + 1);
    expect(despues.at(-1)).toEqual({ desde: "2026-07-01", hasta: "2026-07-02", usuario_id: c.admin.id, grupo: "sesiones" });
  });

  it("un_jefe_rechazado_no_deja_entrada", async () => {
    const contar = () => Number(sql(`SELECT COUNT(*) AS n FROM auditoria WHERE usuario_id = ${lit(c.jefe1.id)} AND accion = 'auditoria.ver'`)[0].n);
    const antes = contar();
    const r = await como(c.jefe1, "GET", "/api/auditoria?desde=2026-11-10&hasta=2026-11-10");
    expect(r.status).toBe(403);
    expect(contar()).toBe(antes);
  });

  it("grupo_consultas_trae_exportaciones_y_lecturas_y_cambios_las_excluye_con_los_respaldos", async () => {
    const u = sembrarUsuario({ nombre: "Persona Consultas" });
    const t = "2026-06-12T18:00:00Z";
    sembrarFilas([
      [u.id, "reporte.exportar", "{}", t],
      [u.id, "auditoria.ver", "{}", t],
      [u.id, "respaldo.descargar", "{}", t],
      [u.id, "serie.crear", "{}", t],
    ]);
    const rango = `?desde=2026-06-12&hasta=2026-06-12&usuario=${u.id}`;
    expect((await bitacora(`${rango}&grupo=consultas`)).entradas.map((e) => e.accion).sort()).toEqual(["auditoria.ver", "reporte.exportar"]);
    expect((await bitacora(`${rango}&grupo=respaldo`)).entradas.map((e) => e.accion)).toEqual(["respaldo.descargar"]);
    expect((await bitacora(`${rango}&grupo=cambios`)).entradas.map((e) => e.accion)).toEqual(["serie.crear"]);
  });
});

describe("bitácora de los festivos", () => {
  it("una_entrada_por_festivo_y_el_grupo_festivos", async () => {
    const RUTA = "/api/administracion/festivos";
    const fechas = ["2027-07-06", "2027-07-07"];
    try {
      const alta = await como(c.admin, "POST", RUTA, {
        festivos: [{ fecha: fechas[0], nombre: "Uno" }, { fecha: fechas[1], nombre: "Dos" }],
      });
      expect(alta.status, await alta.clone().text()).toBe(201);
      // Un alta que se rechaza no deja entradas.
      expect((await como(c.admin, "POST", RUTA, { festivos: [{ fecha: fechas[0], nombre: "Otra" }] })).status)
        .toBe(422);
      expect((await como(c.admin, "PATCH", `${RUTA}/${fechas[0]}`, { nombre: "Primero" })).status).toBe(200);
      expect((await como(c.admin, "DELETE", `${RUTA}/${fechas[1]}`)).status).toBe(200);
      const p = await bitacora(`?desde=2026-11-10&hasta=2026-11-10&usuario=${c.admin.id}&grupo=festivos`);
      expect(p.entradas.map((e) => [e.accion, e.entidad, e.entidad_id, e.detalle]).reverse()).toEqual([
        ["festivo.agregar", "festivo", null, { fecha: fechas[0], nombre: "Uno" }],
        ["festivo.agregar", "festivo", null, { fecha: fechas[1], nombre: "Dos" }],
        ["festivo.renombrar", "festivo", null, { fecha: fechas[0], nombre: "Primero", antes: "Uno" }],
        ["festivo.quitar", "festivo", null, { fecha: fechas[1], nombre: "Dos" }],
      ]);
    } finally {
      sql(`DELETE FROM festivos WHERE fecha IN (${fechas.map(lit).join(", ")})`);
    }
  }, LENTA);
});
