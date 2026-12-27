// Siembra de datos y cliente HTTP para las pruebas que necesitan sesión.
// Lo reutilizan las pruebas de las tareas siguientes: ver README.md.
import { createHmac } from "node:crypto";
import { BASE } from "./base";
import { lit, sql } from "./bd";

/** Contraseña de todos los usuarios sembrados (salvo que se indique otro hash). */
export const CONTRASENA_PRUEBA = "contraseña de prueba 2026";
/** Hash Argon2id de `CONTRASENA_PRUEBA`, generado una vez con `contrasena::hashear`. */
export const HASH_PRUEBA =
  "$argon2id$v=19$m=19456,t=2,p=1$3QxDKAWoos/ckNocOZxa3A$zep4D9Tf8dLr4QPBSL5ron9isYGD+zpxTkySvbZgLaI";
/** Origen del servidor de pruebas (lo que manda un navegador en `Origin`). */
export const ORIGEN = BASE;

const INSTANTE_SIEMBRA = "2026-11-10T12:00:00Z";
/**
 * `desde` por omisión de la pertenencia al equipo de una cuenta sembrada: antes de cualquier
 * fecha de las pruebas, para que las tareas del equipo entero le cuenten desde siempre.
 */
export const DESDE_EQUIPO_SIEMBRA = "2026-01-01";
let contador = 0;

/** Correo distinto en cada llamada (y en cada archivo de pruebas). */
export function correoUnico(prefijo = "usuario"): string {
  contador += 1;
  return `${prefijo}-${process.pid}-${Date.now()}-${contador}@pruebas.mx`;
}

