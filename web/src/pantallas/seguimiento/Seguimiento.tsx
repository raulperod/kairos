import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAlcance } from "../../alcance/ProveedorAlcance";
import type { Alcance } from "../../api/actividades";
import type { Persona } from "../../api/personas";
import { buscar, estadisticas } from "../../api/seguimiento";
import { Nota } from "../../componentes/Nota";
import { useCategoriasEquipo } from "../../componentes/useCategoriasEquipo";
import { useAvisoDeLlegada } from "../Hoy";
import { type Yo, useSesion } from "../../sesion/ProveedorSesion";
import type { SujetoEstadisticas } from "./Estadisticas";
import { EstadisticasCargando } from "./EstadisticasCargando";
import { Exportar } from "./Exportar";
import { Filtros } from "./Filtros";
import { Historial } from "./Historial";
import { cifra } from "../../cifras";
import { nadaParaElAlcance, periodoEnPalabras, sujetoDelAlcance } from "./textos";
import { atajoDe, erroresDeCampo, useFiltrosSeguimiento, useSeguimiento } from "./useSeguimiento";

export type Pestana = "historial" | "estadisticas";

const PESTANAS: readonly [Pestana, string, string][] = [
  ["historial", "Historial", "/seguimiento"],
  ["estadisticas", "Estadísticas", "/seguimiento/estadisticas"],
];

/** El equipo cuyas categorías se ofrecen en el filtro: el del alcance (el propio, el de la persona o el elegido). */
function equipoDelAlcance(alcance: Alcance, personas: Persona[], yo: Yo | null): number | null {
  if (alcance.tipo === "equipo") return alcance.id;
  if (alcance.tipo === "persona") return personas.find((p) => p.id === alcance.id)?.equipo_id ?? null;
  return yo?.equipo_id ?? null;
}

/**
 * La pestaña Estadísticas (sus gráficas, tablas y textos) va en su propio archivo, como ECharts:
 * quien solo abre Hoy o el Historial no la descarga.
 */
const Estadisticas = lazy(() => import("./Estadisticas").then((m) => ({ default: m.Estadisticas })));

/** De quién habla la frase de las estadísticas ("Cumpliste…", "El equipo cumplió…", "Ana López cumplió…"). */
function sujetoDeEstadisticas(alcance: Alcance, personas: Persona[]): SujetoEstadisticas {
  if (alcance.tipo === "yo") return { tipo: "yo" };
  if (alcance.tipo === "equipo") return { tipo: "equipo" };
  return { tipo: "persona", nombre: personas.find((p) => p.id === alcance.id)?.nombre ?? null };
}

/**
 * Seguimiento (`/seguimiento` y `/seguimiento/estadisticas`): encabezado con de quién y el
 * periodo, la hoja de filtros (común a las dos pestañas y a las descargas, en la URL), la línea
 * del resultado y las pestañas Historial y Estadísticas unidas a su charola. Usa el ancho del
 * calendario (`.app--seguimiento`, que pone el marco) y el alcance elegido.
 */
