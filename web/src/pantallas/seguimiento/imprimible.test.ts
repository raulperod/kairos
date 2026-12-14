// `imprimible`: lo que la Helvetica estándar de jsPDF (Windows-1252) no sabe escribir se cambia
// por un equivalente o por "?", sin tocar acentos, ñ ni la puntuación que sí sale.
import { describe, expect, it } from "vitest";
import { imprimible } from "./imprimible";

/** Los caracteres de Windows-1252 entre 0x80 y 0x9F (el resto es Latin-1). */
const EXTRA_1252 = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

function cabeEn1252(texto: string): boolean {
  return [...texto].every((c) => {
    const cp = c.codePointAt(0) ?? 0;
    return cp < 0x80 || (cp >= 0xa0 && cp <= 0xff) || EXTRA_1252.includes(c);
  });
}

describe("imprimible", () => {
  it("cambia_emojis_y_simbolos_sin_tocar_acentos", () => {
    const texto = "Listo ✅ revisión → mañana ≥ 3 👍🏽 de 👨‍👩‍👧 «sí» — Ñandú… ©2026 ™ €";
    const limpio = imprimible(texto);
    expect(limpio).toBe("Listo ? revisión -> mañana >= 3 ? de ? «sí» — Ñandú… ©2026 ™ €");
    expect(cabeEn1252(limpio)).toBe(true);
  });

  it("compone_acentos_descompuestos_y_quita_lo_invisible", () => {
    // "e" + acento combinante, y un "1" con selector de variación y tecla (1️⃣).
    expect(imprimible("café 1️⃣ ≤ 2 ≠ 3 ← 4")).toBe("café 1 <= 2 != 3 <- 4");
  });

  it("recorre_arreglos_y_objetos", () => {
    const valor = { titulo: "Junta 📅", filas: [["Hecho ✔", "89 %"]], total: 3 };
    expect(imprimible(valor)).toEqual({ titulo: "Junta ?", filas: [["Hecho ?", "89 %"]], total: 3 });
  });
});
