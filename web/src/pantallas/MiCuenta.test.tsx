import { act, screen, within } from "@testing-library/react";
import { type NavigateFunction, useNavigate } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { HOY_VACIO } from "../pruebas/actividades";
import { BLOQUEADA, type Manejador, simularApi, validacion, YO } from "../pruebas/api";
import { renderizarApp } from "../pruebas/aplicacion";
import { CODIGOS, URI_TOTP } from "../pruebas/cuentas";
import { useSesion, type Yo } from "../sesion/ProveedorSesion";

const ACTUAL = "mi contraseña de siempre";
const NUEVA = "una contraseña nueva y larga";
/** Preferencias de avisos de un miembro, para que la sección de avisos cargue sin ruido. */
const AVISOS = {
  resumen_activo: true,
  resumen_hora: "07:30",
  previo_activo: false,
  previo_minutos: 15,
  asignacion_activo: true,
  semanal_equipo_activo: false,
  semanal_disponible: false,
  correo: YO.correo,
};
const CONFLICTO_TOTP = { estado: 409, cuerpo: { error: { codigo: "conflicto", mensaje: "Otra persona cambió este registro. Recarga e inténtalo de nuevo." } } };

/**
 * Lo que la persona puede hacer sin pasar por la pantalla (con un cuadro modal abierto, el
 * resto de la página es inerte): el botón Atrás del navegador y una sesión que se cierra.
 */
const fuera: { navegar?: NavigateFunction; salir?: () => Promise<void> } = {};
function Fuera() {
  fuera.navegar = useNavigate();
  fuera.salir = useSesion().salir;
  return null;
}

async function enCuenta(yo: Yo, rutas: Record<string, Manejador | Manejador[]> = {}) {
  const api = simularApi({
    "GET /api/yo": { estado: 200, cuerpo: yo },
    "GET /api/hoy": HOY_VACIO,
    "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } },
    "GET /api/yo/avisos": { estado: 200, cuerpo: AVISOS },
    "GET /api/conexiones": { estado: 200, cuerpo: [] },
    ...rutas,
  });
  const app = renderizarApp("/cuenta", <Fuera />);
  await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
  const de = (clave: string) => api.llamadas.filter((l) => `${l.metodo} ${l.ruta}` === clave);
  return { ...api, ...app, de };
}

const seccion = (nombre: string) => screen.getByRole("region", { name: nombre });
/** La región viva de Mi cuenta. `getByRole("status")` en toda la página choca si otra sección sigue cargando. */
const region = () => document.querySelector(".cuenta > [role='status']");

