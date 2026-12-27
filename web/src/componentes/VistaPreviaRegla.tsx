import { useEffect, useRef, useState } from "react";
import { type PedidoVistaPrevia, type VistaPrevia, vistaPrevia } from "../api/actividades";
import { aErrorApi } from "../api/cliente";
import { diaCorto, diaSemanaCorto, fechaCorta, fechaSinAnio, sumarDias } from "../fechas";
import { Boton } from "./Boton";
import type { CampoRegla } from "./CamposRegla";

/** Espera tras el último cambio antes de preguntar. */
export const ESPERA_VISTA_PREVIA_MS = 300;

/** Error de validación de la vista previa, para pintarlo junto a su control. */
export type ErrorVista = { campo: CampoRegla; mensaje: string };

const SIN_FECHAS = "Esta regla no genera fechas a partir de hoy";
const TODAS_SALTADAS = "Ninguna fecha toca: las que quedan caen en día no hábil.";

/** Un renglón: una fecha que toca (quizá movida) o una que no toca. */
type Renglon = { fecha: string; original?: string; motivo?: string };

/** Las que tocan y las que no, en orden de fecha. */
function renglones({ detalle, saltadas }: VistaPrevia): Renglon[] {
  const tocan: Renglon[] = detalle.map((d) => ({ fecha: d.fecha, original: d.original }));
  return [...tocan, ...saltadas].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

const seMovio = (r: Renglon) => r.original !== undefined && r.original !== r.fecha;

/**
 * La fecha de un renglón movido o saltado: sin año salvo que difiera del primero de la lista
 * (`anio`).
 */
const fechaBreve = (fecha: string, anio: string) => (fecha.startsWith(anio) ? `${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)}` : fechaCorta(fecha));

/** " · pasa del sáb 15" (con su mes si es otro) o " · no toca: Navidad"; `""` si toca en su día. */
function nota({ fecha, original, motivo }: Renglon): string {
  if (motivo !== undefined) return ` · no toca: ${motivo}`;
  if (original === undefined || original === fecha) return "";
  const mismoMes = original.slice(0, 7) === fecha.slice(0, 7);
  return ` · pasa del ${mismoMes ? diaCorto(original) : `${diaSemanaCorto(original)} ${fechaSinAnio(original)}`}`;
}

/** Lo que dice un renglón con un día de plazo (también para el lector de pantalla). */
function enTexto(r: Renglon, anio: string): string {
  const aparte = seMovio(r) || r.motivo !== undefined;
  return `${aparte ? fechaBreve(r.fecha, anio) : fechaCorta(r.fecha)}${nota(r)}`;
}

/** El resultado completo en una frase. */
function anunciar(lista: Renglon[], hayFechas: boolean): string {
  const textos = lista.map((r) => enTexto(r, lista[0].fecha.slice(0, 4))).join(", ");
  if (hayFechas) return `Próximas fechas: ${textos}`;
  return lista.length === 0 ? `Próximas fechas: ninguna. ${SIN_FECHAS}.` : `${TODAS_SALTADAS} ${textos}`;
}

type Estado =
  | { tipo: "calculando" }
  | { tipo: "fechas"; lista: Renglon[]; hayFechas: boolean }
  | { tipo: "invalida" }
  | { tipo: "fallo"; mensaje: string };

interface Props {
  /** Cuerpo exacto a enviar, o `null` si falta algo evidente. */
  pedido: PedidoVistaPrevia | null;
  /** Qué falta, cuando `pedido` es `null`. */
  falta: string | null;
  alError(error: ErrorVista | null): void;
  /** Días para terminar cada fecha (1 si no se dice): con más de uno se ve hasta cuándo. */
  plazo?: number;
  /** El plazo máximo de la regla que dio la API; `null` mientras no hay respuesta válida. */
  alMaximo?(maximo: number | null): void;
}

/**
 * "Próximas fechas": pregunta a la API 300 ms después del último cambio y pinta solo la
 * respuesta de la petición más reciente. Con datos incompletos no pregunta: lo indica.
 */
export function VistaPreviaRegla({ pedido, falta, alError, plazo = 1, alMaximo }: Props) {
  const [estado, setEstado] = useState<Estado>({ tipo: "calculando" });
  // Las últimas fechas: se quedan a la vista (atenuadas) mientras llegan las nuevas, sin saltos.
  const [previas, setPrevias] = useState<Renglon[] | null>(null);
  const [intento, setIntento] = useState(0);
  // Lo que se anuncia: solo el resultado, una vez (no "Calculando…" en cada cambio).
  const [anuncio, setAnuncio] = useState("");
  const ultima = useRef(0);
  const avisar = useRef(alError);
  const avisarMaximo = useRef(alMaximo);
  useEffect(() => {
    avisar.current = alError;
    avisarMaximo.current = alMaximo;
  });
  const clave = pedido ? JSON.stringify(pedido) : "";

  useEffect(() => {
    const pedida = ++ultima.current;
    // Otra regla puede tener otro máximo: hasta que responda, no se sabe.
    avisarMaximo.current?.(null);
    if (!pedido) {
      avisar.current(null);
      return;
    }
    setEstado({ tipo: "calculando" });
    const reloj = setTimeout(async () => {
      try {
        const respuesta = await vistaPrevia(pedido);
        if (pedida !== ultima.current) return;
        avisar.current(null);
        avisarMaximo.current?.(respuesta.plazo_maximo ?? null);
        const lista = renglones(respuesta);
        const hayFechas = respuesta.fechas.length > 0;
        setEstado({ tipo: "fechas", lista, hayFechas });
        setPrevias(lista.length > 0 ? lista : null);
        setAnuncio(anunciar(lista, hayFechas));
      } catch (causa) {
        if (pedida !== ultima.current) return;
        const error = aErrorApi(causa);
        if (error.estado === 422 && error.campo) {
          avisar.current({ campo: error.campo as CampoRegla, mensaje: error.mensaje });
          setEstado({ tipo: "invalida" });
          setAnuncio(`No se pueden calcular las próximas fechas: ${error.mensaje}`);
        } else if (error.estado !== 401) {
          setEstado({ tipo: "fallo", mensaje: error.mensaje });
          setAnuncio(`No se pueden calcular las próximas fechas: ${error.mensaje}`);
        }
      }
    }, ESPERA_VISTA_PREVIA_MS);
    return () => clearTimeout(reloj);
    // `clave` resume `pedido`: se vuelve a preguntar solo si cambió lo que se enviaría.
  }, [clave, intento]);

  return (
    <div className="previa">
      <p className="solo-lector" aria-live="polite">
        {anuncio}
      </p>
      <p className="previa__titulo" id="previa-titulo">
        Próximas fechas
      </p>
      <Contenido pedido={pedido} falta={falta} estado={estado} plazo={plazo} previas={previas} alReintentar={() => setIntento((n) => n + 1)} />
    </div>
  );
}

function Contenido({ pedido, falta, estado, plazo, previas, alReintentar }: { pedido: PedidoVistaPrevia | null; falta: string | null; estado: Estado; plazo: number; previas: Renglon[] | null; alReintentar(): void }) {
  if (!pedido) return <p className="previa__texto">{falta}</p>;
  switch (estado.tipo) {
    case "calculando":
      return previas ? <Lista renglones={previas} plazo={plazo} vieja /> : <p className="previa__texto">Calculando…</p>;
    case "invalida":
      return <p className="previa__texto">Corrige la regla para ver las próximas fechas.</p>;
    case "fallo":
      return (
        <>
          <p className="previa__texto">{estado.mensaje}</p>
          <div>
            <Boton variante="texto" aria-label="Reintentar las próximas fechas" onClick={alReintentar}>
              Reintentar
            </Boton>
          </div>
        </>
      );
    case "fechas":
      if (estado.hayFechas) return <Lista renglones={estado.lista} plazo={plazo} />;
      if (estado.lista.length === 0) return <p className="previa__texto">{SIN_FECHAS}</p>;
      return (
        <>
          <p className="previa__texto">{TODAS_SALTADAS}</p>
          <Lista renglones={estado.lista} plazo={plazo} />
        </>
      );
  }
}

/** Las fechas; `vieja` mientras se calculan las de la regla nueva. */
function Lista({ renglones, plazo, vieja = false }: { renglones: Renglon[]; plazo: number; vieja?: boolean }) {
  const anio = renglones[0].fecha.slice(0, 4);
  return (
    <ol className={vieja ? "previa__lista previa__lista--vieja" : "previa__lista"} aria-labelledby="previa-titulo" aria-busy={vieja || undefined}>
      {renglones.map((r) => {
        if (r.motivo !== undefined) {
          return (
            <li key={`no-${r.fecha}`} className="previa__aparte previa__aparte--saltada">
              <time dateTime={r.fecha}>{fechaBreve(r.fecha, anio)}</time>
              {nota(r)}
            </li>
          );
        }
        const movida = seMovio(r);
        return (
          <li key={r.fecha} className={movida ? "previa__aparte" : undefined}>
            {movida && !(plazo > 1) ? <time dateTime={r.fecha}>{fechaBreve(r.fecha, anio)}</time> : <ConPlazo fecha={r.fecha} plazo={plazo} />}
            {nota(r)}
          </li>
        );
      })}
    </ol>
  );
}

/** "lun 14 dic 2026" o, con plazo, "lun 14 dic → mié 16 dic 2026" (el año del inicio solo si cambia). */
function ConPlazo({ fecha, plazo }: { fecha: string; plazo: number }) {
  if (!(Number.isInteger(plazo) && plazo > 1)) return <time dateTime={fecha}>{fechaCorta(fecha)}</time>;
  const vence = sumarDias(fecha, plazo - 1);
  const mismoAnio = fecha.slice(0, 4) === vence.slice(0, 4);
  return (
    <>
      <time dateTime={fecha}>{mismoAnio ? `${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)}` : fechaCorta(fecha)}</time>
      {" → "}
      <time dateTime={vence}>{fechaCorta(vence)}</time>
    </>
  );
}
