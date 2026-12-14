// Servidor que se hace pasar por la API de Resend: guarda cada petición para que las pruebas
// la lean y responde lo que la prueba programe (200 con un id, por defecto).
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";

/** Una petición recibida, tal como llegó. */
export interface PeticionResend {
  metodo: string;
  ruta: string;
  /** Cabeceras con el nombre en minúsculas (como las entrega `node:http`). */
  cabeceras: IncomingHttpHeaders;
  /** El cuerpo como texto. */
  texto: string;
  /** El cuerpo leído como JSON, o `undefined` si no lo es. */
  cuerpo: unknown;
}

interface Respuesta {
  estado: number;
  cuerpo: unknown;
}

let servidor: Server | undefined;
let recibidas: PeticionResend[] = [];
let programadas: Respuesta[] = [];
let contador = 0;

function leerJson(texto: string): unknown {
  try {
    return JSON.parse(texto);
  } catch {
    return undefined;
  }
}

/** Arranca el simulador en `127.0.0.1:puerto`; termina cuando ya escucha. */
export async function arrancar(puerto: number): Promise<void> {
  if (servidor) throw new Error("El simulador de Resend ya está corriendo");
  const nuevo = createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (parte: Buffer) => partes.push(parte));
    req.on("end", () => {
      const texto = Buffer.concat(partes).toString("utf8");
      recibidas.push({
        metodo: req.method ?? "",
        ruta: req.url ?? "",
        cabeceras: req.headers,
        texto,
        cuerpo: leerJson(texto),
      });
      contador += 1;
      const respuesta = programadas.shift() ?? {
        estado: 200,
        cuerpo: { id: `simulado-${contador}` },
      };
      const salida =
        typeof respuesta.cuerpo === "string" ? respuesta.cuerpo : JSON.stringify(respuesta.cuerpo);
      res.writeHead(respuesta.estado, { "Content-Type": "application/json" });
      res.end(salida);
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
export function peticiones(): PeticionResend[] {
  return [...recibidas];
}

/** Olvida las peticiones recibidas y las respuestas programadas que no se usaron. */
export function limpiar(): void {
  recibidas = [];
  programadas = [];
}

/**
 * Programa la respuesta de la siguiente petición (se encolan: una por llamada). Un `cuerpo`
 * de texto se envía tal cual (para probar cuerpos que no son JSON); otro valor, como JSON.
 */
export function programar(estado: number, cuerpo: unknown): void {
  programadas.push({ estado, cuerpo });
}
