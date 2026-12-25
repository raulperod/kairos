import { useCallback, useEffect, useRef, useState } from "react";
import { type ActividadesDeAusencia, type Ausencia, actividadesDeAusencia, guardarAusencia, type Suplencia } from "../../api/ausencias";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import type { Persona } from "../../api/personas";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { CampoSeleccion } from "../../componentes/Campo";
import { DialogoDescartar } from "../../componentes/DialogoDescartar";
import { Cargando, Fallo, motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Nota } from "../../componentes/Nota";
import { candidatas, periodoAusencia } from "./useAusencias";

/** Valor de "Pausada" en los selectores (sin suplente). */
const PAUSADA = "";

/**
 * Un 409 (alguien más cambió la ausencia): el mensaje de la API y "Volver a cargar". Se anuncia
 * al aparecer.
 */
export function AvisoConflicto({ mensaje, alRecargar }: { mensaje: string; alRecargar(): void }) {
  return (
    <div className="alerta" role="alert">
      <Icono nombre="alerta" />
      <p className="alerta__titulo">{mensaje}</p>
      <div className="alerta__texto">
        <Boton variante="secundario" onClick={alRecargar}>
          <Icono nombre="reintentar" />
          Volver a cargar
        </Boton>
      </div>
    </div>
  );
}

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; datos: ActividadesDeAusencia };

interface Props {
  /** La ausencia como estaba en la lista; la versión al día llega con sus actividades. */
  ausencia: Ausencia;
  /** Las personas del equipo de la ausente. */
  equipo: Persona[];
  /** Las ausencias del equipo: quien tiene una aprobada encimada no puede suplir. */
  ausencias: Ausencia[];
  alGuardar(ausencia: Ausencia): void;
  /** Abre el cuadro de rechazo (solo una solicitada). */
  alRechazar(ausencia: Ausencia): void;
  /** Sin guardar; con la ausencia como quedó al último cargarla. */
  alVolver(ausencia: Ausencia): void;
}

const textoFechas = (n: number) => (n === 1 ? "1 fecha" : `${n} fechas`);

/**
 * La suplente de hoy en adelante ya no está en el equipo (cambió de equipo o se desactivó su
 * cuenta): la API ya no la acepta. Si además se ausenta, eso es lo que se señala.
 */
const yaNoEsDelEquipo = (a: ActividadesDeAusencia["actividades"][number], equipo: Persona[]) =>
  a.suplente_id !== null && !a.suplencia_no_aplica && !equipo.some((p) => p.id === a.suplente_id);

/** La suplente que sigue valiendo de hoy en adelante; `null` (pausada) si no tiene o ya no aplica. */
const suplenteVigente = (a: ActividadesDeAusencia["actividades"][number], equipo: Persona[]) =>
  a.suplente_id === null || a.suplencia_no_aplica || yaNoEsDelEquipo(a, equipo) ? null : a.suplente_id;

/**
 * Las suplencias de hoy en adelante tal como están, para mandarlas completas en un `PUT` que solo
 * cambia otra cosa (las fechas). Las que ya no aplican quedan fuera (pausadas), igual que al abrir
 * la pantalla de suplencias: la API las rechazaría.
 */
export function suplenciasVigentes(actividades: ActividadesDeAusencia["actividades"], equipo: Persona[]): Suplencia[] {
  return actividades.flatMap((a) => {
    const suplente = suplenteVigente(a, equipo);
    return suplente === null ? [] : [{ serie_id: a.serie_id, suplente_id: suplente }];
  });
}

/**
 * La pantalla de suplencias: cada actividad que la persona lleva sola con fechas en el periodo y
 * un selector con "Pausada" (lo de omisión) y quien puede suplirla. "Poner a … en todas" llena
 * todos los selectores de una vez. *Aprobar* (una solicitada) o *Guardar* (una aprobada) manda la
 * lista completa de suplencias; una suplencia que ya no aplica (la suplente también se ausenta, o
 * ya no es del equipo) se señala en su fila y arranca en "Pausada". Un 409 dice el mensaje de la
 * API y ofrece volver a cargar.
 */