describe("MiCuenta", () => {
  it("muestra nombre, correo, rol en español y el equipo", async () => {
    await enCuenta({ ...YO, rol: "jefe", equipo_id: 3, equipo_nombre: "Ventas" });
    const datos = screen.getByRole("region", { name: "Tus datos" });
    expect(within(datos).getByText("Ana López")).toBeInTheDocument();
    expect(within(datos).getByText(YO.correo)).toBeInTheDocument();
    expect(within(datos).getByText("Jefe de equipo · Ventas")).toBeInTheDocument();
    expect(screen.queryByText(/Equipo n\.º/)).not.toBeInTheDocument();
  });

  it.each([
    ["admin", null, null, "Administrador"],
    ["miembro", 1, "Operaciones", "Miembro · Operaciones"],
  ] as const)("rol %s: el nombre del equipo sale de la sesión, sin otra petición", async (rol, equipo_id, equipo_nombre, texto) => {
    const { llamadas } = await enCuenta({ ...YO, rol, equipo_id, equipo_nombre });
    expect(screen.getByText(texto)).toBeInTheDocument();
    // `/api/personas` la pide el proveedor de alcance a jefes y administración, `/api/yo/avisos`
    // la sección de avisos, `/api/conexiones` la de apps conectadas y `/api/ausencias` la de
    // ausencias (las propias): ninguna es del equipo.
    const propias = ["/api/personas", "/api/yo/avisos", "/api/conexiones", "/api/ausencias"];
    expect(llamadas.map((l) => l.ruta).filter((r) => !propias.includes(r))).toEqual(["/api/yo"]);
  });

  describe("cambiar contraseña", () => {
    async function llenar(usuario: Awaited<ReturnType<typeof enCuenta>>["usuario"], actual: string, nueva: string, confirmar = nueva) {
      const s = seccion("Contraseña");
      const abrir = within(s).queryByRole("button", { name: "Cambiar contraseña" });
      if (abrir) await usuario.click(abrir);
      if (actual) await usuario.type(within(s).getByLabelText("Contraseña actual"), actual);
      if (nueva) await usuario.type(within(s).getByLabelText("Nueva contraseña"), nueva);
      if (confirmar) await usuario.type(within(s).getByLabelText("Confirmar nueva contraseña"), confirmar);
      await usuario.click(within(s).getByRole("button", { name: "Guardar contraseña" }));
    }

    it("envía exactamente {actual, nueva}; con éxito avisa, se pliega y usa el cuerpo devuelto", async () => {
      const devuelto = { ...YO, nombre: "Ana María López" };
      const { usuario, de } = await enCuenta(YO, { "POST /api/yo/contrasena": { estado: 200, cuerpo: devuelto } });
      await llenar(usuario, ACTUAL, NUEVA);
      expect(await within(seccion("Contraseña")).findByText("Contraseña actualizada. Se cerraron tus otras sesiones y se desconectaron tus apps de IA.")).toBeInTheDocument();
      expect(de("POST /api/yo/contrasena")[0].cuerpo).toStrictEqual({ actual: ACTUAL, nueva: NUEVA });
      // Plegada otra vez, con el foco en el botón que la abre.
      expect(within(seccion("Contraseña")).queryByLabelText("Contraseña actual")).not.toBeInTheDocument();
      expect(within(seccion("Contraseña")).getByRole("button", { name: "Cambiar contraseña" })).toHaveFocus();
      expect(region()).toHaveTextContent("Contraseña actualizada");
      // Al abrirla de nuevo, los campos están vacíos.
      await usuario.click(within(seccion("Contraseña")).getByRole("button", { name: "Cambiar contraseña" }));
      for (const etiqueta of ["Contraseña actual", "Nueva contraseña", "Confirmar nueva contraseña"]) {
        expect(within(seccion("Contraseña")).getByLabelText(etiqueta)).toHaveValue("");
      }
      // actualizar(yo) con el cuerpo: el nombre nuevo aparece sin otro GET /api/yo.
      expect(within(screen.getByRole("region", { name: "Tus datos" })).getByText("Ana María López")).toBeInTheDocument();
      expect(de("GET /api/yo")).toHaveLength(1);
    });

    it.each([
      ["corta12345", "corta12345", "La contraseña debe tener al menos 12 caracteres", "Nueva contraseña"],
      [NUEVA, "otra cosa distinta", "Las contraseñas no coinciden", "Confirmar nueva contraseña"],
      [ACTUAL, ACTUAL, "La nueva contraseña debe ser distinta de la actual", "Nueva contraseña"],
    ])("avisos locales sin llamar a la API (%s)", async (nueva, confirmar, mensaje, etiqueta) => {
      const { usuario, de } = await enCuenta(YO, { "POST /api/yo/contrasena": { estado: 200, cuerpo: YO } });
      await llenar(usuario, ACTUAL, nueva, confirmar);
      const control = within(seccion("Contraseña")).getByLabelText(etiqueta);
      expect(control).toHaveAccessibleDescription(expect.stringContaining(mensaje));
      expect(control).toHaveFocus();
      expect(de("POST /api/yo/contrasena")).toHaveLength(0);
    });

    it("un 422 de actual va junto a su campo; un 423 es un aviso", async () => {
      const { usuario } = await enCuenta(YO, { "POST /api/yo/contrasena": [validacion("La contraseña actual no es correcta", "actual"), BLOQUEADA] });
      await llenar(usuario, ACTUAL, NUEVA);
      const actual = within(seccion("Contraseña")).getByLabelText("Contraseña actual");
      expect(await within(seccion("Contraseña")).findByRole("alert")).toHaveTextContent("La contraseña actual no es correcta");
      expect(actual).toHaveAttribute("aria-invalid", "true");
      expect(actual).toHaveFocus();
      await usuario.click(within(seccion("Contraseña")).getByRole("button", { name: "Guardar contraseña" }));
      expect(await within(seccion("Contraseña")).findByRole("alert")).toHaveTextContent("La cuenta está bloqueada temporalmente");
    });
  });

  describe("verificación en dos pasos", () => {
    async function hastaElPaso2(rutas: Record<string, Manejador | Manejador[]>, yo: Yo = YO) {
      const montada = await enCuenta(yo, rutas);
      const s = seccion("Verificación en dos pasos");
      expect(within(s).getByText("Inactiva")).toBeInTheDocument();
      await montada.usuario.click(within(s).getByRole("button", { name: "Activar verificación" }));
      return montada;
    }

    async function confirmar(usuario: Awaited<ReturnType<typeof enCuenta>>["usuario"], codigo = "123456", contrasena = ACTUAL) {
      const s = seccion("Verificación en dos pasos");
      if (codigo) await usuario.type(within(s).getByLabelText("Código de 6 dígitos"), codigo);
      if (contrasena) await usuario.type(within(s).getByLabelText("Tu contraseña actual"), contrasena);
      await usuario.click(within(s).getByRole("button", { name: "Confirmar y activar" }));
    }

    it("activar: QR y clave agrupada, cuerpo exacto, 10 códigos; la sesión no se toca hasta «Ya los guardé»", async () => {
      const { usuario, de } = await hastaElPaso2({
        "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
      });
      const qr = await screen.findByRole("img", { name: "Código QR para tu aplicación de autenticación" });
      expect(qr.querySelector("path")).not.toBeNull();
      expect(de("POST /api/yo/totp")[0].cuerpo).toBeUndefined();
      expect(screen.getByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
      const codigo = screen.getByLabelText("Código de 6 dígitos");
      expect(codigo).toHaveAttribute("inputmode", "numeric");
      expect(codigo).toHaveAttribute("autocomplete", "one-time-code");
      expect(screen.getByLabelText("Tu contraseña actual")).toHaveAttribute("autocomplete", "current-password");

      await confirmar(usuario);
      expect(de("POST /api/yo/totp")[1].cuerpo).toStrictEqual({ codigo: "123456", contrasena: ACTUAL });
      const lista = await screen.findByRole("list", { name: "Códigos de recuperación" });
      expect(within(lista).getAllByRole("listitem").map((li) => li.textContent)).toEqual(CODIGOS);
      expect(screen.getByText(/No se volverán a mostrar/)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Códigos de recuperación" })).toHaveFocus();
      // Nada de recargar la sesión todavía (desmontaría la pantalla con los códigos).
      expect(de("GET /api/yo")).toHaveLength(1);

      await usuario.click(screen.getByRole("button", { name: "Ya los guardé" }));
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(screen.queryByText(CODIGOS[0])).not.toBeInTheDocument();
    });

    it("tras «Ya los guardé» la sección muestra lo que dice la sesión recargada", async () => {
      const { usuario } = await hastaElPaso2({
        "GET /api/yo": [{ estado: 200, cuerpo: YO }, { estado: 200, cuerpo: { ...YO, totp_activo: true } }],
        "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
      });
      await screen.findByLabelText("Código de 6 dígitos");
      await confirmar(usuario);
      await usuario.click(await screen.findByRole("button", { name: "Ya los guardé" }));
      expect(await within(seccion("Verificación en dos pasos")).findByText("Activa")).toBeInTheDocument();
    });

    it.each([
      ["codigo", "El código no es correcto", "Código de 6 dígitos"],
      ["contrasena", "La contraseña no es correcta", "Tu contraseña actual"],
    ])("un 422 de %s va junto a su campo", async (campo, mensaje, etiqueta) => {
      const { usuario } = await hastaElPaso2({ "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, validacion(mensaje, campo)] });
      await screen.findByLabelText("Código de 6 dígitos");
      await confirmar(usuario);
      const control = await screen.findByLabelText(etiqueta);
      await vi.waitFor(() => expect(control).toHaveAttribute("aria-invalid", "true"));
      expect(control).toHaveAccessibleDescription(expect.stringContaining(mensaje));
      expect(control).toHaveFocus();
    });

    it("sin código o sin contraseña avisa sin llamar a la API", async () => {
      const { usuario, de } = await hastaElPaso2({ "POST /api/yo/totp": { estado: 200, cuerpo: { uri: URI_TOTP } } });
      await screen.findByLabelText("Código de 6 dígitos");
      await confirmar(usuario, "", "");
      expect(screen.getByLabelText("Código de 6 dígitos")).toHaveAccessibleDescription(expect.stringContaining("Escribe el código"));
      expect(screen.getByLabelText("Tu contraseña actual")).toHaveAccessibleDescription(expect.stringContaining("Escribe tu contraseña actual"));
      expect(de("POST /api/yo/totp")).toHaveLength(1);
    });

    it("un 423 al confirmar es un aviso", async () => {
      const { usuario } = await hastaElPaso2({ "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, BLOQUEADA] });
      await screen.findByLabelText("Código de 6 dígitos");
      await confirmar(usuario);
      expect(await within(seccion("Verificación en dos pasos")).findByRole("alert")).toHaveTextContent("La cuenta está bloqueada temporalmente");
    });

    it("un 409 al generar (ya estaba activa) recarga la sesión", async () => {
      const { de } = await hastaElPaso2({
        "GET /api/yo": [{ estado: 200, cuerpo: YO }, { estado: 200, cuerpo: { ...YO, totp_activo: true } }],
        "POST /api/yo/totp": CONFLICTO_TOTP,
      });
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(await within(seccion("Verificación en dos pasos")).findByText("Activa")).toBeInTheDocument();
    });

    it("un 409 al confirmar avisa y recarga la sesión", async () => {
      const { usuario, de } = await hastaElPaso2({ "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, CONFLICTO_TOTP] });
      await screen.findByLabelText("Código de 6 dígitos");
      await confirmar(usuario);
      await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
      expect(region()).toHaveTextContent("La verificación en dos pasos ya estaba activa");
    });

    it("«Cancelar» abandona la activación sin más peticiones", async () => {
      const { usuario, llamadas } = await hastaElPaso2({ "POST /api/yo/totp": { estado: 200, cuerpo: { uri: URI_TOTP } } });
      await screen.findByLabelText("Código de 6 dígitos");
      const antes = llamadas.length;
      await usuario.click(within(seccion("Verificación en dos pasos")).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("img", { name: /Código QR/ })).not.toBeInTheDocument();
      expect(within(seccion("Verificación en dos pasos")).getByRole("button", { name: "Activar verificación" })).toHaveFocus();
      expect(llamadas).toHaveLength(antes);
    });

    describe("el cuadro de los códigos", () => {
      async function conCodigos() {
        const montada = await hastaElPaso2({
          "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
        });
        await screen.findByLabelText("Código de 6 dígitos");
        await confirmar(montada.usuario);
        await screen.findByRole("list", { name: "Códigos de recuperación" });
        return montada;
      }

      it("no se cierra con Escape ni con un clic fuera", async () => {
        const { usuario } = await conCodigos();
        await usuario.keyboard("{Escape}");
        // El velo es el propio <dialog>, alrededor de la caja.
        await usuario.click(screen.getByRole("dialog", { name: "Códigos de recuperación" }));
        expect(screen.getByRole("list", { name: "Códigos de recuperación" })).toBeInTheDocument();
      });

      it("«Copiar códigos» lleva los 10 al portapapeles", async () => {
        await conCodigos();
        const escribir = vi.spyOn(navigator.clipboard, "writeText");
        await act(async () => screen.getByRole("button", { name: "Copiar códigos" }).click());
        expect(escribir).toHaveBeenCalledWith(CODIGOS.join("\n"));
        // Se anuncia dentro del cuadro, no en la región de la página.
        expect(within(screen.getByRole("dialog", { name: "Códigos de recuperación" })).getByRole("status")).toHaveTextContent("Copiado");
      });

      it("si el portapapeles falla, dice que se copien a mano", async () => {
        await conCodigos();
        vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("negado"));
        await act(async () => screen.getByRole("button", { name: "Copiar códigos" }).click());
        expect(await screen.findByText("No se pudo copiar; selecciónalo y cópialo a mano")).toBeInTheDocument();
      });

      it("ningún secreto pasa por localStorage ni sessionStorage", async () => {
        const guardar = vi.spyOn(Storage.prototype, "setItem");
        await conCodigos();
        const guardado = guardar.mock.calls.map((c) => c.join(" ")).join("\n");
        for (const secreto of [...CODIGOS, "JBSWY3DP"]) expect(guardado).not.toContain(secreto);
      });

      it("desaparecen al salir de la pantalla y volver; al salir sin confirmar se recarga la sesión", async () => {
        const { de } = await conCodigos();
        expect(de("GET /api/yo")).toHaveLength(1);
        // Con el cuadro abierto la navegación es inerte: se sale con Atrás del navegador.
        act(() => void fuera.navegar?.("/"));
        await screen.findByText("No tienes actividades para hoy");
        expect(screen.queryByText(CODIGOS[0])).not.toBeInTheDocument();
        // Para que `yo.totp_activo` no quede falso en memoria.
        await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
        act(() => void fuera.navegar?.("/cuenta"));
        await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
        expect(screen.queryByText(CODIGOS[0])).not.toBeInTheDocument();
        expect(screen.queryByRole("list", { name: "Códigos de recuperación" })).not.toBeInTheDocument();
      });

      it("desaparecen al cerrar sesión, sin otra petición de la sesión", async () => {
        const { de } = await conCodigos();
        await act(async () => fuera.salir?.());
        expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
        expect(document.body.innerHTML).not.toContain(CODIGOS[0]);
        expect(de("GET /api/yo")).toHaveLength(1);
      });

      it("mientras están a la vista, el formulario de contraseña no es operable; tras «Ya los guardé», sí", async () => {
        const { usuario, de } = await conCodigos();
        // Con el cuadro de los códigos abierto, el resto es inerte: se busca en el DOM.
        const abrir = [...document.querySelectorAll("button")].find((boton) => boton.textContent === "Cambiar contraseña");
        expect(abrir).toBeDisabled();
        // Una nota en "Contraseña" y otra en "Tus sesiones".
        expect(screen.getAllByText("Guarda primero tus códigos de recuperación.")).toHaveLength(2);
        await usuario.click(screen.getByRole("button", { name: "Ya los guardé" }));
        await vi.waitFor(() => expect(de("GET /api/yo")).toHaveLength(2));
        const s = seccion("Contraseña");
        await usuario.click(within(s).getByRole("button", { name: "Cambiar contraseña" }));
        expect(within(s).getByLabelText("Contraseña actual")).toBeEnabled();
        expect(within(s).getByRole("button", { name: "Guardar contraseña" })).toBeEnabled();
        expect(screen.queryByText("Guarda primero tus códigos de recuperación.")).not.toBeInTheDocument();
      });
    });

    it("desactivar pide la contraseña, envía {contrasena} y usa el cuerpo devuelto", async () => {
      const { usuario, de } = await enCuenta({ ...YO, totp_activo: true }, { "DELETE /api/yo/totp": { estado: 200, cuerpo: YO } });
      const s = seccion("Verificación en dos pasos");
      expect(within(s).getByText("Activa")).toBeInTheDocument();
      await usuario.click(within(s).getByRole("button", { name: "Desactivar verificación" }));
      await usuario.type(within(s).getByLabelText("Tu contraseña actual"), ACTUAL);
      await usuario.click(within(s).getByRole("button", { name: "Desactivar verificación" }));
      expect(await within(s).findByText("Inactiva")).toBeInTheDocument();
      expect(de("DELETE /api/yo/totp")[0].cuerpo).toStrictEqual({ contrasena: ACTUAL });
      expect(de("GET /api/yo")).toHaveLength(1);
      expect(region()).toHaveTextContent("Verificación en dos pasos desactivada");
    });

    it("al desactivar, un 422 va junto a la contraseña y un 403 es un aviso", async () => {
      const { usuario } = await enCuenta(
        { ...YO, totp_activo: true },
        {
          "DELETE /api/yo/totp": [
            validacion("La contraseña no es correcta", "contrasena"),
            { estado: 403, cuerpo: { error: { codigo: "sin_permiso", mensaje: "No tienes permiso para esta acción" } } },
          ],
        },
      );
      const s = seccion("Verificación en dos pasos");
      await usuario.click(within(s).getByRole("button", { name: "Desactivar verificación" }));
      await usuario.type(within(s).getByLabelText("Tu contraseña actual"), "equivocada");
      await usuario.click(within(s).getByRole("button", { name: "Desactivar verificación" }));
      const campo = within(s).getByLabelText("Tu contraseña actual");
      await vi.waitFor(() => expect(campo).toHaveAccessibleDescription(expect.stringContaining("La contraseña no es correcta")));
      expect(campo).toHaveFocus();
      await usuario.type(campo, "x");
      await usuario.click(within(s).getByRole("button", { name: "Desactivar verificación" }));
      expect(await within(s).findByRole("alert")).toHaveTextContent("No tienes permiso para esta acción");
    });

    it("con totp_requerido y activa no se ofrece «Desactivar»: lo explica una nota", async () => {
      await enCuenta({ ...YO, rol: "admin", totp_requerido: true, totp_activo: true });
      const s = seccion("Verificación en dos pasos");
      expect(within(s).queryByRole("button", { name: "Desactivar verificación" })).not.toBeInTheDocument();
      expect(within(s).getByText(/Tu rol exige la verificación en dos pasos/)).toBeInTheDocument();
    });

    it("con totp_requerido e inactiva, la nota dice que no podrá usar la aplicación hasta activarla", async () => {
      await enCuenta({ ...YO, rol: "admin", totp_requerido: true, totp_activo: false });
      const s = seccion("Verificación en dos pasos");
      expect(within(s).getByText("Tu rol exige la verificación en dos pasos. No podrás usar la aplicación hasta activarla.")).toBeInTheDocument();
      expect(within(s).getByRole("button", { name: "Activar verificación" })).toBeInTheDocument();
    });
  });

  describe("sesión", () => {
    it("el tema (con palabras) y «Cerrar sesión» van con tus datos, sin repetir el nombre; el tema elegido aquí llega al botón de la barra", async () => {
      const { usuario } = await enCuenta(YO);
      expect(screen.queryByRole("region", { name: "Sesión" })).not.toBeInTheDocument();
      const sesion = seccion("Tus datos");
      expect(within(screen.getByRole("main")).getAllByText("Ana López")).toHaveLength(1);
      expect(within(sesion).getByText("Ana López")).toBeInTheDocument();
      expect(within(sesion).getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Usar tema oscuro" })).toHaveLength(1);
      await usuario.selectOptions(within(sesion).getByRole("combobox", { name: "Tema" }), "oscuro");
      expect(screen.getAllByRole("button", { name: "Usar tema claro" })).toHaveLength(1);
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
  });

  describe("tus sesiones", () => {
    const BOTON = "Cerrar sesión en todos mis dispositivos";

    it("mi_cuenta_muestra_hasta_cuando_confia", async () => {
      await enCuenta({ ...YO, sesion_confiable_hasta: "2026-11-26" });
      const s = seccion("Tus sesiones");
      expect(within(s).getByRole("heading", { level: 2, name: "Tus sesiones" })).toBeInTheDocument();
      expect(within(s).getByText(/^Este navegador es de confianza hasta el/)).toHaveTextContent("Este navegador es de confianza hasta el jueves 26 nov.");
      // La fecha va aparte (en mono), como los demás registros.
      expect(within(s).getByText("jueves 26 nov")).toBeInTheDocument();
      expect(within(s).queryByText(/8 horas/)).not.toBeInTheDocument();
    });

    it("sin_confianza_dice_ocho_horas", async () => {
      await enCuenta({ ...YO, sesion_confiable_hasta: null });
      const s = seccion("Tus sesiones");
      expect(within(s).getByText("En este navegador la sesión se cierra tras 8 horas sin uso.")).toBeInTheDocument();
      expect(within(s).queryByText(/de confianza/)).not.toBeInTheDocument();
    });

    it("tus_sesiones_se_ve_en_escritorio", async () => {
      await enCuenta(YO);
      // El tema y la salida de "Tus datos" se ocultan en escritorio: "Tus sesiones" no va con ellos.
      expect(seccion("Tus datos").contains(seccion("Tus sesiones"))).toBe(false);
      expect(within(seccion("Tus sesiones")).getByRole("button", { name: BOTON })).toBeInTheDocument();
    });

    it("cerrar_todas_pide_confirmacion_y_sale", async () => {
      const { usuario, de } = await enCuenta(YO, { "DELETE /api/sesiones": { estado: 204 } });
      const boton = within(seccion("Tus sesiones")).getByRole("button", { name: BOTON });

      // Cancelar no pide nada y devuelve el foco al botón.
      await usuario.click(boton);
      const dialogo = screen.getByRole("alertdialog", { name: "¿Cerrar sesión en todos tus dispositivos?" });
      expect(dialogo).toHaveAccessibleDescription("Tendrás que volver a entrar en cada uno, también en este.");
      expect(within(dialogo).getByRole("button", { name: "Cancelar" })).toHaveFocus();
      await usuario.click(within(dialogo).getByRole("button", { name: "Cancelar" }));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(boton).toHaveFocus();
      expect(de("DELETE /api/sesiones")).toHaveLength(0);

      await usuario.click(boton);
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cerrar sesión en todos" }));
      expect(await screen.findByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
      expect(de("DELETE /api/sesiones")).toHaveLength(1);
      // La cookie ya se borró: no hace falta (ni sirve) cerrar esta sesión aparte.
      expect(de("DELETE /api/sesion")).toHaveLength(0);
    });

    it("si cerrar en todos falla, lo dice y no sale", async () => {
      const FALLO = { estado: 500, cuerpo: { error: { codigo: "interno", mensaje: "Algo salió mal. Inténtalo de nuevo." } } };
      const { usuario } = await enCuenta(YO, { "DELETE /api/sesiones": FALLO });
      await usuario.click(within(seccion("Tus sesiones")).getByRole("button", { name: BOTON }));
      await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cerrar sesión en todos" }));
      const alerta = await within(seccion("Tus sesiones")).findByRole("alert");
      expect(alerta).toHaveTextContent("Algo salió mal. Inténtalo de nuevo.");
      expect(alerta).toHaveFocus();
      expect(screen.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeInTheDocument();
    });
  });

  it("modo restringido (secuencia del revisor): con los códigos a la vista no se puede cambiar la contraseña y no se pierden", async () => {
    const restringido = { ...YO, rol: "admin" as const, equipo_id: null, equipo_nombre: null, totp_requerido: true, totp_activo: false };
    const { usuario, de } = await enCuenta(restringido, {
      "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
      "POST /api/yo/contrasena": { estado: 200, cuerpo: { ...restringido, totp_activo: true } },
    });
    await usuario.click(within(seccion("Verificación en dos pasos")).getByRole("button", { name: "Activar verificación" }));
    await usuario.type(await screen.findByLabelText("Código de 6 dígitos"), "123456");
    await usuario.type(screen.getByLabelText("Tu contraseña actual"), ACTUAL);
    await usuario.click(screen.getByRole("button", { name: "Confirmar y activar" }));
    await screen.findByRole("list", { name: "Códigos de recuperación" });

    // Lo que hizo el revisor: ir a "Contraseña" para cambiarla. No se abre.
    // Con el cuadro de los códigos abierto, el resto es inerte: se busca en el DOM.
    const abrir = [...document.querySelectorAll("button")].find((boton) => boton.textContent === "Cambiar contraseña");
    expect(abrir).toBeDisabled();
    if (abrir) await usuario.click(abrir);
    expect(document.getElementById("cuenta-contrasena-actual")).toBeNull();
    expect(de("POST /api/yo/contrasena")).toHaveLength(0);
    expect(de("GET /api/yo")).toHaveLength(1);
    expect(screen.getByRole("list", { name: "Códigos de recuperación" })).toBeInTheDocument();
  });

  it("con los códigos a la vista no se puede cerrar la sesión en todos los dispositivos", async () => {
    const restringido = { ...YO, rol: "admin" as const, equipo_id: null, equipo_nombre: null, totp_requerido: true, totp_activo: false };
    const { usuario, de } = await enCuenta(restringido, {
      "POST /api/yo/totp": [{ estado: 200, cuerpo: { uri: URI_TOTP } }, { estado: 200, cuerpo: { codigos_recuperacion: CODIGOS } }],
      "DELETE /api/sesiones": { estado: 204 },
    });
    const boton = within(seccion("Tus sesiones")).getByRole("button", { name: "Cerrar sesión en todos mis dispositivos" });
    expect(boton).toBeEnabled();
    await usuario.click(within(seccion("Verificación en dos pasos")).getByRole("button", { name: "Activar verificación" }));
    await usuario.type(await screen.findByLabelText("Código de 6 dígitos"), "123456");
    await usuario.type(screen.getByLabelText("Tu contraseña actual"), ACTUAL);
    await usuario.click(screen.getByRole("button", { name: "Confirmar y activar" }));
    await screen.findByRole("list", { name: "Códigos de recuperación" });

    expect(boton).toBeDisabled();
    expect(document.getElementById("cuenta-sesiones-titulo")?.closest("section")).toHaveTextContent("Guarda primero tus códigos de recuperación.");
    await usuario.click(boton);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(de("DELETE /api/sesiones")).toHaveLength(0);
    expect(screen.getByRole("list", { name: "Códigos de recuperación" })).toBeInTheDocument();
  });

  describe("orden de la página (crítica, paso 4)", () => {
    it("los saltos llevan a Avisos, Ausencias, Seguridad, Sesiones y Apps conectadas", async () => {
      await enCuenta(YO);
      const indice = screen.getByRole("navigation", { name: "En esta página" });
      const saltos = within(indice).getAllByRole("link");
      expect(saltos.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Avisos", "#avisos"],
        ["Ausencias", "#ausencias"],
        ["Seguridad", "#seguridad"],
        ["Sesiones", "#sesiones"],
        ["Apps conectadas", "#apps"],
      ]);
      expect(seccion("Seguridad")).toHaveAttribute("id", "seguridad");
      expect(seccion("Tus sesiones")).toHaveAttribute("id", "sesiones");
      // Justo tras los datos, antes de los avisos.
      const datos = seccion("Tus datos");
      expect(datos.compareDocumentPosition(indice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(indice.compareDocumentPosition(await screen.findByRole("region", { name: "Avisos" }, { timeout: 5000 })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("en el modo restringido (sin avisos) no hay salto a Avisos", async () => {
      await enCuenta({ ...YO, totp_requerido: true, totp_activo: false });
      const saltos = within(screen.getByRole("navigation", { name: "En esta página" })).getAllByRole("link");
      expect(saltos.map((a) => a.textContent)).toEqual(["Seguridad", "Sesiones"]);
    });

    it("Seguridad reúne la verificación en dos pasos y la contraseña, con sus títulos debajo", async () => {
      await enCuenta(YO);
      const seguridad = seccion("Seguridad");
      expect(within(seguridad).getByRole("heading", { level: 2, name: "Seguridad" })).toBeInTheDocument();
      expect(seguridad).toContainElement(seccion("Verificación en dos pasos"));
      expect(seguridad).toContainElement(seccion("Contraseña"));
      expect(within(seguridad).getByRole("heading", { level: 3, name: "Contraseña" })).toBeInTheDocument();
      expect(within(seguridad).getByRole("heading", { level: 3, name: "Verificación en dos pasos" })).toBeInTheDocument();
    });

    it("la contraseña empieza plegada: «Cambiar contraseña» la abre y «Cancelar» la vuelve a plegar", async () => {
      const { usuario } = await enCuenta(YO);
      const s = seccion("Contraseña");
      expect(within(s).queryByLabelText("Contraseña actual")).not.toBeInTheDocument();
      const abrir = within(s).getByRole("button", { name: "Cambiar contraseña" });

      await usuario.click(abrir);
      expect(within(s).getByLabelText("Contraseña actual")).toHaveFocus();
      expect(within(s).getByLabelText("Nueva contraseña")).toHaveAccessibleDescription(expect.stringContaining("Se cerrarán tus otras sesiones."));
      expect(within(s).queryByRole("button", { name: "Cambiar contraseña" })).not.toBeInTheDocument();

      await usuario.type(within(s).getByLabelText("Contraseña actual"), ACTUAL);
      await usuario.click(within(s).getByRole("button", { name: "Cancelar" }));
      expect(within(s).queryByLabelText("Contraseña actual")).not.toBeInTheDocument();
      expect(within(s).getByRole("button", { name: "Cambiar contraseña" })).toHaveFocus();
      // Lo cancelado no vuelve al abrirla otra vez.
      await usuario.click(within(s).getByRole("button", { name: "Cambiar contraseña" }));
      expect(within(s).getByLabelText("Contraseña actual")).toHaveValue("");
    });
  });
});
