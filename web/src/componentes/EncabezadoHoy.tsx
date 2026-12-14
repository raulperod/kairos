import type { Ref } from "react";
import type { VistaHoy } from "../api/actividades";
import { fechaLarga } from "../fechas";

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Cuentas del resumen con el estado EN PANTALLA (lo marcado en esta sesión cuenta ya). Lo
 * omitido no es pendiente ni atrasado: ya se resolvió.
 */
export function contar(vista: VistaHoy) {
  const atrasadas = vista.atrasadas.filter((i) => i.situacion !== "completada" && i.situacion !== "omitida").length;
  const total = vista.del_dia.length;
  const hechas = vista.del_dia.filter((i) => i.situacion === "completada").length;
  const omitidas = vista.del_dia.filter((i) => i.situacion === "omitida").length;
  return { atrasadas, total, hechas, omitidas, pendientes: total - hechas - omitidas };
}

/**
 * De quién habla el resumen: "Traes…" (lo propio), "El equipo trae…" o "Diego Robles trae…".
 * `trae` y `tiene` llevan ya la mayúscula inicial.
 */
export interface Sujeto {
  trae: string;
  tiene: string;
}

export const SUJETO_PROPIO: Sujeto = { trae: "Traes", tiene: "Tienes" };
export const sujetoDe = (quien: string): Sujeto => ({ trae: `${quien} trae`, tiene: `${quien} tiene` });

/** La frase grande: nunca menciona un cero ("0 atrasadas"). */
function Frase({ vista, sujeto }: { vista: VistaHoy; sujeto: Sujeto }) {
  const { atrasadas, total, pendientes } = contar(vista);
  const atr = <strong className="cuenta-atrasadas">{plural(atrasadas, "atrasada", "atrasadas")}</strong>;
  const pen = <strong>{plural(pendientes, "pendiente", "pendientes")}</strong>;
  if (atrasadas > 0 && pendientes > 0) return <>{sujeto.trae} {atr} y {pen} para hoy.</>;
  if (atrasadas > 0 && total > 0) return <>{sujeto.trae} {atr}; lo de hoy ya está hecho.</>;
  if (atrasadas > 0) return <>{sujeto.trae} {atr} y nada para hoy.</>;
  if (pendientes > 0) return <>{sujeto.tiene} {pen} para hoy.</>;
  if (total > 0) return <>Todo lo de hoy está hecho.</>;
  return <>Nada atrasado y nada pendiente.</>;
}

/** "3 de 8 de hoy ya están hechas; 1 omitida.", solo con algo hecho y algo pendiente. */
function textoHechas({ hechas, total, pendientes, omitidas }: ReturnType<typeof contar>): string | null {
  if (hechas === 0 || pendientes === 0) return null;
  const base = `${hechas} de ${total} de hoy ya ${hechas === 1 ? "está hecha" : "están hechas"}`;
  return omitidas > 0 ? `${base}; ${plural(omitidas, "omitida", "omitidas")}.` : `${base}.`;
}

interface Props {
  fecha: string;
  vista?: VistaHoy;
  sujeto?: Sujeto;
  /** El encabezado recibe el foco cuando la fila que lo tenía se fue (p. ej. al posponerla). */
  refFecha?: Ref<HTMLHeadingElement>;
}

/** Fecha del día (de la API) y el resumen; sin `vista`, solo la fecha. */
export function EncabezadoHoy({ fecha, vista, sujeto = SUJETO_PROPIO, refFecha }: Props) {
  const hechas = vista && textoHechas(contar(vista));
  return (
    <header className="dia">
      <h1 className="dia__fecha" ref={refFecha} tabIndex={-1}>
        <time dateTime={fecha}>{fechaLarga(fecha)}</time>
      </h1>
      {vista && (
        <p className="dia__resumen">
          <Frase vista={vista} sujeto={sujeto} />
        </p>
      )}
      {hechas && <p className="dia__hechas">{hechas}</p>}
    </header>
  );
}
