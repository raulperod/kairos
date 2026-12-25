import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { fechaDeHoy } from "../../api/actividades";
import { aErrorApi } from "../../api/cliente";
import { bajarRespaldo, type UltimoRespaldo, verRespaldo } from "../../api/respaldo";
import { resumenRespaldo } from "../../cifras";
import { Alerta } from "../../componentes/Alerta";
import { Boton } from "../../componentes/Boton";
import { Campo } from "../../componentes/Campo";
import { motivoDelFallo } from "../../componentes/EstadoVista";
import { Icono } from "../../componentes/Icono";
import { Nota } from "../../componentes/Nota";
import { TEXTO_BLOQUEO } from "../../componentes/useCambioContrasena";
import { useErroresDeCampo } from "../../componentes/useErroresDeCampo";
import { useFoco } from "../../componentes/useFoco";
import { fechaSinAnio } from "../../fechas";
import { guardarArchivo } from "../../navegador";
import { useSesion } from "../../sesion/ProveedorSesion";

/** El ancla de la sección (`/administracion#respaldo`, el enlace del recordatorio de Hoy). */
export const ANCLA_RESPALDO = "respaldo";

const ID_AVISO = "respaldo-aviso";

type CampoRespaldo = "contrasena" | "codigo_totp";
/** La última descarga: aún sin saber, ninguna o la que dijo la API; `fallo` si no se pudo consultar. */
type Ultimo = { estado: "cargando" } | { estado: "fallo" } | { estado: "listo"; ultimo: UltimoRespaldo | null };

/**
 * Administración > Respaldo (solo el administrador): para qué sirve, la última descarga y el
 * formulario que pide otra vez la contraseña (y el código, con la verificación en dos pasos
 * activa) para bajar el archivo `.sql`. Al terminar, la contraseña y el código se borran; el aviso
 * de «Listo» se quita en cuanto se vuelve a escribir en ellos. Al llegar con `#respaldo`, cuando
 * las secciones de arriba terminan de cargar, la página baja hasta aquí y el foco va al título.
 */
