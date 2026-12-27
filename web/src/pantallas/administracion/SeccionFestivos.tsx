import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { fechaDeHoy } from "../../api/actividades";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { agregarFestivos, type Festivo, type FestivoAdmin, festivosAdmin, type ListaFestivos, quitarFestivo, renombrarFestivo } from "../../api/festivos";
import { Alerta } from "../../componentes/Alerta";
import { useAvisoAccion } from "../../componentes/AvisoAccion";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { Casilla } from "../../componentes/Casilla";
import { useConfirmacion } from "../../componentes/Dialogo";
import { Cargando, Fallo, motivoDelFallo, Vacio } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { diaDeLaSemana, fechaLargaConAnio, fechaValida } from "../../fechas";
import { type Sucio, useCancelar, useEnLinea, useMarcarSucio } from "./enLinea";

/** El ancla de la sección (`/administracion#festivos`). */
export const ANCLA_FESTIVOS = "festivos";

/** Máximo del nombre (lo fija la API). */
const NOMBRE_MAXIMO = 80;

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | ({ estado: "lista" } & ListaFestivos);
/** Lo abierto, uno a la vez: la lista propuesta, el nombre de un festivo (su fecha) o nada. */
type Abierto = "descansos" | { fecha: string } | null;

interface Props {
  /** Lo de arriba ya no cambia de alto. */
  arribaListo?: boolean;
  /** La lista ya está a la vista: lo de abajo ya no se mueve. */
  alListar?(): void;
}

/**
 * Administración > Festivos (solo el administrador): los próximos, con «Cambiar nombre» y
 * «Quitar»; los pasados, plegados; el alta de uno y la de los descansos obligatorios que faltan.
 * Cada cambio vuelve a pedir la lista, porque los propuestos y lo que se puede quitar los decide
 * el servidor. Hoy y el calendario piden lo suyo al entrar, así que no hay nada más que refrescar.
 */
