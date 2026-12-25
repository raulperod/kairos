import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { fechaDeHoy } from "../../api/actividades";
import { type Ausencia, cancelarAusencia, crearAusencia, DIAS_MAXIMOS, listarAusencias, periodoAusencia, TEXTO_MAXIMO } from "../../api/ausencias";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo, CampoArea } from "../../componentes/Campo";
import { useConfirmacion } from "../../componentes/Dialogo";
import { Cargando, Fallo, motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Nota } from "../../componentes/Nota";
import { AYUDA_SENSIBLE } from "../../componentes/textos";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { diasEntre, fechaValida } from "../../fechas";
import { AvisoConflicto } from "../administracion/Suplencias";

/** El ancla de la sección (`/cuenta#ausencias`, el enlace de los avisos de ausencias). */
export const ANCLA_MIS_AUSENCIAS = "ausencias";

/** El estado en palabra (nunca solo color). */
function etiquetaDe(a: Ausencia, hoy: string): { texto: string; clase: string } {
  if (a.estado === "rechazada") return { texto: "Rechazada", clase: "etiqueta--apagada" };
  if (a.estado === "cancelada") return { texto: "Cancelada", clase: "etiqueta--apagada" };
  if (a.hasta < hoy) return a.estado === "aprobada" ? { texto: "Terminada", clase: "etiqueta--apagada" } : { texto: "Sin revisar", clase: "etiqueta--apagada" };
  if (a.estado === "aprobada") return a.desde <= hoy ? { texto: "En curso", clase: "etiqueta--impresa" } : { texto: "Aprobada", clase: "etiqueta--impresa" };
  return { texto: "Solicitada", clase: "" };
}

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; ausencias: Ausencia[] };

/**
 * "Mis ausencias" de Mi cuenta: las propias con su estado y, si se rechazó, el motivo; *Pedir
 * ausencia* (queda solicitada, para que la revise su jefe o la administración) y *Retirar* en
 * las solicitadas. Al llegar con `#ausencias` (el enlace de los avisos), la página baja hasta
 * aquí y el foco va al título.
 */
