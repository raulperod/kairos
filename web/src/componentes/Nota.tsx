import type { ReactNode } from "react";
import { Icono, type NombreIcono } from "./Icono";

/** Nota informativa (tinte de tinta impresa con icono; por omisión, el de información). */
export function Nota({ children, icono = "info", clase }: { children: ReactNode; icono?: NombreIcono; /** Clase extra. */ clase?: string }) {
  return (
    <p className={clase ? `nota ${clase}` : "nota"}>
      <Icono nombre={icono} />
      <span>{children}</span>
    </p>
  );
}
