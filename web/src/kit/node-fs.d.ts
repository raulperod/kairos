// Lo poco de Node que usa `coherencia.test.ts` (Vitest corre en Node). Sin @types/node: el código
// de `src` es del navegador y no debe ver sus globales (ver `tipos/sin-node.ts`).
declare module "node:fs" {
  export function readFileSync(ruta: string, codificacion: "utf8"): string;
  export function readdirSync(ruta: string, opciones: { recursive: true; encoding: "utf8" }): string[];
}

interface ImportMeta {
  /** Carpeta del archivo (la define Vitest). */
  readonly dirname: string;
}
