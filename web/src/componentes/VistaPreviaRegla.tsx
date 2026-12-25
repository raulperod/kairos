import { useEffect, useRef, useState } from "react";
import { type PedidoVistaPrevia, vistaPrevia } from "../api/actividades";
import { aErrorApi } from "../api/cliente";
import { diaSemanaCorto, fechaCorta, fechaSinAnio, sumarDias } from "../fechas";
import { Boton } from "./Boton";
import type { CampoRegla } from "./CamposRegla";

/** Espera tras el último cambio antes de preguntar. */
export const ESPERA_VISTA_PREVIA_MS = 300;

/** Error de validación de la vista previa, para pintarlo junto a su control. */
export type ErrorVista = { campo: CampoRegla; mensaje: string };

type Estado =
  | { tipo: "calculando" }
  | { tipo: "fechas"; fechas: string[] }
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
  const [previas, setPrevias] = useState<string[] | null>(null);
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
        const { fechas, plazo_maximo } = await vistaPrevia(pedido);
        if (pedida !== ultima.current) return;
        avisar.current(null);
        avisarMaximo.current?.(plazo_maximo ?? null);
        setEstado({ tipo: "fechas", fechas });
        setPrevias(fechas.length > 0 ? fechas : null);
        setAnuncio(
          fechas.length === 0
            ? "Próximas fechas: ninguna. Esta regla no genera fechas a partir de hoy."
            : `Próximas fechas: ${fechas.map(fechaCorta).join(", ")}`,
        );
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

function Contenido({ pedido, falta, estado, plazo, previas, alReintentar }: { pedido: PedidoVistaPrevia | null; falta: string | null; estado: Estado; plazo: number; previas: string[] | null; alReintentar(): void }) {
  if (!pedido) return <p className="previa__texto">{falta}</p>;
  switch (estado.tipo) {
    case "calculando":
      return previas ? <Lista fechas={previas} plazo={plazo} vieja /> : <p className="previa__texto">Calculando…</p>;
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
      if (estado.fechas.length === 0) return <p className="previa__texto">Esta regla no genera fechas a partir de hoy</p>;
      return <Lista fechas={estado.fechas} plazo={plazo} />;
  }
}

/** Las fechas; `vieja` mientras se calculan las de la regla nueva. */
function Lista({ fechas, plazo, vieja = false }: { fechas: string[]; plazo: number; vieja?: boolean }) {
  return (
    <ol className={vieja ? "previa__lista previa__lista--vieja" : "previa__lista"} aria-labelledby="previa-titulo" aria-busy={vieja || undefined}>
      {fechas.map((fecha) => (
        <li key={fecha}>
          <ConPlazo fecha={fecha} plazo={plazo} />
        </li>
      ))}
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
