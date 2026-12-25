import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface Props {
  /** `alertdialog` para una confirmación; `dialog` para un cuadro informativo. */
  rol: "dialog" | "alertdialog";
  idTitulo: string;
  idDescripcion?: string;
  /**
   * Qué hacen Escape y un clic en el velo. Sin él (un secreto que se muestra una vez), no hacen
   * nada: el cuadro solo se cierra con su propio botón.
   */
  alCancelar?(): void;
  /**
   * Hay algo escrito que se perdería: ni el clic en el velo ni Escape cancelan (solo el botón
   * del cuadro; el Atrás de Android, que es un gesto aparte, sí).
   */
  protegido?: boolean;
  /** Dónde empieza el foco (si no, en el primer botón). */
  focoInicial?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

const ENFOCABLES = "button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/**
 * Cuadro modal de verdad: un `<dialog>` abierto con `showModal()` (capa superior, fondo inerte
 * para el navegador) en un portal sobre `<body>`. Además, mientras está abierto:
 * - el resto de `<body>` lleva `inert` y `aria-hidden` (ni foco ni lector de pantalla);
 * - la página de fondo no se desplaza;
 * - Tab y Shift+Tab dan la vuelta dentro del cuadro, aunque el foco se hubiera ido al documento;
 * - Escape y el clic en el velo (el propio `<dialog>`, alrededor de la caja) llaman a
 *   `alCancelar`, sin mover el foco fuera del cuadro. El clic se decide en `click`, y solo si
 *   el gesto empezó (`mousedown`) y terminó en el velo: así es el último evento del gesto y
 *   no queda un `click` de compatibilidad táctil que atraviese hasta el control de debajo;
 * - un cierre que hace el navegador por su cuenta (p. ej. el Atrás de Android, que dispara
 *   `cancel` sin `keydown` y, a la segunda vez, cierra aunque se llame a `preventDefault`) es
 *   una cancelación si hay `alCancelar`; si no (un secreto), el cuadro se vuelve a abrir;
 * - al cerrarse, el foco vuelve a donde estaba al abrirse.
 */
export function Modal({ rol, idTitulo, idDescripcion, alCancelar, protegido = false, focoInicial, children }: Props) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef(alCancelar);
  cancelar.current = alCancelar;
  const estaProtegido = useRef(protegido);
  estaProtegido.current = protegido;
  // El gesto del velo empezó en el velo (se mira en `click`).
  const pulsadoEnVelo = useRef(false);

  useLayoutEffect(() => {
    const elemento = dialogo.current;
    if (!elemento) return;
    const anterior = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!elemento.open) elemento.showModal();

    const fondo = [...document.body.children].filter((hijo): hijo is HTMLElement => hijo !== elemento && hijo instanceof HTMLElement && !hijo.hasAttribute("inert"));
    fondo.forEach((hijo) => {
      hijo.setAttribute("inert", "");
      hijo.setAttribute("aria-hidden", "true");
    });
    const desplazamiento = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    const enfocables = () => [...elemento.querySelectorAll<HTMLElement>(ENFOCABLES)];
    (focoInicial?.current ?? enfocables()[0])?.focus();

    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") {
        // También evita el `cancel` nativo del <dialog>: el cuadro decide si se cierra.
        evento.preventDefault();
        evento.stopPropagation();
        if (!estaProtegido.current) cancelar.current?.();
        return;
      }
      if (evento.key !== "Tab") return;
      const lista = enfocables();
      const primero = lista[0];
      const ultimo = lista[lista.length - 1];
      if (!primero || !ultimo) return;
      const activo = document.activeElement;
      const fuera = !activo || !elemento.contains(activo) || !lista.includes(activo as HTMLElement);
      if (evento.shiftKey && (fuera || activo === primero)) {
        evento.preventDefault();
        ultimo.focus();
      } else if (!evento.shiftKey && (fuera || activo === ultimo)) {
        evento.preventDefault();
        primero.focus();
      }
    };
    document.addEventListener("keydown", alTeclear, true);

    // Cierres que no inicia este componente (los propios, en la limpieza, levantan `propio`).
    let propio = false;
    let cancelado = false;
    const alCerrar = () => {
      // El navegador entrega `close` en una tarea aparte: si al llegar ya está abierto otra vez
      // (p. ej. el doble montaje de StrictMode cerró y reabrió), el aviso es viejo.
      if (propio || elemento.open) return;
      if (cancelar.current) {
        // Una sola cancelación: React desmonta el cuadro y la limpieza restaura la página.
        if (!cancelado) {
          cancelado = true;
          cancelar.current();
        }
        return;
      }
      // Sin salida (un secreto): se vuelve a abrir para que no se pierda ni quede la página
      // inerte sin cuadro. No es un bucle: cada `close` del navegador responde a un gesto de
      // la persona (otra pulsación de Atrás), no a esta reapertura.
      elemento.showModal();
    };
    elemento.addEventListener("close", alCerrar);

    return () => {
      propio = true;
      elemento.removeEventListener("close", alCerrar);
      document.removeEventListener("keydown", alTeclear, true);
      fondo.forEach((hijo) => {
        hijo.removeAttribute("inert");
        hijo.removeAttribute("aria-hidden");
      });
      document.documentElement.style.overflow = desplazamiento;
      // Puede que el navegador ya lo haya cerrado: lo de arriba se restaura igual.
      if (elemento.open) elemento.close();
      if (anterior?.isConnected) anterior.focus();
    };
    // Solo al abrir y al cerrar: `alCancelar` se lee de la referencia.
  }, [focoInicial]);

  return createPortal(
    <dialog
      ref={dialogo}
      className="dialogo__fondo"
      role={rol}
      aria-modal="true"
      aria-labelledby={idTitulo}
      aria-describedby={idDescripcion}
      onCancel={(evento) => evento.preventDefault()}
      onMouseDown={(evento) => {
        pulsadoEnVelo.current = evento.target === evento.currentTarget;
        // Un clic en el velo no se lleva el foco al documento.
        if (pulsadoEnVelo.current) evento.preventDefault();
      }}
      onClick={(evento) => {
        const enVelo = pulsadoEnVelo.current && evento.target === evento.currentTarget;
        pulsadoEnVelo.current = false;
        if (enVelo && !protegido) cancelar.current?.();
      }}
    >
      <div className="dialogo">{children}</div>
    </dialog>,
    document.body,
  );
}
