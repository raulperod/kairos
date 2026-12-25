import { useCallback, useState } from "react";
import { type Item, marcarSubtarea as pedirSubtarea, resolverOcurrencia } from "../api/actividades";
import { aErrorApi, ErrorApi } from "../api/cliente";
import { diaSemanaCorto, fechaSinAnio } from "../fechas";
import { claveDe, type Origen } from "./useVistaHoy";

export const MENSAJE_CONFLICTO = "Alguien más cambió esta actividad. Se actualizó la lista.";
export const MENSAJE_YA_NO_EXISTE = "Esta actividad ya no está disponible. Se actualizó la lista.";
export const MENSAJE_OCUPADA = "Espera a que termine de guardarse el cambio anterior";

/** Error local (no viene de la API): la fila tiene otro cambio en vuelo y no se envió nada. */
const filaOcupada = () => new ErrorApi(0, "ocupada", MENSAJE_OCUPADA);

/**
 * Comentarios abiertos, por fila. `evidencia`: el que se ofrece al completar (se guarda con
 * `completar`); `comentar`: el que se abre desde el menú (acción `comentar`, en cualquier estado).
 * Marcar no manda comentario: la API conserva la nota que la fila ya tuviera.
 */
export type Comentarios = Record<string, { modo: ModoComentario; guardando: boolean; sucio?: boolean; abierto?: boolean }>;
export type ModoComentario = "evidencia" | "comentar";

/** Lo que `useMarcado` necesita de la lista (`useVistaHoy`) y de la pantalla. */
interface Opciones {
  modificar(clave: string, item: Item, origen: Origen): void;
  /**
   * Pone la respuesta de un `PUT` donde le toca (o la quita de Hoy). `cambiaOtras` es `false`
   * cuando el cambio no puede tocar otras fechas de la serie (una subtarea): el calendario no
   * vuelve a pedir su periodo.
   */
  colocar(clave: string, item: Item, cambiaOtras?: boolean): void;
  generacion(): number;
  vigente(generacion: number): boolean;
  delServidor(clave: string): Item | undefined;
  ocupada(clave: string): boolean;
  empezar(clave: string): void;
  terminar(clave: string): void;
  /** Vuelve a pedir la lista en silencio (tras un 409 o un 404). */
  recargar(): void;
  /** Lleva el foco al control principal de esa fila (su casilla o, sin ella, su menú). */
  enfocar(clave: string): void;
  /** Lo mismo, pero solo si el foco sigue en su comentario o en ningún control (al terminar de guardarlo). */
  enfocarSiLibre(clave: string): void;
  /**
   * El comentario de evidencia se ofrece plegado (una línea; `abrirEvidencia` lo abre): así la
   * oferta no empuja la lista y puede quedarse en varias filas a la vez.
   */
  ofertasPlegadas?: boolean;
}

const quitar = <T>(registro: Record<string, T>, clave: string) => {
  const resto = { ...registro };
  delete resto[clave];
  return resto;
};

/**
 * Al marcar otra fila se cierran los comentarios sin cambios: el que se está guardando y el que
 * tiene algo escrito se quedan. Con `plegadas`, las ofertas de evidencia vuelven a su línea.
 */
const alSeguir = (comentarios: Comentarios, plegadas: boolean): Comentarios =>
  Object.fromEntries(
    Object.entries(comentarios).flatMap(([clave, c]): [string, Comentarios[string]][] => {
      if (c.guardando || c.sucio) return [[clave, c]];
      return plegadas && c.modo === "evidencia" ? [[clave, { ...c, abierto: false }]] : [];
    }),
  );

/** Con estos fallos el cuadro de posponer u omitir se cierra (la lista se recarga o la sesión cayó). */
export const cierraElCuadro = (error: ErrorApi) => error.estado === 409 || error.estado === 404 || error.estado === 401;

/**
 * Marcar, desmarcar, comentar, posponer, omitir, reabrir y marcar subtareas.
 *
 * Marcar, reabrir una omitida y las subtareas son optimistas: la fila cambia al instante, se
 * envía el `PUT` con la `version` del item y, si la API rechaza, la fila vuelve al último estado
 * conocido del servidor con el mensaje junto a ella. Posponer, omitir y comentar esperan la
 * respuesta (su cuadro o su caja muestran "Guardando…"). Ante 409 o 404 se recarga la lista.
 * Mientras una fila guarda, no admite otro cambio.
 *
 * Cada operación anota la generación de la vista al salir: si al volver el alcance ya cambió,
 * su respuesta (o su fallo) no toca la vista nueva.
 *
 * Comentarios: uno por fila. Marcar otra fila cierra los que no tienen cambios; el que tiene algo
 * escrito (`marcarSucio`) o se está guardando sigue abierto con su texto (si falla, también).
 * `alternar` ofrece por defecto el comentario de evidencia al completar; con `ofrecerEvidencia`
 * en `false` (una casilla sin lugar para él) solo anuncia que quedó hecha.
 * Todo se anuncia por UNA región viva (`anuncio`), nombrando la fila (`etiqueta`).
 */
