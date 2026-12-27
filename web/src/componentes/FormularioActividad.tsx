import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { useAlcance } from "../alcance/ProveedorAlcance";
import { type CategoriaItem, fechaDeHoy, type Prioridad } from "../api/actividades";
import { aErrorApi } from "../api/cliente";
import { type Festivo, festivosEntre } from "../api/festivos";
import { fechaCompleta, fechaValida } from "../fechas";
import { asignando as estaAsignando, type NombreCampo, ORDEN, PLAZO_TOPE, plazoDe, textoPlazoMaximo, validarLocal, type Valores } from "../pantallas/nuevaSerie";
import { useSesion } from "../sesion/ProveedorSesion";
import { Alerta } from "./Alerta";
import { BloqueACargo } from "./BloqueACargo";
import { Boton } from "./Boton";
import { Campo, CampoArea, CampoSeleccion } from "./Campo";
import { ConstructorRegla, rebasaElFinGuardado } from "./ConstructorRegla";
import { DialogoDescartar } from "./DialogoDescartar";
import { EditorSubtareas, subtareaNueva } from "./EditorSubtareas";
import { Cargando } from "./EstadoVista";
import { Icono } from "./Icono";
import { claseCategoria } from "./Jinete";
import { Nota } from "./Nota";
import { arrastrePorDefecto, type EstadoRegla, reglaInicial, siNoHabilPorDefecto } from "./regla";
import { AYUDA_SENSIBLE } from "./textos";
import { useCategoriasEquipo } from "./useCategoriasEquipo";
import { useErroresDeCampo } from "./useErroresDeCampo";
import { useFoco } from "./useFoco";
import { Casilla } from "./Casilla";

const ID_AVISO = "nueva-aviso";

/**
 * Los bloques del formulario que una pantalla puede mostrar. `responsable` ("A cargo de") y `clasificacion`
 * (categoría y prioridad) comparten el grupo "Quién y cómo" cuando van los dos.
 */
export type GrupoFormulario = "datos" | "responsable" | "clasificacion" | "cuando" | "subtareas";

/** En qué bloque está cada campo: solo se valida lo que se ve. */
const GRUPO_DE_CAMPO: Record<NombreCampo, GrupoFormulario> = {
  titulo: "datos",
  descripcion: "datos",
  a_cargo: "responsable",
  categoria_id: "clasificacion",
  prioridad: "clasificacion",
  hora: "cuando",
  duracion_min: "cuando",
  regla_tipo: "cuando",
  regla_posicion: "cuando",
  regla_dias_semana: "cuando",
  regla_dia_mes: "cuando",
  regla_mes: "cuando",
  regla_intervalo: "cuando",
  si_no_habil: "cuando",
  fecha_inicio: "cuando",
  fecha_fin: "cuando",
  plazo_dias: "cuando",
  arrastrar: "cuando",
  subtareas: "subtareas",
};

const PRIORIDADES: { valor: Prioridad; texto: string }[] = [
  { valor: "alta", texto: "Alta" },
  { valor: "media", texto: "Media" },
  { valor: "baja", texto: "Baja" },
];

