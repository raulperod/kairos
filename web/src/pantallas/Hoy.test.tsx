import { act, screen, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aCargoDe, atrasada, completado, CONFLICTO, FECHA, HOY_VACIO, item, vistaHoy, previa } from "../pruebas/actividades";
import { diferida, type Llamada, type Simulada, simularApi, YO } from "../pruebas/api";
import { anclaActual, renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { PERSONAS_ADMIN, PERSONAS_JEFE, YO_ADMIN, YO_JEFE } from "../pruebas/cuentas";

const YO_OK: Simulada = { estado: 200, cuerpo: YO };
const PUT = (i: { serie_id: number; fecha_original: string }) => `PUT /api/series/${i.serie_id}/ocurrencias/${i.fecha_original}`;

const correo = item({ serie_id: 1, titulo: "Revisar el correo del turno", hora: "08:30", duracion_min: 15, prioridad: "alta" });
const reunion = item({ serie_id: 2, titulo: "Reunión diaria", hora: "09:00", duracion_min: 90 });
const archivo = item({ serie_id: 3, titulo: "Archivar documentos", prioridad: "baja" });
const minuta = atrasada("2026-11-02", { serie_id: 4, titulo: "Enviar la minuta" });
const bandeja = atrasada("2026-11-09", { serie_id: 5, titulo: "Revisar la bandeja", version: 2 });

/** Nombre accesible de una casilla: el título seguido del registro de la fila. */
const titulo = (t: string) => new RegExp(`^${t} `); // (los títulos de prueba no llevan caracteres especiales)

function casilla(nombre: string) {
  return screen.getByRole("checkbox", { name: titulo(nombre) });
}

/** La región viva de la pantalla (el aviso con acciones es otra, vacía si no hay aviso). */
const region = () => document.querySelector<HTMLElement>(".solo-lector[role='status']")!;

/** La fila (li) de una casilla. */
function fila(nombre: string) {
  const li = casilla(nombre).closest("li");
  if (!li) throw new Error("sin fila");
  return li;
}

async function montar(rutas: Parameters<typeof simularApi>[0]) {
  const api = simularApi({ "GET /api/yo": YO_OK, ...rutas });
  const app = renderizarApp("/");
  return { ...api, ...app };
}

/** El párrafo del resumen con exactamente ese texto (lleva negritas dentro). */
const resumen = (texto: string) => (_: string, el: Element | null) => el?.classList.contains("dia__resumen") === true && el.textContent === texto;

/** Tras marcar, «Comentar» del aviso trae la fila de vuelta con su caja; da el formulario. */
async function comentarDesdeElAviso(usuario: Awaited<ReturnType<typeof montar>>["usuario"]) {
  await usuario.click(await screen.findByRole("button", { name: "Comentar" }));
  return screen.getByRole("form", { name: "Comentario" });
}

/** El campo del comentario abierto. */
const campoComentario = () => screen.getByRole("textbox", { name: "Comentario" });

/** La fila de esa actividad ya no está en la lista (el aviso sí puede nombrarla). */
const sinFila = (nombre: string) => vi.waitFor(() => expect(screen.queryByRole("checkbox", { name: titulo(nombre) })).not.toBeInTheDocument());

const llamadasA = (llamadas: Llamada[], clave: string) => llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);

