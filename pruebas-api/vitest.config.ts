import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./global-setup.ts"],
    // La compilación a wasm ocurre en el globalSetup; aquí solo peticiones HTTP.
    testTimeout: 15_000,
    setupFiles: ["./sin-reutilizar.ts"],
    // Todos los archivos comparten la misma base SQLite local y cuentan filas en ella: se corren
    // de uno en uno.
    fileParallelism: false,
  },
});
