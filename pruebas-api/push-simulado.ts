// Servidor que se hace pasar por un servicio de push (FCM, Mozilla...): guarda cada petición
// con su cuerpo cifrado crudo y responde lo que la prueba programe (201, por defecto). Además
// descifra el cuerpo (RFC 8291, `aes128gcm`) para que las pruebas lean el JSON.
import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";

/** Una petición recibida, tal como llegó. */
export interface PeticionPush {
  metodo: string;
  ruta: string;
  /** Cabeceras con el nombre en minúsculas (como las entrega `node:http`). */
  cabeceras: IncomingHttpHeaders;
  /** El cuerpo crudo (cifrado). */
  cuerpo: Buffer;
}

/** Claves de un equipo de prueba, en base64url, como las entrega un navegador al suscribirse. */
export interface ParCliente {
  publicaB64url: string;
  privadaB64url: string;
  authB64url: string;
}

let servidor: Server | undefined;
let recibidas: PeticionPush[] = [];
/** Respuestas programadas: el estado y cuánto se demora en responder. */
let programadas: { estado: number; demoraMs: number }[] = [];

/** Arranca el simulador en `127.0.0.1:puerto`; termina cuando ya escucha. */
export async function arrancar(puerto: number): Promise<void> {
  if (servidor) throw new Error("El simulador de push ya está corriendo");
  const nuevo = createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (parte: Buffer) => partes.push(parte));
    req.on("end", () => {
      recibidas.push({
        metodo: req.method ?? "",
        ruta: req.url ?? "",
        cabeceras: req.headers,
        cuerpo: Buffer.concat(partes),
      });
      const { estado, demoraMs } = programadas.shift() ?? { estado: 201, demoraMs: 0 };
      const responder = () => {
        // El Worker pudo abortar mientras tanto: ya no hay a quién responder.
        if (res.destroyed) return;
        // Una redirección apunta a otra ruta del mismo simulador: si el Worker la siguiera, se
        // vería como una segunda petición.
        res.writeHead(estado, estado >= 300 && estado < 400 ? { Location: "/push/redirigido" } : {});
        res.end();
      };
      if (demoraMs > 0) setTimeout(responder, demoraMs);
      else responder();
    });
  });
  await new Promise<void>((resolver, rechazar) => {
    nuevo.once("error", rechazar);
    nuevo.listen(puerto, "127.0.0.1", () => resolver());
  });
  servidor = nuevo;
}

/** Detiene el simulador (si corre) y olvida lo recibido y lo programado. */
export async function detener(): Promise<void> {
  const actual = servidor;
  servidor = undefined;
  limpiar();
  if (!actual) return;
  await new Promise<void>((resolver) => actual.close(() => resolver()));
}

/** Copia de las peticiones recibidas, en orden de llegada. */
export function peticiones(): PeticionPush[] {
  return [...recibidas];
}

/** Olvida las peticiones recibidas y las respuestas programadas que no se usaron. */
export function limpiar(): void {
  recibidas = [];
  programadas = [];
}

/**
 * Programa el estado de la siguiente petición (se encolan: una por llamada). Un 3xx lleva
 * `Location: /push/redirigido`. Con `demoraMs`, la respuesta tarda eso en salir (para que el
 * Worker se canse de esperar).
 */
export function programar(estado: number, demoraMs = 0): void {
  programadas.push({ estado, demoraMs });
}

/** Un par de claves de equipo nuevo, para crear suscripciones válidas. */
export function parCliente(): ParCliente {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicaB64url: ecdh.getPublicKey().toString("base64url"),
    privadaB64url: ecdh.getPrivateKey().toString("base64url"),
    authB64url: randomBytes(16).toString("base64url"),
  };
}

function hmac(clave: Buffer, ...partes: Buffer[]): Buffer {
  const mac = createHmac("sha256", clave);
  for (const parte of partes) mac.update(parte);
  return mac.digest();
}

/** Deriva la clave de contenido y el nonce (RFC 8291, §3.3 y §3.4; RFC 8188, §2.2 y §2.3). */
function derivar(
  secreto: Buffer,
  auth: Buffer,
  publicaCliente: Buffer,
  publicaServidor: Buffer,
  sal: Buffer,
): { cek: Buffer; nonce: Buffer } {
  const prkClave = hmac(auth, secreto);
  const ikm = hmac(
    prkClave,
    Buffer.from("WebPush: info\0"),
    publicaCliente,
    publicaServidor,
    Buffer.from([1]),
  );
  const prk = hmac(sal, ikm);
  return {
    cek: hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])).subarray(0, 16),
    nonce: hmac(prk, Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])).subarray(0, 12),
  };
}

/** Descifra el cuerpo `aes128gcm` de `peticion` con las claves del equipo y lo lee como JSON. */
export function descifrar(
  peticion: PeticionPush,
  privadaClienteB64url: string,
  authB64url: string,
): unknown {
  const cuerpo = peticion.cuerpo;
  const sal = cuerpo.subarray(0, 16);
  const largoId = cuerpo[20];
  if (largoId !== 65) throw new Error("Encabezado aes128gcm inesperado");
  const publicaServidor = cuerpo.subarray(21, 86);
  const registro = cuerpo.subarray(86);

  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(Buffer.from(privadaClienteB64url, "base64url"));
  const secreto = ecdh.computeSecret(publicaServidor);
  const { cek, nonce } = derivar(
    secreto,
    Buffer.from(authB64url, "base64url"),
    ecdh.getPublicKey(),
    publicaServidor,
    sal,
  );
  const descifrador = createDecipheriv("aes-128-gcm", cek, nonce);
  descifrador.setAuthTag(registro.subarray(registro.length - 16));
  const claro = Buffer.concat([
    descifrador.update(registro.subarray(0, registro.length - 16)),
    descifrador.final(),
  ]);
  // Quita el relleno (ceros) y el delimitador final (0x02).
  let fin = claro.length;
  while (fin > 0 && claro[fin - 1] === 0) fin -= 1;
  if (fin === 0 || claro[fin - 1] !== 2) throw new Error("Delimitador final ausente");
  return JSON.parse(claro.subarray(0, fin - 1).toString("utf8"));
}