describe("Hoy", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mientras carga muestra el esqueleto y luego la fecha de la respuesta en español", async () => {
    const respuesta = diferida<Simulada>();
    await montar({ "GET /api/hoy": () => respuesta.promesa });
    expect(await screen.findByText("Cargando tus actividades…")).toBeInTheDocument();
    respuesta.resolver(vistaHoy([correo]));
    expect(await screen.findByRole("heading", { level: 1, name: "Martes 10 de noviembre" })).toBeInTheDocument();
    expect(screen.queryByText("Cargando tus actividades…")).not.toBeInTheDocument();
  });

  it("lista vacía: muestra el texto de vacío y el acceso a crear una actividad", async () => {
    const { usuario } = await montar({ "GET /api/hoy": HOY_VACIO });
    expect(await screen.findByText("No tienes actividades para hoy")).toBeInTheDocument();
    // Sin filas, la frase no repite lo que ya dice el vacío.
    expect(screen.queryByText("Nada atrasado y nada pendiente.")).not.toBeInTheDocument();
    const principal = screen.getByRole("main");
    await usuario.click(within(principal).getByRole("link", { name: "Nueva actividad" }));
    expect(rutaActual()).toBe("/nueva");
  });

  it("las atrasadas se pintan antes que las del día, y todo en el orden de la API", async () => {
    // A propósito, en un orden que no es alfabético ni por hora: no se reordena en el cliente.
    await montar({ "GET /api/hoy": vistaHoy([reunion, correo, archivo], [bandeja, minuta]) });
    await screen.findByRole("heading", { level: 1 });
    const casillas = screen.getAllByRole("checkbox");
    const orden = ["Revisar la bandeja", "Enviar la minuta", "Reunión diaria", "Revisar el correo del turno", "Archivar documentos"];
    expect(casillas).toHaveLength(orden.length);
    orden.forEach((t, i) => expect(casillas[i]).toHaveAccessibleName(titulo(t)));
    const atrasadas = screen.getByRole("region", { name: /Atrasadas/ });
    expect(within(atrasadas).getAllByRole("checkbox")).toHaveLength(2);
    expect(within(atrasadas).getByText("8 días")).toBeInTheDocument();
    expect(within(atrasadas).getByText("ayer")).toBeInTheDocument();
    expect(within(atrasadas).getByText("2 nov")).toBeInTheDocument();
  });

  it("cada fila muestra hora, duración, prioridad con texto, y el título completo en title", async () => {
    await montar({ "GET /api/hoy": vistaHoy([reunion, correo, archivo]) });
    const filaReunion = await screen.findByText("Reunión diaria").then(() => fila("Reunión diaria"));
    expect(within(filaReunion).getByText("09:00")).toBeInTheDocument();
    expect(within(filaReunion).getByText("1 h 30 min")).toBeInTheDocument();
    // La prioridad media no se muestra ni se anuncia en la fila.
    expect(within(filaReunion).queryByText("Media")).not.toBeInTheDocument();
    expect(filaReunion.querySelector(".prioridad")).toBeNull();
    expect(within(fila("Revisar el correo del turno")).getByText("15 min")).toBeInTheDocument();
    expect(within(fila("Revisar el correo del turno")).getByText("Alta")).toBeInTheDocument();
    expect(within(fila("Archivar documentos")).queryByText("Media")).not.toBeInTheDocument();
    // Media y sin otros datos: en la lista de datos solo va el registro corto de celular (sin texto:
    // lo pinta el CSS desde `data-registro`); en pantalla amplia el CSS oculta la lista.
    const datos = filaReunion.querySelector(".tira__datos");
    expect([...(datos?.children ?? [])].map((d) => d.className)).toEqual(["tira__registro-corto"]);
    expect(datos?.children[0]).toHaveAttribute("data-registro", "09:00 · 1 h 30 min");
    expect(datos?.textContent).toBe("");
    expect(casilla("Archivar documentos")).toHaveAccessibleName("Archivar documentos sin hora");
    expect(casilla("Reunión diaria")).toHaveAccessibleName("Reunión diaria 09:00 · 1 h 30 min");
    expect(screen.getByText("Archivar documentos")).toHaveAttribute("title", "Archivar documentos");
    // No hay datos inventados: ni frecuencia ni categorías.
    expect(screen.queryByText(/Diaria|Semanal|Mensual/)).not.toBeInTheDocument();
  });

  describe("resumen del encabezado", () => {
    it.each([
      [[reunion, correo], [minuta, bandeja], "Traes 2 atrasadas y 2 pendientes para hoy."],
      [[reunion], [minuta], "Traes 1 atrasada y 1 pendiente para hoy."],
      [[reunion, correo], [], "Tienes 2 pendientes para hoy."],
      [[reunion], [], "Tienes 1 pendiente para hoy."],
      [[], [minuta], "Traes 1 atrasada y nada para hoy."],
      [[completado(reunion)], [minuta, bandeja], "Traes 2 atrasadas; lo de hoy ya está hecho."],
      [[completado(reunion), completado(correo)], [], "Todo lo de hoy está hecho."],
    ])("%#", async (delDia, atras, texto) => {
      await montar({ "GET /api/hoy": vistaHoy(delDia, atras) });
      expect(await screen.findByText(resumen(texto))).toBeInTheDocument();
      expect(screen.queryByText(/\b0 /)).not.toBeInTheDocument();
    });

    it("cuenta las hechas de hoy con singular y plural", async () => {
      await montar({ "GET /api/hoy": vistaHoy([completado(reunion), correo, archivo]) });
      expect(await screen.findByText("1 de 3 de hoy ya está hecha.")).toBeInTheDocument();
    });

    it("sin ninguna hecha no menciona «0 de N»", async () => {
      await montar({ "GET /api/hoy": vistaHoy([reunion, correo]) });
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByText(/de hoy ya/)).not.toBeInTheDocument();
    });
  });

  describe("marcar como terminada", () => {
    it("la fila se muestra completada ANTES de que responda el servidor, y la casilla de esa fila no admite cambios", async () => {
      const respuesta = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion]),
        [PUT(correo)]: () => respuesta.promesa,
        [PUT(reunion)]: { estado: 200, cuerpo: completado(reunion) },
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));

      expect(casilla("Revisar el correo del turno")).toBeChecked();
      expect(within(fila("Revisar el correo del turno")).getByText(/^Hecha/)).toBeInTheDocument();
      // Ocupada al instante; el "Guardando…" visible solo llega si el servidor tarda.
      expect(fila("Revisar el correo del turno")).toHaveAttribute("aria-busy", "true");
      expect(within(fila("Revisar el correo del turno")).queryByText("Guardando…")).not.toBeInTheDocument();
      expect(await within(fila("Revisar el correo del turno")).findByText("Guardando…")).toBeInTheDocument();
      expect(llamadasA(llamadas, PUT(correo))[0].cuerpo).toStrictEqual({ accion: "completar", version: 0 });

      // Otro clic en la misma casilla: no hace nada.
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(casilla("Revisar el correo del turno")).toBeChecked();
      expect(llamadasA(llamadas, PUT(correo))).toHaveLength(1);
      // Las demás filas siguen usables.
      await usuario.click(casilla("Reunión diaria"));
      expect(llamadasA(llamadas, PUT(reunion))).toHaveLength(1);

      // Mientras tanto, el sello no inventa una hora: solo "Hecha".
      expect(within(fila("Revisar el correo del turno")).getByText(/^Hecha/)).toHaveTextContent(/^Hecha$/);
      await act(async () => respuesta.resolver({ estado: 200, cuerpo: completado(correo) }));
      // Guardada, se va de la lista.
      await sinFila("Revisar el correo del turno");
    });

    it("guardada, se va de Hoy, el foco pasa a la que sigue y un aviso ofrece «Deshacer» y «Comentar»", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([correo, reunion, archivo]), [PUT(correo)]: { estado: 200, cuerpo: completado(correo) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      expect(await screen.findByText("«Revisar el correo del turno»: hecha.")).toBeInTheDocument();
      await sinFila("Revisar el correo del turno");
      expect(casilla("Reunión diaria")).toHaveFocus();
      expect(screen.getByRole("button", { name: "Deshacer" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Comentar" })).toBeInTheDocument();
      // El resumen la sigue contando.
      expect(screen.getByText("1 de 3 de hoy ya está hecha.")).toBeInTheDocument();
    });

    it("al marcar la última no queda ninguna lista: el resumen dice que todo está hecho", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: { estado: 200, cuerpo: completado(correo) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await sinFila("Revisar el correo del turno");
      expect(screen.getByText(resumen("Todo lo de hoy está hecho."))).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /^Hoy/ })).not.toBeInTheDocument();
      expect(screen.queryByText("No tienes actividades para hoy")).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    });

    it("lo que ya llega hecho u omitido no se lista, ni en Hoy ni en Atrasadas", async () => {
      await montar({ "GET /api/hoy": vistaHoy([completado(correo), { ...archivo, situacion: "omitida", motivo: "No aplica" }, reunion], [completado(minuta), bandeja]) });
      await screen.findByRole("checkbox", { name: titulo("Reunión diaria") });
      expect(screen.getAllByRole("listitem").filter((li) => li.classList.contains("tira"))).toHaveLength(2);
      expect(casilla("Revisar la bandeja")).toBeInTheDocument();
      for (const t of ["Revisar el correo del turno", "Archivar documentos", "Enviar la minuta"]) expect(screen.queryByText(t)).not.toBeInTheDocument();
      expect(screen.getByText("1 de 3 de hoy ya está hecha; 1 omitida.")).toBeInTheDocument();
    });

    it("«Deshacer» la reabre con la versión que dio el servidor y la fila vuelve con el foco", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion]),
        [PUT(correo)]: [
          { estado: 200, cuerpo: completado(correo, { version: 4 }) },
          { estado: 200, cuerpo: { ...correo, version: 5 } },
        ],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 4 });
      await vi.waitFor(() => expect(casilla("Revisar el correo del turno")).toHaveFocus());
      expect(casilla("Revisar el correo del turno")).not.toBeChecked();
      expect(screen.queryByRole("button", { name: "Deshacer" })).not.toBeInTheDocument();
    });

    it("si «Deshacer» falla por la red, lo dice, la fila sigue hecha y se puede reintentar", async () => {
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion]),
        [PUT(correo)]: [{ estado: 200, cuerpo: completado(correo) }, "red", { estado: 200, cuerpo: { ...correo, version: 2 } }],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
      expect(await screen.findByText("No se pudo conectar con el servidor. Inténtalo de nuevo.", { selector: ":not([role=status])" })).toBeInTheDocument();
      await sinFila("Revisar el correo del turno");
      await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
      await vi.waitFor(() => expect(casilla("Revisar el correo del turno")).not.toBeChecked());
    });

    it("«Comentar» trae la fila con su caja, envía la versión nueva y, guardado, la fila se va otra vez", async () => {
      const hecho = completado(correo, { version: 1 });
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion]),
        [PUT(correo)]: [
          { estado: 200, cuerpo: hecho },
          { estado: 200, cuerpo: { ...hecho, comentario: "Asignadas 6 solicitudes", version: 2 } },
        ],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      const formulario = await comentarDesdeElAviso(usuario);
      expect(fila("Revisar el correo del turno")).toContainElement(formulario);
      expect(campoComentario()).toHaveFocus();
      // El aviso de datos sensibles de la especificación, como ayuda del campo (se lee al enfocarlo).
      expect(campoComentario()).toHaveAccessibleDescription("Lo verá tu jefe de equipo y queda en el historial: no captures datos sensibles.");
      await usuario.type(campoComentario(), "Asignadas 6 solicitudes");
      await usuario.click(within(formulario).getByRole("button", { name: "Guardar comentario" }));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "comentar", comentario: "Asignadas 6 solicitudes", version: 1 });
      await sinFila("Revisar el correo del turno");
      expect(region()).toHaveTextContent("comentario guardado");
      expect(casilla("Reunión diaria")).toHaveFocus();
    });

    it("«Cancelar» cierra el comentario sin llamar a la API y la fila se va", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo, reunion]), [PUT(correo)]: { estado: 200, cuerpo: completado(correo) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.click(screen.getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument();
      await sinFila("Revisar el correo del turno");
      expect(llamadasA(llamadas, PUT(correo))).toHaveLength(1);
      expect(casilla("Reunión diaria")).toHaveFocus();
    });

    it("el contador de caracteres aparece solo cuando faltan pocos", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: { estado: 200, cuerpo: completado(correo) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      const campo = campoComentario();
      expect(campo).toHaveAttribute("maxLength", "1000");
      expect(screen.queryByText(/Quedan/)).not.toBeInTheDocument();
      await usuario.click(campo);
      await usuario.paste("a".repeat(950));
      expect(screen.getByText("Quedan 50 caracteres")).toBeInTheDocument();
    });

    it("con 409 vuelve a pendiente, aparece el aviso y se vuelve a pedir la lista", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([correo, reunion]), vistaHoy([{ ...correo, version: 3 }, reunion])],
        [PUT(correo)]: CONFLICTO,
      });
      const encabezado = await screen.findByRole("heading", { level: 1 });
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(await within(fila("Revisar el correo del turno")).findByText("Alguien más cambió esta actividad. Se actualizó la lista.")).toBeInTheDocument();
      expect(region()).toHaveTextContent("Revisar el correo del turno, 08:30 · 15 min: Alguien más cambió esta actividad. Se actualizó la lista.");
      expect(casilla("Revisar el correo del turno")).not.toBeChecked();
      expect(within(fila("Revisar el correo del turno")).queryByText(/^Hecha/)).not.toBeInTheDocument();
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      // Sin desmontar la pantalla.
      expect(screen.getByRole("heading", { level: 1 })).toBe(encabezado);
    });

    it("con 404 (la serie ya no existe) recarga la lista y avisa aunque la fila desaparezca", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([correo, reunion]), vistaHoy([reunion])],
        [PUT(correo)]: { estado: 404, cuerpo: { error: { codigo: "no_encontrado", mensaje: "No existe" } } },
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      await vi.waitFor(() => expect(screen.queryByRole("checkbox", { name: titulo("Revisar el correo del turno") })).not.toBeInTheDocument());
      expect(screen.getByText("Esta actividad ya no está disponible. Se actualizó la lista.")).toBeInTheDocument();
      expect(region()).toHaveTextContent("Esta actividad ya no está disponible");
    });

    it("un fallo de red revierte la fila y muestra el mensaje junto a ella, sin recargar", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: "red" });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      expect(await within(fila("Revisar el correo del turno")).findByText("No se pudo conectar con el servidor. Inténtalo de nuevo.")).toBeInTheDocument();
      expect(region()).toHaveTextContent("No se pudo conectar con el servidor");
      expect(casilla("Revisar el correo del turno")).not.toBeChecked();
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);
    });

    it("desmarcarla con su comentario abierto llama a reabrir y conserva la nota (como la API)", async () => {
      const hecho = completado(correo, { version: 4, comentario: "Listo" });
      const reabierta = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([{ ...correo, version: 3, comentario: "Listo" }]),
        [PUT(correo)]: [{ estado: 200, cuerpo: hecho }, () => reabierta.promesa],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      expect(campoComentario()).toHaveValue("Listo");
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(casilla("Revisar el correo del turno")).not.toBeChecked();
      // Ya en lo optimista (antes de que responda): reabrir no borra la nota.
      expect(within(fila("Revisar el correo del turno")).getByText("Listo")).toBeInTheDocument();
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 4 });
      await act(async () => reabierta.resolver({ estado: 200, cuerpo: { ...correo, comentario: "Listo", version: 5 } }));
      expect(await screen.findByText(/vuelve a pendiente/)).toBeInTheDocument();
      expect(within(fila("Revisar el correo del turno")).queryByText(/^Hecha/)).not.toBeInTheDocument();
      expect(within(fila("Revisar el correo del turno")).getByText("Listo")).toBeInTheDocument();
    });

    it("una atrasada completada se va de su sección, el resumen se recalcula y «Deshacer» la devuelve ahí", async () => {
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([reunion], [minuta, bandeja]),
        [PUT(bandeja)]: [
          { estado: 200, cuerpo: completado(bandeja) },
          { estado: 200, cuerpo: { ...bandeja, version: 9 } },
        ],
      });
      await screen.findByText(resumen("Traes 2 atrasadas y 1 pendiente para hoy."));
      await usuario.click(casilla("Revisar la bandeja"));
      expect(screen.getByText(resumen("Traes 1 atrasada y 1 pendiente para hoy."))).toBeInTheDocument();
      await sinFila("Revisar la bandeja");
      await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
      const atrasadas = screen.getByRole("region", { name: /Atrasadas/ });
      await vi.waitFor(() => expect(within(atrasadas).getByRole("checkbox", { name: titulo("Revisar la bandeja") })).not.toBeChecked());
      expect(screen.getByText(resumen("Traes 2 atrasadas y 1 pendiente para hoy."))).toBeInTheDocument();
    });
  });

  describe("error y recarga", () => {
    it("error al cargar: «Reintentar» repite la petición", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": ["red", vistaHoy([correo])] });
      const alerta = await screen.findByRole("alert");
      expect(alerta).toHaveTextContent("No se pudo cargar tu lista.");
      // Error de red: entonces sí se pide revisar la conexión; y no afirma lo que no sabe.
      expect(alerta).toHaveTextContent("Revisa tu conexión a la red de la oficina e inténtalo de nuevo.");
      expect(alerta).not.toHaveTextContent("Tus cambios anteriores");
      await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
      expect(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") })).toBeInTheDocument();
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2);
    });

    it("error del servidor (500): muestra su motivo y no culpa a la red", async () => {
      await montar({ "GET /api/hoy": { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Ocurrió un error en el servidor" } } } });
      const alerta = await screen.findByRole("alert");
      expect(alerta).toHaveTextContent("No se pudo cargar tu lista.");
      expect(alerta).toHaveTextContent("Ocurrió un error en el servidor");
      expect(alerta).not.toHaveTextContent("Revisa tu conexión");
      expect(alerta).not.toHaveTextContent("Tus cambios anteriores");
    });

    function volverALaPestana() {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
    }

    it("al volver a la pestaña tras más de 5 minutos se pide la lista en silencio; antes, no", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const { llamadas } = await montar({ "GET /api/hoy": [vistaHoy([correo]), vistaHoy([correo, reunion])] });
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });

      ahora.mockReturnValue(1_000_000 + 4 * 60_000);
      act(() => volverALaPestana());
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);

      ahora.mockReturnValue(1_000_000 + 5 * 60_000 + 1);
      act(() => volverALaPestana());
      expect(await screen.findByRole("checkbox", { name: titulo("Reunión diaria") })).toBeInTheDocument();
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2);
      expect(screen.queryByText("Cargando tus actividades…")).not.toBeInTheDocument();
    });
  });

  it("dos atrasadas del mismo título se distinguen por el nombre accesible de su casilla", async () => {
    const a = atrasada("2026-11-02", { serie_id: 8, titulo: "Actualizar el tablero" });
    const b = atrasada("2026-11-09", { serie_id: 8, titulo: "Actualizar el tablero" });
    await montar({ "GET /api/hoy": vistaHoy([], [a, b]) });
    expect(await screen.findByRole("checkbox", { name: "Actualizar el tablero desde 2 nov · 8 días" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Actualizar el tablero desde 9 nov · ayer" })).toBeInTheDocument();
  });

  describe("plazo de varios días", () => {
    // Hoy es martes 10 nov. Las tres siguen pendientes: aún no llega su vencimiento.
    const informe = item({ serie_id: 20, titulo: "Entregar el informe", hora: "09:00", plazo_dias: 2, vence: "2026-11-11" });
    const inventario = item({ serie_id: 21, titulo: "Cerrar el inventario", hora: "09:00", fecha_original: "2026-11-09", fecha_efectiva: "2026-11-09", plazo_dias: 3, vence: "2026-11-11" });
    const auditoria = item({ serie_id: 22, titulo: "Preparar la auditoria", fecha_original: "2026-11-08", fecha_efectiva: "2026-11-08", plazo_dias: 3, vence: FECHA });

    const registro = (li: HTMLElement) => li.querySelector(".tira > .tira__registro");

    it("el día que empieza, el registro muestra la hora y la casilla dice cuándo vence", async () => {
      await montar({ "GET /api/hoy": vistaHoy([informe]) });
      await screen.findByText("Entregar el informe");
      expect(registro(fila("Entregar el informe"))).toHaveTextContent(/^09:00$/);
      expect(casilla("Entregar el informe")).toHaveAccessibleName("Entregar el informe 09:00, vence el miércoles 11");
    });

    it("los días siguientes, el registro dice «vence mié 11» en vez de la hora (también en celular)", async () => {
      await montar({ "GET /api/hoy": vistaHoy([inventario]) });
      await screen.findByText("Cerrar el inventario");
      const li = fila("Cerrar el inventario");
      expect(registro(li)).toHaveTextContent(/^vence mié 11$/);
      expect(li.querySelector(".tira__registro-corto")).toHaveAttribute("data-registro", "vence mié 11");
      expect(casilla("Cerrar el inventario")).toHaveAccessibleName("Cerrar el inventario 09:00, vence el miércoles 11");
    });

    it("el último día dice «vence hoy» en negritas, sin color de aviso ni marca de atraso", async () => {
      await montar({ "GET /api/hoy": vistaHoy([auditoria]) });
      await screen.findByText("Preparar la auditoria");
      const li = fila("Preparar la auditoria");
      expect(registro(li)).toHaveTextContent(/^vence hoy$/);
      expect(within(li).getByText("vence hoy")).toHaveClass("tira__vence--hoy");
      expect(li.querySelector(".tira__registro-corto")).toHaveAttribute("data-registro", "vence hoy");
      expect(li.querySelector(".marca-atraso")).toBeNull();
      expect(li).not.toHaveClass("tira--atrasada");
      expect(casilla("Preparar la auditoria")).toHaveAccessibleName("Preparar la auditoria sin hora, vence hoy");
    });

    it("marcarla y deshacerlo dentro de su plazo no la vuelve atrasada ni pide otra recarga", async () => {
      const hecha = completado(inventario, { version: 2 });
      const desmarcar = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([inventario]),
        [PUT(inventario)]: [{ estado: 200, cuerpo: hecha }, () => desmarcar.promesa],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Cerrar el inventario") }));
      await vi.waitFor(() => expect(llamadasA(llamadas, PUT(inventario))).toHaveLength(1));
      await sinFila("Cerrar el inventario");
      await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
      // Lo optimista: sigue pendiente dentro de su plazo ("vence mié 11"), no atrasada.
      expect(registro(fila("Cerrar el inventario"))).toHaveTextContent(/^vence mié 11$/);
      await act(async () => desmarcar.resolver({ estado: 200, cuerpo: { ...inventario, version: 3 } }));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(registro(fila("Cerrar el inventario"))).toHaveTextContent(/^vence mié 11$/);
      // Ninguna respuesta la cambió de sección: no hubo recarga silenciosa.
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);
    });

    it("reabrir una omitida dentro de su plazo la deja pendiente («vence mié 11»), no atrasada, y sin recarga", async () => {
      const omitida = { ...inventario, situacion: "omitida" as const, motivo: "Feriado", version: 3 };
      const reabrir = diferida<Simulada>();
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([inventario]), [PUT(inventario)]: [{ estado: 200, cuerpo: omitida }, () => reabrir.promesa] });
      await screen.findByText("Cerrar el inventario");
      await usuario.click(within(fila("Cerrar el inventario")).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Omitir…" }));
      const cuadro = screen.getByRole("dialog", { name: "Omitir esta fecha" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Feriado");
      await usuario.click(within(cuadro).getByRole("button", { name: "Omitir" }));
      await usuario.click(await screen.findByRole("button", { name: "Deshacer" }));
      expect(llamadasA(llamadas, PUT(inventario))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 3 });
      expect(registro(fila("Cerrar el inventario"))).toHaveTextContent(/^vence mié 11$/);
      await act(async () => reabrir.resolver({ estado: 200, cuerpo: { ...inventario, version: 4 } }));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);
    });
  });

  describe("atraso por actividad (una fila por serie)", () => {
    // La serie que nadie atendió: una sola fila en Atrasadas (la del 9 nov), atrasada desde el 27 oct.
    const conciliar = atrasada("2026-11-09", { serie_id: 6, titulo: "Conciliar los accesos", atraso: { desde: "2026-10-27", fechas: 14 } });
    // Hoy toca y la serie trae atraso: no sale en Atrasadas, lo dice su fila de hoy.
    const firewall = item({ serie_id: 7, titulo: "Revisar alertas del firewall", hora: "10:30", duracion_min: 30, atraso: { desde: "2026-11-06", fechas: 4 } });

    /** La anotación de atraso de una fila (la visible; el lector la oye en el registro). */
    const anotacion = (li: HTMLElement) => li.querySelector(".anotacion--atraso");

    it("fila de hoy con atraso dice «Atrasada desde vie 6 nov · 4 fechas sin hacer» y su casilla no va en ámbar", async () => {
      await montar({ "GET /api/hoy": vistaHoy([firewall]) });
      await screen.findByText("Revisar alertas del firewall");
      const li = fila("Revisar alertas del firewall");
      const marca = anotacion(li);
      expect(marca).toHaveTextContent(/^Atrasada desde vie 6 nov\s*·\s*4 fechas sin hacer$/);
      // No se oye dos veces: el lector la recibe en el nombre de la casilla.
      expect(marca).toHaveAttribute("aria-hidden", "true");
      expect(casilla("Revisar alertas del firewall")).toHaveAccessibleName("Revisar alertas del firewall 10:30 · 30 min; atrasada desde 6 nov · 4 fechas sin hacer");
      // El margen sigue siendo su hora y la casilla la de cualquier fila de hoy.
      expect(within(li).getByText("10:30")).toBeInTheDocument();
      expect(li).not.toHaveClass("tira--atrasada");
    });

    it("fila de Atrasadas con atraso usa su desde en el registro y la anotación dice solo las fechas", async () => {
      await montar({ "GET /api/hoy": vistaHoy([], [conciliar]) });
      await screen.findByText("Conciliar los accesos");
      const li = fila("Conciliar los accesos");
      // El margen: "desde 27 oct" (atraso.desde), no la fecha de la fila (9 nov).
      expect(within(li).getByText("27 oct")).toBeInTheDocument();
      // Con la anotación de la racha, el margen no repite los días.
      expect(within(li).queryByText("14 días")).not.toBeInTheDocument();
      expect(within(li).queryByText("9 nov")).not.toBeInTheDocument();
      expect(within(li).queryByText("ayer")).not.toBeInTheDocument();
      const marca = anotacion(li);
      expect(marca).toHaveTextContent(/^14 fechas sin hacer$/);
      expect(marca).toHaveAttribute("aria-hidden", "true");
      expect(casilla("Conciliar los accesos")).toHaveAccessibleName("Conciliar los accesos atrasada desde 27 oct · 14 fechas sin hacer");
    });

    it("una sola fecha sin hacer va en singular", async () => {
      const ayer = { ...firewall, atraso: { desde: "2026-11-09", fechas: 1 } };
      await montar({ "GET /api/hoy": vistaHoy([ayer]) });
      await screen.findByText("Revisar alertas del firewall");
      expect(anotacion(fila("Revisar alertas del firewall"))).toHaveTextContent(/^Atrasada desde lun 9 nov\s*·\s*1 fecha sin hacer$/);
      expect(casilla("Revisar alertas del firewall")).toHaveAccessibleName("Revisar alertas del firewall 10:30 · 30 min; atrasada desde 9 nov · 1 fecha sin hacer");
    });

    it("sin atraso no hay marca y el registro no cambia", async () => {
      await montar({ "GET /api/hoy": vistaHoy([reunion], [minuta]) });
      await screen.findByText("Reunión diaria");
      expect(document.querySelector(".anotacion--atraso")).not.toBeInTheDocument();
      expect(screen.queryByText(/sin hacer/)).not.toBeInTheDocument();
      expect(casilla("Reunión diaria")).toHaveAccessibleName("Reunión diaria 09:00 · 1 h 30 min");
      expect(casilla("Enviar la minuta")).toHaveAccessibleName("Enviar la minuta desde 2 nov · 8 días");
    });

    it("la frase cuenta filas de Atrasadas: la de hoy con atraso no suma", async () => {
      await montar({ "GET /api/hoy": vistaHoy([firewall], [conciliar]) });
      expect(await screen.findByText(resumen("Traes 1 atrasada y 1 pendiente para hoy."))).toBeInTheDocument();
    });

    it("marcar la de hoy es retomar: el atraso deja de mostrarse ya, y el aviso no lo repite", async () => {
      const respuesta = diferida<Simulada>();
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([firewall]), [PUT(firewall)]: () => respuesta.promesa });
      await screen.findByText("Revisar alertas del firewall");
      expect(anotacion(fila("Revisar alertas del firewall"))).toBeInTheDocument();
      await usuario.click(casilla("Revisar alertas del firewall"));
      expect(anotacion(fila("Revisar alertas del firewall"))).not.toBeInTheDocument();
      await act(async () => respuesta.resolver({ estado: 200, cuerpo: completado(firewall, { atraso: null }) }));
      // Con racha lo dice el aviso, y solo él: la región de las filas no anuncia otra cosa a la vez.
      expect(await screen.findByText(/hecha la de hoy/)).toHaveTextContent("sin resolver");
      expect(region()).toBeEmptyDOMElement();
    });

    // La respuesta de un PUT trae `atraso: null` (la API no calcula la racha ahí): mientras la
    // fila siga abierta, se conserva el atraso de la última carga de Hoy.
    describe("las respuestas del servidor no borran el atraso de una fila abierta", () => {
      const PUT_SUB = (i: { serie_id: number; fecha_original: string }, id: number) => `${PUT(i)}/subtareas/${id}`;
      const conSubtarea = { ...conciliar, subtareas: [{ id: 61, titulo: "Revisar las altas", hecha: false }] };

      it("en Atrasadas, tras marcar una subtarea el margen sigue en atraso.desde y la anotación se queda", async () => {
        const { usuario } = await montar({
          "GET /api/hoy": vistaHoy([], [conSubtarea]),
          [PUT_SUB(conSubtarea, 61)]: { estado: 200, cuerpo: { ...conSubtarea, version: 1, atraso: null, subtareas: [{ id: 61, titulo: "Revisar las altas", hecha: true }] } },
        });
        await screen.findByText("Conciliar los accesos");
        await usuario.click(within(fila("Conciliar los accesos")).getByRole("button", { name: "Subtareas: 0 de 1" }));
        await usuario.click(screen.getByRole("checkbox", { name: "Revisar las altas" }));
        await vi.waitFor(() => expect(within(fila("Conciliar los accesos")).getByRole("button", { name: "Subtareas: 1 de 1" })).toBeInTheDocument());
        await vi.waitFor(() => expect(within(fila("Conciliar los accesos")).queryByText("Guardando…")).not.toBeInTheDocument());
        const li = fila("Conciliar los accesos");
        expect(within(li).getByText("27 oct")).toBeInTheDocument();
        // Con la anotación de la racha, el margen no repite los días.
      expect(within(li).queryByText("14 días")).not.toBeInTheDocument();
        expect(anotacion(li)).toHaveTextContent(/^14 fechas sin hacer$/);
        expect(casilla("Conciliar los accesos")).toHaveAccessibleName("Conciliar los accesos atrasada desde 27 oct · 14 fechas sin hacer");
      });

      it("marcar una subtarea en la fila de hoy con atraso la conserva", async () => {
        const hoyConSubtarea = { ...firewall, subtareas: [{ id: 71, titulo: "Revisar los registros", hecha: false }] };
        const { usuario } = await montar({
          "GET /api/hoy": vistaHoy([hoyConSubtarea]),
          [PUT_SUB(hoyConSubtarea, 71)]: { estado: 200, cuerpo: { ...hoyConSubtarea, version: 1, atraso: null, subtareas: [{ id: 71, titulo: "Revisar los registros", hecha: true }] } },
        });
        await screen.findByText("Revisar alertas del firewall");
        await usuario.click(within(fila("Revisar alertas del firewall")).getByRole("button", { name: "Subtareas: 0 de 1" }));
        await usuario.click(screen.getByRole("checkbox", { name: "Revisar los registros" }));
        await vi.waitFor(() => expect(within(fila("Revisar alertas del firewall")).queryByText("Guardando…")).not.toBeInTheDocument());
        expect(within(fila("Revisar alertas del firewall")).getByRole("button", { name: "Subtareas: 1 de 1" })).toBeInTheDocument();
        expect(anotacion(fila("Revisar alertas del firewall"))).toHaveTextContent(/^Atrasada desde vie 6 nov\s*·\s*4 fechas sin hacer$/);
      });

      it("guardar un comentario en una fila abierta con atraso la conserva", async () => {
        const { usuario } = await montar({
          "GET /api/hoy": vistaHoy([firewall]),
          [PUT(firewall)]: { estado: 200, cuerpo: { ...firewall, comentario: "Falta revisar el nodo 2", version: 1, atraso: null } },
        });
        await screen.findByText("Revisar alertas del firewall");
        await usuario.click(within(fila("Revisar alertas del firewall")).getByRole("button", { name: /^Acciones de «/ }));
        await usuario.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Comentar" }));
        const formulario = within(fila("Revisar alertas del firewall")).getByRole("form", { name: "Comentario" });
        await usuario.type(within(formulario).getByLabelText("Comentario"), "Falta revisar el nodo 2");
        await usuario.click(within(formulario).getByRole("button", { name: "Guardar comentario" }));
        expect(await within(fila("Revisar alertas del firewall")).findByText("Falta revisar el nodo 2")).toBeInTheDocument();
        expect(anotacion(fila("Revisar alertas del firewall"))).toHaveTextContent(/^Atrasada desde vie 6 nov\s*·\s*4 fechas sin hacer$/);
        expect(casilla("Revisar alertas del firewall")).toHaveAccessibleName("Revisar alertas del firewall 10:30 · 30 min; atrasada desde 6 nov · 4 fechas sin hacer");
      });

      it("completar y luego reabrir la de hoy devuelve «Atrasada desde … · N fechas sin hacer»", async () => {
        let veces = 0;
        const { usuario } = await montar({
          "GET /api/hoy": vistaHoy([firewall]),
          [PUT(firewall)]: () => {
            veces += 1;
            const cuerpo = veces === 1 ? completado(firewall, { atraso: null }) : { ...firewall, version: 2, atraso: null };
            return Promise.resolve({ estado: 200, cuerpo });
          },
        });
        await screen.findByText("Revisar alertas del firewall");
        await usuario.click(casilla("Revisar alertas del firewall"));
        await screen.findByText(/hecha la de hoy/);
        await sinFila("Revisar alertas del firewall");
        await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
        await screen.findByText(/vuelve a pendiente/);
        expect(casilla("Revisar alertas del firewall")).not.toBeChecked();
        expect(anotacion(fila("Revisar alertas del firewall"))).toHaveTextContent(/^Atrasada desde vie 6 nov\s*·\s*4 fechas sin hacer$/);
      });
    });
  });

  it("hay una sola región viva: sin role=status en las filas ni aria-live en el resumen", async () => {
    const respuesta = diferida<Simulada>();
    const { usuario } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: () => respuesta.promesa });
    await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
    // La de la pantalla y la del aviso, que sin aviso está vacía.
    expect(screen.getAllByRole("status")).toHaveLength(2);
    expect(document.querySelectorAll("[aria-live]")).toHaveLength(0);
    await act(async () => respuesta.resolver({ estado: 200, cuerpo: completado(correo) }));
    // Lo dice solo el aviso.
    expect(region()).toBeEmptyDOMElement();
    expect(screen.getByText("«Revisar el correo del turno»: hecha.").closest("[role=status]")).not.toBeNull();
  });

  describe("recargas que se cruzan con cambios de fila", () => {
    /** GET /api/hoy con respuestas en orden; la marcada con `null` queda en vuelo hasta `soltar`. */
    function getsEnOrden(respuestas: (Simulada | null)[]) {
      const enVuelo = diferida<Simulada>();
      let vez = 0;
      const manejador = () => {
        const r = respuestas[Math.min(vez, respuestas.length - 1)];
        vez += 1;
        return r ?? enVuelo.promesa;
      };
      return { manejador, soltar: enVuelo.resolver };
    }

    it("secuencia del revisor: el GET viejo no deshace a A ni provoca un 409 espurio, y la lista converge", async () => {
      const hechoA = completado(correo, { version: 1 });
      const gets = getsEnOrden([vistaHoy([correo, reunion]), null, vistaHoy([hechoA, { ...reunion, version: 5 }])]);
      const putA = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": gets.manejador,
        [PUT(correo)]: [() => putA.promesa, { estado: 200, cuerpo: { ...correo, version: 2 } }],
        [PUT(reunion)]: CONFLICTO,
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await usuario.click(casilla("Reunión diaria"));
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      await act(async () => putA.resolver({ estado: 200, cuerpo: hechoA }));
      await sinFila("Revisar el correo del turno");
      // Llega la recarga que salió ANTES de la respuesta del PUT, con A todavía pendiente: no vuelve.
      await act(async () => gets.soltar(vistaHoy([correo, { ...reunion, version: 5 }])));
      expect(screen.queryByRole("checkbox", { name: titulo("Revisar el correo del turno") })).not.toBeInTheDocument();
      // Se conservó una fila: UNA recarga más para converger, y ninguna después.
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(3));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(3);
      await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 1 });
    });

    it("con visibilitychange: la recarga que sale antes del clic no deshace la fila", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const hechoA = completado(correo, { version: 1 });
      const gets = getsEnOrden([vistaHoy([correo]), null, vistaHoy([hechoA])]);
      const { usuario, llamadas } = await montar({ "GET /api/hoy": gets.manejador, [PUT(correo)]: { estado: 200, cuerpo: hechoA } });
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
      ahora.mockReturnValue(1_000_000 + 6 * 60_000);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2);
      await usuario.click(casilla("Revisar el correo del turno"));
      await sinFila("Revisar el correo del turno");
      await act(async () => gets.soltar(vistaHoy([correo])));
      expect(screen.queryByRole("checkbox", { name: titulo("Revisar el correo del turno") })).not.toBeInTheDocument();
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(3));
    });

    it("si falla, la fila vuelve al estado más reciente del servidor (el de una recarga intermedia)", async () => {
      const gets = getsEnOrden([vistaHoy([correo, reunion]), vistaHoy([{ ...correo, version: 3 }, { ...reunion, version: 5 }])]);
      const putA = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": gets.manejador,
        [PUT(correo)]: [() => putA.promesa, { estado: 200, cuerpo: completado(correo, { version: 4 }) }],
        [PUT(reunion)]: CONFLICTO,
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await usuario.click(casilla("Reunión diaria"));
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      await act(async () => putA.resolver("red"));
      expect(casilla("Revisar el correo del turno")).not.toBeChecked();
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "completar", version: 3 });
    });

    /** Dispara la recarga silenciosa por `visibilitychange` (más de 5 minutos después). */
    function recargarAlVolver(ahora: { mockReturnValue(v: number): unknown }) {
      ahora.mockReturnValue(1_000_000 + 6 * 60_000);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
    }

    const atrasadasEnPantalla = () =>
      within(screen.getByRole("region", { name: /Atrasadas/ }))
        .getAllByRole("checkbox")
        .map((c) => c.closest("li")?.querySelector(".tira__titulo")?.textContent);

    it("una atrasada reabierta mientras sale un GET que ya no la trae sigue en su lugar y luego queda como diga el servidor", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const hecha = completado(minuta);
      const gets = getsEnOrden([vistaHoy([reunion], [minuta, bandeja]), null, vistaHoy([reunion], [{ ...minuta, version: 2 }, bandeja])]);
      const putA = diferida<Simulada>();
      const { usuario, llamadas } = await montar({ "GET /api/hoy": gets.manejador, [PUT(minuta)]: [{ estado: 200, cuerpo: hecha }, () => putA.promesa] });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Enviar la minuta") }));
      await sinFila("Enviar la minuta");
      recargarAlVolver(ahora);
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2);
      await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
      expect(llamadasA(llamadas, PUT(minuta))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 1 });
      // La recarga salió antes del cambio y ya no la trae (en el servidor estaba resuelta).
      await act(async () => gets.soltar(vistaHoy([reunion], [bandeja])));
      expect(casilla("Enviar la minuta")).not.toBeChecked();
      expect(atrasadasEnPantalla()).toEqual(["Enviar la minuta", "Revisar la bandeja"]);
      await act(async () => putA.resolver({ estado: 200, cuerpo: { ...minuta, version: 2 } }));
      // Se conservó: cuenta para la recarga de convergencia.
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(3));
      await vi.waitFor(() => expect(atrasadasEnPantalla()).toEqual(["Enviar la minuta", "Revisar la bandeja"]));
      expect(casilla("Enviar la minuta")).not.toBeChecked();
      await usuario.click(casilla("Enviar la minuta"));
      expect(llamadasA(llamadas, PUT(minuta))[2].cuerpo).toStrictEqual({ accion: "completar", version: 2 });
    });

    it("una atrasada completada que el GET ya no trae sigue visible con su comentario abierto hasta la convergencia", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const segunda = diferida<Simulada>();
      const convergencia = diferida<Simulada>();
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([reunion], [minuta]), () => segunda.promesa, () => convergencia.promesa],
        [PUT(minuta)]: { estado: 200, cuerpo: completado(minuta) },
      });
      await screen.findByRole("checkbox", { name: titulo("Enviar la minuta") });
      recargarAlVolver(ahora);
      await usuario.click(casilla("Enviar la minuta"));
      await comentarDesdeElAviso(usuario);
      await act(async () => segunda.resolver(vistaHoy([reunion], [])));
      expect(casilla("Enviar la minuta")).toBeChecked();
      expect(screen.getByRole("form", { name: "Comentario" })).toBeInTheDocument();
      // Se conservó: hay recarga de convergencia; mientras no responde, todo sigue igual.
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(3));
      expect(screen.getByRole("form", { name: "Comentario" })).toBeInTheDocument();
      await act(async () => convergencia.resolver(vistaHoy([reunion], [])));
      await vi.waitFor(() => expect(screen.queryByRole("checkbox", { name: titulo("Enviar la minuta") })).not.toBeInTheDocument());
      expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument();
    });

    it("si una recarga ya no trae la atrasada hecha, «Comentar» abre su detalle", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const { usuario, llamadas } = await montar({ "GET /api/hoy": [vistaHoy([reunion], [minuta]), vistaHoy([reunion], [])], [PUT(minuta)]: { estado: 200, cuerpo: completado(minuta) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Enviar la minuta") }));
      await sinFila("Enviar la minuta");
      recargarAlVolver(ahora);
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      await usuario.click(screen.getByRole("button", { name: "Comentar" }));
      expect(rutaActual()).toBe("/actividad/4");
    });
  });

  describe("comentar lo recién hecho", () => {
    it("marcar una fila con nota no manda comentario y la nota sigue ahí antes y después de la respuesta", async () => {
      const conNota = { ...correo, comentario: "Falta el respaldo", version: 1 };
      const respuesta = diferida<Simulada>();
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([conNota]), [PUT(correo)]: () => respuesta.promesa });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      expect(llamadasA(llamadas, PUT(correo))[0].cuerpo).toStrictEqual({ accion: "completar", version: 1 });
      // Optimista: ya marcada y con su nota.
      expect(casilla("Revisar el correo del turno")).toBeChecked();
      expect(within(fila("Revisar el correo del turno")).getByText("Falta el respaldo")).toBeInTheDocument();
      // La API conserva la nota al completar sin comentario.
      await act(async () => respuesta.resolver({ estado: 200, cuerpo: completado(correo, { comentario: "Falta el respaldo", version: 2 }) }));
      // La caja empieza con la nota, para editarla o quitarla.
      const formulario = await comentarDesdeElAviso(usuario);
      expect(campoComentario()).toHaveValue("Falta el respaldo");
      await usuario.click(within(formulario).getByRole("button", { name: "Cancelar" }));
      expect(llamadasA(llamadas, PUT(correo))).toHaveLength(1);
    });

    it("vaciar el comentario de una fila con nota y guardar manda comentario vacío y la borra", async () => {
      const conNota = completado(correo, { comentario: "Falta el respaldo", version: 2 });
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": vistaHoy([{ ...correo, comentario: "Falta el respaldo", version: 1 }]),
        [PUT(correo)]: [
          { estado: 200, cuerpo: conNota },
          { estado: 200, cuerpo: { ...conNota, comentario: null, version: 3 } },
        ],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.clear(campoComentario());
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "comentar", comentario: "", version: 2 });
      await vi.waitFor(() => expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument());
      expect(region()).toHaveTextContent("comentario borrado");
    });

    it("guardar vacío el comentario de una fila sin nota solo lo cierra, sin llamar a la API", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: { estado: 200, cuerpo: completado(correo) } });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      expect(campoComentario()).toHaveValue("");
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument();
      expect(llamadasA(llamadas, PUT(correo))).toHaveLength(1);
    });

    it("mientras se guarda, la fila está guardando y su casilla no admite cambios", async () => {
      const guardado = diferida<Simulada>();
      const hecho = completado(correo);
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: [{ estado: 200, cuerpo: hecho }, () => guardado.promesa] });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.type(campoComentario(), "Listo");
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      expect(await within(fila("Revisar el correo del turno")).findByText("Guardando…", { selector: ".tira__guardando" })).toBeInTheDocument();
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(casilla("Revisar el correo del turno")).toBeChecked();
      expect(llamadasA(llamadas, PUT(correo))).toHaveLength(2);
      await act(async () => guardado.resolver({ estado: 200, cuerpo: { ...hecho, comentario: "Listo", version: 2 } }));
      await sinFila("Revisar el correo del turno");
    });

    it("con 409 al guardar: aviso junto a la fila, recarga y se conserva lo escrito", async () => {
      const hecho = completado(correo);
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([correo]), vistaHoy([{ ...hecho, version: 2 }])],
        [PUT(correo)]: [{ estado: 200, cuerpo: hecho }, CONFLICTO],
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.type(campoComentario(), "Revisado");
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      expect(await within(fila("Revisar el correo del turno")).findByText("Alguien más cambió esta actividad. Se actualizó la lista.")).toBeInTheDocument();
      await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
      expect(campoComentario()).toHaveValue("Revisado");
      expect(casilla("Revisar el correo del turno")).toBeChecked();
    });

    it("con fallo de red al guardar: aviso junto a la fila y se conserva lo escrito, sin recargar", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: [{ estado: 200, cuerpo: completado(correo) }, "red"] });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.type(campoComentario(), "Revisado");
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      expect(await within(fila("Revisar el correo del turno")).findByText("No se pudo conectar con el servidor. Inténtalo de nuevo.")).toBeInTheDocument();
      expect(campoComentario()).toHaveValue("Revisado");
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);
    });

    /** Marca A, escribe su comentario y lo envía (queda en vuelo); luego marca B. */
    async function guardarAyMarcarB() {
      const guardado = diferida<Simulada>();
      const hecho = completado(correo);
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion, archivo]),
        [PUT(correo)]: [{ estado: 200, cuerpo: hecho }, () => guardado.promesa],
        [PUT(reunion)]: { estado: 200, cuerpo: completado(reunion) },
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      await usuario.type(campoComentario(), "Listo");
      await usuario.click(screen.getByRole("button", { name: "Guardar comentario" }));
      await usuario.click(casilla("Reunión diaria"));
      await sinFila("Reunión diaria");
      const textoA = () => screen.queryByRole("textbox", { name: "Comentario" });
      return { guardado, hecho, textoA };
    }

    it("marcar otra fila mientras se guarda el comentario no lo desmonta; si falla, conserva lo escrito", async () => {
      const { guardado, textoA } = await guardarAyMarcarB();
      expect(textoA()).toHaveValue("Listo");
      await act(async () => guardado.resolver("red"));
      expect(await within(fila("Revisar el correo del turno")).findByText("No se pudo conectar con el servidor. Inténtalo de nuevo.")).toBeInTheDocument();
      expect(textoA()).toHaveValue("Listo");
    });

    it("si el guardado termina bien mientras la persona está en otra fila, el foco no se mueve", async () => {
      const { guardado, hecho, textoA } = await guardarAyMarcarB();
      // B se fue al guardarse: el foco quedó en la que sigue.
      expect(casilla("Archivar documentos")).toHaveFocus();
      await act(async () => guardado.resolver({ estado: 200, cuerpo: { ...hecho, comentario: "Listo", version: 2 } }));
      await sinFila("Revisar el correo del turno");
      expect(textoA()).not.toBeInTheDocument();
      expect(casilla("Archivar documentos")).toHaveFocus();
      // El aviso de B sigue ahí.
      expect(screen.getByText("«Reunión diaria»: hecha.")).toBeInTheDocument();
    });

    it("se cierra si, tras una recarga, la fila ya no es de quien mira", async () => {
      const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
      const { usuario } = await montar({
        "GET /api/hoy": [vistaHoy([correo]), vistaHoy([{ ...completado(correo), puede_resolver: false }])],
        [PUT(correo)]: { estado: 200, cuerpo: completado(correo) },
      });
      await usuario.click(await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") }));
      await comentarDesdeElAviso(usuario);
      ahora.mockReturnValue(1_000_000 + 6 * 60_000);
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
      act(() => document.dispatchEvent(new Event("visibilitychange")));
      await vi.waitFor(() => expect(screen.queryByRole("form", { name: "Comentario" })).not.toBeInTheDocument());
    });
  });


  describe("ausencias y suplencias", () => {
    it("hoy_muestra_nota_de_ausente", async () => {
      // El martes 10 de noviembre, ausente hasta el viernes 13; debajo, lo atrasado de antes.
      await montar({ "GET /api/hoy": vistaHoy([], [minuta], FECHA, { ausente_hasta: "2026-11-13" }) });
      const nota = await screen.findByText("Estás ausente hasta el vie 13. Tus actividades están pausadas o las cubre alguien más.");
      const atrasadas = screen.getByRole("region", { name: /Atrasadas/ });
      expect(within(atrasadas).getByRole("checkbox", { name: titulo("Enviar la minuta") })).toBeInTheDocument();
      // La nota va antes de la lista.
      expect(nota.compareDocumentPosition(atrasadas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("sin ausencia no hay nota", async () => {
      await montar({ "GET /api/hoy": vistaHoy([correo]) });
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
      expect(screen.queryByText(/Estás ausente/)).not.toBeInTheDocument();
    });

    it("fila_cubierta_dice_cubre_a", async () => {
      const cubierta = item({ serie_id: 30, titulo: "Reporte diario de caja", a_cargo: aCargoDe(2, "Laura Méndez"), cubre_a: "Laura Méndez" });
      await montar({ "GET /api/hoy": vistaHoy([correo, cubierta]) });
      await screen.findByRole("checkbox", { name: titulo("Reporte diario de caja") });
      const li = fila("Reporte diario de caja");
      // En texto, no solo con color; la fila de la titular no repite su nombre aparte.
      expect(within(li).getByText("Cubre a Laura")).toBeInTheDocument();
      expect(within(li).queryByText("Laura Méndez")).not.toBeInTheDocument();
      expect(within(fila("Revisar el correo del turno")).queryByText(/Cubre a/)).not.toBeInTheDocument();
    });

    it("viendo al equipo, la fila cubierta dice «Ana cubre a Laura»", async () => {
      const cubierta = item({ serie_id: 30, titulo: "Reporte diario de caja", a_cargo: aCargoDe(2, "Laura Méndez"), cubre_a: "Laura Méndez", cubierta_por_nombre: "Ana López", puede_resolver: false });
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE, "GET /api/hoy": vistaHoy([correo]), "GET /api/hoy?equipo=1": vistaHoy([correo, cubierta]) });
      const { usuario } = renderizarApp("/");
      const lista = await screen.findByRole("combobox", { name: "Viendo" });
      await within(lista).findByRole("option", { name: "Diego Robles" });
      await usuario.selectOptions(lista, "Todo el equipo");
      const titulo = await screen.findByRole("link", { name: "Reporte diario de caja" });
      const li = titulo.closest("li.tira") as HTMLElement;
      expect(within(li).getByText("Ana cubre a Laura")).toBeInTheDocument();
      // La frase ya dice de quién es: sin el dato aparte de la titular.
      expect(within(li).queryByText("Laura Méndez")).not.toBeInTheDocument();
    });

    it("hoy_jefe_enlaza_solicitudes_por_revisar", async () => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE, "GET /api/hoy": vistaHoy([correo], [], FECHA, { ausencias_por_revisar: 1 }) });
      const { usuario } = renderizarApp("/");
      const enlace = await screen.findByRole("link", { name: "1 solicitud de ausencia por revisar" });
      expect(enlace).toHaveAttribute("href", "/administracion#ausencias");
      await usuario.click(enlace);
      expect(rutaActual()).toBe("/administracion");
    });

    it.each([
      [0, null],
      [2, "2 solicitudes de ausencia por revisar"],
      [null, null],
    ])("plural_de_solicitudes (%s)", async (cuantas, texto) => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/personas": PERSONAS_JEFE, "GET /api/hoy": vistaHoy([correo], [], FECHA, { ausencias_por_revisar: cuantas }) });
      renderizarApp("/");
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
      if (texto) expect(screen.getByRole("link", { name: texto })).toHaveAttribute("href", "/administracion#ausencias");
      else expect(screen.queryByText(/de ausencia por revisar/)).not.toBeInTheDocument();
    });
  });

  describe("recordatorio del respaldo", () => {
    it.each([
      ["nunca", "Todavía no se ha bajado ningún respaldo"],
      ["vencido", "Hace más de 30 días que no se baja un respaldo"],
    ] as const)("hoy_admin_enlaza_al_respaldo (%s)", async (atraso, texto) => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN }, "GET /api/personas": PERSONAS_ADMIN, "GET /api/hoy": vistaHoy([correo], [], FECHA, { respaldo_atrasado: atraso }) });
      const { usuario } = renderizarApp("/");
      const enlace = await screen.findByRole("link", { name: texto });
      expect(enlace).toHaveAttribute("href", "/administracion#respaldo");
      await usuario.click(enlace);
      expect(rutaActual()).toBe("/administracion");
    });

    it("hoy_admin_enlaza_al_respaldo (null): sin respaldo atrasado no se ve nada", async () => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN }, "GET /api/personas": PERSONAS_ADMIN, "GET /api/hoy": vistaHoy([correo]) });
      renderizarApp("/");
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
      expect(screen.queryByText(/respaldo/)).not.toBeInTheDocument();
    });
  });

  describe("franja de avisos con problema", () => {
    const alerta = { codigo: "claves_vapid", mensaje: "Las claves de notificaciones no corresponden", desde: "2026-11-10T15:00:00Z" };

    async function montarAdmin(avisos_alerta: typeof alerta | null) {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_ADMIN }, "GET /api/personas": PERSONAS_ADMIN, "GET /api/hoy": vistaHoy([correo], [minuta], FECHA, { avisos_alerta }) });
      const app = renderizarApp("/");
      await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
      return app;
    }

    const franja = () => document.querySelector<HTMLElement>(".franja-avisos");

    it("franja_con_alerta", async () => {
      const { usuario } = await montarAdmin(alerta);
      const enlace = screen.getByRole("link", { name: "Ver estado" });
      expect(enlace).toHaveAttribute("href", "/administracion#avisos");
      expect(franja()).toHaveTextContent("Los avisos tienen un problema: Las claves de notificaciones no corresponden. Ver estado");
      expect(franja()).toContainElement(enlace);
      for (const lista of [/Atrasadas/, /^Hoy/]) {
        expect(franja()!.compareDocumentPosition(screen.getByRole("region", { name: lista })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      await usuario.click(enlace);
      expect(rutaActual()).toBe("/administracion");
      expect(anclaActual()).toBe("#avisos");
    });

    it("sin_alerta_sin_franja", async () => {
      await montarAdmin(null);
      expect(screen.queryByText(/Los avisos tienen un problema/)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Ver estado" })).not.toBeInTheDocument();
    });

    it("sin_boton_de_cerrar", async () => {
      await montarAdmin(alerta);
      expect(franja()).not.toBeNull();
      expect(within(franja()!).queryByRole("button")).not.toBeInTheDocument();
    });
  });

  it("al desmontar, deja de escuchar visibilitychange", async () => {
    const ahora = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { usuario, llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]), "POST /api/series/vista-previa": previa([]) });
    await screen.findByRole("checkbox", { name: titulo("Revisar el correo del turno") });
    await usuario.click(screen.getByRole("link", { name: "Nueva actividad" }));
    expect(rutaActual()).toBe("/nueva");
    ahora.mockReturnValue(1_000_000 + 10 * 60_000);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);
  });

  describe("lo que se ve después de cada acción", () => {
    const manana = { ...correo, fecha_efectiva: "2026-11-11", pospuesta: true, motivo: "Falta Sistemas", version: 1 };

    async function posponerCorreo(usuario: Awaited<ReturnType<typeof montar>>["usuario"]) {
      await usuario.click(within(fila("Revisar el correo del turno")).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Posponer…" }));
      const cuadro = screen.getByRole("dialog", { name: "Posponer" });
      await usuario.type(within(cuadro).getByLabelText("Motivo"), "Falta Sistemas");
      await usuario.click(within(cuadro).getByRole("button", { name: "Posponer" }));
    }

    it("posponer deja un aviso con «Deshacer» y «Ver»; deshacer trae la fila de vuelta con el foco", async () => {
      const { usuario, llamadas } = await montar({
        "GET /api/hoy": [vistaHoy([correo, reunion]), vistaHoy([{ ...correo, version: 2 }, reunion])],
        [PUT(correo)]: [
          { estado: 200, cuerpo: manana },
          { estado: 200, cuerpo: { ...correo, version: 2 } },
        ],
      });
      await screen.findByRole("heading", { level: 1 });
      await posponerCorreo(usuario);
      expect(await screen.findByText("«Revisar el correo del turno» pospuesta al mié 11 nov.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Ver" })).toBeInTheDocument();
      expect(casilla("Reunión diaria")).toHaveFocus();
      await usuario.click(screen.getByRole("button", { name: "Deshacer" }));
      expect(llamadasA(llamadas, PUT(correo))[1].cuerpo).toStrictEqual({ accion: "reabrir", version: 1 });
      await vi.waitFor(() => expect(casilla("Revisar el correo del turno")).toHaveFocus());
      expect(screen.queryByRole("button", { name: "Deshacer" })).not.toBeInTheDocument();
    });

    it("«Ver» del aviso abre el detalle", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([correo]), [PUT(correo)]: { estado: 200, cuerpo: manana } });
      await screen.findByRole("heading", { level: 1 });
      await posponerCorreo(usuario);
      await usuario.click(await screen.findByRole("button", { name: "Ver" }));
      expect(rutaActual()).toBe("/actividad/1");
    });

    const racha = atrasada("2026-11-09", { serie_id: 9, titulo: "Conciliar", atraso: { desde: "2026-10-27", fechas: 14 } });

    it("una fila con racha avisa antes qué fecha salda y después cuántas quedan sin resolver", async () => {
      const { usuario } = await montar({ "GET /api/hoy": vistaHoy([], [racha]), [PUT(racha)]: { estado: 200, cuerpo: completado(racha, { atraso: null }) } });
      await screen.findByText("Conciliar");
      expect(casilla("Conciliar")).toHaveAccessibleDescription("Marcar salda solo la del lun 9 nov");
      await usuario.click(casilla("Conciliar"));
      expect(await screen.findByText("«Conciliar»: hecha la del lun 9 nov. 13 fechas quedaron sin resolver.")).toBeInTheDocument();
      expect(screen.queryByText(/^Marcar salda/)).not.toBeInTheDocument();
      await sinFila("Conciliar");
      expect(screen.queryByRole("region", { name: /Atrasadas/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Deshacer" })).toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "Verlas" }));
      expect(rutaActual()).toBe("/seguimiento");
    });

    it("lo escrito no se pierde al marcar otra fila ni al marcar esa misma", async () => {
      const { usuario } = await montar({
        "GET /api/hoy": vistaHoy([correo, reunion]),
        [PUT(correo)]: { estado: 200, cuerpo: completado(correo) },
        [PUT(reunion)]: { estado: 200, cuerpo: completado(reunion) },
      });
      await screen.findByRole("heading", { level: 1 });
      await usuario.click(within(fila("Revisar el correo del turno")).getByRole("button", { name: /^Acciones de «/ }));
      await usuario.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Comentar" }));
      await usuario.type(campoComentario(), "A medias");
      await usuario.click(casilla("Reunión diaria"));
      await sinFila("Reunión diaria");
      expect(campoComentario()).toHaveValue("A medias");
      await usuario.click(casilla("Revisar el correo del turno"));
      expect(await screen.findByText("«Revisar el correo del turno»: hecha.")).toBeInTheDocument();
      expect(casilla("Revisar el correo del turno")).toBeChecked();
      expect(campoComentario()).toHaveValue("A medias");
    });

    it.each([
      [[completado(reunion), { ...correo, situacion: "omitida" as const }], [], "De hoy no queda nada pendiente: 1 hecha y 1 omitida."],
      [[{ ...correo, situacion: "omitida" as const }], [minuta], "Traes 1 atrasada; de hoy no queda nada pendiente: 1 omitida."],
    ])("con omitidas no dice que todo está hecho (%#)", async (delDia, atras, texto) => {
      await montar({ "GET /api/hoy": vistaHoy(delDia, atras) });
      expect(await screen.findByText(resumen(texto))).toBeInTheDocument();
    });

    it("los recordatorios de administración van juntos, bajo las listas", async () => {
      await montar({ "GET /api/hoy": { estado: 200, cuerpo: { ...(vistaHoy([correo]) as { cuerpo: object }).cuerpo, ausencias_por_revisar: 2, respaldo_atrasado: "nunca" } } });
      const enlace = await screen.findByRole("link", { name: "2 solicitudes de ausencia por revisar" });
      const nota = enlace.closest(".recordatorios")!;
      expect(within(nota as HTMLElement).getByRole("link", { name: "Todavía no se ha bajado ningún respaldo" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: /Hoy/ }).compareDocumentPosition(nota) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("dice de cuándo es la lista y «Actualizar» avisa si no pudo", async () => {
      const { usuario, llamadas } = await montar({ "GET /api/hoy": [vistaHoy([correo]), "red"] });
      expect(await screen.findByText(/^Lista de las \d\d:\d\d$/)).toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "Actualizar" }));
      expect(await screen.findByText("No se pudo actualizar")).toBeInTheDocument();
      expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2);
      expect(casilla("Revisar el correo del turno")).toBeInTheDocument();
    });
  });
});

