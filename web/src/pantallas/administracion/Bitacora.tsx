import { type ReactNode, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { type EstadoDetalle, useEstadoHaciaDetalle } from "../../componentes/volver";
import { type Cuenta, listarCuentas } from "../../api/administracion";
import type { EntradaBitacora, GrupoBitacora } from "../../api/auditoria";
import { Boton } from "../../componentes/Boton";
import { CampoSeleccion } from "../../componentes/Campo";
import { Fallo, motivoDelFallo, Vacio } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Nota } from "../../componentes/Nota";
import { useAvisoDeLlegada } from "../Hoy";
import { fechaSinAnio, sumarDias } from "../../fechas";
import { CamposPeriodo } from "../seguimiento/Periodo";
import { agruparPorDia, capital, fechaDeDia, periodoEnPalabras } from "../seguimiento/textos";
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
  const personas = useCuentas();
  const cuentas = personas.lista;
  const [hoyMenos29, hoy] = [sumarDias(f.hoy, -29), f.hoy];
  // Un 422 de la API se lleva a su campo (el del periodo ya lo marca la validación local).
  const deApi: Partial<Record<CampoBitacora, string>> =
    carga.estado === "error" && carga.error.estado === 422 && esCampo(carga.error.campo) ? { [carga.error.campo]: carga.error.mensaje } : {};
  const errores = { ...deApi, ...f.errores };
  const llegada = useAvisoDeLlegada(false, null);

  return (
    <>
      <Link className="volver" to="/administracion">
        <Icono nombre="izquierda" />
        Administración
      </Link>
      <div className="hoja">
        <h1 className="separador__pestana">Bitácora</h1>
        <div className="hoja__tarjeta bita">
          {llegada && <Nota>{llegada}</Nota>}
          {/* La única región viva de la pantalla. */}
          <p className="solo-lector" role="status">
            {anuncio}
          </p>
          <Filtros filtros={f.filtros} hoy={f.hoy} personas={personas} errores={errores} alCambiar={f.cambiar} />
          <p className="bita-cuenta">
            {capital(periodoEnPalabras(f.filtros.desde, f.filtros.hasta, f.hoy))}
            {f.filtros.grupo === "cambios" && ", sin sesiones, consultas ni respaldos"}, lo más reciente primero.
          </p>
          {carga.estado === "inactiva" || Object.keys(deApi).length > 0 ? (
            <Vacio plano titulo="Revisa el periodo o los filtros" texto="La bitácora aparece en cuanto el campo marcado sea válido." />
          ) : carga.estado === "error" ? (
            <Fallo plano titulo="No se pudo cargar la bitácora." error={carga.error} alReintentar={() => void recargar()} />
          ) : carga.estado === "cargando" ? (
            <BitacoraCargando />
          ) : carga.entradas.length === 0 ? (
            <SinEntradas
              filtros={f.filtros}
              cuentas={cuentas}
              hayFiltros={f.hayFiltros}
              alQuitar={f.quitarFiltros}
              alVerUltimos30={f.filtros.desde === hoyMenos29 && f.filtros.hasta === hoy ? undefined : () => f.cambiar({ desde: hoyMenos29, hasta: hoy })}
            />
          ) : (
            <div className="bita-entradas">
              {agruparPorDia(carga.entradas, (e) => e.fecha).map(([fecha, entradas]) => (
                <section key={fecha} className="bita-dia" aria-labelledby={`bita-${fecha}`}>
                  <h2 className="bita-dia__cabeza" id={`bita-${fecha}`}>
                    {fechaDeDia(fecha, f.hoy)}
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
                      ocupado={carga.mas === "cargando"}
                      aria-describedby={typeof carga.mas === "object" ? "bita-mas-error" : undefined}
                      onClick={() => void cargarMas()}
                    >
                      {carga.mas !== "cargando" && <Icono nombre="abajo" />}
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

/** Las cuentas para elegir persona (las de Administración, activas o no). */
function useCuentas() {
  const [lista, setLista] = useState<Cuenta[]>([]);
  const [fallo, setFallo] = useState(false);
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let vigente = true;
    setFallo(false);
    listarCuentas().then(
      (cuentas) => vigente && setLista(cuentas),
      () => vigente && setFallo(true),
    );
    return () => {
      vigente = false;
    };
  }, [intento]);
  const reintentar = useCallback(() => setIntento((n) => n + 1), []);
  return { lista, fallo, reintentar };
}

const nombrePersona = (id: number, cuentas: Cuenta[]) => cuentas.find((c) => c.id === id)?.nombre ?? `Cuenta n.º ${id}`;
const nombreGrupo = (g: GrupoBitacora) => GRUPOS.find(([clave]) => clave === g)?.[1] ?? g;

/** Los periodos de un toque: nombre y días, hoy incluido (`null`: desde el día 1 del mes). */
const PERIODOS: readonly [string, number | null][] = [
  ["Hoy", 1],
  ["Últimos 7 días", 7],
  ["Últimos 30 días", 30],
  ["Este mes", null],
];

const desdeDe = (dias: number | null, hoy: string) => (dias === null ? `${hoy.slice(0, 8)}01` : sumarDias(hoy, -(dias - 1)));

interface PropsFiltros {
  filtros: FiltrosBitacora;
  hoy: string;
  personas: ReturnType<typeof useCuentas>;
  errores: Partial<Record<CampoBitacora, string>>;
  alCambiar: ReturnType<typeof useFiltrosBitacora>["cambiar"];
}

/**
 * Periodo, persona y tipo; cada cambio pide de nuevo. En celular van plegados tras "Periodo y
 * filtros", con su resumen (y abiertos si alguno tiene un error).
 */
function Filtros({ filtros, hoy, personas, errores, alCambiar }: PropsFiltros) {
  const [abierta, setAbierta] = useState(false);
  const desplegada = abierta || Object.keys(errores).length > 0;
  const cuentas = personas.lista;
  const persona = filtros.usuario === undefined ? "" : String(filtros.usuario);
  const desconocida = filtros.usuario !== undefined && !cuentas.some((c) => c.id === filtros.usuario);
  const periodo = PERIODOS.find(([, dias]) => filtros.hasta === hoy && filtros.desde === desdeDe(dias, hoy))?.[0];
  const puestos = (filtros.usuario !== undefined ? 1 : 0) + (filtros.grupo !== undefined ? 1 : 0);
  return (
    <form className="filtros filtros--hoja" role="search" aria-label="Filtros de la bitácora" onSubmit={(e) => e.preventDefault()}>
      <div className="filtros__buscar">
        <button className="boton boton--secundario filtros__abrir" type="button" aria-expanded={desplegada} aria-controls="bita-filtros-mas" onClick={() => setAbierta(!desplegada)}>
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
          <strong>{periodo ?? `${fechaSinAnio(filtros.desde)}–${fechaSinAnio(filtros.hasta)}`}</strong>
          {" · "}
          {filtros.usuario === undefined ? "todas las personas" : <strong>{nombrePersona(filtros.usuario, cuentas)}</strong>}
          {" · "}
          {filtros.grupo === undefined ? "todos los tipos" : <strong>{nombreGrupo(filtros.grupo)}</strong>}
        </p>
      </div>
      <div className="filtros__mas" id="bita-filtros-mas" hidden={!desplegada}>
        <fieldset className="filtros__periodo">
          <legend className="campo__etiqueta">Periodo</legend>
          <div className="atajos">
            {PERIODOS.map(([nombre, dias]) => (
              <button key={nombre} className="atajo" type="button" aria-pressed={periodo === nombre} onClick={() => alCambiar({ desde: desdeDe(dias, hoy), hasta: hoy })}>
                {nombre}
              </button>
            ))}
          </div>
          <CamposPeriodo prefijo="bita" desde={filtros.desde} hasta={filtros.hasta} errores={errores} alCambiar={alCambiar} />
        </fieldset>
        <div className="filtros__listas">
          <div>
            <CampoSeleccion
              id="bita-persona"
              etiqueta="Persona"
              value={persona}
              error={errores.usuario}
              ayuda={personas.fallo ? "No se pudieron cargar las personas." : undefined}
              onChange={(e) => alCambiar({ usuario: e.target.value === "" ? null : Number(e.target.value) })}
            >
              <option value="">Todas</option>
              {desconocida && <option value={persona}>{nombrePersona(filtros.usuario as number, cuentas)}</option>}
              {cuentas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </CampoSeleccion>
            {personas.fallo && (
              <Boton variante="texto" onClick={personas.reintentar}>
                <Icono nombre="reintentar" />
                Reintentar
              </Boton>
            )}
          </div>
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

/** Nada en el periodo: lo dice y ofrece quitar persona o tipo, o ver un periodo más largo. */
function SinEntradas({ filtros, cuentas, hayFiltros, alQuitar, alVerUltimos30 }: { filtros: FiltrosBitacora; cuentas: Cuenta[]; hayFiltros: boolean; alQuitar(): void; alVerUltimos30?: () => void }) {
  if (!hayFiltros) {
    return (
      <Vacio
        plano
        titulo="No hay entradas en este periodo"
        texto="Nadie entró ni cambió nada en estas fechas. Prueba con un periodo más largo."
        accion={
          alVerUltimos30 && (
            <Boton variante="secundario" onClick={alVerUltimos30}>
              Ver los últimos 30 días
            </Boton>
          )
        }
      />
    );
  }
  let titulo = "Nada";
  if (filtros.usuario !== undefined) titulo += ` de ${nombrePersona(filtros.usuario, cuentas)}`;
  if (filtros.grupo !== undefined) titulo += ` de tipo «${nombreGrupo(filtros.grupo)}»`;
  return (
    <Vacio
      plano
      titulo={`${titulo} en este periodo`}
      texto="Prueba con otra persona, otro tipo o un periodo más largo."
      accion={
        <Boton variante="secundario" onClick={alQuitar}>
          <Icono nombre="quitar" />
          Quitar filtros
        </Boton>
      }
    />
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
