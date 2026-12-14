// Capturas de la maqueta de la fase 5, con Playwright y Edge (como las de la fase 3).
// Uso, desde la raíz del proyecto:  node docs/maqueta/fase-5/capturar.mjs
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const aqui = dirname(fileURLToPath(import.meta.url));
const salida = join(aqui, "capturas");
await mkdir(salida, { recursive: true });

const navegador = await chromium.launch({ channel: "msedge" });
let hechas = 0;

async function captura(url, ancho, archivo, opciones = {}) {
  const pagina = await navegador.newPage({ viewport: { width: ancho, height: 900 }, locale: "es-MX", ...opciones });
  await pagina.goto(url);
  await pagina.evaluate(() => document.fonts.ready);
  await pagina.screenshot({ path: join(salida, archivo), fullPage: true });
  await pagina.close();
  hechas++;
}


// Avisos, estados y notificaciones, en celular (375) y escritorio (1 280), claro y oscuro.
const indice = pathToFileURL(join(aqui, "index.html")).href;
for (const solo of ["avisos", "piezas", "notis"]) {
  for (const [vista, ancho] of [["celular", 375], ["escritorio", 1280]]) {
    for (const tema of ["claro", "oscuro"]) {
      await captura(`${indice}#solo=${solo}&vista=${vista}&tema=${tema}&captura`, ancho, `${solo}-${vista}-${tema}.png`);
    }
  }
}

await navegador.close();
console.log(`Listas ${hechas} capturas en ${salida}`);