export function Suplencias({ ausencia, equipo, ausencias, alGuardar, alRechazar, alVolver }: Props) {
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const [elecciones, setElecciones] = useState<Record<number, string>>({});
  /** Las suplencias como llegaron, para saber si se perdería algo al volver. */
  const cargadas = useRef<Record<number, string>>({});
  const [descartando, setDescartando] = useState(false);
  const [puestas, setPuestas] = useState("");
  const [atajo, setAtajo] = useState<string | null>(null);
  const [conflicto, setConflicto] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const ultima = useRef(0);
  const titulo = useRef<HTMLHeadingElement>(null);
  // El equipo al día para la carga, sin volver a pedir las actividades si cambia.
  const delEquipo = useRef(equipo);
  delEquipo.current = equipo;

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga({ estado: "cargando" });
    setConflicto(null);
    setAviso(null);
    try {
      const datos = await actividadesDeAusencia(ausencia.id);
      if (pedida !== ultima.current) return;
      cargadas.current = Object.fromEntries(
        datos.actividades.map((a) => {
          const suplente = suplenteVigente(a, delEquipo.current);
          return [a.serie_id, suplente === null ? PAUSADA : String(suplente)];
        }),
      );
      setElecciones(cargadas.current);
      setCarga({ estado: "lista", datos });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
    }
  }, [ausencia.id]);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  useEffect(() => {
    titulo.current?.focus();
  }, []);

  const actual = carga.estado === "lista" ? carga.datos.ausencia : ausencia;
  const opciones = candidatas(equipo, actual, ausencias);
  const valorAtajo = atajo ?? (opciones[0] ? String(opciones[0].id) : PAUSADA);
  const nombreDe = (id: number) => equipo.find((p) => p.id === id)?.nombre ?? "La suplente";
  const editable = actual.estado === "solicitada" || actual.estado === "aprobada";

  const cambiado = Object.entries(elecciones).some(([serie, valor]) => valor !== (cargadas.current[Number(serie)] ?? PAUSADA));

  function ponerEnTodas(actividades: ActividadesDeAusencia["actividades"]) {
    setElecciones(Object.fromEntries(actividades.map((a) => [a.serie_id, valorAtajo])));
    const cuantas = actividades.length === 1 ? "1 actividad queda" : `${actividades.length} actividades quedan`;
    setPuestas(valorAtajo === PAUSADA ? `${cuantas} en «Pausada».` : `${cuantas} con ${nombreDe(Number(valorAtajo))}.`);
  }

  async function guardar() {
    if (carga.estado !== "lista" || enVuelo.current) return;
    const suplencias = carga.datos.actividades
      .filter((a) => (elecciones[a.serie_id] ?? PAUSADA) !== PAUSADA)
      .map((a) => ({ serie_id: a.serie_id, suplente_id: Number(elecciones[a.serie_id]) }));
    enVuelo.current = true;
    setEnviando(true);
    setConflicto(null);
    setAviso(null);
    try {
      alGuardar(await guardarAusencia(actual.id, { version: actual.version, suplencias, ...(actual.estado === "solicitada" ? { aprobar: true as const } : {}) }));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      if (error.estado === 409) setConflicto(error.mensaje);
      else setAviso(motivoDelFallo(error));
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const sinFechas = carga.estado === "lista" ? carga.datos.sin_fechas : 0;
  return (
    <div className="suplencias">
      <h3 className="suplencias__titulo" ref={titulo} tabIndex={-1}>
        Ausencia de {actual.nombre} · {periodoAusencia(actual.desde, actual.hasta)}
      </h3>
      {actual.nota && <p className="ausencia-fila__nota">Nota: {actual.nota}</p>}
      {carga.estado === "cargando" && (
        <Cargando texto="Cargando sus actividades…" />
      )}
      {carga.estado === "error" && (
        <Fallo plano titulo="No se pudieron cargar sus actividades." error={carga.error} alReintentar={() => void cargar()} />
      )}
      {carga.estado === "lista" && !editable && <Nota>Esta ausencia ya no está pendiente ni vigente: no hay suplencias que elegir.</Nota>}
      {carga.estado === "lista" && editable && (
        <>
          {carga.datos.actividades.length === 0 ? (
            <Nota>{actual.nombre} no lleva sola ninguna actividad con fechas en estos días: no hay suplencias que elegir.</Nota>
          ) : (
            <>
              <div className="suplencias__atajo">
                <CampoSeleccion id={`atajo-${actual.id}`} etiqueta="Poner a" value={valorAtajo} onChange={(e) => setAtajo(e.target.value)}>
                  {opciones.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre}
                    </option>
                  ))}
                  <option value={PAUSADA}>Pausada</option>
                </CampoSeleccion>
                <Boton variante="secundario" onClick={() => ponerEnTodas(carga.datos.actividades)}>
                  Poner en todas
                </Boton>
              </div>
              <p className="campo__ayuda" role="status">
                {puestas}
              </p>
              <p className="campo__ayuda">Pausada: no corre ni cuenta como atraso.</p>
              <ul className="lista" aria-label="Actividades de la ausencia">
                {carga.datos.actividades.map((a) => {
                  const id = `suplente-${actual.id}-${a.serie_id}`;
                  const valor = elecciones[a.serie_id] ?? PAUSADA;
                  // Quien ya la cubre y no sale entre las candidatas (cambió de equipo) sigue a la vista.
                  const fuera = valor !== PAUSADA && !opciones.some((p) => String(p.id) === valor);
                  const noEsDelEquipo = yaNoEsDelEquipo(a, equipo);
                  const nota = a.suplencia_no_aplica ? `${id}-no-aplica` : noEsDelEquipo ? `${id}-fuera` : undefined;
                  return (
                    <li key={a.serie_id} className="lista__fila suplencias__fila">
                      <CampoSeleccion
                        id={id}
                        etiqueta={a.titulo}
                        ayuda={<span>{textoFechas(a.fechas)}</span>}
                        descritoPor={nota}
                        value={valor}
                        onChange={(e) => setElecciones((actuales) => ({ ...actuales, [a.serie_id]: e.target.value }))}
                      >
                        <option value={PAUSADA}>Pausada</option>
                        {fuera && <option value={valor}>{nombreDe(Number(valor))}</option>}
                        {opciones.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nombre}
                          </option>
                        ))}
                      </CampoSeleccion>
                      {a.suplencia_no_aplica && a.suplente_id !== null && (
                        <p className="suplencias__no-aplica" id={`${id}-no-aplica`}>
                          <Icono nombre="alerta" chico />
                          {nombreDe(a.suplente_id)} la cubría, pero también se ausenta en estos días. Quedó en «Pausada»: elige a otra persona si alguien más la cubre.
                        </p>
                      )}
                      {noEsDelEquipo && (
                        <p className="suplencias__no-aplica" id={`${id}-fuera`}>
                          <Icono nombre="alerta" chico />
                          Quien la cubría ya no puede suplir: cambió de equipo o su cuenta está desactivada. Quedó en «Pausada»: elige a otra persona si alguien más la cubre.
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {sinFechas > 0 && (
            <p className="campo__ayuda">{sinFechas === 1 ? "Otra actividad no tiene fechas en estos días." : `Otras ${sinFechas} actividades no tienen fechas en estos días.`}</p>
          )}
          {conflicto && <AvisoConflicto mensaje={conflicto} alRecargar={() => void cargar()} />}
          {aviso && <Alerta id={`suplencias-${actual.id}-aviso`} titulo={aviso} />}
        </>
      )}
      <div className="formulario__acciones">
        {carga.estado === "lista" && editable && (
          <Boton ocupado={enviando} onClick={() => void guardar()}>
            {enviando ? "Guardando…" : actual.estado === "solicitada" ? "Aprobar ausencia" : "Guardar"}
          </Boton>
        )}
        {carga.estado === "lista" && actual.estado === "solicitada" && (
          <Boton variante="secundario" disabled={enviando} onClick={() => alRechazar(actual)}>
            Rechazar
          </Boton>
        )}
        <Boton variante="texto" disabled={enviando} onClick={() => (cambiado ? setDescartando(true) : alVolver(actual))}>
          <Icono nombre="izquierda" />
          Volver a las ausencias
        </Boton>
      </div>
      {descartando && (
        <DialogoDescartar
          titulo="¿Salir sin guardar?"
          texto="Las suplentes que elegiste se perderán."
          quedarse="Seguir aquí"
          descartar="Salir sin guardar"
          alQuedarse={() => setDescartando(false)}
          alDescartar={() => alVolver(actual)}
        />
      )}
    </div>
  );
}
