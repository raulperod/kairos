import { type FormEvent, Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { fechaDeHoy } from "../../api/actividades";
import type { Equipo } from "../../api/administracion";
import { type Ausencia, type AusenciaGuardada, actividadesDeAusencia, cancelarAusencia, crearAusencia, guardarAusencia, type PausadaPorFechas, rechazarAusencia } from "../../api/ausencias";
import { aErrorApi } from "../../api/cliente";
import type { Persona } from "../../api/personas";
import { Alerta } from "../../componentes/Alerta";
import { useAvisoAccion } from "../../componentes/AvisoAccion";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoArea, CampoSeleccion } from "../../componentes/Campo";
import { useConfirmacion } from "../../componentes/Dialogo";
import { Cargando, Fallo, motivoDelFallo, Vacio } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Modal } from "../../componentes/Modal";
import { Nota } from "../../componentes/Nota";
import { AYUDA_SENSIBLE_AUSENCIA } from "../../componentes/textos";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { diasEntre, fechaValida } from "../../fechas";
import { useSesion } from "../../sesion/ProveedorSesion";
import { type Sucio, useCancelar, useEnLinea, useMarcarSucio } from "./enLinea";
import { AvisoConflicto, Suplencias, suplenciasVigentes } from "./Suplencias";
import { DIAS_MAXIMOS, periodoAusencia, repartir, resumenAusencia, TEXTO_MAXIMO, useAusencias, usePorRevisarPorEquipo } from "./useAusencias";

/** El ancla de los avisos de ausencias (`/administracion#ausencias`). */
export const ANCLA_AUSENCIAS = "ausencias";

interface Props {
  /** Los equipos entre los que elige el administrador; `null` para un jefe (solo el suyo). */
  equipos: Equipo[] | null;
  /** La lista ya está a la vista (o no la habrá): lo de abajo ya no se mueve. */
  alListar?(): void;
}

/**
 * Ausencias del equipo: por revisar, próximas y en curso, y anteriores (plegadas), más
 * "Registrar ausencia". El jefe ve las de su equipo; el administrador elige el equipo, arranca en
 * el primero con solicitudes por revisar y ve cuántas tiene cada uno en el selector. Cada equipo
 * se monta aparte (`key`). Al llegar con `#ausencias` (el enlace de los avisos), la página
 * baja hasta aquí y el foco va al título.
 */
export function SeccionAusencias({ equipos, alListar }: Props) {
  const { aviso, mostrar: anunciar, cerrar } = useAvisoAccion();
  const enLinea = useEnLinea();
  const { yo } = useSesion();
  const { hash } = useLocation();
  const [elegido, setElegido] = useState<number | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const esAdmin = equipos !== null;
  const { arranque, cuentas, fijar } = usePorRevisarPorEquipo(equipos, yo?.id ?? 0);
  /** El administrador aún no sabe con qué equipo arrancar. */
  const buscando = esAdmin && equipos.length > 0 && elegido === null && arranque === null;
  const equipoId = esAdmin ? (equipos.find((e) => e.id === (elegido ?? arranque)) ?? equipos[0])?.id ?? null : (yo?.equipo_id ?? null);

  const sinEquipo = !buscando && equipoId === null;
  useEffect(() => {
    if (sinEquipo) alListar?.();
  }, [sinEquipo, alListar]);

  useEffect(() => {
    if (hash !== `#${ANCLA_AUSENCIAS}`) return;
    titulo.current?.scrollIntoView?.({ block: "start" });
    titulo.current?.focus({ preventScroll: true });
  }, [hash]);

  const selector =
    esAdmin && equipoId !== null ? (
      <div className="admin__selector">
        <CampoSeleccion id="ausencias-equipo" etiqueta="Equipo" value={equipoId} onChange={(e) => {
          const id = Number(e.target.value);
          enLinea.salir(() => {
            cerrar();
            setElegido(id);
          });
        }}>
          {equipos.map((e) => (
            <option key={e.id} value={e.id}>
              {(cuentas[e.id] ?? 0) > 0 ? `${e.nombre} (${cuentas[e.id]} por revisar)` : e.nombre}
            </option>
          ))}
        </CampoSeleccion>
      </div>
    ) : null;

  return (
    <section className="formulario__grupo admin__seccion" id={ANCLA_AUSENCIAS} aria-labelledby="admin-ausencias">
      <h2 className="seccion__titulo" id="admin-ausencias" ref={titulo} tabIndex={-1}>
        Ausencias
      </h2>
      {aviso}
      {buscando ? (
        <Cargando texto="Cargando ausencias…" />
      ) : equipoId === null || !yo ? (
        <Nota>
          {esAdmin
            ? "Aún no hay equipos. Crea un equipo primero para poder registrar ausencias."
            : "Sin un equipo asignado no hay ausencias que revisar. Pide a la administración que te asigne uno."}
        </Nota>
      ) : (
        <AusenciasDelEquipo key={equipoId} equipoId={equipoId} yoId={yo.id} selector={selector} alContar={esAdmin ? (n) => fijar(equipoId, n) : undefined} anunciar={anunciar} alListar={alListar} sucio={enLinea.sucio} salir={enLinea.salir} />
      )}
      {enLinea.dialogo}
    </section>
  );
}

