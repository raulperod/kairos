import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./global-setup.ts"],
    // La compilación a wasm ocurre en el globalSetup; aquí solo peticiones HTTP.
    testTimeout: 15_000,
    // Todos los archivos comparten la misma base SQLite local: en paralelo, los procesos de
    // `wrangler d1 execute` chocan (SQLITE_BUSY). Se corren de uno en uno.
    fileParallelism: false,
  },
});
