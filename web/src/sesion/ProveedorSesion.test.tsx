import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ENDPOINT, olvidarPush, simularPush } from "../pruebas/notificaciones";
import { type ErrorApi, pedir } from "../api/cliente";
import { recargarPagina } from "../navegador";
import { SecretoUnaVez } from "../componentes/SecretoUnaVez";
import { diferida, NO_AUTENTICADO, SIN_PERMISO, simularApi, type Simulada, YO } from "../pruebas/api";
import { HOY_VACIO } from "../pruebas/actividades";
import { esperarHoy, renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { ProveedorSesion, useSesion } from "./ProveedorSesion";

vi.mock("../navegador", () => ({ recargarPagina: vi.fn() }));

/** Consumidor mínimo que muestra la sesión y expone sus acciones como botones. */
function Consumidor() {
  const { yo, cargando, entrar, salir } = useSesion();
  if (cargando) return <p>cargando</p>;
  return (
    <div>
      <p>{yo ? `sesión de ${yo.nombre}` : "sin sesión"}</p>
      <button onClick={() => entrar({ correo: YO.correo, contrasena: "secreta", confiar: false })}>entrar</button>
      <button onClick={() => salir()}>salir</button>
      <button onClick={() => pedir("GET", "/api/hoy").catch(() => undefined)}>pedir hoy</button>
    </div>
  );
}

function montar() {
  const usuario = userEvent.setup();
  render(
    <ProveedorSesion>
      <Consumidor />
    </ProveedorSesion>,
  );
  return usuario;
}

describe("ProveedorSesion", () => {
  it("al arrancar pregunta GET /api/yo: con 200 hay sesión", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO } });
    montar();
    expect(screen.getByText("cargando")).toBeInTheDocument();
    expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual(["GET /api/yo"]);
  });

  it("al arrancar con 401 no hay sesión", async () => {
    simularApi({ "GET /api/yo": NO_AUTENTICADO });
    montar();
    expect(await screen.findByText("sin sesión")).toBeInTheDocument();
  });

  it("con error de red al arrancar muestra el fallo; Reintentar recarga la página (no repite fetch)", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": "red" });
    const usuario = montar();
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("No se pudo conectar con el servidor");
    expect(screen.queryByText("sin sesión")).not.toBeInTheDocument();
    await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
    // Con Access caducado, fetch recibe una redirección a otro origen y rechaza: solo una
    // recarga completa pasa por la página de Access.
    expect(recargarPagina).toHaveBeenCalledTimes(1);
    expect(llamadas).toHaveLength(1);
  });

  describe("recargar después del arranque", () => {
    /** Pantalla con estado propio, montada junto a las rutas reales. */
    function Sonda() {
      const { recargar } = useSesion();
      const [cuenta, setCuenta] = useState(0);
      const [fallo, setFallo] = useState("");
      return (
        <div>
          <p>contador {cuenta}</p>
          <button onClick={() => setCuenta((c) => c + 1)}>sumar</button>
          <button onClick={() => recargar().catch((e: ErrorApi) => setFallo(`${e.codigo}: ${e.mensaje}`))}>recargar</button>
          {fallo && <p>falló {fallo}</p>}
        </div>
      );
    }

    /** Anota si en algún momento aparece el indicador de carga del arranque. */
    function vigilarCargando() {
      const visto = { valor: false };
      const observador = new MutationObserver(() => {
        if (document.body.textContent?.includes("Cargando…")) visto.valor = true;
      });
      observador.observe(document.body, { childList: true, subtree: true, characterData: true });
      return { visto, dejar: () => observador.disconnect() };
    }

    it("actualiza yo sin mostrar el indicador ni desmontar la pantalla", async () => {
      const respuesta = diferida<Simulada>();
      simularApi({ "GET /api/yo": [{ estado: 200, cuerpo: YO }, () => respuesta.promesa], "GET /api/hoy": HOY_VACIO });
      const { usuario } = renderizarApp("/", <Sonda />);
      const titulo = await esperarHoy();
      const contenido = await screen.findByText("No tienes actividades para hoy");
      await usuario.click(screen.getByRole("button", { name: "sumar" }));
      const vigia = vigilarCargando();

      await usuario.click(screen.getByRole("button", { name: "recargar" }));
      expect(screen.queryByText("Cargando…")).not.toBeInTheDocument();
      respuesta.resolver({ estado: 200, cuerpo: { ...YO, nombre: "Ana María López" } });

      expect(await screen.findByText("Ana María López")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Hoy", current: "page" })).toBe(titulo);
      expect(screen.getByText("No tienes actividades para hoy")).toBe(contenido);
      expect(screen.getByText("contador 1")).toBeInTheDocument();
      vigia.dejar();
      expect(vigia.visto.valor).toBe(false);
    });

    it("si falla por red conserva yo y rechaza con el ErrorApi", async () => {
      simularApi({ "GET /api/yo": [{ estado: 200, cuerpo: YO }, "red"] });
      const { usuario } = renderizarApp("/", <Sonda />);
      const titulo = await esperarHoy();
      await usuario.click(screen.getByRole("button", { name: "recargar" }));
      expect(await screen.findByText("falló red: No se pudo conectar con el servidor. Inténtalo de nuevo.")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Hoy", current: "page" })).toBe(titulo);
      expect(screen.getByText(YO.nombre)).toBeInTheDocument();
    });

    it("si responde 401 la sesión caducó: vuelve a Entrar", async () => {
      simularApi({ "GET /api/yo": [{ estado: 200, cuerpo: YO }, NO_AUTENTICADO] });
      const { usuario } = renderizarApp("/", <Sonda />);
      await esperarHoy();
      await usuario.click(screen.getByRole("button", { name: "recargar" }));
      expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    });
  });

  describe("respuestas obsoletas (contador de generación)", () => {
    function ConRecargar() {
      const { yo, recargar, salir, actualizar } = useSesion();
      return (
        <div>
          <p>{yo ? `sesión de ${yo.nombre}` : "sin sesión"}</p>
          <button onClick={() => recargar().catch(() => undefined)}>recargar</button>
          <button onClick={() => salir()}>salir</button>
          <button onClick={() => actualizar({ ...YO, nombre: "Vieja" })}>actualizar</button>
        </div>
      );
    }

    it("una recargar en vuelo que resuelve después de salir() no repone la sesión", async () => {
      const respuesta = diferida<Simulada>();
      simularApi({
        "GET /api/yo": [{ estado: 200, cuerpo: YO }, () => respuesta.promesa],
        "DELETE /api/sesion": { estado: 204 },
      });
      const usuario = userEvent.setup();
      render(
        <ProveedorSesion>
          <ConRecargar />
        </ProveedorSesion>,
      );
      await usuario.click(await screen.findByRole("button", { name: "recargar" }));
      await usuario.click(screen.getByRole("button", { name: "salir" }));
      expect(await screen.findByText("sin sesión")).toBeInTheDocument();

      await act(async () => respuesta.resolver({ estado: 200, cuerpo: YO }));
      expect(screen.getByText("sin sesión")).toBeInTheDocument();
    });

    it("actualizar sin sesión (llegó tarde, tras salir) no la repone", async () => {
      simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": { estado: 204 } });
      const usuario = userEvent.setup();
      render(
        <ProveedorSesion>
          <ConRecargar />
        </ProveedorSesion>,
      );
      await usuario.click(await screen.findByRole("button", { name: "salir" }));
      expect(await screen.findByText("sin sesión")).toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "actualizar" }));
      expect(screen.getByText("sin sesión")).toBeInTheDocument();
    });
  });

  it("entrar manda las credenciales y guarda yo", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": NO_AUTENTICADO,
      "POST /api/sesion": { estado: 200, cuerpo: YO },
    });
    const usuario = montar();
    await usuario.click(await screen.findByRole("button", { name: "entrar" }));
    expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
    expect(llamadas[1].cuerpo).toEqual({ correo: YO.correo, contrasena: "secreta", confiar: false });
  });

  it("salir llama a DELETE /api/sesion y limpia yo aunque la petición falle", async () => {
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": "red" });
    const usuario = montar();
    await usuario.click(await screen.findByRole("button", { name: "salir" }));
    expect(await screen.findByText("sin sesión")).toBeInTheDocument();
    expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toContain("DELETE /api/sesion");
  });

  describe("si el servidor no confirma el cierre", () => {
    const AVISO = "Tu sesión anterior sigue abierta en este navegador.";
    const FALLA: Simulada = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Ocurrió un error" } } };
    async function salirCon(...cierres: (Simulada | "red")[]) {
      const api = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": { estado: 200, cuerpo: HOY_VACIO }, "DELETE /api/sesion": cierres });
      const { usuario } = renderizarApp("/");
      await esperarHoy();
      await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));
      await screen.findByRole("heading", { name: "Iniciar sesión" });
      return { usuario, cierres: () => api.llamadas.filter((l) => l.metodo === "DELETE").length };
    }

    it.each([["sin red", "red" as const], ["con un 500", FALLA]])("%s, Entrar lo avisa y deja reintentar", async (_caso, fallo) => {
      const { usuario, cierres } = await salirCon(fallo, fallo, { estado: 200, cuerpo: { ok: true } });
      expect(screen.getByText(AVISO)).toBeInTheDocument();
      await usuario.click(screen.getByRole("button", { name: "Cerrar sesión" }));
      await waitFor(() => expect(cierres()).toBe(2));
      expect(screen.getByText(AVISO)).toBeInTheDocument();
      await usuario.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
      await waitFor(() => expect(screen.queryByText(AVISO)).not.toBeInTheDocument());
      expect(cierres()).toBe(3);
    });

    it.each([["con 200", { estado: 200, cuerpo: { ok: true } }], ["con 401, ya no existía", NO_AUTENTICADO]])("%s no avisa nada", async (_caso, respuesta) => {
      await salirCon(respuesta);
      expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
    });
  });

  describe("salir con notificaciones en este navegador", () => {
    afterEach(olvidarPush);

    it("salir_manda_el_endpoint", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } } });
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const local = push.suscripcion();
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "salir" }));
      expect(await screen.findByText("sin sesión")).toBeInTheDocument();
      expect(llamadas.find((l) => l.metodo === "DELETE")?.cuerpo).toEqual({ endpoint: ENDPOINT });
      // Después del cierre, la suscripción local se suelta (mejor esfuerzo).
      await waitFor(() => expect(local?.unsubscribe).toHaveBeenCalledTimes(1));
    });

    it("sin suscripción local, DELETE /api/sesion va sin cuerpo", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } } });
      simularPush({ permiso: "granted" });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "salir" }));
      expect(await screen.findByText("sin sesión")).toBeInTheDocument();
      expect(llamadas.find((l) => l.metodo === "DELETE")?.cuerpo).toBeUndefined();
    });

    it("un service worker colgado no impide cerrar la sesión", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } } });
      simularPush({ permiso: "granted", suscrita: ENDPOINT, colgado: true });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "salir" }));
      expect(await screen.findByText("sin sesión", undefined, { timeout: 3000 })).toBeInTheDocument();
      expect(llamadas.find((l) => l.metodo === "DELETE")?.cuerpo).toBeUndefined();
    });
  });

  describe("al entrar, la suscripción de otra persona se suelta", () => {
    afterEach(olvidarPush);
    const ESTADO = "POST /api/yo/notificaciones/estado";
    const deEntrar = (estado: Simulada | (() => Promise<Simulada>)) =>
      simularApi({ "GET /api/yo": NO_AUTENTICADO, "POST /api/sesion": { estado: 200, cuerpo: YO }, [ESTADO]: estado });

    it("si el equipo era de otra persona, se desuscribe", async () => {
      const { llamadas } = deEntrar({ estado: 200, cuerpo: { activo: false } });
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const local = push.suscripcion();
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "entrar" }));
      expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
      await waitFor(() => expect(local?.unsubscribe).toHaveBeenCalledTimes(1));
      expect(llamadas.filter((l) => `${l.metodo} ${l.ruta}` === ESTADO).map((l) => l.cuerpo)).toEqual([{ endpoint: ENDPOINT }]);
    });

    it("si es de la misma persona (p. ej. tras una sesión vencida), sigue suscrito", async () => {
      const { llamadas } = deEntrar({ estado: 200, cuerpo: { activo: true } });
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "entrar" }));
      await waitFor(() => expect(llamadas.some((l) => `${l.metodo} ${l.ruta}` === ESTADO)).toBe(true));
      await act(async () => undefined);
      expect(push.suscripcion()?.unsubscribe).not.toHaveBeenCalled();
      expect(push.suscripcion()?.endpoint).toBe(ENDPOINT);
    });

    it("si la consulta falla, no toca nada", async () => {
      const { llamadas } = deEntrar("red");
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "entrar" }));
      expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
      await waitFor(() => expect(llamadas.some((l) => `${l.metodo} ${l.ruta}` === ESTADO)).toBe(true));
      await act(async () => undefined);
      expect(push.suscripcion()?.unsubscribe).not.toHaveBeenCalled();
    });

    it("sin suscripción local no pregunta", async () => {
      const { llamadas } = deEntrar({ estado: 200, cuerpo: { activo: false } });
      simularPush({ permiso: "granted" });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "entrar" }));
      expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
      await act(async () => undefined);
      expect(llamadas.map((l) => `${l.metodo} ${l.ruta}`)).toEqual(["GET /api/yo", "POST /api/sesion"]);
    });

    it("no frena la entrada: la sesión ya está aunque la consulta siga en vuelo", async () => {
      const consulta = diferida<Simulada>();
      deEntrar(() => consulta.promesa);
      const push = simularPush({ permiso: "granted", suscrita: ENDPOINT });
      const usuario = montar();
      await usuario.click(await screen.findByRole("button", { name: "entrar" }));
      expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
      const local = push.suscripcion();
      await act(async () => consulta.resolver({ estado: 200, cuerpo: { activo: false } }));
      await waitFor(() => expect(local?.unsubscribe).toHaveBeenCalledTimes(1));
    });
  });

  it("un 401 posterior en cualquier petición borra la sesión", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": NO_AUTENTICADO });
    const usuario = montar();
    await usuario.click(await screen.findByRole("button", { name: "pedir hoy" }));
    expect(await screen.findByText("sin sesión")).toBeInTheDocument();
  });

  describe("un 403 sin_permiso en cualquier pantalla recarga la sesión", () => {
    const RESTRINGIDO = { ...YO, rol: "jefe" as const, totp_requerido: true, totp_activo: false };

    it("si el servidor la puso en modo restringido, la lleva a Mi cuenta", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": [{ estado: 200, cuerpo: YO }, { estado: 200, cuerpo: RESTRINGIDO }], "GET /api/hoy": SIN_PERMISO });
      renderizarApp("/");
      await vi.waitFor(() => expect(rutaActual()).toBe("/cuenta"));
      expect(llamadas.filter((l) => l.ruta === "/api/yo")).toHaveLength(2);
    });

    it("si yo no cambió, una sola recarga y la pantalla muestra el error del servidor", async () => {
      const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": SIN_PERMISO });
      const { usuario } = renderizarApp("/");
      const alerta = await screen.findByRole("alert");
      expect(alerta).toHaveTextContent("No tienes permiso para hacer esto");
      expect(alerta).not.toHaveTextContent("Revisa tu conexión");
      const deYo = () => llamadas.filter((l) => l.ruta === "/api/yo");
      await vi.waitFor(() => expect(deYo()).toHaveLength(2));
      // Sin bucle: nada más se pide solo.
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(deYo()).toHaveLength(2);
      // Cada 403 nuevo (Reintentar) da como mucho una recarga más.
      await usuario.click(screen.getByRole("button", { name: "Reintentar" }));
      await vi.waitFor(() => expect(deYo()).toHaveLength(3));
      expect(rutaActual()).toBe("/");
    });

    it("con un cuadro de secretos abierto no recarga; lo hace al cerrarlo", async () => {
      function ConSecreto() {
        const { yo } = useSesion();
        const [abierto, setAbierto] = useState(true);
        return (
          <div>
            <p>{yo ? `sesión de ${yo.nombre}` : "sin sesión"}</p>
            {abierto && (
              <SecretoUnaVez
                titulo="Códigos de recuperación"
                valores={["aaaaa-bbbbb", "ccccc-ddddd"]}
                explicacion="Guárdalos."
                advertencia="No se volverán a mostrar."
                etiquetaCopiar="Copiar los códigos"
                etiquetaConfirmar="Ya los guardé"
                alConfirmar={() => setAbierto(false)}
              />
            )}
          </div>
        );
      }
      const { llamadas } = simularApi({ "GET /api/yo": [{ estado: 200, cuerpo: YO }, { estado: 200, cuerpo: RESTRINGIDO }], "GET /api/hoy": SIN_PERMISO });
      const usuario = userEvent.setup();
      render(
        <ProveedorSesion>
          <ConSecreto />
        </ProveedorSesion>,
      );
      expect(await screen.findByText("sesión de Ana López")).toBeInTheDocument();
      await act(() => pedir("GET", "/api/hoy").catch(() => undefined));
      await act(() => pedir("GET", "/api/hoy").catch(() => undefined));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      const deYo = () => llamadas.filter((l) => l.ruta === "/api/yo");
      expect(deYo()).toHaveLength(1);
      await usuario.click(screen.getByRole("button", { name: "Ya los guardé" }));
      // Diferida: una sola recarga al cerrar, aunque hubo dos 403.
      await vi.waitFor(() => expect(deYo()).toHaveLength(2));
      await act(() => new Promise((r) => setTimeout(r, 50)));
      expect(deYo()).toHaveLength(2);
    });
  });

  it("con la aplicación completa, un 401 posterior devuelve a Entrar", async () => {
    // La primera petición es la de la propia pantalla Hoy; la segunda, la que caduca.
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": [HOY_VACIO, NO_AUTENTICADO] });
    renderizarApp("/");
    expect(await screen.findByText("No tienes actividades para hoy")).toBeInTheDocument();
    // Cualquier petición de cualquier pantalla (aquí, hecha desde fuera) que responde 401.
    await act(() => pedir("GET", "/api/hoy").catch(() => undefined));
    expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
    expect(rutaActual()).toBe("/entrar");
  });
});
