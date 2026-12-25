import type { ReactNode } from "react";

/** Una pieza del catálogo: su nombre, cuándo usarla, cómo importarla y sus estados. */
export function Pieza({ nombre, cuando, importar, children }: { nombre: string; cuando: string; importar?: string; children: ReactNode }) {
  return (
    <article className="kit-pieza">
      <h3 className="seccion__subtitulo">{nombre}</h3>
      <p className="kit-cuando">{cuando}</p>
      {importar && <code className="kit-codigo">{importar}</code>}
      <div className="kit-muestras">{children}</div>
    </article>
  );
}

/** Un estado de una pieza, con su rótulo debajo. `ancho`: ocupa el renglón. */
export function Estado({ rotulo, ancho = false, children }: { rotulo: string; ancho?: boolean; children: ReactNode }) {
  return (
    <figure className={ancho ? "kit-estado kit-estado--ancho" : "kit-estado"}>
      {children}
      <figcaption className="kit-rotulo">{rotulo}</figcaption>
    </figure>
  );
}

export function Seccion({ id, titulo, children }: { id: string; titulo: string; children: ReactNode }) {
  return (
    <section className="kit-seccion" id={id} aria-labelledby={`${id}-titulo`}>
      <h2 className="seccion__titulo" id={`${id}-titulo`}>
        {titulo}
      </h2>
      {children}
    </section>
  );
}