export function useMarcado({ modificar, colocar, generacion, vigente, delServidor, ocupada, empezar, terminar, recargar, enfocar, enfocarSiLibre, ofertasPlegadas = false }: Opciones) {
  const [guardando, setGuardando] = useState<Record<string, true>>({});
  const [mensajes, setMensajes] = useState<Record<string, string>>({});
  const [comentarios, setComentarios] = useState<Comentarios>({});
  const [anuncio, setAnuncio] = useState("");

  const empezarFila = useCallback(
    (clave: string) => {
      empezar(clave);
      setGuardando((g) => ({ ...g, [clave]: true }));
      setMensajes((m) => quitar(m, clave));
    },
    [empezar],
  );

  const terminarFila = useCallback(
    (clave: string) => {
      setGuardando((g) => quitar(g, clave));
      terminar(clave);
    },
    [terminar],
  );

  /** Mensaje del fallo junto a la fila (y recarga si la lista quedó vieja: 409, 404); nada si fue un 401. */
  const tratarFallo = useCallback(
    (error: ErrorApi, clave: string, etiqueta: string) => {
      if (error.estado === 401) return;
      const mensaje = error.estado === 409 ? MENSAJE_CONFLICTO : error.estado === 404 ? MENSAJE_YA_NO_EXISTE : error.mensaje;
      setMensajes((m) => ({ ...m, [clave]: mensaje }));
      setAnuncio(`${etiqueta}: ${mensaje}`);
      if (error.estado === 409 || error.estado === 404) recargar();
    },
    [recargar],
  );

  /**
   * Un cambio optimista: pinta `optimista`, envía y, con la respuesta, la coloca. Si falla,
   * vuelve a lo último del servidor. `alTerminar` recibe la respuesta (solo si la vista sigue).
   */
  const optimista = useCallback(
    async (item: Item, cambio: Item, enviar: () => Promise<Item>, etiqueta: string, alTerminar: (respuesta: Item) => void, alFallar?: () => void, cambiaOtras = true) => {
      const clave = claveDe(item);
      if (ocupada(clave)) return;
      const gen = generacion();
      empezarFila(clave);
      modificar(clave, cambio, "local");
      try {
        const respuesta = await enviar();
        if (!vigente(gen)) return;
        colocar(clave, respuesta, cambiaOtras);
        alTerminar(respuesta);
      } catch (causa) {
        if (!vigente(gen)) return;
        // Vuelve a lo que hay "debajo" de lo optimista: lo último conocido del servidor.
        modificar(clave, delServidor(clave) ?? item, "local");
        tratarFallo(aErrorApi(causa), clave, etiqueta);
        alFallar?.();
      } finally {
        terminarFila(clave);
      }
    },
    [ocupada, generacion, vigente, empezarFila, modificar, colocar, delServidor, tratarFallo, terminarFila],
  );

  const alternar = useCallback(
    async (item: Item, marcar: boolean, situacionAbierta: Item["situacion"], etiqueta: string, ofrecerEvidencia = true, alGuardarse?: () => void) => {
      const clave = claveDe(item);
      if (ocupada(clave)) return;
      // Seguir con otra cosa cierra los comentarios sin cambios.
      setComentarios((c) => alSeguir(c, ofertasPlegadas));
      // Optimista: sin hora inventada; la pone el servidor. Completar sin comentario y reabrir
      // conservan el comentario (como la API). Marcar es retomar: el atraso de la serie se va.
      const cambio: Item = marcar
        ? { ...item, situacion: "completada", completada_hora: null, atraso: null }
        : { ...item, situacion: situacionAbierta, a_tiempo: null, completada_hora: null };
      await optimista(item, cambio, () => resolverOcurrencia(item, { accion: marcar ? "completar" : "reabrir", version: item.version }), etiqueta, () => {
        if (marcar && ofrecerEvidencia) {
          setComentarios((c) => ({ ...c, [clave]: { modo: "evidencia", guardando: false } }));
          setAnuncio(`${etiqueta}: marcada como hecha. Puedes agregar un comentario de evidencia.`);
        } else if (marcar) {
          // Sin dónde escribirla (los bloques de la agenda): ni se abre el comentario ni se invita a él.
          setAnuncio(`${etiqueta}: marcada como hecha.`);
        } else {
          setAnuncio(`${etiqueta}: vuelve a pendiente.`);
        }
        alGuardarse?.();
      });
    },
    [ocupada, optimista, ofertasPlegadas],
  );

  /**
   * Reabre una omitida (optimista: vuelve a su casilla, que recibe el foco). Si ya pasó su
   * vencimiento (`vence`; con plazo de varios días no basta con que pasara su fecha) se supone
   * `pasada` ("atrasada" en Hoy; el calendario supone "sin_resolver" y su recarga pone el ámbar
   * donde toca).
   */
  const reabrirOmitida = useCallback(
    async (item: Item, fechaHoy: string, etiqueta: string, pasada: Item["situacion"] = "atrasada") => {
      const situacion = item.vence < fechaHoy ? pasada : "pendiente";
      // Si además estaba pospuesta, el motivo es el del posponer y se conserva.
      const cambio: Item = { ...item, situacion, motivo: item.pospuesta ? item.motivo : null };
      const clave = claveDe(item);
      if (ocupada(clave)) return;
      enfocar(clave);
      await optimista(
        item,
        cambio,
        () => resolverOcurrencia(item, { accion: "reabrir", version: item.version }),
        etiqueta,
        () => setAnuncio(`${etiqueta}: vuelve a pendiente.`),
        // La casilla optimista se desmontó al revertir: el foco pasa al control que la fila tenga.
        () => enfocar(clave),
      );
    },
    [ocupada, enfocar, optimista],
  );

  /** Marca o desmarca una subtarea (optimista: el avance cambia al instante). */
  const alternarSubtarea = useCallback(
    async (item: Item, subtareaId: number, hecha: boolean, etiqueta: string) => {
      const cambio: Item = { ...item, subtareas: item.subtareas.map((s) => (s.id === subtareaId ? { ...s, hecha } : s)) };
      const titulo = item.subtareas.find((s) => s.id === subtareaId)?.titulo ?? "";
      await optimista(
        item,
        cambio,
        () => pedirSubtarea(item, subtareaId, hecha),
        etiqueta,
        (respuesta) => {
          const hechas = respuesta.subtareas.filter((s) => s.hecha).length;
          setAnuncio(`${titulo}: ${hecha ? "hecha" : "sin hacer"}. ${hechas} de ${respuesta.subtareas.length} subtareas.`);
        },
        undefined,
        // Una subtarea no cambia la situación de otras fechas.
        false,
      );
    },
    [optimista],
  );

  /**
   * Una acción que espera la respuesta (posponer, omitir, deshacer posponer). Da `null` solo
   * si se envió y terminó (o ya no importa: otro alcance) y el error si no; los que cierran el
   * cuadro (`cierraElCuadro`) ya se dijeron junto a la fila. Con otro cambio de la fila en
   * vuelo no envía nada y da un error local (`MENSAJE_OCUPADA`), nunca un éxito.
   */
  const resolver = useCallback(
    async (item: Item, enviar: () => Promise<Item>, etiqueta: string, alTerminar: (respuesta: Item) => void): Promise<ErrorApi | null> => {
      const clave = claveDe(item);
      if (ocupada(clave)) return filaOcupada();
      const gen = generacion();
      empezarFila(clave);
      try {
        const respuesta = await enviar();
        if (!vigente(gen)) return null;
        colocar(clave, respuesta);
        alTerminar(respuesta);
        return null;
      } catch (causa) {
        if (!vigente(gen)) return null;
        const error = aErrorApi(causa);
        if (cierraElCuadro(error)) tratarFallo(error, clave, etiqueta);
        return error;
      } finally {
        terminarFila(clave);
      }
    },
    [ocupada, generacion, vigente, empezarFila, colocar, tratarFallo, terminarFila],
  );

  /** Con `alPosponerse`, quien llama dice lo que pasó (con la fila que respondió el servidor). */
  const posponer = useCallback(
    (item: Item, fechaNueva: string, motivo: string, etiqueta: string, alPosponerse?: (respuesta: Item) => void) => {
      setComentarios((c) => quitar(c, claveDe(item)));
      return resolver(item, () => resolverOcurrencia(item, { accion: "posponer", fecha_nueva: fechaNueva, motivo: motivo.trim(), version: item.version }), etiqueta, (respuesta) => {
        if (alPosponerse) alPosponerse(respuesta);
        else setAnuncio(`${etiqueta}: pospuesta al ${diaSemanaCorto(fechaNueva)} ${fechaSinAnio(fechaNueva)}.`);
      });
    },
    [resolver],
  );

  const omitir = useCallback(
    (item: Item, motivo: string, etiqueta: string) =>
      resolver(item, () => resolverOcurrencia(item, { accion: "omitir", motivo: motivo.trim(), version: item.version }), etiqueta, () =>
        setAnuncio(`${etiqueta}: omitida.`),
      ),
    [resolver],
  );

  /** Deshace el posponer: vuelve a su fecha original (puede salir de Hoy o cambiar de sección). */
  const deshacerPosponer = useCallback(
    async (item: Item, etiqueta: string) => {
      const error = await resolver(item, () => resolverOcurrencia(item, { accion: "reabrir", version: item.version }), etiqueta, (respuesta) =>
        setAnuncio(`${etiqueta}: vuelve a su fecha, el ${diaSemanaCorto(respuesta.fecha_efectiva)} ${fechaSinAnio(respuesta.fecha_efectiva)}.`),
      );
      // Sin cuadro donde decirlo: el fallo va junto a la fila.
      if (error && !cierraElCuadro(error)) tratarFallo(error, claveDe(item), etiqueta);
      return error;
    },
    [resolver, tratarFallo],
  );

  /** Abre el comentario de la fila desde el menú. */
  const abrirComentario = useCallback((clave: string) => setComentarios((c) => (c[clave]?.guardando ? c : { ...c, [clave]: { modo: "comentar", guardando: false } })), []);

  /** Abre la oferta plegada del comentario de evidencia. */
  const abrirEvidencia = useCallback((clave: string) => setComentarios((c) => (c[clave] ? { ...c, [clave]: { ...c[clave], abierto: true } } : c)), []);

  /** El cuadro de comentario de la fila tiene (o ya no) algo escrito sin guardar. */
  const marcarSucio = useCallback(
    (clave: string, sucio: boolean) => setComentarios((c) => (c[clave] && Boolean(c[clave].sucio) !== sucio ? { ...c, [clave]: { ...c[clave], sucio } } : c)),
    [],
  );

  const cerrarComentario = useCallback(
    (clave: string) => {
      setComentarios((c) => quitar(c, clave));
      enfocar(clave);
    },
    [enfocar],
  );

  /** Olvida los mensajes de fallo de las filas (al cambiar de alcance son de otra vista). */
  const limpiarMensajes = useCallback(() => setMensajes({}), []);

  /** Cierra el comentario sin mover el foco (su fila dejó de estar completada o desapareció). */
  const descartarComentario = useCallback((clave: string) => setComentarios((c) => quitar(c, clave)), []);

  const guardarComentario = useCallback(
    async (item: Item, texto: string, etiqueta: string, modo: ModoComentario) => {
      const clave = claveDe(item);
      const limpio = texto.trim();
      // Vacío: si había comentario, lo borra (`comentario: ""`, también al completar: sin él, la
      // API lo conservaría); si no había, solo cierra.
      if (!limpio && !item.comentario) return cerrarComentario(clave);
      if (ocupada(clave)) return;
      const gen = generacion();
      empezarFila(clave);
      setComentarios((c) => ({ ...c, [clave]: { ...c[clave], modo, guardando: true } }));
      try {
        const pedido = modo === "evidencia" ? ({ accion: "completar", comentario: limpio, version: item.version } as const) : ({ accion: "comentar", comentario: limpio, version: item.version } as const);
        const respuesta = await resolverOcurrencia(item, pedido);
        if (!vigente(gen)) return;
        modificar(clave, respuesta, "servidor");
        setAnuncio(`${etiqueta}: ${limpio ? "comentario guardado" : "comentario borrado"}.`);
        // Antes de cerrar (el formulario aún existe): ¿la persona sigue ahí o ya está en otro control?
        enfocarSiLibre(clave);
        setComentarios((c) => quitar(c, clave));
      } catch (causa) {
        if (!vigente(gen)) return;
        // El formulario sigue abierto con lo escrito mientras la fila lo admita.
        setComentarios((c) => (clave in c ? { ...c, [clave]: { ...c[clave], modo, guardando: false } } : c));
        tratarFallo(aErrorApi(causa), clave, etiqueta);
      } finally {
        // Si cambió el alcance, el comentario era de la vista anterior.
        if (!vigente(gen)) setComentarios((c) => quitar(c, clave));
        terminarFila(clave);
      }
    },
    [ocupada, generacion, vigente, empezarFila, modificar, cerrarComentario, enfocarSiLibre, tratarFallo, terminarFila],
  );

  return {
    guardando,
    mensajes,
    comentarios,
    anuncio,
    anunciar: setAnuncio,
    alternar,
    reabrirOmitida,
    alternarSubtarea,
    posponer,
    omitir,
    deshacerPosponer,
    abrirComentario,
    abrirEvidencia,
    marcarSucio,
    guardarComentario,
    cerrarComentario,
    descartarComentario,
    limpiarMensajes,
  };
}