/** Instante `YYYY-MM-DDTHH:MM:SSZ` (sin milisegundos) de `ms`. */
export function instante(ms: number): string {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** Crea un equipo y devuelve su id. */
export function sembrarEquipo(nombre = "Equipo de prueba"): number {
  const filas = sql(
    `INSERT INTO equipos (nombre, creado_en) VALUES (${lit(nombre)}, ${lit(INSTANTE_SIEMBRA)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

export type Rol = "admin" | "jefe" | "miembro";

export interface OpcionesUsuario {
  correo?: string;
  nombre?: string;
  rol?: Rol;
  equipoId?: number | null;
  debeCambiarContrasena?: boolean;
  activo?: boolean;
  hash?: string;
  /** `desde` de su pertenencia abierta al equipo (solo con `equipoId`); ver `DESDE_EQUIPO_SIEMBRA`. */
  desdeEquipo?: string;
}

export interface UsuarioSembrado {
  id: number;
  correo: string;
}

/** Crea un usuario (por omisión: miembro activo, sin equipo, con `CONTRASENA_PRUEBA`). */
export function sembrarUsuario(opciones: OpcionesUsuario = {}): UsuarioSembrado {
  return sembrarUsuarios([opciones])[0];
}

/**
 * Crea varios usuarios con una sola llamada a `sql` (mismas opciones que `sembrarUsuario`). Una
 * cuenta con equipo recibe además su pertenencia abierta (como la migración 0007 y el alta por
 * la API), desde `desdeEquipo`.
 */
export function sembrarUsuarios(lista: OpcionesUsuario[]): UsuarioSembrado[] {
  const correos = lista.map((o) => o.correo ?? correoUnico(o.rol ?? "miembro"));
  const sentencias = lista.map((opciones, i) => {
    const usuario = `INSERT INTO usuarios (equipo_id, nombre, correo, rol, hash_contrasena,
                             debe_cambiar_contrasena, activo, creado_en)
       VALUES (${lit(opciones.equipoId ?? null)}, ${lit(opciones.nombre ?? "Persona de prueba")},
               ${lit(correos[i])}, ${lit(opciones.rol ?? "miembro")}, ${lit(opciones.hash ?? HASH_PRUEBA)},
               ${lit(opciones.debeCambiarContrasena ?? false)}, ${lit(opciones.activo ?? true)},
               ${lit(INSTANTE_SIEMBRA)})
       RETURNING id`;
    if (opciones.equipoId == null) return usuario;
    // Sin RETURNING: no agrega filas al resultado (cada `RETURNING id` sigue siendo una cuenta).
    return `${usuario};
       INSERT INTO pertenencias (usuario_id, equipo_id, desde)
       SELECT id, equipo_id, ${lit(opciones.desdeEquipo ?? DESDE_EQUIPO_SIEMBRA)} FROM usuarios
       WHERE correo = ${lit(correos[i])}`;
  });
  const filas = sql(sentencias.join(";\n"));
  return filas.map((f, i) => ({ id: Number(f.id), correo: correos[i] }));
}

export interface OpcionesPedir {
  /** Correo de Access (`X-Dev-Correo`). */
  correo?: string;
  /** Encabezado `Cookie` completo, p. ej. `__Host-sesion=...`. */
  cookie?: string;
  /** Se envía como JSON. */
  cuerpo?: unknown;
  /** Milisegundos simulados (`X-Dev-Ahora`). */
  ahora?: number;
  /** `Origin`: por omisión `ORIGEN` en los métodos que modifican; `null` lo omite. */
  origen?: string | null;
}

/** Petición a la API con los encabezados de desarrollo. */
export function pedir(metodo: string, ruta: string, opciones: OpcionesPedir = {}): Promise<Response> {
  const encabezados: Record<string, string> = {};
  if (opciones.correo !== undefined) encabezados["X-Dev-Correo"] = opciones.correo;
  if (opciones.cookie !== undefined) encabezados["Cookie"] = opciones.cookie;
  if (opciones.ahora !== undefined) encabezados["X-Dev-Ahora"] = String(opciones.ahora);
  const modifica = !["GET", "HEAD", "OPTIONS"].includes(metodo);
  const origen = opciones.origen === undefined ? (modifica ? ORIGEN : null) : opciones.origen;
  if (origen !== null) encabezados["Origin"] = origen;
  let body: string | undefined;
  if (opciones.cuerpo !== undefined) {
    encabezados["Content-Type"] = "application/json";
    body = JSON.stringify(opciones.cuerpo);
  }
  return fetch(`${BASE}${ruta}`, { method: metodo, headers: encabezados, body });
}

/** `__Host-sesion=<valor>` del `Set-Cookie` de una respuesta; lanza si no viene. */
export function cookieDe(respuesta: Response): string {
  const encabezado = respuesta.headers.get("set-cookie");
  if (!encabezado) throw new Error(`La respuesta (${respuesta.status}) no trae Set-Cookie`);
  return encabezado.split(";")[0];
}

/**
 * Inicia sesión (con el correo de Access igual al de la cuenta) y devuelve el encabezado
 * `Cookie` (`__Host-sesion=...`). Lanza si no responde 200.
 */
export async function iniciarSesion(
  correo: string,
  contrasena: string = CONTRASENA_PRUEBA,
  codigo?: string,
  ahora?: number,
): Promise<string> {
  const respuesta = await pedir("POST", "/api/sesion", {
    correo,
    ahora,
    cuerpo: codigo === undefined ? { correo, contrasena } : { correo, contrasena, codigo },
  });
  if (respuesta.status !== 200) {
    throw new Error(`iniciarSesion(${correo}): ${respuesta.status} ${await respuesta.text()}`);
  }
  return cookieDe(respuesta);
}

/** Bytes de un texto base32 (RFC 4648, sin relleno). */
export function base32ABytes(texto: string): Buffer {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const caracter of texto.replace(/=+$/, "").toUpperCase()) {
    const indice = alfabeto.indexOf(caracter);
    if (indice < 0) throw new Error(`Carácter base32 inválido: ${caracter}`);
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((valor >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/** Secreto base32 (`secret=`) de un URI `otpauth://`. */
export function secretoDeUri(uri: string): string {
  const secreto = new URL(uri).searchParams.get("secret");
  if (!secreto) throw new Error(`URI sin secreto: ${uri}`);
  return secreto;
}

/** Código TOTP (RFC 6238: HMAC-SHA1, 6 dígitos, 30 s) del secreto base32 en `ahoraMs`. */
export function codigoTotp(secretoBase32: string, ahoraMs: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(ahoraMs / 1000 / 30)));
  const resumen = createHmac("sha1", base32ABytes(secretoBase32)).update(contador).digest();
  const desplazamiento = resumen[resumen.length - 1] & 0x0f;
  const valor = (resumen.readUInt32BE(desplazamiento) & 0x7fffffff) % 1_000_000;
  return String(valor).padStart(6, "0");
}

/** Duración de un paso TOTP en milisegundos. */
export const PASO_TOTP_MS = 30_000;

/**
 * Activa TOTP para la sesión `cookie` (genera el secreto y lo confirma con la contraseña de la
 * cuenta y el código del paso ANTERIOR a `ahora`, que Kairos todavía acepta). Así el código del
 * momento, `codigoTotp(secreto, ahora)`, sigue sin usar: un código ya aceptado no vale otra vez
 * (anti-replay). Devuelve el secreto base32 y los 10 códigos de recuperación.
 */
export async function activarTotp(
  correo: string,
  cookie: string,
  ahora: number,
  contrasena: string = CONTRASENA_PRUEBA,
): Promise<{ secreto: string; codigos: string[] }> {
  const inicio = await pedir("POST", "/api/yo/totp", { correo, cookie, ahora });
  if (inicio.status !== 200) throw new Error(`POST /api/yo/totp: ${inicio.status}`);
  const secreto = secretoDeUri((await inicio.json()).uri);
  const confirmacion = await pedir("POST", "/api/yo/totp", {
    correo,
    cookie,
    ahora,
    cuerpo: { codigo: codigoTotp(secreto, ahora - PASO_TOTP_MS), contrasena },
  });
  if (confirmacion.status !== 200) {
    throw new Error(`Confirmar TOTP: ${confirmacion.status} ${await confirmacion.text()}`);
  }
  return { secreto, codigos: (await confirmacion.json()).codigos_recuperacion };
}

export interface SesionSembrada extends UsuarioSembrado {
  /** Encabezado `Cookie` (`__Host-sesion=...`). */
  cookie: string;
}

/**
 * Administrador listo para usar las rutas de administración: lo siembra, inicia sesión y
 * activa su TOTP (en las pruebas es obligatorio para `admin`; sin él queda restringido).
 */
export async function sesionAdmin(opciones: OpcionesUsuario = {}): Promise<SesionSembrada> {
  return conSesionAdmin(sembrarUsuario({ ...opciones, rol: "admin" }));
}

/** Inicia sesión con un administrador ya sembrado y activa su TOTP. */
export async function conSesionAdmin(admin: UsuarioSembrado): Promise<SesionSembrada> {
  const cookie = await iniciarSesion(admin.correo);
  await activarTotp(admin.correo, cookie, Date.now());
  return { ...admin, cookie };
}

/** Crea una categoría del equipo y devuelve su id. */
export function sembrarCategoria(equipoId: number, nombre = "Categoría de prueba", color = "#336699"): number {
  const filas = sql(
    `INSERT INTO categorias (equipo_id, nombre, color) VALUES (${lit(equipoId)}, ${lit(nombre)}, ${lit(color)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

/** Crea una subtarea de la serie y devuelve su id. */
export function sembrarSubtarea(serieId: number, titulo: string, orden: number): number {
  const filas = sql(
    `INSERT INTO subtareas (serie_id, titulo, orden) VALUES (${lit(serieId)}, ${lit(titulo)}, ${lit(orden)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

/** Crea una pausa de la serie (`hasta` null: sin fin) y devuelve su id. */
export function sembrarPausa(serieId: number, desde: string, hasta: string | null = null): number {
  const filas = sql(
    `INSERT INTO pausas (serie_id, desde, hasta) VALUES (${lit(serieId)}, ${lit(desde)}, ${lit(hasta)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

export interface OpcionesOcurrencia {
  serieId: number;
  fechaOriginal: string;
  estado: "pendiente" | "completada" | "pospuesta" | "omitida";
  fechaNueva?: string | null;
  motivo?: string | null;
  comentario?: string | null;
  completadaEn?: string | null;
  completadaPor?: number | null;
  /** La fecha que tocaba al resolverla (null: la original). */
  fechaTocaba?: string | null;
  version?: number;
}

/** Crea la fila de una ocurrencia y devuelve su id. */
export function sembrarOcurrencia(o: OpcionesOcurrencia): number {
  const filas = sql(
    `INSERT INTO ocurrencias (serie_id, fecha_original, estado, fecha_nueva, motivo, comentario,
                              completada_en, completada_por, version, actualizado_en,
                              fecha_tocaba)
     VALUES (${lit(o.serieId)}, ${lit(o.fechaOriginal)}, ${lit(o.estado)}, ${lit(o.fechaNueva)},
             ${lit(o.motivo)}, ${lit(o.comentario)}, ${lit(o.completadaEn)}, ${lit(o.completadaPor)},
             ${lit(o.version ?? 1)}, ${lit(INSTANTE_SIEMBRA)}, ${lit(o.fechaTocaba)})
     RETURNING id`,
  );
  return Number(filas[0].id);
}

/** Agrega un festivo (con la primera cuenta como autora); quítalo con `quitarFestivo` al terminar. */
export function sembrarFestivo(fecha: string, nombre: string, agregadoEl = "2026-01-01"): void {
  sql(
    `INSERT INTO festivos (fecha, nombre, agregado_el, agregado_por)
     VALUES (${lit(fecha)}, ${lit(nombre)}, ${lit(agregadoEl)}, (SELECT min(id) FROM usuarios))`,
  );
}

/** Quita un festivo: la base es la misma para todos los archivos de pruebas. */
export function quitarFestivo(fecha: string): void {
  sql(`DELETE FROM festivos WHERE fecha = ${lit(fecha)}`);
}

export interface OpcionesSerie {
  titulo: string;
  /** Quien la crea y la lleva sola. */
  usuarioId: number;
  equipoId?: number | null;
  reglaTipo: "unica" | "diaria" | "semanal" | "mensual_dia" | "mensual_posicion" | "anual";
  intervalo?: number | null;
  diasSemana?: number | null;
  diaMes?: number | null;
  posicion?: number | null;
  mes?: number | null;
  fechaInicio: string;
  fechaFin?: string | null;
  arrastrar?: boolean;
  /** Es del equipo entero (`equipoId`). */
  paraEquipo?: boolean;
  /** Qué hace en día no hábil (por omisión, `igual`). */
  siNoHabil?: "igual" | "saltar" | "siguiente" | "anterior";
}

/** Crea una serie directamente en la base y devuelve su id. */
export function sembrarSerie(s: OpcionesSerie): number {
  const filas = sql(
    `INSERT INTO series (equipo_id, creador_id, responsable_id, titulo, prioridad, regla_tipo,
                         regla_intervalo, regla_dias_semana, regla_dia_mes, regla_posicion, regla_mes,
                         fecha_inicio, fecha_fin, arrastrar, creado_en, para_equipo, si_no_habil)
     VALUES (${lit(s.equipoId)}, ${lit(s.usuarioId)}, ${lit(s.usuarioId)}, ${lit(s.titulo)}, 'media',
             ${lit(s.reglaTipo)}, ${lit(s.intervalo === undefined ? 1 : s.intervalo)}, ${lit(s.diasSemana)},
             ${lit(s.diaMes)}, ${lit(s.posicion)}, ${lit(s.mes)}, ${lit(s.fechaInicio)}, ${lit(s.fechaFin)},
             ${lit(s.arrastrar ?? false)}, ${lit(INSTANTE_SIEMBRA)}, ${lit(s.paraEquipo ?? false)},
             ${lit(s.siNoHabil ?? "igual")})
     RETURNING id`,
  );
  const id = Number(filas[0].id);
  if (!s.paraEquipo) {
    sql(`INSERT INTO responsables_serie (serie_id, usuario_id) VALUES (${lit(id)}, ${lit(s.usuarioId)})`);
  }
  return id;
}
