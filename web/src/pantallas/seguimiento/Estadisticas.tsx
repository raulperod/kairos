import { Fragment, type ReactNode, useMemo } from "react";
import { Link } from "react-router-dom";
import { useEstadoHaciaDetalle } from "../../componentes/volver";
import type { Estadisticas as DatosEstadisticas, FiltrosSeguimiento, GrupoEstadisticas, GrupoPersona, Racha, Resumen, Tramo } from "../../api/seguimiento";
import { Fallo, Vacio } from "../../componentes/EstadoVista";
import { Nota } from "../../componentes/Nota";
import { fechaLarga, fechaSinAnio } from "../../fechas";
import { EstadisticasCargando } from "./EstadisticasCargando";
import { Grafica, useCifrasVisibles, useColoresTema } from "./Grafica";
import { COMO_SUPLENTE, contaba, enCurso, etiquetaTramo, opcionesATiempo, opcionesPorCategoria, opcionesPorPersona, opcionesPorTramo, porcentajeTexto, renglonesPorPersona, type TipoTramo } from "./opcionesGraficas";
import { cifra } from "../../cifras";
import { capital, nombreEstado, periodoEnPalabras } from "./textos";
import { consultaDe, type ResultadoSeguimiento } from "./useSeguimiento";

/** De quién se habla en la frase: tú, el equipo o una persona (por su nombre). */
export type SujetoEstadisticas = { tipo: "yo" } | { tipo: "equipo" } | { tipo: "persona"; nombre: string | null };

interface Props {
  resultado: ResultadoSeguimiento<DatosEstadisticas>;
  /** Los filtros de la URL: el texto y el estado no cambian las estadísticas (se avisa). */
  filtros: FiltrosSeguimiento;
  sujeto: SujetoEstadisticas;
  /** "no te tocó nada", "al equipo no le tocó nada"…, para el periodo sin datos. */
  nada: string;
}

/**
 * La pestaña Estadísticas (dentro de la charola): el resumen en una frase y la cinta "A tiempo
 * contra tarde"; debajo, renglones de cumplimiento por semana, por mes, por persona (solo con
 * alcance de equipo) y por categoría, cada uno con su tabla de cifras; y las rachas de las
 * actividades diarias. O su carga, fallo o el periodo inválido.
 */
export function Estadisticas({ resultado, filtros, sujeto, nada }: Props) {
  const { estado, datos, error, recargar } = resultado;
  if (estado === "inactiva" || (estado === "error" && error?.estado === 422)) {
    return (
      <Charola>
        <Vacio plano titulo="Revisa el periodo o los filtros" texto="Las estadísticas aparecen en cuanto el campo marcado sea válido." />
      </Charola>
    );
  }
  if (estado === "error" && error) {
    return <Fallo titulo="No se pudieron cargar las estadísticas." error={error} alReintentar={recargar} />;
  }
  if (estado !== "lista" || !datos) return <EstadisticasCargando />;
  return <Contenido datos={datos} filtros={filtros} sujeto={sujeto} nada={nada} />;
}

function Charola({ children }: { children: ReactNode }) {
  return (
    <div className="cal-charola seg-charola" data-testid="seg-charola">
      {children}
    </div>
  );
}

