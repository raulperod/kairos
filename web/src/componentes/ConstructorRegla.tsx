import { type ReactNode, useState } from "react";
import type { PedidoVistaPrevia, TipoRegla } from "../api/actividades";
import { Campo, CampoSeleccion } from "./Campo";
import { type CampoRegla, CamposRegla } from "./CamposRegla";
import { camposRegla, cambiarTipo, type EstadoRegla, faltante, TIPOS } from "./regla";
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
  /** Días para terminar cada fecha, para mostrarlo en la vista previa. */
  plazo?: number;
  /** El plazo máximo de la regla según la vista previa (`null` mientras no se sabe). */
  alPlazoMaximo?(maximo: number | null): void;
}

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
export function ConstructorRegla({ regla, alCambiarRegla, fechas, alCambiarFechas, deCampo, alTocar, refs, junto, conInicio = true, trasFechas, plazo, alPlazoMaximo }: Props) {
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

  const cambiarDeTipo = (tipo: TipoRegla) => {
    alTocar("regla_tipo");
    alCambiarRegla(cambiarTipo(tipo, fechas.inicio));
    // "Una sola vez" no tiene fecha de fin: se limpia para que no se envíe oculta.
    if (tipo === "unica" && fechas.fin) alCambiarFechas({ ...fechas, fin: "" });
  };

  const cambiarFecha = (parcial: Partial<Fechas>, campo: CampoRegla) => {
    alTocar(campo);
    alCambiarFechas({ ...fechas, ...parcial });
  };

  const tipo = (
    <CampoSeleccion
      id="regla-tipo"
      ref={refs("regla_tipo")}
      etiqueta="Se repite"
      value={regla.tipo}
      onChange={(e) => cambiarDeTipo(e.target.value as TipoRegla)}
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
      <VistaPreviaRegla pedido={pedidoVistaPrevia(regla, fechas)} falta={faltante(regla, fechas.inicio)} alError={setErrorVista} plazo={plazo} alMaximo={alPlazoMaximo} />
    </div>
  );
}
