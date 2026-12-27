import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Glifo } from "../../componentes/Glifo";
import { diaYMes, fechaLarga, sumarDias } from "../../fechas";
import { diaEnCero, PALABRAS, type ResumenDia, resumenEnPalabras, resumir } from "./resumen";
import { semanasDelMes, tituloPeriodo } from "./rango";
import { NadaEnElDia } from "./NadaEnElDia";
import { MarcaFestivo } from "./MarcaFestivo";
import type { PropsVista } from "./VistaDia";

const DIAS = [
  ["lunes", "lun"],
  ["martes", "mar"],
  ["miércoles", "mié"],
  ["jueves", "jue"],
  ["viernes", "vie"],
  ["sábado", "sáb"],
  ["domingo", "dom"],
] as const;

/** Lo que se mueve el foco con cada flecha (Inicio y Fin van al lunes y al domingo de la fila). */
const PASOS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** Estado de la navegación al elegir un día: el foco pasa a su lista en cuanto se pinte. */
interface EstadoEleccion {
  enfocarLista?: boolean;
}

const enMinuscula = (texto: string) => `${texto[0].toLowerCase()}${texto.slice(1)}`;

/** "miércoles 11 de noviembre: 2 hechas, 1 pendiente" (con ", festivo: …", ", hoy" y ", ausente" tras la fecha si lo es). */
function nombreCelda(dia: ResumenDia, esHoy: boolean, ausente: boolean, festivo?: string): string {
  return `${enMinuscula(fechaLarga(dia.fecha))}${festivo ? `, festivo: ${festivo}` : ""}${esHoy ? ", hoy" : ""}${ausente ? ", ausente" : ""}: ${resumenEnPalabras(dia)}`;
}

/**
 * Mes: una tabla de semanas de lunes a domingo (con los días de los meses vecinos, atenuados)
 * en la que cada día es un botón con sus contadores y, debajo, la lista del día elegido con las
 * tiras de siempre. La cuadrícula es un solo punto de tabulación: las flechas, Inicio y Fin mueven
 * el foco entre días; Enter, Espacio o un toque eligen el día, que se guarda en la URL.
 */
