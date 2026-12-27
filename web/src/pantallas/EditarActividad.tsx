import { type FormEvent, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { cortarSerie, type DetalleSerie, editarSerie, fechaDeHoy } from "../api/actividades";
import { aErrorApi } from "../api/cliente";
import { Boton } from "../componentes/Boton";
import { Campo } from "../componentes/Campo";
import { DialogoDescartar } from "../componentes/DialogoDescartar";
import { type Volver, volverDe } from "../componentes/volver";
import { fechaTecleada } from "../componentes/DialogoPosponer";
import { Cargando, Fallo } from "../componentes/EstadoVista";
import { FormularioActividad, type GrupoFormulario } from "../componentes/FormularioActividad";
import { Icono } from "../componentes/Icono";
import { camposRegla, estadoDeSerie } from "../componentes/regla";
import { Nota } from "../componentes/Nota";
import { useFoco } from "../componentes/useFoco";
import { unirNombres } from "../componentes/aCargo";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { useSesion } from "../sesion/ProveedorSesion";
import { AvisoConflicto } from "./administracion/Suplencias";
import { NoEncontrada } from "./DetalleActividad";
import { sumarDias } from "../fechas";
import { fechasEnTexto } from "./detalle/fechasEnTexto";
import { useDetalle } from "./detalle/useDetalle";
import { cambiosToda, corteSinCambios, fusionarEscrito, notaCorteACargo, pedidoCorte, valoresDeSerie } from "./edicionSerie";
import type { Valores } from "./nuevaSerie";
import { Alerta } from "../componentes/Alerta";

type Modo = "toda" | "desde";

/** Qué bloques del formulario se ven en cada modo. */
const GRUPOS: Record<Modo, readonly GrupoFormulario[]> = {
  toda: ["datos", "clasificacion", "subtareas"],
  desde: ["responsable", "cuando"],
};

const MODOS: Record<Modo, { titulo: string; texto: string }> = {
  toda: { titulo: "Toda la actividad", texto: "Título, descripción, categoría, prioridad y subtareas. Las fechas no cambian." },
  desde: { titulo: "Desde una fecha en adelante", texto: "Quién la lleva, regla, hora, duración y arrastre. Lo anterior a esa fecha queda como estaba." },
};

const SIN_CAMBIOS = "No hay cambios que guardar.";
const CONFLICTO = "Alguien más cambió esta actividad mientras la editabas y tus cambios no se guardaron. Se cargó lo más reciente y lo que escribiste sigue aquí: revisa y vuelve a guardar.";
const CONFLICTO_SIN_RECARGA = "Alguien más cambió esta actividad mientras la editabas y tus cambios no se guardaron. No se pudo cargar lo más reciente; lo que escribiste sigue aquí.";
const FALTA_DESDE = "Indica desde qué fecha cambia.";
/** Lo más que el calendario mueve una fecha. */
const TOPE_MOVIMIENTO_DIAS = 31;

/** La ruta del detalle de `serieId`, con la fecha con que se llegó si la hay. */
const rutaDetalle = (serieId: number, fecha: string | null) => (fecha ? `/actividad/${serieId}?fecha=${fecha}` : `/actividad/${serieId}`);

/**
 * `/actividad/:id/editar[?desde=]`, en dos pasos (D2 de la maqueta): primero se elige qué se
 * cambia, sin opción preseleccionada, y "Continuar" muestra el formulario de ESE modo. "Toda la
 * actividad" edita título, descripción, categoría, prioridad y subtareas (`PATCH`); "Desde una
 * fecha en adelante", quién la lleva, la regla, la hora, la duración y el arrastre
 * (`POST …/cortar`), con la vista previa. `?desde=` (el menú de las filas) es solo una sugerencia:
 * la pregunta se hace igual y, si se elige el segundo modo, esa fecha queda propuesta.
 * Si se llegó desde el detalle de una fecha (`state.fecha`), se vuelve a ella.
 */
export function EditarActividad() {
  const { id } = useParams();
  const serieId = Number(id);
  const ubicacion = useLocation();
  const fechaDetalle = (ubicacion.state as { fecha?: string } | null)?.fecha ?? null;
  // El "Volver" del detalle se conserva de ida y vuelta (calendario, seguimiento…).
  const volverDetalle = volverDe(ubicacion.state);
  const { carga, cargar } = useDetalle(serieId, null);

  const volver = (
    <Link className="volver" to={rutaDetalle(serieId, fechaDetalle)} state={{ volver: volverDetalle }}>
      <Icono nombre="izquierda" />
      Volver al detalle
    </Link>
  );

  if (carga.estado === "cargando") {
    return (
      <>
        {volver}
        <div className="hoja">
          <h1 className="separador__pestana">Editar actividad</h1>
          <div className="hoja__tarjeta">
            <Cargando texto="Cargando la actividad…" />
          </div>
        </div>
      </>
    );
  }
  if (carga.estado === "error") {
    if (carga.error.estado === 404) return <NoEncontrada />;
    return (
      <>
        {volver}
        <Fallo titulo="No se pudo cargar la actividad." error={carga.error} alReintentar={() => void cargar(false)} />
      </>
    );
  }
  const { detalle } = carga;
  if (!detalle.permisos.editar || detalle.serie.eliminada) {
    return (
      <>
        {volver}
        <div className="hoja">
          <h1 className="separador__pestana">Editar actividad</h1>
          <div className="hoja__tarjeta">
            <p>{detalle.serie.eliminada ? "Esta actividad está eliminada: ya no se puede editar." : "No puedes editar esta actividad."}</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {volver}
      <Edicion detalle={detalle} fechaDetalle={fechaDetalle} volver={volverDetalle} recargar={() => cargar(true)} />
    </>
  );
}

interface PropsEdicion {
  detalle: DetalleSerie;
  /** La fecha del detalle desde el que se llegó (a ella se vuelve). */
  fechaDetalle: string | null;
  /** El "Volver" del detalle, para devolvérselo al regresar. */
  volver: Volver;
  /** Vuelve a pedir el detalle sin pasar por "Cargando" (tras un 409); `true` si lo trajo. */
  recargar(): Promise<boolean>;
}

function Edicion({ detalle, fechaDetalle, volver, recargar }: PropsEdicion) {
  const { serie } = detalle;
  const navegar = useNavigate();
  const { yo } = useSesion();
  const { personas } = useAlcance();
  const [parametros] = useSearchParams();
  const unica = serie.regla_tipo === "unica";
  // La última fecha puede tocar después del fin, y desde ese día todavía se puede cortar.
  const seMueve = serie.si_no_habil === "siguiente" || serie.si_no_habil === "anterior";
  // Si entre las próximas está la que cae en el fin, es la última: se sabe hasta qué día toca. Las
  // próximas solas no bastan: lo que deja en pausa una ausencia no sale en ellas.
  const ultima = detalle.proximas_detalle.find((p) => p.original === serie.fecha_fin);
  // Si se adelantó, el fin queda después del día en que toca y la API también lo admite.
  const ultimoDesde =
    ultima && serie.fecha_fin
      ? [ultima.fecha, serie.fecha_fin].sort()[1]
      : serie.fecha_fin && seMueve
        ? sumarDias(serie.fecha_fin, TOPE_MOVIMIENTO_DIAS)
        : (serie.fecha_fin ?? undefined);
  const desdeUrl = parametros.get("desde");
  // Siempre se pregunta primero qué se cambia, sin modo elegido (también con `?desde=`).
  const [paso, setPaso] = useState<"elegir" | "editar">("elegir");
  const [modo, setModo] = useState<Modo | null>(null);
  // Por defecto: la de `?desde=`, la fecha desde la que se abrió el detalle, u hoy. Una actividad
  // de una sola vez solo se cambia desde su fecha.
  const [desde, setDesde] = useState(unica ? serie.fecha_inicio : (desdeUrl ?? fechaDetalle ?? fechaDeHoy()));
  const [errorModo, setErrorModo] = useState<string | null>(null);
  const [errorDesde, setErrorDesde] = useState<string | null>(null);
  // Tras un 409 el formulario se monta de nuevo con lo más reciente y, encima, lo que la persona
  // había cambiado (sin cambiar de modo ni fecha).
  const [vuelta, setVuelta] = useState(0);
  // El aviso de un 409: con lo más reciente ya cargado, o sin poder cargarlo.
  const [conflicto, setConflicto] = useState<"recargado" | "sin-recarga" | null>(null);
  // Lo que había antes del 409 y lo escrito encima.
  const [previo, setPrevio] = useState<{ base: ReturnType<typeof valoresDeSerie>; escrito: Valores } | null>(null);
  const [sinCambios, setSinCambios] = useState(false);
  const [descartando, setDescartando] = useState(false);
  // La única región viva de la pantalla.
  const [anuncio, setAnuncio] = useState("");
  const { refs, enfocar } = useFoco<"toda" | "desde" | "campo-desde" | "cambiar" | "conflicto">();
  // Lo que hay escrito en el formulario: para saber si "Cambiar" descarta algo.
  const escrito = useRef<Valores | null>(null);

  // Cada formulario arranca de la serie tal como está (sin nada de otro modo).
  const base = useMemo(() => valoresDeSerie(detalle), [detalle]);
  const { valores, idsServidor } = base;
  const recuperado = useMemo(() => (previo && modo ? fusionarEscrito(previo.base, previo.escrito, base, modo) : null), [previo, base, modo]);

  const hayCambios = () => {
    const v = escrito.current;
    if (!v || !modo) return false;
    return modo === "toda" ? Object.keys(cambiosToda(detalle, v, idsServidor)).length > 0 : !corteSinCambios(pedidoCorte(serie, v, desde));
  };

  const errorEnDesde = (mensaje: string) => {
    setErrorDesde(mensaje);
    enfocar("campo-desde");
  };

  function continuar(evento: FormEvent) {
    evento.preventDefault();
    if (!modo) {
      setErrorModo("Elige qué quieres cambiar.");
      return enfocar("toda");
    }
    if (modo === "desde" && !desde) return errorEnDesde(FALTA_DESDE);
    setPaso("editar");
  }

  /** Vuelve al primer paso; el formulario se desmonta y lo escrito se pierde. */
  function volverAElegir() {
    setDescartando(false);
    setPaso("elegir");
    setConflicto(null);
    setSinCambios(false);
    setPrevio(null);
    escrito.current = null;
    enfocar(modo ?? "toda");
  }

  function avisarSinCambios() {
    setSinCambios(true);
    setAnuncio(SIN_CAMBIOS);
  }

  /** Trae lo más reciente sin perder `v`; si no llega, lo escrito se queda como está. */
  async function ponerAlDia(v: Valores) {
    const antes = base;
    const recargada = await recargar();
    if (recargada) {
      setPrevio({ base: antes, escrito: v });
      setVuelta((n) => n + 1);
    }
    setSinCambios(false);
    setConflicto(recargada ? "recargado" : "sin-recarga");
    setAnuncio(recargada ? CONFLICTO : CONFLICTO_SIN_RECARGA);
    enfocar("conflicto");
  }

  async function guardar(v: Valores) {
    if (!modo) return;
    try {
      if (modo === "toda") {
        const cambios = cambiosToda(detalle, v, idsServidor);
        if (Object.keys(cambios).length === 0) return avisarSinCambios();
        await editarSerie(serie.id, cambios);
        navegar(rutaDetalle(serie.id, fechaDetalle), { state: { aviso: "Cambios guardados", volver } });
        return;
      }
      if (!desde) return errorEnDesde(FALTA_DESDE);
      const pedido = pedidoCorte(serie, v, desde);
      if (corteSinCambios(pedido)) return avisarSinCambios();
      const resultado = await cortarSerie(serie.id, pedido);
      // 201: una serie nueva desde esa fecha; 200: la misma (desde era su inicio).
      const misma = resultado.id === serie.id;
      const aviso = misma ? "Cambios guardados" : `Cambios guardados desde el ${fechaTecleada(desde)}`;
      // La fecha con que se llegó, si es de la serie que se abre. Es la original, así que se compara
      // con el inicio de la nueva: una movida puede tocar en `desde` y quedarse en la vieja, o al revés.
      const fecha = fechaDetalle && (misma || fechaDetalle >= resultado.fecha_inicio) ? fechaDetalle : null;
      navegar(rutaDetalle(resultado.id, fecha), { state: { aviso, volver } });
    } catch (causa) {
      const error = aErrorApi(causa);
      // La fecha está fuera del formulario: su error se pinta junto a ella, con fechas legibles.
      if (error.estado === 422 && error.campo === "desde") return errorEnDesde(fechasEnTexto(error.mensaje, fechaDeHoy()));
      if (error.estado === 409) return ponerAlDia(v);
      throw causa;
    }
  }

  /**
   * Con la misma regla, la API pasa a la serie nueva las fechas que tocan en `desde` o después,
   * aunque su original sea anterior: la vista previa empieza en la primera de esas. No cuenta la
   * que se queda porque otra posterior a ella toca antes de `desde` (viernes festivo que pasa al
   * lunes, con el sábado en su día): empezar ahí listaría fechas anteriores a `desde`.
   */
  const inicioDeVista = (regla: Valores["regla"]) => {
    if (JSON.stringify(camposRegla(regla)) !== JSON.stringify(camposRegla(estadoDeSerie(serie)))) return undefined;
    const seQueda = (original: string) => detalle.proximas_detalle.some((o) => o.original > original && o.fecha < desde);
    const originales = detalle.proximas_detalle.filter((p) => p.original < desde && p.fecha >= desde && !seQueda(p.original)).map((p) => p.original);
    return originales.sort()[0];
  };

  const campoDesde = (
    <Campo
      id="editar-desde"
      ref={refs("campo-desde")}
      etiqueta="Desde"
      type="date"
      required
      readOnly={unica}
      min={serie.fecha_inicio}
      max={ultimoDesde}
      value={desde}
      ayuda={unica ? "Una actividad de una sola vez solo se puede cambiar desde su fecha." : undefined}
      error={errorDesde ?? undefined}
      onChange={(e) => {
        setDesde(e.target.value);
        setErrorDesde(null);
      }}
    />
  );

  const region = (
    <p className="solo-lector" role="status">
      {anuncio}
    </p>
  );

  if (paso === "elegir" || !modo) {
    return (
      <>
        {region}
        <div className="hoja">
          <h1 className="separador__pestana" id="editar-encabezado">
            Editar actividad
          </h1>
          <form className="hoja__tarjeta formulario" aria-labelledby="editar-encabezado" noValidate onSubmit={continuar}>
            <p className="detalle__titulo editar__titulo">{serie.titulo}</p>
            <fieldset className="alternativas" aria-describedby={errorModo ? "editar-modo-error" : undefined}>
              <legend className="campo__etiqueta">¿Qué quieres cambiar?</legend>
              {(["toda", "desde"] as const).map((opcion) => (
                <div className="alternativa" key={opcion}>
                  <input
                    ref={refs(opcion)}
                    type="radio"
                    name="editar-modo"
                    id={`editar-modo-${opcion}`}
                    checked={modo === opcion}
                    onChange={() => {
                      setModo(opcion);
                      setErrorModo(null);
                    }}
                    aria-describedby={`editar-modo-${opcion}-texto`}
                  />
                  <label className="alternativa__titulo" htmlFor={`editar-modo-${opcion}`}>
                    {MODOS[opcion].titulo}
                  </label>
                  <p className="alternativa__texto" id={`editar-modo-${opcion}-texto`}>
                    {MODOS[opcion].texto}
                  </p>
                  {opcion === "desde" && modo === "desde" && <div className="alternativa__extra">{campoDesde}</div>}
                </div>
              ))}
              {errorModo && (
                <p className="campo__error" id="editar-modo-error">
                  <Icono nombre="alerta" chico />
                  {errorModo}
                </p>
              )}
            </fieldset>
            <div className="formulario__acciones">
              <Boton type="submit">Continuar</Boton>
              <Boton variante="texto" onClick={() => navegar(rutaDetalle(serie.id, fechaDetalle), { state: { volver } })}>
                Cancelar
              </Boton>
            </div>
          </form>
        </div>
      </>
    );
  }

  const cabecera = (
    <>
      <p className="detalle__titulo editar__titulo">{serie.titulo}</p>
      <div className="editar__modo">
        <div className="editar__modo-texto">
          <p className="campo__etiqueta">Qué cambias</p>
          <p className="editar__modo-nombre" id="editar-modo-elegido">
            {MODOS[modo].titulo}
          </p>
        </div>
        <Boton
          variante="texto"
          ref={refs("cambiar")}
          aria-describedby="editar-modo-elegido"
          onClick={() => {
            if (hayCambios()) setDescartando(true);
            else volverAElegir();
          }}
        >
          Cambiar
        </Boton>
      </div>
      {modo === "desde" && campoDesde}
      {conflicto && (
        <div className="editar__conflicto" ref={refs("conflicto")} tabIndex={-1}>
          {conflicto === "sin-recarga" ? (
            <AvisoConflicto anunciar={false} mensaje={CONFLICTO_SIN_RECARGA} alRecargar={() => void ponerAlDia(escrito.current ?? valores)} />
          ) : (
            <Alerta id="editar-conflicto" titulo={CONFLICTO} anunciar={false}>
              {recuperado && recuperado.cambiados.length > 0 && <p>{`Mientras tanto cambiaron ${unirNombres(recuperado.cambiados)}.`}</p>}
              <Boton
                variante="texto"
                onClick={() => {
                  setConflicto(null);
                  enfocar("cambiar");
                }}
              >
                Cerrar aviso
              </Boton>
            </Alerta>
          )}
        </div>
      )}
    </>
  );

  return (
    <>
      {region}
      <FormularioActividad
        key={`${modo}-${vuelta}`}
        titulo="Editar actividad"
        valoresIniciales={valores}
        grupos={GRUPOS[modo]}
        textoBoton={() => "Guardar cambios"}
        alEnviar={guardar}
        alCancelar={() => navegar(rutaDetalle(serie.id, fechaDetalle), { state: { volver } })}
        cabecera={cabecera}
        valoresRecuperados={recuperado?.valores}
        notaAcciones={sinCambios && <Nota>{SIN_CAMBIOS}</Nota>}
        categoriaGuardada={serie.categoria}
        aCargoGuardado={serie.a_cargo.tipo === "personas" ? serie.a_cargo.personas : undefined}
        inicioFijo={modo === "desde" ? desde : undefined}
        finGuardado={modo === "desde" ? serie.fecha_fin : undefined}
        inicioDeVista={modo === "desde" ? inicioDeVista : undefined}
        notaACargo={(v) => {
          if (modo !== "desde" || !desde) return null;
          const nota = notaCorteACargo(serie, v, desde, yo?.id ?? 0, personas);
          // Siempre montada (vacía sin corte): así la nota se anuncia al aparecer o cambiar.
          return (
            <div aria-live="polite" data-testid="nota-corte-vivo">
              {nota && <NotaCorte {...nota} />}
            </div>
          );
        }}
        avisoSubtareas={modo === "toda" ? "Al quitar una subtarea se pierden sus marcas de hecha." : undefined}
        alCambiarValores={(v) => {
          // Lo primero que avisa es el arranque: aún no hay nada que descartar.
          escrito.current = v;
          setSinCambios(false);
        }}
      />
      {descartando && (
        // "Cambiar" con cambios sin guardar: lo dice antes de descartarlos.
        <DialogoDescartar
          titulo="¿Descartar los cambios?"
          texto="Lo que cambiaste aquí todavía no se guardó. Si eliges otra cosa que cambiar, se pierde."
          quedarse="Seguir aquí"
          descartar="Descartar cambios"
          alQuedarse={() => setDescartando(false)}
          alDescartar={volverAElegir}
        />
      )}
    </>
  );
}

/**
 * Al cambiar quién la lleva se corta la serie: desde cuándo la lleva quién, cómo queda lo
 * anterior y a quién le llega aviso (decisión 12 de la maqueta). Informativa, no ámbar.
 */
function NotaCorte({ desde, ahora, hasta, antes, aviso }: NonNullable<ReturnType<typeof notaCorteACargo>>) {
  return (
    <Nota clase="a-cargo__corte">
      Desde el{" "}
      <time className="registro" dateTime={desde}>
        {fechaTecleada(desde)}
      </time>{" "}
      {ahora}.{" "}
      {hasta && (
        <>
          Hasta el{" "}
          <time className="registro" dateTime={hasta}>
            {fechaTecleada(hasta)}
          </time>{" "}
          queda como estaba: {antes}.{" "}
        </>
      )}
      {aviso}
    </Nota>
  );
}
