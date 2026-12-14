// "Avisos" llega con su propio código (`import()` diferido): si esa carga falla, solo
// la sección lo dice y "Reintentar" la vuelve a pedir.
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HOY_VACIO } from "../../pruebas/actividades";
import { simularApi, YO } from "../../pruebas/api";
import { renderizarApp } from "../../pruebas/aplicacion";

/** Cuántas cargas del módulo fallan todavía (se fija antes de cada prueba). */
const carga = vi.hoisted(() => ({ fallos: 0, intentos: 0 }));

// El `import("./SeccionAvisos")` real, salvo mientras queden `fallos`: entonces la promesa del
// `import()` se rechaza, como cuando el código no llega (sin red o tras un despliegue).
vi.mock("./SeccionAvisos", async (original) => {
  carga.intentos += 1;
  if (carga.fallos > 0) {
    carga.fallos -= 1;
    throw new TypeError("Failed to fetch dynamically imported module");
  }
  return original<typeof import("./SeccionAvisos")>();
});

const AVISOS = {
  resumen_activo: true,
  resumen_hora: "07:30",
  previo_activo: false,
  previo_minutos: 15,
  asignacion_activo: true,
  semanal_equipo_activo: false,
  semanal_disponible: false,
  correo: YO.correo,
  resumen_push: false,
  asignacion_push: false,
  previo_push: false,
  semanal_push: false,
  vapid_publica: null,
  equipos_con_notificaciones: 0,
};

describe("AvisosDiferidos", () => {
  it("un_import_fallido_muestra_el_aviso_y_reintentar_carga_la_seccion", async () => {
    carga.fallos = 1;
    carga.intentos = 0;
    // React avisa en la consola del error que atrapa el límite: aquí es lo esperado.
    const consola = vi.spyOn(console, "error").mockImplementation(() => {});
    simularApi({
      "GET /api/yo": { estado: 200, cuerpo: YO },
      "GET /api/hoy": HOY_VACIO,
      "GET /api/yo/avisos": { estado: 200, cuerpo: AVISOS },
    });
    const { usuario } = renderizarApp("/cuenta");
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });

    // La sección se vuelve a pintar en cada estado (cargando, fallo, cargada): se busca cada vez.
    const seccion = () => screen.getByRole("region", { name: "Avisos" });
    expect(await screen.findByText("No se pudo cargar esta sección.", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(within(seccion()).getByText("No se pudo cargar esta sección.")).toBeInTheDocument();
    expect(seccion()).toHaveTextContent(`Por correo a ${YO.correo}, y como notificación en los navegadores donde las actives.`);
    expect(within(seccion()).queryByRole("switch", { name: "Resumen del día, Correo" })).not.toBeInTheDocument();
    // El resto de Mi cuenta sigue en pie.
    expect(screen.getByRole("region", { name: "Tus datos" })).toBeInTheDocument();

    await usuario.click(within(seccion()).getByRole("button", { name: "Reintentar" }));

    expect(await screen.findByRole("switch", { name: "Resumen del día, Correo" }, { timeout: 5000 })).toBeChecked();
    expect(within(seccion()).getByRole("switch", { name: "Resumen del día, Correo" })).toBeInTheDocument();
    expect(within(seccion()).queryByText("No se pudo cargar esta sección.")).not.toBeInTheDocument();
    expect(carga.intentos).toBe(2);
    consola.mockRestore();
  }, 15000);
});
