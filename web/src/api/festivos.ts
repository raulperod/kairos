// Festivos de la oficina (`GET /api/festivos`).
import { pedir } from "./cliente";

export type Festivo = { fecha: string; nombre: string };

/** `GET /api/festivos?desde&hasta` → los festivos del rango (800 días como máximo). */
export function festivosEntre(desde: string, hasta: string): Promise<Festivo[]> {
  return pedir<Festivo[]>("GET", `/api/festivos?${new URLSearchParams({ desde, hasta }).toString()}`);
}
