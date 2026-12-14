import { defineConfig } from "vitest/config";

// Pruebas unitarias de las funciones puras (en Node). Las de integración, con los dos Workers
// locales, están en `pruebas-api/mcp-oauth.test.ts`.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
  },
});
