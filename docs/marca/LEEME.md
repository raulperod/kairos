# Marca de Kairos

Originales entregados por Raul el 2026-11-13. No se editan aquí: si cambia la marca, se
reemplazan estos archivos y se vuelven a copiar o generar los de la aplicación.

| Archivo | Qué es | Dónde se usa |
|---|---|---|
| `horizontal.svg` | Símbolo y palabra en tinta impresa (#1b5a51) | Sus trazos están en `web/src/componentes/Marca.tsx` con `currentColor` (barra de escritorio y acceso) |
| `negativo.svg` | Lo mismo en cartulina clara (#e8edea) | Referencia del tema oscuro (en la app, `tinta`) |
| `positivo.svg` | Lo mismo en tinta (#16201c) | Impresos en una tinta |
| `palabra.svg` | Solo la palabra | Sin uso en la app por ahora |
| `simbolo.svg` | Solo el símbolo, 32 × 32 | Sin uso en la app por ahora |
| `favicon.svg` | Símbolo para la pestaña del navegador | Copia en `web/public/favicon.svg` |
| `pwa.svg` | Símbolo claro sobre tinta impresa, 512 × 512 | Copia en `web/public/pwa.svg` y fuente de los PNG |

Los PNG de `web/public/` (`icono-192.png`, `icono-512.png`, `icono-mascara-512.png` y
`apple-touch-icon.png`) se rasterizaron de `pwa.svg` con el Edge de Playwright. La versión de
máscara y la de Apple van a sangre (sin las esquinas redondeadas): el sistema recorta su
propia forma, y el símbolo queda dentro de la zona segura.