export function SeccionFestivos({ arribaListo = true, alListar }: Props) {
  const { hash } = useLocation();
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const [abierto, setAbierto] = useState<Abierto>(null);
  const [fallo, setFallo] = useState<string | null>(null);
  const { aviso, mostrar: anunciar } = useAvisoAccion();
  const enLinea = useEnLinea();
  const { confirmar, dialogo } = useConfirmacion();
  const { refs, enfocar } = useFoco<string>();
  const titulo = useRef<HTMLHeadingElement | null>(null);
  const ultima = useRef(0);
  const enVuelo = useRef(false);

  /** Pide la lista; la que ya está a la vista se queda mientras llega la nueva. */
  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga((actual) => (actual.estado === "lista" ? actual : { estado: "cargando" }));
    try {
      const lista = await festivosAdmin();
      if (pedida === ultima.current) setCarga({ estado: "lista", ...lista });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (pedida !== ultima.current || error.estado === 401) return;
      setCarga({ estado: "error", error });
    }
  }, []);

  useEffect(() => {
    void cargar();
    return () => {
      ultima.current += 1;
    };
  }, [cargar]);

  const llego = carga.estado !== "cargando";
  useEffect(() => {
    if (llego) alListar?.();
  }, [llego, alListar]);

  useEffect(() => {
    if (hash !== `#${ANCLA_FESTIVOS}` || !arribaListo) return;
    titulo.current?.scrollIntoView?.({ block: "start" });
    titulo.current?.focus({ preventScroll: true });
  }, [hash, arribaListo]);

  function cerrar(foco: string) {
    setAbierto(null);
    enfocar(foco);
  }

  async function quitar(festivo: FestivoAdmin) {
    const dia = diaDeLaSemana(festivo.fecha);
    // Las de día fijo del mes y las anuales tampoco caen en fin de semana: esas no regresan.
    const finDeSemana = dia === 0 || dia === 6 ? ` Como cae en ${dia === 0 ? "domingo" : "sábado"}, las de día fijo del mes y las anuales se siguen pasando a un día hábil.` : "";
    const si = await confirmar({
      titulo: `¿Quitar el festivo ${festivo.nombre}?`,
      texto: `${fechaLargaConAnio(festivo.fecha)} deja de ser festivo. Las actividades que se saltaban o se movían por este festivo regresan a su día.${finDeSemana}`,
      confirmar: "Quitar festivo",
    });
    if (!si || enVuelo.current) return;
    enVuelo.current = true;
    setFallo(null);
    try {
      await quitarFestivo(festivo.fecha);
      setCarga((actual) => (actual.estado === "lista" ? { ...actual, festivos: actual.festivos.filter((f) => f.fecha !== festivo.fecha) } : actual));
      anunciar(`Festivo «${festivo.nombre}» quitado.`);
      enfocar("titulo");
      void cargar();
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      setFallo(motivoDelFallo(error));
      // Ya no está o ya no se puede quitar: la lista a la vista quedó vieja.
      if (error.estado === 404 || error.estado === 422) void cargar();
    } finally {
      enVuelo.current = false;
    }
  }

  const botonDescansos = (
    <Boton variante="secundario" ref={refs("descansos")} disabled={abierto === "descansos"} onClick={() => enLinea.salir(() => setAbierto("descansos"))}>
      <Icono nombre="mas" />
      Agregar descansos obligatorios
    </Boton>
  );

  const fila = (festivo: FestivoAdmin) =>
    typeof abierto === "object" && abierto?.fecha === festivo.fecha ? (
      <li key={festivo.fecha} className="lista__fila lista__fila--abierta">
        <RenombrarFestivo
          festivo={festivo}
          sucio={enLinea.sucio}
          alGuardar={(nuevo) => {
            setCarga((actual) =>
              actual.estado === "lista" ? { ...actual, festivos: actual.festivos.map((f) => (f.fecha === nuevo.fecha ? { ...f, nombre: nuevo.nombre } : f)) } : actual,
            );
            anunciar(`Festivo renombrado a «${nuevo.nombre}».`);
            cerrar(`cambiar-${festivo.fecha}`);
            void cargar();
          }}
          alCancelar={() => cerrar(`cambiar-${festivo.fecha}`)}
          alNoExiste={() => {
            setFallo(`Otra persona ya había quitado el festivo «${festivo.nombre}».`);
            cerrar("titulo");
            void cargar();
          }}
        />
      </li>
    ) : (
      <li key={festivo.fecha} className="lista__fila">
        <span className="festivo-fila__datos">
          <span className="lista__nombre">{festivo.nombre}</span>
          <span className="festivo-fila__fecha">{fechaLargaConAnio(festivo.fecha)}</span>
        </span>
        <span className="fila-acciones">
          <Boton
            variante="texto"
            ref={refs(`cambiar-${festivo.fecha}`)}
            aria-label={`Cambiar nombre de ${festivo.nombre}`}
            onClick={() => enLinea.salir(() => setAbierto({ fecha: festivo.fecha }))}
          >
            Cambiar nombre
          </Boton>
          {festivo.se_puede_quitar && (
            <Boton variante="texto" aria-label={`Quitar el festivo ${festivo.nombre}`} onClick={() => void quitar(festivo)}>
              Quitar
            </Boton>
          )}
        </span>
      </li>
    );

  const hoy = fechaDeHoy();
  const festivos = carga.estado === "lista" ? carga.festivos : [];
  const proximos = festivos.filter((f) => f.fecha >= hoy);
  const pasados = festivos.filter((f) => f.fecha < hoy).reverse();

  return (
    <section className="formulario__grupo admin__seccion" id={ANCLA_FESTIVOS} aria-labelledby="admin-festivos">
      <h2
        className="seccion__titulo"
        id="admin-festivos"
        ref={(elemento) => {
          titulo.current = elemento;
          refs("titulo")(elemento);
        }}
        tabIndex={-1}
      >
        Festivos
      </h2>
      {aviso}
      {carga.estado === "cargando" && <Cargando texto="Cargando festivos…" />}
      {carga.estado === "error" && <Fallo plano titulo="No se pudieron cargar los festivos." error={carga.error} alReintentar={() => void cargar()} />}
      {carga.estado === "lista" && (
        <>
          {festivos.length === 0 ? (
            <Vacio
              plano
              titulo="Aún no hay festivos."
              texto="Agrega los días en que la oficina no abre para que no se pidan actividades en ellos: se saltan o pasan a un día hábil."
              accion={carga.propuestos.length > 0 && botonDescansos}
            />
          ) : (
            <>
              <p className="cuenta__explicacion">Los días en que la oficina no abre. Ese día las actividades se saltan o pasan a un día hábil, según cada una.</p>
              {carga.propuestos.length > 0 && <div className="admin__cabeza">{botonDescansos}</div>}
            </>
          )}
          {abierto === "descansos" && carga.propuestos.length > 0 && (
            <DescansosObligatorios
              propuestos={carga.propuestos}
              sucio={enLinea.sucio}
              alAgregar={(cuantos) => {
                setFallo(null);
                anunciar(cuantos === 1 ? "Se agregó 1 festivo." : `Se agregaron ${cuantos} festivos.`);
                cerrar("titulo");
                void cargar();
              }}
              alCancelar={() => cerrar("descansos")}
            />
          )}
          {fallo && <Alerta id="festivos-aviso" titulo={fallo} />}
          {festivos.length > 0 && (
            <div className="admin__grupo">
              <h3 className="seccion__subtitulo" id="festivos-proximos">
                Próximos
              </h3>
              {proximos.length === 0 ? (
                <Vacio plano titulo="No hay festivos próximos." />
              ) : (
                <ul className="lista" aria-labelledby="festivos-proximos">
                  {proximos.map(fila)}
                </ul>
              )}
            </div>
          )}
          {pasados.length > 0 && (
            <details className="plegable">
              <summary className="plegable__resumen">
                <span className="plegable__titulo">Pasados</span>
                <span className="plegable__texto">{pasados.length === 1 ? "1 festivo que ya pasó." : `${pasados.length} festivos que ya pasaron.`}</span>
                <Icono nombre="abajo" clase="plegable__flecha" />
              </summary>
              <ul className="lista" aria-label="Pasados">
                {pasados.map(fila)}
              </ul>
            </details>
          )}
          <AltaFestivo
            alAgregar={(nuevo) => {
              setFallo(null);
              anunciar(`Festivo «${nuevo.nombre}» agregado.`);
              void cargar();
            }}
          />
        </>
      )}
      {enLinea.dialogo}
      {dialogo}
    </section>
  );
}

