import { type ReactNode, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { type EstadoDetalle, useEstadoHaciaDetalle } from "../../componentes/volver";
import { type Cuenta, listarCuentas } from "../../api/administracion";
import type { EntradaBitacora, GrupoBitacora } from "../../api/auditoria";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoSeleccion } from "../../componentes/Campo";
import { motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { fechaLarga, fechaValida } from "../../fechas";
import { capital, periodoEnPalabras } from "../seguimiento/textos";
import { type Descripcion, describirEntrada } from "./describirEntrada";
import { type CampoBitacora, type FiltrosBitacora, GRUPOS, useEntradasBitacora, useFiltrosBitacora } from "./useBitacora";

/**
 * Administración › Bitácora (`/administracion/bitacora`, solo administración): quién entró, qué
 * cambió y cuándo. Filtros de periodo (los últimos 7 días por defecto), persona y tipo, en la
 * URL, con el atajo "Solo cambios" (todo menos sesiones, consultas y descargas del respaldo); las entradas por día, de la más reciente a la más antigua, de 50 en 50 con "Cargar más".
 */
export function Bitacora() {
  const f = useFiltrosBitacora();
  const { carga, anuncio, recargar, cargarMas } = useEntradasBitacora(f.validos);
  const cuentas = useCuentas();
  // Un 422 de la API se lleva a su campo (el del periodo ya lo marca la validación local).
  const deApi: Partial<Record<CampoBitacora, string>> =
    carga.estado === "error" && carga.error.estado === 422 && esCampo(carga.error.campo) ? { [carga.error.campo]: carga.error.mensaje } : {};
  const errores = { ...deApi, ...f.errores };

  return (
    <>
      <Link className="volver" to="/administracion">
        <Icono nombre="izquierda" />
        Administración
      </Link>
      <div className="hoja">
        <h1 className="separador__pestana">Bitácora</h1>
        <div className="hoja__tarjeta bita">
          {/* La única región viva de la pantalla. */}
          <p className="solo-lector" role="status">
            {anuncio}
          </p>
          <Filtros filtros={f.filtros} cuentas={cuentas} errores={errores} alCambiar={f.cambiar} />
          <p className="bita-cuenta">
            {capital(periodoEnPalabras(f.filtros.desde, f.filtros.hasta, f.hoy))}
            {f.filtros.grupo === "cambios" && ", sin sesiones, consultas ni respaldos"}, lo más reciente primero.
          </p>
          {carga.estado === "inactiva" || Object.keys(deApi).length > 0 ? (
            <div className="vacio bita-vacio">
              <p className="vacio__titulo">Revisa el periodo o los filtros</p>
              <p className="vacio__texto">La bitácora aparece en cuanto el campo marcado sea válido.</p>
            </div>
          ) : carga.estado === "error" ? (
            <div className="fallo bita-fallo" role="alert">
              <p className="fallo__titulo">
                <Icono nombre="alerta" />
                No se pudo cargar la bitácora
              </p>
              <p className="fallo__texto">{motivoDelFallo(carga.error)}</p>
              <Boton onClick={() => void recargar()}>
                <Icono nombre="reintentar" />
                Reintentar
              </Boton>
            </div>
          ) : carga.estado === "cargando" ? (
            <BitacoraCargando />
          ) : carga.entradas.length === 0 ? (
            <Vacio filtros={f.filtros} cuentas={cuentas} hayFiltros={f.hayFiltros} alQuitar={f.quitarFiltros} />
          ) : (
            <div className="bita-entradas">
              {porDia(carga.entradas).map(([fecha, entradas]) => (
                <section key={fecha} className="bita-dia" aria-labelledby={`bita-${fecha}`}>
                  <h2 className="bita-dia__cabeza" id={`bita-${fecha}`}>
                    {fechaLarga(fecha)}
                    {fecha === f.hoy && " · Hoy"}
                  </h2>
                  <ul className="bita-lista">
                    {entradas.map((e) => (
                      <Entrada key={e.id} entrada={e} />
                    ))}
                  </ul>
                </section>
              ))}
              <div className="bita-mas">
                {carga.siguiente !== null ? (
                  <>
                    <p>Se ven {carga.entradas.length} entradas. Hay más en este periodo.</p>
                    <Boton
                      variante="secundario"
                      aria-busy={carga.mas === "cargando" || undefined}
                      aria-disabled={carga.mas === "cargando" || undefined}
                      aria-describedby={typeof carga.mas === "object" ? "bita-mas-error" : undefined}
                      onClick={() => void cargarMas()}
                    >
                      {carga.mas === "cargando" ? <span className="boton__giro" aria-hidden="true" /> : <Icono nombre="abajo" />}
                      Cargar más
                    </Boton>
                    {typeof carga.mas === "object" && (
                      <p className="campo__error" id="bita-mas-error" role="alert">
                        <Icono nombre="alerta" chico />
                        No se pudieron cargar más entradas. {motivoDelFallo(carga.mas)}
                      </p>
                    )}
                  </>
                ) : (
                  <p>{carga.entradas.length === 1 ? "Es la única entrada del periodo." : `Se ven las ${carga.entradas.length} entradas del periodo.`}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

const CAMPOS: readonly CampoBitacora[] = ["desde", "hasta", "usuario", "grupo"];
const esCampo = (campo: string | undefined): campo is CampoBitacora => CAMPOS.includes(campo as CampoBitacora);

/** Las cuentas para elegir persona (las de Administración, activas o no). Si fallan, solo "Todas". */
function useCuentas(): Cuenta[] {
  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  useEffect(() => {
    let vigente = true;
    listarCuentas().then(
      (lista) => vigente && setCuentas(lista),
      () => undefined,
    );
    return () => {
      vigente = false;
    };
  }, []);
  return cuentas;
}

const nombrePersona = (id: number, cuentas: Cuenta[]) => cuentas.find((c) => c.id === id)?.nombre ?? `Cuenta n.º ${id}`;
const nombreGrupo = (g: GrupoBitacora) => GRUPOS.find(([clave]) => clave === g)?.[1] ?? g;

interface PropsFiltros {
  filtros: FiltrosBitacora;
  cuentas: Cuenta[];
  errores: Partial<Record<CampoBitacora, string>>;
  alCambiar: ReturnType<typeof useFiltrosBitacora>["cambiar"];
}

/** Periodo, persona y tipo; cada cambio pide de nuevo. */
function Filtros({ filtros, cuentas, errores, alCambiar }: PropsFiltros) {
  const persona = filtros.usuario === undefined ? "" : String(filtros.usuario);
  const desconocida = filtros.usuario !== undefined && !cuentas.some((c) => c.id === filtros.usuario);
  return (
    <form className="filtros filtros--hoja" role="search" aria-label="Filtros de la bitácora" onSubmit={(e) => e.preventDefault()}>
      <div className="filtros__fechas">
        <Campo id="bita-desde" etiqueta="Desde" type="date" value={filtros.desde} error={errores.desde} onChange={(e) => fechaValida(e.target.value) && alCambiar({ desde: e.target.value })} />
        <Campo id="bita-hasta" etiqueta="Hasta" type="date" value={filtros.hasta} error={errores.hasta} onChange={(e) => fechaValida(e.target.value) && alCambiar({ hasta: e.target.value })} />
      </div>
      <div className="filtros__listas">
        <CampoSeleccion id="bita-persona" etiqueta="Persona" value={persona} error={errores.usuario} onChange={(e) => alCambiar({ usuario: e.target.value === "" ? null : Number(e.target.value) })}>
          <option value="">Todas</option>
          {desconocida && <option value={persona}>{nombrePersona(filtros.usuario as number, cuentas)}</option>}
          {cuentas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </CampoSeleccion>
        <CampoSeleccion
          id="bita-tipo"
          etiqueta="Tipo"
          value={filtros.grupo ?? ""}
          error={errores.grupo}
          onChange={(e) => alCambiar({ grupo: e.target.value === "" ? null : (e.target.value as GrupoBitacora) })}
        >
          <option value="">Todos</option>
          {GRUPOS.map(([clave, nombre]) => (
            <option key={clave} value={clave}>
              {nombre}
            </option>
          ))}
        </CampoSeleccion>
      </div>
      {/* El mismo filtro que «Todos los cambios» en Tipo: un solo parámetro de la URL. */}
      <div className="bita-atajo">
        <button
          className="atajo"
          type="button"
          aria-pressed={filtros.grupo === "cambios"}
          aria-describedby="bita-atajo-ayuda"
          onClick={() => alCambiar({ grupo: filtros.grupo === "cambios" ? null : "cambios" })}
        >
          {filtros.grupo === "cambios" && <Icono nombre="check" chico />}
          Solo cambios
        </button>
        <span className="bita-atajo__ayuda" id="bita-atajo-ayuda">
          Todo menos sesiones, consultas y respaldos
        </span>
      </div>
    </form>
  );
}

/** Las entradas por fecha local, en el orden en que llegan (de la más reciente a la más antigua). */
function porDia(entradas: EntradaBitacora[]): [string, EntradaBitacora[]][] {
  const dias: [string, EntradaBitacora[]][] = [];
  for (const e of entradas) {
    const ultimo = dias[dias.length - 1];
    if (ultimo && ultimo[0] === e.fecha) ultimo[1].push(e);
    else dias.push([e.fecha, [e]]);
  }
  return dias;
}

/** Una entrada: hora al margen, icono de su tipo y la frase (quien actúa en negrita). */
function Entrada({ entrada }: { entrada: EntradaBitacora }) {
  const haciaDetalle = useEstadoHaciaDetalle();
  const d = describirEntrada(entrada);
  return (
    <li className={d.atencion ? "entrada entrada--atencion" : "entrada"}>
      <time className="entrada__hora" dateTime={entrada.creado_en}>
        {entrada.hora}
      </time>
      <Icono nombre={d.icono} />
      <p className="entrada__frase">
        {frase(d, haciaDetalle)}
        {d.nota && (
          <span className="entrada__detalle">
            {d.nota.texto}
            {d.nota.dato && (
              <>
                {" "}
                <span className="registro">{d.nota.dato}</span>
              </>
            )}
          </span>
        )}
      </p>
    </li>
  );
}

/** "n.º 5" no se parte al final de un renglón: el número va pegado a su abreviatura. */
const pegado = (texto: string) => texto.replaceAll("n.º ", "n.º\u00a0");

/** La frase con sus marcas: quien en negrita, las fechas tecleadas y el título de la actividad con su enlace. */
function frase(d: Descripcion, haciaDetalle: EstadoDetalle | undefined): ReactNode[] {
  const texto = pegado(d.frase);
  const marcas = d.marcas.map((m) => ({ ...m, texto: pegado(m.texto) }));
  const { enlace } = d;
  const partes: ReactNode[] = [];
  let desde = 0;
  marcas.forEach((m, i) => {
    // El título va entre « »: se busca con su comilla para no confundirlo con una palabra anterior.
    const pos = m.forma === "enlace" ? texto.indexOf(`«${m.texto}`, desde) + 1 : texto.indexOf(m.texto, desde);
    if (pos <= 0 && m.forma === "enlace") return;
    if (pos === -1) return;
    if (pos > desde) partes.push(texto.slice(desde, pos));
    if (m.forma === "quien") partes.push(<strong key={i}>{m.texto}</strong>);
    else if (m.forma === "fecha") partes.push(<span key={i} className="registro">{m.texto}</span>);
    else if (enlace) partes.push(<Link key={i} to={enlace} state={enlace.startsWith("/actividad/") ? haciaDetalle : undefined}>{m.texto}</Link>);
    else partes.push(m.texto);
    desde = pos + m.texto.length;
  });
  if (desde < texto.length) partes.push(texto.slice(desde));
  return partes;
}

/** Nada en el periodo: lo dice y, si hay persona o tipo puestos, ofrece quitarlos. */
function Vacio({ filtros, cuentas, hayFiltros, alQuitar }: { filtros: FiltrosBitacora; cuentas: Cuenta[]; hayFiltros: boolean; alQuitar(): void }) {
  if (!hayFiltros) {
    return (
      <div className="vacio bita-vacio">
        <p className="vacio__titulo">No hay entradas en este periodo</p>
        <p className="vacio__texto">Nadie entró ni cambió nada en estas fechas. Prueba con un periodo más largo.</p>
      </div>
    );
  }
  let titulo = "Nada";
  if (filtros.usuario !== undefined) titulo += ` de ${nombrePersona(filtros.usuario, cuentas)}`;
  if (filtros.grupo !== undefined) titulo += ` de tipo «${nombreGrupo(filtros.grupo)}»`;
  return (
    <div className="vacio bita-vacio">
      <p className="vacio__titulo">{titulo} en este periodo</p>
      <p className="vacio__texto">Prueba con otra persona, otro tipo o un periodo más largo.</p>
      <Boton variante="secundario" onClick={alQuitar}>
        <Icono nombre="quitar" />
        Quitar filtros
      </Boton>
    </div>
  );
}

/** Esqueleto de la lista mientras carga (sin pulso si se pide movimiento reducido). */
function BitacoraCargando() {
  const renglon = (
    <div className="esqueleto__renglon">
      <span className="esqueleto__barra esqueleto__barra--registro" />
      <span className="esqueleto__glifo" />
      <span className="esqueleto__barra esqueleto__barra--titulo" />
    </div>
  );
  return (
    <div className="esqueleto esqueleto--hist bita-esqueleto" aria-hidden="true">
      <span className="esqueleto__barra esqueleto__barra--fecha" />
      {renglon}
      {renglon}
      {renglon}
    </div>
  );
}
