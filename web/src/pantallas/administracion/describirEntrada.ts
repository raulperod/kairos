// Frase de cada entrada de la bitácora (función pura). Usa solo lo que da la API: quien actúa
// (`usuario_nombre`, o su número si ya no tiene nombre), `entidad_id`, el `detalle` que guarda
// cada acción (ver `api/src/rutas/` y `api/src/datos/`) y `nombres`, los nombres de hoy de lo
// que la entrada menciona. Los nombres van entre « »; lo que ya no existe (su nombre es `null`)
// vuelve a "n.º 7". Solo la actividad que existe es enlace, y el enlace cubre únicamente su título.
import type { EntradaBitacora } from "../../api/auditoria";
import { resumenRespaldo } from "../../cifras";
import { nombreDeEquipo, unirNombres } from "../../componentes/aCargo";
import type { NombreIcono } from "../../componentes/Icono";
import { fechaSinAnio, fechaValida } from "../../fechas";
import { GRUPOS } from "./useBitacora";

/** Un trozo de la frase con forma propia: quien actúa (negrita), una fecha tecleada o el enlace (el título de la actividad). */
export interface Marca {
  texto: string;
  forma: "quien" | "fecha" | "enlace";
}

export interface Descripcion {
  /** La frase completa, como se lee. */
  frase: string;
  /** Ruta del detalle de la actividad, solo si sigue existiendo. */
  enlace?: string;
  /** Los trozos de `frase` con forma propia, en el orden en que aparecen. */
  marcas: Marca[];
  /** Entrada rechazada o cuenta bloqueada: icono en tinta plena y negrita, sin subrayado (es de los enlaces) ni rojo. */
  atencion: boolean;
  icono: NombreIcono;
  /** Línea de abajo, más chica: el detalle que no cabe en la frase (`dato` va tecleado). */
  nota?: { texto: string; dato?: string };
}

type Trozo = string | Marca;

/** Arma la descripción a partir de los trozos de la frase. */
function armar(trozos: Trozo[], resto: Omit<Descripcion, "frase" | "marcas" | "atencion"> & { atencion?: boolean }): Descripcion {
  const frase = trozos.map((t) => (typeof t === "string" ? t : t.texto)).join("");
  const marcas = trozos.filter((t): t is Marca => typeof t !== "string");
  return { atencion: false, ...resto, frase, marcas };
}

// Lectura defensiva del detalle: es cualquier JSON (y `{}` si la API no lo pudo leer).
const objeto = (d: unknown): Record<string, unknown> => (d !== null && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : {});
const texto = (d: Record<string, unknown>, clave: string) => (typeof d[clave] === "string" ? (d[clave] as string) : undefined);
const numero = (d: Record<string, unknown>, clave: string) => (typeof d[clave] === "number" && Number.isInteger(d[clave]) ? (d[clave] as number) : undefined);
const fecha = (d: Record<string, unknown>, clave: string) => {
  const valor = texto(d, clave);
  return valor !== undefined && fechaValida(valor) ? valor : undefined;
};

/** La lista de ids de `clave` (`responsables` o `responsables_anteriores`); `undefined` si no la trae. */
function responsables(d: Record<string, unknown>, clave = "responsables"): number[] | undefined {
  const lista = d[clave];
  return Array.isArray(lista) ? lista.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0) : undefined;
}

/** Las mismas personas, en cualquier orden. */
const mismaLista = (a: number[], b: number[]) => JSON.stringify([...new Set(a)].sort((x, y) => x - y)) === JSON.stringify([...new Set(b)].sort((x, y) => x - y));

/** "10 nov"; si no es del año de la entrada, "31 dic 2025". */
function fechaCorta(f: string, referencia: string): string {
  return f.slice(0, 4) === referencia.slice(0, 4) ? fechaSinAnio(f) : `${fechaSinAnio(f)} ${f.slice(0, 4)}`;
}

