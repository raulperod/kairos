/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { ajustarPeticion, type PeticionProxy } from "./proxy-desarrollo.ts";

type EmisorProxy = { on(evento: "proxyReq", oyente: (peticion: PeticionProxy) => void): void };

/** Worker local (`npm run dev` en la raíz). */
const DESTINO = "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: DESTINO,
        changeOrigin: true,
        // Solo para el servidor de desarrollo (ver proxy-desarrollo.ts): pone X-Dev-Correo con
        // DEV_CORREO, quita los X-Dev-* del cliente y cambia el Origin por el del Worker.
        configure(proxy) {
          // Sin @types/node el tipo de `proxy` no muestra los métodos de EventEmitter: se
          // declara solo `on`, que es lo único que se usa.
          const emisor = proxy as unknown as EmisorProxy;
          emisor.on("proxyReq", ajustarPeticion(process.env.DEV_CORREO, DESTINO));
        },
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/pruebas/preparar.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
