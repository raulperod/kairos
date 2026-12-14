// Quién lleva una actividad, a la vista (docs/maqueta/varios-responsables y su "Aprobación"):
// el dato de las filas con el icono de una, dos o tres personas, y la ficha de solo lectura con
// las iniciales ("AR", "AR +2") o el icono del equipo. Nada se dice solo con color: forma y palabra.
import type { ACargo, QuienCompleto } from "../api/actividades";
import { aCargoLector, fraseACargo, nombreDePila, nombresACargo } from "./aCargo";
import { Icono } from "./Icono";

/** Iniciales para la ficha ("Diego Robles" → "DR"). */
export function iniciales(nombre: string): string {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0].toLocaleUpperCase("es"))
    .join("");
}

/** El icono que dice cuántos: una persona, varias o el equipo entero. */
export function iconoACargo(a: ACargo): "cuenta" | "varias" | "todoEquipo" {
  if (a.tipo === "equipo") return "todoEquipo";
  return a.personas.length > 1 ? "varias" : "cuenta";
}

/** La clase del dato: `persona`, más `persona--varias` o `persona--equipo`. */
function clasePersona(a: ACargo): string {
  if (a.tipo === "equipo") return "persona persona--equipo";
  return a.personas.length > 1 ? "persona persona--varias" : "persona";
}

/**
 * El dato de la fila (un `li` de `.tira__datos`): icono, el texto compacto a la vista y, para el
 * lector, la lista completa ("A cargo de Ana Ruiz (tú), Iván Soto y Luis Mora").
 */
export function DatoACargo({ aCargo, texto, yoId }: { aCargo: ACargo; texto: string; yoId?: number }) {
  return (
    <li className={clasePersona(aCargo)}>
      <Icono nombre={iconoACargo(aCargo)} chico />
      <span aria-hidden="true">{texto}</span>
      <span className="solo-lector">{aCargoLector(aCargo, yoId)}</span>
    </li>
  );
}

/**
 * Lo que se ve de la ficha (oculto al lector): las iniciales de la primera persona, con "+N" en el
 * mismo renglón si son varias, o el icono del equipo. `mini`: la medida de la mini tarjeta.
 */
export function InicialesACargo({ aCargo, mini = false }: { aCargo: ACargo; mini?: boolean }) {
  const clase = `ficha__iniciales${mini ? " mini__ficha" : ""}`;
  if (aCargo.tipo === "equipo") {
    return (
      <span className={`${clase} ficha__iniciales--equipo`} aria-hidden="true">
        <Icono nombre="todoEquipo" chico />
      </span>
    );
  }
  const [primera, ...resto] = aCargo.personas;
  const ficha = (
    <span className={clase} aria-hidden="true">
      {iniciales(primera?.nombre ?? "")}
    </span>
  );
  if (resto.length === 0) return ficha;
  return (
    <>
      {ficha}
      <span className="ficha__mas" aria-hidden="true">
        +{resto.length}
      </span>
    </>
  );
}

/** El `title` de la ficha de la mini tarjeta: los nombres completos o "Todo el equipo: Equipo Soporte". */
export function tituloFicha(a: ACargo): string {
  return a.tipo === "equipo" ? `Todo el equipo: ${nombresACargo(a)}` : nombresACargo(a);
}

/** La ficha en la columna de la casilla de una fila o un bloque de solo lectura. */
export function FichaSoloLectura({ aCargo, yoId }: { aCargo: ACargo; yoId?: number }) {
  const varias = aCargo.tipo === "personas" && aCargo.personas.length > 1;
  return (
    <span className={varias ? "ficha ficha--varias" : "ficha"}>
      <InicialesACargo aCargo={aCargo} />
      <span className="solo-lector">Solo lectura, {fraseACargo(aCargo, yoId)}</span>
    </span>
  );
}

/**
 * "por Iván" junto al sello, en tinta 2 y fuera de él. `lector`: también lo oye el lector, con el
 * nombre completo (en la fila de Hoy va oculto porque lo dice el registro de la casilla).
 */
export function PorQuien({ por, lector = false }: { por: QuienCompleto; lector?: boolean }) {
  if (!lector) {
    return (
      <span className="sello-firma__por" aria-hidden="true">
        por {nombreDePila(por.nombre)}
      </span>
    );
  }
  return (
    <span className="sello-firma__por">
      <span aria-hidden="true">por {nombreDePila(por.nombre)}</span>
      <span className="solo-lector">por {por.nombre}</span>
    </span>
  );
}

/** Para el lector: "hecha a las 08:05 por Iván Soto" o "hecha por Iván Soto". */
export function hechaPor(por: QuienCompleto, hora: string | null): string {
  return hora ? `hecha a las ${hora} por ${por.nombre}` : `hecha por ${por.nombre}`;
}