export function VistaMes({ items, desde, hasta, fecha, hoy, fila, ausente, festivos, para }: PropsVista) {
  const navegar = useNavigate();
  const ubicacion = useLocation();
  const semanas = semanasDelMes(fecha);
  const resumenes = new Map(resumir(items, desde, hasta).map((r) => [r.fecha, r]));
  const mes = fecha.slice(0, 7);
  const primero = semanas[0][0];
  const ultimo = semanas[semanas.length - 1][6];

  // El día con el punto de tabulación: el elegido, salvo que las flechas lo hayan movido.
  const [movido, setMovido] = useState<{ para: string; dia: string } | null>(null);
  const activo = movido && movido.para === fecha ? movido.dia : fecha;
  const botones = useRef(new Map<string, HTMLButtonElement>());
  const refTitulo = useRef<HTMLHeadingElement>(null);

  // Recién elegido un día, el foco pasa al título de su lista. Una sola vez: se quita la marca
  // de la entrada del historial (si la vista se vuelve a montar, p. ej. al cambiar el alcance,
  // no se roba el foco).
  const enfocarLista = (ubicacion.state as EstadoEleccion | null)?.enfocarLista === true;
  useEffect(() => {
    if (!enfocarLista) return;
    refTitulo.current?.focus();
    navegar({ search: ubicacion.search }, { replace: true, state: null });
  }, [enfocarLista, navegar, ubicacion.search]);

  const elegir = (dia: string) => {
    navegar(`/calendario?vista=mes&fecha=${dia}`, { replace: true, state: { enfocarLista: true } satisfies EstadoEleccion });
  };

  const alTeclear = (evento: KeyboardEvent<HTMLButtonElement>, dia: string, semana: string[]) => {
    // Con Alt, Ctrl o Meta la tecla es del navegador o del sistema (Alt+Flecha es «Atrás»).
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    let destino: string;
    if (evento.key in PASOS) destino = sumarDias(dia, PASOS[evento.key]);
    else if (evento.key === "Home") destino = semana[0];
    else if (evento.key === "End") destino = semana[6];
    else return;
    evento.preventDefault();
    if (destino < primero || destino > ultimo) return;
    setMovido({ para: fecha, dia: destino });
    botones.current.get(destino)?.focus();
  };

  const delDia = items.filter((i) => i.fecha_efectiva === fecha);
  const conHora = delDia.filter((i) => i.hora);
  const sinHora = delDia.filter((i) => !i.hora);
  const festivoDelDia = festivos?.get(fecha);

  return (
    <>
      <div className="cal-charola">
        <table className="mes">
          <caption className="solo-lector">{tituloPeriodo("mes", fecha)}. Elige un día para ver su lista.</caption>
          <thead>
            <tr>
              {DIAS.map(([largo, corto]) => (
                <th key={largo} scope="col">
                  <abbr title={largo}>{corto}</abbr>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {semanas.map((semana) => (
              <tr key={semana[0]}>
                {semana.map((dia) => {
                  const resumen = resumenes.get(dia) ?? diaEnCero(dia);
                  const esHoy = dia === hoy;
                  const deAusencia = ausente?.has(dia) ?? false;
                  const festivo = festivos?.get(dia);
                  const clases = ["mes__dia", dia.slice(0, 7) !== mes && "mes__dia--fuera", esHoy && "mes__dia--hoy", deAusencia && "mes__dia--ausente"].filter(Boolean).join(" ");
                  return (
                    <td key={dia}>
                      <button
                        ref={(boton) => {
                          if (boton) botones.current.set(dia, boton);
                          else botones.current.delete(dia);
                        }}
                        className={clases}
                        type="button"
                        tabIndex={dia === activo ? 0 : -1}
                        aria-pressed={dia === fecha}
                        aria-current={esHoy ? "date" : undefined}
                        aria-label={nombreCelda(resumen, esHoy, deAusencia, festivo)}
                        onClick={() => elegir(dia)}
                        onKeyDown={(e) => alTeclear(e, dia, semana)}
                      >
                        <span className="mes__numero">{diaYMes(dia).dia}</span>
                        {festivo && <MarcaFestivo nombre={festivo} />}
                        {deAusencia && <span className="marca-ausente">Ausente</span>}
                        <Cuentas resumen={resumen} />
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <Leyenda conAusencia={semanas.some((semana) => semana.some((dia) => ausente?.has(dia)))} />
      </div>

      <section className="separador mes-lista" aria-labelledby="mes-lista">
        <div className="separador__cabeza">
          <h2 className="separador__pestana" id="mes-lista" ref={refTitulo} tabIndex={-1}>
            {fechaLarga(fecha)}
            {fecha === hoy && ", hoy"}
            {/* La pestaña separa con su hueco (es flex): el lector oye "…, 4 actividades". */}
            {delDia.length > 0 && (
              <span className="separador__cuenta">
                <span className="solo-lector">, </span>
                {delDia.length}
                <span className="solo-lector">{delDia.length === 1 ? " actividad" : " actividades"}</span>
              </span>
            )}
            {festivoDelDia && (
              <>
                <span className="solo-lector">, </span>
                <MarcaFestivo nombre={festivoDelDia} conPalabra />
              </>
            )}
            {ausente?.has(fecha) && (
              <>
                <span className="solo-lector">, </span>
                <span className="marca-ausente">Ausente</span>
              </>
            )}
          </h2>
        </div>
        {delDia.length === 0 ? (
          <div className="charola">
            <NadaEnElDia fecha={fecha} para={para} />
          </div>
        ) : (
          <div className="charola">
            {[
              { id: "mes-por-hora", titulo: "Por hora", filas: conHora },
              { id: "mes-sin-hora", titulo: "Sin hora", filas: sinHora },
            ].map(
              ({ id, titulo, filas }) =>
                filas.length > 0 && (
                  <section key={id} aria-labelledby={id}>
                    <h3 className="subgrupo" id={id}>
                      {titulo} · {filas.length}
                    </h3>
                    <ul>{filas.map(fila)}</ul>
                  </section>
                ),
            )}
          </div>
        )}
      </section>
    </>
  );
}

/** Los contadores de una celda: glifo, cifra y palabra (en celular, glifo y cifra), solo de lo que hay. */
function Cuentas({ resumen }: { resumen: ResumenDia }) {
  const hay = PALABRAS.filter(({ clave }) => resumen[clave] > 0);
  if (hay.length === 0) return null;
  return (
    <span className="cuentas">
      {hay.map(({ clave, uno, varios, glifo }) => (
        <span key={clave} className={`cuenta-dia cuenta-dia--${glifo}`}>
          <Glifo estado={glifo} />
          <span className="cuenta-dia__cifra">{resumen[clave]}</span>
          <span className="cuenta-dia__palabra">{resumen[clave] === 1 ? uno : varios}</span>
        </span>
      ))}
    </span>
  );
}

/** Qué quiere decir cada glifo (las celdas del celular solo llevan glifo y cifra). */
function Leyenda({ conAusencia }: { conAusencia: boolean }) {
  return (
    <ul className="leyenda" aria-label="Glifos">
      {PALABRAS.map(({ clave, leyenda, glifo }) => (
        <li key={clave} className={`cuenta-dia--${glifo}`}>
          <Glifo estado={glifo} />
          <span className="leyenda__palabra">{leyenda}</span>
        </li>
      ))}
      {/* Solo en celular, donde la celda va rayada en lugar de decir "Ausente". */}
      {conAusencia && (
        <li className="leyenda__ausente">
          <span className="leyenda__rayado" aria-hidden="true" />
          <span className="leyenda__palabra">Ausente</span>
        </li>
      )}
    </ul>
  );
}
