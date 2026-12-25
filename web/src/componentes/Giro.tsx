/**
 * El único giro de "hay algo en curso" (`.giro`: `--d-pulso`, curva lineal; quieto con movimiento
 * reducido). Es decorativo: lo que pasa se dice con texto a un lado. `chico` mide como un icono chico.
 */
export function Giro({ tamano = "normal" }: { tamano?: "chico" | "normal" }) {
  return <span className={tamano === "chico" ? "giro giro--chico" : "giro"} aria-hidden="true" />;
}
