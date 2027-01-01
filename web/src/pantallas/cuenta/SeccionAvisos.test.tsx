// "Avisos" en Mi cuenta (Tarea 10 de la fase 4 y Tarea 9 de la fase 5): las preferencias de
// `GET/PUT /api/yo/avisos` con dos canales por aviso, la tarjeta "Este equipo" (activar y
// desactivar las notificaciones en este navegador) y las dos pruebas (`POST /api/yo/avisos/prueba`
// y `POST /api/yo/notificaciones/prueba`), montadas en la aplicación completa para usar la región
// viva de Mi cuenta.
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreferenciasAvisos } from "../../api/avisos";
import { HOY_VACIO } from "../../pruebas/actividades";
import { diferida, type Manejador, type Simulada, simularApi, validacion, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";
import { AGENTE_IPHONE, ENDPOINT, olvidarPush, simularPush } from "../../pruebas/notificaciones";
import type { Yo } from "../../sesion/ProveedorSesion";

const VAPID = `BA${"A".repeat(85)}`;

const MIEMBRO: PreferenciasAvisos = {
  resumen_activo: true,
  resumen_hora: "07:30",
  previo_activo: false,
  previo_minutos: 15,
  asignacion_activo: true,
  semanal_equipo_activo: false,
  semanal_disponible: false,
  correo: YO.correo,
  resumen_push: true,
  asignacion_push: false,
  previo_push: false,
  semanal_push: false,
  vapid_publica: VAPID,
  equipos_con_notificaciones: 0,
};
const JEFE: PreferenciasAvisos = { ...MIEMBRO, semanal_equipo_activo: true, semanal_disponible: true };
const YO_JEFE: Yo = { ...YO, rol: "jefe", equipo_id: 3, equipo_nombre: "Sistemas" };
const YO_ADMIN: Yo = { ...YO, rol: "admin", equipo_id: null, equipo_nombre: null };

const ENVIADA: Simulada = { estado: 202, cuerpo: { enviado_a_las: "10:42", otra_desde: "10:52" } };
const DEMASIADAS: Simulada = {
  estado: 429,
  cuerpo: {
    error: {
      codigo: "demasiadas",
      mensaje: "Ya te enviamos uno a las 10:42. Puedes pedir otro desde las 10:52.",
      enviado_a_las: "10:42",
      otra_desde: "10:52",
    },
  },
};
const SIN_CORREO: Simulada = {
  estado: 502,
  cuerpo: { error: { codigo: "servicio_correo", mensaje: "No se pudo enviar: el servicio de correo no respondió. Inténtalo en unos minutos." } },
};
const EN_CURSO: Simulada = {
  estado: 409,
  cuerpo: { error: { codigo: "conflicto", mensaje: "Otra solicitud está enviando tu correo de prueba. Espera un momento y revisa tu bandeja." } },
};

const NOTI_PRUEBA = "POST /api/yo/notificaciones/prueba";
const ESTADO = "POST /api/yo/notificaciones/estado";
const SUSCRIPCION = "POST /api/yo/notificaciones/suscripcion";
const BORRAR = "DELETE /api/yo/notificaciones/suscripcion";
const NOTI_ENVIADA: Simulada = { estado: 202, cuerpo: { enviado_a_las: "10:42", otra_desde: "10:52", equipos: 2 } };
const NOTI_SIN_SERVICIO = "No se pudo enviar: el servicio de notificaciones no respondió. Inténtalo en unos minutos.";

const SEMANAL = "Resumen semanal del equipo";
const NO_SE_GUARDO = "No se guardó tu cambio y quedó como estaba. Revisa tu conexión e inténtalo de nuevo.";

/** Mi cuenta con sus avisos ya cargados (salvo que `esperar` sea falso). */
async function enAvisos(yo: Yo, rutas: Record<string, Manejador | Manejador[]> = {}, { ruta = "/cuenta", esperar = true } = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: yo },
    "GET /api/hoy": HOY_VACIO,
    "GET /api/yo/avisos": { estado: 200, cuerpo: yo.rol === "miembro" ? MIEMBRO : JEFE },
    ...rutas,
  });
  const app = renderizarApp(ruta);
  await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
  // La sección llega aparte (`lazy`): la primera vez puede tardar más que la espera de siempre.
  if (esperar) await screen.findByRole("switch", { name: "Resumen del día, Correo" }, { timeout: 5000 });
  const de = (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);
  return { ...api, ...app, de };
}

/**
 * Busca por el texto completo aunque las horas vayan en su propio `<span>` (tecleadas): el
 * elemento más hondo cuyo texto es ese.
 */
function conTexto(buscado: string | RegExp) {
  const coincide = (t: string | null) => (typeof buscado === "string" ? t === buscado : buscado.test(t ?? ""));
  return (_: string, el: Element | null) => el !== null && coincide(el.textContent) && !Array.from(el.children).some((h) => coincide(h.textContent));
}

const seccion = () => screen.getByRole("region", { name: "Avisos" });
const interruptor = (nombre: string) => within(seccion()).getByRole("switch", { name: nombre });
const probar = () => within(seccion()).getByRole("button", { name: /Enviarme un correo de prueba|Enviando el correo…/ });
const probarNoti = () => within(seccion()).getByRole("button", { name: /Enviarme una notificación de prueba|Enviando la notificación…/ });
const equipo = () => within(seccion()).getByRole("group", { name: "Este navegador" });
/** La región viva de Mi cuenta. `getByRole("status")` en toda la página choca si otra sección sigue cargando. */
const region = () => document.querySelector(".cuenta > [role='status']");

afterEach(() => {
  vi.useRealTimers();
  olvidarPush();
});

