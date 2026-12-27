import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useEstadoHaciaDetalle } from "../../componentes/volver";
import type { Item } from "../../api/actividades";
import { rutaDetalle } from "../../componentes/AccionesFila";
import { Icono } from "../../componentes/Icono";
import { useCelular } from "../../componentes/useCelular";
import { diaDeLaSemana, diaSemanaCorto, diaYMes, fechaLarga, hastaEnPalabras, sumarDias, textoHasta } from "../../fechas";
import { claveDe } from "../useVistaHoy";
import { textoMovida } from "../detalle/fechasEnTexto";
import { MarcaFestivo } from "./MarcaFestivo";
import type { PropsVista } from "./VistaDia";
import { cubreDiceQuien, fraseACargo, fraseCubre, marcadaPorOtra, soloQuienMira, textoCubre } from "../../componentes/aCargo";
import { hechaPor, InicialesACargo, tituloFicha } from "../../componentes/QuienLaLleva";

/**
 * Semana: un día por columna, de lunes a domingo, con sus actividades en el orden recibido como
 * mini tarjetas que abren el detalle (aquí no se marca). La misma información se acomoda según el
 * ancho del contenedor: siete columnas desde 64 rem y, más angosto, una lista por día. En
 * celular, al abrir la semana de hoy la lista se desplaza a hoy.
 */
export function VistaSemana({ items, desde, hoy, conResponsable, yoId, ausente, festivos }: PropsVista) {
  const dias = Array.from({ length: 7 }, (_, i) => sumarDias(desde, i));
  const celular = useCelular();
  const lista = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // El lunes ya se ve sin desplazar.
    if (celular && dias.indexOf(hoy) > 0) lista.current?.querySelector(".semana__dia--hoy")?.scrollIntoView?.({ block: "start" });
  }, []);
  return (
    <div className="cal-charola semana" ref={lista}>
      {dias.map((fecha) => (
        <DiaDeLaSemana key={fecha} fecha={fecha} esHoy={fecha === hoy} deAusencia={ausente?.has(fecha) ?? false} festivo={festivos?.get(fecha)} items={items.filter((i) => i.fecha_efectiva === fecha)} conResponsable={conResponsable} yoId={yoId} />
      ))}
    </div>
  );
}

