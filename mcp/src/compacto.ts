// Respuestas compactas de las herramientas: solo lo que la IA necesita, sin datos de otras
// personas más allá del nombre de quien completó y, en una fecha que cubre una suplente, el de
// la titular (`cubre_a`). Las notas, las subtareas y el texto del comentario, solo en el detalle.

/** Zona en la que Kairos interpreta todas las fechas (`ZONA_HORARIA` del Worker `kairos`). */
export const ZONA_KAIROS = "America/Hermosillo";

type Objeto = Record<string, unknown>;

/**
 * Una fecha que no toca en su día por un festivo o un fin de semana. La `fecha` (la de la regla)
 * sigue siendo la que la identifica.
 */
export interface FechaMovida {
  /** El día en que toca. */
  pasa_a?: string;
  /** El nombre del festivo, «sábado» o «domingo». Falta si el festivo se quitó ya resuelta. */
  movida_por?: string;
}

/** Una ocurrencia en las listas: la `fecha` es la que piden completar y reabrir. */
export interface ItemCompacto extends FechaMovida {
  actividad_id: number;
  titulo: string;
  fecha: string;
  estado: string;
  prioridad: string;
  hora?: string;
  categoria?: string;
  /** Último día para terminarla; solo cuando no es la misma `fecha`. */
  vence?: string;
  /** Si una suplente cubre esta fecha, el nombre de la titular (la persona ausente). */
  cubre_a?: string;
  /** La fecha vigente, solo si alguien la pospuso (difiere de `fecha`, la original). */
  pospuesta_a?: string;
  /** El motivo de posponer u omitir, si lo hay. */
  motivo?: string;
  /** `true` si la fecha tiene comentario; el texto solo va en el detalle. */
  tiene_comentario?: true;
}

/** Nombre de la categoría (`{id, nombre, color}`) o `undefined`. */
function nombreDeCategoria(categoria: unknown): string | undefined {
  const nombre = (categoria as Objeto | null | undefined)?.nombre;
  return typeof nombre === "string" ? nombre : undefined;
}

/** Copia `valor` en `destino[clave]` solo si no es null ni undefined. */
function siHay<T extends object>(destino: T, clave: string, valor: unknown): T {
  if (valor !== null && valor !== undefined) (destino as Objeto)[clave] = valor;
  return destino;
}

/** Un `Item` de Hoy, de la ocurrencia o una fila de la búsqueda, compacto. */
export function compactarItem(item: Objeto): ItemCompacto {
  const compacto: ItemCompacto = {
    actividad_id: item.serie_id as number,
    titulo: item.titulo as string,
    fecha: item.fecha_original as string,
    estado: item.situacion as string,
    prioridad: item.prioridad as string,
  };
  siHay(compacto, "hora", item.hora);
  siHay(compacto, "categoria", nombreDeCategoria(item.categoria));
  // `vence` solo va si difiere de `fecha` (la original): con plazo de un día sin posponer es la
  // misma y no se repite; una pospuesta o una movida de plazo 1 sí lo lleva (vence el día al que
  // se fue).
  if (typeof item.vence === "string" && item.vence !== compacto.fecha) compacto.vence = item.vence;
  siHay(compacto, "cubre_a", item.cubre_a);
  // Lo necesario para no pisar nada al posponer, omitir o comentar: a dónde se movió, por qué y
  // si ya hay un comentario (el texto, solo en el detalle).
  if (item.pospuesta === true) siHay(compacto, "pospuesta_a", item.fecha_efectiva);
  anotarMovida(compacto, item);
  if (textoConAlgo(item.motivo)) compacto.motivo = item.motivo;
  if (textoConAlgo(item.comentario)) compacto.tiene_comentario = true;
  return compacto;
}

/** `pasa_a` y `movida_por` de una ocurrencia que toca en otro día sin que nadie la pospusiera. */
function anotarMovida(destino: object, item: Objeto): void {
  if (item.pospuesta === true) return;
  if (typeof item.fecha_efectiva === "string" && item.fecha_efectiva !== item.fecha_original) {
    siHay(destino, "pasa_a", item.fecha_efectiva);
  }
  siHay(destino, "movida_por", item.movida_por);
}

/**
 * Las próximas fechas, cada una con la forma del resto: `fecha` es la original. Kairos las da en
 * `proximas_detalle` con `fecha` = el día en que toca; sin él (un Kairos anterior, durante el
 * despliegue) no hay movidas y bastan las de `proximas`.
 */
