// Recorrido de la conexión de una IA por el MCP, del lado de Kairos: la pantalla de consentimiento
// y "Apps conectadas" en Mi cuenta. La solicitud la deja sembrada esta prueba por SQL, como la
// dejaría `kairos-mcp` (que aquí no corre): su redirección final apunta a `URL_MCP_E2E`, una
// dirección local que responde la propia prueba, así que el navegador nunca sale a internet.
//
// La miembro abre `/conectar?solicitud=…` sin sesión, entra (contraseña y código) y vuelve a la
// pantalla; ve la app y su redirección completa, marca «Solo lectura», escribe el código y acepta:
// el navegador va a `…/autorizar/fin`. En Mi cuenta aparece la app con «Solo lectura»; la revoca y
// desaparece (y en la base queda revocada). La cuenta la deja lista `preparacion.ts`.
//
// Después, con otra conexión (sembrada con escritura), la prueba llama a la API como lo haría
// `kairos-mcp` (mismas cabeceras internas): crea un pendiente, lo pospone a mañana y lo comenta, y
// la miembro lo ve así en la app.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { MCP_INTERNO_PRUEBA } from "../pruebas-api/base";
import { codigoTotpNuevo, contextoDe, entrarConTotp, type Hallazgos, hoyDelEquipo, patronDeFechaLarga, sumarDias, vigilar } from "./ayudas";
import { BASE, type CuentasMcp, DIRECTORIO_DATOS, RAIZ, URL_MCP_E2E, VARIABLE_CUENTAS_MCP } from "./preparacion";

const CLI = join(RAIZ, "node_modules", "wrangler", "bin", "wrangler.js");
const REDIRECCION = "https://claude.ai/api/mcp/auth_callback";

// Los hallazgos se afirman al terminar la prueba, también si falló antes del final.
const hallazgos: Hallazgos = [];
test.afterEach(() => {
  expect(hallazgos, "errores de consola, excepciones, respuestas inesperadas o peticiones fallidas durante el recorrido").toEqual([]);
});

/** Literal SQL de un texto. */
const lit = (texto: string) => `'${texto.replaceAll("'", "''")}'`;

/** Consulta la base del recorrido (la misma que usa `wrangler dev`). */
function sql(consulta: string): Record<string, unknown>[] {
  const r = spawnSync(process.execPath, [CLI, "d1", "execute", "kairos", "--local", "--persist-to", DIRECTORIO_DATOS, "--command", consulta, "--json"], {
    cwd: RAIZ,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
  });
  if (r.status !== 0) throw new Error(`Falló la consulta SQL: ${consulta}\n${r.stdout}\n${r.stderr}`);
  return (JSON.parse(r.stdout) as { results?: Record<string, unknown>[] }[]).flatMap((x) => x.results ?? []);
}

/** "2026-12-13T19:10:00Z" (el formato de los instantes de la base). */
const instante = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");

/** Una solicitud pendiente de "Claude" con lectura y escritura, que vence en 10 minutos. */
function sembrarSolicitud(): { id: string; clienteId: string } {
  const id = randomUUID();
  const clienteId = `cliente-e2e-${randomUUID()}`;
  const ahora = Date.now();
  sql(
    `INSERT INTO solicitudes_mcp (id, cliente_id, cliente_nombre, redirect_uri, scopes_pedidos, peticion, creada_en, expira_en)
     VALUES (${lit(id)}, ${lit(clienteId)}, 'Claude', ${lit(REDIRECCION)}, 'pendientes:leer pendientes:escribir', '{}',
             ${lit(instante(ahora))}, ${lit(instante(ahora + 10 * 60_000))})`,
  );
  return { id, clienteId };
}