function DiaDeLaSemana({ fecha, esHoy, deAusencia, festivo, items, conResponsable, yoId }: { fecha: string; esHoy: boolean; deAusencia: boolean; festivo?: string; items: Item[]; conResponsable: boolean; yoId?: number }) {
  const id = `semana-${fecha}`;
  const largo = fechaLarga(fecha);
  const finDeSemana = [0, 6].includes(diaDeLaSemana(fecha));
  const clases = ["semana__dia", esHoy && "semana__dia--hoy", finDeSemana && "semana__dia--fin"].filter(Boolean).join(" ");
  return (
    <section className={clases} aria-labelledby={id}>
      {/* Para el lector, la fecha completa; a la vista, el día (largo en la lista, corto en columnas) y su número. */}
      <h2 className="semana__cabeza" id={id}>
        <span className="solo-lector">
          {largo}
          {festivo && `, festivo: ${festivo}`}
          {esHoy && ", hoy"}
          {deAusencia && ", ausente"}
        </span>
        <span aria-hidden="true">
          <span className="semana__nombre-largo">{largo.split(" ")[0]}</span>
          <span className="semana__nombre-corto">{diaSemanaCorto(fecha)}</span>
          {esHoy && (
            <>
              {" · "}
              <span className="semana__hoy">Hoy</span>
            </>
          )}
        </span>
        <time className="semana__fecha" dateTime={fecha} aria-hidden="true">
          {diaYMes(fecha).dia}
        </time>
        {deAusencia && (
          <span className="marca-ausente" aria-hidden="true">
            Ausente
          </span>
        )}
        {festivo && <MarcaFestivo nombre={festivo} oculta />}
      </h2>
      {items.length === 0 ? (
        <p className="semana__nada">Nada</p>
      ) : (
        <ul className="semana__lista">
          {items.map((item) => (
            <li key={claveDe(item)}>
              <Mini item={item} conResponsable={conResponsable} yoId={yoId} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * "08:00, Verificar el respaldo, a cargo de Diego Robles, categoría Respaldos, hecha a las 08:05"
 * (quién la lleva, viendo a otros o si es compartida o del equipo; tras el título, "hasta el
 * miércoles 16" si el plazo es de varios días; una fecha cubierta, "cubre a Laura" o "Ana cubre a
 * Laura" en lugar de quién la lleva).
 */
function nombreMini(item: Item, conResponsable: boolean, yoId?: number): string {
  const hechas = item.subtareas.filter((s) => s.hecha).length;
  const movida = textoMovida(item);
  return [
    item.hora ?? "Sin hora",
    item.titulo,
    item.plazo_dias > 1 && hastaEnPalabras(item.vence),
    item.cubre_a && fraseCubre(item.cubre_a, item.cubierta_por_nombre, conResponsable),
    !(item.cubre_a && cubreDiceQuien(item.cubierta_por_nombre, conResponsable)) && (conResponsable || !soloQuienMira(item.a_cargo, yoId)) && fraseACargo(item.a_cargo, yoId),
    movida && `${movida[0].toLocaleLowerCase("es")}${movida.slice(1)}`,
    item.categoria && `categoría ${item.categoria.nombre}`,
    item.situacion === "completada" && hechaEnPalabras(item, yoId),
    item.situacion === "omitida" && "omitida",
    item.situacion === "atrasada" && "atrasada",
    item.situacion === "sin_resolver" && "sin resolver",
    item.pospuesta && "pospuesta",
    item.subtareas.length > 0 && `subtareas: ${hechas} de ${item.subtareas.length}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** "hecha a las 08:05", o con quién la marcó si fue otra persona: "hecha a las 08:05 por Iván Soto". */
function hechaEnPalabras(item: Item, yoId?: number): string {
  const por = marcadaPorOtra(item.completada_por, item.a_cargo, yoId);
  if (por) return hechaPor(por, item.completada_hora);
  return item.completada_hora ? `hecha a las ${item.completada_hora}` : "hecha";
}

/**
 * La mini tarjeta: jinete de la categoría, hora tecleada, título (hasta tres líneas) y, si ya no
 * está pendiente, su sello o su palabra (y "hasta mié 16" si su plazo es de varios días). Viendo a
 * otros, junto a la hora, la ficha con las iniciales del responsable (como en las filas de solo
 * lectura). Todo es un enlace al detalle en su fecha; su nombre accesible lo dice completo en
 * palabras.
 */
function Mini({ item, conResponsable, yoId }: { item: Item; conResponsable: boolean; yoId?: number }) {
  const haciaDetalle = useEstadoHaciaDetalle();
  const hecha = item.situacion === "completada";
  const omitida = item.situacion === "omitida";
  const atrasada = item.situacion === "atrasada";
  const sinResolver = item.situacion === "sin_resolver";
  const hechas = item.subtareas.filter((s) => s.hecha).length;
  const movida = textoMovida(item);
  const clases = [
    "mini",
    item.categoria ? `cat--${item.categoria.color}` : "mini--sin-categoria",
    hecha && "mini--hecha",
    omitida && "mini--omitida",
    atrasada && "mini--atrasada",
    sinResolver && "mini--sin-resolver",
  ]
    .filter(Boolean)
    .join(" ");
  const conPlazo = item.plazo_dias > 1;
  const conEstado = hecha || omitida || atrasada || sinResolver || item.pospuesta || item.subtareas.length > 0 || conPlazo || item.cubre_a !== null || movida !== null;
  return (
    <Link className={clases} to={rutaDetalle(item)} state={haciaDetalle} aria-label={nombreMini(item, conResponsable, yoId)}>
      <span className="mini__margen">
        {item.hora ? <time className="mini__hora">{item.hora}</time> : <span className="mini__hora mini__hora--sin">—</span>}
        {conResponsable && (
          // "AR", "AR +2" en un renglón o el icono del equipo; el `title` da los nombres completos.
          <span className="mini__ficha-grupo" title={tituloFicha(item.a_cargo)}>
            <InicialesACargo aCargo={item.a_cargo} mini />
          </span>
        )}
      </span>
      <span className="mini__cuerpo">
        <span className="mini__titulo">{item.titulo}</span>
        {conEstado && (
          <span className="mini__estado">
            {hecha && (
              <span className="sello">
                Hecha{item.completada_hora && <time> {item.completada_hora}</time>}
              </span>
            )}
            {omitida && <span className="sello sello--omitida">Omitida</span>}
            {atrasada && (
              <span className="marca-atraso">
                <Icono nombre="atraso" chico />
                Atrasada
              </span>
            )}
            {sinResolver && (
              <span className="marca-sin-resolver">
                <Icono nombre="sinResolver" chico />
                Sin resolver
              </span>
            )}
            {item.pospuesta && (
              <span>
                <Icono nombre="pospuesta" chico />
                Pospuesta
              </span>
            )}
            {movida && <span>{movida}</span>}
            {item.subtareas.length > 0 && (
              <span>
                <Icono nombre="subtareas" chico />
                {hechas} de {item.subtareas.length}
              </span>
            )}
            {conPlazo && <span>{textoHasta(item.vence)}</span>}
            {item.cubre_a && <span>{textoCubre(item.cubre_a, item.cubierta_por_nombre, conResponsable)}</span>}
          </span>
        )}
      </span>
    </Link>
  );
}
