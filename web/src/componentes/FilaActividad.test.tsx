// El sello de una fila hecha (en el calendario; Hoy ya no lista lo hecho).
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { Item } from "../api/actividades";
import { aCargoDeVarias, completado, FECHA, item } from "../pruebas/actividades";
import { FilaActividad } from "./FilaActividad";

const ANA = { id: 7, nombre: "Ana López" };
const IVAN = { id: 8, nombre: "Iván Soto" };
const nada = () => undefined;

function pintar(fila: Item) {
  render(
    <MemoryRouter>
      <FilaActividad
        id="fila-1"
        item={fila}
        atrasada={false}
        fechaHoy={FECHA}
        guardando={false}
        refFoco={nada}
        conResponsable={false}
        yoId={ANA.id}
        alAlternar={nada}
        alReabrir={nada}
        alMarcarSubtarea={nada}
        alComentar={nada}
        alPosponer={nada}
        alOmitir={nada}
        alDeshacerPosponer={nada}
      />
    </MemoryRouter>,
  );
}

const compartida = item({ serie_id: 37, titulo: "Verificar respaldo", hora: "07:30", duracion_min: 30, a_cargo: aCargoDeVarias(ANA, IVAN), asignada: true });

describe("FilaActividad: el sello", () => {
  it.each([
    ["07:55", "Hecha 07:55"],
    [null, "Hecha"],
  ])("con hora %s dice «%s»", (completada_hora, texto) => {
    pintar(completado(compartida, { completada_hora }));
    expect(document.querySelector(".sello")?.textContent?.trim()).toBe(texto);
  });

  it("hecha por otra persona: «por Iván» junto al sello y el lector oye quién y a qué hora", () => {
    pintar(completado(compartida, { completada_hora: "08:05", completada_por: IVAN }));
    expect(screen.getByText("por Iván")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("checkbox")).toHaveAccessibleName("Verificar respaldo 07:30 · 30 min; hecha a las 08:05 por Iván Soto");
  });

  it("hecha por quien mira: no dice por quién", () => {
    pintar(completado(compartida, { completada_hora: "09:00", completada_por: ANA }));
    expect(document.querySelector(".sello-firma__por")).toBeNull();
    expect(screen.getByRole("checkbox")).toHaveAccessibleName("Verificar respaldo 07:30 · 30 min");
  });
});
