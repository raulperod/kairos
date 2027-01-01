// Respaldo de la base (`GET` y `POST /api/respaldo`), su entrada en la bitácora y el recordatorio
// en Hoy. El archivo se carga en una base SQLite en memoria (`node:sqlite`) y se compara con la
// base de pruebas. Nunca se usa un respaldo real.
import { DatabaseSync } from "node:sqlite";
import { beforeAll, describe, expect, it } from "vitest";
import { lit, sql, sqlVarias } from "./bd";
import {
  CONTRASENA_PRUEBA,
  PASO_TOTP_MS,
  type SesionSembrada,
  activarTotp,
  codigoTotp,
  iniciarSesion,
  instante,
  pedir,
  sembrarEquipo,
  sembrarOcurrencia,
  sembrarSubtarea,
  sembrarUsuario,
} from "./semillas";
import { AHORA, como, crearSerie, errorDe, personas } from "./actividades";
import { sembrarConexion } from "./mcp";

const LENTA = 60_000;
const DIA_MS = 24 * 60 * 60 * 1000;
/** Tablas cuyas filas no entran en el respaldo. */
const TABLAS_SIN_FILAS = ["sesiones", "solicitudes_mcp", "limites_mcp", "avisos_enviados", "estado_avisos"];
const TEXTO_RARO = "O'Brien dijo: \"listo\"\nsegunda línea con acentos áéíóú ñ y emojis 🎯🚀";

/** Un administrador con TOTP activo y un contador propio de pasos para no repetir códigos. */
interface Admin extends SesionSembrada {
  nombre: string;
  secreto: string;
  paso: number;
}

async function admin(nombre = "Admin Respaldo"): Promise<Admin> {
  const u = sembrarUsuario({ rol: "admin", nombre });
  const cookie = await iniciarSesion(u.correo, undefined, undefined, AHORA);
  const { secreto } = await activarTotp(u.correo, cookie, AHORA);
  return { ...u, cookie, nombre, secreto, paso: 0 };
}

/** El instante del siguiente paso TOTP del admin: cada código vale una sola vez. */
function siguiente(a: Admin): number {
  a.paso += 1;
  return AHORA + a.paso * PASO_TOTP_MS;
}

function pedirRespaldo(a: Admin, cuerpo: unknown, ahora: number): Promise<Response> {
  return como(a, "POST", "/api/respaldo", cuerpo, ahora);
}

/** Baja el respaldo con la contraseña y el código vigente; exige 200. */
async function bajar(a: Admin): Promise<{ respuesta: Response; texto: string; ahora: number }> {
  const ahora = siguiente(a);
  const cuerpo = { contrasena: CONTRASENA_PRUEBA, codigo_totp: codigoTotp(a.secreto, ahora) };
  const respuesta = await pedirRespaldo(a, cuerpo, ahora);
  const texto = await respuesta.text();
  if (respuesta.status !== 200) throw new Error(`POST /api/respaldo: ${respuesta.status} ${texto}`);
  return { respuesta, texto, ahora };
}

/** Carga el respaldo en una base nueva, en una transacción y con las llaves foráneas activas. */
function restaurar(texto: string): DatabaseSync {
  const bd = new DatabaseSync(":memory:");
  bd.exec("BEGIN");
  bd.exec(texto);
  bd.exec("COMMIT");
  return bd;
}

/** Las tablas de Kairos en la base de pruebas, sin las internas de SQLite y de Cloudflare. */
function tablasDeLaBase(): string[] {
  return sql(`SELECT name FROM sqlite_master WHERE type = 'table'
              AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
              ORDER BY name`).map((f) => String(f.name));
}

function intentos(usuarioId: number): number {
  return Number(sql(`SELECT intentos_fallidos FROM usuarios WHERE id = ${lit(usuarioId)}`)[0].intentos_fallidos);
}

async function atrasoEnHoy(quien: SesionSembrada, ahora = AHORA): Promise<unknown> {
  const r = await como(quien, "GET", "/api/hoy", undefined, ahora);
  expect(r.status).toBe(200);
  const vista = (await r.json()) as Record<string, unknown>;
  expect(vista).toHaveProperty("respaldo_atrasado");
  return vista.respaldo_atrasado;
}