function Contenido({ datos, filtros, sujeto, nada }: { datos: DatosEstadisticas; filtros: FiltrosSeguimiento; sujeto: SujetoEstadisticas; nada: string }) {
  const colores = useColoresTema();
  const { hoy, total } = datos;
  const opciones = useMemo(
    () => ({
      cinta: opcionesATiempo(total, colores),
      semana: opcionesPorTramo(datos.por_semana, colores, { tipo: "semana", hoy }),
      mes: opcionesPorTramo(datos.por_mes, colores, { tipo: "mes", hoy }),
      persona: opcionesPorPersona(datos.por_persona, colores),
      categoria: opcionesPorCategoria(datos.por_categoria, colores),
    }),
    [datos, total, hoy, colores],
  );
  const rango = `del ${fechaSinAnio(datos.desde)} al ${fechaSinAnio(datos.hasta)}`;
  const semanaEnCurso = datos.por_semana.some((t) => enCurso(t, hoy));

  return (
    <Charola>
      <AvisoFiltros filtros={filtros} />
      <div className="estad">
        <section className="estad__bloque estad__cabeza" aria-labelledby="estad-resumen">
          <div>
            <h2 className="solo-lector" id="estad-resumen">
              Resumen
            </h2>
            <Frase total={total} sujeto={sujeto} nada={nada} />
            <p className="resumen-seg__nota">
              <NotaPeriodo datos={datos} filtros={filtros} />
            </p>
          </div>
          {total.completadas > 0 && (
            <Grafica
              titulo="A tiempo contra tarde"
              opciones={opciones.cinta}
              pie={<PieCinta total={total} />}
              tabla={<TablaCinta total={total} rango={rango} />}
            />
          )}
        </section>

        <div className="estad__rejilla">
          <Grafica
            titulo="Por semana"
            opciones={opciones.semana}
            renglones={datos.por_semana.length}
            clave={<Clave />}
            pie={semanaEnCurso ? <p className="grafica__nota">La semana en curso cuenta lo de hoy aunque todavía esté a tiempo.</p> : undefined}
            tabla={<TablaTramos tramos={datos.por_semana} tipo="semana" hoy={hoy} titulo={`Cumplimiento por semana, ${rango}`} total={total} />}
          />
          <div className="grafica estad__pila">
            {datos.por_mes.length > 0 && (
              <Grafica
                titulo="Por mes"
                opciones={opciones.mes}
                renglones={datos.por_mes.length}
                tabla={<TablaTramos tramos={datos.por_mes} tipo="mes" hoy={hoy} titulo={`Cumplimiento por mes, ${rango}`} />}
              />
            )}
            <Rachas rachas={datos.rachas} />
          </div>
          {sujeto.tipo === "equipo" && datos.por_persona.length > 0 && (
            <Grafica
              titulo="Por persona"
              opciones={opciones.persona}
              renglones={renglonesPorPersona(datos.por_persona)}
              nombres
              tabla={<TablaGrupos grupos={datos.por_persona} encabezado="Persona" titulo={`Cumplimiento por persona, ${rango}`} />}
            />
          )}
          {datos.por_categoria.length > 0 && (
            <Grafica
              titulo="Por categoría"
              opciones={opciones.categoria}
              renglones={datos.por_categoria.length}
              nombres
              tabla={<TablaGrupos grupos={datos.por_categoria} encabezado="Categoría" titulo={`Cumplimiento por categoría, ${rango}`} haciaSinResolver={(id) => aSinResolver(filtros, id ?? "ninguna")} />}
            />
          )}
        </div>
      </div>
    </Charola>
  );
}

/** El texto y el estado de los filtros no cambian las estadísticas: se dice, sin alarmar. */
function AvisoFiltros({ filtros }: { filtros: FiltrosSeguimiento }) {
  const partes: string[] = [];
  if (filtros.texto !== undefined && filtros.texto.trim() !== "") partes.push(`el texto («${filtros.texto}»)`);
  if (filtros.estado !== undefined) partes.push(`el estado («${nombreEstado(filtros.estado)}»)`);
  if (partes.length === 0) return null;
  const verbo = partes.length === 1 ? "filtra" : "filtran";
  return (
    <div className="nota--estad">
      <Nota>
        Las estadísticas usan el periodo, de quién y la categoría. {capital(partes.join(" y "))} solo {verbo} el historial y los reportes.
      </Nota>
    </div>
  );
}

/** "El equipo cumplió el 89 %: completó 429 de 481 fechas, 36 de ellas tarde." (sin datos, nunca 0 %). */
function Frase({ total, sujeto, nada }: { total: Resumen; sujeto: SujetoEstadisticas; nada: string }) {
  if (total.porcentaje === null) {
    const texto = total.esperadas > 0 ? "todo lo de este periodo se omitió." : `en este periodo ${nada} todavía.`;
    return <p className="resumen-seg">Sin datos: {texto}</p>;
  }
  const yo = sujeto.tipo === "yo";
  const quien = sujeto.tipo === "equipo" ? "El equipo" : sujeto.tipo === "persona" ? (sujeto.nombre ?? "Esta persona") : null;
  const cuenta = contaba(total);
  const tarde = total.tarde === 0 ? ", ninguna tarde" : `, ${cifra(total.tarde)} de ellas tarde`;
  return (
    <p className="resumen-seg">
      {yo ? "Cumpliste" : `${quien} cumplió`} el <strong>{porcentajeTexto(total.porcentaje)}</strong>: {yo ? "completaste" : "completó"}{" "}
      <strong>
        {cifra(total.completadas)} de {cifra(cuenta)}
      </strong>{" "}
      {cuenta === 1 ? "fecha" : "fechas"}
      {tarde}.
    </p>
  );
}

