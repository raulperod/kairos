import { type FormEvent, useEffect, useRef, useState } from "react";
import type { CategoriaItem } from "../../api/actividades";
import type { EstadoFiltro, FiltrosSeguimiento } from "../../api/seguimiento";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoSeleccion } from "../../componentes/Campo";
import { Icono } from "../../componentes/Icono";
import { fechaSinAnio, fechaValida } from "../../fechas";
import { ESTADOS, nombreEstado } from "./textos";
import { type Atajo, ATAJOS, atajoDe, type CambioFiltros, type CampoFiltro, TEXTO_MAXIMO } from "./useSeguimiento";

/** El texto se manda al dejar de escribir este tiempo (o con Enter). */
export const ESPERA_TEXTO_MS = 300;

interface Props {
  filtros: FiltrosSeguimiento;
  /** Fecha de hoy (para saber qué atajo es el periodo). */
  hoy: string;
  /** Las categorías del equipo del alcance. */
  categorias: CategoriaItem[];
  /** El error de cada campo (periodo inválido, o un 422 de la API). */
  errores: Partial<Record<CampoFiltro, string>>;
  /** Hay texto, categoría o estado puestos. */
  hayFiltros: boolean;
  alCambiar(cambio: CambioFiltros): void;
  alPonerAtajo(atajo: Atajo): void;
  alQuitarFiltros(): void;
}

/**
 * La hoja de filtros de Seguimiento, común a Historial y Estadísticas. "Buscar" siempre a la
 * vista; en celular, periodo, categoría y estado se pliegan tras "Periodo y filtros" (con
 * cuántos hay puestos) y debajo queda el resumen en texto; en escritorio todo está a la vista.
 * Si un campo plegado tiene error, la hoja se abre sola para que se vea.
 */
export function Filtros({ filtros, hoy, categorias, errores, hayFiltros, alCambiar, alPonerAtajo, alQuitarFiltros }: Props) {
  const [abierta, setAbierta] = useState(false);
  const conErrorPlegado = Boolean(errores.desde || errores.hasta || errores.categoria || errores.estado);
  const desplegada = abierta || conErrorPlegado;
  const atajo = atajoDe(filtros.desde, filtros.hasta, hoy);
  const puestos = (filtros.categoria !== undefined ? 1 : 0) + (filtros.estado !== undefined ? 1 : 0);
  const categoriaElegida = filtros.categoria === undefined ? "" : String(filtros.categoria);
  const desconocida = typeof filtros.categoria === "number" && !categorias.some((c) => c.id === filtros.categoria);

  return (
    <form className="filtros" role="search" aria-label="Filtros de seguimiento" onSubmit={(e) => e.preventDefault()}>
      <div className="filtros__buscar">
        <CampoBuscar texto={filtros.texto ?? ""} error={errores.texto} alCambiar={(texto) => alCambiar({ texto: texto.trim() === "" ? null : texto })} />
        <button className="boton boton--secundario filtros__abrir" type="button" aria-expanded={desplegada} aria-controls="seg-filtros-mas" onClick={() => setAbierta(!desplegada)}>
          <Icono nombre="filtros" />
          Periodo y filtros
          {puestos > 0 && (
            <span className="filtros__cuantos">
              <span className="solo-lector">, puestos: </span>
              {puestos}
            </span>
          )}
          <Icono nombre="abajo" clase="icono--chevron" />
        </button>
        <p className="filtros__resumen">
          <strong>{atajo ? ATAJOS.find(([a]) => a === atajo)?.[1] : periodoCorto(filtros.desde, filtros.hasta)}</strong>
          {" · "}
          {filtros.categoria === undefined ? "todas las categorías" : <strong>{nombreCategoria(filtros.categoria, categorias)}</strong>}
          {" · "}
          {filtros.estado === undefined ? "todos los estados" : <strong>{nombreEstado(filtros.estado)}</strong>}
        </p>
      </div>
      <div className="filtros__mas" id="seg-filtros-mas" hidden={!desplegada}>
        <fieldset className="filtros__periodo">
          <legend className="campo__etiqueta">Periodo</legend>
          <div className="atajos">
            {ATAJOS.map(([clave, nombre]) => (
              <button key={clave} className="atajo" type="button" aria-pressed={atajo === clave} onClick={() => alPonerAtajo(clave)}>
                {nombre}
              </button>
            ))}
          </div>
          <div className="filtros__fechas">
            <Campo id="seg-desde" etiqueta="Desde" type="date" value={filtros.desde} error={errores.desde} onChange={(e) => fechaValida(e.target.value) && alCambiar({ desde: e.target.value })} />
            <Campo id="seg-hasta" etiqueta="Hasta" type="date" value={filtros.hasta} error={errores.hasta} onChange={(e) => fechaValida(e.target.value) && alCambiar({ hasta: e.target.value })} />
          </div>
        </fieldset>
        <div className="filtros__listas">
          <CampoSeleccion
            id="seg-categoria"
            etiqueta="Categoría"
            value={categoriaElegida}
            error={errores.categoria}
            onChange={(e) => {
              const valor = e.target.value;
              alCambiar({ categoria: valor === "" ? null : valor === "ninguna" ? "ninguna" : Number(valor) });
            }}
          >
            <option value="">Todas</option>
            {desconocida && <option value={categoriaElegida}>{nombreCategoria(filtros.categoria as number, categorias)}</option>}
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
            <option value="ninguna">Sin categoría</option>
          </CampoSeleccion>
          <CampoSeleccion
            id="seg-estado"
            etiqueta="Estado"
            value={filtros.estado ?? ""}
            error={errores.estado}
            onChange={(e) => alCambiar({ estado: e.target.value === "" ? null : (e.target.value as EstadoFiltro) })}
          >
            <option value="">Todos</option>
            {ESTADOS.map(([clave, nombre]) => (
              <option key={clave} value={clave}>
                {nombre}
              </option>
            ))}
          </CampoSeleccion>
        </div>
        {hayFiltros && (
          <div className="filtros__pie">
            <Boton variante="texto" onClick={alQuitarFiltros}>
              <Icono nombre="quitar" />
              Quitar filtros
            </Boton>
          </div>
        )}
      </div>
    </form>
  );
}