let principal: Admin;
let sinTotp: SesionSembrada;
let jefe: SesionSembrada;
let miembro: SesionSembrada;
// Todas las sesiones se abren aquí, antes de cualquier descarga, y un solo admin hace todas las
// descargas: en `wrangler dev`, alternar muchas comprobaciones de contraseña (Argon2) de rutas
// distintas llega a tumbar el runtime local. Pasa igual sin el respaldo: una docena de inicios
// de sesión con TOTP seguidos de otros sin él.
beforeAll(async () => {
  const equipo = sembrarEquipo("Equipo del respaldo");
  principal = await admin("Raúl Respaldo");
  const u = sembrarUsuario({ rol: "admin", nombre: "Admin Sin TOTP" });
  sinTotp = { ...u, cookie: await iniciarSesion(u.correo, undefined, undefined, AHORA) };
  [jefe, miembro] = await personas([
    { rol: "jefe", nombre: "Jefa Respaldo", equipoId: equipo },
    { rol: "miembro", nombre: "Miembro Respaldo", equipoId: equipo },
  ]);
}, LENTA);

describe("recordatorio en Hoy", () => {
  it("nunca, vencido con una de hace 31 días y null después de bajar uno; jefe y miembro, null", async () => {
    // Parte sin descargas, aunque la base ya traiga algunas de otra corrida.
    sql("DELETE FROM auditoria WHERE accion = 'respaldo.descargar'");
    expect(await atrasoEnHoy(principal)).toBe("nunca");
    expect(await atrasoEnHoy(jefe)).toBeNull();
    expect(await atrasoEnHoy(miembro)).toBeNull();

    sql(`INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en)
         VALUES (${lit(principal.id)}, 'respaldo.descargar', 'respaldo', NULL, '{"bytes":1,"filas":1}',
                 ${lit(instante(AHORA - 31 * DIA_MS))})`);
    expect(await atrasoEnHoy(principal)).toBe("vencido");
    expect(await atrasoEnHoy(jefe)).toBeNull();

    const { ahora } = await bajar(principal);
    expect(await atrasoEnHoy(principal, ahora)).toBeNull();
    expect(await atrasoEnHoy(miembro, ahora)).toBeNull();
  }, LENTA);
});