interface PropsEquipo {
  anunciar(mensaje: string): void;
  alListar?(): void;
  sucio: Sucio;
  salir(seguir: () => void): void;
  equipoId: number;
  yoId: number;
  selector: ReactNode;
  /** Cuántas solicitudes por revisar tiene la lista, cada vez que cambia (la cuenta del selector). */
  alContar?(porRevisar: number): void;
}

/** Lo abierto, uno a la vez: el alta, las fechas de una fila o las suplencias de una ausencia. */
type Vista = { tipo: "lista" } | { tipo: "registrar" } | { tipo: "fechas"; id: number } | { tipo: "suplencias"; ausencia: Ausencia };
type AvisoLista = { mensaje: string; recargar: boolean };

function AusenciasDelEquipo({ equipoId, yoId, selector, alContar, anunciar, alListar, sucio, salir }: PropsEquipo) {
  const { carga, cargar, poner } = useAusencias(equipoId);
  const contar = useRef(alContar);
  contar.current = alContar;
  const [vista, setVista] = useState<Vista>({ tipo: "lista" });
  const [rechazando, setRechazando] = useState<Ausencia | null>(null);
  const [aviso, setAviso] = useState<AvisoLista | null>(null);
  const enVuelo = useRef(false);
  const { refs, enfocar } = useFoco<string>();
  const { confirmar, dialogo } = useConfirmacion();
  const hoy = fechaDeHoy();
  const abrir = (siguiente: Vista) => salir(() => setVista(siguiente));
  const llego = carga.estado !== "cargando";
  useEffect(() => {
    if (llego) alListar?.();
  }, [llego, alListar]);
  const porRevisarAhora = carga.estado === "lista" ? repartir(carga.ausencias, hoy, yoId).porRevisar.length : null;

  useEffect(() => {
    if (porRevisarAhora !== null) contar.current?.(porRevisarAhora);
  }, [porRevisarAhora]);

  function recargar() {
    setAviso(null);
    void cargar();
  }

  function volverALaLista(foco: string) {
    setVista({ tipo: "lista" });
    enfocar(foco);
  }

  async function cancelar(a: Ausencia) {
    const empezada = a.desde < hoy;
    const si = await confirmar({
      titulo: `¿Cancelar la ausencia de ${a.nombre}?`,
      texto: empezada
        ? `Se acorta hasta ayer: desde hoy sus actividades vuelven a correr como siempre.`
        : `Queda cancelada y sus actividades corren como siempre en esas fechas.`,
      confirmar: "Cancelar la ausencia",
      cancelar: "Conservar la ausencia",
    });
    if (!si || enVuelo.current) return;
    enVuelo.current = true;
    setAviso(null);
    try {
      const nueva = await cancelarAusencia(a.id, a.version);
      poner(nueva);
      anunciar(nueva.estado === "cancelada" ? `Ausencia de ${a.nombre} cancelada.` : `Ausencia de ${a.nombre} acortada hasta ayer.`);
      enfocar("registrar");
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      setAviso({ mensaje: motivoDelFallo(error), recargar: error.estado === 409 || error.estado === 404 });
    } finally {
      enVuelo.current = false;
    }
  }

  if (carga.estado === "cargando") {
    return (
      <>
        {selector}
        <Cargando texto="Cargando ausencias…" />
      </>
    );
  }
  if (carga.estado === "error") {
    return (
      <>
        {selector}
        <Fallo plano titulo="No se pudieron cargar las ausencias." error={carga.error} alReintentar={() => void cargar()} />
      </>
    );
  }

  const { ausencias, equipo } = carga;
  const cuadroRechazo = rechazando && (
    <DialogoRechazo
      ausencia={rechazando}
      alRechazar={(nueva) => {
        setRechazando(null);
        poner(nueva);
        anunciar(`Ausencia de ${nueva.nombre} rechazada.`);
        volverALaLista("registrar");
      }}
      alRecargar={() => {
        setRechazando(null);
        setVista({ tipo: "lista" });
        recargar();
      }}
      alCerrar={() => setRechazando(null)}
    />
  );
  if (vista.tipo === "suplencias") {
    const a = vista.ausencia;
    return (
      <>
        <Suplencias
          key={a.id}
          alRechazar={setRechazando}
          ausencia={a}
          equipo={equipo}
          ausencias={ausencias}
          alGuardar={(nueva) => {
            poner(nueva);
            anunciar(`Ausencia de ${nueva.nombre} ${a.estado === "solicitada" ? "aprobada" : "guardada"}.`);
            volverALaLista("registrar");
          }}
          alVolver={(alDia) => {
            poner(alDia);
            volverALaLista(`fila-${a.id}`);
          }}
        />
        {cuadroRechazo}
      </>
    );
  }

  const { porRevisar, proximas, anteriores } = repartir(ausencias, hoy, yoId);
  return (
    <>
      <div className="admin__cabeza admin__cabeza--abajo">
        {selector}
        <Boton variante="secundario" ref={refs("registrar")} disabled={vista.tipo === "registrar"} onClick={() => abrir({ tipo: "registrar" })}>
          <Icono nombre="mas" />
          Registrar ausencia
        </Boton>
      </div>
      {vista.tipo === "registrar" && (
        <FormularioRegistro
          personas={equipo.filter((p) => p.id !== yoId)}
          hoy={hoy}
          alRegistrar={(nueva) => {
            poner(nueva);
            if (nueva.estado === "aprobada") {
              anunciar(`Ausencia de ${nueva.nombre} registrada. Elige quién cubre sus actividades.`);
              setVista({ tipo: "suplencias", ausencia: nueva });
            } else {
              anunciar(`Ausencia de ${nueva.nombre} registrada.`);
              volverALaLista("registrar");
            }
          }}
          alCancelar={() => volverALaLista("registrar")}
          sucio={sucio}
        />
      )}
      {aviso && (aviso.recargar ? <AvisoConflicto mensaje={aviso.mensaje} alRecargar={recargar} /> : <Alerta id={`ausencias-${equipoId}-aviso`} titulo={aviso.mensaje} />)}

      <Grupo titulo="Por revisar" vacio="No hay solicitudes por revisar." ausencias={porRevisar}>
        {(a) => (
          <FilaAusencia ausencia={a} hoy={hoy}>
            <Boton variante="texto" ref={refs(`fila-${a.id}`)} aria-label={`Revisar la ausencia de ${a.nombre}`} onClick={() => abrir({ tipo: "suplencias", ausencia: a })}>
              Revisar
            </Boton>
            <Boton variante="texto" aria-label={`Rechazar la ausencia de ${a.nombre}`} onClick={() =>
                // Rechazar regresa a la lista: con algo escrito en un formulario abierto, se pregunta antes.
                salir(() => {
                  setVista({ tipo: "lista" });
                  setRechazando(a);
                })
              }
            >
              Rechazar
            </Boton>
          </FilaAusencia>
        )}
      </Grupo>
      <Grupo titulo="Próximas y en curso" vacio="No hay ausencias próximas ni en curso." ausencias={proximas}>
        {(a) => {
          const empezada = a.desde <= hoy;
          const accionFechas = empezada ? `Acortar la ausencia de ${a.nombre}` : `Cambiar las fechas de la ausencia de ${a.nombre}`;
          const abierto =
            vista.tipo === "fechas" && vista.id === a.id ? (
              <FormularioFechas
                ausencia={a}
                equipo={equipo}
                hoy={hoy}
                titulo={accionFechas}
                alGuardar={(nueva, quitadas) => {
                  const { pausadas_por_fechas: pausadasPorLaApi, ...guardada } = nueva;
                  poner(guardada);
                  setVista({ tipo: "lista" });
                  const crece = nueva.desde < a.desde || nueva.hasta > a.hasta;
                  anunciar(
                    `La ausencia de ${nueva.nombre} ahora es del ${periodoAusencia(nueva.desde, nueva.hasta)}.${textoPausadas([...quitadas, ...pausadasPorLaApi])}${crece ? " Revisa quién cubre los días nuevos." : ""}`,
                  );
                  enfocar(`fechas-${a.id}`);
                }}
                alRecargar={() => {
                  setVista({ tipo: "lista" });
                  recargar();
                }}
                alCancelar={() => {
                  setVista({ tipo: "lista" });
                  enfocar(`fechas-${a.id}`);
                }}
                sucio={sucio}
              />
            ) : undefined;
          return (
            <FilaAusencia ausencia={a} hoy={hoy} abierto={abierto}>
              <Boton variante="texto" ref={refs(`fila-${a.id}`)} aria-label={`Suplencias de la ausencia de ${a.nombre}`} onClick={() => abrir({ tipo: "suplencias", ausencia: a })}>
                Suplencias
              </Boton>
              <Boton variante="texto" ref={refs(`fechas-${a.id}`)} aria-label={accionFechas} onClick={() => abrir({ tipo: "fechas", id: a.id })}>
                {empezada ? "Acortar" : "Cambiar fechas"}
              </Boton>
              <Boton variante="texto" aria-label={`Cancelar ausencia de ${a.nombre}`} onClick={() => void cancelar(a)}>
                Cancelar ausencia
              </Boton>
            </FilaAusencia>
          );
        }}
      </Grupo>
      {anteriores.length > 0 && (
        <details className="plegable ausencias__anteriores">
          <summary className="plegable__resumen">
            <span className="plegable__titulo">Anteriores</span>
            <span className="plegable__texto">{anteriores.length === 1 ? "1 ausencia terminada, rechazada o cancelada." : `${anteriores.length} ausencias terminadas, rechazadas o canceladas.`}</span>
            <Icono nombre="abajo" clase="plegable__flecha" />
          </summary>
          <ul className="lista" aria-label="Anteriores">
            {anteriores.map((a) => (
              <FilaAusencia key={a.id} ausencia={a} hoy={hoy} />
            ))}
          </ul>
        </details>
      )}
      {cuadroRechazo}
      {dialogo}
    </>
  );
}

