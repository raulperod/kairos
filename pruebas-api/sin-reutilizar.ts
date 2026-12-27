// Cada `fetch` de las pruebas abre su propia conexión. Las llamadas síncronas (`spawnSync` en
// `sqlArchivo` y `crear-admin`, o muchas siembras seguidas) detienen el hilo; mientras tanto el
// cliente no puede atender el cierre que `wrangler dev` hace a los 15 s de inactividad, y el siguiente pedido reutiliza ese
// socket muerto: `ECONNRESET` sin que ninguna aserción falle.
const original = globalThis.fetch;

globalThis.fetch = (entrada, opciones) => {
  const encabezados = new Headers(
    opciones?.headers ?? (entrada instanceof Request ? entrada.headers : undefined),
  );
  encabezados.set("Connection", "close");
  return original(entrada, { ...opciones, headers: encabezados });
};
