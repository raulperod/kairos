import { type ReactNode, useId } from "react";
import { Boton } from "../../componentes/Boton";
import { Cargando } from "../../componentes/EstadoVista";
import { Icono, type NombreIcono } from "../../componentes/Icono";
import type { EstadoVisible } from "../../notificaciones/useNotificaciones";

/** Los botones de la tarjeta a los que puede ir el foco, y su título. */
export type FocoEquipo = "equipo" | "activar" | "desactivar" | "reintentarEquipo";

interface Props {
  estado: EstadoVisible;
  /** Cuántos equipos de la persona reciben las notificaciones (`equipos_con_notificaciones`). */
  equipos: number;
  /** `false` si el servidor aún no tiene clave VAPID: no se ofrece activar. */
  conClave: boolean;
  /** El navegador ya dio el permiso: al activar no pregunta nada. */
  permisoDado: boolean;
  /** Se está pidiendo el permiso o suscribiendo. */
  activando: boolean;
  /** Al activar, el navegador está preguntando (el permiso aún no estaba dado al empezar). */
  pidiendoPermiso: boolean;
  /** Se están guardando los avisos: activar espera (el PUT podría pisar la copia del correo). */
  guardando: boolean;
  desactivando: boolean;
  /** Por qué no se pudo activar o desactivar (sin rojo de alarma: va como el error de un campo). */
  error: string | null;
  refs(nombre: FocoEquipo): (elemento: HTMLElement | null) => void;
  alActivar(): void;
  alDesactivar(): void;
  alReintentar(): void;
}

/** "Las recibes en 2 navegadores: este y otro." (activadas aquí). */
function recibesConEste(equipos: number): string {
  if (equipos <= 1) return "Las recibes en 1 navegador: este.";
  if (equipos === 2) return "Las recibes en 2 navegadores: este y otro.";
  return `Las recibes en ${equipos} navegadores: este y ${equipos - 1} más.`;
}

/** Desactivadas aquí: si llegan a otros equipos, y qué pasa al activarlas. */
function recibesSinEste(equipos: number): string {
  if (equipos === 0) return "Aún no las recibes en ningún navegador.";
  return `Las recibes en ${equipos} ${equipos === 1 ? "navegador" : "navegadores"}, pero no en este.`;
}

/** La PWA instalada no tiene barra de direcciones: ahí el permiso se cambia en el dispositivo. */
function comoPermitir(): ReactNode {
  if (window.matchMedia?.("(display-mode: standalone)").matches) {
    return (
      <>
        Para permitirlas, abre los ajustes de tu dispositivo, busca las notificaciones de Kairos, cámbialas a <em>Permitir</em> y vuelve a esta página.
      </>
    );
  }
  return (
    <>
      Para permitirlas, abre el candado (o el icono de ajustes) junto a la dirección, en <em>Permisos</em> cambia <em>Notificaciones</em> a <em>Permitir</em> y
      vuelve a esta página.
    </>
  );
}

/**
 * "Este equipo" (maqueta de la fase 5, A y B): si ESTE navegador recibe las notificaciones y el
 * único botón que lo cambia. Activadas, con borde y marco interior en tinta impresa; bloqueadas,
 * con borde punteado y cómo permitirlas; en el iPhone sin instalar, los tres pasos. El estado se
 * dice con palabra (en negrita) e icono, no con color.
 */
