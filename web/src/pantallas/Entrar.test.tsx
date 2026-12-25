import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  BLOQUEADA,
  CREDENCIALES_INCORRECTAS,
  diferida,
  type Manejador,
  NO_AUTENTICADO,
  simularApi,
  type Simulada,
  validacion,
  YO,
} from "../pruebas/api";
import { esperarHoy, renderizarApp } from "../pruebas/aplicacion";

const FALTA_CODIGO = validacion("Ingresa tu código de verificación", "codigo");

/** Monta la aplicación sin sesión, en Entrar, con `POST /api/sesion` simulado. */
async function enEntrar(sesion: Manejador | Manejador[]) {
  const api = simularApi({ "GET /api/yo": NO_AUTENTICADO, "POST /api/sesion": sesion });
  const { usuario } = renderizarApp("/entrar");
  await screen.findByRole("heading", { name: "Iniciar sesión" });
  const enviarCredenciales = async (correo = YO.correo, contrasena = "contraseña secreta") => {
    await usuario.clear(screen.getByLabelText("Correo"));
    await usuario.type(screen.getByLabelText("Correo"), correo);
    await usuario.type(screen.getByLabelText("Contraseña"), contrasena);
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
  };
  const posts = () => api.llamadas.filter((l) => l.metodo === "POST");
  return { usuario, enviarCredenciales, posts };
}