describe("POST /api/respaldo", () => {
  it("ida y vuelta: cada tabla con sus filas y el texto con comillas idéntico", async () => {
    const serie = await crearSerie(jefe, {
      titulo: "Serie del respaldo", regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: "2026-11-02",
    });
    sql(`UPDATE series SET descripcion = ${lit(TEXTO_RARO)} WHERE id = ${lit(serie.id)}`);
    sembrarSubtarea(serie.id, "Subtarea del respaldo", 1);
    sembrarOcurrencia({ serieId: serie.id, fechaOriginal: "2026-11-03", estado: "omitida", motivo: "Sin luz" });
    // `motivo_rechazo` va en NULL a propósito: tiene que volver como NULL, no como texto.
    const [ausencia] = sql(`INSERT INTO ausencias (usuario_id, desde, hasta, estado, nota, motivo_rechazo, creada_por,
                                                   creada_en, actualizada_en)
         VALUES (${lit(jefe.id)}, '2026-12-01', '2026-12-03', 'aprobada', ${lit(TEXTO_RARO)}, NULL, ${lit(principal.id)},
                 '2026-11-10T12:00:00Z', '2026-11-10T12:00:00Z') RETURNING id`);

    const festivo = { fecha: "2028-05-01", nombre: "Festivo del respaldo", agregado_el: "2026-11-10",
      agregado_por: principal.id };
    sql(`INSERT INTO festivos (fecha, nombre, agregado_el, agregado_por)
         VALUES (${lit(festivo.fecha)}, ${lit(festivo.nombre)}, ${lit(festivo.agregado_el)}, ${lit(festivo.agregado_por)})`);

    const conexion = sembrarConexion(jefe.id);

    // La base se comparte: un festivo que quede cambiaría las fechas de otras pruebas.
    try {
      const { texto } = await bajar(principal);
      const restaurada = restaurar(texto);
      const tablas = tablasDeLaBase();
      const cuentas = sqlVarias(tablas.map((t) => `SELECT count(*) AS n FROM "${t}"`).join(";\n"))
        .map((filas) => Number(filas[0].n));
      // La lista sale de `sqlite_master`: una tabla nueva de una migración futura entra sola.
      const restauradas = (restaurada
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence' ORDER BY name`)
        .all() as { name: string }[]).map((f) => f.name);
      expect(restauradas).toEqual(tablas);
      tablas.forEach((tabla, i) => {
        if (TABLAS_SIN_FILAS.includes(tabla)) return;
        const n = (restaurada.prepare(`SELECT count(*) AS n FROM "${tabla}"`).get() as { n: number }).n;
        // La entrada de la bitácora de esta descarga se escribe después de leer la base.
        const esperado = tabla === "auditoria" ? cuentas[i] - 1 : cuentas[i];
        expect(n, tabla).toBe(esperado);
      });

      const descripcion = restaurada.prepare("SELECT descripcion FROM series WHERE id = ?").get(serie.id) as
        { descripcion: string };
      expect(descripcion.descripcion).toBe(TEXTO_RARO);
      expect(sql(`SELECT descripcion FROM series WHERE id = ${lit(serie.id)}`)[0].descripcion).toBe(TEXTO_RARO);
      const nota = restaurada.prepare("SELECT nota FROM ausencias WHERE usuario_id = ?").get(jefe.id) as
        { nota: string };
      expect(nota.nota).toBe(TEXTO_RARO);
      const nulo = restaurada
        .prepare("SELECT motivo_rechazo, typeof(motivo_rechazo) AS tipo FROM ausencias WHERE id = ?")
        .get(Number(ausencia.id)) as { motivo_rechazo: unknown; tipo: string };
      expect(nulo).toEqual({ motivo_rechazo: null, tipo: "null" });
      // Los enteros llegan como enteros, no como `12.0`.
      const fila = restaurada.prepare("SELECT id, typeof(id) AS tipo FROM series WHERE id = ?").get(serie.id) as
        { id: number; tipo: string };
      expect(fila.id === serie.id).toBe(true);
      expect(fila.tipo).toBe("integer");
      expect({ ...restaurada.prepare("SELECT * FROM festivos WHERE fecha = ?").get(festivo.fecha) }).toEqual(festivo);
      // Las apps de IA no vuelven conectadas en la base nueva; en la de siempre siguen igual.
      const revocada = "SELECT revocada_en FROM conexiones_mcp WHERE id = ";
      expect(restaurada.prepare(`${revocada}?`).get(conexion)).not.toMatchObject({ revocada_en: null });
      expect(sql(revocada + lit(conexion))).toEqual([{ revocada_en: null }]);
      restaurada.close();
    } finally {
      sql(`DELETE FROM festivos WHERE fecha = ${lit(festivo.fecha)}`);
    }
  }, LENTA);

  it("las tablas que caducan llegan vacías", async () => {
    expect(Number(sql("SELECT count(*) AS n FROM sesiones")[0].n)).toBeGreaterThan(0);
    // Con una fila, se prueba que la tabla se queda fuera y no que ya venía vacía.
    sql(`INSERT OR REPLACE INTO estado_avisos (fecha, ultima_pasada_en)
         VALUES ('2026-11-17', '2026-11-17T12:00:00Z')`);
    const { texto } = await bajar(principal);
    const restaurada = restaurar(texto);
    for (const tabla of TABLAS_SIN_FILAS) {
      const n = (restaurada.prepare(`SELECT count(*) AS n FROM "${tabla}"`).get() as { n: number }).n;
      expect(n, tabla).toBe(0);
      expect(texto).not.toContain(`INSERT INTO "${tabla}"`);
    }
    restaurada.close();
  }, LENTA);

  it("conserva d1_migrations y sqlite_sequence", async () => {
    // Un contador por encima del mayor id: se crea y se borra la última categoría.
    const [creada] = sql(`INSERT INTO categorias (equipo_id, nombre, color)
                          SELECT id, 'Categoría que se borra', '#336699' FROM equipos LIMIT 1 RETURNING id`);
    sql(`DELETE FROM categorias WHERE id = ${lit(Number(creada.id))}`);
    const { texto } = await bajar(principal);
    const restaurada = restaurar(texto);

    const [ultima] = sql("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1");
    const restaurada1 = restaurada.prepare("SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1").get() as
      { name: string };
    expect(restaurada1.name).toBe(ultima.name);
    expect(texto).toContain(`-- Última migración: ${String(ultima.name)}\n`);

    const [contador] = sql(`SELECT seq, (SELECT max(id) FROM categorias) AS mayor FROM sqlite_sequence
                            WHERE name = 'categorias'`);
    expect(Number(contador.seq)).toBeGreaterThan(Number(contador.mayor ?? 0));
    const copia = restaurada.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'categorias'").all() as
      { seq: number }[];
    expect(copia).toEqual([{ seq: Number(contador.seq) }]);
    // Ningún contador quedó como decimal, y hay uno por tabla con AUTOINCREMENT.
    const tipos = restaurada.prepare("SELECT DISTINCT typeof(seq) AS t FROM sqlite_sequence").all();
    expect(tipos).toEqual([{ t: "integer" }]);
    const vivos = sql("SELECT name, seq FROM sqlite_sequence ORDER BY name");
    const restaurados = restaurada.prepare("SELECT name, seq FROM sqlite_sequence ORDER BY name").all();
    expect(restaurados.map((f) => ({ ...f }))).toEqual(vivos);
    restaurada.close();
  }, LENTA);

  it("un jefe y un miembro reciben 403; sin sesión, 401", async () => {
    const cuerpo = { contrasena: CONTRASENA_PRUEBA };
    for (const quien of [jefe, miembro]) {
      for (const metodo of ["GET", "POST"]) {
        const r = await como(quien, metodo, "/api/respaldo", metodo === "POST" ? cuerpo : undefined);
        expect(r.status, `${metodo} ${quien.correo}`).toBe(403);
        expect((await errorDe(r)).codigo).toBe("sin_permiso");
      }
    }
    for (const metodo of ["GET", "POST"]) {
      const r = await pedir(metodo, "/api/respaldo", {
        correo: miembro.correo, cuerpo: metodo === "POST" ? cuerpo : undefined, ahora: AHORA,
      });
      expect(r.status, metodo).toBe(401);
      expect((await errorDe(r)).codigo).toBe("no_autenticado");
    }
    // El jefe no cuenta intentos: ni siquiera se comprueba su contraseña.
    expect(intentos(jefe.id)).toBe(0);
  }, LENTA);

  it("contraseña incorrecta da 422 en contrasena y cuenta para el bloqueo", async () => {
    const a = principal;
    // Relativo: si una prueba anterior se cortó, el contador puede no venir en cero.
    const antes = intentos(a.id);
    const ahora = siguiente(a);
    const r = await pedirRespaldo(a, { contrasena: "no es la contraseña", codigo_totp: codigoTotp(a.secreto, ahora) }, ahora);
    expect(r.status).toBe(422);
    expect(r.headers.get("content-disposition")).toBeNull();
    expect(await errorDe(r)).toMatchObject({ campo: "contrasena", mensaje: "La contraseña no es correcta" });
    expect(intentos(a.id)).toBe(antes + 1);
    const [fallo] = sql(`SELECT detalle FROM auditoria WHERE usuario_id = ${lit(a.id)} AND accion = 'sesion.fallo'
                         ORDER BY id DESC LIMIT 1`);
    expect(JSON.parse(String(fallo.detalle))).toEqual({ motivo: "contrasena_respaldo" });
    // Si pasa, el contador vuelve a cero.
    await bajar(a);
    expect(intentos(a.id)).toBe(0);
  }, LENTA);

  it("con TOTP el código vacío da 422 sin contar como intento; el incorrecto sí cuenta", async () => {
    const a = principal;
    const antes = intentos(a.id);
    for (const cuerpo of [{ contrasena: CONTRASENA_PRUEBA }, { contrasena: CONTRASENA_PRUEBA, codigo_totp: "  " }]) {
      const r = await pedirRespaldo(a, cuerpo, siguiente(a));
      expect(r.status, JSON.stringify(cuerpo)).toBe(422);
      expect(await errorDe(r)).toMatchObject({ campo: "codigo_totp", mensaje: "Ingresa tu código de verificación" });
    }
    expect(intentos(a.id)).toBe(antes);

    const ahora = siguiente(a);
    const bueno = codigoTotp(a.secreto, ahora);
    const malo = bueno === "000000" ? "111111" : "000000";
    const r = await pedirRespaldo(a, { contrasena: CONTRASENA_PRUEBA, codigo_totp: malo }, ahora);
    expect(r.status).toBe(422);
    expect(await errorDe(r)).toMatchObject({ campo: "codigo_totp", mensaje: "El código no es correcto" });
    expect(intentos(a.id)).toBe(antes + 1);
    const [fallo] = sql(`SELECT detalle FROM auditoria WHERE usuario_id = ${lit(a.id)} AND accion = 'sesion.fallo'
                         ORDER BY id DESC LIMIT 1`);
    expect(JSON.parse(String(fallo.detalle))).toEqual({ motivo: "codigo_respaldo" });
    await bajar(a);
    expect(intentos(a.id)).toBe(0);
  }, LENTA);

  it("admin sin TOTP: en las pruebas el TOTP es obligatorio para admin y queda restringido (403)", async () => {
    // Que sin TOTP baste la contraseña (y se ignore `codigo_totp`) lo prueba Rust:
    // `respaldo::pruebas::admin_sin_totp_solo_da_contrasena`.
    const r = await como(sinTotp, "POST", "/api/respaldo", { contrasena: CONTRASENA_PRUEBA });
    expect(r.status).toBe(403);
    expect(intentos(sinTotp.id)).toBe(0);
  }, LENTA);

  it("la descarga queda en la bitácora con bytes y filas, sin contenido", async () => {
    const a = principal;
    const { respuesta, texto } = await bajar(a);
    const bytes = Number(respuesta.headers.get("x-respaldo-bytes"));
    const filas = Number(respuesta.headers.get("x-respaldo-filas"));
    expect(bytes).toBe(Buffer.byteLength(texto, "utf8"));
    expect(filas).toBe((texto.match(/^INSERT INTO "(?!sqlite_sequence")/gm) ?? []).length);
    expect(filas).toBeGreaterThan(0);

    const [entrada] = sql(`SELECT usuario_id, entidad, entidad_id, detalle FROM auditoria
                           WHERE accion = 'respaldo.descargar' ORDER BY id DESC LIMIT 1`);
    expect(entrada).toMatchObject({ usuario_id: a.id, entidad: "respaldo", entidad_id: null });
    expect(JSON.parse(String(entrada.detalle))).toEqual({ bytes, filas });

    const ultimo = await como(a, "GET", "/api/respaldo");
    expect(ultimo.status).toBe(200);
    expect(await ultimo.json()).toEqual({ ultimo: { fecha: "2026-11-10", por_nombre: "Raúl Respaldo" } });

    const r = await como(a, "GET", "/api/auditoria?desde=2026-11-10&hasta=2026-11-10&grupo=respaldo");
    expect(r.status).toBe(200);
    const pagina = (await r.json()) as { entradas: { accion: string; usuario_id: number }[] };
    expect(pagina.entradas.length).toBeGreaterThan(0);
    expect(pagina.entradas.every((e) => e.accion === "respaldo.descargar")).toBe(true);
    expect(pagina.entradas[0].usuario_id).toBe(a.id);
  }, LENTA);

  it("cabeceras del archivo", async () => {
    const { respuesta, texto } = await bajar(principal);
    expect(respuesta.headers.get("content-type")).toBe("application/sql; charset=utf-8");
    expect(respuesta.headers.get("content-disposition")).toBe('attachment; filename="kairos-respaldo-2026-11-10.sql"');
    expect(respuesta.headers.get("cache-control")).toBe("no-store");
    expect(texto.startsWith("-- Respaldo de Kairos\n")).toBe(true);
    expect(texto).toContain("\nPRAGMA defer_foreign_keys=TRUE;\n");
    expect(texto).not.toContain("BEGIN TRANSACTION");
  }, LENTA);
});

