// Tipos del contrato de administración (solo el administrador) y sus peticiones.
import type { Yo } from "../sesion/ProveedorSesion";
import { pedir } from "./cliente";

export type Rol = Yo["rol"];

/** `GET /api/equipos` (cada elemento), `POST` y `PATCH /api/equipos/:id`. */
export type Equipo = { id: number; nombre: string; creado_en: string };

/** Una cuenta tal como la devuelve la API (sin hash, secreto ni contador). */
export type Cuenta = {
  id: number;
  nombre: string;
  correo: string;
  rol: Rol;
  equipo_id: number | null;
  activo: boolean;
  totp_activo: boolean;
  debe_cambiar_contrasena: boolean;
  bloqueado: boolean;
  creado_en: string;
};

/** Cuerpo de `POST /api/usuarios`: sin `equipo_id` si no se elige equipo. */
export type NuevaCuenta = { nombre: string; correo: string; rol: Rol; equipo_id?: number };

/** Respuesta 201 de `POST /api/usuarios`: la temporal viene una sola vez. */
export type CuentaCreada = Cuenta & { contrasena_temporal: string };

/** Cuerpo de `PATCH /api/usuarios/:id`: solo lo que cambia (`equipo_id: null` quita el equipo). */
export type CambiosCuenta = { nombre?: string; rol?: Rol; equipo_id?: number | null; activo?: boolean };

export const listarEquipos = () => pedir<Equipo[]>("GET", "/api/equipos");
export const crearEquipo = (nombre: string) => pedir<Equipo>("POST", "/api/equipos", { nombre });
export const renombrarEquipo = (id: number, nombre: string) => pedir<Equipo>("PATCH", `/api/equipos/${id}`, { nombre });

export const listarCuentas = () => pedir<Cuenta[]>("GET", "/api/usuarios");
export const crearCuenta = (nueva: NuevaCuenta) => pedir<CuentaCreada>("POST", "/api/usuarios", nueva);
export const editarCuenta = (id: number, cambios: CambiosCuenta) => pedir<Cuenta>("PATCH", `/api/usuarios/${id}`, cambios);
export const restablecerContrasena = (id: number) =>
  pedir<{ contrasena_temporal: string }>("POST", `/api/usuarios/${id}/restablecer`, { que: "contrasena" });
export const restablecerTotp = (id: number) => pedir<{ ok: true }>("POST", `/api/usuarios/${id}/restablecer`, { que: "totp" });

/** Orden de la API: por nombre sin distinguir mayúsculas y luego por id. */
export function ordenar<T extends { id: number; nombre: string }>(lista: T[]): T[] {
  return [...lista].sort((a, b) => a.nombre.toLowerCase().localeCompare(b.nombre.toLowerCase(), "es") || a.id - b.id);
}
