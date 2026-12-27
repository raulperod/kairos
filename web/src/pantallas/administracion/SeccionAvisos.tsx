import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { aErrorApi, type ErrorApi } from "../../api/cliente";
import { type DiaAvisos, type EstadoAvisos, verEstadoAvisos } from "../../api/estadoAvisos";
import { Cargando, Fallo } from "../../componentes/EstadoVista";
import { Nota } from "../../componentes/Nota";
import { diaSemanaCorto, duracionTexto, fechaSinAnio, horaEnOficina, hoyEnOficina, sumarDias } from "../../fechas";

/** El ancla de la sección (`/administracion#avisos`). */
export const ANCLA_AVISOS = "avisos";

const DIAS_A_LA_VISTA = 7;
const NOMBRE_TABLA = "Avisos de los últimos 7 días";

type Carga = { estado: "cargando" } | { estado: "error"; error: ErrorApi } | { estado: "listo"; datos: EstadoAvisos };

/**
 * Administración > Avisos (solo el administrador): si los avisos están corriendo, la alerta si la
 * hay, lo enviado hoy y los últimos 7 días. Al llegar con `#avisos`, cuando las secciones de arriba
 * terminan de cargar, la página baja hasta aquí y el foco va al título.
 */
export function SeccionAvisos({ arribaListo }: { arribaListo: boolean }) {
  const { hash } = useLocation();
  const titulo = useRef<HTMLHeadingElement>(null);
  const [carga, setCarga] = useState<Carga>({ estado: "cargando" });
  const ultima = useRef(0);

  useEffect(() => {
    if (hash !== `#${ANCLA_AVISOS}` || !arribaListo) return;
    titulo.current?.scrollIntoView?.({ block: "start" });
    titulo.current?.focus({ preventScroll: true });
  }, [hash, arribaListo]);

  const cargar = useCallback(async () => {
    const pedida = ++ultima.current;
    setCarga({ estado: "cargando" });
    try {
      const datos = await verEstadoAvisos();
      if (pedida === ultima.current) setCarga({ estado: "listo", datos });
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

  return (
    <section className="formulario__grupo admin__seccion" id={ANCLA_AVISOS} aria-labelledby="admin-avisos">
      <h2 className="seccion__titulo" id="admin-avisos" ref={titulo} tabIndex={-1}>
        Avisos
      </h2>
      {carga.estado === "cargando" && <Cargando texto="Consultando los avisos…" />}
      {carga.estado === "error" && <Fallo plano titulo="No se pudo consultar el estado de los avisos." error={carga.error} alReintentar={() => void cargar()} />}
      {carga.estado === "listo" && <Estado datos={carga.datos} />}
    </section>
  );
}

function Estado({ datos }: { datos: EstadoAvisos }) {
  const ahora = new Date();
  const hoy = hoyEnOficina(ahora);
  // Con los avisos apagados la API no manda alerta; "Apagados" manda de todos modos.
  const alerta = datos.activos ? datos.alerta : null;
  const dias = Array.from({ length: DIAS_A_LA_VISTA }, (_, i) => {
    const fecha = sumarDias(hoy, -i);
    return { fecha, dia: datos.dias.find((d) => d.fecha === fecha) };
  });
  return (
    <>
      <p className="avisos-estado">
        <strong>{!datos.activos ? "Apagados" : alerta ? "Con problemas" : "Funcionando"}</strong>
        <span>{textoUltimaPasada(datos.ultima_pasada_en, ahora)}</span>
      </p>
      {alerta && <Nota icono="alerta">{alerta.desde ? `${alerta.mensaje}, ${textoDesde(alerta.desde, hoy)}` : alerta.mensaje}</Nota>}
      <p className="cuenta__explicacion">{textoHoy(dias[0].dia)}</p>
      <h3 className="seccion__subtitulo">Últimos 7 días</h3>
      {/* La tabla se desliza dentro de su caja, nunca la página. */}
      <div className="cifras cifras--visible" role="region" aria-label={NOMBRE_TABLA} tabIndex={0}>
        <table className="tabla-cifras avisos-dias">
          <caption className="solo-lector">{NOMBRE_TABLA}</caption>
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Pasadas</th>
              <th scope="col">Correos enviados/fallidos</th>
              <th scope="col">Notificaciones enviadas/fallidas</th>
              <th scope="col">Problema</th>
            </tr>
          </thead>
          <tbody>
            {dias.map(({ fecha, dia }) => (
              <Renglon key={fecha} fecha={fecha} dia={dia} />
            ))}
          </tbody>
        </table>
      </div>
      <Nota>Los fallos pasajeros se reintentan solos en la pasada siguiente.</Nota>
    </>
  );
}

/** Un día de la tabla; sin registro o sin nada que contar, atenuado. */
function Renglon({ fecha, dia }: { fecha: string; dia: DiaAvisos | undefined }) {
  const vacio = !dia || (correos(dia).every((n) => n === 0) && dia.push_enviados === 0 && dia.push_fallidos === 0 && dia.errores_bd === 0 && !dia.ultimo_problema_mensaje);
  return (
    <tr className={vacio ? "avisos-dias__vacio" : undefined}>
      <th scope="row">{`${diaSemanaCorto(fecha)} ${fechaSinAnio(fecha)}`}</th>
      {dia ? (
        <>
          <td>{dia.pasadas}</td>
          <td>{correos(dia).join("/")}</td>
          <td>{`${dia.push_enviados}/${dia.push_fallidos}`}</td>
          <td className="avisos-dias__problema">{dia.ultimo_problema_mensaje ?? "—"}</td>
        </>
      ) : (
        <td colSpan={4}>sin pasadas</td>
      )}
    </tr>
  );
}

/** Enviados y fallidos; entre los fallidos van también los que no se pudieron entregar. */
function correos(dia: DiaAvisos): [number, number] {
  return [dia.correos_enviados, dia.correos_fallidos + dia.correos_permanentes];
}

function textoHoy(dia: DiaAvisos | undefined): string {
  const [enviados, fallidos] = dia ? correos(dia) : [0, 0];
  const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
  return `Hoy: correos, ${cuantos(enviados, "enviado", "enviados")} y ${cuantos(fallidos, "fallido", "fallidos")}; notificaciones, ${cuantos(dia?.push_enviados ?? 0, "enviada", "enviadas")} y ${cuantos(dia?.push_fallidos ?? 0, "fallida", "fallidas")}; errores de la base: ${dia?.errores_bd ?? 0}.`;
}

/** "Última pasada: hace 3 min (10:05)", en la hora de la oficina; con la fecha si no fue hoy. */
function textoUltimaPasada(instante: string | null, ahora: Date): string {
  const pasada = instante === null ? null : new Date(instante);
  if (!pasada || Number.isNaN(pasada.getTime())) return "Todavía no ha corrido";
  const minutos = Math.floor((ahora.getTime() - pasada.getTime()) / 60_000);
  const hace = minutos < 1 ? "hace un momento" : `hace ${duracionTexto(minutos)}`;
  const fecha = hoyEnOficina(pasada);
  const cuando = fecha === hoyEnOficina(ahora) ? horaEnOficina(pasada) : `${fechaSinAnio(fecha)}, ${horaEnOficina(pasada)}`;
  return `Última pasada: ${hace} (${cuando})`;
}

/** "desde las 08:15" o, si la alerta no es de hoy, "desde el 23 dic". */
function textoDesde(instante: string, hoy: string): string {
  const desde = new Date(instante);
  const fecha = hoyEnOficina(desde);
  return fecha === hoy ? `desde las ${horaEnOficina(desde)}` : `desde el ${fechaSinAnio(fecha)}`;
}
