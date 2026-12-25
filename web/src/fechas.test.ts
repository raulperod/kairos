import { afterEach, describe, expect, it } from "vitest";
import { diasDelMes, diasEntre, diaSemanaCorto, duracionTexto, fechaCorta, fechaLarga, fechaLargaConAnio, fechaSinAnio, fechaValida, hastaEnPalabras, sumarDias, textoAtraso, textoHasta, textoPlazo, textoVence, venceEnPalabras, fechaCompleta } from "./fechas";

// Sin @types/node: lo único que se usa de `process` es `env`.
const entorno = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const TZ_ORIGINAL = entorno.TZ;

describe("fechas", () => {
  afterEach(() => {
    entorno.TZ = TZ_ORIGINAL;
  });

  it("2026-11-10 → «Martes 10 de noviembre» en cualquier zona horaria", () => {
    // Dos zonas a 25 horas de distancia: leer la cadena como fecha local en una de ellas da
    // otro día. El control demuestra que el cambio de zona sí surte efecto.
    const leidaLocal: number[] = [];
    for (const zona of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Mexico_City", "UTC"]) {
      entorno.TZ = zona;
      leidaLocal.push(new Date("2026-11-10").getDate());
      expect(fechaLarga("2026-11-10")).toBe("Martes 10 de noviembre");
      expect(fechaLarga("2027-01-01")).toBe("Viernes 1 de enero");
      expect(fechaLarga("2024-02-29")).toBe("Jueves 29 de febrero");
      expect(fechaCorta("2026-11-27")).toBe("vie 27 nov 2026");
      expect(diaSemanaCorto("2026-11-02")).toBe("lun");
      expect(fechaSinAnio("2026-11-02")).toBe("2 nov");
    }
    expect(new Set(leidaLocal).size).toBeGreaterThan(1);
  });

  it("todos los días de una semana y todos los meses", () => {
    const semana = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];
    expect(semana.map(diaSemanaCorto)).toEqual(["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]);
    const meses = Array.from({ length: 12 }, (_, i) => fechaCorta(`2026-${String(i + 1).padStart(2, "0")}-01`).split(" ")[2]);
    expect(meses).toEqual(["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]);
  });

  it("días entre dos fechas, cruzando mes, año y bisiesto", () => {
    expect(diasEntre("2026-11-09", "2026-11-10")).toBe(1);
    expect(diasEntre("2026-11-02", "2026-11-10")).toBe(8);
    expect(diasEntre("2026-10-28", "2026-11-03")).toBe(6);
    expect(diasEntre("2026-12-30", "2027-01-02")).toBe(3);
    expect(diasEntre("2024-02-28", "2024-03-01")).toBe(2);
    expect(diasEntre("2026-11-10", "2026-11-10")).toBe(0);
  });

  it("texto del atraso: «ayer» para 1 día", () => {
    expect(textoAtraso(1)).toBe("ayer");
    expect(textoAtraso(2)).toBe("2 días");
    expect(textoAtraso(8)).toBe("8 días");
  });

  it("duración en minutos y horas", () => {
    expect(duracionTexto(15)).toBe("15 min");
    expect(duracionTexto(60)).toBe("1 h");
    expect(duracionTexto(90)).toBe("1 h 30 min");
    expect(duracionTexto(120)).toBe("2 h");
    expect(duracionTexto(1440)).toBe("24 h");
  });

  it("días del mes, con bisiestos", () => {
    expect(diasDelMes(2026, 1)).toBe(31);
    expect(diasDelMes(2026, 2)).toBe(28);
    expect(diasDelMes(2028, 2)).toBe(29);
    expect(diasDelMes(2100, 2)).toBe(28);
    expect(diasDelMes(2000, 2)).toBe(29);
    expect(diasDelMes(2026, 4)).toBe(30);
    expect(diasDelMes(2026, 12)).toBe(31);
  });

  it("fechaValida: solo YYYY-MM-DD de un día que existe", () => {
    expect(fechaValida("2026-11-17")).toBe(true);
    expect(fechaValida("2028-02-29")).toBe(true);
    for (const mala of ["2026-02-29", "2026-13-01", "2026-00-10", "2026-11-31", "2026-11-00", "2026-1-5", "17/11/2026", "hoy", ""]) {
      expect(fechaValida(mala)).toBe(false);
    }
  });

  it("fecha larga con año: «Martes 17 de noviembre de 2026»", () => {
    expect(fechaLargaConAnio("2026-11-17")).toBe("Martes 17 de noviembre de 2026");
    expect(fechaLargaConAnio("2027-01-01")).toBe("Viernes 1 de enero de 2027");
  });

  it("vencimiento del plazo: «vence hoy», «vence mié 11», «hasta mié 11» y en palabras", () => {
    expect(textoVence("2026-11-11", "2026-11-11")).toBe("vence hoy");
    expect(textoVence("2026-11-11", "2026-11-10")).toBe("vence mié 11");
    expect(textoVence("2027-01-02", "2026-12-31")).toBe("vence sáb 2");
    // Sin hoy (el historial), siempre con la fecha.
    expect(textoVence("2026-11-11")).toBe("vence mié 11");
    expect(textoHasta("2026-11-11")).toBe("hasta mié 11");
    expect(venceEnPalabras("2026-11-11")).toBe("vence el miércoles 11");
    expect(hastaEnPalabras("2026-11-11")).toBe("hasta el miércoles 11");
  });

  it("plazo de inicio a fin: el mes solo al final, o en ambos si cambia", () => {
    expect(textoPlazo("2026-11-09", "2026-11-11")).toBe("lun 9 → mié 11 nov");
    expect(textoPlazo("2026-11-30", "2026-12-02")).toBe("lun 30 nov → mié 2 dic");
    expect(textoPlazo("2026-12-30", "2027-01-02")).toBe("mié 30 dic → sáb 2 ene");
  });

  it("sumarDias cruza meses, años y el 29 de febrero", () => {
    expect(sumarDias("2026-11-10", 1)).toBe("2026-11-11");
    expect(sumarDias("2026-11-10", 366)).toBe("2027-11-11");
    expect(sumarDias("2026-12-31", 1)).toBe("2027-01-01");
    expect(sumarDias("2028-02-28", 1)).toBe("2028-02-29");
    expect(sumarDias("2028-03-01", -1)).toBe("2028-02-29");
    expect(sumarDias("2026-03-01", -1)).toBe("2026-02-28");
    expect(sumarDias("1970-01-01", 0)).toBe("1970-01-01");
  });
});

describe("fechaCompleta", () => {
  it("no acepta un año a medio teclear", () => {
    for (const anio of ["0002", "0020", "0202"]) expect(fechaCompleta(`${anio}-11-01`)).toBe(false);
    expect(fechaCompleta("2026-11-01")).toBe(true);
    expect(fechaCompleta("")).toBe(false);
  });
});
