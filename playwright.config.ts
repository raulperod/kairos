import { defineConfig } from "@playwright/test";

// Recorrido de punta a punta: un navegador real (el Microsoft Edge instalado en la máquina;
// no se descarga ningún navegador) contra el Worker real con la interfaz compilada.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  globalSetup: "./e2e/preparacion.ts",
  // Una sola prueba larga y un solo trabajador: comparten la misma base.
  workers: 1,
  fullyParallel: false,
  // Sin reintentos: un recorrido inestable es un hallazgo, no algo que tapar.
  retries: 0,
  timeout: 3 * 60 * 1000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:8797",
    channel: "msedge",
    // Solo al fallar: así las corridas buenas no dejan contraseñas temporales en artefactos.
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "es-MX",
  },
});
