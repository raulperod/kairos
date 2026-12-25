// Que la aplicación siga usando el kit (ver /kit.html y la sección "Kit" de DESIGN.md): valores solo
// en los tokens, piezas en lugar de marcado copiado y la maqueta al día con la aplicación.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SRC = `${import.meta.dirname}/..`;

const leer = (ruta: string) => readFileSync(ruta, "utf8").replace(/\r\n/g, "\n");
/** Los archivos bajo `src`, con `/` y relativos a `src`. */
const archivos = readdirSync(SRC, { recursive: true, encoding: "utf8" }).map((ruta) => ruta.replace(/\\/g, "/"));
const sinComentarios = (texto: string) => texto.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, "")).replace(/(^|[^:"'])\/\/.*$/gm, "$1");

/** Valores que no pueden salir de un token, con su porqué. Cada uno, la línea tal cual. */
const EXCEPCIONES_CSS: Record<string, string[]> = {
  // El código QR va siempre oscuro sobre claro, también en el tema oscuro (así lo leen las
  // cámaras): no puede seguir a los tokens, que cambian con el tema.
  "estilos/componentes.css": ["fill: #fbfcfb;", "fill: #16201c;"],
};

const SUELTOS: [string, RegExp][] = [
  ["duración suelta (usa --d-* o --retraso-*)", /(?<![\w.-])(\d*\.)?\d+m?s(?![\w-])/],
  ["curva suelta (usa --curva-*)", /cubic-bezier\(/],
  ["color literal (usa un token)", /#[0-9a-fA-F]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(/],
];

/** Las piezas del kit: ellas sí escriben sus propias clases. */
const PIEZAS = new Set(["componentes/EstadoVista.tsx", "componentes/Boton.tsx"]);

/** Las clases escritas en los `className` de un archivo (también en sus condicionales). */
function clases(codigo: string): string[] {
  return [...codigo.matchAll(/className=("[^"]*"|\{(?:[^{}]|\{[^{}]*\})*\})/g)].flatMap(([, valor]) =>
    [...valor.matchAll(/["'`]([^"'`]*)["'`]/g)].flatMap(([, texto]) => texto.split(/\s+/).filter(Boolean)),
  );
}

describe("coherencia con el kit", () => {
  it("los CSS no tienen duraciones, curvas ni colores sueltos fuera de tokens.css", () => {
    const hojas = archivos.filter((ruta) => ruta.startsWith("estilos/") && ruta.endsWith(".css") && ruta !== "estilos/tokens.css");
    expect(hojas.length).toBeGreaterThan(5);
    const faltas = hojas.flatMap((hoja) =>
      sinComentarios(leer(`${SRC}/${hoja}`))
        .split("\n")
        .flatMap((linea, i) => {
          const texto = linea.trim();
          // Solo valores (lo que va tras los dos puntos), no selectores como `#contenido`.
          const valor = /:(.*)/.exec(texto)?.[1] ?? (texto.endsWith("{") ? "" : texto);
          if (EXCEPCIONES_CSS[hoja]?.includes(texto)) return [];
          return SUELTOS.filter(([, patron]) => patron.test(valor)).map(([que]) => `${hoja}:${i + 1} ${que}: ${texto}`);
        }),
    );
    expect(faltas).toEqual([]);
  });

  it("las pantallas usan las piezas y no copian su marcado", () => {
    const fuentes = archivos.filter((ruta) => ruta.endsWith(".tsx") && !ruta.endsWith(".test.tsx") && !ruta.startsWith("kit/") && !ruta.startsWith("pruebas/") && !PIEZAS.has(ruta));
    expect(fuentes.length).toBeGreaterThan(40);
    const faltas = fuentes.flatMap((ruta) => {
      const codigo = sinComentarios(leer(`${SRC}/${ruta}`));
      const usadas = clases(codigo);
      return [
        ...["fallo", "vacio", "cargando"].filter((c) => usadas.includes(c)).map((c) => `${ruta}: className="${c}" a mano (usa Fallo, Vacio o Cargando)`),
        ...(codigo.match(/(boton|cargando|casilla)__giro/g) ?? []).map((c) => `${ruta}: ${c} (usa Giro, Boton ocupado o Casilla)`),
        // Un `<Link>` o `<a>` con clases de botón sí se permite: no es un botón.
        ...(codigo.match(/<button\b(?:[^>]|=>)*?className=["{`][^"`}]*?(?<![\w-])boton(?![\w-])/g) ?? []).map(() => `${ruta}: <button className="boton …"> a mano (usa <Boton>)`),
      ];
    });
    expect(faltas).toEqual([]);
  });

  it("tokens.css es el mismo en la aplicación y en la maqueta", () => {
    expect(leer(`${SRC}/estilos/tokens.css`)).toBe(leer(`${SRC}/../../docs/maqueta/tokens.css`));
  });
});
