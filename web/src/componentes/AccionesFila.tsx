import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useEstadoHaciaDetalle } from "./volver";
import { estaAbierta, type Item } from "../api/actividades";
import { Icono, type NombreIcono } from "./Icono";
import { BotonIcono } from "./BotonIcono";

/** Lo que se puede pedir desde el menú de una fila (las rutas van como enlaces). */
export interface ManejadoresAcciones {
  alComentar(): void;
  alPosponer(): void;
  alOmitir(): void;
  alDeshacerPosponer(): void;
}

/** Ruta del detalle de la ocurrencia. */
export const rutaDetalle = (item: Pick<Item, "serie_id" | "fecha_original">) => `/actividad/${item.serie_id}?fecha=${item.fecha_original}`;
/** Ruta para editar la serie desde el día en que toca esa fecha (si la pospusieron, desde la original). */
export const rutaEditar = (item: Pick<Item, "serie_id" | "fecha_original" | "fecha_efectiva" | "pospuesta">) =>
  `/actividad/${item.serie_id}/editar?desde=${item.pospuesta ? item.fecha_original : item.fecha_efectiva}`;

interface Props extends ManejadoresAcciones {
  item: Item;
  /** Prefijo único para los id de la fila. */
  id: string;
  /** El botón del menú (la pantalla le devuelve el foco cuando la fila no tiene casilla). */
  refBoton?: Ref<HTMLButtonElement>;
  /** La fila tiene un cambio en vuelo: lo que se envía sin cuadro (deshacer posponer) espera. */
  guardando?: boolean;
}

/**
 * Las acciones de una fila. Con `puede_resolver: false`, solo una flecha a "Ver detalle". Si no,
 * un botón "⋯" que abre un menú (sin "Ver detalle": para eso está el título; patrón de botón de menú): Enter, Espacio o flecha abajo lo
 * abren con el foco en la primera opción; las flechas, Inicio y Fin lo recorren (y dan la
 * vuelta); Escape lo cierra y devuelve el foco al botón; Tab o un clic fuera lo cierran.
 */
export function AccionesFila({ item, id, refBoton, guardando, ...manejadores }: Props) {
  const haciaDetalle = useEstadoHaciaDetalle();
  if (!item.puede_resolver) {
    return (
      <div className="tira__acciones">
        <Link className="boton-icono" to={rutaDetalle(item)} state={haciaDetalle} aria-label={`Ver detalle de «${item.titulo}»`}>
          <Icono nombre="derecha" />
        </Link>
      </div>
    );
  }
  return <MenuAcciones item={item} id={id} refBoton={refBoton} guardando={guardando} {...manejadores} />;
}

