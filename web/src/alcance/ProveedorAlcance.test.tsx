import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HOY_VACIO } from "../pruebas/actividades";
import { simularApi } from "../pruebas/api";
import { esperarHoy, renderizarApp, rutaActual } from "../pruebas/aplicacion";
import { ANA, LAURA, PERSONAS_JEFE, YO_JEFE } from "../pruebas/cuentas";
import { CLAVE_ALCANCE, useAlcance } from "./ProveedorAlcance";

const selector = () => screen.findByRole("combobox", { name: "Viendo" });
const rutasHoy = (llamadas: { ruta: string }[]) => llamadas.filter((l) => l.ruta.startsWith("/api/hoy")).map((l) => l.ruta);

/** Muestra lo que da `useAlcance` para comprobarlo desde fuera de las pantallas. */
function Sonda() {
  const { alcance, esPropio, personas } = useAlcance();
  return <output data-testid="sonda">{`${JSON.stringify(alcance)} ${esPropio ? "propio" : "ajeno"} ${personas.length}`}</output>;
}

/** La jefa entra a Hoy y elige a Ana; devuelve la lista ya con Ana elegida. */
async function elegirAna(usuario: ReturnType<typeof renderizarApp>["usuario"]) {
  const lista = await selector();
  await within(lista).findByRole("option", { name: ANA.nombre });
  await usuario.selectOptions(lista, ANA.nombre);
  return lista;
}

describe("ProveedorAlcance", () => {
  it("useAlcance da el alcance, si es el propio y las personas que alcanza", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/hoy?usuario=7": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    const { usuario } = renderizarApp("/", <Sonda />);
    await waitFor(() => expect(screen.getByTestId("sonda")).toHaveTextContent('{"tipo":"yo"} propio 3'));
    await elegirAna(usuario);
    expect(screen.getByTestId("sonda")).toHaveTextContent(`{"tipo":"persona","id":${ANA.id}} ajeno 3`);
  });

  it("el alcance sobrevive a navegar entre pantallas y se borra al cerrar sesión", async () => {
    const { llamadas } = simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO_JEFE },
      "GET /api/hoy": HOY_VACIO,
      "GET /api/hoy?usuario=7": HOY_VACIO,
      "GET /api/personas": PERSONAS_JEFE,
      "DELETE /api/sesion": { estado: 200, cuerpo: { ok: true } },
      "POST /api/sesion": { estado: 200, cuerpo: YO_JEFE },
    });
    const { usuario } = renderizarApp("/");
    await elegirAna(usuario);
    const nav = () => screen.getByRole("navigation", { name: "Principal" });
    await usuario.click(within(nav()).getByRole("link", { name: "Cuenta" }));
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    await usuario.click(within(nav()).getByRole("link", { name: "Hoy" }));
    expect(await selector()).toHaveValue(`persona:${ANA.id}`);
    await waitFor(() => expect(rutasHoy(llamadas).at(-1)).toBe(`/api/hoy?usuario=${ANA.id}`));

    await usuario.click(screen.getAllByRole("button", { name: "Cerrar sesión" })[0]);
    await screen.findByRole("heading", { name: "Iniciar sesión" });
    expect(sessionStorage.length).toBe(0);
    const antes = rutasHoy(llamadas).length;
    await usuario.type(screen.getByLabelText("Correo"), YO_JEFE.correo);
    await usuario.type(screen.getByLabelText("Contraseña"), "secreta");
    await usuario.click(screen.getByRole("button", { name: "Entrar" }));
    await esperarHoy();
    expect(rutaActual()).toBe("/");
    expect(await selector()).toHaveValue("yo");
    await waitFor(() => expect(rutasHoy(llamadas).slice(antes)).toEqual(["/api/hoy"]));
  });

  it("al recargar la página conserva el alcance elegido sin pedir antes lo propio", async () => {
    const api = { "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/hoy?usuario=7": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE };
    simularApi(api);
    const primera = renderizarApp("/");
    await elegirAna(primera.usuario);
    primera.unmount();

    const { llamadas } = simularApi(api);
    renderizarApp("/");
    expect(await selector()).toHaveValue(`persona:${ANA.id}`);
    await waitFor(() => expect(rutasHoy(llamadas)).toEqual([`/api/hoy?usuario=${ANA.id}`]));
  });

  it("un alcance guardado que ya no viene en las personas vuelve a «Mis actividades»", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/hoy?usuario=7": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    const primera = renderizarApp("/");
    await elegirAna(primera.usuario);
    primera.unmount();

    // Ana dejó el equipo (o se desactivó su cuenta): ya no viene.
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": { estado: 200, cuerpo: [LAURA] } });
    renderizarApp("/");
    await esperarHoy();
    await waitFor(() => expect(rutasHoy(llamadas)).toEqual(["/api/hoy"]));
    expect(await selector()).toHaveValue("yo");
    expect(screen.queryByRole("button", { name: "Volver a mis actividades" })).not.toBeInTheDocument();
  });

  it("un valor corrupto en sessionStorage deja «Mis actividades» sin romper", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, "{esto no es json");
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    renderizarApp("/");
    await esperarHoy();
    expect(await selector()).toHaveValue("yo");
    await waitFor(() => expect(rutasHoy(llamadas)).toEqual(["/api/hoy"]));
  });

  it("lo guardado por otro usuario se ignora", async () => {
    sessionStorage.setItem(CLAVE_ALCANCE, JSON.stringify({ usuario: 99, alcance: { tipo: "persona", id: ANA.id } }));
    const { llamadas } = simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO_JEFE }, "GET /api/hoy": HOY_VACIO, "GET /api/personas": PERSONAS_JEFE });
    renderizarApp("/");
    await esperarHoy();
    expect(await selector()).toHaveValue("yo");
    await waitFor(() => expect(rutasHoy(llamadas)).toEqual(["/api/hoy"]));
    expect(screen.queryByRole("button", { name: "Volver a mis actividades" })).not.toBeInTheDocument();
  });
});