function proximas(detalle: Objeto): Objeto[] {
  const conOriginal = detalle.proximas_detalle as Objeto[] | undefined;
  if (!conOriginal) return ((detalle.proximas ?? []) as string[]).map((fecha) => ({ fecha }));
  return conOriginal.map((p) => {
    const proxima: Objeto = { fecha: p.original };
    anotarMovida(proxima, { fecha_original: p.original, fecha_efectiva: p.fecha, movida_por: p.movida_por });
    return proxima;
  });
}

function textoConAlgo(valor: unknown): valor is string {
  return typeof valor === "string" && valor.length > 0;
}

/** La serie que responde Kairos al crear o editar, compacta. */
export function compactarSerie(serie: Objeto): Objeto {
  const compacto: Objeto = {
    actividad_id: serie.id,
    titulo: serie.titulo,
    fecha: serie.fecha_inicio,
    prioridad: serie.prioridad,
  };
  siHay(compacto, "hora", serie.hora);
  siHay(compacto, "categoria", nombreDeCategoria(serie.categoria));
  return siHay(compacto, "repeticion", serie.regla_tipo);
}

/** Los campos de la regla que el tipo usa (los `regla_*` sin el prefijo). */
function repeticion(serie: Objeto): Objeto {
  const regla: Objeto = { tipo: serie.regla_tipo };
  for (const campo of ["intervalo", "dias_semana", "dia_mes", "posicion", "mes"]) {
    siHay(regla, campo, serie[`regla_${campo}`]);
  }
  return siHay(regla, "si_no_habil", serie.si_no_habil);
}

/** Una entrada del historial: fecha (y si se movió), estado, comentario, quién la completó y a quién cubría. */
function entradaDeHistorial(entrada: Objeto): Objeto {
  const compacta: Objeto = { fecha: entrada.fecha_original, estado: entrada.situacion };
  anotarMovida(compacta, entrada);
  siHay(compacta, "comentario", entrada.comentario);
  siHay(compacta, "completada_por", entrada.completada_por_nombre);
  return siHay(compacta, "cubre_a", entrada.cubre_a);
}

/** La ocurrencia del detalle: el item compacto con el texto del comentario en vez de `tiene_comentario`. */
function ocurrenciaDelDetalle(ocurrencia: Objeto): Objeto {
  const { tiene_comentario: _, ...compacta } = compactarItem(ocurrencia);
  if (textoConAlgo(ocurrencia.comentario)) return { ...compacta, comentario: ocurrencia.comentario };
  return compacta;
}

/** El detalle de `GET /api/series/:id`: notas, subtareas, repetición, ocurrencia e historial. */
export function compactarDetalle(detalle: Objeto): Objeto {
  const serie = (detalle.serie ?? {}) as Objeto;
  const compacto: Objeto = { actividad_id: serie.id, titulo: serie.titulo };
  siHay(compacto, "notas", serie.descripcion);
  compacto.prioridad = serie.prioridad;
  siHay(compacto, "hora", serie.hora);
  siHay(compacto, "categoria", nombreDeCategoria(serie.categoria));
  compacto.repeticion = repeticion(serie);
  compacto.fecha_inicio = serie.fecha_inicio;
  siHay(compacto, "fecha_fin", serie.fecha_fin);
  if (serie.eliminada === true) compacto.eliminada = true;
  // Con `fecha` y ocurrencia, cada subtarea dice si está hecha ese día (por id, en el mismo orden).
  const ocurrencia = detalle.ocurrencia as Objeto | null | undefined;
  const hechas = new Map<unknown, unknown>(
    ((ocurrencia?.subtareas ?? []) as Objeto[]).map((s) => [s.id, s.hecha]),
  );
  compacto.subtareas = ((detalle.subtareas ?? []) as Objeto[]).map((s) => {
    const subtarea: Objeto = { subtarea_id: s.id, titulo: s.titulo };
    if (hechas.has(s.id)) subtarea.hecha = hechas.get(s.id) === true;
    return subtarea;
  });
  compacto.proximas = proximas(detalle);
  if (ocurrencia) compacto.ocurrencia = ocurrenciaDelDetalle(ocurrencia);
  compacto.historial = ((detalle.historial ?? []) as Objeto[]).map(entradaDeHistorial);
  return compacto;
}

/** Fecha `AAAA-MM-DD` de `instante` en la zona de Kairos. */
export function hoyEnZona(instante: Date = new Date()): string {
  // `en-CA` escribe las fechas como AAAA-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: ZONA_KAIROS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instante);
}

/** `fecha` (`AAAA-MM-DD`) movida `dias` días. */
export function sumarDias(fecha: string, dias: number): string {
  const instante = new Date(`${fecha}T00:00:00Z`);
  instante.setUTCDate(instante.getUTCDate() + dias);
  return instante.toISOString().slice(0, 10);
}
