// ECharts armado solo con lo que usan las gráficas de Kairos. Este módulo NO se importa de forma
// estática: lo carga `cargarECharts` (bibliotecas.ts) con `import()`, así la compilación lo pone
// en su propio archivo junto con lo que registra, y el archivo principal no lleva nada de ECharts.
//
// `echarts/core` no trae gráficas ni componentes: cada pieza se registra con `use([...])`. Con
// importaciones con nombre (y no `import * as echarts from "echarts"`) el empaquetador deja fuera
// el resto (mapas, pasteles, tooltips, leyendas…).
import { BarChart } from "echarts/charts";
import { AriaComponent, GridSimpleComponent } from "echarts/components";
import { init, use } from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

use([
  // Barras horizontales apiladas (renglones de cumplimiento y la cinta).
  BarChart,
  // La rejilla cartesiana con sus ejes de categoría y de valor (sin puntero de ejes).
  GridSimpleComponent,
  // `aria`: descripción para lector de pantalla y texturas (`decal`) para no depender del color.
  AriaComponent,
  // Dibujo en <canvas> (más ligero que SVG para unas cuantas barras).
  CanvasRenderer,
]);

export { init };
