// Comprobación de tipos que corre `tsc` en `npm run build` (nadie la importa y Vitest no la
// toma por prueba): el código de `src` es del navegador y NO debe ver los tipos de Node. Si
// algún paquete de tipos vuelve a colar `@types/node` (como hacía `@types/qrcode`), `process`
// existiría, esta línea dejaría de ser un error y `tsc` fallaría por el `@ts-expect-error`
// sin usar.
// @ts-expect-error `process` no es un global del navegador.
export const sinProcess = process.env;
