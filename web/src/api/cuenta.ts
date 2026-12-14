// Tipos del contrato de "Mi cuenta" (`/api/yo/*`) y sus peticiones.
import type { Yo } from "../sesion/ProveedorSesion";
import { pedir } from "./cliente";

/** Respuesta de `POST /api/yo/totp` sin cuerpo: el secreto pendiente como `otpauth://`. */
export type TotpPendiente = { uri: string };

/** Respuesta de `POST /api/yo/totp {codigo, contrasena}`: se entregan una sola vez. */
export type CodigosRecuperacion = { codigos_recuperacion: string[] };

/** Nombre del rol para la persona. */
export const NOMBRE_ROL: Record<Yo["rol"], string> = { admin: "Administrador", jefe: "Jefe de equipo", miembro: "Miembro" };

export const cambiarContrasena = (actual: string, nueva: string) => pedir<Yo>("POST", "/api/yo/contrasena", { actual, nueva });
export const generarTotp = () => pedir<TotpPendiente>("POST", "/api/yo/totp");
export const confirmarTotp = (codigo: string, contrasena: string) => pedir<CodigosRecuperacion>("POST", "/api/yo/totp", { codigo, contrasena });
/** `DELETE /api/sesiones`: cierra todas las sesiones de la persona, esta incluida (204, cookie borrada). */
export const cerrarTodas = () => pedir<void>("DELETE", "/api/sesiones");
export const desactivarTotp = (contrasena: string) => pedir<Yo>("DELETE", "/api/yo/totp", { contrasena });

/** El parámetro `secret` del `uri` (la clave en base32), o "" si no viene. */
export function claveDelUri(uri: string): string {
  const consulta = uri.indexOf("?");
  return consulta < 0 ? "" : (new URLSearchParams(uri.slice(consulta + 1)).get("secret") ?? "");
}

/** La clave en grupos de 4 para leerla y teclearla: "JBSW Y3DP …". */
export function agruparDe4(clave: string): string {
  return clave.match(/.{1,4}/g)?.join(" ") ?? "";
}
