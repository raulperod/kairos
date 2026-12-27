// Festivos de la oficina (`GET /api/festivos`).
import { pedir } from "./cliente";

export type Festivo = { fecha: string; nombre: string };

/** `GET /api/festivos?desde&hasta` → los festivos del rango (800 días como máximo). */
export function festivosEntre(desde: string, hasta: string): Promise<Festivo[]> {
  return pedir<Festivo[]>("GET", `/api/festivos?${new URLSearchParams({ desde, hasta }).toString()}`);
}

/** Un festivo como lo ve la administración. */
export type FestivoAdmin = Festivo & { agregado_por_nombre: string | null; se_puede_quitar: boolean };

/** Todos los festivos (ascendentes) y los descansos obligatorios que faltan. */
export type ListaFestivos = { festivos: FestivoAdmin[]; propuestos: Festivo[] };

const ADMIN = "/api/administracion/festivos";

/** `GET /api/administracion/festivos` (403 si no es administración). */
export function festivosAdmin(): Promise<ListaFestivos> {
  return pedir<ListaFestivos>("GET", ADMIN);
}

/** `POST`: de 1 a 50; se guardan todos o ninguno. */
export function agregarFestivos(lista: Festivo[]): Promise<Festivo[]> {
  return pedir<Festivo[]>("POST", ADMIN, { festivos: lista });
}

/** `PATCH /:fecha`: solo el nombre; la fecha no se edita. */
export function renombrarFestivo(fecha: string, nombre: string): Promise<Festivo> {
  return pedir<Festivo>("PATCH", `${ADMIN}/${fecha}`, { nombre });
}

/** `DELETE /:fecha`: 404 si ya no está; 422 si ya no se puede quitar. */
export function quitarFestivo(fecha: string): Promise<{ ok: true }> {
  return pedir<{ ok: true }>("DELETE", `${ADMIN}/${fecha}`);
}
