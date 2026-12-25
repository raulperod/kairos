import { type FormEvent, useRef, useState } from "react";
import { aErrorApi } from "../api/cliente";
import { cambiarContrasena } from "../api/cuenta";
import type { Yo } from "../sesion/ProveedorSesion";
import { useErroresDeCampo } from "./useErroresDeCampo";
import { useFoco } from "./useFoco";

export type CampoContrasena = "actual" | "nueva" | "confirmar";
type Errores = Partial<Record<CampoContrasena, string>>;

const ORDEN: CampoContrasena[] = ["actual", "nueva", "confirmar"];
/** Mínimo de la API (`contrasena::LONGITUD_MINIMA`), en caracteres, no en bytes. */
export const MINIMO_CONTRASENA = 12;
const VACIOS: Record<CampoContrasena, string> = { actual: "", nueva: "", confirmar: "" };
export const TEXTO_BLOQUEO = "Hubo demasiados intentos fallidos. El bloqueo dura 15 minutos; después podrás volver a intentarlo.";

/** Lo que se puede comprobar sin preguntar a la API. */
function validar({ actual, nueva, confirmar }: Record<CampoContrasena, string>): Errores {
  const errores: Errores = {};
  if (!actual) errores.actual = "Escribe tu contraseña actual.";
  if ([...nueva].length < MINIMO_CONTRASENA) errores.nueva = `La contraseña debe tener al menos ${MINIMO_CONTRASENA} caracteres.`;
  else if (nueva === actual) errores.nueva = "La nueva contraseña debe ser distinta de la actual.";
  if (!errores.nueva && nueva !== confirmar) errores.confirmar = "Las contraseñas no coinciden.";
  return errores;
}

/**
 * Cambio de contraseña (`POST /api/yo/contrasena {actual, nueva}`), común a la pantalla del
 * cambio obligatorio y a Mi cuenta: validación local, errores por campo, 423 como aviso, foco
 * y freno del doble envío. Con éxito vacía los campos y llama a `alGuardar` con el cuerpo.
 * `campo(nombre)` da las props de cada `<Campo>`; `refs("aviso")` va en la `<Alerta>`.
 */
export function useCambioContrasena(prefijo: string, alGuardar: (yo: Yo) => void) {
  const idAviso = `${prefijo}-aviso`;
  const [valores, setValores] = useState(VACIOS);
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, deCampo, limpiar } = useErroresDeCampo<CampoContrasena>(idAviso);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const { refs, enfocar } = useFoco<CampoContrasena | "aviso">();

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const locales = validar(valores);
    mostrarErrores(locales);
    const primero = ORDEN.find((campo) => locales[campo]);
    if (primero) return enfocar(primero);

    enVuelo.current = true;
    setEnviando(true);
    try {
      // Exactamente {actual, nueva}: la confirmación solo existe en la interfaz.
      const yo = await cambiarContrasena(valores.actual, valores.nueva);
      setValores(VACIOS);
      alGuardar(yo);
    } catch (causa) {
      const error = aErrorApi(causa);
      const campo = ORDEN.find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else if (error.estado === 423) {
        mostrarAviso({ titulo: error.mensaje, texto: TEXTO_BLOQUEO, icono: "candado" });
        enfocar("aviso");
      } else if (error.estado !== 401) {
        // Un 401 ya devolvió a Entrar (la sesión caducó): no hay nada que mostrar aquí.
        mostrarAviso({ titulo: error.mensaje });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  const campo = (nombre: CampoContrasena) => ({
    id: `${prefijo}-${nombre}`,
    ref: refs(nombre),
    type: "password",
    mostrable: true,
    value: valores[nombre],
    onChange: (e: { target: { value: string } }) => {
      setValores((v) => ({ ...v, [nombre]: e.target.value }));
      alCambiar(nombre);
    },
    ...deCampo(nombre),
  });

  /** Olvida lo escrito y los errores (p. ej. al cancelar). */
  function descartar() {
    setValores(VACIOS);
    limpiar();
  }

  return { aviso, idAviso, enviando, enviar, campo, descartar, refAviso: refs("aviso") };
}
