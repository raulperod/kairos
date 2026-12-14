// API de categorías por equipo (Tarea 8 de la fase 2). "Hoy" es el martes 2026-11-10.
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql } from "./bd";
import { type SesionSembrada, sembrarCategoria, sembrarEquipo } from "./semillas";
import { type Cuadrilla, como, crearSerie, cuadrilla, errorDe, hoyDe, personas } from "./actividades";

const LENTA = 60_000;

interface CategoriaJson { id: number; equipo_id: number; nombre: string; color: string }

let c: Cuadrilla;
beforeAll(async () => {
  c = await cuadrilla();
}, LENTA);

async function listar(quien: SesionSembrada, consulta = ""): Promise<CategoriaJson[]> {
  const r = await como(quien, "GET", `/api/categorias${consulta}`);
  expect(r.status, consulta).toBe(200);
  return r.json();
}

async function crear(quien: SesionSembrada, cuerpo: Record<string, unknown>): Promise<CategoriaJson> {
  const r = await como(quien, "POST", "/api/categorias", cuerpo);
  if (r.status !== 201) throw new Error(`POST /api/categorias: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Estado y error (código y campo) de una respuesta que no es de éxito. */
async function falla(r: Response): Promise<[number, string, string | undefined]> {
  const e = await errorDe(r);
  return [r.status, e.codigo, e.campo];
}

function auditoriaDe(id: number): Array<{ accion: string; usuario_id: number; detalle: unknown }> {
  return sql(
    `SELECT accion, usuario_id, detalle FROM auditoria
     WHERE entidad = 'categoria' AND entidad_id = ${lit(id)} ORDER BY id`,
  ).map((f) => ({ accion: String(f.accion), usuario_id: Number(f.usuario_id), detalle: JSON.parse(String(f.detalle)) }));
}

describe("GET /api/categorias", () => {
  it("el miembro lista las de su equipo, por nombre, sin las de otro", async () => {
    const equipo = sembrarEquipo("Equipo de lectura");
    const [miembro] = await personas([{ nombre: "Lectora", equipoId: equipo }]);
    const b = sembrarCategoria(equipo, "bodega", "azul");
    const a = sembrarCategoria(equipo, "Agenda", "verde");
    sembrarCategoria(c.equipo2, "Ajena", "rosa");
    expect(await listar(miembro)).toEqual([
      { id: a, equipo_id: equipo, nombre: "Agenda", color: "verde" },
      { id: b, equipo_id: equipo, nombre: "bodega", color: "azul" },
    ]);
  });

  it("el jefe y el miembro no ven las de otro equipo (404); ?equipo= inválido es 422", async () => {
    const ajena = sembrarCategoria(c.equipo2, "Solo del dos", "ocre");
    for (const quien of [c.jefe1, c.miembro1]) {
      const r = await como(quien, "GET", `/api/categorias?equipo=${c.equipo2}`);
      expect(await falla(r)).toEqual([404, "no_encontrado", undefined]);
    }
    expect((await listar(c.jefe2, `?equipo=${c.equipo2}`)).map((x) => x.id)).toContain(ajena);
    for (const malo of ["abc", "0", "-3", ""]) {
      const r = await como(c.admin, "GET", `/api/categorias?equipo=${malo}`);
      expect(await falla(r), malo).toEqual([422, "validacion", "equipo"]);
    }
  });

  it("el administrador sin parámetro recibe todas, por nombre; con ?equipo= solo las de ese equipo", async () => {
    sembrarCategoria(c.equipo1, "Zeta todas", "grafito");
    sembrarCategoria(c.equipo2, "Alfa todas", "petroleo");
    const todas = await listar(c.admin);
    const esperadas = sql("SELECT id FROM categorias ORDER BY nombre COLLATE NOCASE, id").map((f) => Number(f.id));
    expect(todas.map((x) => x.id)).toEqual(esperadas);
    const delUno = await listar(c.admin, `?equipo=${c.equipo1}`);
    expect(delUno.length).toBeGreaterThan(0);
    expect(delUno.every((x) => x.equipo_id === c.equipo1)).toBe(true);
  });
});

describe("POST /api/categorias", () => {
  it("el miembro recibe 403", async () => {
    const r = await como(c.miembro1, "POST", "/api/categorias", { nombre: "No puede", color: "azul" });
    expect(await falla(r)).toEqual([403, "sin_permiso", undefined]);
  });

  it("el jefe crea en su equipo (201) y deja auditoría con el equipo", async () => {
    const r = await como(c.jefe1, "POST", "/api/categorias", { nombre: "  Finanzas  ", color: "azul" });
    expect(r.status).toBe(201);
    const creada: CategoriaJson = await r.json();
    expect(creada).toEqual({ id: creada.id, equipo_id: c.equipo1, nombre: "Finanzas", color: "azul" });
    expect(auditoriaDe(creada.id)).toEqual([
      { accion: "categoria.crear", usuario_id: c.jefe1.id, detalle: { equipo_id: c.equipo1 } },
    ]);
    // Con su propio equipo indicado también funciona.
    const otra = await crear(c.jefe1, { nombre: "Compras", color: "ocre", equipo_id: c.equipo1 });
    expect(otra.equipo_id).toBe(c.equipo1);
  });

  it("el jefe con equipo_id ajeno recibe 403", async () => {
    const r = await como(c.jefe1, "POST", "/api/categorias", { nombre: "Ajeno", color: "azul", equipo_id: c.equipo2 });
    expect(await falla(r)).toEqual([403, "sin_permiso", undefined]);
  });

  it("el administrador sin equipo debe indicarlo (422 en equipo_id); con uno que no existe, 422; con uno real, 201", async () => {
    const sin = await como(c.admin, "POST", "/api/categorias", { nombre: "Sin equipo", color: "azul" });
    expect(await falla(sin)).toEqual([422, "validacion", "equipo_id"]);
    const noExiste = await como(c.admin, "POST", "/api/categorias", { nombre: "Fantasma", color: "azul", equipo_id: 999999 });
    expect(await falla(noExiste)).toEqual([422, "validacion", "equipo_id"]);
    const creada = await crear(c.admin, { nombre: "Del administrador", color: "rosa", equipo_id: c.equipo2 });
    expect(creada.equipo_id).toBe(c.equipo2);
    expect(auditoriaDe(creada.id)[0]).toMatchObject({ accion: "categoria.crear", usuario_id: c.admin.id });
  });

  it("nombre repetido con otra capitalización → 422 en nombre; en otro equipo sí se puede", async () => {
    await crear(c.jefe1, { nombre: "Mañana única", color: "azul" });
    const r = await como(c.jefe1, "POST", "/api/categorias", { nombre: "MAÑANA ÚNICA", color: "verde" });
    expect(await falla(r)).toEqual([422, "validacion", "nombre"]);
    const enOtro = await como(c.jefe2, "POST", "/api/categorias", { nombre: "Mañana única", color: "verde" });
    expect(enOtro.status).toBe(201);
  });

  it("color inválido, la categoría 31 y cuerpo inválido → 422", async () => {
    const color = await como(c.jefe1, "POST", "/api/categorias", { nombre: "Color malo", color: "rojo" });
    expect(await falla(color)).toEqual([422, "validacion", "color"]);
    const largo = await como(c.jefe1, "POST", "/api/categorias", { nombre: "a".repeat(41), color: "azul" });
    expect(await falla(largo)).toEqual([422, "validacion", "nombre"]);

    const equipo = sembrarEquipo("Equipo lleno");
    const [jefe] = await personas([{ rol: "jefe", nombre: "Jefa del lleno", equipoId: equipo }]);
    for (let i = 1; i <= 30; i++) sembrarCategoria(equipo, `Categoría ${i}`, "azul");
    const r31 = await como(jefe, "POST", "/api/categorias", { nombre: "Categoría 31", color: "azul" });
    expect(await falla(r31)).toEqual([422, "validacion", "nombre"]);
    expect(Number(sql(`SELECT count(*) AS n FROM categorias WHERE equipo_id = ${lit(equipo)}`)[0].n)).toBe(30);
  }, LENTA);
});

describe("PATCH /api/categorias/:id", () => {
  it("el jefe edita nombre y color de la suya (200) y queda auditado", async () => {
    const id = sembrarCategoria(c.equipo1, "Para editar", "azul");
    const r = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, { nombre: "Editada", color: "verde" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id, equipo_id: c.equipo1, nombre: "Editada", color: "verde" });
    const solo = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, { color: "rosa" });
    expect(await solo.json()).toEqual({ id, equipo_id: c.equipo1, nombre: "Editada", color: "rosa" });
    expect(auditoriaDe(id)).toEqual([
      { accion: "categoria.editar", usuario_id: c.jefe1.id, detalle: { equipo_id: c.equipo1 } },
      { accion: "categoria.editar", usuario_id: c.jefe1.id, detalle: { equipo_id: c.equipo1 } },
    ]);
  });

  it("cambiar solo las mayúsculas de su propio nombre se permite; el de otra categoría no", async () => {
    const id = sembrarCategoria(c.equipo1, "propia", "azul");
    sembrarCategoria(c.equipo1, "Hermana", "azul");
    const mayus = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, { nombre: "PROPIA" });
    expect(mayus.status).toBe(200);
    expect((await mayus.json()).nombre).toBe("PROPIA");
    const choca = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, { nombre: "hermana" });
    expect(await falla(choca)).toEqual([422, "validacion", "nombre"]);
  });

  it("el miembro que la ve recibe 403; el jefe de otro equipo y un id inexistente o inválido, 404", async () => {
    const id = sembrarCategoria(c.equipo1, "Protegida", "azul");
    const miembro = await como(c.miembro1, "PATCH", `/api/categorias/${id}`, { color: "rosa" });
    expect(await falla(miembro)).toEqual([403, "sin_permiso", undefined]);
    for (const ruta of [`${id}`, "999999", "abc"]) {
      const quien = ruta === `${id}` ? c.jefe2 : c.jefe1;
      const r = await como(quien, "PATCH", `/api/categorias/${ruta}`, { color: "rosa" });
      expect(await falla(r), ruta).toEqual([404, "no_encontrado", undefined]);
    }
    expect(sql(`SELECT color FROM categorias WHERE id = ${lit(id)}`)[0].color).toBe("azul");
  });

  it("cuerpo vacío o color inválido → 422", async () => {
    const id = sembrarCategoria(c.equipo1, "Validar edición", "azul");
    const vacio = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, {});
    expect(await falla(vacio)).toEqual([422, "validacion", undefined]);
    const color = await como(c.jefe1, "PATCH", `/api/categorias/${id}`, { color: "rojo" });
    expect(await falla(color)).toEqual([422, "validacion", "color"]);
  });
});

describe("DELETE /api/categorias/:id", () => {
  it("borra, deja la serie con categoria null en Hoy y audita", async () => {
    const id = sembrarCategoria(c.equipo1, "Se va", "azul");
    const serie = await crearSerie(c.miembro1, { titulo: "Con categoría", regla_tipo: "unica", fecha_inicio: "2026-11-10" });
    sql(`UPDATE series SET categoria_id = ${lit(id)} WHERE id = ${lit(serie.id)}`);
    const antes = (await hoyDe(c.miembro1)).del_dia.find((i) => i.serie_id === serie.id);
    expect(antes?.categoria).toEqual({ id, nombre: "Se va", color: "azul" });

    const r = await como(c.jefe1, "DELETE", `/api/categorias/${id}`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(sql(`SELECT count(*) AS n FROM categorias WHERE id = ${lit(id)}`)[0].n).toBe(0);
    const despues = (await hoyDe(c.miembro1)).del_dia.find((i) => i.serie_id === serie.id);
    expect(despues?.categoria).toBeNull();
    expect(auditoriaDe(id)).toEqual([
      { accion: "categoria.eliminar", usuario_id: c.jefe1.id, detalle: { equipo_id: c.equipo1 } },
    ]);
  });

  it("el miembro 403; el jefe de otro equipo, un id inexistente y borrar dos veces, 404", async () => {
    const id = sembrarCategoria(c.equipo1, "Intocable", "azul");
    const miembro = await como(c.miembro1, "DELETE", `/api/categorias/${id}`);
    expect(await falla(miembro)).toEqual([403, "sin_permiso", undefined]);
    const ajeno = await como(c.jefe2, "DELETE", `/api/categorias/${id}`);
    expect(await falla(ajeno)).toEqual([404, "no_encontrado", undefined]);
    expect(Number(sql(`SELECT count(*) AS n FROM categorias WHERE id = ${lit(id)}`)[0].n)).toBe(1);
    expect(auditoriaDe(id)).toEqual([]);

    const primera = await como(c.admin, "DELETE", `/api/categorias/${id}`);
    expect(primera.status).toBe(200);
    const segunda = await como(c.admin, "DELETE", `/api/categorias/${id}`);
    expect(await falla(segunda)).toEqual([404, "no_encontrado", undefined]);
    expect(auditoriaDe(id)).toHaveLength(1);
  });
});