export function SeccionRespaldo({ arribaListo = true }: { /** Lo de arriba ya no cambia de alto. */ arribaListo?: boolean }) {
  const { yo } = useSesion();
  const { hash } = useLocation();
  const titulo = useRef<HTMLHeadingElement>(null);
  const [ultimo, setUltimo] = useState<Ultimo>({ estado: "cargando" });
  const [contrasena, setContrasena] = useState("");
  const [codigo, setCodigo] = useState("");
  const [listo, setListo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enVuelo = useRef(false);
  const errores = useErroresDeCampo<CampoRespaldo>(ID_AVISO);
  const { refs, enfocar } = useFoco<CampoRespaldo | "aviso">();
  const conCodigo = yo?.totp_activo ?? false;

  useEffect(() => {
    if (hash !== `#${ANCLA_RESPALDO}` || !arribaListo) return;
    titulo.current?.scrollIntoView?.({ block: "start" });
    titulo.current?.focus({ preventScroll: true });
  }, [hash, arribaListo]);

  useEffect(() => {
    let vigente = true;
    verRespaldo().then(
      ({ ultimo }) => vigente && setUltimo({ estado: "listo", ultimo }),
      (causa) => vigente && aErrorApi(causa).estado !== 401 && setUltimo({ estado: "fallo" }),
    );
    return () => {
      vigente = false;
    };
  }, []);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enVuelo.current) return;
    const faltan: Partial<Record<CampoRespaldo, string>> = {};
    if (!contrasena) faltan.contrasena = "Escribe tu contraseña";
    else if (conCodigo && !codigo.trim()) faltan.codigo_totp = "Escribe el código";
    const primero = Object.keys(faltan)[0] as CampoRespaldo | undefined;
    if (primero) {
      errores.mostrarErrores(faltan);
      enfocar(primero);
      return;
    }
    enVuelo.current = true;
    setEnviando(true);
    setListo(null);
    try {
      const { blob, nombre, bytes, filas } = await bajarRespaldo(contrasena, conCodigo ? codigo.trim() : undefined);
      guardarArchivo(blob, nombre);
      // Nada de la contraseña ni del código se queda en el formulario.
      setContrasena("");
      setCodigo("");
      errores.limpiar();
      const mensaje = `Listo: ${resumenRespaldo(bytes, filas)}`;
      setListo(mensaje);
      if (yo) setUltimo({ estado: "listo", ultimo: { fecha: fechaDeHoy(), por_nombre: yo.nombre } });
    } catch (causa) {
      const error = aErrorApi(causa);
      if (error.estado === 401) return;
      // Solo los campos a la vista: si la sesión creía apagada la verificación y la API pide el
      // código, el mensaje va al aviso (junto a un campo que no está no se vería).
      const aLaVista: CampoRespaldo[] = conCodigo ? ["contrasena", "codigo_totp"] : ["contrasena"];
      const campo = aLaVista.find((c) => c === error.campo);
      if (error.estado === 422 && campo) {
        errores.mostrarErrores({ [campo]: error.mensaje });
        enfocar(campo);
      } else {
        if (error.estado === 423) setContrasena("");
        errores.mostrarAviso(error.estado === 423 ? { titulo: error.mensaje, texto: TEXTO_BLOQUEO, icono: "candado" } : { titulo: motivoDelFallo(error) });
        enfocar("aviso");
      }
    } finally {
      enVuelo.current = false;
      setEnviando(false);
    }
  }

  return (
    <section className="formulario__grupo admin__seccion" id={ANCLA_RESPALDO} aria-labelledby="admin-respaldo">
      <h2 className="seccion__titulo" id="admin-respaldo" ref={titulo} tabIndex={-1}>
        Respaldo
      </h2>
      <p className="cuenta__explicacion">Una copia completa de la base para guardarla fuera de Cloudflare o llevarla a otra plataforma.</p>
      <Nota icono="candado">Trae los pendientes y los datos de acceso de todas las cuentas. Guárdalo como guardarías una contraseña y no lo compartas.</Nota>
      <p className="cuenta__explicacion">{textoUltimo(ultimo)}</p>

      <form className="cuenta__formulario" noValidate aria-label="Descargar respaldo" onSubmit={enviar}>
        {errores.aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={errores.aviso.titulo} texto={errores.aviso.texto} icono={errores.aviso.icono} />}
        <Campo
          id="respaldo-contrasena"
          ref={refs("contrasena")}
          etiqueta="Tu contraseña"
          type="password"
          autoComplete="current-password"
          value={contrasena}
          onChange={(e) => {
            setContrasena(e.target.value);
            setListo(null);
            errores.alCambiar("contrasena");
          }}
          {...errores.deCampo("contrasena")}
        />
        {conCodigo && (
          <Campo
            id="respaldo-codigo"
            ref={refs("codigo_totp")}
            etiqueta="Código de verificación"
            ayuda="El de 6 dígitos de tu aplicación de autenticación."
            codigo
            className="campo__control--corto-codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            value={codigo}
            onChange={(e) => {
              setCodigo(e.target.value);
              setListo(null);
              errores.alCambiar("codigo_totp");
            }}
            {...errores.deCampo("codigo_totp")}
          />
        )}
        <div className="cuenta__acciones">
          <Boton type="submit" ocupado={enviando}>
            {!enviando && <Icono nombre="bajar" />}
            {enviando ? "Descargando…" : "Descargar respaldo"}
          </Boton>
        </div>
        <div role="status">{listo && <Nota icono="check">{listo}</Nota>}</div>
      </form>
    </section>
  );
}

/** "Último respaldo: 2 dic, por Raúl"; si no es de este año, con el año. */
function textoUltimo(ultimo: Ultimo): string {
  if (ultimo.estado === "cargando") return "Consultando el último respaldo…";
  if (ultimo.estado === "fallo") return "No se pudo consultar el último respaldo.";
  if (!ultimo.ultimo) return "Todavía no se ha bajado ningún respaldo.";
  const { fecha, por_nombre } = ultimo.ultimo;
  const dia = fecha.slice(0, 4) === fechaDeHoy().slice(0, 4) ? fechaSinAnio(fecha) : `${fechaSinAnio(fecha)} ${fecha.slice(0, 4)}`;
  return `Último respaldo: ${dia}, por ${por_nombre}`;
}