export function Seguimiento() {
  const { pathname } = useLocation();
  const pestana: Pestana = pathname.endsWith("/estadisticas") ? "estadisticas" : "historial";
  const { yo } = useSesion();
  const { alcance, personas, esPropio } = useAlcance();
  const llegada = useAvisoDeLlegada(false, null);
  const f = useFiltrosSeguimiento();
  const [anuncioDescarga, setAnuncioDescarga] = useState("");
  // Otros filtros, otra pestaña u otro alcance: el anuncio de la descarga era de la vista anterior
  // y la región viva no lo vuelve a leer junto a la nueva cuenta (como en `Calendario`).
  const claveVista = `${pestana}|${f.consulta}|${JSON.stringify(alcance)}`;
  useEffect(() => {
    setAnuncioDescarga("");
  }, [claveVista]);
  const categorias = useCategoriasEquipo(equipoDelAlcance(alcance, personas, yo));
  const historial = useSeguimiento(buscar, pestana === "historial" ? f.validos : null);
  // Las estadísticas usan solo el periodo y la categoría: cambiar el texto o el estado no las vuelve a pedir.
  const paraEstadisticas = pestana === "estadisticas" && f.validos ? { desde: f.validos.desde, hasta: f.validos.hasta, categoria: f.validos.categoria } : null;
  const estad = useSeguimiento(estadisticas, paraEstadisticas);
  // El periodo inválido se ve en su campo; si no, lo que la API haya marcado (422).
  const errores = { ...erroresDeCampo(historial.error), ...erroresDeCampo(estad.error), ...f.errores };
  const periodo = periodoEnPalabras(f.filtros.desde, f.filtros.hasta, f.hoy);
  const enUltimos30 = atajoDe(f.filtros.desde, f.filtros.hasta, f.hoy) === "ultimos30";

  let cuenta: ReactNode = null;
  if (pestana === "historial" && historial.estado === "cargando") cuenta = "Cargando el historial…";
  else if (pestana === "historial" && historial.estado === "lista" && historial.datos) {
    const total = historial.datos.total;
    cuenta = (
      <>
        <strong>{cifra(total)}</strong> {total === 1 ? "fecha" : "fechas"} de actividad
      </>
    );
  } else if (pestana === "estadisticas" && estad.estado === "cargando") cuenta = "Cargando las estadísticas…";
  else if (pestana === "estadisticas" && estad.estado === "lista" && estad.datos) {
    const { total, hasta, hoy } = estad.datos;
    cuenta = (
      <>
        <strong>{cifra(total.esperadas)}</strong> {total.esperadas === 1 ? "fecha esperada" : "fechas esperadas"}
        {hasta >= hoy ? " hasta hoy" : ""}
      </>
    );
  }

  return (
    <>
      <header className="cal-cabeza seg-cabeza">
        <div className="cal-cabeza__titulo">
          <h1>Seguimiento</h1>
          <p className="cal-cabeza__resumen">
            {sujetoDelAlcance(alcance, personas)}, {periodo}
          </p>
        </div>
      </header>
      {/* Lo que dejó la pantalla de la que se volvió (p. ej. «Actividad eliminada»). */}
      {llegada && <Nota>{llegada}</Nota>}
      <Filtros
        filtros={f.filtros}
        hoy={f.hoy}
        categorias={categorias.lista}
        errores={errores}
        hayFiltros={f.hayFiltros}
        alCambiar={f.cambiar}
        alPonerAtajo={f.ponerAtajo}
        alQuitarFiltros={f.quitarFiltros}
      />
      <div className="seg-barra">
        {/* La única región viva de la pantalla: carga, cuántas fechas hay y, sin verse, las descargas. */}
        <p className="seg-barra__cuenta" role="status">
          {cuenta}
          {anuncioDescarga && <span className="solo-lector"> {anuncioDescarga}</span>}
        </p>
        <Exportar filtros={f.validos} alcance={alcance} anunciar={setAnuncioDescarga} />
      </div>
      <nav className="pestanas seg-pestanas" aria-label="Seguimiento">
        {PESTANAS.map(([clave, nombre, ruta]) => (
          <Link key={clave} className="pestanas__pestana" to={`${ruta}${f.consulta}`} aria-current={clave === pestana ? "page" : undefined}>
            {nombre}
          </Link>
        ))}
      </nav>
      {pestana === "historial" ? (
        <Historial
          resultado={historial}
          filtros={f.filtros}
          categorias={categorias.lista}
          esPropio={esPropio}
          yoId={yo?.id}
          periodo={periodo}
          nada={nadaParaElAlcance(alcance, personas)}
          alVerUltimos30={enUltimos30 ? undefined : () => f.ponerAtajo("ultimos30")}
          alQuitarFiltros={f.quitarFiltros}
        />
      ) : (
        <Suspense fallback={<EstadisticasCargando />}>
          <Estadisticas resultado={estad} filtros={f.filtros} sujeto={sujetoDeEstadisticas(alcance, personas)} nada={nadaParaElAlcance(alcance, personas)} />
        </Suspense>
      )}
    </>
  );
}