/** Un subgrupo de la sección con su lista (o, vacía, una línea que lo dice). */
function Grupo({ titulo, vacio, ausencias, children }: { titulo: string; vacio: string; ausencias: Ausencia[]; children(a: Ausencia): ReactNode }) {
  const id = useId();
  return (
    <div className="admin__grupo">
      <h3 className="seccion__subtitulo" id={id}>
        {titulo}
      </h3>
      {ausencias.length === 0 ? (
        <Vacio plano titulo={vacio} />
      ) : (
        <ul className="lista" aria-labelledby={id}>
          {ausencias.map((a) => (
            <Fragment key={a.id}>{children(a)}</Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}

/** La etiqueta de estado de una fila (palabra, nunca solo color). */
function etiquetaDe(a: Ausencia, hoy: string): { texto: string; clase: string } | null {
  if (a.estado === "rechazada") return { texto: "Rechazada", clase: "etiqueta--apagada" };
  if (a.estado === "cancelada") return { texto: "Cancelada", clase: "etiqueta--apagada" };
  if (a.hasta < hoy) return a.estado === "aprobada" ? { texto: "Terminada", clase: "etiqueta--apagada" } : { texto: "Sin revisar", clase: "etiqueta--apagada" };
  if (a.estado === "aprobada" && a.desde <= hoy) return { texto: "En curso", clase: "etiqueta--impresa" };
  return null;
}

/**
 * Una ausencia: persona, periodo, estado, nota o motivo, resumen de las aprobadas y sus botones.
 * Con `abierto` (un formulario), la fila lo muestra debajo de los datos en lugar de los botones.
 */
function FilaAusencia({ ausencia: a, hoy, abierto, children }: { ausencia: Ausencia; hoy: string; abierto?: ReactNode; children?: ReactNode }) {
  const etiqueta = etiquetaDe(a, hoy);
  return (
    <li className={abierto ? "lista__fila lista__fila--abierta ausencia-fila" : "lista__fila ausencia-fila"}>
      <span className="ausencia-fila__datos">
        <span className="ausencia-fila__linea">
          <span className="lista__nombre">{a.nombre}</span>
          {etiqueta && <span className={`etiqueta ${etiqueta.clase}`}>{etiqueta.texto}</span>}
        </span>
        <span className="ausencia-fila__periodo">{periodoAusencia(a.desde, a.hasta)}</span>
        {a.estado === "aprobada" && <span className="ausencia-fila__resumen">{resumenAusencia(a)}</span>}
        {a.nota && <span className="ausencia-fila__nota">Nota: {a.nota}</span>}
        {a.motivo_rechazo && <span className="ausencia-fila__nota">Motivo: {a.motivo_rechazo}</span>}
      </span>
      {abierto ?? (children && <span className="fila-acciones">{children}</span>)}
    </li>
  );
}

type CampoFechas = "desde" | "hasta";

interface PropsFechas {
  sucio: Sucio;
  /** Una aprobada que no ha terminado. */
  ausencia: Ausencia;
  /** Las personas del equipo: una suplente que ya no está en él no se vuelve a mandar. */
  equipo: Persona[];
  hoy: string;
  /** El nombre accesible del formulario (el del botón que lo abrió). */
  titulo: string;
  /**
   * La ausencia guardada (con lo que la API pausó sola) y las suplencias que la web ya no mandó
   * porque no aplicaban (ver `suplenciasVigentes`).
   */
  alGuardar(ausencia: AusenciaGuardada, quitadas: PausadaPorFechas[]): void;
  /** Un 409 o un 404: cerrar y volver a pedir la lista. */
  alRecargar(): void;
  alCancelar(): void;
}

/**
 * " Se quitó la suplencia de «Conciliar la caja chica»." o " Se quitaron 3 suplencias.": las
 * suplencias que se quitaron al cambiar las fechas, cada serie una vez; "" si ninguna. No dice
 * "en pausa": una actividad que ya no cae en las fechas nuevas vuelve a la titular.
 */
function textoPausadas(pausadas: PausadaPorFechas[]): string {
  const porSerie = new Map<number, string | null>();
  for (const p of pausadas) porSerie.set(p.serie_id, porSerie.get(p.serie_id) ?? p.titulo);
  if (porSerie.size === 0) return "";
  if (porSerie.size > 1) return ` Se quitaron ${porSerie.size} suplencias.`;
  const [titulo] = porSerie.values();
  return titulo ? ` Se quitó la suplencia de «${titulo}».` : " Se quitó 1 suplencia.";
}

/** El 422 de `suplencias` al cambiar fechas: una que se eligió a mano ya no puede cubrir. */
const AVISO_SUPLENCIAS = "Una suplente ya no puede cubrir en las fechas nuevas: ajústalas en «Suplencias» y vuelve a intentarlo.";

/**
 * Cambiar las fechas de una aprobada. Si no ha empezado, «Desde» y «Hasta» como al registrarla;
 * si ya empezó, solo se acorta: «Hasta» entre hoy y el fin que tenía (para que termine antes de
 * hoy está *Cancelar*). El `PUT` lleva la lista completa de suplencias, así que antes se piden
 * las de hoy en adelante y se mandan tal como están (`suplenciasVigentes`); la versión es la de
 * la lista, para que un cambio de otra persona dé 409.
 */
function FormularioFechas({ ausencia: a, equipo, hoy, titulo, alGuardar, alRecargar, alCancelar, sucio }: PropsFechas) {
  const id = useId();
  const empezada = a.desde <= hoy;
  const [desde, setDesde] = useState(a.desde);
  const [hasta, setHasta] = useState(a.hasta);
  useMarcarSucio(sucio, desde !== a.desde || hasta !== a.hasta);
  const [enviando, setEnviando] = useState(false);
  const [conflicto, setConflicto] = useState<string | null>(null);
  const salida = useCancelar(sucio, alCancelar, enviando);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<CampoFechas>(`${id}-aviso`);
  const { refs, enfocar } = useFoco<CampoFechas | "aviso">();

  function validar(): Partial<Record<CampoFechas, string>> {
    if (!empezada) {
      if (!fechaValida(desde)) return { desde: "Escribe la fecha en que empieza." };
      if (desde < hoy) return { desde: "No puede empezar antes de hoy." };
    }
    if (!fechaValida(hasta)) return { hasta: "Escribe la fecha en que termina." };
    if (empezada) {
      if (hasta > a.hasta) return { hasta: "Ya empezó: solo se puede acortar, no alargar." };
      if (hasta < hoy) return { hasta: "Para que termine antes de hoy, cancélala." };
    } else {
      if (hasta < desde) return { hasta: "«Hasta» no puede ser anterior a «Desde»." };
      if (diasEntre(desde, hasta) + 1 > DIAS_MAXIMOS) return { hasta: `Una ausencia dura hasta ${DIAS_MAXIMOS} días.` };
    }
    if (desde === a.desde && hasta === a.hasta) return { hasta: "Son las mismas fechas que ya tiene." };
    return {};
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const mal = validar();
    const primero = Object.keys(mal)[0] as CampoFechas | undefined;
    if (primero) {
      errores.mostrarErrores(mal);
      enfocar(primero);
      return;
    }
    enVuelo.current = true;
    setEnviando(true);
    setConflicto(null);
    try {
      const { actividades } = await actividadesDeAusencia(a.id);
      const suplencias = suplenciasVigentes(actividades, equipo);
      const quitadas = actividades
        .filter((x) => x.suplente_id !== null && !suplencias.some((s) => s.serie_id === x.serie_id))
        .map((x) => ({ serie_id: x.serie_id, titulo: x.titulo }));
      alGuardar(await guardarAusencia(a.id, { version: a.version, ...(empezada ? {} : { desde }), hasta, suplencias }), quitadas);
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      const campo = (["desde", "hasta"] as const).find((c) => c === error.campo);
      if (error.estado === 409 || error.estado === 404) {
        errores.limpiar();
        setConflicto(error.mensaje);
      } else if (error.estado === 422 && campo && !(empezada && campo === "desde")) {
        errores.mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else {
        errores.mostrarAviso({ titulo: error.estado === 422 && error.campo === "suplencias" ? AVISO_SUPLENCIAS : motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <>
    <form className="cuenta-formulario" noValidate aria-label={titulo} onSubmit={enviar} onKeyDown={salida.alTeclear}>
      {errores.aviso && <Alerta id={`${id}-aviso`} ref={refs("aviso")} titulo={errores.aviso.titulo} />}
      <div className="ausencias__fechas">
        {!empezada && (
          <Campo
            id={`${id}-desde`}
            ref={refs("desde")}
            etiqueta="Desde"
            type="date"
            required
            autoFocus
            min={hoy}
            value={desde}
            onChange={(e) => {
              setDesde(e.target.value);
              errores.alCambiar("desde");
            }}
            {...errores.deCampo("desde")}
          />
        )}
        <Campo
          id={`${id}-hasta`}
          ref={refs("hasta")}
          etiqueta="Hasta"
          type="date"
          required
          autoFocus={empezada}
          min={empezada ? hoy : desde || hoy}
          max={empezada ? a.hasta : undefined}
          value={hasta}
          ayuda={empezada ? "Ya empezó: el inicio no cambia y solo se puede acortar." : `De 1 a ${DIAS_MAXIMOS} días, los dos incluidos.`}
          onChange={(e) => {
            setHasta(e.target.value);
            errores.alCambiar("hasta");
          }}
          {...errores.deCampo("hasta")}
        />
      </div>
      {conflicto && <AvisoConflicto mensaje={conflicto} alRecargar={alRecargar} />}
      <div className="formulario__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Guardando…" : "Guardar fechas"}
        </Boton>
        <Boton variante="texto" disabled={enviando} onClick={salida.cancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
    {salida.dialogo}
    </>
  );
}

type CampoRegistro = "usuario_id" | "desde" | "hasta" | "nota";

interface PropsRegistro {
  sucio: Sucio;
  /** Quién puede ausentarse: el equipo, sin quien registra. */
  personas: Persona[];
  hoy: string;
  alRegistrar(ausencia: Ausencia): void;
  alCancelar(): void;
}

/** Registrar ausencia: persona, desde, hasta y nota. Errores 422 junto a su campo. */
function FormularioRegistro({ personas, hoy, alRegistrar, alCancelar, sucio }: PropsRegistro) {
  const id = useId();
  const [usuario, setUsuario] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [nota, setNota] = useState("");
  useMarcarSucio(sucio, usuario !== "" || desde !== "" || hasta !== "" || nota !== "");
  const [enviando, setEnviando] = useState(false);
  const salida = useCancelar(sucio, alCancelar, enviando);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<CampoRegistro>(`${id}-aviso`);
  const { refs, enfocar } = useFoco<CampoRegistro | "aviso">();

  function validar(): Partial<Record<CampoRegistro, string>> {
    if (!usuario) return { usuario_id: "Elige a la persona." };
    if (!fechaValida(desde)) return { desde: "Escribe la fecha en que empieza." };
    if (desde < hoy) return { desde: "No puede empezar antes de hoy." };
    if (!fechaValida(hasta)) return { hasta: "Escribe la fecha en que termina." };
    if (hasta < desde) return { hasta: "«Hasta» no puede ser anterior a «Desde»." };
    if (diasEntre(desde, hasta) + 1 > DIAS_MAXIMOS) return { hasta: `Una ausencia dura hasta ${DIAS_MAXIMOS} días.` };
    return {};
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const mal = validar();
    const primero = Object.keys(mal)[0] as CampoRegistro | undefined;
    if (primero) {
      errores.mostrarErrores(mal);
      enfocar(primero);
      return;
    }
    const limpia = nota.trim();
    enVuelo.current = true;
    setEnviando(true);
    try {
      alRegistrar(await crearAusencia({ usuario_id: Number(usuario), desde, hasta, ...(limpia ? { nota: limpia } : {}) }));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      const campo = (["usuario_id", "desde", "hasta", "nota"] as const).find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        errores.mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else {
        errores.mostrarAviso({ titulo: motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <>
    <form className="cuenta-formulario" noValidate aria-label="Registrar ausencia" onSubmit={enviar} onKeyDown={salida.alTeclear}>
      {errores.aviso && <Alerta id={`${id}-aviso`} ref={refs("aviso")} titulo={errores.aviso.titulo} />}
      <CampoSeleccion
        id={`${id}-persona`}
        ref={refs("usuario_id")}
        etiqueta="Persona"
        value={usuario}
        autoFocus
        onChange={(e) => {
          setUsuario(e.target.value);
          errores.alCambiar("usuario_id");
        }}
        {...errores.deCampo("usuario_id")}
      >
        <option value="" disabled>
          Elige a alguien
        </option>
        {personas.map((p) => (
          <option key={p.id} value={p.id}>
            {p.nombre}
          </option>
        ))}
      </CampoSeleccion>
      <div className="ausencias__fechas">
        <Campo
          id={`${id}-desde`}
          ref={refs("desde")}
          etiqueta="Desde"
          type="date"
          required
          min={hoy}
          value={desde}
          onChange={(e) => {
            setDesde(e.target.value);
            errores.alCambiar("desde");
          }}
          {...errores.deCampo("desde")}
        />
        <Campo
          id={`${id}-hasta`}
          ref={refs("hasta")}
          etiqueta="Hasta"
          type="date"
          required
          min={desde || hoy}
          value={hasta}
          ayuda={`De 1 a ${DIAS_MAXIMOS} días, los dos incluidos.`}
          onChange={(e) => {
            setHasta(e.target.value);
            errores.alCambiar("hasta");
          }}
          {...errores.deCampo("hasta")}
        />
      </div>
      <CampoArea
        id={`${id}-nota`}
        ref={refs("nota")}
        etiqueta="Nota (opcional)"
        rows={2}
        maxLength={TEXTO_MAXIMO}
        value={nota}
        ayuda={AYUDA_SENSIBLE_AUSENCIA}
        onChange={(e) => {
          setNota(e.target.value);
          errores.alCambiar("nota");
        }}
        {...errores.deCampo("nota")}
      />
      <div className="formulario__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Registrando…" : "Registrar"}
        </Boton>
        <Boton variante="texto" disabled={enviando} onClick={salida.cancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
    {salida.dialogo}
    </>
  );
}

interface PropsRechazo {
  ausencia: Ausencia;
  alRechazar(ausencia: Ausencia): void;
  /** Un 409 o un 404: cerrar y volver a pedir la lista. */
  alRecargar(): void;
  alCerrar(): void;
}

/** Rechazar una solicitud, con motivo opcional. */
function DialogoRechazo({ ausencia: a, alRechazar, alRecargar, alCerrar }: PropsRechazo) {
  const id = useId();
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [conflicto, setConflicto] = useState<string | null>(null);
  const errores = useErroresDeCampo<"motivo">(`${id}-aviso`);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando) return;
    const limpio = motivo.trim();
    errores.limpiar();
    setConflicto(null);
    setEnviando(true);
    try {
      alRechazar(await rechazarAusencia(a.id, { version: a.version, ...(limpio ? { motivo: limpio } : {}) }));
    } catch (causa) {
      const error = aErrorApi(causa);
      setEnviando(false);
      if (error.estado === 401) return alCerrar();
      if (error.estado === 409 || error.estado === 404) setConflicto(error.mensaje);
      else if (error.estado === 422 && error.campo === "motivo") errores.mostrarErrores({ motivo: error.mensaje });
      else errores.mostrarAviso({ titulo: motivoDelFallo(error) });
    }
  }

  return (
    <Modal rol="dialog" idTitulo={`${id}-titulo`} alCancelar={() => !enviando && alCerrar()} protegido={motivo.trim() !== ""}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        Rechazar la ausencia de {a.nombre}
      </h2>
      <div className="dialogo__actividad">
        <p className="dialogo__actividad-titulo">{periodoAusencia(a.desde, a.hasta)}</p>
        {a.nota && <p className="dialogo__actividad-fecha">Nota: {a.nota}</p>}
      </div>
      <form className="dialogo__formulario" noValidate onSubmit={enviar}>
        {errores.aviso && <Alerta id={`${id}-aviso`} titulo={errores.aviso.titulo} />}
        {conflicto && <AvisoConflicto mensaje={conflicto} alRecargar={alRecargar} />}
        <CampoArea
          id={`${id}-motivo`}
          etiqueta="Motivo (opcional)"
          rows={3}
          maxLength={TEXTO_MAXIMO}
          value={motivo}
          ayuda={AYUDA_SENSIBLE_AUSENCIA}
          onChange={(e) => {
            setMotivo(e.target.value);
            errores.alCambiar("motivo");
          }}
          {...errores.deCampo("motivo")}
        />
        <div className="dialogo__acciones">
          <Boton variante="secundario" disabled={enviando} onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={enviando}>
            {enviando ? "Rechazando…" : "Rechazar"}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}
