import { useEffect, useState } from "react";
import { useAlcance } from "../../alcance/ProveedorAlcance";
import type { Alcance } from "../../api/actividades";
import { type Ausencia, listarAusencias } from "../../api/ausencias";
import { sumarDias } from "../../fechas";

/** Los días (`YYYY-MM-DD`) de las ausencias aprobadas. Una cancelada ya empezada llega acortada a ayer. */
export function diasAusente(ausencias: Ausencia[]): Set<string> {
  const dias = new Set<string>();
  for (const a of ausencias) {
    if (a.estado !== "aprobada") continue;
    for (let dia = a.desde; dia <= a.hasta; dia = sumarDias(dia, 1)) dias.add(dia);
  }
  return dias;
}

/** Las ausencias de quien se ve: las propias (sin parámetros) o las de una persona; de un equipo, ninguna. */
function pedir(alcance: Alcance): Promise<Ausencia[]> | null {
  if (alcance.tipo === "yo") return listarAusencias();
  if (alcance.tipo === "persona") return listarAusencias({ usuario: alcance.id });
  return null;
}

const NINGUNO = new Set<string>();

/**
 * Los días en que está ausente la persona del calendario (lo propio o una persona elegida), para la
 * marca "Ausente". Con un equipo no hay una titular: ninguno. Si la lista no carga, ninguno: el
 * calendario se ve igual, sin la marca.
 */
export function useDiasAusente(): Set<string> {
  const { alcance, listo } = useAlcance();
  const clave = listo ? JSON.stringify(alcance) : null;
  const [dias, setDias] = useState<{ clave: string; dias: Set<string> } | null>(null);

  useEffect(() => {
    if (clave === null) return;
    const pedido = pedir(JSON.parse(clave) as Alcance);
    if (!pedido) return;
    let vigente = true;
    pedido.then(
      (lista) => vigente && setDias({ clave, dias: diasAusente(lista) }),
      () => undefined,
    );
    return () => {
      vigente = false;
    };
  }, [clave]);

  return dias && dias.clave === clave ? dias.dias : NINGUNO;
}
