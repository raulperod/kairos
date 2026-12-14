import { type FormEvent, useId, useRef, useState } from "react";
import { cerrarPausa, type Pausa, pausar, quitarPausa } from "../../api/actividades";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { Icono } from "../../componentes/Icono";
import { Modal } from "../../componentes/Modal";
import { Nota } from "../../componentes/Nota";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { fechaCorta, sumarDias } from "../../fechas";
import { fechaLegible } from "./fechasEnTexto";

/** Programada (aún no empieza), vigente (hoy está en pausa) o terminada. */
export type EstadoPausa = "programada" | "vigente" | "terminada";

export function estadoDePausa(pausa: Pausa, hoy: string): EstadoPausa {
  if (pausa.desde > hoy) return "programada";
  if (pausa.hasta !== null && pausa.hasta < hoy) return "terminada";
  return "vigente";
}

interface Props {
  serieId: number;
  pausas: Pausa[];
  /** Fecha de hoy (la del servidor si sigue vigente). */
  fechaHoy: string;
  /** Se puede pausar, reanudar y quitar (permiso de editar y la serie no está eliminada). */
  editable: boolean;
  /** Dice el resultado en la región viva de la pantalla. */
  anunciar(texto: string): void;
  /** Las pausas cambiaron: vuelve a pedir el detalle (las fechas próximas también cambian). */
  alCambiar(): void;
}

/**
 * Las pausas de la serie: programadas (con "Quitar"), la vigente (con "Reanudar") y las
 * terminadas. "Pausar" abre un cuadro con desde y hasta opcional. Un 409 o un 404 recargan.
 */
