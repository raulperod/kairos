// Paso final de `npm run build`: comprueba que `dist/_headers` (copiado de `public/_headers`)
// sigue de acuerdo con el `dist/index.html` compilado. La Content-Security-Policy solo deja
// correr los scripts en línea cuyo SHA-256 lista; si el script del tema cambia y el hash no, el
// navegador lo bloquea en silencio y la página pinta con el tema equivocado. Falla el build.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./dist/index.html", import.meta.url), "utf8");
let cabeceras;
try {
  cabeceras = readFileSync(new URL("./dist/_headers", import.meta.url), "utf8");
} catch {
  fallar("falta dist/_headers (debe venir de web/public/_headers)");
}

const csp = /^\s+Content-Security-Policy:\s*(.+)$/m.exec(cabeceras)?.[1];
if (!csp) fallar("dist/_headers no tiene la línea Content-Security-Policy");
const scriptSrc = /(?:^|;)\s*script-src\s+([^;]+)/.exec(csp)?.[1] ?? "";
const permitidos = new Set(scriptSrc.match(/'sha256-[^']+'/g) ?? []);

// Los scripts en línea: los `<script>` sin `src`. El hash es del texto exacto entre las etiquetas.
const enLinea = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
  ([, texto]) => `'sha256-${createHash("sha256").update(texto, "utf8").digest("base64")}'`,
);
const faltan = enLinea.filter((hash) => !permitidos.has(hash));
if (faltan.length > 0) {
  fallar(`la CSP de public/_headers no permite el script en línea de index.html. Pon en script-src: ${faltan.join(" ")}`);
}
const sobran = [...permitidos].filter((hash) => !enLinea.includes(hash));
if (sobran.length > 0) fallar(`la CSP permite hashes que ya no corresponden a ningún script: ${sobran.join(" ")}`);
console.log(`Cabeceras de seguridad al día (${enLinea.length} script en línea con su hash en la CSP).`);

function fallar(motivo) {
  console.error(`comprobar-cabeceras: ${motivo}`);
  process.exit(1);
}
