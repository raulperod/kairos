import QRCode from "qrcode";
import { useMemo } from "react";

/** Margen en módulos alrededor del código (la "zona tranquila" que piden los lectores). */
const MARGEN = 4;

/**
 * Código QR dibujado aquí mismo como SVG a partir de `texto`: nada sale del navegador.
 * Siempre oscuro sobre claro (también en el tema oscuro), porque así lo leen las cámaras.
 */
export function CodigoQr({ texto, etiqueta }: { texto: string; etiqueta: string }) {
  const { lado, trazo } = useMemo(() => {
    const { modules } = QRCode.create(texto, { errorCorrectionLevel: "M" });
    let d = "";
    for (let fila = 0; fila < modules.size; fila += 1) {
      for (let columna = 0; columna < modules.size; columna += 1) {
        if (modules.get(fila, columna)) d += `M${columna + MARGEN} ${fila + MARGEN}h1v1h-1z`;
      }
    }
    return { lado: modules.size + MARGEN * 2, trazo: d };
  }, [texto]);

  return (
    <svg className="qr" role="img" aria-label={etiqueta} viewBox={`0 0 ${lado} ${lado}`} shapeRendering="crispEdges">
      <rect className="qr__fondo" width={lado} height={lado} />
      <path className="qr__modulos" d={trazo} />
    </svg>
  );
}