function MenuAcciones({ item, id, refBoton, guardando = false, alComentar, alPosponer, alOmitir, alDeshacerPosponer }: Props) {
  const haciaDetalle = useEstadoHaciaDetalle();
  const [abierto, setAbierto] = useState(false);
  // Abierto con el teclado, el menú aparece sin animación.
  const [conTeclado, setConTeclado] = useState(false);
  // En las últimas filas no cabe hacia abajo: se abre hacia arriba.
  const [arriba, setArriba] = useState(false);
  const idMenu = `${id}-menu`;
  const boton = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const abierta = estaAbierta(item.situacion);

  useLayoutEffect(() => {
    if (!abierto || !menu.current || !boton.current) return setArriba(false);
    const alto = menu.current.offsetHeight;
    const origen = boton.current.getBoundingClientRect();
    // En celular la barra de navegación tapa el borde inferior.
    const barra = document.querySelector(".nav")?.getBoundingClientRect();
    const fondo = barra && barra.top > window.innerHeight / 2 ? barra.top : window.innerHeight;
    setArriba(origen.bottom + alto > fondo && origen.top - alto >= 0);
  }, [abierto]);

  // Al abrirse, el foco va a la primera opción.
  useEffect(() => {
    if (abierto) opciones()[0]?.focus();
  }, [abierto]);

  // Un clic (o toque) fuera del botón y del menú lo cierra, sin mover el foco.
  useEffect(() => {
    if (!abierto) return;
    const alPulsar = (evento: PointerEvent) => {
      const objetivo = evento.target as Node;
      if (!menu.current?.contains(objetivo) && !boton.current?.contains(objetivo)) setAbierto(false);
    };
    document.addEventListener("pointerdown", alPulsar);
    return () => document.removeEventListener("pointerdown", alPulsar);
  }, [abierto]);

  const opciones = () => [...(menu.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];

  function cerrar(devolverFoco: boolean) {
    setAbierto(false);
    if (devolverFoco) boton.current?.focus();
  }

  /** Elegir una opción que abre algo: el menú se cierra y el foco vuelve al botón antes. */
  const elegir = (accion: () => void) => () => {
    cerrar(true);
    accion();
  };

  function alTeclearMenu(evento: KeyboardEvent) {
    const lista = opciones();
    const actual = lista.indexOf(document.activeElement as HTMLElement);
    const ir = (i: number) => {
      evento.preventDefault();
      lista[(i + lista.length) % lista.length]?.focus();
    };
    if (evento.key === "ArrowDown") ir(actual + 1);
    else if (evento.key === "ArrowUp") ir(actual - 1);
    else if (evento.key === "Home") ir(0);
    else if (evento.key === "End") ir(lista.length - 1);
    else if (evento.key === "Escape") {
      evento.preventDefault();
      cerrar(true);
    } else if (evento.key === "Tab") cerrar(false);
  }

  function alTeclearBoton(evento: KeyboardEvent) {
    if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      evento.preventDefault();
      setConTeclado(true);
      setAbierto(true);
    }
  }

  const asignarBoton = (elemento: HTMLButtonElement | null) => {
    boton.current = elemento;
    if (typeof refBoton === "function") refBoton(elemento);
    else if (refBoton) refBoton.current = elemento;
  };

  return (
    <div className="tira__acciones">
      <BotonIcono
        ref={asignarBoton}
        icono="masAcciones"
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={abierto ? idMenu : undefined}
        // Con el título: en la lista de botones del lector, cada uno dice de qué actividad es.
        nombre={`Acciones de «${item.titulo}»`}
        onClick={(e) => {
          // Enter y Espacio dan un clic sin botón de puntero (`detail` 0).
          setConTeclado(e.detail === 0);
          if (abierto) cerrar(true);
          else setAbierto(true);
        }}
        onKeyDown={alTeclearBoton}
      />
      {abierto && (
        <div className={arriba ? "menu menu--arriba" : "menu"} id={idMenu} role="menu" aria-label="Acciones" ref={menu} onKeyDown={alTeclearMenu} data-teclado={conTeclado || undefined}>
          <Opcion icono="comentario" alElegir={elegir(alComentar)}>
            Comentar
          </Opcion>
          {abierta && (
            <>
              <Opcion icono="pospuesta" alElegir={elegir(alPosponer)}>
                Posponer…
              </Opcion>
              <Opcion icono="omitir" alElegir={elegir(alOmitir)}>
                Omitir…
              </Opcion>
            </>
          )}
          {abierta && item.pospuesta && (
            <Opcion icono="reintentar" deshabilitada={guardando} alElegir={elegir(alDeshacerPosponer)}>
              Deshacer posponer
            </Opcion>
          )}
          {item.puede_editar && (
            <>
              <hr className="menu__separador" />
              <Opcion icono="editar" a={rutaEditar(item)} estado={haciaDetalle}>
                Editar actividad
              </Opcion>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Una opción del menú: enlace (`a`) o botón (`alElegir`). Fuera del orden de tabulación. Como
 * toda opción de menú, se activa con Enter y con Espacio (el enlace, por sí solo, solo con
 * Enter). `deshabilitada` la deja en el recorrido con `aria-disabled`, pero no hace nada.
 */
function Opcion({
  icono,
  a,
  estado,
  alElegir,
  deshabilitada = false,
  children,
}: {
  icono: NombreIcono;
  a?: string;
  /** El `state` del enlace (a dónde vuelve el detalle). */
  estado?: unknown;
  alElegir?: () => void;
  deshabilitada?: boolean;
  children: ReactNode;
}) {
  const contenido = (
    <>
      <Icono nombre={icono} />
      {children}
    </>
  );
  if (a) {
    return (
      <Link
        className="menu__opcion"
        role="menuitem"
        tabIndex={-1}
        to={a}
        state={estado}
        onKeyDown={(evento) => {
          if (evento.key !== " ") return;
          evento.preventDefault();
          evento.currentTarget.click();
        }}
      >
        {contenido}
      </Link>
    );
  }
  return (
    <button
      className="menu__opcion"
      role="menuitem"
      tabIndex={-1}
      type="button"
      aria-disabled={deshabilitada || undefined}
      onClick={deshabilitada ? undefined : alElegir}
    >
      {contenido}
    </button>
  );
}