describe("SeccionAvisos", () => {
  it("muestra_los_valores_y_cada_cambio_se_guarda_al_momento", async () => {
    const put = diferida<Simulada>();
    const { usuario, de } = await enAvisos(YO_JEFE, {
      "PUT /api/yo/avisos": () => put.promesa,
    });

    // Lugar: justo bajo los datos de la persona, antes de la verificación en dos pasos.
    const datos = screen.getByRole("region", { name: "Tus datos" });
    const totp = screen.getByRole("region", { name: "Verificación en dos pasos" });
    expect(datos.compareDocumentPosition(seccion()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seccion().compareDocumentPosition(totp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(seccion()).toHaveAttribute("id", "avisos");

    expect(within(seccion()).getByText(YO.correo)).toBeInTheDocument();
    expect(seccion()).toHaveTextContent(`Por correo a ${YO.correo}.`);
    expect(interruptor("Resumen del día, Correo")).toBeChecked();
    expect(interruptor("Resumen del día, Correo")).toHaveAccessibleDescription("Lo atrasado y lo de hoy. Si no tienes nada, no llega.");
    expect(interruptor("Nueva asignación, Correo")).toBeChecked();
    expect(interruptor("Antes de una actividad, Correo")).not.toBeChecked();
    expect(interruptor(`${SEMANAL}, Correo`)).toBeChecked();
    expect(interruptor(`${SEMANAL}, Correo`)).toHaveAccessibleDescription(expect.stringContaining("a tu equipo"));
    const hora = within(seccion()).getByRole("group", { name: "Hora del resumen" });
    expect(hora).toHaveAccessibleDescription("Puede llegar hasta 5 minutos después.");
    expect(within(hora).getByRole("combobox", { name: "Hora" })).toHaveValue("07");
    expect(within(hora).getByRole("combobox", { name: "Minutos" })).toHaveValue("30");
    expect(within(hora).getAllByRole("option", { name: /^\d\d$/ })).toHaveLength(24 + 12);

    // Sin botón: lo dice desde el principio, porque un interruptor promete efecto inmediato.
    expect(within(seccion()).queryByRole("button", { name: /Guardar avisos/ })).not.toBeInTheDocument();
    expect(within(seccion()).getByText("Cada cambio se guarda al momento.")).toBeInTheDocument();

    // Un toque basta: sale el PUT con lo de correo (los `*_push` no cambiaron y no viajan).
    await usuario.click(interruptor("Antes de una actividad, Correo"));
    expect(de("PUT /api/yo/avisos")).toHaveLength(1);
    expect(de("PUT /api/yo/avisos")[0].cuerpo).toStrictEqual({
      resumen_activo: true,
      resumen_hora: "07:30",
      previo_activo: true,
      previo_minutos: 15,
      asignacion_activo: true,
      semanal_equipo_activo: true,
    });
    expect(within(seccion()).getByText("Guardando…")).toBeInTheDocument();
    // El foco se queda en el interruptor que se tocó.
    expect(interruptor("Antes de una actividad, Correo")).toHaveFocus();

    await act(async () => put.resolver({ estado: 200, cuerpo: { ...JEFE, previo_activo: true } }));
    expect(await within(seccion()).findByText(conTexto(/^Guardado a las \d\d:\d\d$/))).toBeInTheDocument();
    expect(within(seccion()).queryByText("Guardando…")).not.toBeInTheDocument();
    expect(interruptor("Antes de una actividad, Correo")).toBeChecked();
    expect(interruptor("Antes de una actividad, Correo")).toHaveFocus();
    expect(region()).toHaveTextContent("Avisos guardados.");
  });

  it("la hora y los minutos también se guardan al cambiarlos", async () => {
    const { usuario, de } = await enAvisos(YO_JEFE, {
      "GET /api/yo/avisos": { estado: 200, cuerpo: { ...JEFE, previo_activo: true } },
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...JEFE, ...(l.cuerpo as object) } }),
    });
    await usuario.selectOptions(screen.getByRole("combobox", { name: "Hora" }), "08");
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(1));
    expect(de("PUT /api/yo/avisos")[0].cuerpo).toMatchObject({ resumen_hora: "08:30" });
    await within(seccion()).findByText(conTexto(/^Guardado a las/));
    await usuario.click(within(seccion()).getByRole("radio", { name: "30 min" }));
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(2));
    expect(de("PUT /api/yo/avisos")[1].cuerpo).toMatchObject({ resumen_hora: "08:30", previo_minutos: 30 });
  });

  it("cada_aviso_tiene_correo_y_notificacion", async () => {
    const base = { ...JEFE, resumen_activo: false, resumen_push: true, previo_push: true, semanal_push: false };
    const { usuario } = await enAvisos(YO_JEFE, {
      "GET /api/yo/avisos": { estado: 200, cuerpo: base },
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...base, ...(l.cuerpo as object) } }),
    });
    // Dos columnas con su encabezado (icono y palabra), y dos interruptores por aviso. El
    // encabezado es solo visual (`aria-hidden`: cada interruptor ya dice su canal), así que se
    // busca por su clase y no por rol.
    expect(within(seccion()).getByText("Correo", { selector: ".avisos__col" })).toBeInTheDocument();
    expect(within(seccion()).getByText("Notificación", { selector: ".avisos__col" })).toBeInTheDocument();
    expect(within(seccion()).getAllByRole("switch")).toHaveLength(8);
    expect(within(seccion()).getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual([
      "Resumen del día, Correo",
      "Resumen del día, Notificación",
      "Nueva asignación, Correo",
      "Nueva asignación, Notificación",
      "Antes de una actividad, Correo",
      "Antes de una actividad, Notificación",
      `${SEMANAL}, Correo`,
      `${SEMANAL}, Notificación`,
    ]);
    expect(interruptor("Resumen del día, Correo")).not.toBeChecked();
    expect(interruptor("Resumen del día, Notificación")).toBeChecked();
    expect(interruptor("Resumen del día, Notificación")).toHaveAccessibleDescription(expect.stringContaining("Lo atrasado y lo de hoy"));
    expect(interruptor(`${SEMANAL}, Notificación`)).not.toBeChecked();

    // La hora se ve con al menos un canal encendido (aquí, solo la notificación) y vale para los dos.
    expect(within(seccion()).getByRole("group", { name: "Hora del resumen" })).toBeInTheDocument();
    await usuario.click(interruptor("Resumen del día, Notificación"));
    expect(within(seccion()).queryByRole("group", { name: "Hora del resumen" })).not.toBeInTheDocument();
    await usuario.click(interruptor("Resumen del día, Correo"));
    expect(within(seccion()).getByRole("group", { name: "Hora del resumen" })).toBeInTheDocument();

    // El previo: solo por notificación, también muestra "Cuánto antes".
    expect(within(seccion()).getByRole("group", { name: "Cuánto antes" })).toBeInTheDocument();
  });

  it("un_interruptor_de_notificacion_manda_los_cuatro", async () => {
    const { usuario, de } = await enAvisos(YO_JEFE, {
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...JEFE, ...(l.cuerpo as object) } }),
    });
    await usuario.click(interruptor("Nueva asignación, Notificación"));
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(1));
    expect(de("PUT /api/yo/avisos")[0].cuerpo).toStrictEqual({
      resumen_activo: true,
      resumen_hora: "07:30",
      previo_activo: false,
      previo_minutos: 15,
      asignacion_activo: true,
      semanal_equipo_activo: true,
      resumen_push: true,
      asignacion_push: true,
      previo_push: false,
      semanal_push: false,
    });
    expect(await within(seccion()).findByText(conTexto(/^Guardado a las/))).toBeInTheDocument();
    expect(interruptor("Nueva asignación, Notificación")).toBeChecked();
  });

  it("un_cambio_de_correo_no_manda_las_notificaciones", async () => {
    // Quien nunca activó un equipo tiene los `*_push` en NULL (el GET los da en `false`): si se
    // mandaran, la primera suscripción ya no copiaría los de correo.
    const { usuario, de } = await enAvisos(YO, {
      "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, resumen_push: false } },
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, resumen_push: false, ...(l.cuerpo as object) } }),
    });
    await usuario.click(interruptor("Antes de una actividad, Correo"));
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(1));
    expect(de("PUT /api/yo/avisos")[0].cuerpo).toStrictEqual({
      resumen_activo: true,
      resumen_hora: "07:30",
      previo_activo: true,
      previo_minutos: 15,
      asignacion_activo: true,
      semanal_equipo_activo: false,
    });
    expect(await within(seccion()).findByText(conTexto(/^Guardado a las/))).toBeInTheDocument();
  });

  it("ajustes_se_ocultan_si_su_aviso_esta_apagado_y_se_conservan", async () => {
    const { usuario, de } = await enAvisos(YO, {
      "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, previo_minutos: 60, resumen_push: false } },
      // Devuelve lo guardado, como la API.
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, resumen_push: false, ...(l.cuerpo as object) } }),
    });
    // El previo está apagado en los dos canales: sus minutos no se ven (ni deshabilitados).
    expect(within(seccion()).queryByRole("group", { name: "Cuánto antes" })).not.toBeInTheDocument();
    await usuario.click(interruptor("Antes de una actividad, Correo"));
    const minutos = within(seccion()).getByRole("group", { name: "Cuánto antes" });
    expect(within(minutos).getByRole("radio", { name: "60 min" })).toBeChecked();
    expect(within(minutos).getAllByRole("radio").map((r) => r.getAttribute("value"))).toEqual(["5", "15", "30", "60"]);
    await within(seccion()).findByText(conTexto(/^Guardado a las/));

    // El resumen: se cambia la hora, se apaga (la hora se oculta) y se vuelve a encender.
    await usuario.selectOptions(screen.getByRole("combobox", { name: "Hora" }), "09");
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(2));
    await within(seccion()).findByText(conTexto(/^Guardado a las/));
    await usuario.click(interruptor("Resumen del día, Correo"));
    expect(within(seccion()).queryByRole("group", { name: "Hora del resumen" })).not.toBeInTheDocument();
    expect(within(seccion()).queryByRole("combobox", { name: "Hora" })).not.toBeInTheDocument();

    // Apagado: viaja lo elegido aunque no se vea.
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(3));
    expect(de("PUT /api/yo/avisos")[2].cuerpo).toMatchObject({ resumen_activo: false, resumen_hora: "09:30", previo_activo: true, previo_minutos: 60 });

    await within(seccion()).findByText(conTexto(/^Guardado a las/));
    await usuario.click(interruptor("Resumen del día, Correo"));
    expect(screen.getByRole("combobox", { name: "Hora" })).toHaveValue("09");
    expect(screen.getByRole("combobox", { name: "Minutos" })).toHaveValue("30");
  });

  it("encendido o apagado lo dice la casilla (posición y palomita), no un color", async () => {
    const { usuario } = await enAvisos(YO, {
      "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, ...(l.cuerpo as object) } }),
    });
    const previo = interruptor("Antes de una actividad, Correo");
    // Una casilla nativa: su `checked` es lo que corre la pestaña y muestra la palomita (`:checked`).
    expect(previo).toHaveAttribute("type", "checkbox");
    expect(previo).not.toBeChecked();
    // La palomita está dibujada en la pista, oculta al lector (el estado ya lo da el interruptor).
    const pista = previo.nextElementSibling;
    expect(pista).toHaveClass("interruptor__pista");
    expect(pista).toHaveAttribute("aria-hidden", "true");
    expect(pista?.querySelector("svg path")).not.toBeNull();
    await usuario.click(previo);
    expect(previo).toBeChecked();
    // Encendido, además, aparece su ajuste: otra señal que no es color.
    expect(within(seccion()).getByRole("group", { name: "Cuánto antes" })).toBeInTheDocument();
    await within(seccion()).findByText(conTexto(/^Guardado a las/));
    await usuario.keyboard(" ");
    expect(previo).not.toBeChecked();
  });

  it("los cambios hechos mientras guarda se juntan en un solo guardado después", async () => {
    const put = diferida<Simulada>();
    const { usuario, de } = await enAvisos(YO, {
      "PUT /api/yo/avisos": [() => put.promesa, (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, ...(l.cuerpo as object) } })],
    });
    await usuario.click(interruptor("Antes de una actividad, Correo"));
    // Mientras guarda: apaga la asignación y enciende la notificación del previo.
    await usuario.click(interruptor("Nueva asignación, Correo"));
    await usuario.click(interruptor("Antes de una actividad, Notificación"));
    expect(de("PUT /api/yo/avisos")).toHaveLength(1);
    expect(de("PUT /api/yo/avisos")[0].cuerpo).toMatchObject({ previo_activo: true, asignacion_activo: true });
    // Lo que se tocó no salta de vuelta mientras llega la respuesta.
    expect(interruptor("Nueva asignación, Correo")).not.toBeChecked();

    await act(async () => put.resolver({ estado: 200, cuerpo: { ...MIEMBRO, previo_activo: true } }));
    await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(2));
    expect(de("PUT /api/yo/avisos")[1].cuerpo).toMatchObject({ previo_activo: true, asignacion_activo: false, previo_push: true });
    expect(await within(seccion()).findByText(conTexto(/^Guardado a las/))).toBeInTheDocument();
    expect(interruptor("Nueva asignación, Correo")).not.toBeChecked();
    expect(interruptor("Antes de una actividad, Notificación")).toBeChecked();
    expect(de("PUT /api/yo/avisos")).toHaveLength(2);
  });

  it("semanal_solo_si_esta_disponible", async () => {
    await enAvisos(YO);
    expect(within(seccion()).queryByRole("switch", { name: /Resumen semanal/ })).not.toBeInTheDocument();
    expect(within(seccion()).getAllByRole("switch")).toHaveLength(6);
  });

  it("semanal de la administración: «a cada equipo»", async () => {
    await enAvisos(YO_ADMIN);
    expect(interruptor(`${SEMANAL}, Correo`)).toHaveAccessibleDescription(
      "Los lunes a las 07:30, cómo le fue a cada equipo la semana anterior.",
    );
  });

  it("error_422_en_su_campo", async () => {
    const { usuario } = await enAvisos(YO, {
      "PUT /api/yo/avisos": validacion("La hora debe ser HH:MM en múltiplos de 5 minutos", "resumen_hora"),
    });
    const hora = within(seccion()).getByRole("group", { name: "Hora del resumen" });
    await usuario.selectOptions(within(hora).getByRole("combobox", { name: "Hora" }), "08");
    expect(await within(hora).findByRole("alert")).toHaveTextContent("La hora debe ser HH:MM en múltiplos de 5 minutos");
    expect(hora).toHaveAccessibleDescription(expect.stringContaining("La hora debe ser HH:MM en múltiplos de 5 minutos"));
    expect(within(hora).getByRole("combobox", { name: "Hora" })).toHaveAttribute("aria-invalid", "true");
    expect(within(hora).getByRole("combobox", { name: "Hora" })).toHaveFocus();
    expect(within(seccion()).queryByText(NO_SE_GUARDO)).not.toBeInTheDocument();
  });

  it.each([
    ["sin red", "red" as const],
    ["un 500", { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo falló" } } }],
  ])("con %s no se guarda: el interruptor vuelve a como estaba y lo dice", async (_caso, respuesta) => {
    const { usuario } = await enAvisos(YO, { "PUT /api/yo/avisos": respuesta });
    await usuario.click(interruptor("Nueva asignación, Correo"));
    expect(await within(seccion()).findByRole("alert")).toHaveTextContent(NO_SE_GUARDO);
    // El interruptor no promete lo que el servidor no tiene.
    expect(interruptor("Nueva asignación, Correo")).toBeChecked();
    expect(interruptor("Nueva asignación, Correo")).toHaveFocus();
    expect(within(seccion()).queryByText(conTexto(/^Guardado a las/))).not.toBeInTheDocument();
  });

  it("carga y error de lectura con reintentar", async () => {
    const lectura = diferida<Simulada>();
    const { usuario, de } = await enAvisos(
      YO,
      { "GET /api/yo/avisos": [() => lectura.promesa, { estado: 200, cuerpo: MIEMBRO }] },
      { esperar: false },
    );
    expect(await within(seccion()).findByText("Cargando tus avisos…")).toBeInTheDocument();
    // Mientras carga ya se sabe a dónde llegan: es el correo de la sesión.
    expect(seccion()).toHaveTextContent(`Por correo a ${YO.correo}`);
    expect(within(seccion()).queryByRole("switch")).not.toBeInTheDocument();

    // La sección llega aparte (`lazy`): se espera a que pida sus avisos.
    await waitFor(() => expect(de("GET /api/yo/avisos")).toHaveLength(1), { timeout: 5000 });
    await act(async () => lectura.resolver("red"));
    expect(await within(seccion()).findByRole("alert")).toHaveTextContent("No se pudieron cargar tus avisos.");
    expect(within(seccion()).queryByText("Cada cambio se guarda al momento.")).not.toBeInTheDocument();

    await usuario.click(within(seccion()).getByRole("button", { name: "Reintentar" }));
    expect(await within(seccion()).findByRole("switch", { name: "Resumen del día, Correo" })).toBeChecked();
    expect(de("GET /api/yo/avisos")).toHaveLength(2);
    expect(within(seccion()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("al llegar con #avisos (el enlace de los correos) va a la sección y el foco a su título", async () => {
    const desplazar = vi.fn();
    Element.prototype.scrollIntoView = desplazar;
    try {
      await enAvisos(YO, {}, { ruta: "/cuenta#avisos" });
      expect(within(seccion()).getByRole("heading", { level: 2, name: "Avisos" })).toHaveFocus();
      expect(desplazar).toHaveBeenCalled();
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("sin #avisos el foco no se mueve a la sección", async () => {
    await enAvisos(YO);
    expect(within(seccion()).getByRole("heading", { level: 2, name: "Avisos" })).not.toHaveFocus();
  });

  it("en el modo restringido (verificación obligatoria sin activar) no aparece ni se pide", async () => {
    const { de } = await enAvisos({ ...YO_JEFE, totp_requerido: true }, {}, { esperar: false });
    expect(screen.queryByRole("region", { name: "Avisos" })).not.toBeInTheDocument();
    expect(de("GET /api/yo/avisos")).toHaveLength(0);
  });

  describe("este equipo", () => {
    it("va arriba de la lista de avisos", async () => {
      simularPush({ permiso: "default" });
      await enAvisos(YO);
      const tarjeta = await waitFor(equipo);
      const primero = interruptor("Resumen del día, Correo");
      expect(tarjeta.compareDocumentPosition(primero) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("activar_este_equipo_actualiza_interruptores_y_cuenta", async () => {
      const post = diferida<Simulada>();
      // La primera suscripción de la cuenta: la API copia los de correo (resumen y asignación).
      const tras201 = { ...MIEMBRO, resumen_push: true, asignacion_push: true, previo_push: false, equipos_con_notificaciones: 1 };
      const push = simularPush({ permiso: "default" });
      const { usuario, de } = await enAvisos(YO, {
        "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, resumen_push: false } },
        [SUSCRIPCION]: () => post.promesa,
        [ESTADO]: { estado: 200, cuerpo: { activo: true } },
        "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...tras201, ...(l.cuerpo as object) } }),
      });

      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Aún no las recibes en ningún navegador. Al activarlas, el navegador te pedirá permiso.");

      // Un cambio de correo antes de activar: se guarda al momento.
      await usuario.click(interruptor("Antes de una actividad, Correo"));
      await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(1));
      expect(de("PUT /api/yo/avisos")[0].cuerpo).not.toHaveProperty("resumen_push");
      await within(seccion()).findByText(conTexto(/^Guardado a las/));

      const activar = within(equipo()).getByRole("button", { name: "Activar notificaciones en este navegador" });
      await usuario.click(activar);
      expect(push.notificacion.requestPermission).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(de(SUSCRIPCION)).toHaveLength(1));
      const esperando = within(equipo()).getByRole("button", { name: "Esperando el permiso…" });
      expect(esperando).toHaveAttribute("aria-busy", "true");
      expect(esperando).toHaveAttribute("aria-disabled", "true");
      expect(equipo()).toHaveTextContent("Acepta el permiso que te muestra el navegador.");
      expect(de(SUSCRIPCION)[0].cuerpo).toEqual({ endpoint: ENDPOINT, keys: expect.any(Object) });

      await act(async () => post.resolver({ estado: 201, cuerpo: { ...tras201, previo_activo: true } }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: activadas"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Las recibes en 1 navegador: este.");
      const desactivar = within(equipo()).getByRole("button", { name: "Desactivar en este navegador" });
      expect(desactivar).toHaveFocus();
      expect(region()).toHaveTextContent("Notificaciones activadas en este navegador.");

      // Los `*_push` que respondió la API (la copia del correo), y el cambio de antes sigue.
      expect(interruptor("Resumen del día, Notificación")).toBeChecked();
      expect(interruptor("Nueva asignación, Notificación")).toBeChecked();
      expect(interruptor("Antes de una actividad, Notificación")).not.toBeChecked();
      expect(interruptor("Antes de una actividad, Correo")).toBeChecked();
      // La copia ya es del servidor: activar no dispara otro guardado que la pise.
      expect(de("PUT /api/yo/avisos")).toHaveLength(1);
    });

    it("un cambio hecho mientras se desactiva se guarda al terminar", async () => {
      const borrar = diferida<Simulada>();
      simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const { usuario, de } = await enAvisos(YO, {
        "GET /api/yo/avisos": [
          { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 1 } },
          { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 0 } },
        ],
        [ESTADO]: [
          { estado: 200, cuerpo: { activo: true } },
          { estado: 200, cuerpo: { activo: false } },
        ],
        [BORRAR]: () => borrar.promesa,
        "PUT /api/yo/avisos": (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, ...(l.cuerpo as object) } }),
      });
      await usuario.click(await within(equipo()).findByRole("button", { name: "Desactivar en este navegador" }));
      await usuario.click(interruptor("Nueva asignación, Correo"));
      expect(de("PUT /api/yo/avisos")).toHaveLength(0);
      await act(async () => borrar.resolver({ estado: 204 }));
      await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(1));
      expect(de("PUT /api/yo/avisos")[0].cuerpo).toMatchObject({ asignacion_activo: false });
      expect(await within(seccion()).findByText(conTexto(/^Guardado a las/))).toBeInTheDocument();
    });

    it("con dos navegadores lo dice, y desactivar vuelve a leer la cuenta", async () => {
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const local = push.suscripcion();
      const { usuario, de } = await enAvisos(YO, {
        "GET /api/yo/avisos": [
          { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 2 } },
          { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 1 } },
        ],
        [ESTADO]: [
          { estado: 200, cuerpo: { activo: true } },
          { estado: 200, cuerpo: { activo: false } },
        ],
        [BORRAR]: { estado: 204 },
      });

      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: activadas"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Las recibes en 2 navegadores: este y otro.");

      await usuario.click(within(equipo()).getByRole("button", { name: "Desactivar en este navegador" }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
      expect(de(BORRAR)).toHaveLength(1);
      expect(local?.unsubscribe).toHaveBeenCalled();
      expect(equipo()).toHaveTextContent("Las recibes en 1 navegador, pero no en este.");
      expect(within(equipo()).getByRole("button", { name: "Activar notificaciones en este navegador" })).toHaveFocus();
      expect(region()).toHaveTextContent("Notificaciones desactivadas en este navegador.");
    });

    it("con el permiso ya dado no promete que el navegador lo pida: «Activando…»", async () => {
      const post = diferida<Simulada>();
      const push = simularPush({ permiso: "granted" });
      await enAvisos(YO, {
        "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 1 } },
        [SUSCRIPCION]: () => post.promesa,
        [ESTADO]: { estado: 200, cuerpo: { activo: true } },
      });
      const activar = await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" });
      expect(equipo()).toHaveTextContent("Las recibes en 1 navegador, pero no en este.");
      expect(equipo()).not.toHaveTextContent("te pedirá permiso");
      await act(async () => activar.click());
      expect(within(equipo()).getByRole("button", { name: "Activando…" })).toHaveAttribute("aria-busy", "true");
      expect(equipo()).not.toHaveTextContent("Acepta el permiso");
      expect(region()).toHaveTextContent("Activando las notificaciones en este navegador…");
      expect(push.notificacion.requestPermission).toHaveBeenCalledTimes(1);
      await act(async () => post.resolver({ estado: 201, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 2 } }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: activadas"))).toBeInTheDocument();
    });

    it("guardar y activar no van a la vez: lo que se toca mientras activa se guarda al terminar", async () => {
      const put = diferida<Simulada>();
      const post = diferida<Simulada>();
      simularPush({ permiso: "default" });
      const { usuario, de } = await enAvisos(YO, {
        "PUT /api/yo/avisos": [() => put.promesa, (l) => ({ estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 1, ...(l.cuerpo as object) } })],
        [SUSCRIPCION]: () => post.promesa,
        [ESTADO]: { estado: 200, cuerpo: { activo: true } },
      });
      const activar = await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" });

      // Mientras guarda, activar espera.
      await usuario.click(interruptor("Antes de una actividad, Correo"));
      expect(activar).toHaveAttribute("aria-disabled", "true");
      await usuario.click(activar);
      expect(de(SUSCRIPCION)).toHaveLength(0);
      await act(async () => put.resolver({ estado: 200, cuerpo: { ...MIEMBRO, previo_activo: true } }));
      expect(activar).not.toHaveAttribute("aria-disabled");

      // Mientras activa, un cambio espera a que termine y entonces se guarda.
      await usuario.click(activar);
      await waitFor(() => expect(de(SUSCRIPCION)).toHaveLength(1));
      await usuario.click(interruptor("Antes de una actividad, Notificación"));
      expect(de("PUT /api/yo/avisos")).toHaveLength(1);
      await act(async () => post.resolver({ estado: 201, cuerpo: { ...MIEMBRO, previo_activo: true, equipos_con_notificaciones: 1 } }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: activadas"))).toBeInTheDocument();
      await waitFor(() => expect(de("PUT /api/yo/avisos")).toHaveLength(2));
      expect(de("PUT /api/yo/avisos")[1].cuerpo).toMatchObject({ previo_push: true, previo_activo: true });
      expect(await within(seccion()).findByText(conTexto(/^Guardado a las/))).toBeInTheDocument();
      expect(interruptor("Antes de una actividad, Notificación")).toBeChecked();
    });

    it("si se cierra el aviso del navegador sin negar, el botón sigue y el foco vuelve a él", async () => {
      simularPush({ permiso: "default", respuestaPermiso: "default" });
      const { usuario, de } = await enAvisos(YO);
      await usuario.click(await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" }));
      await waitFor(() => expect(within(equipo()).getByRole("button", { name: "Activar notificaciones en este navegador" })).toHaveFocus());
      expect(equipo()).toHaveTextContent("Notificaciones en este navegador: desactivadas");
      expect(within(equipo()).queryByText(/No se pudieron/)).not.toBeInTheDocument();
      expect(region()).toBeEmptyDOMElement();
      expect(de(SUSCRIPCION)).toHaveLength(0);
    });

    it("si el navegador no termina de preparar las notificaciones, lo dice y deja reintentar", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const push = simularPush({ permiso: "default", colgado: true });
      const { usuario, de } = await enAvisos(YO);
      await usuario.click(await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" }));
      await waitFor(() => expect(push.register).toHaveBeenCalled());
      // El service worker nunca queda listo: activar se rinde a los 10 s y la relectura del
      // estado, a los 5 s más. Se avanza de a poco porque cada límite arranca tras unas microtareas.
      await act(async () => {
        for (let i = 0; i < 4; i++) await vi.advanceTimersByTimeAsync(5_000);
      });
      const mensaje = "El navegador no terminó de preparar las notificaciones. Inténtalo de nuevo.";
      await waitFor(() => expect(region()).toHaveTextContent(mensaje));
      // La tarjeta no queda en "cargando": dice que no se pudo saber y ofrece reintentar.
      expect(await within(equipo()).findByText("No se pudo saber si este navegador recibe notificaciones.")).toBeInTheDocument();
      expect(within(equipo()).getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
      expect(de(SUSCRIPCION)).toHaveLength(0);
    });

    it("si desactivar falla lo dice en la tarjeta, y el error se va cuando el estado cambia", async () => {
      simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const { usuario } = await enAvisos(YO, {
        "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 1 } },
        [ESTADO]: [
          { estado: 200, cuerpo: { activo: true } },
          { estado: 200, cuerpo: { activo: true } },
          { estado: 200, cuerpo: { activo: false } },
        ],
        [BORRAR]: "red",
        [NOTI_PRUEBA]: validacion("Activa las notificaciones en este navegador primero."),
      });
      const desactivar = await within(seccion()).findByRole("button", { name: "Desactivar en este navegador" });
      await usuario.click(desactivar);
      const mensaje = "No se pudieron desactivar las notificaciones en este navegador. Revisa tu conexión e inténtalo de nuevo.";
      expect(await within(equipo()).findByText(mensaje)).toBeInTheDocument();
      expect(desactivar).toHaveAccessibleDescription(mensaje);
      expect(desactivar).toHaveFocus();
      expect(region()).toHaveTextContent(mensaje);

      // La notificación de prueba responde 422 (el servidor ya no tiene equipos): la tarjeta se
      // relee, pasa a "desactivadas" y el error viejo se va.
      await usuario.click(probarNoti());
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
      expect(within(equipo()).queryByText(mensaje)).not.toBeInTheDocument();
    });

    it("si tras desactivar no se puede releer la cuenta, resta uno", async () => {
      simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const { usuario } = await enAvisos(YO, {
        "GET /api/yo/avisos": [{ estado: 200, cuerpo: { ...MIEMBRO, equipos_con_notificaciones: 3 } }, "red"],
        [ESTADO]: { estado: 200, cuerpo: { activo: true } },
        [BORRAR]: { estado: 204 },
      });
      await usuario.click(await within(seccion()).findByRole("button", { name: "Desactivar en este navegador" }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Las recibes en 2 navegadores, pero no en este.");
    });

    it("bloqueado_explica_como_permitirlas", async () => {
      simularPush({ permiso: "denied" });
      await enAvisos(YO);
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: bloqueadas por el navegador"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent(
        "Para permitirlas, abre el candado (o el icono de ajustes) junto a la dirección, en Permisos cambia Notificaciones a Permitir y vuelve a esta página.",
      );
      expect(within(equipo()).queryByRole("button")).not.toBeInTheDocument();
    });

    it("si se niega el permiso al activar, pasa a bloqueado sin mensaje de error aparte", async () => {
      simularPush({ permiso: "default", respuestaPermiso: "denied" });
      const { usuario, de } = await enAvisos(YO);
      await usuario.click(await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: bloqueadas por el navegador"))).toBeInTheDocument();
      expect(within(equipo()).queryByRole("alert")).not.toBeInTheDocument();
      expect(within(equipo()).queryByText(/No se pudieron activar/)).not.toBeInTheDocument();
      expect(within(equipo()).getByRole("heading", { name: "Este navegador" })).toHaveFocus();
      expect(de(SUSCRIPCION)).toHaveLength(0);
    });

    it("iphone_sin_instalar_muestra_la_nota", async () => {
      simularPush({ sinPush: true, agente: AGENTE_IPHONE, instalada: false });
      await enAvisos(YO);
      expect(await within(seccion()).findByText("En el iPhone, las notificaciones funcionan con Kairos instalado")).toBeInTheDocument();
      const pasos = within(equipo()).getAllByRole("listitem");
      expect(pasos.map((p) => p.textContent)).toEqual([
        "Toca Compartir abajo en Safari.",
        "Elige Agregar a inicio.",
        "Abre Kairos desde su icono y vuelve aquí.",
      ]);
      expect(within(equipo()).queryByRole("button")).not.toBeInTheDocument();
    });

    it("un navegador sin notificaciones sigue por correo", async () => {
      simularPush({ sinPush: true });
      await enAvisos(YO);
      expect(await within(seccion()).findByText("Este navegador no admite notificaciones")).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Puedes seguir recibiendo los avisos por correo");
      expect(within(equipo()).queryByRole("button")).not.toBeInTheDocument();
    });

    it("sin la clave del servidor no se ofrece activar", async () => {
      simularPush({ permiso: "default" });
      await enAvisos(YO, { "GET /api/yo/avisos": { estado: 200, cuerpo: { ...MIEMBRO, vapid_publica: null } } });
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
      expect(equipo()).toHaveTextContent("Las notificaciones aún no están listas en Kairos. Mientras tanto, tus avisos llegan por correo.");
      expect(within(equipo()).queryByRole("button")).not.toBeInTheDocument();
    });

    it("si activar falla en la API, lo dice y vuelve a leer el estado", async () => {
      simularPush({ permiso: "default" });
      const { usuario, de } = await enAvisos(YO, { [SUSCRIPCION]: "red", [ESTADO]: { estado: 200, cuerpo: { activo: false } } });
      const activar = await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" });
      await usuario.click(activar);
      const mensaje = "No se pudieron activar las notificaciones en este navegador. Revisa tu conexión e inténtalo de nuevo.";
      expect(await within(equipo()).findByText(mensaje)).toBeInTheDocument();
      expect(region()).toHaveTextContent(mensaje);
      // Releído: con permiso y suscripción local, pregunta al servidor.
      await waitFor(() => expect(de(ESTADO)).toHaveLength(1));
      expect(within(equipo()).getByRole("button", { name: "Activar notificaciones en este navegador" })).toHaveFocus();
    });

    it("si el navegador no llega a su servicio de push, lo dice sin culpar a la conexión", async () => {
      const push = simularPush({ permiso: "granted" });
      push.subscribe.mockRejectedValueOnce(new DOMException("Registration failed - push service error", "AbortError"));
      const { usuario, de } = await enAvisos(YO, { [ESTADO]: { estado: 200, cuerpo: { activo: false } } });
      const activar = await within(seccion()).findByRole("button", { name: "Activar notificaciones en este navegador" });
      await usuario.click(activar);
      const mensaje =
        "No se pudieron activar las notificaciones en este navegador: el navegador no logró conectarse con su servicio de notificaciones, quizá porque la red lo bloquea. Tus avisos por correo siguen llegando.";
      expect(await within(equipo()).findByText(mensaje)).toBeInTheDocument();
      expect(equipo()).not.toHaveTextContent("Revisa tu conexión");
      expect(de(SUSCRIPCION)).toHaveLength(0);
    });

    it("si no se puede saber el estado, lo dice y deja reintentar", async () => {
      const segunda = diferida<Simulada>();
      simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const { usuario, de } = await enAvisos(YO, { [ESTADO]: ["red", () => segunda.promesa] });
      expect(await within(seccion()).findByText("No se pudo saber si este navegador recibe notificaciones.")).toBeInTheDocument();
      await usuario.click(within(equipo()).getByRole("button", { name: "Reintentar" }));
      // Mientras vuelve a preguntar, lo dice.
      expect(within(equipo()).getByText("Revisando este navegador…")).toBeInTheDocument();
      await act(async () => segunda.resolver({ estado: 200, cuerpo: { activo: true } }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: activadas"))).toBeInTheDocument();
      expect(within(equipo()).getByRole("heading", { name: "Este navegador" })).toHaveFocus();
      expect(de(ESTADO)).toHaveLength(2);
    });

    it("mientras pregunta, lo dice", async () => {
      const estado = diferida<Simulada>();
      simularPush({ permiso: "granted", suscrita: ENDPOINT });
      await enAvisos(YO, { [ESTADO]: () => estado.promesa });
      expect(within(equipo()).getByText("Revisando este navegador…")).toBeInTheDocument();
      await act(async () => estado.resolver({ estado: 200, cuerpo: { activo: false } }));
      expect(await within(seccion()).findByText(conTexto("Notificaciones en este navegador: desactivadas"))).toBeInTheDocument();
    });
  });

  describe("pruebas", () => {
    it("van plegadas bajo «Pruebas», con una línea que dice para qué son", async () => {
      const { usuario } = await enAvisos(YO);
      const resumen = within(seccion()).getByText("Pruebas").closest("summary");
      expect(resumen).not.toBeNull();
      expect(resumen).toHaveTextContent("Comprueba que tus avisos llegan.");
      const plegable = resumen?.closest("details");
      expect(plegable?.open).toBe(false);
      await usuario.click(resumen as HTMLElement);
      expect(plegable?.open).toBe(true);
      expect(within(plegable as HTMLElement).getByRole("button", { name: "Enviarme un correo de prueba" })).toBeInTheDocument();
    });

    it("las dos pruebas van juntas bajo «Pruebas»", async () => {
      await enAvisos(YO);
      expect(within(seccion()).getByText("Pruebas", { selector: "summary .plegable__titulo" })).toBeInTheDocument();
      expect(probar()).toBeInTheDocument();
      expect(probarNoti()).toBeInTheDocument();
    });

    it("prueba_muestra_enviando_y_luego_revisa_tu_bandeja", async () => {
      const envio = diferida<Simulada>();
      const { usuario, de } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": () => envio.promesa });

      await usuario.click(probar());
      expect(probar()).toHaveAccessibleName("Enviando el correo…");
      expect(probar()).toHaveAttribute("aria-busy", "true");
      expect(probar()).toHaveAttribute("aria-disabled", "true");
      expect(probar()).toHaveFocus();
      expect(region()).toHaveTextContent("Enviando el correo de prueba…");
      await usuario.click(probar());
      expect(de("POST /api/yo/avisos/prueba")).toHaveLength(1);
      expect(de("POST /api/yo/avisos/prueba")[0].cuerpo).toBeUndefined();

      await act(async () => envio.resolver(ENVIADA));
      const nota = "Te lo enviamos a las 10:42. Puede tardar unos minutos; si no lo ves, revisa spam y promociones.";
      expect(await within(seccion()).findByText(conTexto(nota))).toBeInTheDocument();
      expect(within(seccion()).getByText(conTexto("Puedes pedir otro desde las 10:52."))).toBeInTheDocument();
      expect(probar()).toHaveAccessibleName("Enviarme un correo de prueba");
      expect(probar()).toHaveAttribute("aria-disabled", "true");
      expect(probar()).not.toHaveAttribute("aria-busy");
      expect(probar()).toHaveAccessibleDescription("Puedes pedir otro desde las 10:52.");
      expect(probar()).toHaveFocus();
      expect(region()).toHaveTextContent("Te lo enviamos a las 10:42.");

      // Hasta esa hora no se vuelve a pedir.
      await usuario.click(probar());
      expect(de("POST /api/yo/avisos/prueba")).toHaveLength(1);
      // La otra prueba sigue disponible.
      expect(probarNoti()).not.toHaveAttribute("aria-disabled");
    });

    it("el botón vuelve a servir a la hora que dio la API (temporizador del cliente)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date(2026, 10, 17, 10, 42, 5));
      const { usuario } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": ENVIADA });
      await usuario.click(probar());
      await within(seccion()).findByText(conTexto("Puedes pedir otro desde las 10:52."));
      expect(probar()).toHaveAttribute("aria-disabled", "true");

      act(() => vi.advanceTimersByTime(9 * 60_000));
      expect(probar()).toHaveAttribute("aria-disabled", "true");
      act(() => vi.advanceTimersByTime(60_000));
      expect(probar()).not.toHaveAttribute("aria-disabled");
      expect(within(seccion()).queryByText(conTexto("Puedes pedir otro desde las 10:52."))).not.toBeInTheDocument();
    });

    it("prueba_429_dice_espera_unos_minutos", async () => {
      const { usuario } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": DEMASIADAS });
      await usuario.click(probar());
      const texto = "Ya te enviamos uno a las 10:42. Puedes pedir otro desde las 10:52.";
      expect(await within(seccion()).findByText(conTexto(texto))).toBeInTheDocument();
      expect(probar()).toHaveAccessibleDescription(texto);
      expect(probar()).toHaveAttribute("aria-disabled", "true");
      expect(within(seccion()).queryByRole("alert")).not.toBeInTheDocument();
      expect(region()).toHaveTextContent(texto);
    });

    it("502: el error del servicio de correo, como el de un campo; se puede reintentar", async () => {
      const { usuario, de } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": [SIN_CORREO, ENVIADA] });
      await usuario.click(probar());
      const mensaje = "No se pudo enviar: el servicio de correo no respondió. Inténtalo en unos minutos.";
      expect(await within(seccion()).findByRole("alert")).toHaveTextContent(mensaje);
      expect(probar()).toHaveAccessibleDescription(mensaje);
      expect(probar()).not.toHaveAttribute("aria-disabled");
      await usuario.click(probar());
      expect(await within(seccion()).findByText(conTexto("Puedes pedir otro desde las 10:52."))).toBeInTheDocument();
      expect(de("POST /api/yo/avisos/prueba")).toHaveLength(2);
      expect(within(seccion()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("429 sin horas de envío (se acabaron las de hoy): el mensaje de la API, sin alerta", async () => {
      const mensaje = "Ya no quedan correos de prueba por hoy. Puedes pedir otro desde las 17:00.";
      const agotadas = { estado: 429, cuerpo: { error: { codigo: "demasiadas", mensaje } } };
      const { usuario } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": agotadas });
      await usuario.click(probar());
      expect(await within(seccion()).findByText(mensaje)).toBeInTheDocument();
      expect(within(seccion()).queryByRole("alert")).not.toBeInTheDocument();
    });

    it("409: el mensaje de la API", async () => {
      const { usuario } = await enAvisos(YO, { "POST /api/yo/avisos/prueba": EN_CURSO });
      await usuario.click(probar());
      const mensaje = "Otra solicitud está enviando tu correo de prueba. Espera un momento y revisa tu bandeja.";
      expect(await within(seccion()).findByText(mensaje)).toBeInTheDocument();
      expect(probar()).toHaveAccessibleDescription(mensaje);
    });

    describe("prueba_de_notificacion_estados", () => {
      it("202: la enviamos a tus navegadores, y hasta la hora no se pide otra", async () => {
        const envio = diferida<Simulada>();
        const { usuario, de } = await enAvisos(YO, { [NOTI_PRUEBA]: () => envio.promesa });
        await usuario.click(probarNoti());
        expect(probarNoti()).toHaveAccessibleName("Enviando la notificación…");
        expect(probarNoti()).toHaveAttribute("aria-busy", "true");
        expect(probarNoti()).toHaveFocus();
        expect(region()).toHaveTextContent("Enviando la notificación de prueba…");

        await act(async () => envio.resolver(NOTI_ENVIADA));
        const nota = "La enviamos a las 10:42 a tus 2 navegadores. Si no aparece, revisa que el modo No molestar esté apagado.";
        expect(await within(seccion()).findByText(conTexto(nota))).toBeInTheDocument();
        expect(probarNoti()).toHaveAccessibleName("Enviarme una notificación de prueba");
        expect(probarNoti()).toHaveAttribute("aria-disabled", "true");
        expect(probarNoti()).toHaveAccessibleDescription("Puedes pedir otra desde las 10:52.");
        expect(region()).toHaveTextContent("La enviamos a las 10:42 a tus 2 navegadores.");
        await usuario.click(probarNoti());
        expect(de(NOTI_PRUEBA)).toHaveLength(1);
        // El correo de prueba sigue disponible.
        expect(probar()).not.toHaveAttribute("aria-disabled");
      });

      it("202 con un solo navegador", async () => {
        const { usuario } = await enAvisos(YO, { [NOTI_PRUEBA]: { estado: 202, cuerpo: { enviado_a_las: "10:42", otra_desde: "10:52", equipos: 1 } } });
        await usuario.click(probarNoti());
        expect(await within(seccion()).findByText(conTexto(/^La enviamos a las 10:42 a 1 navegador\./))).toBeInTheDocument();
      });

      it("429: con las horas", async () => {
        const { usuario } = await enAvisos(YO, {
          [NOTI_PRUEBA]: { estado: 429, cuerpo: { error: { ...(DEMASIADAS as { cuerpo: { error: object } }).cuerpo.error } } },
        });
        await usuario.click(probarNoti());
        const texto = "Ya te enviamos una a las 10:42. Puedes pedir otra desde las 10:52.";
        expect(await within(seccion()).findByText(conTexto(texto))).toBeInTheDocument();
        expect(probarNoti()).toHaveAccessibleDescription(texto);
        expect(probarNoti()).toHaveAttribute("aria-disabled", "true");
        expect(within(seccion()).queryByRole("alert")).not.toBeInTheDocument();
        expect(region()).toHaveTextContent(texto);
      });

      it("422 sin navegadores: activa las notificaciones en este navegador primero", async () => {
        const { usuario } = await enAvisos(YO, { [NOTI_PRUEBA]: validacion("Activa las notificaciones en este navegador primero.") });
        await usuario.click(probarNoti());
        const mensaje = "Activa las notificaciones en este navegador primero.";
        expect(await within(seccion()).findByRole("alert")).toHaveTextContent(mensaje);
        expect(probarNoti()).toHaveAccessibleDescription(mensaje);
        expect(probarNoti()).not.toHaveAttribute("aria-disabled");
      });

      it("502: el servicio de notificaciones no respondió; se puede reintentar", async () => {
        const { usuario, de } = await enAvisos(YO, {
          [NOTI_PRUEBA]: [{ estado: 502, cuerpo: { error: { codigo: "servicio_push", mensaje: NOTI_SIN_SERVICIO } } }, NOTI_ENVIADA],
        });
        await usuario.click(probarNoti());
        expect(await within(seccion()).findByRole("alert")).toHaveTextContent(NOTI_SIN_SERVICIO);
        expect(probarNoti()).toHaveAccessibleDescription(NOTI_SIN_SERVICIO);
        expect(probarNoti()).not.toHaveAttribute("aria-disabled");
        await usuario.click(probarNoti());
        expect(await within(seccion()).findByText(conTexto("Puedes pedir otra desde las 10:52."))).toBeInTheDocument();
        expect(de(NOTI_PRUEBA)).toHaveLength(2);
      });

      it("409: el mensaje de la API", async () => {
        const mensaje = "Otra solicitud está enviando tu notificación de prueba. Espera un momento.";
        const { usuario } = await enAvisos(YO, { [NOTI_PRUEBA]: { estado: 409, cuerpo: { error: { codigo: "conflicto", mensaje } } } });
        await usuario.click(probarNoti());
        expect(await within(seccion()).findByText(mensaje)).toBeInTheDocument();
        expect(probarNoti()).toHaveAccessibleDescription(mensaje);
      });
    });
  });
});
