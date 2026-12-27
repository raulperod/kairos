import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CamposRegla } from "../api/actividades";
import { previa } from "../pruebas/actividades";
import { diferida, type Simulada, simularApi, validacion } from "../pruebas/api";
import { ConstructorRegla, type Fechas } from "./ConstructorRegla";
import { camposRegla, type EstadoRegla, reglaInicial } from "./regla";
import { useErroresDeCampo } from "./useErroresDeCampo";
import { useFoco } from "./useFoco";

const INICIO = "2026-11-10"; // martes, segundo martes del mes

/** Monta el constructor controlado por un estado propio y anota lo que emite. */
function montar(emitidos: CamposRegla[] = []) {
  function Prueba() {
    const [regla, setRegla] = useState<EstadoRegla>(() => reglaInicial(INICIO));
    const [fechas, setFechas] = useState<Fechas>({ inicio: INICIO, fin: "" });
    const errores = useErroresDeCampo<string>("aviso");
    const { refs } = useFoco<string>();
    return (
      <ConstructorRegla
        regla={regla}
        alCambiarRegla={(nueva) => {
          emitidos.push(camposRegla(nueva));
          setRegla(nueva);
        }}
        fechas={fechas}
        alCambiarFechas={setFechas}
        deCampo={errores.deCampo}
        alTocar={errores.alCambiar}
        refs={refs}
      />
    );
  }
  const usuario = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  const { unmount } = render(<Prueba />);
  return { usuario, emitidos, ultimo: () => emitidos[emitidos.length - 1], unmount };
}

const tipo = () => screen.getByLabelText("Se repite");
const esperar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const PREVIA = "POST /api/series/vista-previa";
const FECHAS_OK: Simulada = previa(["2026-11-27", "2026-12-25", "2027-01-29", "2027-02-26", "2027-03-26"]);

