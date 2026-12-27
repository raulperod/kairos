import type { SiNoHabil } from "../api/actividades";
import { NOMBRES_MESES } from "../fechas";
import { Campo, CampoSeleccion } from "./Campo";
import { Icono } from "./Icono";
import { DIAS_SEMANA, type EstadoRegla, POSICIONES, SI_NO_HABIL } from "./regla";

/** Campos de la regla que pueden traer un error de la API. */
export type CampoRegla = "regla_tipo" | "regla_intervalo" | "regla_dias_semana" | "regla_dia_mes" | "regla_posicion" | "regla_mes" | "si_no_habil" | "fecha_inicio" | "fecha_fin";

export interface PropsCampos {
  regla: EstadoRegla;
  /** Cambia una parte del estado; `campo` es el del contrato (para borrar su error). */
  cambiar(parcial: Partial<EstadoRegla>, campo: CampoRegla): void;
  /** Error, invalidez y descripción del campo (de la API o de la vista previa). */
  deCampo(campo: CampoRegla): { error?: string; invalido?: boolean; descritoPor?: string };
  refs(nombre: string): (elemento: HTMLElement | null) => void;
}

const UNIDADES: Partial<Record<EstadoRegla["tipo"], [string, string]>> = {
  diaria: ["día", "días"],
  semanal: ["semana", "semanas"],
  mensual_dia: ["mes", "meses"],
  mensual_posicion: ["mes", "meses"],
};

/** Lo que mide cada mes en un año no bisiesto. */
const LARGO_DEL_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const DIAS_DEL_MES = Array.from({ length: 31 }, (_, i) => String(i + 1));

/** Los controles que dependen del tipo de regla (el tipo y las fechas van aparte). */
export function CamposRegla(props: PropsCampos) {
  const { regla, cambiar, deCampo, refs } = props;
  // De una sola vez no se mueve, y "Cada día hábil" ya lo dice en su nombre.
  if (regla.tipo === "unica" || regla.tipo === "habil") return null;
  // Lo mensual por día fijo y lo anual también se mueven en sábado y domingo.
  const conFinDeSemana = regla.tipo === "mensual_dia" || regla.tipo === "anual";
  return (
    <>
      <ControlesDelTipo {...props} />
      <CampoSeleccion
        id="regla-si-no-habil"
        ref={refs("si_no_habil")}
        etiqueta={conFinDeSemana ? "Si cae en fin de semana o festivo" : "Si cae en festivo"}
        value={regla.siNoHabil}
        onChange={(e) => cambiar({ siNoHabil: e.target.value as SiNoHabil }, "si_no_habil")}
        {...deCampo("si_no_habil")}
      >
        {SI_NO_HABIL.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.texto}
          </option>
        ))}
      </CampoSeleccion>
    </>
  );
}

