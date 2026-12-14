// La espera de los botones de prueba, del correo y de la notificación (función pura): hasta
// `otra_desde` según el reloj del dispositivo, con un mínimo desde la respuesta y un tope de lo
// que dio la API.
import { describe, expect, it } from "vitest";
import { esperaHastaOtra, MINIMO_TRAS_429_MS, MINIMO_TRAS_ENVIO_MS } from "./Pruebas";

const MIN = 60_000;
/** El martes 17 de noviembre de 2026 a la hora local `HH:MM:SS` del dispositivo. */
const a = (hora: string, dia = 17) => {
  const [h, m, s = 0] = hora.split(":").map(Number);
  return new Date(2026, 10, dia, h, m, s);
};
const DIEZ = { enviado_a_las: "10:42", otra_desde: "10:52" };

describe("esperaHastaOtra", () => {
  it("tras un 202 con el reloj al día: nunca menos de 10 minutos desde la respuesta", () => {
    // El reloj dice que faltan 9 min 55 s, pero la API cuenta desde el envío: 10 minutos.
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_ENVIO_MS, a("10:42:05"))).toBe(10 * MIN);
    // Con segundos, la API redondea `otra_desde` hacia arriba (10:53): se espera hasta esa hora.
    expect(esperaHastaOtra({ enviado_a_las: "10:42", otra_desde: "10:53" }, MINIMO_TRAS_ENVIO_MS, a("10:42:30"))).toBe(10.5 * MIN);
  });

  it("tras un 429 con el reloj al día: lo que falta hasta otra_desde", () => {
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_429_MS, a("10:47"))).toBe(5 * MIN);
  });

  it("hora ya pasada (o reloj adelantado): espera el mínimo, no cero", () => {
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_429_MS, a("10:52"))).toBe(MINIMO_TRAS_429_MS);
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_429_MS, a("10:56"))).toBe(MINIMO_TRAS_429_MS);
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_ENVIO_MS, a("10:56"))).toBe(10 * MIN);
  });

  it("reloj atrasado o en otra zona: nunca más que lo que va de enviado_a_las a otra_desde", () => {
    // Dos horas atrás: el reloj diría 2 h 10 min.
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_429_MS, a("08:42"))).toBe(10 * MIN);
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_ENVIO_MS, a("08:42"))).toBe(10 * MIN);
    // Tres horas adelante: la hora ya pasó.
    expect(esperaHastaOtra(DIEZ, MINIMO_TRAS_429_MS, a("13:50"))).toBe(MINIMO_TRAS_429_MS);
  });

  it("otra_desde al día siguiente (23:55 → 00:05)", () => {
    const noche = { enviado_a_las: "23:55", otra_desde: "00:05" };
    expect(esperaHastaOtra(noche, MINIMO_TRAS_ENVIO_MS, a("23:55:00"))).toBe(10 * MIN);
    expect(esperaHastaOtra(noche, MINIMO_TRAS_429_MS, a("23:58"))).toBe(7 * MIN);
    // Ya pasada la medianoche en el dispositivo.
    expect(esperaHastaOtra(noche, MINIMO_TRAS_429_MS, a("00:02", 18))).toBe(3 * MIN);
    expect(esperaHastaOtra(noche, MINIMO_TRAS_429_MS, a("00:07", 18))).toBe(MINIMO_TRAS_429_MS);
  });
});
