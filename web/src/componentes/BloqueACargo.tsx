import { type ReactNode, useRef } from "react";
import type { Persona } from "../api/personas";
import type { NombreCampo, Valores } from "../pantallas/nuevaSerie";
import type { Yo } from "../sesion/ProveedorSesion";
import { nombreDeEquipo, nombreDePila } from "./aCargo";
import { CampoSeleccion } from "./Campo";
import { Icono } from "./Icono";
import { agrupar } from "./SelectorAlcance";

const ID = "nueva-a-cargo";

type Parcial = Pick<Valores, "responsables" | "paraEquipo" | "equipo" | "categoria">;

interface Props {
  yo: Yo;
  /** Las personas que el actor alcanza (`GET /api/personas`). */
  personas: Persona[];
  valores: Valores;
  /** Cambia los valores; `campo`: el que se tocó (limpia su error). */
  poner(parcial: Partial<Parcial>, campo?: NombreCampo): void;
  /** El error de "A cargo de" (local o de la API, `a_cargo`). */
  error?: string;
  /** La ref para llevar el foco al bloque (la primera casilla o la opción elegida). */
  refFoco(el: HTMLInputElement | null): void;
  /** Lo que va al final del bloque (en Editar, la nota del corte). */
  nota?: ReactNode;
  /** Quién la lleva ya (en Editar): da el nombre de quien está marcado y ya no está en la lista. */
  guardadas?: { id: number; nombre: string }[];
}

/**
 * "A cargo de" (docs/maqueta/varios-responsables): dos opciones grandes, "Personas" con la lista
 * del equipo (casillas, "Tú" primero, "3 elegidas") y "Todo {equipo}". La administración elige
 * antes el equipo; con "Ninguno: solo tú" no hay más que elegir. Solo lo ven el jefe y la
 * administración: un miembro solo se asigna a sí mismo.
 */
