import { useEffect, useState } from "react";
import { aErrorApi } from "../../api/cliente";
import { type ConexionApp, enLaOficina, listarConexiones, nombreDePermisos, revocarConexion } from "../../api/conexiones";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { useConfirmacion } from "../../componentes/Dialogo";
import { Icono } from "../../componentes/Icono";
import { useFoco } from "../../componentes/useFoco";
import { ConectarIa } from "./ConectarIa";

/** Ancla de la sección (el salto de Mi cuenta). */
export const ANCLA_APPS = "apps";

/** Un instante como "1 dic 2026" (y, con `conHora`, ", 10:24"), en mono. */
function Instante({ valor, conHora = false }: { valor: string; conHora?: boolean }) {
  const local = enLaOficina(valor);
  if (!local) return null;
  return (
    <time className="registro" dateTime={valor}>
      {conHora ? `${local.fecha}, ${local.hora}` : local.fecha}
    </time>
  );
}

/**
 * "Apps conectadas" de Mi cuenta: cada app de IA con acceso vigente (nombre, permisos, cuándo se
 * autorizó y su último uso) y "Revocar", con confirmación. Revocar corta el acceso en ese momento
 * (la API marca la conexión); la fila se va y el foco vuelve al título. Un 404 al revocar es que
 * ya estaba revocada (en otra pestaña): la fila se quita igual. "Cerrar sesión en todos mis
 * dispositivos" no toca estas apps: se revocan aquí. Al pie, "Conectar una IA" con la dirección del
 * servidor (`urlMcp`, de `url_mcp` de la sesión) y los pasos; sin dirección, ese bloque no sale.
 */
export function SeccionApps({ urlMcp, anunciar }: { urlMcp?: string | null; anunciar(mensaje: string): void }) {
  const [apps, setApps] = useState<ConexionApp[] | null>(null);
  const [fallo, setFallo] = useState(false);
  const [intento, setIntento] = useState(0);
  const [revocando, setRevocando] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { confirmar, dialogo } = useConfirmacion();
  const { refs, enfocar } = useFoco<"titulo" | "error" | "reintentar">();

  useEffect(() => {
    let vigente = true;
    listarConexiones().then(
      (lista) => {
        if (!vigente) return;
        setApps(lista);
        if (intento > 0) enfocar("titulo");
      },
      () => {
        if (!vigente) return;
        setFallo(true);
        if (intento > 0) enfocar("reintentar");
      },
    );
    return () => {
      vigente = false;
    };
  }, [intento, enfocar]);

  async function revocar(app: ConexionApp) {
    const si = await confirmar({
      titulo: `¿Revocar «${app.cliente_nombre}»?`,
      texto: "Dejará de tener acceso a tus pendientes en este momento. Para volver a usarla tendrás que conectarla otra vez desde tu IA.",
      confirmar: "Revocar",
    });
    if (!si) return;
    setRevocando(app.id);
    setError(null);
    try {
      await revocarConexion(app.id);
    } catch (causa) {
      const f = aErrorApi(causa);
      if (f.estado !== 404) {
        setRevocando(null);
        // Un 401: la sesión ya no existía y el proveedor ya volvió a Entrar.
        if (f.estado !== 401) {
          setError(f.mensaje);
          enfocar("error");
        }
        return;
      }
    }
    setRevocando(null);
    setApps((actuales) => actuales?.filter((a) => a.id !== app.id) ?? null);
    anunciar(`«${app.cliente_nombre}» ya no tiene acceso.`);
    enfocar("titulo");
  }

  return (
    <section className="formulario__grupo cuenta__seccion" id={ANCLA_APPS} aria-labelledby="cuenta-apps-titulo">
      <h2 className="formulario__titulo" id="cuenta-apps-titulo" ref={refs("titulo")} tabIndex={-1}>
        Apps conectadas
      </h2>
      <p className="cuenta__explicacion">Las IA que conectaste ven tus pendientes y, si se lo permitiste, los crean, editan, completan, reabren, posponen, omiten y comentan. No borran actividades. Si eres jefe o administrador, también ven las cifras de cumplimiento del equipo.</p>

      {error && <Alerta id="cuenta-apps-error" ref={refs("error")} titulo={error} />}

      {apps === null && !fallo && (
        <p className="avisos__cargando">
          <span className="giro" aria-hidden="true" />
          Cargando tus apps…
        </p>
      )}

      {apps === null && fallo && (
        <>
          <Alerta id="cuenta-apps-carga" titulo="No se pudo cargar la lista de apps." texto="Revisa tu conexión." />
          <div>
            <Boton
              variante="secundario"
              ref={refs("reintentar")}
              onClick={() => {
                setFallo(false);
                setIntento((n) => n + 1);
              }}
            >
              <Icono nombre="reintentar" />
              Reintentar
            </Boton>
          </div>
        </>
      )}

      {apps !== null && apps.length === 0 && <p className="admin__vacio">Ninguna IA conectada todavía.{urlMcp && " Abajo dice cómo conectar una."}</p>}

      {apps !== null && apps.length > 0 && (
        <ul className="lista" aria-label="Tus apps conectadas">
          {apps.map((app) => (
            <li key={app.id} className="lista__fila cuenta-fila app-fila">
              <div className="cuenta-fila__datos">
                <p className="cuenta-fila__linea">
                  <span className="cuenta-fila__nombre">{app.cliente_nombre}</span>
                  <span className="etiqueta">{nombreDePermisos(app.scopes)}</span>
                </p>
                {/* Los dos datos separados por "·", que no queda colgando si el segundo baja (ver cuenta.css). */}
                <p className="cuenta-fila__papel app-fila__usos">
                  <span className="app-fila__renglon">
                    <span className="app-fila__uso">
                      Autorizada el <Instante valor={app.autorizada_en} />
                    </span>{" "}
                    <span className="app-fila__uso">{app.ultimo_uso_en ? <>Último uso <Instante valor={app.ultimo_uso_en} conHora /></> : "Sin uso todavía"}</span>
                  </span>
                </p>
              </div>
              <Boton variante="secundario" ocupado={revocando === app.id} disabled={revocando !== null} aria-label={`Revocar «${app.cliente_nombre}»`} onClick={() => void revocar(app)}>
                Revocar
              </Boton>
            </li>
          ))}
        </ul>
      )}
      {urlMcp && <ConectarIa url={urlMcp} anunciar={anunciar} />}
      {dialogo}
    </section>
  );
}
