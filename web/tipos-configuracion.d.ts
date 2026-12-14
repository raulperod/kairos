// Declaración mínima para los archivos de configuración (vite.config.ts), que corren en Node:
// sin @types/node, solo lo que se usa.
declare const process: { env: Record<string, string | undefined> };