function ControlesDelTipo({ regla, cambiar, deCampo, refs }: PropsCampos) {
  const unidad = UNIDADES[regla.tipo];
  const intervalo = unidad && (
    <Campo
      id="regla-intervalo"
      ref={refs("regla_intervalo")}
      etiqueta="Repetir cada"
      type="number"
      inputMode="numeric"
      min={1}
      max={1000}
      step={1}
      className="campo__control--corto"
      value={regla.intervalo}
      onChange={(e) => cambiar({ intervalo: e.target.value }, "regla_intervalo")}
      sufijo={regla.intervalo.trim() === "1" ? unidad[0] : unidad[1]}
      {...deCampo("regla_intervalo")}
    />
  );

  switch (regla.tipo) {
    case "diaria":
      return <div className="regla__fila">{intervalo}</div>;
    case "semanal":
      return (
        <>
          <div className="regla__fila">{intervalo}</div>
          <DiasSemana regla={regla} cambiar={cambiar} deCampo={deCampo} refs={refs} />
        </>
      );
    case "mensual_dia": {
      const corto = regla.diaMes === "ultimo" || Number(regla.diaMes) >= 29;
      return (
        <div className="regla__fila">
          <CampoSeleccion
            id="regla-dia-mes"
            ref={refs("regla_dia_mes")}
            etiqueta="Día del mes"
            value={regla.diaMes}
            onChange={(e) => cambiar({ diaMes: e.target.value }, "regla_dia_mes")}
            ayuda={corto ? "En los meses más cortos cae en su último día." : undefined}
            {...deCampo("regla_dia_mes")}
          >
            {DIAS_DEL_MES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            <option value="ultimo">Último día del mes</option>
          </CampoSeleccion>
          {intervalo}
        </div>
      );
    }
    case "mensual_posicion":
      return (
        <div className="regla__fila">
          <CampoSeleccion id="regla-posicion" ref={refs("regla_posicion")} etiqueta="Posición" value={regla.posicion} onChange={(e) => cambiar({ posicion: e.target.value }, "regla_posicion")} {...deCampo("regla_posicion")}>
            {POSICIONES.map((p) => (
              <option key={p.valor} value={p.valor}>
                {p.texto}
              </option>
            ))}
          </CampoSeleccion>
          <CampoSeleccion
            id="regla-dia-posicion"
            ref={refs("regla_dias_semana")}
            etiqueta="Día de la semana"
            value={String(regla.diaPosicion)}
            onChange={(e) => cambiar({ diaPosicion: Number(e.target.value) }, "regla_dias_semana")}
            {...deCampo("regla_dias_semana")}
          >
            {DIAS_SEMANA.map((d) => (
              <option key={d.bit} value={d.bit}>
                {d.nombre}
              </option>
            ))}
          </CampoSeleccion>
          {intervalo}
        </div>
      );
    case "anual":
      return (
        <div className="regla__fila">
          <CampoSeleccion id="regla-mes" ref={refs("regla_mes")} etiqueta="Mes" value={regla.mes} onChange={(e) => cambiar({ mes: e.target.value }, "regla_mes")} {...deCampo("regla_mes")}>
            {NOMBRES_MESES.map((nombre, i) => (
              <option key={nombre} value={String(i + 1)}>
                {nombre}
              </option>
            ))}
          </CampoSeleccion>
          <CampoSeleccion id="regla-dia-anual" ref={refs("regla_dia_mes")} etiqueta="Día" value={regla.diaMes} onChange={(e) => cambiar({ diaMes: e.target.value }, "regla_dia_mes")} ayuda={Number(regla.diaMes) > LARGO_DEL_MES[Number(regla.mes) - 1] ? "En los años en que el mes no llega a ese día, cae en su último día." : undefined} {...deCampo("regla_dia_mes")}>
            {DIAS_DEL_MES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </CampoSeleccion>
        </div>
      );
    default:
      return null;
  }
}

/** Casillas Lun…Dom; su valor es la máscara de bits del contrato. */
function DiasSemana({ regla, cambiar, deCampo, refs }: PropsCampos) {
  const { error, invalido } = deCampo("regla_dias_semana");
  const idError = "regla-dias-error";
  return (
    <fieldset className="dias" aria-describedby={error ? idError : undefined}>
      <legend className="campo__etiqueta">Días de la semana</legend>
      <div className="dias__lista">
        {DIAS_SEMANA.map((dia, i) => (
          <label key={dia.bit} className="dias__dia">
            <input
              ref={i === 0 ? refs("regla_dias_semana") : undefined}
              type="checkbox"
              checked={(regla.dias & dia.bit) !== 0}
              aria-invalid={error || invalido ? true : undefined}
              onChange={(e) => cambiar({ dias: e.target.checked ? regla.dias | dia.bit : regla.dias & ~dia.bit }, "regla_dias_semana")}
            />
            <span aria-hidden="true">{dia.corto}</span>
            <span className="solo-lector">{dia.nombre}</span>
          </label>
        ))}
      </div>
      {error && (
        <p className="campo__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          {error}
        </p>
      )}
    </fieldset>
  );
}
