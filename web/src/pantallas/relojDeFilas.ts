import type { Item } from "../api/actividades";

/** Clave de una ocurrencia: serie y fecha original. */
export const claveDe = (item: Pick<Item, "serie_id" | "fecha_original">) => `${item.serie_id}-${item.fecha_original}`;

/** Quién cambia una fila: un cambio local (optimista o reversión) o la respuesta de un `PUT`. */
export type Origen = "local" | "servidor";

/**
 * Lo que comparten Hoy (`useVistaHoy`) y el calendario (`useCalendario`) para que una recarga
 * silenciosa que llega tarde no pise un cambio más nuevo de la pantalla.
 *
 * Cada cambio de una fila sube un reloj y se anota en la fila. Una petición de la lista anota
 * el reloj al salir (`salida`); al responder, `fusionar` deja que la fila que cambió después de
 * esa salida, o que tiene un `PUT` en vuelo, conserve lo que hay en pantalla (aunque la
 * respuesta ya no la traiga: se queda tras la fila que tenía antes); las demás toman lo del
 * servidor. Una fila quitada después de la salida no vuelve. Si se conservó alguna, se pide
 * converger: UNA recarga más cuando ya no quede nada en vuelo (`convergerAhora`). Además se
 * recuerda, por fila, el último estado conocido del servidor: a él vuelve una reversión.
 */
export class RelojDeFilas {
  private reloj = 0;
  private readonly cambioLocal = new Map<string, number>();
  private readonly cambioServidor = new Map<string, number>();
  private readonly quitadas = new Map<string, number>();
  private readonly servidor = new Map<string, Item>();
  private readonly enVuelo = new Set<string>();
  private pendiente = false;

  /** El reloj al salir una petición de la lista. */
  salida(): number {
    return this.reloj;
  }

  /** Anota un cambio de la fila; con `origen` "servidor", lo recuerda como su último estado conocido. */
  anotarCambio(clave: string, nuevo: Item, origen: Origen): void {
    this.reloj += 1;
    this.cambioLocal.set(clave, this.reloj);
    if (origen === "servidor") {
      this.cambioServidor.set(clave, this.reloj);
      this.servidor.set(clave, nuevo);
    }
  }

  /** Anota que la fila salió de la vista (p. ej. pospuesta fuera de ella). */
  anotarQuitada(clave: string): void {
    this.reloj += 1;
    this.quitadas.set(clave, this.reloj);
    this.servidor.delete(clave);
  }

  /** La fila tiene un cambio propio más nuevo que la petición que salió en `salida`, o uno en vuelo. */
  private propiaVigente(clave: string, salida: number): boolean {
    return (this.cambioLocal.get(clave) ?? -1) > salida || this.enVuelo.has(clave);
  }

  /**
   * Fusiona una lista de la respuesta con la que había en pantalla (`previa`). `local` son las
   * filas en pantalla de toda la vista y `enRespuesta`, las claves de toda la respuesta (en Hoy
   * una fila puede pasar de una sección a otra). Si conserva alguna fila, deja pedida la
   * convergencia.
   */
  fusionar(lista: Item[], previa: Item[], salida: number, local: Map<string, Item>, enRespuesta: Set<string>): Item[] {
    let conservadas = 0;
    const fusionada = lista
      .filter((i) => {
        // Lo quitado después de que esta petición salió no vuelve (y se converge).
        const quitada = (this.quitadas.get(claveDe(i)) ?? -1) > salida;
        if (quitada) conservadas += 1;
        return !quitada;
      })
      .map((delServidor) => {
        const clave = claveDe(delServidor);
        // Lo del servidor es lo más reciente conocido, salvo que un PUT respondiera después.
        if ((this.cambioServidor.get(clave) ?? -1) <= salida) this.servidor.set(clave, delServidor);
        const propia = local.get(clave);
        if (propia && this.propiaVigente(clave, salida)) {
          conservadas += 1;
          return propia;
        }
        return delServidor;
      });
    // Una fila con un cambio propio que la respuesta ya no trae se queda en su lugar, tras la
    // fila más cercana que tenía antes, hasta la recarga de convergencia.
    previa.forEach((propia, i) => {
      const clave = claveDe(propia);
      if (enRespuesta.has(clave) || !this.propiaVigente(clave, salida)) return;
      conservadas += 1;
      let antes = -1;
      for (let j = i - 1; j >= 0 && antes < 0; j -= 1) antes = fusionada.findIndex((f) => claveDe(f) === claveDe(previa[j]));
      fusionada.splice(antes + 1, 0, propia);
    });
    if (conservadas > 0) this.pendiente = true;
    return fusionada;
  }

  /** Último estado de la fila conocido del servidor (lo que hay "debajo" de lo optimista). */
  delServidor(clave: string): Item | undefined {
    return this.servidor.get(clave);
  }

  /** Hay un `PUT` en vuelo para esa fila. */
  ocupada(clave: string): boolean {
    return this.enVuelo.has(clave);
  }

  empezar(clave: string): void {
    this.enVuelo.add(clave);
  }

  terminar(clave: string): void {
    this.enVuelo.delete(clave);
  }

  /** `true` (y la da por pedida) si hay una convergencia pendiente y ya no queda nada en vuelo. */
  convergerAhora(): boolean {
    if (!this.pendiente || this.enVuelo.size > 0) return false;
    this.pendiente = false;
    return true;
  }

  /** Olvida la convergencia pendiente (la vista se desmontó o cambió de consulta). */
  olvidarConvergencia(): void {
    this.pendiente = false;
  }

  /** Otra consulta: lo recordado del servidor y los cambios anotados eran de la anterior. */
  reiniciar(): void {
    this.cambioLocal.clear();
    this.cambioServidor.clear();
    this.quitadas.clear();
    this.servidor.clear();
    this.pendiente = false;
  }
}
