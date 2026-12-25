import { type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes, useState } from "react";
import { Icono } from "./Icono";
import { Boton } from "./Boton";

/** Lo común de todo campo: etiqueta, ayuda, error y otro elemento que lo describe. */
interface Comun {
  id: string;
  etiqueta: ReactNode;
  /** Mensaje de error de este campo: lo marca inválido y se anuncia. */
  error?: string;
  /** Texto de ayuda fijo debajo del campo. */
  ayuda?: ReactNode;
  /** Otro elemento que también describe el campo (p. ej. el aviso general del formulario). */
  descritoPor?: string;
  /** Marca el campo inválido aunque el mensaje esté en otro lado (`descritoPor`). */
  invalido?: boolean;
}

/** Atributos de accesibilidad del control y el pie (ayuda y error) de un campo. */
function partes({ id, error, ayuda, descritoPor, invalido }: Comun) {
  const idAyuda = ayuda ? `${id}-ayuda` : undefined;
  const idError = error ? `${id}-error` : undefined;
  const aria = {
    "aria-invalid": error || invalido ? true : undefined,
    "aria-describedby": [idAyuda, idError, descritoPor].filter(Boolean).join(" ") || undefined,
  };
  const pie = (
    <>
      {ayuda && (
        <p className="campo__ayuda" id={idAyuda}>
          {ayuda}
        </p>
      )}
      {error && (
        <p className="campo__error" id={idError} role="alert">
          <Icono nombre="alerta" chico />
          {error}
        </p>
      )}
    </>
  );
  return { aria, pie };
}

type PropsCampo = Comun &
  Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
    /** Estilo del código de verificación (mono, grande y espaciado). */
    codigo?: boolean;
    /** Texto junto al control, en la misma línea (p. ej. la unidad: "días"). */
    sufijo?: ReactNode;
    /** En una contraseña, botón "Mostrar" para ver lo escrito. */
    mostrable?: boolean;
    ref?: Ref<HTMLInputElement>;
  };

/** Campo de texto con su etiqueta visible arriba, ayuda y error abajo. */
export function Campo({ id, etiqueta, error, ayuda, descritoPor, invalido, codigo = false, sufijo, mostrable = false, className, type, ref, ...resto }: PropsCampo) {
  const { aria, pie } = partes({ id, etiqueta, error, ayuda, descritoPor, invalido });
  const clases = ["campo__control", codigo && "campo__control--codigo", className].filter(Boolean).join(" ");
  const [visible, setVisible] = useState(false);
  const tipo = mostrable && visible ? "text" : type;
  return (
    <div className="campo">
      <label className="campo__etiqueta" htmlFor={id}>
        {etiqueta}
      </label>
      {mostrable && type === "password" ? (
        <span className="campo__con-sufijo">
          <input {...resto} type={tipo} ref={ref} id={id} className={clases} {...aria} />
          <Boton variante="texto" aria-controls={id} aria-pressed={visible} onClick={() => setVisible((v) => !v)}>
            Mostrar
          </Boton>
        </span>
      ) : sufijo === undefined ? (
        <input {...resto} type={tipo} ref={ref} id={id} className={clases} {...aria} />
      ) : (
        <span className="campo__con-sufijo">
          <input {...resto} type={tipo} ref={ref} id={id} className={clases} {...aria} />
          <span className="campo__sufijo" id={`${id}-sufijo`}>
            {sufijo}
          </span>
        </span>
      )}
      {pie}
    </div>
  );
}

type PropsArea = Comun & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id"> & { ref?: Ref<HTMLTextAreaElement> };

/** Campo de varias líneas (mismo aspecto que `Campo`). */
export function CampoArea({ id, etiqueta, error, ayuda, descritoPor, invalido, ref, ...resto }: PropsArea) {
  const { aria, pie } = partes({ id, etiqueta, error, ayuda, descritoPor, invalido });
  return (
    <div className="campo">
      <label className="campo__etiqueta" htmlFor={id}>
        {etiqueta}
      </label>
      <textarea {...resto} ref={ref} id={id} className="campo__control" {...aria} />
      {pie}
    </div>
  );
}

type PropsSeleccion = Comun &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & {
    /** Señal dentro del control, a la izquierda (p. ej. el color de la categoría elegida). */
    muestra?: ReactNode;
    /** Clase de la caja del control (la que reserva sitio a la `muestra`). */
    claseCaja?: string;
    ref?: Ref<HTMLSelectElement>;
  };

/** Lista desplegable con el aspecto de `Campo` y una flecha dibujada. */
export function CampoSeleccion({ id, etiqueta, error, ayuda, descritoPor, invalido, muestra, claseCaja, ref, children, ...resto }: PropsSeleccion) {
  const { aria, pie } = partes({ id, etiqueta, error, ayuda, descritoPor, invalido });
  return (
    <div className="campo">
      <label className="campo__etiqueta" htmlFor={id}>
        {etiqueta}
      </label>
      <span className={["campo__seleccion", claseCaja].filter(Boolean).join(" ")}>
        {muestra}
        <select {...resto} ref={ref} id={id} className="campo__control" {...aria}>
          {children}
        </select>
        <Icono nombre="abajo" chico />
      </span>
      {pie}
    </div>
  );
}