interface Props {
  /** Encabezado de la hoja; también nombra al formulario. */
  titulo: string;
  /** Los valores con que arranca (solo se leen al montar). */
  valoresIniciales: Valores;
  /** Qué bloques se muestran. */
  grupos: readonly GrupoFormulario[];
  /** Texto del botón de enviar; `asignando`: no la lleva solo quien escribe. */
  textoBoton(asignando: boolean): string;
  /** Guarda lo escrito. Si rechaza, el error se lleva a su campo o a un aviso general. */
  alEnviar(valores: Valores): Promise<void>;
  alCancelar(): void;
  /** Lo que va al principio de la hoja, antes de los campos (p. ej. qué se edita). */
  cabecera?: ReactNode;
  /** La fecha de inicio la fija la pantalla: no se muestra su campo y es la de la vista previa. */
  inicioFijo?: string;
  /** Al cortar, el fin que ya tiene la serie (el inicio fijo puede rebasarlo). */
  finGuardado?: string | null;
  /** Al cortar, desde dónde pregunta la vista previa con esa regla, si no es desde el inicio. */
  inicioDeVista?(regla: EstadoRegla): string | undefined;
  /** Aviso bajo el editor de subtareas. */
  avisoSubtareas?: string;
  /** Avisa de lo que hay escrito cada vez que cambia (p. ej. para saber si hay cambios sin guardar). */
  alCambiarValores?(valores: Valores): void;
  /**
   * La categoría que ya tiene la actividad (al editar). Si no es de las del equipo actual del
   * responsable (cambió de equipo), se ofrece igual, "(de otro equipo)", y no se quita sola.
   */
  categoriaGuardada?: CategoriaItem | null;
  /** Lo que va al final de "A cargo de" según lo elegido (en Editar, qué pasa al cortar). */
  notaACargo?(valores: Valores): ReactNode;
  /** Quién la lleva ya (al editar), con sus nombres: los de quien ya no está en el equipo. */
  aCargoGuardado?: { id: number; nombre: string }[];
  /** Lo que se dice junto a los botones (donde se ve al pulsar "Guardar"). */
  notaAcciones?: ReactNode;
  /**
   * Lo que la persona ya tenía escrito (tras un conflicto): el formulario arranca con ello y
   * cuenta como sin guardar frente a `valoresIniciales`.
   */
  valoresRecuperados?: Valores;
  /**
   * Clave de `sessionStorage` donde se guarda el borrador mientras haya cambios. Se borra al
   * guardar o al salir a propósito; si la pantalla se cierra sola, se recupera al volver.
   */
  borrador?: string;
}

/**
 * El borrador con un inicio que ya pasó (se dejó a medias otro día), llevado a hoy. De la regla,
 * lo que salía de la fecha anterior sale de la nueva; lo que la persona eligió se queda.
 */
function alDia(v: Valores, hoy: string): Valores {
  if (!fechaValida(v.fechas.inicio) || v.fechas.inicio >= hoy) return v;
  const antes = reglaInicial(v.fechas.inicio);
  const ahora = reglaInicial(hoy);
  const regla = { ...v.regla };
  if (regla.diaMes === antes.diaMes) regla.diaMes = ahora.diaMes;
  if (regla.posicion === antes.posicion) regla.posicion = ahora.posicion;
  if (regla.diaPosicion === antes.diaPosicion) regla.diaPosicion = ahora.diaPosicion;
  if (regla.mes === antes.mes) regla.mes = ahora.mes;
  return { ...v, regla, fechas: { ...v.fechas, inicio: hoy } };
}

/** El borrador guardado, con filas de subtareas nuevas (sus `id` son de esta carga). */
function leerBorrador(clave: string | undefined, base: Valores): { valores: Valores; fechaMovida: boolean } | null {
  if (!clave) return null;
  try {
    const texto = sessionStorage.getItem(clave);
    if (!texto) return null;
    const v = { ...base, ...(JSON.parse(texto) as Partial<Valores>) };
    // Un borrador de antes de este campo no lo trae.
    v.regla = { ...v.regla, siNoHabil: v.regla.siNoHabil ?? siNoHabilPorDefecto(v.regla.tipo) };
    const puesto = alDia(v, fechaDeHoy());
    return { valores: { ...puesto, subtareas: puesto.subtareas.map((s) => subtareaNueva(s.texto)) }, fechaMovida: puesto !== v };
  } catch {
    return null;
  }
}

function escribirBorrador(clave: string | undefined, v: Valores | null) {
  if (!clave) return;
  try {
    if (v) sessionStorage.setItem(clave, JSON.stringify(v));
    else sessionStorage.removeItem(clave);
  } catch {
    // Sin almacenamiento (modo privado estricto) no hay borrador.
  }
}

/** Aviso bajo un campo de texto cuando se acerca a su tope (lo que sobre al pegar se recorta). */
function cuentaDe(texto: string, maximo: number): string | undefined {
  if (texto.length < maximo * 0.9) return undefined;
  if (texto.length >= maximo) return `Llegaste al máximo de ${maximo} caracteres; lo que sobre no se escribe.`;
  return `${texto.length} de ${maximo} caracteres.`;
}

/**
 * Formulario de una actividad: datos, responsable, categoría, prioridad, horario, repetición y
 * subtareas. No sabe a dónde se envía: la pantalla que lo usa recibe los valores en `alEnviar`.
 */