describe("Hoy: cambio de día", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("se recarga a la medianoche de Hermosillo, no a la del navegador", async () => {
    // Un navegador en la Ciudad de México (UTC-6) cambia de día una hora antes que la oficina.
    vi.stubEnv("TZ", "America/Mexico_City");
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-10T05:50:00Z"));
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    const { llamadas } = await montar({ "GET /api/hoy": vistaHoy([correo]) });
    await screen.findByText("Revisar el correo del turno");

    vi.setSystemTime(new Date("2026-11-10T06:30:00Z"));
    act(() => vi.advanceTimersByTime(60_000));
    expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(1);

    vi.setSystemTime(new Date("2026-11-10T07:01:00Z"));
    act(() => vi.advanceTimersByTime(60_000));
    await vi.waitFor(() => expect(llamadasA(llamadas, "GET /api/hoy")).toHaveLength(2));
  });
});

function Consulta() {
  return <span data-testid="consulta">{useLocation().search}</span>;
}

describe("Hoy: fechas que movió el calendario", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const movida = item({ serie_id: 7, titulo: "Cerrar la nómina", fecha_original: "2026-11-08", movida_por: "domingo" });

  it("lo dice en la línea de datos, sin color de aviso y sin «Pospuesta»", async () => {
    await montar({ "GET /api/hoy": vistaHoy([movida]) });
    await screen.findByRole("checkbox", { name: titulo("Cerrar la nómina") });
    const texto = within(fila("Cerrar la nómina")).getByText("Pasó del 8 de noviembre por ser domingo");
    expect(texto.closest("ul")).toHaveClass("tira__datos");
    expect(texto).not.toHaveClass("marca-atraso");
    expect(fila("Cerrar la nómina")).not.toHaveTextContent("Pospuesta");
  });

  it("tras marcarla con racha, «Verla» busca hasta la víspera del día en que toca, no de su fecha original", async () => {
    const conRacha = { ...movida, atraso: { desde: "2026-11-02", fechas: 1 } };
    const rutas = {
      "GET /api/yo": YO_OK,
      "GET /api/hoy": vistaHoy([conRacha]),
      [PUT(conRacha)]: { estado: 200, cuerpo: completado({ ...conRacha, atraso: null }) },
      [`GET /api/busqueda?desde=2026-11-02&hasta=2026-11-09&texto=Cerrar+la+n%C3%B3mina&estado=sin_resolver`]: { estado: 200, cuerpo: { desde: "2026-11-02", hasta: "2026-11-09", hoy: FECHA, total: 0, truncada: false, filas: [] } },
    };
    simularApi(rutas);
    const { usuario } = renderizarApp("/", <Consulta />);
    await usuario.click(await screen.findByRole("checkbox", { name: titulo("Cerrar la nómina") }));
    await usuario.click(await screen.findByRole("button", { name: "Verla" }));
    expect(rutaActual()).toBe("/seguimiento");
    expect(screen.getByTestId("consulta")).toHaveTextContent("?desde=2026-11-02&hasta=2026-11-09&texto=Cerrar+la+n%C3%B3mina&estado=sin_resolver");
  });
});
