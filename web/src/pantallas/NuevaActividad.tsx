import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { crearSerie, fechaDeHoy } from "../api/actividades";
import type { Persona } from "../api/personas";
import { aCargoEnFrase, nombreDeEquipo, nombreDePila, unirNombres } from "../componentes/aCargo";
import { FormularioActividad, type GrupoFormulario } from "../componentes/FormularioActividad";
import { arrastrePorDefecto, reglaInicial } from "../componentes/regla";
import { type Yo, useSesion } from "../sesion/ProveedorSesion";
import { aCargoPedido, asignando, cuerpoNuevaSerie, type Valores } from "./nuevaSerie";

const GRUPOS: readonly GrupoFormulario[] = ["datos", "responsable", "clasificacion", "cuando", "subtareas"];

function valoresIniciales(yo: Yo): Valores {
  // La del servidor si sigue vigente; si no, la local (no se pide "Hoy" solo para esto).
  const inicio = fechaDeHoy();
  return {
    titulo: "",
    descripcion: "",
    // Por defecto la lleva solo quien crea, en su equipo.
    responsables: [yo.id],
    paraEquipo: false,
    equipo: yo.equipo_id,
    categoria: "",
    prioridad: "media",
    subtareas: [],
    hora: "",
    duracion: "",
    regla: reglaInicial(inicio),
    fechas: { inicio, fin: "" },
    arrastrar: arrastrePorDefecto("unica"),
    arrastreTocado: false,
    plazoDias: "",
    fechaLimite: "",
  };
}

/** Pantalla para crear una actividad (propia o asignada) con su regla de repetición. */
export function NuevaActividad() {
  const { yo } = useSesion();
  // Sin sesión no hay quién cree: el formulario nunca arranca con un responsable inventado.
  return yo ? <FormularioNueva yo={yo} /> : null;
}

function FormularioNueva({ yo }: { yo: Yo }) {
  const navegar = useNavigate();
  const { personas } = useAlcance();
  const [iniciales] = useState(() => valoresIniciales(yo));

  async function guardar(v: Valores) {
    await crearSerie(cuerpoNuevaSerie(v, yo.id));
    navegar("/", { state: { aviso: asignando(v, yo.id) ? `Actividad asignada a ${aQuien(v, yo, personas)}` : "Actividad creada" } });
  }

  return (
    <FormularioActividad
      titulo="Nueva actividad"
      valoresIniciales={iniciales}
      grupos={GRUPOS}
      textoBoton={(asignando) => (asignando ? "Asignar actividad" : "Guardar actividad")}
      alEnviar={guardar}
      alCancelar={() => navegar("/")}
    />
  );
}

/** "Ana y Diego", "Paola Encinas", "ti y a Ana" o "todo Equipo Operaciones" (como en el formulario): a quién se asignó (tras "a"). */
function aQuien(v: Valores, yo: Yo, personas: Persona[]): string {
  const pedido = aCargoPedido(v);
  if ("equipo" in pedido) {
    const nombre = personas.find((p) => p.equipo_id === pedido.equipo)?.equipo_nombre ?? (pedido.equipo === yo.equipo_id ? yo.equipo_nombre : null);
    return nombre ? `todo ${nombreDeEquipo(nombre)}` : "todo el equipo";
  }
  // En el orden de `personas` (por nombre), como las manda la API.
  const elegidas = personas.filter((p) => pedido.personas.includes(p.id));
  const { texto } = aCargoEnFrase({ tipo: "personas", personas: elegidas }, yo.id);
  // Con quien crea en la lista, la "a" se repite ante cada nombre: "ti y a Ana", "ti, a Ana y a Diego".
  if (!elegidas.some((p) => p.id === yo.id)) return texto;
  const otras = elegidas.filter((p) => p.id !== yo.id).map((p) => `a ${nombreDePila(p.nombre)}`);
  return otras.length === 0 ? "ti" : unirNombres(["ti", ...otras]);
}
