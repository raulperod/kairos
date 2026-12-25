import { useRef } from "react";
import { useAlcance } from "../alcance/ProveedorAlcance";
import type { Alcance } from "../api/actividades";
import type { Persona } from "../api/personas";
import { type Yo, useSesion } from "../sesion/ProveedorSesion";
import { Boton } from "./Boton";
import { Icono } from "./Icono";

/** Un equipo de la lista con sus personas (sin uno mismo). `id` nulo: las que no tienen equipo. */
export interface Grupo {
  id: number | null;
  nombre: string;
  personas: Persona[];
}

/**
 * El portaetiqueta del cajón que se está viendo: una franja bajo la barra con "Viendo" y una
 * lista desplegable nativa ("Mis actividades" y, por equipo, todo el equipo y cada persona).
 * Fuera de lo propio ofrece "Volver a mis actividades". Lo monta el marco solo para jefes y
 * administración, y solo en Hoy y el calendario.
 */
export function SelectorAlcance() {
  const { yo } = useSesion();
  const { alcance, elegir, personas, esPropio, listo, cargaPersonas, reintentarPersonas } = useAlcance();
  const lista = useRef<HTMLSelectElement>(null);
  if (!yo) return null;

  const grupos = agrupar(personas, yo);
  const valor = valorDe(alcance);
  const ofrecido = esPropio || grupos.some((g) => (g.id !== null && valor === `equipo:${g.id}`) || g.personas.some((p) => valor === `persona:${p.id}`));

  return (
    <div className="alcance">
      <div className="alcance__interior">
        <label className="alcance__etiqueta" htmlFor="alcance">
          Viendo
        </label>
        <span className="campo__seleccion alcance__control">
          <select className="campo__control" id="alcance" ref={lista} value={valor} onChange={(e) => elegir(alcanceDe(e.target.value))}>
            <option value="yo">Mis actividades</option>
            {/* Lo guardado mientras llegan las personas (o si no se pudieron pedir). */}
            {!ofrecido && <option value={valor}>{listo ? "Selección anterior" : "Cargando…"}</option>}
            {grupos.map((grupo) => (
              <optgroup key={grupo.id ?? "sin-equipo"} label={grupo.nombre}>
                {grupo.id !== null && (
                  // El grupo ya dice de qué equipo es. Con varios equipos (administración), el
                  // nombre accesible lo repite para que cada opción se distinga al oírla.
                  <option value={`equipo:${grupo.id}`} aria-label={yo.rol === "admin" ? `Todo el equipo: ${grupo.nombre}` : undefined}>
                    Todo el equipo
                  </option>
                )}
                {grupo.personas.map((p) => (
                  <option key={p.id} value={`persona:${p.id}`}>
                    {p.nombre}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <Icono nombre="abajo" chico />
        </span>
        {cargaPersonas === "cargando" && <span className="alcance__estado">Cargando personas…</span>}
        {cargaPersonas === "error" && (
          <span className="alcance__estado alcance__estado--error">
            <Icono nombre="alerta" chico />
            No se pudieron cargar las personas
            <Boton variante="texto" aria-label="Reintentar cargar las personas" onClick={reintentarPersonas}>
              Reintentar
            </Boton>
          </span>
        )}
        {!esPropio && (
          <Boton
            variante="texto"
            onClick={() => {
              elegir({ tipo: "yo" });
              // El botón desaparece: el foco pasa a la lista, que ya dice "Mis actividades".
              lista.current?.focus();
            }}
          >
            Volver a mis actividades
          </Boton>
        )}
      </div>
    </div>
  );
}

/** Valor de la opción de un alcance: `yo`, `persona:ID` o `equipo:ID`. */
function valorDe(alcance: Alcance): string {
  return alcance.tipo === "yo" ? "yo" : `${alcance.tipo}:${alcance.id}`;
}

function alcanceDe(valor: string): Alcance {
  const [tipo, id] = valor.split(":");
  if (tipo === "persona" || tipo === "equipo") return { tipo, id: Number(id) };
  return { tipo: "yo" };
}

/**
 * Las personas por equipo, en el orden de la API (por nombre), sin uno mismo. El jefe solo
 * recibe a su equipo; el administrador, a todos (los equipos, por nombre, y al final quienes
 * no tienen equipo).
 */
export function agrupar(personas: Persona[], yo: Yo): Grupo[] {
  const grupos = new Map<number | null, Grupo>();
  for (const persona of personas) {
    const id = persona.equipo_id;
    let grupo = grupos.get(id);
    if (!grupo) {
      grupo = { id, nombre: persona.equipo_nombre ?? "Sin equipo", personas: [] };
      grupos.set(id, grupo);
    }
    if (persona.id !== yo.id) grupo.personas.push(persona);
  }
  return [...grupos.values()]
    .filter((g) => g.id !== null || g.personas.length > 0)
    .sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : a.nombre.localeCompare(b.nombre, "es")));
}