/**
 * "Buscar", con la lupa dentro. Lo escrito se manda al dejar de escribir 300 ms o con Enter; si
 * el texto de la URL cambia por otro lado (p. ej. "Quitar filtros"), el campo lo toma.
 */
function CampoBuscar({ texto, error, alCambiar }: { texto: string; error?: string; alCambiar(texto: string): void }) {
  const [borrador, setBorrador] = useState(texto);
  const [recibido, setRecibido] = useState(texto);
  if (texto !== recibido) {
    setRecibido(texto);
    setBorrador(texto);
  }
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alCambiarRef = useRef(alCambiar);
  alCambiarRef.current = alCambiar;

  useEffect(() => {
    if (borrador === recibido) return;
    espera.current = setTimeout(() => alCambiarRef.current(borrador), ESPERA_TEXTO_MS);
    return () => clearTimeout(espera.current);
  }, [borrador, recibido]);

  const mandarYa = (e: FormEvent) => {
    e.preventDefault();
    clearTimeout(espera.current);
    if (borrador !== recibido) alCambiar(borrador);
  };

  const idError = error ? "seg-texto-error" : undefined;
  return (
    <div className="campo">
      <label className="campo__etiqueta" htmlFor="seg-texto">
        Buscar
      </label>
      <span className="campo__buscar">
        <Icono nombre="buscar" />
        <input
          className="campo__control"
          id="seg-texto"
          type="search"
          maxLength={TEXTO_MAXIMO}
          placeholder="Título, descripción, comentario o motivo"
          value={borrador}
          aria-invalid={error ? true : undefined}
          aria-describedby={["seg-texto-ayuda", idError].filter(Boolean).join(" ")}
          onChange={(e) => setBorrador(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && mandarYa(e)}
        />
      </span>
      <span className="solo-lector" id="seg-texto-ayuda">
        Busca sin distinguir mayúsculas ni acentos, hasta {TEXTO_MAXIMO} caracteres.
      </span>
      {error && (
        <p className="campo__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          {error}
        </p>
      )}
    </div>
  );
}

/** El nombre de la categoría del filtro (la de otro equipo o ya borrada: "Categoría n.º 12"). */
function nombreCategoria(categoria: number | "ninguna", categorias: CategoriaItem[]): string {
  if (categoria === "ninguna") return "Sin categoría";
  return categorias.find((c) => c.id === categoria)?.nombre ?? `Categoría n.º ${categoria}`;
}

/** Un periodo que no es atajo, corto: "2–8 feb", "19 oct–17 nov". */
function periodoCorto(desde: string, hasta: string): string {
  if (desde === hasta) return fechaSinAnio(desde);
  const [diaD, mesD] = fechaSinAnio(desde).split(" ");
  const finAnio = desde.slice(0, 4) !== hasta.slice(0, 4);
  if (!finAnio && desde.slice(0, 7) === hasta.slice(0, 7)) return `${diaD}–${fechaSinAnio(hasta)}`;
  return finAnio ? `${diaD} ${mesD} ${desde.slice(0, 4)}–${fechaSinAnio(hasta)} ${hasta.slice(0, 4)}` : `${diaD} ${mesD}–${fechaSinAnio(hasta)}`;
}
