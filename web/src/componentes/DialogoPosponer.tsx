import { type FormEvent, type ReactNode, useId, useState } from "react";
import type { Item } from "../api/actividades";
import type { ErrorApi } from "../api/cliente";
import { diaSemanaCorto, fechaSinAnio, sumarDias } from "../fechas";
import { Alerta } from "./Alerta";
import { Boton } from "./Boton";
import { Campo, CampoArea } from "./Campo";
import { Giro } from "./Giro";
import { Icono, type NombreIcono } from "./Icono";
import { Modal } from "./Modal";
import { AYUDA_SENSIBLE } from "./textos";
import { useErroresDeCampo } from "./useErroresDeCampo";

/** Máximo de la API (`MOTIVO_MAXIMO`). */
export const MOTIVO_MAXIMO = 500;
/** Hasta cuántos días adelante se puede posponer. */
export const POSPONER_MAXIMO_DIAS = 366;

type CampoMotivo = "fecha_nueva" | "motivo";

/** Fecha corta tecleada: "mar 17 nov". */
export const fechaTecleada = (fecha: string) => `${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)}`;

interface Props {
  item: Item;
  /** Fecha de hoy según la API: el mínimo (la propuesta es `fechaPropuesta`). */
  fechaHoy: string;
  /** Envía; da `null` si terminó o el error para mostrar aquí. */
  alPosponer(fecha: string, motivo: string): Promise<ErrorApi | null>;
  alCerrar(): void;
  /** La fila tiene otro cambio en vuelo (p. ej. una subtarea): aún no se puede enviar. */
  filaGuardando: boolean;
}

/**
 * La fecha que se propone al posponer: la mayor entre mañana y el día siguiente a la fecha
 * efectiva (una actividad futura no se adelanta por aceptar lo propuesto).
 */
export function fechaPropuesta(item: Pick<Item, "fecha_efectiva">, fechaHoy: string): string {
  const manana = sumarDias(fechaHoy, 1);
  const siguiente = sumarDias(item.fecha_efectiva, 1);
  return siguiente > manana ? siguiente : manana;
}

/** Posponer una ocurrencia: nueva fecha (de hoy a un año; por defecto, `fechaPropuesta`) y motivo obligatorio. */
export function DialogoPosponer({ item, fechaHoy, alPosponer, alCerrar, filaGuardando }: Props) {
  const [fecha, setFecha] = useState(() => fechaPropuesta(item, fechaHoy));
  const cuadro = useCuadroConMotivo<CampoMotivo>(alCerrar);
  return (
    <CuadroConMotivo
      titulo="Posponer"
      item={item}
      fechaTexto={
        <>
          {item.fecha_efectiva < fechaHoy ? "Le tocaba el" : "Le toca el"}{" "}
          <time className="registro" dateTime={item.fecha_efectiva}>
            {fechaTecleada(item.fecha_efectiva)}
          </time>
          {item.hora && (
            <>
              {" "}
              a las <time className="registro">{item.hora}</time>
            </>
          )}
        </>
      }
      ayudaMotivo={`Obligatorio. ${AYUDA_SENSIBLE}`}
      boton="Posponer"
      icono="pospuesta"
      cuadro={cuadro}
      filaGuardando={filaGuardando}
      enviar={(motivo) => alPosponer(fecha, motivo)}
      campos={(id) => (
        <Campo
          id={`${id}-fecha`}
          etiqueta="Nueva fecha"
          type="date"
          required
          value={fecha}
          min={fechaHoy}
          max={sumarDias(fechaHoy, POSPONER_MAXIMO_DIAS)}
          ayuda="De hoy en adelante, hasta un año."
          onChange={(e) => {
            setFecha(e.target.value);
            cuadro.errores.alCambiar("fecha_nueva");
          }}
          {...cuadro.errores.deCampo("fecha_nueva")}
        />
      )}
      nombresCampos={["fecha_nueva"]}
      listo={fecha !== ""}
    />
  );
}

/** Estado común de los cuadros con motivo: el motivo, si se está enviando y los errores. */
export function useCuadroConMotivo<C extends string>(alCerrar: () => void) {
  const id = useId();
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const errores = useErroresDeCampo<C | "motivo">(`${id}-aviso`);
  return { id, motivo, setMotivo, enviando, setEnviando, errores, alCerrar };
}

