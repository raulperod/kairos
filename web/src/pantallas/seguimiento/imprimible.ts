// El contenido del PDF, dejado en lo que la Helvetica estándar de jsPDF sabe escribir.

/** El espacio que no se parte (U+00A0), el de "89 %" y "1 984". */
const SIN_CORTE = new RegExp(String.fromCharCode(0xa0), "g");

/** Los caracteres de Windows-1252 entre 0x80 y 0x9F; el resto de la tabla es ASCII y Latin-1. */
const EXTRA_1252 = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Símbolos frecuentes fuera de Windows-1252, con su equivalente escribible. */
const EQUIVALENTES: Record<string, string> = {
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "⇒": "=>",
  "≥": ">=",
  "≤": "<=",
  "≠": "!=",
  "≈": "~",
  "−": "-",
  "‐": "-",
  "‑": "-",
  " ": " ",
  " ": " ",
  " ": " ",
};

/** Un emoji completo: con su tono de piel, su selector de variación y sus uniones (👨‍👩‍👧), o una bandera. */
const EMOJI = /\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})*)*|\p{Regional_Indicator}{1,2}/gu;

/** Lo que no se ve y la Helvetica no tiene: selector de variación, unión, tecla (1️⃣). */
const INVISIBLE = /[︎️​-‍⁠⃣]/g;

function cabeEn1252(c: string): boolean {
  const cp = c.codePointAt(0) ?? 0;
  return cp < 0x80 || (cp >= 0xa0 && cp <= 0xff) || EXTRA_1252.has(c);
}

/**
 * El texto en Windows-1252: con un solo carácter fuera de esa tabla, jsPDF escribe la cadena entera
 * en UTF-16 y la celda sale deformada. Compone los acentos (NFC), cambia cada emoji por "?", los
 * símbolos conocidos por su equivalente y cualquier otro carácter por "?".
 */
function texto1252(texto: string): string {
  return texto
    .normalize("NFC")
    .replace(EMOJI, (emoji) => (cabeEn1252(emoji) ? emoji : "?"))
    .replace(INVISIBLE, "")
    .replace(/[^\x00-\x7f]/gu, (c) => (cabeEn1252(c) ? c : (EQUIVALENTES[c] ?? "?")));
}

/**
 * El contenido con espacios normales en lugar de los que no se parten: la Helvetica de jsPDF los
 * mide más anchos de lo que los dibuja ("89 %" dejaba un hueco antes de los dos puntos). Las
 * cifras con su "%" no se parten igual: van en un trozo en negrita o en su celda. Además, solo
 * con caracteres de Windows-1252 (`texto1252`).
 */
export function imprimible<T>(valor: T): T {
  if (typeof valor === "string") return texto1252(valor.replace(SIN_CORTE, " ")) as T;
  if (Array.isArray(valor)) return valor.map(imprimible) as T;
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, imprimible(v)])) as T;
  return valor;
}
