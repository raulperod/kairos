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
  ["color literal (usa un token)", /#[0-9a-fA-F]{3,8}\b|(?<![\w-])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/],
  ["color por su nombre (usa un token)", /(?<![\w.#-])(white|black|red|green|blue|yellow|orange|purple|pink|gr[ae]y|silver|maroon|navy|teal|olive|lime|aqua|cyan|magenta|fuchsia|brown|gold|crimson|ivory|beige)(?![\w(-])/i],
];

/** Las piezas del kit: ellas sí escriben sus propias clases. */
const PIEZAS = new Set(["componentes/EstadoVista.tsx", "componentes/Boton.tsx"]);

// El analizador de Vite, con el nombre en una variable: un `import` normal metería los tipos de Node
// en `src` (ver `tipos/sin-node.ts`).
const VITE: string = "vite";
const { parseSync } = (await import(/* @vite-ignore */ VITE)) as {
  parseSync(archivo: string, codigo: string, opciones: { lang: "tsx" }): { program: unknown; errors: { message: string }[] };
};

/** Un nodo del árbol de sintaxis (ESTree), visto solo como objeto. */
type Nodo = { type: string; [clave: string]: unknown };

const esNodo = (valor: unknown): valor is Nodo => typeof valor === "object" && valor !== null && typeof (valor as Nodo).type === "string";
const hijos = (nodo: Nodo): Nodo[] => Object.values(nodo).flat().filter(esNodo);
const todos = (nodo: Nodo): Nodo[] => [nodo, ...hijos(nodo).flatMap(todos)];

/**
 * Los textos que puede valer una expresión, siguiendo las variables y funciones del mismo archivo.
 * Lo que solo se compara o decide (la condición de un `?:` o de un `&&`) no cuenta.
 */
function textos(nodo: Nodo, declaraciones: Map<string, Nodo[]>, vistos = new Set<string>()): string[] {
  const de = (otro: unknown) => (esNodo(otro) ? textos(otro, declaraciones, vistos) : []);
  switch (nodo.type) {
    case "Literal":
      return typeof nodo.value === "string" ? [nodo.value] : [];
    case "TemplateElement":
      return [(nodo.value as { raw: string }).raw];
    case "Identifier": {
      const nombre = nodo.name as string;
      if (vistos.has(nombre)) return [];
      vistos.add(nombre);
      return (declaraciones.get(nombre) ?? []).flatMap(de);
    }
    case "ConditionalExpression":
      return [...de(nodo.consequent), ...de(nodo.alternate)];
    case "LogicalExpression":
      return nodo.operator === "&&" ? de(nodo.right) : [...de(nodo.left), ...de(nodo.right)];
    case "BinaryExpression":
      return nodo.operator === "+" ? [...de(nodo.left), ...de(nodo.right)] : [];
    case "MemberExpression":
      return de(nodo.object);
    case "Property":
      return de(nodo.value);
    case "FunctionDeclaration":
      return todos(nodo)
        .filter((n) => n.type === "ReturnStatement")
        .flatMap((n) => de(n.argument));
    default:
      return hijos(nodo).flatMap(de);
  }
}

/** Lo que un `.tsx` escribe a mano y debería salir del kit o de un token. */
function faltasDeTsx(ruta: string, codigo: string): string[] {
  const { program, errors } = parseSync(ruta, codigo, { lang: "tsx" });
  if (errors.length > 0) return [`${ruta}: no se pudo leer (${errors[0].message})`];
  const nodos = todos(program as unknown as Nodo);
  const declaraciones = new Map<string, Nodo[]>();
  for (const nodo of nodos) {
    const id = nodo.id as Nodo | null | undefined;
    const valor = nodo.type === "VariableDeclarator" ? (nodo.init as Nodo | null) : nodo.type === "FunctionDeclaration" ? nodo : null;
    if (!valor || id?.type !== "Identifier") continue;
    const nombre = id.name as string;
    declaraciones.set(nombre, [...(declaraciones.get(nombre) ?? []), valor]);
  }
  const faltas = nodos
    .filter((n) => n.type === "JSXOpeningElement")
    .flatMap((elemento) => {
      const etiqueta = (elemento.name as Nodo).name;
      return (elemento.attributes as Nodo[]).flatMap((atributo) => {
        const nombre = atributo.type === "JSXAttribute" ? (atributo.name as Nodo).name : null;
        if (!esNodo(atributo.value)) return [];
        if (nombre === "style") {
          return textos(atributo.value, declaraciones).flatMap((texto) => SUELTOS.filter(([, patron]) => patron.test(texto)).map(([que]) => `${ruta}: style con ${que}: ${texto}`));
        }
        if (nombre !== "className") return [];
        const usadas = textos(atributo.value, declaraciones).flatMap((texto) => texto.split(/\s+/));
        return [
          ...["fallo", "vacio", "cargando"].filter((c) => usadas.includes(c)).map((c) => `${ruta}: className="${c}" a mano (usa Fallo, Vacio o Cargando)`),
          // Un `<Link>` o `<a>` con clases de botón sí se permite: no es un botón.
          ...(etiqueta === "button" && usadas.includes("boton") ? [`${ruta}: <button className="boton …"> a mano (usa <Boton>)`] : []),
        ];
      });
    });
  const giros = sinComentarios(codigo).match(/(boton|cargando|casilla)__giro/g) ?? [];
  return [...faltas, ...giros.map((c) => `${ruta}: ${c} (usa Giro, Boton ocupado o Casilla)`)];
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
    expect(fuentes.flatMap((ruta) => faltasDeTsx(ruta, leer(`${SRC}/${ruta}`)))).toEqual([]);
  });

  it("los detectores ven los casos que se escapaban", () => {
    const color = (valor: string) => SUELTOS.some(([, patron]) => patron.test(valor));
    ["oklch(70% 0.1 200);", "lab(50% 40 59);", "hwb(90 10% 10%);", "white;", "1px solid red;"].forEach((valor) => expect(color(valor), valor).toBe(true));
    ["var(--tinta);", "color-mix(in srgb, currentColor 35%, transparent);", "nowrap;"].forEach((valor) => expect(color(valor), valor).toBe(false));

    const falta = (cuerpo: string) => faltasDeTsx("x.tsx", cuerpo).length > 0;
    [
      'const clase = "fallo"; const X = () => <div className={clase} />;',
      'const X = () => { const c = ["a", "vacio"].join(" "); return <div className={c} />; };',
      'const X = () => <button disabled={n > 0} className="boton">x</button>;',
      'const X = () => <button className={["boton", "boton--texto"].join(" ")}>x</button>;',
      'function c() { return "cargando"; } const X = () => <div className={c()} />;',
      'const X = () => <div style={{ transition: "opacity 200ms" }} />;',
      'const X = () => <div style={{ color: "white" }} />;',
    ].forEach((caso) => expect(falta(caso), caso).toBe(true));
    [
      'const X = () => <div className={estado === "cargando" ? "a" : "b"} />;',
      'const X = () => <Link className="boton" to="/">x</Link>;',
      'const X = () => <span style={{ width: "var(--e-4)" }} />;',
    ].forEach((caso) => expect(falta(caso), caso).toBe(false));
  });

  it("tokens.css es el mismo en la aplicación y en la maqueta", () => {
    expect(leer(`${SRC}/estilos/tokens.css`)).toBe(leer(`${SRC}/../../docs/maqueta/tokens.css`));
  });
});
