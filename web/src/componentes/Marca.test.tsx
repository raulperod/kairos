import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HOY_VACIO } from "../pruebas/actividades";
import { NO_AUTENTICADO, simularApi, YO } from "../pruebas/api";
import { renderizarApp } from "../pruebas/aplicacion";
import html from "../../index.html?raw";
import manifiestoTexto from "../../public/manifest.webmanifest?raw";
import { Marca } from "./Marca";

describe("Marca", () => {
  it("es una imagen con el nombre «Kairos» y se pinta con el color del texto (currentColor)", () => {
    const { container } = render(<Marca />);
    const svg = screen.getByRole("img", { name: "Kairos" });
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg).toHaveAttribute("viewBox", "0 0 152 32");
    // Un solo color heredado: el tema decide (tinta impresa en claro, tinta clara en oscuro).
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  it("la barra de escritorio enlaza la marca con Hoy", async () => {
    simularApi({ "GET /api/yo": { estado: 200, cuerpo: YO }, "GET /api/hoy": HOY_VACIO });
    renderizarApp("/");
    await screen.findByRole("navigation", { name: "Principal" });
    const enlace = screen.getByRole("link", { name: "Kairos" });
    expect(enlace).toHaveAttribute("href", "/");
    expect(enlace.querySelector("svg.marca")).not.toBeNull();
  });

  it("la pantalla de acceso muestra la marca", async () => {
    simularApi({ "GET /api/yo": NO_AUTENTICADO });
    renderizarApp("/entrar");
    expect(await screen.findByRole("img", { name: "Kairos" })).toHaveClass("marca");
  });
});

describe("index.html", () => {
  it("enlaza el favicon SVG, el icono de Apple y el manifiesto (con credenciales, por Cloudflare Access)", () => {
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />');
  });

  it("el manifiesto declara Kairos con sus iconos y los colores de la charola", () => {
    const manifiesto = JSON.parse(manifiestoTexto);
    // `id` fija la identidad de la app instalada: sin él, Chrome la deriva de start_url y un
    // cambio de start_url la volvería otra app.
    expect(manifiesto).toMatchObject({ id: "/", name: "Kairos", short_name: "Kairos", lang: "es", start_url: "/", scope: "/", display: "standalone", theme_color: "#1b5a51", background_color: "#e8edea" });
    expect(manifiesto.icons.map((i: { src: string; sizes: string; purpose: string }) => `${i.src} ${i.sizes} ${i.purpose}`)).toEqual([
      "/pwa.svg any any",
      "/icono-192.png 192x192 any",
      "/icono-512.png 512x512 any",
      "/icono-mascara-512.png 512x512 maskable",
    ]);
  });
});