export function FormularioActividad({ titulo, valoresIniciales, grupos, textoBoton, alEnviar, alCancelar, cabecera, inicioFijo, finGuardado, inicioDeVista, avisoSubtareas, alCambiarValores, categoriaGuardada = null, notaACargo, aCargoGuardado, notaAcciones, valoresRecuperados, borrador }: Props) {
  const { yo } = useSesion();
  const { personas, cargaPersonas, reintentarPersonas } = useAlcance();
  const [recuperado] = useState(() => leerBorrador(borrador, valoresIniciales));
  const [v, setV] = useState<Valores>(valoresRecuperados ?? recuperado?.valores ?? valoresIniciales);
  const [avisoBorrador, setAvisoBorrador] = useState(recuperado !== null);
  const errores = useErroresDeCampo<NombreCampo>(ID_AVISO);
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, deCampo } = errores;
  const { refs, enfocar } = useFoco<NombreCampo | "aviso">();
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  // El plazo máximo de la regla elegida, de la misma vista previa de "Próximas fechas".
  const [plazoMaximo, setPlazoMaximo] = useState<number | null>(null);
  // Lo capturado sin guardar no se pierde por un toque en la barra, "Atrás" o al cerrar la
  // pestaña: se pregunta antes. Solo cuenta lo que tocó la persona y difiere de lo de inicio.
  const [tocado, setTocado] = useState(valoresRecuperados !== undefined || recuperado !== null);
  const sinGuardar = tocado && JSON.stringify(v) !== JSON.stringify(valoresIniciales);
  const protegido = useRef(false);
  protegido.current = sinGuardar;
  // Al guardar, la salida es a propósito: no se pregunta («Cancelar» sí, si hay cambios).
  const salidaPermitida = useRef(false);
  const bloqueo = useBlocker(
    ({ currentLocation, nextLocation }) => protegido.current && !salidaPermitida.current && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (!sinGuardar) return;
    const advertir = (evento: BeforeUnloadEvent) => {
      evento.preventDefault();
      // Safari y navegadores viejos solo advierten con `returnValue`.
      evento.returnValue = "";
    };
    window.addEventListener("beforeunload", advertir);
    return () => window.removeEventListener("beforeunload", advertir);
  }, [sinGuardar]);
  useEffect(() => {
    if (tocado) escribirBorrador(borrador, sinGuardar ? v : null);
  }, [borrador, tocado, sinGuardar, v]);
  // El campo de duración en sí: su `validity.badInput` se lee al enviar (con texto no numérico
  // el navegador entrega "" y ni siquiera avisa un cambio).
  const duracionRef = useRef<HTMLInputElement | null>(null);
  const refDuracion = refs("duracion_min");
  const refDuracionDoble = useCallback(
    (el: HTMLInputElement | null) => {
      duracionRef.current = el;
      refDuracion(el);
    },
    [refDuracion],
  );
  // Igual con los días para terminarla: "3 días" llega como "" y valdría como 1 sin avisar.
  const plazoRef = useRef<HTMLInputElement | null>(null);
  const refPlazo = refs("plazo_dias");
  const refPlazoDoble = useCallback(
    (el: HTMLInputElement | null) => {
      plazoRef.current = el;
      refPlazo(el);
    },
    [refPlazo],
  );

  const yoId = yo?.id ?? 0;
  const equipoDe = (id: number) => (id === yoId ? (yo?.equipo_id ?? null) : (personas.find((p) => p.id === id)?.equipo_id ?? null));
  // Las categorías son las del equipo de quienes la llevan: el equipo entero, el común de las
  // personas marcadas o, si no lo hay, el del bloque.
  const equiposMarcadas = [...new Set(v.responsables.map(equipoDe))];
  const equipoActual = v.paraEquipo ? v.equipo : equiposMarcadas.length === 1 ? equiposMarcadas[0] : v.equipo;
  const nombreEquipo = equipoActual === null ? null : equipoActual === (yo?.equipo_id ?? null) ? (yo?.equipo_nombre ?? null) : (personas.find((p) => p.equipo_id === equipoActual)?.equipo_nombre ?? null);
  const categorias = useCategoriasEquipo(equipoActual);
  const hayResponsable = personas.length > 1;
  const asignando = estaAsignando(v, yoId);
  // La guardada que ya no es del equipo del responsable: se ofrece aparte y no se limpia sola.
  const ajena = categoriaGuardada && categorias.estado === "lista" && !categorias.lista.some((c) => c.id === categoriaGuardada.id) ? categoriaGuardada : null;
  const elegida = categorias.lista.find((c) => String(c.id) === v.categoria) ?? (ajena && String(ajena.id) === v.categoria ? ajena : undefined);

  // Si, ya cargadas, las categorías no incluyen la elegida (cambió el equipo), se limpia; salvo
  // la que ya tenía la actividad, que solo cambia si la persona elige otra.
  useEffect(() => {
    const guardada = categoriaGuardada ? String(categoriaGuardada.id) : null;
    if (categorias.estado === "lista" && v.categoria && v.categoria !== guardada && !categorias.lista.some((c) => String(c.id) === v.categoria)) {
      setV((actual) => ({ ...actual, categoria: "" }));
    }
  }, [categorias.estado, categorias.lista, v.categoria, categoriaGuardada]);

  const avisarValores = useRef(alCambiarValores);
  avisarValores.current = alCambiarValores;
  useEffect(() => {
    avisarValores.current?.(v);
  }, [v]);

  // Con el inicio fijado por la pantalla, es el que valen la validación, la vista previa y el envío.
  const fechas = inicioFijo === undefined ? v.fechas : { ...v.fechas, inicio: inicioFijo };

  // De una sola vez no se mueve: si su día es festivo, solo se avisa.
  const festivo = useFestivoDe(grupos.includes("cuando") && v.regla.tipo === "unica" && fechaCompleta(fechas.inicio) ? fechas.inicio : null);

  const poner = (parcial: Partial<Valores>, campo?: NombreCampo) => {
    setV((actual) => ({ ...actual, ...parcial }));
    setTocado(true);
    if (campo) alCambiar(campo);
  };

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    // Cortar en el día al que se movió la última no deja el fin "antes del inicio".
    const revisadas = rebasaElFinGuardado(fechas, finGuardado) ? { ...fechas, inicio: fechas.fin } : fechas;
    const todos = validarLocal({ ...v, fechas: revisadas, duracionIlegible: duracionRef.current?.validity.badInput ?? false, plazoIlegible: plazoRef.current?.validity.badInput ?? false, plazoMaximo });
    // Lo que no se ve no se puede corregir: solo cuentan los bloques que se muestran.
    const locales = Object.fromEntries(Object.entries(todos).filter(([campo]) => grupos.includes(GRUPO_DE_CAMPO[campo as NombreCampo]))) as typeof todos;
    mostrarErrores(locales);
    const primero = ORDEN.find((campo) => locales[campo]);
    if (primero) return enfocar(primero);

    enVuelo.current = true;
    setEnviando(true);
    // Con éxito, la pantalla navega dentro de `alEnviar`: esa salida no pregunta. Si falla, o si
    // la pantalla no navegó (p. ej. "No hay cambios que guardar"), vuelve a protegerse.
    salidaPermitida.current = true;
    try {
      await alEnviar({ ...v, fechas });
      escribirBorrador(borrador, null);
    } catch (causa) {
      const error = aErrorApi(causa);
      const campo = ORDEN.find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else if (error.estado !== 401) {
        mostrarAviso({ titulo: error.mensaje });
        enfocar("aviso");
      }
    } finally {
      salidaPermitida.current = false;
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const muestra = (g: GrupoFormulario) => grupos.includes(g);
  const conResponsable = muestra("responsable") && hayResponsable;
  // Para jefes y administración, "A cargo de" no desaparece en silencio mientras faltan las personas.
  const sinPersonas = muestra("responsable") && !hayResponsable && cargaPersonas !== "lista";
  const soloYo = !valoresIniciales.paraEquipo && valoresIniciales.responsables.length === 1 && valoresIniciales.responsables[0] === yoId;
  const conClasificacion = muestra("clasificacion");
  const ayudaCategoriaLector = categorias.estado === "lista" && categorias.lista.length > 0 && nombreEquipo ? `Las categorías de ${nombreEquipo}.` : null;
  /** `deCampo` más otro elemento que también describe al campo (una ayuda fuera de él). */
  const describir = (campo: NombreCampo, extra?: string) => {
    const base = deCampo(campo);
    return { ...base, descritoPor: [extra, base.descritoPor].filter(Boolean).join(" ") || undefined };
  };
  const errorPrioridad = deCampo("prioridad").error;
  const errorSubtareas = deCampo("subtareas").error;

  return (
    <div className="hoja">
      <h1 className="separador__pestana" id="nueva-encabezado">
        {titulo}
      </h1>
      <form className="hoja__tarjeta formulario" aria-labelledby="nueva-encabezado" noValidate onSubmit={enviar}>
        {cabecera}
        {(muestra("datos") || muestra("subtareas")) && <Nota>{AYUDA_SENSIBLE}</Nota>}
        {avisoBorrador && (
          <div className="nota nota--cerrable">
            <Icono nombre="info" />
            <span>
              Recuperamos lo que estabas escribiendo y no habías guardado.
              {recuperado?.fechaMovida && " La fecha de inicio ya pasó: ahora empieza hoy."}
            </span>
            <Boton
              variante="texto"
              onClick={() => {
                escribirBorrador(borrador, null);
                setV(valoresIniciales);
                setTocado(false);
                setAvisoBorrador(false);
              }}
            >
              Empezar de cero
            </Boton>
          </div>
        )}
        {aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}

        {muestra("datos") && (
          <div className="formulario__grupo">
            <Campo id="nueva-titulo" ref={refs("titulo")} etiqueta="Título" maxLength={200} autoComplete="off" ayuda={cuentaDe(v.titulo, 200)} value={v.titulo} onChange={(e) => poner({ titulo: e.target.value }, "titulo")} {...deCampo("titulo")} />
            <CampoArea id="nueva-descripcion" ref={refs("descripcion")} etiqueta="Descripción (opcional)" rows={3} maxLength={2000} ayuda={cuentaDe(v.descripcion, 2000)} value={v.descripcion} onChange={(e) => poner({ descripcion: e.target.value }, "descripcion")} {...deCampo("descripcion")} />
          </div>
        )}

        {muestra("cuando") && (
          <fieldset className="formulario__grupo">
            <legend className="formulario__titulo">Cuándo</legend>
            <ConstructorRegla
              junto={
                <>
                  <Campo
                    id="nueva-hora"
                    ref={refs("hora")}
                    etiqueta="Hora (opcional)"
                    type="time"
                    value={v.hora}
                    // Sin hora no hay duración: se limpia junto con ella.
                    onChange={(e) => poner(e.target.value ? { hora: e.target.value } : { hora: "", duracion: "" }, "hora")}
                    {...deCampo("hora")}
                  />
                  {v.hora && (
                    <Campo
                      id="nueva-duracion"
                      ref={refDuracionDoble}
                      // Se ve "Duración (opcional)" con "min" junto al campo; el nombre accesible dice minutos.
                      etiqueta={
                        <>
                          Duración<span className="solo-lector"> en minutos</span> (opcional)
                        </>
                      }
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={1440}
                      step={1}
                      className="campo__control--corto"
                      sufijo="min"
                      value={v.duracion}
                      onChange={(e) => poner({ duracion: e.target.value }, "duracion_min")}
                      {...describir("duracion_min", "nueva-duracion-sufijo")}
                    />
                  )}
                </>
              }
              regla={v.regla}
              alCambiarRegla={(regla) => {
                setV((actual) => ({
                  ...actual,
                  regla,
                  arrastrar: actual.arrastreTocado || regla.tipo === actual.regla.tipo ? actual.arrastrar : arrastrePorDefecto(regla.tipo),
                  // Los días escritos se conservan; al pasar a "Una sola vez" la fecha límite arranca vacía.
                  fechaLimite: regla.tipo === "unica" && actual.regla.tipo !== "unica" ? "" : actual.fechaLimite,
                }));
                // Cambiar solo la regla también es capturar algo (protege la salida).
                setTocado(true);
              }}
              fechas={fechas}
              alCambiarFechas={(nuevas) => poner({ fechas: { ...nuevas, inicio: inicioFijo === undefined ? nuevas.inicio : v.fechas.inicio } })}
              conInicio={inicioFijo === undefined}
              finGuardado={finGuardado}
              inicioDeVista={inicioDeVista?.(v.regla)}
              deCampo={(campo) => deCampo(campo as NombreCampo)}
              alTocar={(campo) => alCambiar(campo as NombreCampo)}
              refs={(nombre) => refs(nombre as NombreCampo)}
              plazo={plazoDe({ ...v, fechas })}
              alPlazoMaximo={setPlazoMaximo}
              trasFechas={
                <>
                  <div className="regla__aviso" aria-live="polite">
                    {festivo && <Nota>{`Ese día es festivo: ${festivo}`}</Nota>}
                  </div>
                  <div className="regla__fila">
                    {v.regla.tipo === "unica" ? (
                      <Campo
                        id="nueva-fecha-limite"
                        ref={refs("plazo_dias")}
                        etiqueta="Fecha límite (opcional)"
                        type="date"
                        min={fechas.inicio || undefined}
                        value={v.fechaLimite}
                        onChange={(e) => poner({ fechaLimite: e.target.value }, "plazo_dias")}
                        {...deCampo("plazo_dias")}
                      />
                    ) : (
                      <Campo
                        id="nueva-plazo"
                        ref={refPlazoDoble}
                        etiqueta="Días para terminarla (opcional)"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={plazoMaximo ?? PLAZO_TOPE}
                        step={1}
                        placeholder="1"
                        className="campo__control--corto"
                        sufijo={v.plazoDias.trim() === "1" ? "día" : "días"}
                        ayuda={`Mientras dura el plazo aparece como pendiente, no atrasada.${plazoMaximo === null ? "" : ` ${textoPlazoMaximo(plazoMaximo)}`}`}
                        value={v.plazoDias}
                        onChange={(e) => poner({ plazoDias: e.target.value }, "plazo_dias")}
                        {...describir("plazo_dias", "nueva-plazo-sufijo")}
                      />
                    )}
                  </div>
                </>
              }
            />
            <div className="opcion">
              <Casilla
                como="span"
                clase="casilla--opcion"
                ref={refs("arrastrar")}
                id="nueva-arrastrar"
                checked={v.arrastrar}
                aria-describedby="nueva-arrastrar-ayuda"
                onChange={(e) => poner({ arrastrar: e.target.checked, arrastreTocado: true }, "arrastrar")}
              />
              <div className="opcion__texto">
                <label htmlFor="nueva-arrastrar">Si se atrasa, que siga en Hoy hasta resolverla</label>
                <p className="campo__ayuda" id="nueva-arrastrar-ayuda">
                  Si no, una vez pasado su día ya no aparece.
                </p>
              </div>
            </div>
          </fieldset>
        )}

        {(conResponsable || sinPersonas || conClasificacion) && (
          <fieldset className="formulario__grupo">
            <legend className="formulario__titulo">{!conClasificacion ? "Quién" : conResponsable || sinPersonas ? "Quién y cómo" : "Categoría y prioridad"}</legend>
            {sinPersonas && cargaPersonas === "cargando" && <Cargando texto="Cargando personas…" />}
            {sinPersonas && cargaPersonas === "error" && (
              <div className="formulario__sin-personas">
                <p className="campo__error" role="alert">
                  <Icono nombre="alerta" chico />
                  {`No se pudieron cargar las personas, así que no se puede elegir a cargo de quién.${soloYo ? " Si guardas así, queda a tu cargo." : ""}`}
                </p>
                <Boton variante="secundario" aria-label="Reintentar cargar las personas" onClick={reintentarPersonas}>
                  <Icono nombre="reintentar" />
                  Reintentar
                </Boton>
              </div>
            )}
            {conResponsable && yo && (
              <BloqueACargo yo={yo} personas={personas} valores={v} poner={poner} error={deCampo("a_cargo").error} refFoco={refs("a_cargo")} nota={notaACargo?.(v)} guardadas={aCargoGuardado} />
            )}
            {conClasificacion && (
              <div className="regla__fila">
                <CampoSeleccion
                  id="nueva-categoria"
                  ref={refs("categoria_id")}
                  etiqueta="Categoría"
                  value={v.categoria}
                  disabled={categorias.estado === "sin-equipo"}
                  onChange={(e) => poner({ categoria: e.target.value }, "categoria_id")}
                  claseCaja={elegida ? "campo__seleccion--categoria" : undefined}
                  muestra={elegida && <span className={`muestra-cat ${claseCategoria(elegida)}`} aria-hidden="true" />}
                  ayuda={ayudaCategoria(categorias.estado, categorias.lista.length, categorias.reintentar)}
                  {...describir("categoria_id", ayudaCategoriaLector ? "nueva-categoria-ayuda" : undefined)}
                >
                  <option value="">Sin categoría</option>
                  {categorias.lista.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                  {ajena && <option value={ajena.id}>{`${ajena.nombre} (de otro equipo)`}</option>}
                </CampoSeleccion>
              </div>
            )}
            {conClasificacion && ayudaCategoriaLector && (
              <p className="campo__ayuda solo-lector" id="nueva-categoria-ayuda">
                {ayudaCategoriaLector}
              </p>
            )}
            {conClasificacion && (
              <fieldset className="dias" aria-describedby={errorPrioridad ? "nueva-prioridad-error" : undefined}>
                <legend className="campo__etiqueta">Prioridad</legend>
                <div className="segmentos__lista">
                  {PRIORIDADES.map(({ valor, texto }) => (
                    <label className="dias__dia" key={valor}>
                      <input ref={v.prioridad === valor ? refs("prioridad") : undefined} type="radio" name="nueva-prioridad" checked={v.prioridad === valor} onChange={() => poner({ prioridad: valor }, "prioridad")} />
                      <span className={`prioridad--${valor}`}>
                        <span className="prioridad__barras" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                        {texto}
                      </span>
                    </label>
                  ))}
                </div>
                {errorPrioridad && (
                  <p className="campo__error" id="nueva-prioridad-error" role="alert">
                    <Icono nombre="alerta" chico />
                    {errorPrioridad}
                  </p>
                )}
              </fieldset>
            )}
          </fieldset>
        )}

        {muestra("subtareas") && (
          <fieldset className="formulario__grupo" ref={refs("subtareas")} tabIndex={-1} aria-describedby={errorSubtareas ? "nueva-subtareas-error" : undefined}>
            <legend className="formulario__titulo">Subtareas</legend>
            <EditorSubtareas
              subtareas={v.subtareas}
              alCambiar={(subtareas) => poner({ subtareas }, "subtareas")}
            />
            {avisoSubtareas && <p className="campo__ayuda">{avisoSubtareas}</p>}
            {errorSubtareas && (
              <p className="campo__error" id="nueva-subtareas-error" role="alert">
                <Icono nombre="alerta" chico />
                {errorSubtareas}
              </p>
            )}
          </fieldset>
        )}

        <div className="formulario__acciones">
          {notaAcciones}
          <Boton type="submit" ocupado={enviando}>
            {enviando ? "Guardando…" : textoBoton(asignando)}
          </Boton>
          {/* Con cambios sin guardar, la salida se pregunta como cualquier otra. */}
          <Boton variante="texto" className="formulario__cancelar" disabled={enviando} onClick={alCancelar}>
            Cancelar
          </Boton>
        </div>
      </form>
      {bloqueo.state === "blocked" && (
        <DialogoDescartar
          titulo="¿Salir sin guardar?"
          texto="Lo que capturaste aquí todavía no se guardó. Si sales, se pierde."
          quedarse="Seguir aquí"
          descartar="Salir sin guardar"
          alQuedarse={() => bloqueo.reset()}
          alDescartar={() => {
            escribirBorrador(borrador, null);
            bloqueo.proceed();
          }}
        />
      )}
    </div>
  );
}

/** El nombre del festivo de `fecha`, o `null` si no lo es o no se pudo saber. */
function useFestivoDe(fecha: string | null): string | null {
  const [hallado, setHallado] = useState<Festivo | null>(null);
  useEffect(() => {
    if (!fecha) return;
    let vigente = true;
    festivosEntre(fecha, fecha).then(
      (lista) => vigente && setHallado(lista.find((f) => f.fecha === fecha) ?? null),
      // Es solo un aviso: sin la lista no se dice nada.
      () => undefined,
    );
    return () => {
      vigente = false;
    };
  }, [fecha]);
  return hallado && hallado.fecha === fecha ? hallado.nombre : null;
}

/** La ayuda bajo "Categoría" según cómo vaya la carga de las del equipo. */
function ayudaCategoria(estado: ReturnType<typeof useCategoriasEquipo>["estado"], cuantas: number, reintentar: () => void) {
  switch (estado) {
    case "sin-equipo":
      return "Sin categorías: esta persona no tiene equipo";
    case "cargando":
      return "Cargando categorías…";
    case "error":
      return (
        <>
          No se pudieron cargar las categorías. Puedes guardar sin categoría.{" "}
          <Boton variante="texto" onClick={reintentar}>
            Reintentar
          </Boton>
        </>
      );
    case "lista":
      return cuantas === 0 ? "Este equipo todavía no tiene categorías." : undefined;
  }
}