type CampoAlta = "fecha" | "nombre";

/** El alta de un festivo: fecha y nombre, siempre a la vista. */
function AltaFestivo({ alAgregar }: { alAgregar(festivo: Festivo): void }) {
  const [fecha, setFecha] = useState("");
  const [nombre, setNombre] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<CampoAlta>("festivo-nuevo-aviso");
  const { refs, enfocar } = useFoco<CampoAlta | "aviso">();

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const limpio = nombre.trim();
    const faltan: Partial<Record<CampoAlta, string>> = {};
    if (!fechaValida(fecha)) faltan.fecha = "Elige la fecha.";
    if (!limpio) faltan.nombre = "Escribe el nombre del festivo.";
    if (faltan.fecha || faltan.nombre) {
      errores.mostrarErrores(faltan);
      enfocar(faltan.fecha ? "fecha" : "nombre");
      return;
    }
    enVuelo.current = true;
    setEnviando(true);
    try {
      await agregarFestivos([{ fecha, nombre: limpio }]);
      setFecha("");
      setNombre("");
      errores.limpiar();
      alAgregar({ fecha, nombre: limpio });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      if (error.estado === 422 && (error.campo === "fecha" || error.campo === "nombre")) {
        errores.mostrarErrores({ [error.campo]: error.mensaje });
        enfocar(error.campo);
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
    <form className="alta" noValidate aria-label="Nuevo festivo" onSubmit={enviar}>
      {errores.aviso && <Alerta id="festivo-nuevo-aviso" ref={refs("aviso")} titulo={errores.aviso.titulo} />}
      <Campo
        id="festivo-fecha"
        ref={refs("fecha")}
        etiqueta="Fecha"
        type="date"
        min={fechaDeHoy()}
        value={fecha}
        onChange={(e) => {
          setFecha(e.target.value);
          errores.alCambiar("fecha");
        }}
        {...errores.deCampo("fecha")}
      />
      <Campo
        id="festivo-nombre"
        ref={refs("nombre")}
        etiqueta="Nombre del festivo"
        value={nombre}
        maxLength={NOMBRE_MAXIMO}
        autoComplete="off"
        onChange={(e) => {
          setNombre(e.target.value);
          errores.alCambiar("nombre");
        }}
        {...errores.deCampo("nombre")}
      />
      <Boton type="submit" variante="secundario" ocupado={enviando}>
        {enviando ? "Agregando…" : "Agregar festivo"}
      </Boton>
    </form>
  );
}

interface PropsDescansos {
  propuestos: Festivo[];
  sucio: Sucio;
  alAgregar(cuantos: number): void;
  alCancelar(): void;
}

/** Los descansos obligatorios que faltan, todos marcados, para confirmar cuáles se agregan. */
function DescansosObligatorios({ propuestos, sucio, alAgregar, alCancelar }: PropsDescansos) {
  const [quitados, setQuitados] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  useMarcarSucio(sucio, quitados.size > 0);
  const salida = useCancelar(sucio, alCancelar, enviando);

  function marcar(fecha: string, marcado: boolean) {
    const nuevos = new Set(quitados);
    if (marcado) nuevos.delete(fecha);
    else nuevos.add(fecha);
    setQuitados(nuevos);
    setError(null);
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const marcados = propuestos.filter((p) => !quitados.has(p.fecha));
    if (marcados.length === 0) return setError("Marca al menos un festivo.");
    enVuelo.current = true;
    setEnviando(true);
    setError(null);
    try {
      await agregarFestivos(marcados);
      alAgregar(marcados.length);
    } catch (causa) {
      const fallo = aErrorApi(causa);
      // La API no dice de qué fila es: el mensaje (que trae la fecha) va junto a la lista.
      if (fallo.estado !== 401) setError(motivoDelFallo(fallo));
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <>
      <form className="cuenta-formulario" noValidate aria-labelledby="festivos-descansos" onSubmit={enviar} onKeyDown={salida.alTeclear}>
        <h3 className="seccion__subtitulo" id="festivos-descansos">
          Descansos obligatorios
        </h3>
        <p className="campo__ayuda">Los de la Ley Federal del Trabajo que faltan. Quita la marca de los días en que la oficina sí trabaja.</p>
        {error && <Alerta id="festivos-descansos-aviso" titulo={error} />}
        <ul className="festivos-propuestos">
          {propuestos.map((p, i) => (
            <li key={p.fecha} className="opcion">
              <Casilla
                como="span"
                clase="casilla--opcion"
                id={`festivo-propuesto-${p.fecha}`}
                autoFocus={i === 0}
                checked={!quitados.has(p.fecha)}
                onChange={(e) => marcar(p.fecha, e.target.checked)}
              />
              <span className="opcion__texto">
                <label htmlFor={`festivo-propuesto-${p.fecha}`}>
                  <span className="lista__nombre">{p.nombre}</span> <span className="festivo-fila__fecha">{fechaLargaConAnio(p.fecha)}</span>
                </label>
              </span>
            </li>
          ))}
        </ul>
        <div className="formulario__acciones">
          <Boton type="submit" ocupado={enviando}>
            {enviando ? "Agregando…" : "Agregar los marcados"}
          </Boton>
          <Boton variante="texto" disabled={enviando} onClick={salida.cancelar}>
            Cancelar
          </Boton>
        </div>
      </form>
      {salida.dialogo}
    </>
  );
}

interface PropsRenombrar {
  festivo: FestivoAdmin;
  sucio: Sucio;
  alGuardar(festivo: Festivo): void;
  alCancelar(): void;
  /** La API respondió 404: otra persona lo quitó. */
  alNoExiste(): void;
}

/** El cambio de nombre de un festivo, en su propia fila. */
function RenombrarFestivo({ festivo, sucio, alGuardar, alCancelar, alNoExiste }: PropsRenombrar) {
  const base = `festivo-${festivo.fecha}`;
  const [nombre, setNombre] = useState(festivo.nombre);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<"nombre">(`${base}-aviso`);
  const { refs, enfocar } = useFoco<"nombre" | "aviso">();
  useMarcarSucio(sucio, nombre !== festivo.nombre);
  const salida = useCancelar(sucio, alCancelar, enviando);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const limpio = nombre.trim();
    if (limpio === festivo.nombre) return alCancelar();
    enVuelo.current = true;
    setEnviando(true);
    try {
      alGuardar(await renombrarFestivo(festivo.fecha, limpio));
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      if (error.estado === 404) return alNoExiste();
      if (error.estado === 422 && error.campo === "nombre") {
        errores.mostrarErrores({ nombre: error.mensaje });
        enfocar("nombre");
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
    <>
      <form className="alta" noValidate aria-label={`Cambiar nombre de ${festivo.nombre}`} onSubmit={enviar} onKeyDown={salida.alTeclear}>
        {errores.aviso && <Alerta id={`${base}-aviso`} ref={refs("aviso")} titulo={errores.aviso.titulo} />}
        <Campo
          id={`${base}-nombre`}
          ref={refs("nombre")}
          etiqueta={`Nuevo nombre para ${festivo.nombre}`}
          value={nombre}
          maxLength={NOMBRE_MAXIMO}
          autoFocus
          onChange={(e) => {
            setNombre(e.target.value);
            errores.alCambiar("nombre");
          }}
          {...errores.deCampo("nombre")}
        />
        <div className="alta__acciones">
          <Boton type="submit" ocupado={enviando}>
            {enviando ? "Guardando…" : "Guardar nombre"}
          </Boton>
          <Boton variante="texto" disabled={enviando} onClick={salida.cancelar}>
            Cancelar
          </Boton>
        </div>
      </form>
      {salida.dialogo}
    </>
  );
}
