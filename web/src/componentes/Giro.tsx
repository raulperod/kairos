/**
 * El único giro de "hay algo en curso" (`.giro`: `--d-giro`, curva lineal; quieto con movimiento
 * reducido). Es decorativo: lo que pasa se dice con texto a un lado. `chico` mide como un
 * icono chico; `casilla` ocupa el lugar de la caja mientras la fila guarda (ver `Casilla`).
 */
export function Giro({ tamano = "normal" }: { tamano?: "chico" | "normal" | "casilla" }) {
  return <span className={tamano === "normal" ? "giro" : `giro giro--${tamano}`} aria-hidden="true" />;
}