export function BloqueACargo({ yo, personas, valores: v, poner, error, refFoco, nota, guardadas = [] }: Props) {
  const refLista = useRef<HTMLUListElement>(null);
  const admin = yo.rol === "admin";
  const equipo = v.equipo;
  const delEquipo = equipo === null ? [] : personas.filter((p) => p.equipo_id === equipo);
  const yoEnEquipo = delEquipo.find((p) => p.id === yo.id);
  const otras = delEquipo.filter((p) => p.id !== yo.id);
  const nombreEquipo = delEquipo[0]?.equipo_nombre ?? (equipo === yo.equipo_id ? yo.equipo_nombre : null);
  // Sin nombre (no debería pasar: el equipo sale de la lista de personas) se dice "el equipo",
  // nunca "Todo n.º 4".
  const equipoTexto = nombreEquipo ? nombreDeEquipo(nombreEquipo) : "el equipo";
  const elegidas = v.responsables.length;
  const cuenta = `${elegidas} ${elegidas === 1 ? "elegida" : "elegidas"}`;
  const conLista = !v.paraEquipo;

  const marcar = (id: number, marcada: boolean) => {
    const sin = v.responsables.filter((r) => r !== id);
    poner({ responsables: marcada ? [...sin, id].sort((a, b) => a - b) : sin }, "a_cargo");
  };

  const ayuda = ayudaDe(v, yo.id, personas);
  const idAyuda = ayuda ? `${ID}-ayuda` : undefined;
  const idError = error ? `${ID}-error` : undefined;
  const mensajeError = error && (
    <p className="campo__error" id={idError} role="alert">
      <Icono nombre="alerta" chico />
      {error}
    </p>
  );
  const personasLista = [...(yoEnEquipo ? [yoEnEquipo] : []), ...otras];
  // Marcadas que ya no están en la lista (desactivadas o de otro equipo): se ven aparte para
  // poder quitarlas; al quitarlas desaparecen, porque no son una opción que se pueda elegir.
  const fuera = v.responsables
    .filter((id) => !personasLista.some((p) => p.id === id))
    .map((id) => ({ id, nombre: guardadas.find((p) => p.id === id)?.nombre ?? personas.find((p) => p.id === id)?.nombre ?? `Cuenta n.º ${id}` }));
  const quitarFuera = (id: number) => {
    marcar(id, false);
    // La casilla se va con el cambio: el foco pasa a la primera de la lista.
    setTimeout(() => refLista.current?.querySelector<HTMLInputElement>("input")?.focus(), 0);
  };

  return (
    <>
      {admin && (
        <div className="regla__fila">
          <CampoSeleccion
            id={`${ID}-equipo`}
            etiqueta="Equipo"
            value={equipo === null ? "" : String(equipo)}
            ayuda="Al cambiar de equipo se quitan las personas marcadas y la categoría."
            onChange={(e) => {
              const elegido = e.target.value === "" ? null : Number(e.target.value);
              // Sin equipo solo puede ser responsable quien crea; con otro equipo, se empieza de cero.
              poner({ equipo: elegido, responsables: elegido === null ? [yo.id] : [], paraEquipo: false, categoria: "" }, "a_cargo");
            }}
          >
            {yo.equipo_id === null && <option value="">{`Ninguno: solo tú (${yo.nombre})`}</option>}
            {agrupar(personas, yo)
              .filter((g) => g.id !== null)
              .map((g) => (
                <option key={g.id} value={g.id ?? ""}>
                  {nombreDeEquipo(g.nombre)}
                </option>
              ))}
          </CampoSeleccion>
        </div>
      )}
      {equipo !== null && (
        <>
          <fieldset className="alternativas a-cargo" aria-describedby={[idAyuda, conLista ? undefined : idError].filter(Boolean).join(" ") || undefined}>
            <legend className="campo__etiqueta">A cargo de</legend>
            <div className="alternativa">
              <input
                ref={conLista && personasLista.length === 0 ? refFoco : undefined}
                type="radio"
                name={`${ID}-tipo`}
                id={`${ID}-personas`}
                checked={conLista}
                onChange={() => poner({ paraEquipo: false }, "a_cargo")}
                aria-describedby={`${ID}-personas-texto`}
              />
              <label className="alternativa__titulo" htmlFor={`${ID}-personas`}>
                Personas
              </label>
              <p className="alternativa__texto" id={`${ID}-personas-texto`}>
                {yoEnEquipo ? `Tú, una o varias personas de ${equipoTexto}.` : `Una o varias personas de ${equipoTexto}.`}
              </p>
              {conLista && (
                <div className="alternativa__extra">
                  <fieldset className="a-cargo__lista" aria-describedby={idError}>
                    <legend className="solo-lector">{`Personas de ${equipoTexto}`}</legend>
                    <div className="a-cargo__cabeza" aria-hidden="true">
                      <span className="a-cargo__equipo">{equipoTexto}</span>
                      <span className="a-cargo__cuenta">{cuenta}</span>
                    </div>
                    <ul ref={refLista} className={`a-cargo__personas${error ? " a-cargo__personas--error" : ""}`}>
                      {personasLista.map((p, i) => (
                        <li className="opcion" key={p.id}>
                          <span className="casilla casilla--opcion">
                            <input
                              ref={i === 0 ? refFoco : undefined}
                              className="casilla__control"
                              type="checkbox"
                              id={`${ID}-${p.id}`}
                              checked={v.responsables.includes(p.id)}
                              aria-invalid={error ? true : undefined}
                              onChange={(e) => marcar(p.id, e.target.checked)}
                            />
                            <span className="casilla__caja">
                              <Icono nombre="check" />
                            </span>
                          </span>
                          <div className="opcion__texto">
                            <label htmlFor={`${ID}-${p.id}`}>
                              {p.id === yo.id ? (
                                <>
                                  Tú <span className="a-cargo__nombre">({p.nombre})</span>
                                </>
                              ) : (
                                p.nombre
                              )}
                            </label>
                          </div>
                        </li>
                      ))}
                      {fuera.map((p) => (
                        <li className="opcion" key={p.id}>
                          <span className="casilla casilla--opcion">
                            <input
                              className="casilla__control"
                              type="checkbox"
                              id={`${ID}-${p.id}`}
                              checked
                              aria-invalid={error ? true : undefined}
                              onChange={() => quitarFuera(p.id)}
                            />
                            <span className="casilla__caja">
                              <Icono nombre="check" />
                            </span>
                          </span>
                          <div className="opcion__texto">
                            <label htmlFor={`${ID}-${p.id}`}>
                              {p.nombre} <span className="a-cargo__nombre">(ya no está en el equipo)</span>
                            </label>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <p className="solo-lector" role="status">
                      {cuenta}
                    </p>
                    {mensajeError}
                  </fieldset>
                </div>
              )}
            </div>
            <div className="alternativa">
              <input
                ref={conLista ? undefined : refFoco}
                type="radio"
                name={`${ID}-tipo`}
                id={`${ID}-equipo-entero`}
                checked={!conLista}
                onChange={() => poner({ paraEquipo: true }, "a_cargo")}
                aria-describedby={`${ID}-equipo-texto`}
              />
              <label className="alternativa__titulo" htmlFor={`${ID}-equipo-entero`}>
                {`Todo ${equipoTexto}`}
              </label>
              <p className="alternativa__texto" id={`${ID}-equipo-texto`}>
                {delEquipo.length === 1 ? "Hoy es 1 persona." : `Hoy son ${delEquipo.length} personas.`}
              </p>
            </div>
            {!conLista && mensajeError}
          </fieldset>
          {ayuda && (
            <p className="campo__ayuda a-cargo__ayuda" id={idAyuda}>
              {ayuda.icono && <Icono nombre={ayuda.icono} chico />}
              <span>{ayuda.texto}</span>
            </p>
          )}
          {nota}
        </>
      )}
    </>
  );
}

/** La ayuda bajo el bloque, con el icono de lo que describe (decisión 4 de la maqueta). */
function ayudaDe(v: Valores, yoId: number, personas: Persona[]): { texto: string; icono?: "varias" | "todoEquipo" } | null {
  if (v.paraEquipo) {
    return { texto: "La verá cada día quien esté en el equipo, también quien entre después. Cualquiera puede marcarla y queda hecha para todo el equipo.", icono: "todoEquipo" };
  }
  if (v.responsables.length >= 2) {
    return { texto: `Cualquiera de las ${v.responsables.length} personas puede marcarla y queda hecha para todas. Editarla o eliminarla, solo tú.`, icono: "varias" };
  }
  const [unica] = v.responsables;
  const otra = unica !== undefined && unica !== yoId ? personas.find((p) => p.id === unica) : undefined;
  return otra ? { texto: `${nombreDePila(otra.nombre)} podrá completarla, posponerla u omitirla; editarla o eliminarla, solo tú.` } : null;
}
