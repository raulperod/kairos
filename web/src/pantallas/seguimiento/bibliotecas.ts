// Carga diferida de las bibliotecas pesadas de Seguimiento. Cada `import()` hace que la
// compilación ponga la biblioteca en su propio archivo, que el navegador baja solo la primera
// vez que se necesita (al abrir Estadísticas o al generar el PDF), no al abrir la aplicación.

/**
 * ECharts con lo que usan las gráficas ya registrado (`echarts.ts`: barras, rejilla, `aria` y el
 * dibujo en lienzo). Núcleo y piezas van en el mismo `import()`, así salen juntos en archivos
 * aparte y el principal no lleva nada de ECharts.
 */
export function cargarECharts(): Promise<typeof import("./echarts")> {
  return import("./echarts");
}

/** jsPDF y su complemento de tablas (el reporte en PDF). */
export async function cargarJsPdf(): Promise<{ jsPDF: typeof import("jspdf").jsPDF; autoTable: typeof import("jspdf-autotable").autoTable }> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable };
}
