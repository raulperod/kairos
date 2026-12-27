// Las cinco herramientas de lectura (scope `pendientes:leer`). Las fechas son las de Kairos, en
// America/Hermosillo, y cada respuesta de pendientes incluye `hoy`.
import { z } from "zod";
import { compactarDetalle, compactarItem, hoyEnZona, sumarDias } from "../compacto";
import type { Herramienta } from "../tipos";
import { actividadId, definir, fecha, nombreDeCategoria } from "./esquemas";

/** Días antes y después de hoy que busca `buscar_pendientes` si no se da el periodo. */
const DIAS_DE_BUSQUEDA = 180;

const ANOTACIONES = { readOnlyHint: true, openWorldHint: false } as const;

type Objeto = Record<string, unknown>;
type VistaHoy = { fecha: string; atrasadas: Objeto[]; del_dia: Objeto[] };

const pendientesDeHoy = definir({
  nombre: "pendientes_de_hoy",
  titulo: "Pendientes de hoy",
  descripcion:
    "Los pendientes del día del usuario en Kairos (los mismos de su pantalla Hoy), incluidas las " +
    "ocurrencias de hoy de las actividades que se repiten. Devuelve `hoy` (fecha en America/Hermosillo) " +
    "y cada pendiente con actividad_id, titulo, fecha, estado, prioridad, hora y categoria. Una fecha " +
    "que el usuario cubre como suplente de alguien ausente trae `cubre_a` con el nombre de esa persona.",
  tipo: "lectura",
  anotaciones: ANOTACIONES,
  entrada: z.object({}),
  async ejecutar(kairos) {
    const vista = (await kairos.pedir("GET", "/api/hoy")).cuerpo as VistaHoy;
    return { hoy: vista.fecha, pendientes: vista.del_dia.map(compactarItem) };
  },
});

const pendientesAtrasados = definir({
  nombre: "pendientes_atrasados",
  titulo: "Pendientes atrasados",
  descripcion:
    "Los pendientes atrasados del usuario en Kairos (los de su pantalla Hoy que se arrastran sin " +
    "resolver, de los últimos 90 días). Devuelve `hoy` y cada pendiente con su fecha original; " +
    "`cubre_a`, si es de una persona ausente a la que cubre.",
  tipo: "lectura",
  anotaciones: ANOTACIONES,
  entrada: z.object({}),
  async ejecutar(kairos) {
    const vista = (await kairos.pedir("GET", "/api/hoy")).cuerpo as VistaHoy;
    return { hoy: vista.fecha, atrasados: vista.atrasadas.map(compactarItem) };
  },
});

const buscarPendientes = definir({
  nombre: "buscar_pendientes",
  titulo: "Buscar pendientes",
  descripcion:
    "Busca en los pendientes del usuario por texto (título, sin distinguir acentos), con filtros " +
    "opcionales de periodo (por omisión, de 180 días antes a 180 después de hoy; como máximo 366 días), " +
    "nombre de categoría y estado. Devuelve una fila por fecha, de la más reciente a la más antigua (hasta 500). " +
    "Una fecha que cubrió una suplente trae `cubre_a` con el nombre de la persona ausente.",
  tipo: "lectura",
  anotaciones: ANOTACIONES,
  entrada: z.object({
    texto: z.string().max(100).optional().describe("Texto a buscar en el título"),
    desde: fecha.optional().describe("Inicio del periodo (AAAA-MM-DD)"),
    hasta: fecha.optional().describe("Fin del periodo (AAAA-MM-DD)"),
    categoria: nombreDeCategoria.optional().describe("Nombre de la categoría"),
    estado: z
      .enum(["pendiente", "atrasada", "sin_resolver", "completada", "a_tiempo", "tarde", "pospuesta", "omitida"])
      .optional(),
  }),
  async ejecutar(kairos, args) {
    const hoy = hoyEnZona();
    const consulta = new URLSearchParams({
      desde: args.desde ?? sumarDias(hoy, -DIAS_DE_BUSQUEDA),
      hasta: args.hasta ?? sumarDias(hoy, DIAS_DE_BUSQUEDA),
    });
    if (args.texto) consulta.set("texto", args.texto);
    if (args.categoria !== undefined) consulta.set("categoria", String((await kairos.categoria(args.categoria)).id));
    if (args.estado) consulta.set("estado", args.estado);
    const busqueda = (await kairos.pedir("GET", `/api/busqueda?${consulta}`)).cuerpo as Objeto & { filas: Objeto[] };
    return {
      hoy: busqueda.hoy,
      desde: busqueda.desde,
      hasta: busqueda.hasta,
      total: busqueda.total,
      truncada: busqueda.truncada,
      pendientes: busqueda.filas.map(compactarItem),
    };
  },
});