export function EsteEquipo(props: Props) {
  const { estado, equipos, conClave, permisoDado, activando, pidiendoPermiso, guardando, desactivando, error, refs, alActivar, alDesactivar, alReintentar } = props;
  const id = useId();
  const idTitulo = `${id}-titulo`;
  const idError = `${id}-error`;

  let variante = "";
  let icono: NombreIcono = "campanaNo";
  let cuerpo: ReactNode;

  switch (estado) {
    case "cargando":
      cuerpo = (
        <Cargando texto="Revisando este navegador…" />
      );
      break;
    case "error":
      cuerpo = (
        <>
          <p className="equipo__estado">No se pudo saber si este navegador recibe notificaciones.</p>
          <p className="equipo__texto">Revisa tu conexión e inténtalo de nuevo. Tus avisos por correo no cambian.</p>
          <div className="equipo__acciones">
            <Boton variante="secundario" ref={refs("reintentarEquipo")} onClick={alReintentar}>
              <Icono nombre="reintentar" />
              Reintentar
            </Boton>
          </div>
        </>
      );
      break;
    case "activo":
      variante = "equipo--activo";
      icono = "campana";
      cuerpo = (
        <>
          <p className="equipo__estado">
            Notificaciones en este navegador: <strong>activadas</strong>
          </p>
          <p className="equipo__texto">{recibesConEste(equipos)}</p>
          <div className="equipo__acciones">
            <Boton variante="texto" ref={refs("desactivar")} ocupado={desactivando} aria-describedby={error ? idError : undefined} onClick={alDesactivar}>
              {desactivando ? "Desactivando…" : "Desactivar en este navegador"}
            </Boton>
          </div>
        </>
      );
      break;
    case "inactivo":
      variante = activando ? "equipo--activando" : "equipo--inactivo";
      cuerpo = (
        <>
          <p className="equipo__estado">
            Notificaciones en este navegador: <strong>desactivadas</strong>
          </p>
          <p className="equipo__texto">
            {!conClave
              ? "Las notificaciones aún no están listas en Kairos. Mientras tanto, tus avisos llegan por correo."
              : activando && pidiendoPermiso
                ? "Acepta el permiso que te muestra el navegador."
                : permisoDado || activando
                  ? recibesSinEste(equipos)
                  : `${recibesSinEste(equipos)} Al activarlas, el navegador te pedirá permiso.`}
          </p>
          {conClave && (
            <div className="equipo__acciones">
              <Boton
                variante="secundario"
                ref={refs("activar")}
                ocupado={activando}
                aria-disabled={guardando || undefined}
                aria-describedby={error ? idError : undefined}
                onClick={alActivar}
              >
                {!activando && <Icono nombre="campana" />}
                {activando ? (pidiendoPermiso ? "Esperando el permiso…" : "Activando…") : "Activar notificaciones en este navegador"}
              </Boton>
            </div>
          )}
        </>
      );
      break;
    case "bloqueado":
      variante = "equipo--bloqueado";
      cuerpo = (
        <>
          <p className="equipo__estado">
            Notificaciones en este navegador: <strong>bloqueadas por el navegador</strong>
          </p>
          <p className="equipo__texto">{comoPermitir()}</p>
        </>
      );
      break;
    case "iphone-sin-instalar":
      variante = "equipo--iphone";
      icono = "equipos";
      cuerpo = (
        <>
          <p className="equipo__estado">En el iPhone, las notificaciones funcionan con Kairos instalado</p>
          <ol className="equipo__pasos">
            <li>
              Toca <Icono nombre="compartir" clase="icono--linea" /><strong>Compartir</strong> abajo en Safari.
            </li>
            <li>
              Elige <strong>Agregar a inicio</strong>.
            </li>
            <li>Abre Kairos desde su icono y vuelve aquí.</li>
          </ol>
        </>
      );
      break;
    case "no-disponible":
      variante = "equipo--no-disponible";
      cuerpo = (
        <>
          <p className="equipo__estado">Este navegador no admite notificaciones</p>
          <p className="equipo__texto">
            Puedes seguir recibiendo los avisos por correo, o activar las notificaciones desde Chrome, Edge o Kairos instalado en tu celular.
          </p>
        </>
      );
      break;
  }

  return (
    <div className={["equipo", variante].filter(Boolean).join(" ")} role="group" aria-labelledby={idTitulo}>
      <Icono nombre={icono} clase="equipo__icono" />
      <div className="equipo__cuerpo">
        <h3 className="seccion__subtitulo" id={idTitulo} ref={refs("equipo")} tabIndex={-1}>
          Este navegador
        </h3>
        {cuerpo}
        {error && (
          <p className="error-en-linea" id={idError}>
            <Icono nombre="alerta" chico />
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