type Cuadro<C extends string> = ReturnType<typeof useCuadroConMotivo<C>>;

interface PropsCuadro<C extends string> {
  titulo: string;
  item: Item;
  fechaTexto: ReactNode;
  ayudaMotivo: string;
  placeholder?: string;
  boton: string;
  icono: NombreIcono;
  cuadro: Cuadro<C>;
  /** La fila tiene otro cambio en vuelo: el envío espera a que termine. */
  filaGuardando: boolean;
  /** Campos antes del motivo (la fecha, al posponer). */
  campos?(id: string): ReactNode;
  /** Nombres (en la API) de los campos de `campos`, para llevarles su error. */
  nombresCampos?: C[];
  /** Lo demás está completo (el motivo se comprueba aquí). */
  listo?: boolean;
  enviar(motivo: string): Promise<ErrorApi | null>;
}

/**
 * El cuadro de posponer u omitir (un `Modal`): la actividad en una cajita, los campos y el
 * motivo obligatorio; sin motivo el botón no se habilita. Un 422 va al campo que nombra; otro
 * fallo que no cierre el cuadro (red, servidor) se dice arriba de los botones.
 */
export function CuadroConMotivo<C extends string>({ titulo, item, fechaTexto, ayudaMotivo, placeholder, boton, icono, cuadro, filaGuardando, campos, nombresCampos = [], listo = true, enviar }: PropsCuadro<C>) {
  const { id, motivo, setMotivo, enviando, setEnviando, errores, alCerrar } = cuadro;
  const completo = listo && motivo.trim() !== "";
  // Otro cambio de la fila (no el de este cuadro) sigue guardándose.
  const esperando = filaGuardando && !enviando;

  async function alEnviar(evento: FormEvent) {
    evento.preventDefault();
    // Con otro cambio en vuelo no se bloquea aquí: `enviar` lo rechaza y el cuadro lo dice.
    if (!completo || enviando) return;
    errores.limpiar();
    setEnviando(true);
    const error = await enviar(motivo);
    if (!error) return alCerrar();
    setEnviando(false);
    if (error.estado === 409 || error.estado === 404 || error.estado === 401) return alCerrar();
    const campo = ["motivo" as const, ...nombresCampos].find((c) => c === error.campo);
    if (error.estado === 422 && campo) errores.mostrarErrores({ [campo]: error.mensaje } as Partial<Record<C | "motivo", string>>);
    else errores.mostrarAviso({ titulo: error.mensaje });
  }

  return (
    <Modal rol="dialog" idTitulo={`${id}-titulo`} protegido={motivo.trim() !== ""} alCancelar={() => !enviando && alCerrar()}>
      <h2 className="dialogo__titulo" id={`${id}-titulo`}>
        {titulo}
      </h2>
      <div className="dialogo__actividad">
        <p className="dialogo__actividad-titulo">{item.titulo}</p>
        <p className="dialogo__actividad-fecha">{fechaTexto}</p>
      </div>
      <form className="dialogo__formulario" noValidate onSubmit={alEnviar}>
        {campos?.(id)}
        <CampoArea
          id={`${id}-motivo`}
          etiqueta="Motivo"
          rows={3}
          required
          maxLength={MOTIVO_MAXIMO}
          placeholder={placeholder}
          value={motivo}
          ayuda={ayudaMotivo}
          onChange={(e) => {
            setMotivo(e.target.value);
            errores.alCambiar("motivo");
          }}
          {...errores.deCampo("motivo")}
        />
        {errores.aviso && <Alerta id={`${id}-aviso`} titulo={errores.aviso.titulo} />}
        {esperando && (
          <p className="dialogo__espera" id={`${id}-espera`}>
            <Giro tamano="chico" />
            Guardando un cambio anterior…
          </p>
        )}
        <div className="dialogo__acciones">
          <Boton variante="secundario" disabled={enviando} onClick={alCerrar}>
            Cancelar
          </Boton>
          <Boton type="submit" disabled={!completo || esperando} ocupado={enviando} aria-describedby={esperando ? `${id}-espera` : undefined}>
            <Icono nombre={icono} />
            {enviando ? "Guardando…" : boton}
          </Boton>
        </div>
      </form>
    </Modal>
  );
}
