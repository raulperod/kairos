// Cómo van los avisos (solo administración): `GET /api/administracion/avisos/estado`
// (`api/src/rutas/estado_avisos.rs`).
import { pedir } from "./cliente";

/** Algo anda mal; `desde` es un instante UTC, o `null` si no se sabe. */
export type AlertaAvisos = { codigo: string; mensaje: string; desde: string | null };

/** Lo que sumaron las pasadas de un día de la oficina. */
export type DiaAvisos = {
  fecha: string;
  pasadas: number;
  correos_enviados: number;
  /** Fallos pasajeros: se reintentan. */
  correos_fallidos: number;
  /** Correos que no se pudieron entregar. */
  correos_permanentes: number;
  push_enviados: number;
  push_fallidos: number;
  push_borradas: number;
  errores_bd: number;
  por_tope: boolean;
  por_cuota: boolean;
  ultimo_problema: string | null;
  ultimo_problema_en: string | null;
  /** El texto de `ultimo_problema`, ya armado por la API. */
  ultimo_problema_mensaje: string | null;
};

export type EstadoAvisos = {
  activos: boolean;
  /** Instante UTC de la última pasada de cualquier día; `null` si nunca ha corrido. */
  ultima_pasada_en: string | null;
  alerta: AlertaAvisos | null;
  /** Solo los últimos 7 días que tienen registro, del más reciente al más viejo. */
  dias: DiaAvisos[];
};

export const verEstadoAvisos = () => pedir<EstadoAvisos>("GET", "/api/administracion/avisos/estado");