/** "Del lunes 19 de octubre a hoy. 52 siguen sin resolver; 23 se omitieron y no cuentan." */
function NotaPeriodo({ datos, filtros }: { datos: DatosEstadisticas; filtros: FiltrosSeguimiento }) {
  const { desde, hasta, hoy, total } = datos;
  let periodo: string;
  if (desde <= hoy && hoy <= hasta) {
    const larga = fechaLarga(desde);
    periodo = desde === hoy ? "Hoy." : `Del ${larga[0].toLowerCase()}${larga.slice(1)} a hoy.`;
  } else if (hoy < desde) {
    periodo = `${capital(periodoEnPalabras(desde, hasta, hoy))}: lo que viene no cuenta hasta su fecha.`;
  } else {
    periodo = `${capital(periodoEnPalabras(desde, hasta, hoy))}.`;
  }
  const partes: ReactNode[] = [];
  if (total.sin_resolver > 0) {
    partes.push(
      <span key="sin">
        <span className="registro">{cifra(total.sin_resolver)}</span> {total.sin_resolver === 1 ? "sigue" : "siguen"} sin resolver
      </span>,
    );
  }
  if (total.omitidas > 0) {
    const uno = total.omitidas === 1;
    partes.push(
      <span key="omi">
        <span className="registro">{cifra(total.omitidas)}</span> {uno ? "se omitió y no cuenta" : "se omitieron y no cuentan"}
      </span>,
    );
  }
  return (
    <>
      {periodo}
      {partes.length > 0 && (
        <>
          {" "}
          {partes.length === 2 ? (
            <>
              {partes[0]}; {partes[1]}
            </>
          ) : (
            partes[0]
          )}
          .
        </>
      )}
      {total.sin_resolver > 0 && (
        <>
          {" "}
          <Link to={aSinResolver(filtros, filtros.categoria)}>Ver las «Sin resolver» en el historial</Link>
        </>
      )}
    </>
  );
}

/**
 * El historial con el mismo periodo, la categoría y el estado «Sin resolver». El texto no pasa: las
 * estadísticas no lo usan.
 */
function aSinResolver({ desde, hasta }: FiltrosSeguimiento, categoria: FiltrosSeguimiento["categoria"]): string {
  return `/seguimiento?${consultaDe({ desde, hasta, categoria, estado: "sin_resolver" })}`;
}

/** Las tres formas de las series con su palabra (la gráfica no se lee solo con color). */
function Clave() {
  return (
    <ul className="grafica__clave" aria-hidden="true">
      <li>
        <span className="muestra-serie muestra-serie--a-tiempo" />A tiempo
      </li>
      <li>
        <span className="muestra-serie muestra-serie--tarde" />
        Tarde
      </li>
      <li>
        <span className="muestra-serie muestra-serie--sin" />
        Sin resolver
      </li>
    </ul>
  );
}

/** Al pie de la cinta: cada parte con su muestra, su cifra y su porcentaje de lo completado. */
function PieCinta({ total }: { total: Resumen }) {
  return (
    <ul className="cinta__pie" aria-hidden="true">
      <li>
        <span className="muestra-serie muestra-serie--a-tiempo" />A tiempo{" "}
        <strong>
          {cifra(total.a_tiempo)} · {porcentajeTexto(total.a_tiempo / total.completadas)}
        </strong>
      </li>
      <li>
        <span className="muestra-serie muestra-serie--tarde" />
        Tarde{" "}
        <strong>
          {cifra(total.tarde)} · {porcentajeTexto(total.tarde / total.completadas)}
        </strong>
      </li>
    </ul>
  );
}