const ROLES: Record<string, string> = { admin: "administrador", jefe: "jefe de equipo", miembro: "miembro" };
/**
 * El tipo de regla, no la frecuencia: `serie.crear` no guarda el intervalo, así que una regla
 * "semanal" puede ser cada semana o cada dos (`api/src/rutas/series.rs`).
 */
const REGLAS: Record<string, string> = {
  unica: "Regla única",
  diaria: "Regla diaria",
  semanal: "Regla semanal",
  mensual_dia: "Regla mensual por día del mes",
  mensual_posicion: "Regla mensual por posición en el mes",
  anual: "Regla anual",
};
const CAMPOS_SERIE: Record<string, string> = { titulo: "título", descripcion: "descripción", prioridad: "prioridad", categoria_id: "categoría", subtareas: "subtareas" };

/**
 * Motivos de `sesion.fallo` (`api/src/rutas/sesion.rs` y `yo.rs`). Los de "Mi cuenta" son
 * comprobaciones, no entradas. `contrasena` lo escriben los dos (entrar y activar o desactivar la
 * verificación en Mi cuenta) y no se distinguen: su frase es neutral y cierta en ambos casos.
 */
const MOTIVOS: Record<string, { que: "Entrada rechazada" | "Comprobación rechazada" | "Contraseña rechazada"; porque?: string }> = {
  contrasena: { que: "Contraseña rechazada" },
  falta_codigo: { que: "Entrada rechazada", porque: "faltó el código de verificación" },
  codigo: { que: "Entrada rechazada", porque: "código de verificación incorrecto" },
  cuenta_inactiva: { que: "Entrada rechazada", porque: "la cuenta está desactivada" },
  cuenta_cambiada: { que: "Entrada rechazada", porque: "la cuenta cambió mientras entraba" },
  contrasena_actual: { que: "Comprobación rechazada", porque: "contraseña actual incorrecta" },
  codigo_totp: { que: "Comprobación rechazada", porque: "código de verificación incorrecto" },
};

/** Campos de `avisos.preferencias` (`api/src/rutas/avisos.rs` guarda solo sus nombres). */
const CAMPOS_AVISOS: Record<string, string> = {
  resumen_activo: "resumen del día",
  resumen_hora: "hora del resumen",
  previo_activo: "aviso antes de una actividad",
  previo_minutos: "anticipación del aviso",
  asignacion_activo: "avisos de asignación",
  semanal_equipo_activo: "resumen semanal",
  // Fase 5: los interruptores de notificación (la API los pone junto a su correo).
  resumen_push: "resumen del día por notificación",
  previo_push: "aviso antes de una actividad por notificación",
  asignacion_push: "avisos de asignación por notificación",
  semanal_push: "resumen semanal por notificación",
};

/** "a", "a y b", "a, b y c". */
function enLista(partes: string[]): string {
  return partes.length < 2 ? (partes[0] ?? "") : `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}`;
}

const SEGUNDO_FACTOR: Record<string, string> = {
  totp: "Con el código de verificación.",
  recuperacion: "Con un código de recuperación.",
  ninguno: "Sin verificación en dos pasos.",
};

const OCURRENCIAS: Record<string, string> = {
  "ocurrencia.completar": "completó",
  "ocurrencia.comentar": "comentó",
  "ocurrencia.reabrir": "reabrió",
  "ocurrencia.posponer": "pospuso",
  "ocurrencia.omitir": "omitió",
};

const ICONOS_OCURRENCIA: Record<string, NombreIcono> = {
  "ocurrencia.completar": "hoy",
  "ocurrencia.comentar": "comentario",
  "ocurrencia.reabrir": "reintentar",
  "ocurrencia.posponer": "pospuesta",
  "ocurrencia.omitir": "omitir",
  "ocurrencia.subtarea": "subtareas",
};

/** Minutos enteros entre dos instantes UTC, o `undefined` si alguno no se lee. */
function minutosEntre(desde: string, hasta: string): number | undefined {
  const m = (Date.parse(hasta) - Date.parse(desde)) / 60000;
  return Number.isFinite(m) && m > 0 ? Math.round(m) : undefined;
}