describe("Entrar", () => {
  it("tiene campos etiquetados con el tipo y autocompletado correctos", async () => {
    await enEntrar({ estado: 200, cuerpo: YO });
    const correo = screen.getByLabelText("Correo");
    const contrasena = screen.getByLabelText("Contraseña");
    expect(correo).toHaveAttribute("type", "email");
    expect(correo).toHaveAttribute("autocomplete", "username");
    expect(contrasena).toHaveAttribute("type", "password");
    expect(contrasena).toHaveAttribute("autocomplete", "current-password");
  });

  it("envía exactamente {correo, contrasena, confiar}, con el correo recortado", async () => {
    const { enviarCredenciales, posts } = await enEntrar({ estado: 200, cuerpo: YO });
    await enviarCredenciales("  ana.lopez@ejemplo.mx  ", " clave con espacios ");
    expect(await esperarHoy()).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
    expect(posts()[0].ruta).toBe("/api/sesion");
    expect(posts()[0].cuerpo).toStrictEqual({ correo: "ana.lopez@ejemplo.mx", contrasena: " clave con espacios ", confiar: false });
  });

  it("con campos vacíos avisa sin llamar a la API y enfoca el primero", async () => {
    const { usuario, posts } = await enEntrar({ estado: 200, cuerpo: YO });
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    const correo = screen.getByLabelText("Correo");
    expect(correo).toHaveAttribute("aria-invalid", "true");
    expect(correo).toHaveAccessibleDescription("Escribe tu correo");
    expect(screen.getByLabelText("Contraseña")).toHaveAccessibleDescription("Escribe tu contraseña");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Escribe tu correo", "Escribe tu contraseña"]);
    expect(correo).toHaveFocus();
    expect(posts()).toHaveLength(0);
  });

  it("ante 401 muestra el mensaje del servidor, limpia la contraseña y la enfoca para reescribirla", async () => {
    const { enviarCredenciales } = await enEntrar(CREDENCIALES_INCORRECTAS);
    await enviarCredenciales();
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Correo o contraseña incorrectos");
    const correo = screen.getByLabelText("Correo");
    const contrasena = screen.getByLabelText("Contraseña");
    expect(contrasena).toHaveValue("");
    expect(correo).toHaveValue(YO.correo);
    for (const campo of [correo, contrasena]) {
      expect(campo).toHaveAttribute("aria-invalid", "true");
      expect(campo).toHaveAccessibleDescription(/Correo o contraseña incorrectos/);
    }
    expect(contrasena).toHaveFocus();
  });

  it("corregir un campo borra su error y su aria-invalid, sin tocar los de los demás", async () => {
    const { usuario } = await enEntrar({ estado: 200, cuerpo: YO });
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    const correo = screen.getByLabelText("Correo");
    const contrasena = screen.getByLabelText("Contraseña");
    await usuario.type(correo, "a");
    expect(correo).not.toHaveAttribute("aria-invalid");
    expect(correo).not.toHaveAccessibleDescription();
    expect(contrasena).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual(["Escribe tu contraseña"]);
  });

  it("el aviso general se borra al cambiar cualquier campo", async () => {
    const { usuario, enviarCredenciales } = await enEntrar(CREDENCIALES_INCORRECTAS);
    await enviarCredenciales();
    await screen.findByRole("alert");
    await usuario.type(screen.getByLabelText("Contraseña"), "x");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Correo")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Contraseña")).not.toHaveAttribute("aria-invalid");
  });

  it("ante 423 muestra el mensaje de cuenta bloqueada", async () => {
    const { enviarCredenciales } = await enEntrar(BLOQUEADA);
    await enviarCredenciales();
    expect(await screen.findByRole("alert")).toHaveTextContent("La cuenta está bloqueada temporalmente");
  });

  it("un 422 de otro campo pone el mensaje junto a ese campo", async () => {
    const { enviarCredenciales } = await enEntrar(validacion("Este dato es obligatorio", "contrasena"));
    await enviarCredenciales();
    const contrasena = await screen.findByLabelText("Contraseña");
    await screen.findByRole("alert");
    expect(contrasena).toHaveAttribute("aria-invalid", "true");
    expect(contrasena).toHaveAccessibleDescription("Este dato es obligatorio");
    expect(contrasena).toHaveFocus();
    expect(screen.getByLabelText("Correo")).not.toHaveAttribute("aria-invalid");
  });

  it.each<[string, Simulada]>([
    ["un fallo de red", "red"],
    ["un 502 del proxy", { estado: 502, texto: "Bad gateway" }],
  ])("ante %s muestra un aviso general", async (_caso, respuesta) => {
    const { enviarCredenciales } = await enEntrar(respuesta);
    await enviarCredenciales();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo conectar con el servidor. Inténtalo de nuevo.");
  });

  it("mientras envía, el botón queda deshabilitado y no se puede enviar dos veces", async () => {
    const respuesta = diferida<Simulada>();
    const { usuario, enviarCredenciales, posts } = await enEntrar(() => respuesta.promesa);
    await enviarCredenciales();
    const boton = screen.getByRole("button", { name: /Entrando/ });
    expect(boton).toHaveAttribute("aria-disabled", "true");
    await usuario.click(boton);
    await usuario.type(screen.getByLabelText("Contraseña"), "{Enter}");
    expect(posts()).toHaveLength(1);
    respuesta.resolver({ estado: 200, cuerpo: YO });
    expect(await esperarHoy()).toBeInTheDocument();
  });

  describe("paso del código de verificación", () => {
    it("aparece solo tras un 422 de codigo, con el foco en el código, y reenvía los tres campos", async () => {
      const { usuario, enviarCredenciales, posts } = await enEntrar([FALTA_CODIGO, { estado: 200, cuerpo: YO }]);
      expect(screen.queryByLabelText("Código")).not.toBeInTheDocument();
      await enviarCredenciales(YO.correo, "contraseña secreta");

      expect(await screen.findByRole("heading", { name: "Código de verificación" })).toBeInTheDocument();
      const codigo = screen.getByLabelText("Código");
      expect(codigo).toHaveFocus();
      // Sin teclado numérico: el código de recuperación lleva letras.
      expect(codigo).not.toHaveAttribute("inputmode");
      expect(codigo).toHaveAttribute("autocomplete", "one-time-code");
      expect(codigo).not.toHaveAttribute("maxlength");
      expect(codigo).not.toHaveAttribute("pattern");
      expect(codigo).toHaveAccessibleDescription(/código de recuperación/);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();

      await usuario.type(codigo, "abcde-fghij");
      await usuario.click(screen.getByRole("button", { name: "Verificar" }));
      expect(await esperarHoy()).toBeInTheDocument();
      expect(posts()[1].cuerpo).toStrictEqual({
        correo: YO.correo,
        contrasena: "contraseña secreta",
        codigo: "abcde-fghij",
        confiar: false,
      });
    });

    it("ante 401 en el código, avisa, limpia el código y sigue en ese paso", async () => {
      const { usuario, enviarCredenciales, posts } = await enEntrar([
        FALTA_CODIGO,
        CREDENCIALES_INCORRECTAS,
        { estado: 200, cuerpo: YO },
      ]);
      await enviarCredenciales();
      await usuario.type(await screen.findByLabelText("Código"), "123456");
      await usuario.click(screen.getByRole("button", { name: "Verificar" }));

      // La contraseña se aceptó un instante antes: el 401 es por el código.
      const alerta = await screen.findByRole("alert");
      expect(alerta).toHaveTextContent("El código no es correcto.");
      expect(alerta).toHaveTextContent("Revisa tu aplicación de autenticación o usa un código de recuperación.");
      expect(alerta).not.toHaveTextContent("Correo o contraseña incorrectos");
      const codigo = screen.getByLabelText("Código");
      expect(codigo).toHaveValue("");
      expect(codigo).toHaveFocus();
      expect(screen.getByRole("heading", { name: "Código de verificación" })).toBeInTheDocument();

      await usuario.type(codigo, "654321");
      await usuario.click(screen.getByRole("button", { name: "Verificar" }));
      expect(await esperarHoy()).toBeInTheDocument();
      expect(posts()[2].cuerpo).toStrictEqual({ correo: YO.correo, contrasena: "contraseña secreta", codigo: "654321", confiar: false });
    });

    it("código vacío avisa sin llamar a la API", async () => {
      const { usuario, enviarCredenciales, posts } = await enEntrar(FALTA_CODIGO);
      await enviarCredenciales();
      await screen.findByLabelText("Código");
      await usuario.click(screen.getByRole("button", { name: "Verificar" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Escribe el código");
      expect(screen.getByLabelText("Código")).toHaveAttribute("aria-invalid", "true");
      expect(posts()).toHaveLength(1);
    });

    it("Volver regresa al primer paso con el correo y sin contraseña", async () => {
      const { usuario, enviarCredenciales } = await enEntrar(FALTA_CODIGO);
      await enviarCredenciales();
      await screen.findByLabelText("Código");
      await usuario.click(screen.getByRole("button", { name: "Volver" }));
      expect(screen.getByRole("heading", { name: "Iniciar sesión" })).toBeInTheDocument();
      expect(screen.getByLabelText("Correo")).toHaveValue(YO.correo);
      expect(screen.getByLabelText("Contraseña")).toHaveValue("");
      expect(screen.queryByLabelText("Código")).not.toBeInTheDocument();
    });
  });

  describe("confiar en este navegador", () => {
    const CASILLA = "Confiar en este navegador durante 7 días";

    it("la_casilla_empieza_desmarcada_y_viaja_como_confiar", async () => {
      const { usuario, enviarCredenciales, posts } = await enEntrar([CREDENCIALES_INCORRECTAS, { estado: 200, cuerpo: YO }]);
      const casilla = screen.getByRole("checkbox", { name: CASILLA });
      expect(casilla).not.toBeChecked();
      expect(casilla).toHaveAccessibleDescription("Solo en tus equipos; no la marques en una computadora compartida.");

      await enviarCredenciales();
      await screen.findByRole("alert");
      expect(posts()[0].cuerpo).toStrictEqual({ correo: YO.correo, contrasena: "contraseña secreta", confiar: false });

      await usuario.click(screen.getByRole("checkbox", { name: CASILLA }));
      expect(screen.getByRole("checkbox", { name: CASILLA })).toBeChecked();
      await usuario.type(screen.getByLabelText("Contraseña"), "contraseña secreta");
      await usuario.click(screen.getByRole("button", { name: "Entrar" }));
      expect(await esperarHoy()).toBeInTheDocument();
      expect(posts()[1].cuerpo).toStrictEqual({ correo: YO.correo, contrasena: "contraseña secreta", confiar: true });
    });

    it("confiar_se_conserva_en_el_paso_del_codigo", async () => {
      const { usuario, enviarCredenciales, posts } = await enEntrar([FALTA_CODIGO, FALTA_CODIGO, { estado: 200, cuerpo: YO }]);
      await usuario.click(screen.getByRole("checkbox", { name: CASILLA }));
      await enviarCredenciales();

      // Con el paso del código a la vista, la casilla no se muestra.
      await screen.findByLabelText("Código");
      expect(screen.queryByRole("checkbox", { name: CASILLA })).not.toBeInTheDocument();

      // "Volver" la muestra como estaba.
      await usuario.click(screen.getByRole("button", { name: "Volver" }));
      expect(screen.getByRole("checkbox", { name: CASILLA })).toBeChecked();

      await usuario.type(screen.getByLabelText("Contraseña"), "contraseña secreta");
      await usuario.click(screen.getByRole("button", { name: "Entrar" }));
      await usuario.type(await screen.findByLabelText("Código"), "123456");
      await usuario.click(screen.getByRole("button", { name: "Verificar" }));
      expect(await esperarHoy()).toBeInTheDocument();
      expect(posts().map((p) => p.cuerpo)).toStrictEqual([
        { correo: YO.correo, contrasena: "contraseña secreta", confiar: true },
        { correo: YO.correo, contrasena: "contraseña secreta", confiar: true },
        { correo: YO.correo, contrasena: "contraseña secreta", codigo: "123456", confiar: true },
      ]);
    });
  });

  it("el interruptor de tema está disponible sin barra de navegación", async () => {
    await enEntrar({ estado: 200, cuerpo: YO });
    expect(screen.getByRole("button", { name: /tema/i })).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    expect(within(document.body).queryByRole("link")).not.toBeInTheDocument();
  });
});
