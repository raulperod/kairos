import { type ReactNode, useState } from "react";
import type { PedidoVistaPrevia } from "../api/actividades";
import { Campo, CampoSeleccion } from "./Campo";
import { type CampoRegla, CamposRegla } from "./CamposRegla";
import { camposRegla, cambiarTipo, DIAS_HABILES, type EstadoRegla, faltante, TIPOS, type TipoVisible } from "./regla";
import { type ErrorVista, VistaPreviaRegla } from "./VistaPreviaRegla";

/** Fechas de vigencia como las escribe la persona (`""` = sin fecha). */
export type Fechas = { inicio: string; fin: string };

type Descripcion = { error?: string; invalido?: boolean; descritoPor?: string };

interface Props {
  regla: EstadoRegla;
  /** Estado nuevo de la regla; `camposRegla(regla)` da los campos `regla_*` que se envían. */
  alCambiarRegla(regla: EstadoRegla): void;
  fechas: Fechas;
  alCambiarFechas(fechas: Fechas): void;
  /** Errores de envío por campo (`useErroresDeCampo().deCampo`). */
  deCampo(campo: string): Descripcion;
  /** Avisa que la persona cambió ese campo (borra su error). */
  alTocar(campo: string): void;
  refs(nombre: string): (elemento: HTMLElement | null) => void;
  /** Controles que comparten fila con "Se repite" (p. ej. la hora y la duración). */
  junto?: ReactNode;
  /** `false`: la fecha de inicio la fija la pantalla (editar "desde una fecha") y no se muestra. */
  conInicio?: boolean;
  /** Lo que va tras las fechas y antes de la vista previa (el plazo). */
  trasFechas?: ReactNode;
  /**
   * Al cortar, el fin que ya tiene la serie. Si la fecha de inicio lo rebasa (se corta en el día al
   * que se movió la última) y no se cambió, la vista previa empieza en el fin.
   */
  finGuardado?: string | null;
  /** Al cortar, desde dónde pregunta la vista previa si no es desde el inicio (solo ella). */
  inicioDeVista?: string;
  /** Días para terminar cada fecha, para mostrarlo en la vista previa. */
  plazo?: number;
  /** El plazo máximo de la regla según la vista previa (`null` mientras no se sabe). */
  alPlazoMaximo?(maximo: number | null): void;
}

/** El inicio pasó del fin que la serie ya tenía, sin que la persona lo cambiara: no es un error. */
export const rebasaElFinGuardado = (fechas: Fechas, finGuardado?: string | null) => !!finGuardado && fechas.fin === finGuardado && fechas.inicio > finGuardado;

/** Cuerpo de la vista previa: la regla y sus fechas, nada más; `null` si falta algo evidente. */
export function pedidoVistaPrevia(regla: EstadoRegla, fechas: Fechas): PedidoVistaPrevia | null {
  if (faltante(regla, fechas.inicio)) return null;
  const fin = regla.tipo !== "unica" && fechas.fin ? { fecha_fin: fechas.fin } : {};
  return { ...camposRegla(regla), fecha_inicio: fechas.inicio, ...fin };
}

/**
 * Constructor de la regla de repetición (controlado): tipo, los controles del tipo, la vigencia
 * y la vista previa de las próximas fechas. Un error (del envío o de la vista previa) se pinta
 * junto al control del campo que indica la API.
 */
export function ConstructorRegla({ regla, alCambiarRegla, fechas, alCambiarFechas, deCampo, alTocar, refs, junto, conInicio = true, trasFechas, finGuardado, inicioDeVista, plazo, alPlazoMaximo }: Props) {
  const [errorVista, setErrorVista] = useState<ErrorVista | null>(null);

  const descripcion = (campo: CampoRegla): Descripcion => {
    const propio = deCampo(campo);
    if (propio.error || propio.invalido || errorVista?.campo !== campo) return propio;
    return { ...propio, error: errorVista.mensaje };
  };

  const cambiar = (parcial: Partial<EstadoRegla>, campo: CampoRegla) => {
    alTocar(campo);
    alCambiarRegla({ ...regla, ...parcial });
  };

  const cambiarDeTipo = (tipo: TipoVisible) => {
    alTocar("regla_tipo");
    const nueva = cambiarTipo(tipo, fechas.inicio);
    // "Cada día hábil" ya era semanal de lunes a viernes: al pasar a "Cada semana" no se desmarcan.
    alCambiarRegla(regla.tipo === "habil" && tipo === "semanal" ? { ...nueva, dias: DIAS_HABILES } : nueva);
    // "Una sola vez" no tiene fecha de fin: se limpia para que no se envíe oculta.
    if (tipo === "unica" && fechas.fin) alCambiarFechas({ ...fechas, fin: "" });
  };

  const cambiarFecha = (parcial: Partial<Fechas>, campo: CampoRegla) => {
    alTocar(campo);
    alCambiarFechas({ ...fechas, ...parcial });
  };

  const inicioVisto = inicioDeVista ?? (rebasaElFinGuardado(fechas, finGuardado) ? fechas.fin : fechas.inicio);
  const fechasDeVista = { ...fechas, inicio: inicioVisto };

  const tipo = (
    <CampoSeleccion
      id="regla-tipo"
      ref={refs("regla_tipo")}
      etiqueta="Se repite"
      value={regla.tipo}
      onChange={(e) => cambiarDeTipo(e.target.value as TipoVisible)}
      {...descripcion("regla_tipo")}
    >
      {TIPOS.map((t) => (
        <option key={t.valor} value={t.valor}>
          {t.texto}
        </option>
      ))}
    </CampoSeleccion>
  );

  return (
    <div className="regla">
      {junto ? (
        <div className="regla__fila">
          {junto}
          {tipo}
        </div>
      ) : (
        tipo
      )}
      <CamposRegla regla={regla} cambiar={cambiar} deCampo={descripcion} refs={refs} />
      {/* Sin inicio y de una sola vez no queda ninguna fecha: no se deja una fila vacía. */}
      {(conInicio || regla.tipo !== "unica") && (
        <div className="regla__fila">
          {conInicio && (
            <Campo
              id="regla-inicio"
              ref={refs("fecha_inicio")}
              etiqueta="Fecha de inicio"
              type="date"
              value={fechas.inicio}
              onChange={(e) => cambiarFecha({ inicio: e.target.value }, "fecha_inicio")}
              {...descripcion("fecha_inicio")}
            />
          )}
          {regla.tipo !== "unica" && (
            <Campo
              id="regla-fin"
              ref={refs("fecha_fin")}
              etiqueta="Fecha de fin (opcional)"
              type="date"
              min={fechas.inicio || undefined}
              value={fechas.fin}
              onChange={(e) => cambiarFecha({ fin: e.target.value }, "fecha_fin")}
              {...descripcion("fecha_fin")}
            />
          )}
        </div>
      )}
      {trasFechas}
      <VistaPreviaRegla pedido={pedidoVistaPrevia(regla, fechasDeVista)} falta={faltante(regla, fechas.inicio)} alError={setErrorVista} plazo={plazo} alMaximo={alPlazoMaximo} />
    </div>
  );
}
