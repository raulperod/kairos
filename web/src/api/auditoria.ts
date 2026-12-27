// Bitácora de auditoría (solo administración). Refleja exactamente el contrato de la API
// (`api/src/rutas/auditoria.rs`, `api/src/bitacora.rs` y las claves que fija
// `pruebas-api/auditoria.test.ts`).
import { conConsulta } from "./actividades";
import { pedir } from "./cliente";

/**
 * Familia de acciones por la que se filtra (`sesion.%`, `equipo.%` y `usuario.%`, `serie.%`…;
 * `conexiones` es `mcp.%`, las apps de IA conectadas; `ausencias`, `ausencia.%`; `festivos`,
 * `festivo.%`).
 * `cambios` es todo menos las sesiones (`sesion.%`, `contrasena.%`, `totp.%`), las consultas
 * (`reporte.%`, `auditoria.%`) y los respaldos. `respaldo` es `respaldo.%`, las descargas del
 * respaldo de la base.
 */
export type GrupoBitacora = "cambios" | "sesiones" | "consultas" | "cuentas" | "actividades" | "ocurrencias" | "categorias" | "conexiones" | "ausencias" | "festivos" | "respaldo";

/**
 * Los nombres de hoy de lo que una entrada menciona. Cada uno es `null` si la entrada no menciona
 * esa cosa o si ya no existe (borrada); lo renombrado trae el nombre actual. `cuenta` es la
 * cuenta afectada (`usuario.*`) o la responsable, no quien actúa (ese viene en `usuario_nombre`).
 */
export interface NombresBitacora {
  equipo: string | null;
  categoria: string | null;
  cuenta: string | null;
  actividad: string | null;
  /**
   * Los nombres de `detalle.responsables` (`serie.crear`, `serie.cortar`), en el mismo orden;
   * quien ya no existe se omite.
   */
  responsables: string[];
}

/** Una entrada de la bitácora. */
export interface EntradaBitacora {
  id: number;
  /** Instante UTC `YYYY-MM-DDTHH:MM:SSZ`. */
  creado_en: string;
  /** Fecha y hora locales (en la zona horaria de la oficina). */
  fecha: string;
  hora: string;
  /** `null` en un intento fallido sin cuenta conocida. */
  usuario_id: number | null;
  usuario_nombre: string | null;
  /** Nombre técnico: `sesion.inicio`, `serie.crear`… */
  accion: string;
  entidad: string;
  entidad_id: number | null;
  /**
   * Lo que guardó la acción, tal cual: casi siempre un objeto; `{}` si no se pudo leer. Es
   * cualquier JSON válido, así que quien lo lea debe comprobar su forma.
   */
  detalle: unknown;
  nombres: NombresBitacora;
}

/** Una página de 50 entradas, de la más reciente a la más antigua. */
export interface PaginaBitacora {
  entradas: EntradaBitacora[];
  /** Id que se pasa como `antes` para la página siguiente; `null` si no hay más. */
  siguiente: number | null;
}

/** `GET /api/auditoria`: una página de la bitácora del periodo (403 si no es administración). */
export function bitacora(f: { desde: string; hasta: string; usuario?: number; grupo?: GrupoBitacora; antes?: number }): Promise<PaginaBitacora> {
  const parametros: [string, string][] = [
    ["desde", f.desde],
    ["hasta", f.hasta],
  ];
  if (f.usuario !== undefined) parametros.push(["usuario", String(f.usuario)]);
  if (f.grupo !== undefined) parametros.push(["grupo", f.grupo]);
  if (f.antes !== undefined) parametros.push(["antes", String(f.antes)]);
  return pedir<PaginaBitacora>("GET", conConsulta("/api/auditoria", parametros));
}