const detallePendiente = definir({
  nombre: "detalle_pendiente",
  titulo: "Detalle de un pendiente",
  descripcion:
    "Notas, subtareas, repetición, próximas fechas e historial de ocurrencias de una actividad. Con " +
    "`fecha`, también el estado de la ocurrencia de ese día y qué subtareas están hechas (`hecha`). " +
    "Cada subtarea trae su `subtarea_id`, que piden las herramientas de subtareas. La ocurrencia y las " +
    "entradas del historial que cubrió una suplente traen `cubre_a` con el nombre de la persona ausente.",
  tipo: "lectura",
  anotaciones: ANOTACIONES,
  entrada: z.object({
    actividad_id: actividadId,
    fecha: fecha
      .optional()
      .describe("Fecha de una ocurrencia (AAAA-MM-DD): la `fecha` que dan las otras herramientas, no `pasa_a`"),
  }),
  async ejecutar(kairos, args) {
    const consulta = args.fecha ? `?${new URLSearchParams({ fecha: args.fecha })}` : "";
    const respuesta = await kairos.pedir("GET", `/api/series/${args.actividad_id}${consulta}`);
    // «Hoy» viene en la misma respuesta (`X-Kairos-Hoy`): sin otra lectura que gaste el límite
    // diario. Solo si faltara (un Kairos anterior durante el despliegue) se calcula aquí.
    return { hoy: respuesta.hoy ?? hoyEnZona(), ...compactarDetalle(respuesta.cuerpo as Objeto) };
  },
});

const cumplimientoDelEquipo = definir({
  nombre: "cumplimiento_del_equipo",
  titulo: "Cumplimiento del equipo",
  descripcion:
    "Cifras de cumplimiento de un equipo, las mismas de Seguimiento en la app: el total, por persona " +
    "(con lo que hizo como suplente aparte) y por semana (el lunes de cada una). Cada resumen trae " +
    "esperadas, completadas, a_tiempo, tarde, omitidas, sin_resolver y porcentaje (0 a 1, o null sin " +
    "esperadas). Solo cifras y nombres: sin títulos, comentarios ni motivos. Para jefes de equipo (su " +
    "equipo) y la administración (elige el equipo por nombre o id; sin `equipo` recibe la lista de " +
    "equipos para escoger). Periodo en días de America/Hermosillo (AAAA-MM-DD): por omisión, del lunes " +
    "de esta semana a hoy; solo `desde` llega hasta hoy; como máximo 366 días.",
  tipo: "lectura",
  anotaciones: ANOTACIONES,
  entrada: z.object({
    desde: fecha.optional().describe("Inicio del periodo (AAAA-MM-DD)"),
    hasta: fecha.optional().describe("Fin del periodo (AAAA-MM-DD); pide también `desde`"),
    equipo: z
      .union([z.number().int().positive(), z.string().trim().min(1).max(100)])
      .optional()
      .describe("Nombre (sin distinguir mayúsculas ni acentos) o id del equipo; un jefe ve solo el suyo"),
  }),
  async ejecutar(kairos, args) {
    const consulta = new URLSearchParams();
    if (args.desde !== undefined) consulta.set("desde", args.desde);
    if (args.hasta !== undefined) consulta.set("hasta", args.hasta);
    if (args.equipo !== undefined) consulta.set("equipo", String(args.equipo));
    const texto = consulta.toString();
    const ruta = `/api/mcp/cumplimiento${texto ? `?${texto}` : ""}`;
    // Kairos arma la respuesta solo con cifras (o la lista de equipos): pasa tal cual.
    // El 404 de Kairos dice «Ese equipo no existe»; otro 404 no es del equipo.
    const opciones = { noExiste: "Ese equipo no existe", soloSiKairosLoDice: true };
    return (await kairos.pedir("GET", ruta, undefined, opciones)).cuerpo;
  },
});

export const HERRAMIENTAS_LECTURA: Herramienta[] = [
  pendientesDeHoy,
  pendientesAtrasados,
  buscarPendientes,
  detallePendiente,
  cumplimientoDelEquipo,
];