test("conectar una IA con solo lectura, verla en Mi cuenta y revocarla", async ({ browser }) => {
  const { miembro } = JSON.parse(process.env[VARIABLE_CUENTAS_MCP] ?? "{}") as CuentasMcp;
  const { id, clienteId } = sembrarSolicitud();
  const contexto = await contextoDe(browser, miembro.correo);
  const pagina = await contexto.newPage();
  vigilar(pagina, miembro.nombre, hallazgos);
  // El final de la autorización (en `kairos-mcp`): aquí lo responde la prueba.
  await pagina.route(`${URL_MCP_E2E}/**`, (ruta) =>
    ruta.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>Fin</title><p>Autorización recibida</p>" }),
  );

  await test.step("sin sesión, /conectar pide entrar y vuelve a la solicitud", async () => {
    await pagina.goto(`/conectar?solicitud=${id}`);
    await expect(pagina.getByRole("button", { name: "Entrar" })).toBeVisible();
    await pagina.getByLabel("Correo").fill(miembro.correo);
    await pagina.getByLabel("Contraseña", { exact: true }).fill(miembro.contrasena);
    await pagina.getByRole("button", { name: "Entrar" }).click();
    await expect(pagina.getByRole("heading", { name: "Código de verificación" })).toBeVisible();
    await pagina.getByLabel("Código", { exact: true }).fill(await codigoTotpNuevo(miembro.secreto));
    await pagina.getByRole("button", { name: "Verificar" }).click();
    await expect(pagina.getByRole("heading", { level: 1, name: "Conectar una app" })).toBeVisible();
    expect(new URL(pagina.url()).pathname).toBe("/conectar");
    expect(new URL(pagina.url()).searchParams.get("solicitud")).toBe(id);
  });

  await test.step("ve la app, su redirección completa y los permisos; acepta con solo lectura", async () => {
    await expect(pagina.getByText("Claude", { exact: true })).toBeVisible();
    await expect(pagina.getByText(REDIRECCION, { exact: true })).toBeVisible();
    const permisos = pagina.getByRole("list", { name: "Podrá" });
    await expect(permisos.getByRole("listitem")).toHaveText([
      "Ver tus actividades y las cifras de cumplimiento de tu equipo (si eres jefe) o de cualquier equipo (si eres administrador)",
      "Crear, editar, completar, reabrir, posponer, omitir y comentar tus actividades",
    ]);
    // Se pulsa su etiqueta, como una persona: la caja dibujada tapa la casilla real.
    await pagina.getByText("Solo lectura", { exact: true }).click();
    await expect(pagina.getByRole("checkbox", { name: "Solo lectura" })).toBeChecked();
    await expect(permisos.getByRole("listitem").nth(1)).toContainText("No se concederá");
    // Sin código no se acepta: lo pide en el campo y la solicitud sigue ahí.
    await pagina.getByRole("button", { name: "Aceptar" }).click();
    await expect(pagina.getByLabel("Código de verificación")).toHaveAccessibleDescription(/Escribe el código/);
    await expect(pagina.getByLabel("Código de verificación")).toBeFocused();
    await pagina.getByLabel("Código de verificación").fill(await codigoTotpNuevo(miembro.secreto));
    await pagina.getByRole("button", { name: "Aceptar" }).click();
    await pagina.waitForURL(`${URL_MCP_E2E}/autorizar/fin?**`);
    const fin = new URL(pagina.url());
    expect(fin.searchParams.get("solicitud")).toBe(id);
    expect(fin.searchParams.get("ticket")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [conexion] = sql(`SELECT scopes, revocada_en FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`);
    expect(conexion).toEqual({ scopes: "pendientes:leer", revocada_en: null });
  });

  await test.step("en Mi cuenta aparece con «Solo lectura»; la revoca y desaparece", async () => {
    await pagina.goto("/cuenta");
    const apps = pagina.getByRole("region", { name: "Apps conectadas" });
    const fila = apps.getByRole("listitem").filter({ hasText: "Claude" });
    await expect(fila).toBeVisible();
    await expect(fila.getByText("Solo lectura", { exact: true })).toBeVisible();
    await expect(fila).toContainText("Sin uso todavía");
    await fila.getByRole("button", { name: "Revocar «Claude»" }).click();
    const dialogo = pagina.getByRole("alertdialog", { name: "¿Revocar «Claude»?" });
    await dialogo.getByRole("button", { name: "Revocar" }).click();
    await expect(fila).toHaveCount(0);
    await expect(apps.getByText(/^Ninguna IA conectada/)).toBeVisible();
    const [conexion] = sql(`SELECT revocada_en FROM conexiones_mcp WHERE cliente_id = ${lit(clienteId)}`);
    expect(conexion.revocada_en).not.toBeNull();
    // Tras recargar sigue sin aparecer.
    await pagina.reload();
    await expect(apps.getByText(/^Ninguna IA conectada/)).toBeVisible();
  });

  await contexto.close();
});

/** Una conexión ya autorizada, con escritura, de la cuenta `correo`. */
function sembrarConexion(correo: string): { usuario: number; conexion: number } {
  const [{ id: usuario }] = sql(`SELECT id FROM usuarios WHERE correo = ${lit(correo)}`);
  const [{ id: conexion }] = sql(
    `INSERT INTO conexiones_mcp (usuario_id, cliente_id, cliente_nombre, redirect_uri, scopes, autorizada_en)
     VALUES (${Number(usuario)}, ${lit(`cliente-e2e-${randomUUID()}`)}, 'Asistente de prueba', ${lit(REDIRECCION)},
             'pendientes:leer pendientes:escribir', ${lit(instante(Date.now()))}) RETURNING id`,
  );
  return { usuario: Number(usuario), conexion: Number(conexion) };
}

/** La llamada interna que haría `kairos-mcp` al ejecutar `herramienta`; devuelve la respuesta. */
async function comoMcp(
  quien: { usuario: number; conexion: number },
  herramienta: string,
  metodo: string,
  ruta: string,
  cuerpo: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const r = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: {
      "Content-Type": "application/json",
      "X-Kairos-Interno": MCP_INTERNO_PRUEBA,
      "X-Mcp-Usuario": String(quien.usuario),
      "X-Mcp-Conexion": String(quien.conexion),
      "X-Mcp-Herramienta": herramienta,
    },
    body: JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  expect(r.ok, `${herramienta}: ${r.status} ${texto}`).toBe(true);
  return JSON.parse(texto) as Record<string, unknown>;
}

test("lo que la IA pospone y comenta se ve en la app", async ({ browser }) => {
  const { miembro } = JSON.parse(process.env[VARIABLE_CUENTAS_MCP] ?? "{}") as CuentasMcp;
  const quien = sembrarConexion(miembro.correo);
  const titulo = "Enviar el informe de conexiones";
  const motivo = "Falta un dato del proveedor";
  const comentario = "Se pidió el dato por teléfono";
  const hoy = hoyDelEquipo();
  const serie = await comoMcp(quien, "crear_pendiente", "POST", "/api/series", { titulo, fecha_inicio: hoy, regla_tipo: "unica" });
  const ocurrencia = `/api/series/${serie.id}/ocurrencias/${hoy}`;

  const contexto = await contextoDe(browser, miembro.correo);
  const pagina = await contexto.newPage();
  vigilar(pagina, miembro.nombre, hallazgos);
  await entrarConTotp(pagina, miembro.correo, miembro.contrasena, miembro.secreto);
  await expect(pagina.getByRole("listitem").filter({ hasText: titulo })).toBeVisible();
  // En el detalle, la tarjeta de la fecha es una región con el nombre del día al que se movió.
  const tarjeta = pagina.getByRole("region", { name: patronDeFechaLarga(sumarDias(hoy, 1)) });

  await test.step("la pospone a mañana con motivo: se va de Hoy y mañana su fila dice pospuesta", async () => {
    await comoMcp(quien, "posponer_pendiente", "PUT", ocurrencia, { accion: "posponer", fecha_nueva: sumarDias(hoy, 1), motivo });
    await pagina.reload();
    const deHoy = pagina.getByRole("region", { name: /^Hoy/ });
    await expect(deHoy.getByRole("listitem").filter({ hasText: titulo })).toHaveCount(0);
    await pagina.goto(`/calendario?vista=mes&fecha=${sumarDias(hoy, 1)}`);
    const manana = pagina.getByRole("region", { name: patronDeFechaLarga(sumarDias(hoy, 1)) });
    const fila = manana.getByRole("listitem").filter({ hasText: titulo }).filter({ hasText: "Pospuesta" });
    await expect(fila).toBeVisible();
    await expect(fila).toContainText(motivo);
  });

  await test.step("en el detalle, la tarjeta dice pospuesta", async () => {
    await pagina.goto(`/actividad/${serie.id}?fecha=${hoy}`);
    await expect(tarjeta).toContainText("Pospuesta desde");
    await expect(tarjeta).toContainText(motivo);
  });

  await test.step("la comenta: el comentario está en el detalle", async () => {
    const respuesta = await comoMcp(quien, "comentar_pendiente", "PUT", ocurrencia, { accion: "comentar", comentario });
    expect(respuesta).toHaveProperty("comentario_anterior", null);
    await pagina.reload();
    await expect(tarjeta).toContainText(`Comentario: ${comentario}`);
  });

  await contexto.close();
});