export function SeccionPausas({ serieId, pausas, fechaHoy, editable, anunciar, alCambiar }: Props) {
  const [abierto, setAbierto] = useState(false);
  const [ocupada, setOcupada] = useState<number | null>(null);
  // "info": las pausas cambiaron por otro lado y ya se actualizaron (no es un error).
  const [mensaje, setMensaje] = useState<{ texto: string; tipo: "info" | "error" } | null>(null);
  // La pausa programada que se quiere quitar: se confirma antes.
  const [porQuitar, setPorQuitar] = useState<Pausa | null>(null);
  // El botón usado desaparece al recargar: el foco pasa al encabezado de la sección.
  const encabezado = useRef<HTMLHeadingElement>(null);
  const vigente = pausas.some((p) => estadoDePausa(p, fechaHoy) === "vigente");

  /** Una acción sobre una pausa ya guardada: espera la respuesta y lo dice. */
  async function sobrePausa(pausa: Pausa, enviar: () => Promise<string>) {
    if (ocupada !== null) return;
    setOcupada(pausa.id);
    setMensaje(null);
    try {
      anunciar(await enviar());
      encabezado.current?.focus();
      alCambiar();
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      const cambiaron = error.estado === 409 || error.estado === 404;
      const texto = cambiaron ? "Alguien más cambió las pausas. Se actualizaron." : error.mensaje;
      setMensaje({ texto, tipo: cambiaron ? "info" : "error" });
      anunciar(texto);
      if (cambiaron) alCambiar();
    } finally {
      setOcupada(null);
    }
  }

  const reanudar = (pausa: Pausa) =>
    sobrePausa(pausa, async () => {
      // Se cierra con fecha de ayer: lo de hoy vuelve a aparecer.
      const cerrada = await cerrarPausa(serieId, pausa.id, sumarDias(fechaHoy, -1));
      return cerrada.quitada ? "Pausa quitada: nunca llegó a aplicar. Actividad reanudada." : "Actividad reanudada.";
    });

  const quitar = (pausa: Pausa) =>
    sobrePausa(pausa, async () => {
      await quitarPausa(serieId, pausa.id);
      return "Pausa quitada.";
    });

  return (
    <section className="detalle__seccion" aria-labelledby="detalle-pausas">
      <div className="detalle__seccion-cabeza">
        <h2 className="detalle__subtitulo" id="detalle-pausas" ref={encabezado} tabIndex={-1}>
          Pausas
        </h2>
        {editable && (
          <Boton variante="secundario" onClick={() => setAbierto(true)}>
            <Icono nombre="pausa" />
            Pausar
          </Boton>
        )}
      </div>
      {pausas.length === 0 ? (
        <p className="detalle__nota">No tiene pausas.</p>
      ) : (
        <ul className="lista" aria-labelledby="detalle-pausas">
          {pausas.map((pausa) => {
            const estado = estadoDePausa(pausa, fechaHoy);
            const idFechas = `pausa-${pausa.id}-fechas`;
            return (
              <li key={pausa.id} className="lista__fila pausa">
                <span className="pausa__fechas" id={idFechas}>
                  {pausa.hasta === null ? (
                    <>
                      Desde <time dateTime={pausa.desde}>{fechaCorta(pausa.desde)}</time>, sin fin
                    </>
                  ) : (
                    <>
                      <time dateTime={pausa.desde}>{fechaCorta(pausa.desde)}</time> al <time dateTime={pausa.hasta}>{fechaCorta(pausa.hasta)}</time>
                    </>
                  )}
                </span>
                {estado === "programada" && <span className="etiqueta">Programada</span>}
                {estado === "vigente" && <span className="etiqueta etiqueta--impresa">Vigente</span>}
                {estado === "terminada" && <span className="etiqueta etiqueta--apagada">Terminada</span>}
                {editable && estado === "programada" && (
                  <Boton variante="texto" ocupado={ocupada === pausa.id} aria-describedby={idFechas} onClick={() => setPorQuitar(pausa)}>
                    Quitar
                  </Boton>
                )}
                {editable && estado === "vigente" && (
                  <Boton variante="secundario" ocupado={ocupada === pausa.id} aria-describedby={idFechas} onClick={() => void reanudar(pausa)}>
                    <Icono nombre="reanudar" />
                    Reanudar
                  </Boton>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editable && vigente && <p className="campo__ayuda">Reanudar cierra la pausa con fecha de ayer: lo de hoy vuelve a aparecer y lo pausado no cuenta como atrasado.</p>}
      {mensaje?.tipo === "info" && <Nota>{mensaje.texto}</Nota>}
      {mensaje?.tipo === "error" && (
        <p className="detalle__aviso">
          <Icono nombre="alerta" chico />
          {mensaje.texto}
        </p>
      )}
      {porQuitar && (
        <DialogoQuitarPausa
          pausa={porQuitar}
          fechaHoy={fechaHoy}
          alCerrar={() => setPorQuitar(null)}
          alConfirmar={() => {
            const pausa = porQuitar;
            setPorQuitar(null);
            void quitar(pausa);
          }}
        />
      )}
      {abierto && (
        <DialogoPausar
          serieId={serieId}
          fechaHoy={fechaHoy}
          alCerrar={() => setAbierto(false)}
          alPausar={(texto, recargar) => {
            setAbierto(false);
            anunciar(texto);
            if (recargar) alCambiar();
          }}
        />
      )}
    </section>
  );
}

/**
 * Confirmación de quitar una pausa programada (un `alertdialog`, como el de eliminar): dice qué
 * pausa y qué pasa. El foco empieza en "Cancelar"; al cerrar vuelve al botón "Quitar".
 */
function DialogoQuitarPausa({ pausa, fechaHoy, alCerrar, alConfirmar }: { pausa: Pausa; fechaHoy: string; alCerrar(): void; alConfirmar(): void }) {
  const id = useId();
  const cancelar = useRef<HTMLButtonElement>(null);
  const desde = fechaLegible(pausa.desde, fechaHoy);
  const pregunta = pausa.hasta === null ? `¿Quitar la pausa que empieza el ${desde}?` : `¿Quitar la pausa del ${desde} al ${fechaLegible(pausa.hasta, fechaHoy)}?`;
  return (
    <Modal rol="alertdialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-texto`} focoInicial={cancelar} alCancelar={alCerrar}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        {pregunta}
      </h2>
      <p className="dialogo__texto" id={`${id}-texto`}>
        Los días pausados volverán a contar.
      </p>
      <div className="dialogo__acciones">
        <Boton variante="secundario" ref={cancelar} onClick={alCerrar}>
          Cancelar
        </Boton>
        <Boton onClick={alConfirmar}>Quitar pausa</Boton>
      </div>
    </Modal>
  );
}

type CampoPausa = "desde" | "hasta";

interface PropsDialogo {
  serieId: number;
  fechaHoy: string;
  alCerrar(): void;
  /** Terminó (o ya no tiene caso seguir: 409, 404): `texto` se anuncia y se recarga. */
  alPausar(texto: string, recargar: boolean): void;
}

/** Cuadro para pausar: desde (hoy por defecto) y hasta opcional. Un 422 va a su campo. */
function DialogoPausar({ serieId, fechaHoy, alCerrar, alPausar }: PropsDialogo) {
  const id = useId();
  const [desde, setDesde] = useState(fechaHoy);
  const [hasta, setHasta] = useState("");
  const [enviando, setEnviando] = useState(false);
  const errores = useErroresDeCampo<CampoPausa>(`${id}-aviso`);
  const { refs, enfocar } = useFoco<CampoPausa>();
  const enVuelo = useRef(false);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    if (!desde) {
      errores.mostrarErrores({ desde: "Indica desde qué fecha." });
      return enfocar("desde");
    }
    enVuelo.current = true;
    setEnviando(true);
    let error: ErrorApi | null = null;
    try {
      await pausar(serieId, desde, hasta || undefined);
    } catch (causa) {
      error = aErrorApi(causa);
    }
    enVuelo.current = false;
    setEnviando(false);
    if (!error) return alPausar("Pausa guardada.", true);
    if (error.estado === 401) return alCerrar();
    if (error.estado === 409 || error.estado === 404) return alPausar("Alguien más cambió esta actividad. Se actualizó.", true);
    const campo = (["desde", "hasta"] as const).find((c) => c === error.campo);
    if (error.estado === 422 && campo) {
      errores.mostrarErrores({ [campo]: error.mensaje });
      enfocar(campo);
    } else errores.mostrarAviso({ titulo: error.mensaje });
  }

  return (
    <Modal rol="dialog" idTitulo={`${id}-titulo`} idDescripcion={`${id}-texto`} alCancelar={() => !enviando && alCerrar()}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        Pausar la actividad
      </h2>
      <p className="dialogo__texto" id={`${id}-texto`}>
        Mientras esté en pausa no aparece en Hoy ni cuenta como atrasada.
      </p>
      <form className="dialogo__formulario" noValidate onSubmit={enviar}>
        <Campo
          id={`${id}-desde`}
          ref={refs("desde")}
          etiqueta="Desde"
          type="date"
          required
          value={desde}
          onChange={(e) => {
            setDesde(e.target.value);
            errores.alCambiar("desde");
          }}
          {...errores.deCampo("desde")}
        />
        <Campo
          id={`${id}-hasta`}
          ref={refs("hasta")}
          etiqueta="Hasta (opcional)"
          type="date"
          min={desde || undefined}
          value={hasta}
          ayuda="Sin fecha de fin, sigue en pausa hasta que la reanudes."
          onChange={(e) => {
            setHasta(e.target.value);
            errores.alCambiar("hasta");
          }}
          {...errores.deCampo("hasta")}
        />
        {errores.aviso && <Alerta id={`${id}-aviso`} titulo={errores.aviso.titulo} />}
        <div className="dialogo__acciones">
          <Boton variante="secundario" disabled={enviando} onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" ocupado={enviando}>
            <Icono nombre="pausa" />
            {enviando ? "Guardando…" : "Pausar"}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}
