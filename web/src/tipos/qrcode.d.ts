// Declaración mínima de `qrcode`: solo lo que usa `componentes/CodigoQr.tsx`. Sustituye a
// `@types/qrcode`, que arrastraba los tipos de Node a todo `src` (ver `sin-node.ts`).
declare module "qrcode" {
  interface Modulos {
    /** Lado de la matriz, en módulos. */
    readonly size: number;
    /** `true` (o 1) si el módulo de esa fila y columna es oscuro. */
    get(fila: number, columna: number): number | boolean;
  }
  interface OpcionesQr {
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  }
  const QRCode: {
    create(texto: string, opciones?: OpcionesQr): { modules: Modulos };
  };
  export default QRCode;
}