describe("cuenta bloqueada", () => {
  // Va al final: bloquea al admin de las descargas y al terminar lo desbloquea.
  it("con la cuenta bloqueada da 423, también con el código vacío y con los datos correctos", async () => {
    const a = principal;
    sql(`UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ${lit(a.id)}`);
    try {
      // Más de 256 caracteres cuenta como incorrecta sin llegar a Argon2.
      const mala = "x".repeat(300);
      const ahora = siguiente(a);
      for (let i = 1; i <= 5; i++) {
        const r = await pedirRespaldo(a, { contrasena: mala, codigo_totp: "000000" }, ahora + i);
        expect(r.status, `intento ${i}`).toBe(422);
      }
      const [fila] = sql(`SELECT bloqueado_hasta FROM usuarios WHERE id = ${lit(a.id)}`);
      expect(fila.bloqueado_hasta).not.toBeNull();

      for (const cuerpo of [{ contrasena: CONTRASENA_PRUEBA }, { contrasena: CONTRASENA_PRUEBA, codigo_totp: " " }]) {
        const r = await pedirRespaldo(a, cuerpo, ahora + 10);
        expect(r.status, JSON.stringify(cuerpo)).toBe(423);
        expect(await errorDe(r)).toMatchObject({ codigo: "bloqueado", mensaje: "La cuenta está bloqueada temporalmente" });
      }

      const despues = siguiente(a);
      const correcto = { contrasena: CONTRASENA_PRUEBA, codigo_totp: codigoTotp(a.secreto, despues) };
      const r = await pedirRespaldo(a, correcto, despues);
      expect(r.status).toBe(423);
      expect(r.headers.get("content-disposition")).toBeNull();
      expect((await errorDe(r)).codigo).toBe("bloqueado");
      // Durante el bloqueo nada cuenta ni lo prolonga.
      expect(sql(`SELECT bloqueado_hasta FROM usuarios WHERE id = ${lit(a.id)}`)[0]).toEqual(fila);
    } finally {
      sql(`UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ${lit(a.id)}`);
    }
  }, LENTA);
});