/**
 * Frase de una entrada: "Ana López completó «Revisar alertas» del 10 nov". Acción desconocida →
 * "hizo un cambio (nombre técnico)". Lo que se escribió desde una IA conectada (`"via": "mcp"` en el detalle) lo dice
 * al final de la nota.
 */
export function describirEntrada(e: EntradaBitacora): Descripcion {
  const d = describirSinVia(e);
  if (objeto(e.detalle).via !== "mcp") return d;
  const nota = d.nota ? { ...d.nota, texto: `${d.nota.texto} ${DESDE_MCP}` } : { texto: DESDE_MCP };
  return { ...d, nota };
}

const DESDE_MCP = "Desde una IA conectada.";

function describirSinVia(e: EntradaBitacora): Descripcion {
  const d = objeto(e.detalle);
  // Quien actúa: su nombre; si ya no lo tiene, su número.
  const nombre = e.usuario_nombre ?? (e.usuario_id !== null ? `cuenta n.º ${e.usuario_id}` : null);
  const sujeto: Marca = { texto: e.usuario_nombre ?? (e.usuario_id !== null ? `La cuenta n.º ${e.usuario_id}` : "Alguien"), forma: "quien" };
  const id = e.entidad_id;
  const corta = (f: string): Marca => ({ texto: fechaCorta(f, e.fecha), forma: "fecha" });
  /** " del 1 nov al 30 nov" con `desde` y `hasta` del detalle; nada si falta alguna. */
  const periodoDe = (det: Record<string, unknown>): Trozo[] => {
    const desde = fecha(det, "desde");
    const hasta = fecha(det, "hasta");
    return desde && hasta ? [" del ", corta(desde), " al ", corta(hasta)] : [];
  };
  const { nombres } = e;
  const entre = (t: string) => `«${t}»`;

  /** "la actividad «Título»" (el título es el enlace), "la actividad n.º 12" si ya no existe, o "una actividad" sin número. */
  const actividad = (serie: number | undefined): Trozo[] => {
    if (serie === undefined) return ["una actividad"];
    return nombres.actividad !== null ? ["la actividad «", { texto: nombres.actividad, forma: "enlace" }, "»"] : [`la actividad n.º ${serie}`];
  };
  /** "«Sistemas»" o, si ya no existe, "n.º 3". */
  const equipoDe = (n: number): string => (nombres.equipo !== null ? entre(nombres.equipo) : `n.º ${n}`);
  /** Todo el equipo de `detalle.equipo_id`, como en el formulario: "todo Equipo Soporte" o "todo el equipo n.º 4". */
  const todoElEquipo = () => {
    const equipo = numero(d, "equipo_id");
    return nombres.equipo !== null ? `todo ${nombreDeEquipo(nombres.equipo)}` : equipo !== undefined ? `todo el equipo n.º ${equipo}` : "todo el equipo";
  };
  /**
   * Los responsables por nombre (`nombres.responsables`, mismo orden). Quien ya no existe no
   * viene en los nombres: con uno solo, su número; si no, se cuentan aparte.
   */
  const nombresDe = (lista: number[]): string => {
    const conNombre = nombres.responsables ?? [];
    if (conNombre.length === 0 && lista.length === 1) return `cuenta n.º ${lista[0]}`;
    const faltan = lista.length - conNombre.length;
    const otras = faltan <= 0 ? [] : [faltan === 1 ? "una cuenta que ya no existe" : `${faltan} cuentas que ya no existen`];
    return unirNombres([...conNombre, ...otras]);
  };
  /** "de Diego Robles" (la cuenta afectada) o "de la cuenta n.º 9" si ya no existe. */
  const deLaCuenta = nombres.cuenta !== null ? `de ${nombres.cuenta}` : id !== null ? `de la cuenta n.º ${id}` : "de una cuenta";
  const cuentaN = id !== null ? `la cuenta n.º ${id}` : "una cuenta";

  switch (e.accion) {
    // ---------- Sesiones ----------
    case "sesion.inicio": {
      const factor = SEGUNDO_FACTOR[texto(d, "segundo_factor") ?? ""];
      // `confiable` solo viene (y en `true`) si la persona marcó "Confiar en este navegador".
      const nota = [factor, d.confiable === true ? "En un navegador de confianza." : undefined].filter(Boolean).join(" ");
      return armar([sujeto, " inició sesión."], { icono: "llave", ...(nota ? { nota: { texto: nota } } : {}) });
    }
    case "sesion.cierre":
      return armar([sujeto, " cerró sesión."], { icono: "llave" });
    case "sesion.cierre_todas":
      return armar([sujeto, " cerró sesión en todos sus dispositivos."], { icono: "llave" });
    case "sesion.fallo": {
      const motivo = texto(d, "motivo") ?? "";
      const correo = texto(d, "correo_access");
      const nota = correo ? { texto: "Correo con el que pasó el acceso de la red:", dato: correo } : undefined;
      const conocido = MOTIVOS[motivo];
      const que: Marca = { texto: conocido?.que ?? "Entrada rechazada", forma: "quien" };
      let trozos: Trozo[];
      if (motivo === "correo_distinto_de_access") trozos = [que, ": el correo escrito no es el que pasó el acceso de la red."];
      else if (nombre === null) trozos = [que, " para un correo sin cuenta."];
      else trozos = [que, " para ", { texto: nombre, forma: "quien" }, conocido?.porque ? `: ${conocido.porque}.` : "."];
      return armar(trozos, { icono: "alerta", atencion: true, ...(nota ? { nota } : {}) });
    }
    case "sesion.bloqueo": {
      const hasta = texto(d, "hasta");
      const minutos = hasta ? minutosEntre(e.creado_en, hasta) : undefined;
      const cuanto = minutos === undefined ? "" : ` ${minutos} ${minutos === 1 ? "minuto" : "minutos"}`;
      const quien: Trozo[] = nombre === null ? [" una cuenta."] : [" ", { texto: nombre, forma: "quien" }, "."];
      return armar([{ texto: "Cuenta bloqueada", forma: "quien" }, `${cuanto}:`, ...quien], { icono: "candado", atencion: true });
    }
    case "contrasena.cambio":
      return armar([sujeto, " cambió su contraseña."], { icono: "llave" });
    case "totp.activar":
      return armar([sujeto, " activó la verificación en dos pasos."], { icono: "llave" });
    case "totp.desactivar":
      return armar([sujeto, " desactivó la verificación en dos pasos."], { icono: "llave" });
    case "avisos.preferencias": {
      const campos = Array.isArray(d.campos) ? d.campos.filter((c): c is string => typeof c === "string").map((c) => CAMPOS_AVISOS[c] ?? c) : [];
      return armar([sujeto, campos.length ? ` cambió sus avisos: ${enLista(campos)}.` : " cambió sus avisos."], { icono: "cuenta" });
    }

    // ---------- Consultas ----------
    case "reporte.exportar": {
      const pdf = texto(d, "formato") === "pdf";
      const deQuien = texto(d, "de_quien");
      const que = deQuien === undefined ? "un reporte" : deQuien === "Mis actividades" ? "sus actividades" : entre(deQuien);
      const filtros = Array.isArray(d.filtros) ? d.filtros.filter((f): f is string => typeof f === "string") : [];
      const filas = numero(d, "filas");
      const partes = [filtros.length ? `${filtros.join(", ")}.` : undefined, filas !== undefined ? `${filas} ${filas === 1 ? "fila" : "filas"}.` : undefined].filter(Boolean);
      return armar([sujeto, ` exportó a ${pdf ? "PDF" : "Excel"} ${que}`, ...periodoDe(d), "."], {
        icono: pdf ? "documento" : "hoja-calculo",
        ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}),
      });
    }
    case "auditoria.ver": {
      const grupo = GRUPOS.find(([clave]) => clave === texto(d, "grupo"))?.[1];
      const cuenta = numero(d, "usuario_id");
      const partes = [grupo ? `Tipo: ${grupo}.` : undefined, cuenta !== undefined ? (nombres.cuenta !== null ? `Persona: ${nombres.cuenta}.` : `Cuenta n.º ${cuenta}.`) : undefined].filter(Boolean);
      return armar([sujeto, " consultó la bitácora", ...periodoDe(d), "."], { icono: "buscar", ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}) });
    }

    // ---------- Respaldo ----------
    // `detalle`: `{bytes, filas}` del archivo, nunca su contenido (`api/src/rutas/respaldo.rs`).
    case "respaldo.descargar": {
      const bytes = numero(d, "bytes");
      const filas = numero(d, "filas");
      const cuanto = bytes !== undefined && filas !== undefined ? ` (${resumenRespaldo(bytes, filas)})` : "";
      return armar([sujeto, ` bajó un respaldo${cuanto}.`], { icono: "documento" });
    }

    // ---------- Conexiones de IA ----------
    case "mcp.autorizar":
    case "mcp.revocar": {
      const app = texto(d, "cliente_nombre");
      const cual = app !== undefined ? entre(app) : id !== null ? `la app n.º ${id}` : "una app";
      if (e.accion === "mcp.revocar") return armar([sujeto, ` revocó ${cual}.`], { icono: "llave" });
      const scopes = Array.isArray(d.scopes) ? d.scopes : [];
      const con = scopes.includes("pendientes:escribir") ? " con lectura y escritura" : scopes.includes("pendientes:leer") ? " con solo lectura" : "";
      return armar([sujeto, ` conectó ${cual}${con}.`], { icono: "llave" });
    }

    // ---------- Cuentas y equipos ----------
    case "equipo.crear": {
      const n = nombres.equipo ?? texto(d, "nombre");
      return armar([sujeto, n ? ` creó el equipo ${entre(n)}.` : ` creó el equipo n.º ${id}.`], { icono: "cuenta" });
    }
    case "equipo.editar": {
      const n = texto(d, "nombre");
      return armar([sujeto, ` renombró un equipo${n ? ` a «${n}»` : ""}.`], { icono: "cuenta" });
    }
    case "usuario.crear": {
      const n = texto(d, "nombre");
      const partes: string[] = [];
      const rol = ROLES[texto(d, "rol") ?? ""];
      if (rol) partes.push(`Papel: ${rol}.`);
      const equipo = numero(d, "equipo_id");
      if (equipo !== undefined) partes.push(`Equipo ${equipoDe(equipo)}.`);
      const cuenta = nombres.cuenta !== null ? `la cuenta de ${nombres.cuenta}` : `${cuentaN}${n ? ` de ${n}` : ""}`;
      return armar([sujeto, ` creó ${cuenta}.`], { icono: "cuenta", ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}) });
    }
    case "usuario.editar": {
      const partes: string[] = [];
      const n = texto(d, "nombre");
      if (n !== undefined) partes.push(`Nombre: ${n}${/[.!?]$/.test(n) ? "" : "."}`);
      const rol = ROLES[texto(d, "rol") ?? ""];
      if (rol) partes.push(`Papel: ${rol}.`);
      const equipo = numero(d, "equipo_id");
      if ("equipo_id" in d) partes.push(equipo !== undefined ? `Equipo ${equipoDe(equipo)}.` : "Sin equipo.");
      if (d.activo === true) partes.push("Activada.");
      if (d.activo === false) partes.push("Desactivada.");
      return armar([sujeto, ` editó ${nombres.cuenta !== null ? `la cuenta de ${nombres.cuenta}` : cuentaN}.`], { icono: "cuenta", ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}) });
    }
    case "usuario.restablecer_contrasena":
      return armar([sujeto, ` restableció la contraseña ${deLaCuenta}.`], { icono: "cuenta" });
    case "usuario.restablecer_totp":
      return armar([sujeto, ` restableció la verificación en dos pasos ${deLaCuenta}.`], { icono: "cuenta" });

    // ---------- Categorías ----------
    case "categoria.crear":
    case "categoria.editar":
    case "categoria.eliminar": {
      const verbo: Record<string, string> = { "categoria.crear": "creó", "categoria.editar": "editó", "categoria.eliminar": "eliminó" };
      const equipo = numero(d, "equipo_id");
      const categoria = nombres.categoria !== null ? `la categoría ${entre(nombres.categoria)}` : id !== null ? `la categoría n.º ${id}` : "una categoría";
      return armar([sujeto, ` ${verbo[e.accion]} ${categoria}${equipo !== undefined ? ` del equipo ${equipoDe(equipo)}` : ""}.`], { icono: "etiqueta" });
    }
  }

  // ---------- Festivos ----------
  // `detalle`: `{fecha, nombre}` y, al renombrar, `antes` (`api/src/rutas/festivos.rs`).
  if (e.accion === "festivo.agregar" || e.accion === "festivo.renombrar" || e.accion === "festivo.quitar") {
    const festivo = texto(d, "nombre");
    const antes = texto(d, "antes");
    const dia = fecha(d, "fecha");
    const cuando: Trozo[] = dia ? [" (", corta(dia), ")"] : [];
    let que: string;
    if (e.accion === "festivo.renombrar") que = festivo && antes ? ` cambió el nombre del festivo ${antes} a ${festivo}` : " cambió el nombre de un festivo";
    else que = ` ${e.accion === "festivo.agregar" ? "agregó" : "quitó"} ${festivo ? `el festivo ${festivo}` : "un festivo"}`;
    return armar([sujeto, que, ...cuando, "."], { icono: "calendario" });
  }

  // ---------- Ausencias ----------
  // `detalle`: `{usuario_id, desde, hasta}` de la persona ausente (su nombre en `nombres.cuenta`)
  // y, al registrar, aprobar o cambiar las suplencias, `suplencias`, `cubiertas` y `pausadas`
  // (`api/src/rutas/ausencias.rs`). Una edición sin `suplencias` cambió las fechas o la nota.
  if (e.accion.startsWith("ausencia.")) {
    const con = { icono: "calendario" as NombreIcono };
    const ausente = numero(d, "usuario_id");
    const deQuien = nombres.cuenta !== null ? `de ${nombres.cuenta}` : ausente !== undefined ? `de la cuenta n.º ${ausente}` : "de una persona";
    const periodo = periodoDe(d);
    const cubiertas = numero(d, "cubiertas");
    const pausadas = numero(d, "pausadas");
    const cuantas =
      cubiertas !== undefined && pausadas !== undefined
        ? ` (${cubiertas} ${cubiertas === 1 ? "cubierta" : "cubiertas"}, ${pausadas} ${pausadas === 1 ? "pausada" : "pausadas"})`
        : "";
    const queda: Trozo[] = periodo.length ? [": queda", ...periodo] : [];
    switch (e.accion) {
      case "ausencia.solicitar":
        return armar([sujeto, " pidió ausencia", ...periodo, "."], con);
      case "ausencia.registrar":
        return armar([sujeto, ` registró la ausencia ${deQuien}`, ...periodo, `${cuantas}.`], con);
      case "ausencia.aprobar":
        return armar([sujeto, ` aprobó la ausencia ${deQuien}`, ...periodo, `${cuantas}.`], con);
      case "ausencia.rechazar":
        return armar([sujeto, ` rechazó la ausencia ${deQuien}`, ...periodo, "."], con);
      case "ausencia.editar":
        if (Array.isArray(d.suplencias)) return armar([sujeto, ` cambió las suplencias de la ausencia ${deQuien}`, ...periodo, `${cuantas}.`], con);
        return armar([sujeto, ` editó la ausencia ${deQuien}`, ...queda, "."], con);
      case "ausencia.cancelar": {
        // Ya empezada se acorta a ayer (`hasta` es el día anterior a la entrada); si no, se cancela entera.
        const hasta = fecha(d, "hasta");
        if (hasta !== undefined && hasta < e.fecha) return armar([sujeto, ` acortó la ausencia ${deQuien}`, ...queda, "."], con);
        return armar([sujeto, ` canceló la ausencia ${deQuien}`, ...periodo, "."], con);
      }
      case "ausencia.retirar":
        return armar([sujeto, " retiró su solicitud de ausencia", ...periodo, "."], con);
    }
  }

  // ---------- Actividades (series) ----------
  if (e.accion.startsWith("serie.")) {
    const serie = id ?? undefined;
    // Solo se enlaza lo que existe: una actividad borrada ya no tiene nombre.
    const enlace = serie !== undefined && nombres.actividad !== null ? `/actividad/${serie}` : undefined;
    const con = { icono: "tarjeta" as NombreIcono, ...(enlace ? { enlace } : {}) };
    const la = actividad(serie);
    const desde = fecha(d, "desde");
    const hasta = fecha(d, "hasta");
    switch (e.accion) {
      case "serie.crear": {
        const partes: string[] = [];
        const regla = REGLAS[texto(d, "regla_tipo") ?? ""];
        const inicio = fecha(d, "fecha_inicio");
        if (regla) partes.push(inicio ? `${regla}; empieza el ${fechaCorta(inicio, e.fecha)}.` : `${regla}.`);
        const lista = responsables(d);
        if (d.para_equipo === true) partes.push(`A cargo de: ${todoElEquipo()}.`);
        else if (lista !== undefined) {
          if (!(lista.length === 1 && lista[0] === e.usuario_id)) partes.push(`A cargo de: ${nombresDe(lista)}.`);
        } else {
          // Entrada vieja: una sola persona.
          const responsable = numero(d, "responsable_id");
          if (responsable !== undefined && responsable !== e.usuario_id) partes.push(`A cargo de: ${nombres.cuenta ?? `cuenta n.º ${responsable}`}.`);
        }
        return armar([sujeto, " creó ", ...la, "."], { ...con, ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}) });
      }
      case "serie.editar": {
        const campos = Array.isArray(d.campos) ? d.campos.filter((c): c is string => typeof c === "string").map((c) => CAMPOS_SERIE[c] ?? c) : [];
        return armar([sujeto, " editó ", ...la, "."], { ...con, ...(campos.length ? { nota: { texto: `Cambió: ${campos.join(", ")}.` } } : {}) });
      }
      case "serie.cortar": {
        const nueva = numero(d, "serie_nueva_id");
        const partes: string[] = [];
        if (nueva !== undefined && nueva !== serie) partes.push("Desde esa fecha sigue como una actividad nueva.");
        // Quién la lleva, solo si cambió (las entradas viejas no lo dicen, como antes).
        const ahora = responsables(d);
        const antes = responsables(d, "responsables_anteriores");
        if (d.para_equipo === true) {
          if (!(d.para_equipo_anterior === true && numero(d, "equipo_anterior_id") === numero(d, "equipo_id"))) partes.push(`A cargo de: ${todoElEquipo()}.`);
        } else if (ahora !== undefined && (antes === undefined || !mismaLista(ahora, antes))) {
          partes.push(`A cargo de: ${nombresDe(ahora)}.`);
        }
        return armar([sujeto, " cambió ", ...la, ...(desde ? [" desde el ", corta(desde)] : []), "."], { ...con, ...(partes.length ? { nota: { texto: partes.join(" ") } } : {}) });
      }
      case "serie.eliminar": {
        if (d.resultado === "terminada") return armar([sujeto, " terminó ", ...la, "."], con);
        // Las dos son un borrado real (`DELETE`, con sus fechas por `ON DELETE CASCADE`). Sin
        // `definitivo` solo se borra así una serie sin fechas registradas (`planear_eliminacion`).
        const despues = d.definitivo === true ? "Se borró para siempre, con todo lo registrado." : "Se borró porque no tenía fechas registradas.";
        return armar([sujeto, " eliminó ", ...la, "."], { ...con, nota: { texto: despues } });
      }
      case "serie.pausar": {
        const periodo: Trozo[] = desde ? (hasta ? [" del ", corta(desde), " al ", corta(hasta)] : [" desde el ", corta(desde)]) : [];
        return armar([sujeto, " pausó ", ...la, ...periodo, "."], { ...con, icono: "pausa" });
      }
      case "serie.reanudar": {
        if (d.quitada === true) return armar([sujeto, " reanudó ", ...la, " antes de que empezara la pausa."], { ...con, icono: "reanudar" });
        const periodo: Trozo[] = desde && hasta ? [": la pausa quedó del ", corta(desde), " al ", corta(hasta)] : [];
        return armar([sujeto, " reanudó ", ...la, ...periodo, "."], { ...con, icono: "reanudar" });
      }
      case "serie.quitar_pausa": {
        const periodo: Trozo[] = desde ? (hasta ? [" del ", corta(desde), " al ", corta(hasta)] : [" del ", corta(desde)]) : [];
        return armar([sujeto, " quitó la pausa", ...periodo, " de ", ...la, "."], { ...con, icono: "pausa" });
      }
    }
  }

  // ---------- Subtareas de una actividad (entidad "serie") ----------
  if (e.accion.startsWith("subtarea.")) {
    const serie = numero(d, "serie_id") ?? id ?? undefined;
    const enlace = serie !== undefined && nombres.actividad !== null ? `/actividad/${serie}` : undefined;
    const con = { icono: "subtareas" as NombreIcono, ...(enlace ? { enlace } : {}) };
    const la = actividad(serie);
    switch (e.accion) {
      case "subtarea.agregar": {
        const cuantas = numero(d, "cuantas");
        const que = cuantas === undefined ? " agregó subtareas a " : ` agregó ${cuantas} ${cuantas === 1 ? "subtarea" : "subtareas"} a `;
        return armar([sujeto, que, ...la, "."], con);
      }
      case "subtarea.renombrar":
        return armar([sujeto, " renombró una subtarea de ", ...la, "."], con);
      case "subtarea.eliminar":
        return armar([sujeto, " quitó una subtarea de ", ...la, "."], con);
      case "subtarea.reordenar":
        return armar([sujeto, " reordenó las subtareas de ", ...la, "."], con);
    }
  }

  // ---------- Fechas de actividades (ocurrencias) ----------
  if (e.accion in OCURRENCIAS || e.accion === "ocurrencia.subtarea") {
    const serie = numero(d, "serie_id");
    const original = fecha(d, "fecha_original");
    const existe = serie !== undefined && nombres.actividad !== null;
    const enlace = existe ? (original ? `/actividad/${serie}?fecha=${original}` : `/actividad/${serie}`) : undefined;
    const icono = ICONOS_OCURRENCIA[e.accion];
    // Primero qué y después cuándo: "completó «Revisar alertas» del 1 dic". Sin título,
    // "completó la actividad n.º 12 del 1 dic"; sin día, "completó una fecha de «…»".
    const cual: Trozo[] =
      serie === undefined ? ["una actividad"] : nombres.actividad !== null ? ["«", { texto: nombres.actividad, forma: "enlace" }, "»"] : [`la actividad n.º ${serie}`];
    const cuando: Trozo[] = original ? [" del ", corta(original)] : [];
    const que: Trozo[] = e.accion === "ocurrencia.subtarea" ? [` ${d.hecha === false ? "desmarcó" : "marcó"} una subtarea de `, ...cual] : original ? [` ${OCURRENCIAS[e.accion]} `, ...cual] : [` ${OCURRENCIAS[e.accion]} una fecha de `, ...cual];
    return armar([sujeto, ...que, ...cuando, "."], { icono, ...(enlace ? { enlace } : {}) });
  }

  // Acción que esta versión no conoce: se dice quién, con su nombre técnico entre paréntesis.
  return armar([sujeto, ` hizo un cambio (${e.accion}).`], { icono: "info" });
}
