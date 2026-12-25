import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { crearSerie, fechaDeHoy } from "../api/actividades";
import type { Alcance } from "../api/actividades";
import type { Persona } from "../api/personas";
import { aCargoEnFrase, nombreDeEquipo, nombreDePila, unirNombres } from "../componentes/aCargo";
import { Cargando } from "../componentes/EstadoVista";
import { FormularioActividad, type GrupoFormulario } from "../componentes/FormularioActividad";
import { Icono } from "../componentes/Icono";
import { Nota } from "../componentes/Nota";
import { arrastrePorDefecto, reglaInicial } from "../componentes/regla";
import { volverDe } from "../componentes/volver";
import { fechaValida } from "../fechas";
import { type Yo, useSesion } from "../sesion/ProveedorSesion";
import { aCargoPedido, asignando, cuerpoNuevaSerie, type Valores } from "./nuevaSerie";

const GRUPOS: readonly GrupoFormulario[] = ["datos", "responsable", "clasificacion", "cuando", "subtareas"];

/** `inicio`: el pedido por la URL, o hoy. `para`: a cargo de quién arranca (por omisión, quien crea). */
function valoresIniciales(yo: Yo, inicio: string, para: Partial<Valores>): Valores {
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
    ...para,
  };
}

/** A cargo de quién arranca según `?para=` o lo que se está viendo, y lo que se dice de ello. */
function preseleccion(yo: Yo, personas: Persona[], para: string | null, alcance: Alcance): { valores: Partial<Valores>; nota: string | null } {
  const de = (p: Persona) => ({
    valores: { responsables: [p.id], equipo: p.equipo_id },
    nota: `Queda a cargo de ${p.nombre}. Puedes cambiarlo en «A cargo de».`,
  });
  const persona = (id: number) => personas.find((p) => p.id === id && p.id !== yo.id && p.equipo_id !== null);
  if (para !== null) {
    if (Number(para) === yo.id) return { valores: {}, nota: null };
    const pedida = persona(Number(para));
    return pedida ? de(pedida) : { valores: {}, nota: "No se encontró a esa persona: la actividad queda a tu cargo." };
  }
  if (alcance.tipo === "persona") {
    const vista = persona(alcance.id);
    if (vista) return de(vista);
  }
  if (alcance.tipo === "equipo") {
    const nombre = personas.find((p) => p.equipo_id === alcance.id)?.equipo_nombre;
    if (nombre) return { valores: { paraEquipo: true, equipo: alcance.id }, nota: `Queda a cargo de todo ${nombreDeEquipo(nombre)}. Puedes cambiarlo en «A cargo de».` };
  }
  return { valores: {}, nota: null };
}

/** Pantalla para crear una actividad (propia o asignada) con su regla de repetición. */
export function NuevaActividad() {
  const { yo } = useSesion();
  const { search } = useLocation();
  // Sin sesión no hay quién cree: el formulario nunca arranca con un responsable inventado.
  // Otra consulta (`?fecha=`, `?para=`) es otro formulario: nada del anterior se queda.
  return yo ? <FormularioNueva key={search} yo={yo} /> : null;
}

/**
 * Al guardar se quitan todos los borradores de alta de la persona: uno que quedó con otra consulta
 * reaparecería después y se crearía la actividad dos veces.
 */
function borrarBorradoresDeAlta(clave: string) {
  try {
    Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))
      .filter((k): k is string => k !== null && (k === clave || k.startsWith(`${clave}?`)))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch {
    // Sin almacenamiento disponible no hay borradores que quitar.
  }
}

function FormularioNueva({ yo }: { yo: Yo }) {
  const { personas, cargaPersonas, alcance } = useAlcance();
  const [parametros] = useSearchParams();
  // Solo jefes y administración asignan a otras personas.
  const asigna = yo.rol === "jefe" || yo.rol === "admin";
  const para = asigna ? parametros.get("para") : null;
  // La preselección necesita las personas: el formulario se monta cuando ya se sabe.
  const [pendiente] = useState(() => para !== null || (asigna && alcance.tipo !== "yo"));
  if (pendiente && cargaPersonas === "cargando") {
    return (
      <div className="hoja">
        <h1 className="separador__pestana">Nueva actividad</h1>
        <div className="hoja__tarjeta">
          <Cargando texto="Cargando personas…" />
        </div>
      </div>
    );
  }
  // Sin la lista no se preselecciona a nadie: el formulario dice que no se pudo cargar.
  const elegida = asigna && cargaPersonas === "lista" ? preseleccion(yo, personas, para, alcance) : { valores: {}, nota: null };
  return <Alta yo={yo} fechaPedida={parametros.get("fecha")} para={elegida} />;
}

function Alta({ yo, fechaPedida, para }: { yo: Yo; fechaPedida: string | null; para: ReturnType<typeof preseleccion> }) {
  const navegar = useNavigate();
  const ubicacion = useLocation();
  const { personas } = useAlcance();
  const volver = volverDe(ubicacion.state);
  // Lo que se pidió al montar; nada de lo que cambie después mueve el formulario.
  const [arranque] = useState(() => {
    // La del servidor si sigue vigente; si no, la local (no se pide "Hoy" solo para esto).
    const hoy = fechaDeHoy();
    const pedida = fechaPedida !== null && fechaValida(fechaPedida) ? fechaPedida : null;
    const pasada = pedida !== null && pedida < hoy;
    return { valores: valoresIniciales(yo, pedida === null || pasada ? hoy : pedida, para.valores), pasada, nota: para.nota };
  });

  async function guardar(v: Valores) {
    await crearSerie(cuerpoNuevaSerie(v, yo.id));
    borrarBorradoresDeAlta(`kairos-borrador-nueva-${yo.id}`);
    navegar(volver.a, { state: { aviso: asignando(v, yo.id) ? `Actividad asignada a ${aQuien(v, yo, personas)}` : "Actividad creada" } });
  }

  return (
    <>
      {volver.a !== "/" && (
        <Link className="volver" to={volver.a}>
          <Icono nombre="izquierda" />
          {volver.texto}
        </Link>
      )}
      <FormularioActividad
        titulo="Nueva actividad"
        valoresIniciales={arranque.valores}
        grupos={GRUPOS}
        textoBoton={(asignando) => (asignando ? "Asignar actividad" : "Guardar actividad")}
        alEnviar={guardar}
        alCancelar={() => navegar(volver.a)}
        borrador={`kairos-borrador-nueva-${yo.id}${ubicacion.search}`}
        cabecera={
          (arranque.pasada || arranque.nota) && (
            <>
              {arranque.pasada && <Nota>La fecha que elegiste ya pasó: la actividad empieza hoy.</Nota>}
              {arranque.nota && <Nota>{arranque.nota}</Nota>}
            </>
          )
        }
      />
    </>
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