export function SeccionAusencias({ yoId, anunciar, arribaLista = false }: { yoId: number; anunciar(mensaje: string): void; /** Lo de arriba ya cargó. */ arribaLista?: boolean }) {
  const { hash } = useLocation();
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const [pidiendo, setPidiendo] = useState(false);
  const [conflicto, setConflicto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);
  const enVuelo = useRef(false);
  const ultima = useRef(0);
  const titulo = useRef<HTMLHeadingElement>(null);
  const { refs, enfocar } = useFoco<"pedir" | "aviso">();
  const { confirmar, dialogo } = useConfirmacion();
  const hoy = fechaDeHoy();

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga({ estado: "cargando" });
    try {
      const ausencias = await listarAusencias();
      if (pedida === ultima.current) setCarga({ estado: "lista", ausencias });
    } catch (causa) {
      const fallo = aErrorApi(causa);
      if (pedida !== ultima.current || fallo.estado === 401) return;
      setCarga({ estado: "error", error: fallo });
    }
  }, []);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  useEffect(() => {
    if (hash !== `#${ANCLA_MIS_AUSENCIAS}`) return;
    titulo.current?.scrollIntoView?.({ block: "start" });
    titulo.current?.focus({ preventScroll: true });
  }, [hash]);

  // Si lo de arriba creció al cargar, se vuelve al título (salvo que la persona ya se haya movido).
  useEffect(() => {
    if (arribaLista && hash === `#${ANCLA_MIS_AUSENCIAS}` && document.activeElement === titulo.current) titulo.current?.scrollIntoView?.({ block: "start" });
  }, [arribaLista, hash]);

  const poner = (ausencia: Ausencia) =>
    setCarga((actual) => (actual.estado === "lista" ? { estado: "lista", ausencias: [ausencia, ...actual.ausencias.filter((a) => a.id !== ausencia.id)] } : actual));

  function recargar() {
    setConflicto(null);
    setError(null);
    void cargar();
  }

  async function retirar(a: Ausencia) {
    const periodo = periodoAusencia(a.desde, a.hasta);
    const si = await confirmar({
      titulo: "¿Retirar tu solicitud de ausencia?",
      texto: `${periodo}. Si la necesitas otra vez, tendrás que pedirla de nuevo.`,
      confirmar: "Retirar",
    });
    if (!si || enVuelo.current) return;
    enVuelo.current = true;
    setConflicto(null);
    setError(null);
    setHecho(null);
    try {
      const nueva = await cancelarAusencia(a.id, a.version);
      poner(nueva);
      anunciar(`Retiraste tu solicitud del ${periodo}.`);
      setHecho(`Retiraste tu solicitud del ${periodo}.`);
      enfocar("pedir");
    } catch (causa) {
      const fallo = aErrorApi(causa);
      if (fallo.estado === 401) return;
      if (fallo.estado === 409 || fallo.estado === 404) setConflicto(fallo.mensaje);
      else setError(motivoDelFallo(fallo));
      enfocar("aviso");
    } finally {
      enVuelo.current = false;
    }
  }

  return (
    <section className="formulario__grupo cuenta__seccion" id={ANCLA_MIS_AUSENCIAS} aria-labelledby="cuenta-ausencias-titulo">
      <h2 className="formulario__titulo" id="cuenta-ausencias-titulo" ref={titulo} tabIndex={-1}>
        Mis ausencias
      </h2>
      <p className="cuenta__explicacion">Pide los días que no estarás. Tu jefe de equipo la revisa y decide quién cubre tus actividades.</p>

      {carga.estado === "cargando" && <Cargando texto="Cargando tus ausencias…" />}

      {carga.estado === "error" && <Fallo titulo="No se pudieron cargar tus ausencias." error={carga.error} alReintentar={recargar} plano />}

      {carga.estado === "lista" && (
        <>
          <div className="cuenta__acciones">
            <Boton variante="secundario" ref={refs("pedir")} disabled={pidiendo} onClick={() => { setHecho(null); setPidiendo(true); }}>
              <Icono nombre="mas" />
              Pedir ausencia
            </Boton>
          </div>
          {pidiendo && (
            <FormularioPedir
              yoId={yoId}
              hoy={hoy}
              alPedir={(nueva) => {
                poner(nueva);
                setPidiendo(false);
                const texto = `Pediste una ausencia del ${periodoAusencia(nueva.desde, nueva.hasta)}. Te avisaremos cuando la revisen.`;
                anunciar(texto);
                setHecho(texto);
                enfocar("pedir");
              }}
              alCancelar={() => {
                setPidiendo(false);
                enfocar("pedir");
              }}
            />
          )}
          {hecho && <Nota icono="check">{hecho}</Nota>}
          {(conflicto || error) && (
            <div ref={refs("aviso")} tabIndex={-1}>
              {conflicto && <AvisoConflicto mensaje={conflicto} alRecargar={recargar} />}
              {error && <Alerta id="cuenta-ausencias-error" titulo={error} />}
            </div>
          )}
          {carga.ausencias.length === 0 ? (
            <p className="vacio-seccion">No has pedido ausencias.</p>
          ) : (
            <ul className="lista" aria-label="Tus ausencias">
              {carga.ausencias.map((a) => {
                const etiqueta = etiquetaDe(a, hoy);
                const periodo = periodoAusencia(a.desde, a.hasta);
                return (
                  <li key={a.id} className="lista__fila ausencia-fila">
                    <span className="ausencia-fila__datos">
                      <span className="ausencia-fila__linea">
                        <span className="lista__nombre registro">{periodo}</span>
                        <span className={`etiqueta ${etiqueta.clase}`.trim()}>{etiqueta.texto}</span>
                      </span>
                      {a.nota && <span className="ausencia-fila__nota">Nota: {a.nota}</span>}
                      {a.motivo_rechazo && <span className="ausencia-fila__nota">Motivo: {a.motivo_rechazo}</span>}
                      {a.estado === "aprobada" && a.hasta >= hoy && <span className="ausencia-fila__nota">Para cambiarla, pídelo a tu jefe de equipo.</span>}
                    </span>
                    {a.estado === "solicitada" && (
                      <span className="fila-acciones">
                        <Boton variante="texto" aria-label={`Retirar la solicitud del ${periodo}`} onClick={() => void retirar(a)}>
                          Retirar
                        </Boton>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      {dialogo}
    </section>
  );
}

type CampoPedido = "desde" | "hasta" | "nota";

/** Pedir ausencia: desde, hasta y nota. Errores 422 junto a su campo. */
function FormularioPedir({ yoId, hoy, alPedir, alCancelar }: { yoId: number; hoy: string; alPedir(ausencia: Ausencia): void; alCancelar(): void }) {
  const id = useId();
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [nota, setNota] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<CampoPedido>(`${id}-aviso`);
  const { refs, enfocar } = useFoco<CampoPedido | "aviso">();

  function validar(): Partial<Record<CampoPedido, string>> {
    if (!fechaValida(desde)) return { desde: "Escribe la fecha en que empieza." };
    if (desde < hoy) return { desde: "No puede empezar antes de hoy." };
    if (!fechaValida(hasta)) return { hasta: "Escribe la fecha en que termina." };
    if (hasta < desde) return { hasta: "«Hasta» no puede ser anterior a «Desde»." };
    if (diasEntre(desde, hasta) + 1 > DIAS_MAXIMOS) return { hasta: `Una ausencia dura hasta ${DIAS_MAXIMOS} días.` };
    return {};
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const mal = validar();
    const primero = Object.keys(mal)[0] as CampoPedido | undefined;
    if (primero) {
      errores.mostrarErrores(mal);
      enfocar(primero);
      return;
    }
    const limpia = nota.trim();
    enVuelo.current = true;
    setEnviando(true);
    try {
      alPedir(await crearAusencia({ usuario_id: yoId, desde, hasta, ...(limpia ? { nota: limpia } : {}) }));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      const campo = (["desde", "hasta", "nota"] as const).find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        errores.mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else {
        errores.mostrarAviso({ titulo: motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <form className="cuenta-formulario" noValidate aria-label="Pedir ausencia" onSubmit={enviar}>
      <div id={`${id}-sensible`}>
        <Nota>{AYUDA_SENSIBLE}</Nota>
      </div>
      {errores.aviso && <Alerta id={`${id}-aviso`} ref={refs("aviso")} titulo={errores.aviso.titulo} />}
      <div className="ausencias__fechas">
        <Campo
          id={`${id}-desde`}
          ref={refs("desde")}
          etiqueta="Desde"
          type="date"
          required
          autoFocus
          min={hoy}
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
          etiqueta="Hasta"
          type="date"
          required
          min={desde || hoy}
          value={hasta}
          ayuda={`De 1 a ${DIAS_MAXIMOS} días, los dos incluidos.`}
          onChange={(e) => {
            setHasta(e.target.value);
            errores.alCambiar("hasta");
          }}
          {...errores.deCampo("hasta")}
        />
      </div>
      <CampoArea
        id={`${id}-nota`}
        ref={refs("nota")}
        etiqueta="Nota (opcional)"
        rows={2}
        maxLength={TEXTO_MAXIMO}
        value={nota}
        onChange={(e) => {
          setNota(e.target.value);
          errores.alCambiar("nota");
        }}
        {...errores.deCampo("nota")}
        {...{ descritoPor: [`${id}-sensible`, errores.deCampo("nota").descritoPor].filter(Boolean).join(" ") }}
      />
      <div className="formulario__acciones">
        <Boton type="submit" ocupado={enviando}>
          {enviando ? "Pidiendo…" : "Pedir"}
        </Boton>
        <Boton variante="texto" disabled={enviando} onClick={alCancelar}>
          Cancelar
        </Boton>
      </div>
    </form>
  );
}
