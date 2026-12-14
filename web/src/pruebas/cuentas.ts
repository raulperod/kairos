// Datos de ejemplo de Mi cuenta y Administración (forma exacta del contrato de la API).
import type { Cuenta, Equipo } from "../api/administracion";
import type { Persona } from "../api/personas";
import type { Yo } from "../sesion/ProveedorSesion";
import { type Simulada, YO } from "./api";

/** Clave TOTP de ejemplo (base32, 32 caracteres) y su `uri`, como los arma la API. */
export const CLAVE_TOTP = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
export const URI_TOTP = `otpauth://totp/Kairos:ana.lopez%40ejemplo.mx?secret=${CLAVE_TOTP}&issuer=Kairos&algorithm=SHA1&digits=6&period=30`;

/** Los 10 códigos de recuperación de ejemplo. */
export const CODIGOS = [
  "ABCDE-FGHJK",
  "LMNPQ-RSTUV",
  "WXYZ2-34567",
  "89ABC-DEFGH",
  "JKLMN-PQRST",
  "UVWXY-Z2345",
  "6789A-BCDEF",
  "GHJKL-MNPQR",
  "STUVW-XYZ23",
  "45678-9ABCD",
];

export const YO_ADMIN: Yo = { ...YO, id: 1, nombre: "Raúl Pérez", correo: "raul.perez@ejemplo.mx", rol: "admin", equipo_id: null, equipo_nombre: null, totp_activo: true };

/** Jefa del equipo Operaciones (id 1). */
export const YO_JEFE: Yo = { ...YO, id: 2, nombre: "Laura Méndez", correo: "laura.mendez@ejemplo.mx", rol: "jefe", equipo_id: 1, equipo_nombre: "Operaciones", totp_activo: true };

/** Una persona de `GET /api/personas` (por omisión, Ana López de Operaciones). */
export function persona(parcial: Partial<Persona> = {}): Persona {
  return { id: 7, nombre: "Ana López", equipo_id: 1, equipo_nombre: "Operaciones", ...parcial };
}

export const ANA = persona();
export const DIEGO = persona({ id: 9, nombre: "Diego Robles" });
export const LAURA = persona({ id: YO_JEFE.id, nombre: YO_JEFE.nombre });
export const PAOLA = persona({ id: 11, nombre: "Paola Encinas", equipo_id: 5, equipo_nombre: "Sistemas" });

/** Lo que `GET /api/personas` da a la jefa: su equipo, ella incluida, por nombre. */
export const PERSONAS_JEFE: Simulada = { estado: 200, cuerpo: [ANA, DIEGO, LAURA] };
/** Lo que da al administrador: todas las cuentas activas, por nombre. */
export const PERSONAS_ADMIN: Simulada = {
  estado: 200,
  cuerpo: [ANA, DIEGO, LAURA, PAOLA, persona({ id: YO_ADMIN.id, nombre: YO_ADMIN.nombre, equipo_id: null, equipo_nombre: null })],
};

export const VENTAS: Equipo = { id: 3, nombre: "Ventas", creado_en: "2026-11-10T12:00:00Z" };
export const SOPORTE: Equipo = { id: 4, nombre: "Soporte", creado_en: "2026-11-10T12:05:00Z" };

/** Una cuenta (por omisión, Ana López, miembro de Ventas, sin pendientes). */
export function cuenta(parcial: Partial<Cuenta> = {}): Cuenta {
  return {
    id: 7,
    nombre: "Ana López",
    correo: "ana.lopez@ejemplo.mx",
    rol: "miembro",
    equipo_id: VENTAS.id,
    activo: true,
    totp_activo: false,
    debe_cambiar_contrasena: false,
    bloqueado: false,
    creado_en: "2026-11-10T12:00:00Z",
    ...parcial,
  };
}

/** La cuenta del administrador de `YO_ADMIN` tal como la lista la API. */
export const CUENTA_ADMIN = cuenta({ id: 1, nombre: "Raúl Pérez", correo: "raul.perez@ejemplo.mx", rol: "admin", equipo_id: null, totp_activo: true });

export { SIN_PERMISO } from "./api";

export const CORREO_REPETIDO: Simulada = {
  estado: 409,
  cuerpo: { error: { codigo: "conflicto", mensaje: "Ya existe una cuenta con ese correo" } },
};