function TablaCinta({ total, rango }: { total: Resumen; rango: string }) {
  return (
    <table className="tabla-cifras">
      <caption className="solo-lector">Completadas a tiempo y tarde, {rango}</caption>
      <thead>
        <tr>
          <th scope="col">Completadas</th>
          <th scope="col">Fechas</th>
          <th scope="col">Parte</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">A tiempo</th>
          <td>{cifra(total.a_tiempo)}</td>
          <td>{porcentajeTexto(total.a_tiempo / total.completadas)}</td>
        </tr>
        <tr>
          <th scope="row">Tarde</th>
          <td>{cifra(total.tarde)}</td>
          <td>{porcentajeTexto(total.tarde / total.completadas)}</td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td>{cifra(total.completadas)}</td>
          <td>{porcentajeTexto(1)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Las seis columnas de cifras de un renglón de cumplimiento. */
function Cifras({ r, sinResolver }: { r: Resumen; sinResolver?: ReactNode }) {
  return (
    <>
      <td>{cifra(r.esperadas)}</td>
      <td>{cifra(r.omitidas)}</td>
      <td>{cifra(r.a_tiempo)}</td>
      <td>{cifra(r.tarde)}</td>
      <td>{sinResolver ?? cifra(r.sin_resolver)}</td>
      <td>{porcentajeTexto(r.porcentaje)}</td>
    </>
  );
}

function Encabezado({ primera }: { primera: string }) {
  return (
    <thead>
      <tr>
        <th scope="col">{primera}</th>
        <th scope="col">Esperadas</th>
        <th scope="col">Omitidas</th>
        <th scope="col">A tiempo</th>
        <th scope="col">Tarde</th>
        <th scope="col">Sin resolver</th>
        <th scope="col">Cumpli&shy;miento</th>
      </tr>
    </thead>
  );
}

function TablaTramos({ tramos, tipo, hoy, titulo, total }: { tramos: Tramo[]; tipo: TipoTramo; hoy: string; titulo: string; total?: Resumen }) {
  return (
    <table className="tabla-cifras">
      <caption className="solo-lector">{titulo}</caption>
      <Encabezado primera={tipo === "semana" ? "Semana" : "Mes"} />
      <tbody>
        {tramos.map((t) => (
          <tr key={t.desde}>
            <th scope="row">{etiquetaTramo(t, tipo, hoy)}</th>
            <Cifras r={t.resumen} />
          </tr>
        ))}
      </tbody>
      {total && (
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <Cifras r={total} />
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/**
 * Cumplimiento por persona o por categoría. Debajo de una persona que cubrió a alguien, su línea
 * "como suplente" (el lector oye también de quién es).
 */
function TablaGrupos({ grupos, encabezado, titulo, haciaSinResolver }: { grupos: (GrupoEstadisticas | GrupoPersona)[]; encabezado: string; titulo: string; haciaSinResolver?: (id: number | null) => string }) {
  return (
    <table className="tabla-cifras tabla-cifras--nombres">
      <caption className="solo-lector">{titulo}</caption>
      <Encabezado primera={encabezado} />
      <tbody>
        {grupos.map((g) => (
          <Fragment key={g.id ?? "ninguna"}>
            <tr>
              <th scope="row">{g.nombre}</th>
              <Cifras
                r={g.resumen}
                sinResolver={haciaSinResolver && g.resumen.sin_resolver > 0 ? <EnlaceCifra a={haciaSinResolver(g.id)} cuantas={g.resumen.sin_resolver} de={g.nombre} /> : undefined}
              />
            </tr>
            {"como_suplente" in g && g.como_suplente && (
              <tr className="tabla-cifras__suplente">
                <th scope="row">
                  <span className="solo-lector">{g.nombre},</span> {COMO_SUPLENTE}
                </th>
                <Cifras r={g.como_suplente} />
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

/** Una cifra de la tabla que lleva al historial. Con la tabla oculta no entra al orden del teclado. */
function EnlaceCifra({ a, cuantas, de }: { a: string; cuantas: number; de: string }) {
  const visible = useCifrasVisibles();
  return (
    <Link to={a} tabIndex={visible ? undefined : -1}>
      {cifra(cuantas)}
      <span className="solo-lector"> sin resolver de {de}: ver en el historial</span>
    </Link>
  );
}

/** Rachas: un libro de renglones (título, responsable y días); la que llegó al tope, "más de un año". */
function Rachas({ rachas }: { rachas: Racha[] }) {
  const haciaDetalle = useEstadoHaciaDetalle();
  return (
    <section className="grafica rachas" aria-labelledby="estad-rachas">
      <div className="grafica__cabeza">
        <h3 className="grafica__titulo" id="estad-rachas">
          Rachas de actividades diarias
        </h3>
      </div>
      <p className="grafica__nota">Días seguidos completados, contando hacia atrás desde hoy. Las 10 más largas.</p>
      {rachas.length === 0 ? (
        <p className="grafica__nota">Ninguna actividad diaria lleva racha en este momento.</p>
      ) : (
        <ol>
          {rachas.map((r) => (
            <li key={r.serie_id} className={r.tope ? "racha racha--tope" : "racha"}>
              <div className="racha__cuerpo">
                <Link className="racha__titulo" to={`/actividad/${r.serie_id}`} state={haciaDetalle}>
                  {r.titulo}
                </Link>
                <span className="racha__quien">{r.responsable_nombre}</span>
              </div>
              <p className="racha__dias">
                {r.tope ? (
                  <strong>más de un año</strong>
                ) : (
                  <>
                    <strong>{cifra(r.dias)}</strong> {r.dias === 1 ? "día" : "días"}
                  </>
                )}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