describe("ConstructorRegla", () => {
  beforeEach(() => {
    // Solo los temporizadores: la espera de 300 ms se controla a mano.
    // El reloj, fijo en `INICIO`: la vista previa calla el año en curso.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-11-10T17:00:00Z"));
    // Testing Library solo reconoce los temporizadores falsos de Jest: con este puente sus
    // esperas internas (setTimeout 0) avanzan el reloj falso en lugar de quedarse colgadas.
    vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("«Cada semana» con lunes y jueves emite regla_dias_semana: 9", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada semana");
    await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
    await usuario.click(screen.getByRole("checkbox", { name: "Jueves" }));
    expect(ultimo()).toStrictEqual({ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 9 });
  });

  it("domingo es 64", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada semana");
    await usuario.click(screen.getByRole("checkbox", { name: "Domingo" }));
    expect(ultimo()).toStrictEqual({ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 64 });
  });

  it("cada tipo emite exactamente sus campos", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada día");
    expect(ultimo()).toStrictEqual({ regla_tipo: "diaria", regla_intervalo: 1 });
    await usuario.selectOptions(tipo(), "Cada mes, un día fijo");
    expect(ultimo()).toStrictEqual({ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 10 });
    await usuario.selectOptions(tipo(), "Cada mes, por posición");
    expect(ultimo()).toStrictEqual({ regla_tipo: "mensual_posicion", regla_intervalo: 1, regla_posicion: 2, regla_dias_semana: 2 });
    await usuario.selectOptions(tipo(), "Cada año");
    expect(ultimo()).toStrictEqual({ regla_tipo: "anual", regla_mes: 11, regla_dia_mes: 10 });
    await usuario.selectOptions(screen.getByLabelText("Mes"), "febrero");
    await usuario.selectOptions(screen.getByLabelText("Día"), "29");
    expect(ultimo()).toStrictEqual({ regla_tipo: "anual", regla_mes: 2, regla_dia_mes: 29 });
    await usuario.selectOptions(tipo(), "Una sola vez");
    expect(ultimo()).toStrictEqual({ regla_tipo: "unica" });
  });

  it("intervalo y posición: «Último» es −1 y el día de la semana es su bit", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada mes, por posición");
    await usuario.selectOptions(screen.getByLabelText("Posición"), "Último");
    await usuario.selectOptions(screen.getByLabelText("Día de la semana"), "Domingo");
    const intervalo = screen.getByLabelText("Repetir cada");
    await usuario.clear(intervalo);
    await usuario.type(intervalo, "3");
    expect(ultimo()).toStrictEqual({ regla_tipo: "mensual_posicion", regla_intervalo: 3, regla_posicion: -1, regla_dias_semana: 64 });
    expect(screen.getByText("meses")).toBeInTheDocument();
  });

  it("«Último día del mes» emite mensual_dia con regla_dia_mes: 31 y explica los meses cortos", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada mes, un día fijo");
    await usuario.selectOptions(screen.getByLabelText("Día del mes"), "Último día del mes");
    expect(ultimo()).toStrictEqual({ regla_tipo: "mensual_dia", regla_intervalo: 1, regla_dia_mes: 31 });
    expect(screen.getByLabelText("Día del mes")).toHaveValue("ultimo");
    expect(screen.getByLabelText("Día del mes")).toHaveAccessibleDescription(/meses más cortos/);
  });

  it("cambiar de tipo limpia los campos que ya no aplican", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada semana");
    await usuario.click(screen.getByRole("checkbox", { name: "Lunes" }));
    await usuario.type(screen.getByLabelText("Repetir cada"), "2"); // "12"
    await usuario.selectOptions(tipo(), "Cada día");
    expect(ultimo()).toStrictEqual({ regla_tipo: "diaria", regla_intervalo: 1 });
    expect(screen.queryByRole("checkbox", { name: "Lunes" })).not.toBeInTheDocument();
    await usuario.selectOptions(tipo(), "Cada semana");
    expect(screen.getByRole("checkbox", { name: "Lunes" })).not.toBeChecked();
    expect(ultimo()).toStrictEqual({ regla_tipo: "semanal", regla_intervalo: 1 });
  });

  it("«Una sola vez» oculta la fecha de fin", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario } = montar();
    expect(screen.queryByLabelText("Fecha de fin (opcional)")).not.toBeInTheDocument();
    await usuario.selectOptions(tipo(), "Cada día");
    expect(screen.getByLabelText("Fecha de fin (opcional)")).toBeInTheDocument();
  });

  describe("vista previa", () => {
    it("espera 300 ms tras el último cambio y manda solo regla y fechas", async () => {
      const { llamadas } = simularApi({ [PREVIA]: FECHAS_OK });
      const { usuario } = montar();
      await esperar(300);
      expect(llamadas).toHaveLength(1);
      expect(llamadas[0].cuerpo).toStrictEqual({ regla_tipo: "unica", fecha_inicio: INICIO });

      await usuario.selectOptions(tipo(), "Cada día");
      await esperar(200);
      fireEvent.change(screen.getByLabelText("Fecha de fin (opcional)"), { target: { value: "2026-12-31" } });
      await esperar(299);
      expect(llamadas).toHaveLength(1);
      await esperar(1);
      expect(llamadas).toHaveLength(2);
      expect(llamadas[1].cuerpo).toStrictEqual({ regla_tipo: "diaria", regla_intervalo: 1, fecha_inicio: INICIO, fecha_fin: "2026-12-31" });
    });

    it("muestra hasta 5 fechas en español", async () => {
      simularApi({ [PREVIA]: FECHAS_OK });
      montar();
      await esperar(300);
      const lista = await screen.findByRole("list", { name: "Próximas fechas" });
      expect(within(lista).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        "vie 27 nov",
        "vie 25 dic",
        "vie 29 ene 2027",
        "vie 26 feb 2027",
        "vie 26 mar 2027",
      ]);
    });

    it("sin fechas: «Esta regla no genera fechas a partir de hoy»", async () => {
      simularApi({ [PREVIA]: previa([]) });
      montar();
      await esperar(300);
      expect(await screen.findByText("Esta regla no genera fechas a partir de hoy")).toBeInTheDocument();
    });

    it("no llama con datos incompletos (semanal sin días) y lo indica", async () => {
      const { llamadas } = simularApi({ [PREVIA]: FECHAS_OK });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada semana");
      await esperar(1000);
      expect(llamadas).toHaveLength(1);
      expect(screen.getByText("Marca al menos un día de la semana para ver las próximas fechas.")).toBeInTheDocument();
    });

    it("descarta una respuesta vieja que llega tarde", async () => {
      const vieja = diferida<Simulada>();
      simularApi({ [PREVIA]: [() => vieja.promesa, previa(["2026-11-11"])] });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada día");
      await esperar(300);
      expect(await screen.findByText("mié 11 nov")).toBeInTheDocument();
      await act(async () => vieja.resolver(previa(["2030-01-01"])));
      expect(screen.queryByText("mar 1 ene 2030")).not.toBeInTheDocument();
      expect(screen.getByText("mié 11 nov")).toBeInTheDocument();
    });

    it("un error con campo regla_intervalo se pinta junto a ese control", async () => {
      simularApi({ [PREVIA]: [FECHAS_OK, validacion("El intervalo debe estar entre 1 y 1000.", "regla_intervalo")] });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada día");
      const intervalo = screen.getByLabelText("Repetir cada");
      await usuario.clear(intervalo);
      await usuario.type(intervalo, "5000");
      await esperar(300);
      expect(await screen.findByText("El intervalo debe estar entre 1 y 1000.")).toBeInTheDocument();
      expect(intervalo).toHaveAttribute("aria-invalid", "true");
      expect(intervalo).toHaveAccessibleDescription(/El intervalo debe estar entre 1 y 1000\./);
      expect(screen.queryByRole("list", { name: "Próximas fechas" })).not.toBeInTheDocument();
    });

    it("un error con campo fecha_fin se pinta junto a la fecha de fin", async () => {
      simularApi({ [PREVIA]: [FECHAS_OK, validacion("La fecha de fin no puede ser anterior a la de inicio.", "fecha_fin")] });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada día");
      const fin = screen.getByLabelText("Fecha de fin (opcional)");
      fireEvent.change(fin, { target: { value: "2026-11-01" } });
      await esperar(300);
      expect(await screen.findByText("La fecha de fin no puede ser anterior a la de inicio.")).toBeInTheDocument();
      expect(fin).toHaveAttribute("aria-invalid", "true");
    });
    it("la vieja falla y la nueva responde: se ven las fechas nuevas, sin error", async () => {
      const vieja = diferida<Simulada>();
      simularApi({ [PREVIA]: [() => vieja.promesa, previa(["2026-11-11"])] });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada día");
      await esperar(300);
      expect(await screen.findByText("mié 11 nov")).toBeInTheDocument();
      await act(async () => vieja.resolver(validacion("El intervalo debe estar entre 1 y 1000.", "regla_intervalo")));
      expect(screen.queryByText("El intervalo debe estar entre 1 y 1000.")).not.toBeInTheDocument();
      expect(screen.getByText("mié 11 nov")).toBeInTheDocument();
    });

    it("la vieja responde tarde y la nueva falla: queda el error de la nueva", async () => {
      const vieja = diferida<Simulada>();
      simularApi({ [PREVIA]: [() => vieja.promesa, validacion("El intervalo debe estar entre 1 y 1000.", "regla_intervalo")] });
      const { usuario } = montar();
      await esperar(300);
      await usuario.selectOptions(tipo(), "Cada día");
      await esperar(300);
      expect(await screen.findByText("El intervalo debe estar entre 1 y 1000.")).toBeInTheDocument();
      await act(async () => vieja.resolver(FECHAS_OK));
      expect(screen.queryByRole("list", { name: "Próximas fechas" })).not.toBeInTheDocument();
      expect(screen.getByText("El intervalo debe estar entre 1 y 1000.")).toBeInTheDocument();
    });

    it("al desmontar durante la espera no se pide nada", async () => {
      const { llamadas } = simularApi({ [PREVIA]: FECHAS_OK });
      const { unmount } = montar();
      await esperar(200);
      unmount();
      await esperar(1000);
      expect(llamadas).toHaveLength(0);
    });

    it("anuncia el resultado una vez (polite) y no «Calculando…»", async () => {
      simularApi({ [PREVIA]: [FECHAS_OK, previa([])] });
      const { usuario } = montar();
      const vivas = () => [...document.querySelectorAll("[aria-live]")];
      expect(vivas()).toHaveLength(1);
      expect(vivas()[0]).toHaveAttribute("aria-live", "polite");
      expect(vivas()[0]).toHaveTextContent(/^$/);
      await esperar(300);
      await screen.findByRole("list", { name: "Próximas fechas" });
      expect(vivas()[0]).toHaveTextContent("Próximas fechas: vie 27 nov, vie 25 dic, vie 29 ene 2027, vie 26 feb 2027, vie 26 mar 2027");
      await usuario.selectOptions(tipo(), "Cada día");
      expect(vivas()[0]).not.toHaveTextContent("Calculando");
      await esperar(300);
      await screen.findByText("Esta regla no genera fechas a partir de hoy", { selector: ".previa__texto" });
      expect(vivas()[0]).toHaveTextContent("Esta regla no genera fechas a partir de hoy");
    });
  });

  describe("si cae en día no hábil", () => {
    const campo = () => screen.queryByLabelText(/^Si cae en/);

    it.each([
      ["Cada día", "Si cae en festivo", "saltar"],
      ["Cada semana", "Si cae en festivo", "saltar"],
      ["Cada mes, por posición", "Si cae en festivo", "siguiente"],
      ["Cada mes, un día fijo", "Si cae en fin de semana o festivo", "siguiente"],
      ["Cada año", "Si cae en fin de semana o festivo", "siguiente"],
    ])("%s: «%s» con cuatro opciones y %s de inicio", async (nombre, etiqueta, valor) => {
      simularApi({ [PREVIA]: FECHAS_OK });
      const { usuario } = montar();
      await usuario.selectOptions(tipo(), nombre);
      const control = screen.getByLabelText(etiqueta);
      expect(control).toHaveValue(valor);
      expect(within(control).getAllByRole("option").map((o) => o.textContent)).toEqual([
        "No toca esa vez",
        "Pasa al día hábil siguiente",
        "Pasa al día hábil anterior",
        "Se hace ese día",
      ]);
    });

    it("no sale en «Una sola vez» ni en «Cada día hábil», que tampoco pide intervalo ni días", async () => {
      simularApi({ [PREVIA]: FECHAS_OK });
      const { usuario, ultimo } = montar();
      expect(campo()).not.toBeInTheDocument();
      await usuario.selectOptions(tipo(), "Cada día hábil");
      expect(campo()).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Repetir cada")).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
      expect(ultimo()).toStrictEqual({ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 31, si_no_habil: "saltar" });
    });

    it("cambiarlo lo manda en la vista previa; cambiar el tipo lo regresa al de omisión", async () => {
      const { llamadas } = simularApi({ [PREVIA]: FECHAS_OK });
      const { usuario, ultimo } = montar();
      await usuario.selectOptions(tipo(), "Cada día");
      await usuario.selectOptions(screen.getByLabelText("Si cae en festivo"), "Pasa al día hábil anterior");
      expect(ultimo()).toStrictEqual({ regla_tipo: "diaria", regla_intervalo: 1, si_no_habil: "anterior" });
      await esperar(300);
      expect(llamadas[llamadas.length - 1].cuerpo).toStrictEqual({ regla_tipo: "diaria", regla_intervalo: 1, si_no_habil: "anterior", fecha_inicio: INICIO });
      await usuario.selectOptions(tipo(), "Cada semana");
      expect(screen.getByLabelText("Si cae en festivo")).toHaveValue("saltar");
    });

    const MOVIDAS = previa(["2027-05-17", "2027-10-15"], {
      detalle: [
        { fecha: "2027-05-17", original: "2027-05-15", movida_por: "sábado" },
        { fecha: "2027-10-15", original: "2027-10-15", movida_por: null },
      ],
      saltadas: [{ fecha: "2027-09-16", motivo: "Día de la Independencia" }],
    });
    const ESPERADAS = ["lun 17 may · pasa del sáb 15", "jue 16 sep · no toca: Día de la Independencia", "vie 15 oct"];
    beforeEach(() => {
      vi.setSystemTime(new Date("2027-05-01T17:00:00Z"));
    });
    const textos = () => within(screen.getByRole("list", { name: "Próximas fechas" })).getAllByRole("listitem").map((li) => li.textContent);

    it("la vista previa dice de dónde pasa y cuál no toca, en orden de fecha y también para el lector", async () => {
      simularApi({ [PREVIA]: MOVIDAS });
      montar();
      await esperar(300);
      expect(textos()).toEqual(ESPERADAS);
      expect(document.querySelector("[aria-live]")).toHaveTextContent(`Próximas fechas: ${ESPERADAS.join(", ")}`);
    });

    it("una movida sin motivo, de otro mes, se entiende igual", async () => {
      simularApi({ [PREVIA]: previa(["2027-08-02"], { detalle: [{ fecha: "2027-08-02", original: "2027-07-31", movida_por: null }] }) });
      montar();
      await esperar(300);
      expect(textos()).toEqual(["lun 2 ago · pasa del sáb 31 jul"]);
    });

    it("si ninguna toca porque todas se saltan, lo explica y las enseña", async () => {
      simularApi({ [PREVIA]: previa([], { saltadas: [{ fecha: "2027-09-16", motivo: "Día de la Independencia" }] }) });
      montar();
      await esperar(300);
      expect(screen.getByText("Ninguna fecha toca: las que quedan caen en día no hábil.", { selector: ".previa__texto" })).toBeInTheDocument();
      expect(textos()).toEqual(["jue 16 sep · no toca: Día de la Independencia"]);
      expect(screen.queryByText("Esta regla no genera fechas a partir de hoy")).not.toBeInTheDocument();
      expect(document.querySelector("[aria-live]")).toHaveTextContent("Ninguna fecha toca: las que quedan caen en día no hábil. jue 16 sep · no toca: Día de la Independencia");
    });
  });

  it("de «Cada día hábil» a «Cada semana» conserva marcados de lunes a viernes", async () => {
    simularApi({ [PREVIA]: FECHAS_OK });
    const { usuario, ultimo } = montar();
    await usuario.selectOptions(tipo(), "Cada día hábil");
    await usuario.selectOptions(tipo(), "Cada semana");
    for (const dia of ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes"]) expect(screen.getByRole("checkbox", { name: dia })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Sábado" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Domingo" })).not.toBeChecked();
    expect(ultimo()).toStrictEqual({ regla_tipo: "semanal", regla_intervalo: 1, regla_dias_semana: 31 });
  });
});
