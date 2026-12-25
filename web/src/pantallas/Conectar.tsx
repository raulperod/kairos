import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { aErrorApi, type ErrorApi } from "../api/cliente";
import { decidirSolicitud, type DecisionConexion, ESCRIBIR, LEER, type SolicitudConexion, verSolicitud } from "../api/conexiones";
import { Alerta } from "../componentes/Alerta";
import { Boton } from "../componentes/Boton";
import { Campo } from "../componentes/Campo";
import { Cargando, Fallo } from "../componentes/EstadoVista";
import { Icono } from "../componentes/Icono";
import { MarcoAcceso } from "../componentes/MarcoAcceso";
import { Nota } from "../componentes/Nota";
import { TEXTO_BLOQUEO } from "../componentes/useCambioContrasena";
import { useErroresDeCampo } from "../componentes/useErroresDeCampo";
import { useFoco } from "../componentes/useFoco";
import { irA } from "../navegador";
import { useSesion } from "../sesion/ProveedorSesion";

export const VENCIDA = "Esta solicitud venció; vuelve a conectar desde tu IA";
const ID_AVISO = "conectar-aviso";

/**
 * Cada permiso que existe, en lenguaje claro y en este orden. Leer incluye las cifras de
 * cumplimiento del equipo (`cumplimiento_del_equipo`, solo para jefes y la administración).
 */
const PERMISOS: [string, string][] = [
  [LEER, "Ver tus actividades y las cifras de cumplimiento de tu equipo (si eres jefe) o de cualquier equipo (si eres administrador)"],
  [ESCRIBIR, "Crear, editar, completar, reabrir, posponer, omitir y comentar tus actividades"],
];

/** `true` si `texto` es una URL absoluta `http:` o `https:`. */
function esDireccionWeb(texto: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(texto).protocol);
  } catch {
    return false;
  }
}

type Carga = { estado: "cargando" } | { estado: "vencida" } | { estado: "error"; error: ErrorApi } | { estado: "lista"; solicitud: SolicitudConexion };

/**
 * Consentimiento de una app de IA (`/conectar?solicitud=<id>`; llega por la redirección de
 * `kairos-mcp`). Va sin la navegación de la aplicación, en la hoja de las pantallas de acceso: es
 * una decisión que se toma y se deja. Dice qué app es, a qué dirección exacta regresa (completa,
 * sin acortar: una dirección engañosa debe poder verse) y qué podrá hacer; "Solo lectura" niega la
 * escritura si la pidió. Aceptar exige el código de verificación; Rechazar no. Las dos decisiones
 * terminan con una navegación completa a `redirigir_a`, fuera de Kairos.
 */
export function Conectar() {
  const { yo, salir } = useSesion();
  const [saliendo, setSaliendo] = useState(false);
  const [parametros] = useSearchParams();
  const id = parametros.get("solicitud") ?? "";
  const [carga, setCarga] = useState<Carga>(id ? { estado: "cargando" } : { estado: "vencida" });
  const [intento, setIntento] = useState(0);
  const [soloLectura, setSoloLectura] = useState(false);
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState<DecisionConexion["decision"] | null>(null);
  const enVuelo = useRef(false);
  const { aviso, mostrarErrores, mostrarAviso, alCambiar, limpiar, deCampo } = useErroresDeCampo<"codigo">(ID_AVISO);
  const { refs, enfocar } = useFoco<"codigo" | "aviso">();

  useEffect(() => {
    if (!id) return;
    let vigente = true;
    verSolicitud(id).then(
      (solicitud) => vigente && setCarga({ estado: "lista", solicitud }),
      (causa) => {
        if (!vigente) return;
        const fallo = aErrorApi(causa);
        setCarga(fallo.estado === 404 ? { estado: "vencida" } : { estado: "error", error: fallo });
      },
    );
    return () => {
      vigente = false;
    };
  }, [id, intento]);

  if (!yo) return null;

  async function decidir(decision: DecisionConexion) {
    if (enVuelo.current) return;
    enVuelo.current = true;
    setEnviando(decision.decision);
    limpiar();
    try {
      const { redirigir_a } = await decidirSolicitud(id, decision);
      // Solo una dirección web: nunca `javascript:` ni `data:` (cae en el aviso genérico).
      if (!esDireccionWeb(redirigir_a)) throw new Error("redirigir_a no es http: ni https:");
      // Se queda ocupado: el navegador ya se va.
      irA(redirigir_a);
      return;
    } catch (causa) {
      const fallo = aErrorApi(causa);
      if (fallo.estado === 404) setCarga({ estado: "vencida" });
      else if (fallo.estado === 422 && fallo.campo === "codigo") {
        mostrarErrores({ codigo: fallo.mensaje });
        enfocar("codigo");
      } else if (fallo.estado !== 401) {
        mostrarAviso(fallo.estado === 423 ? { titulo: fallo.mensaje, texto: TEXTO_BLOQUEO, icono: "candado" } : { titulo: fallo.mensaje });
        enfocar("aviso");
      }
    }
    enVuelo.current = false;
    setEnviando(null);
  }

  function aceptar(evento: FormEvent) {
    evento.preventDefault();
    if (!yo?.totp_activo) return;
    if (!codigo.trim()) {
      mostrarErrores({ codigo: "Escribe el código" });
      return enfocar("codigo");
    }
    const conEscritura = carga.estado === "lista" && carga.solicitud.scopes_pedidos.includes(ESCRIBIR);
    void decidir({ decision: "aceptar", solo_lectura: conEscritura && soloLectura, codigo: codigo.trim() });
  }

  if (carga.estado === "cargando") {
    return (
      <MarcoAcceso titulo="Conectar una app">
        <div className="acceso__tarjeta">
          <Cargando texto="Cargando la solicitud…" />
        </div>
      </MarcoAcceso>
    );
  }

  if (carga.estado === "vencida") {
    return (
      <MarcoAcceso titulo="Conectar una app">
        <div className="acceso__tarjeta">
          <p className="conectar__vencida" role="status">
            <Icono nombre="reloj" />
            <span>{VENCIDA}</span>
          </p>
          <div className="acceso__pie">
            <Link className="boton boton--texto" to="/">
              Ir a Hoy
            </Link>
          </div>
        </div>
      </MarcoAcceso>
    );
  }

  if (carga.estado === "error") {
    return (
      <MarcoAcceso titulo="Conectar una app">
        <div className="acceso__tarjeta">
          <Fallo
            plano
            titulo="No se pudo cargar la solicitud."
            error={carga.error}
            alReintentar={() => {
              setCarga({ estado: "cargando" });
              setIntento((n) => n + 1);
            }}
          />
        </div>
      </MarcoAcceso>
    );
  }

  const { solicitud } = carga;
  const pideEscritura = solicitud.scopes_pedidos.includes(ESCRIBIR);
  const permisos = PERMISOS.filter(([scope]) => solicitud.scopes_pedidos.includes(scope));
  const ocupado = enviando !== null;

  return (
    <MarcoAcceso titulo="Conectar una app">
      <form className="acceso__tarjeta conectar" noValidate aria-labelledby="conectar-quien" onSubmit={aceptar}>
        {aviso && <Alerta id={ID_AVISO} ref={refs("aviso")} titulo={aviso.titulo} texto={aviso.texto} icono={aviso.icono} />}
        <p className="conectar__quien" id="conectar-quien">
          <strong className="conectar__app">{solicitud.cliente_nombre}</strong> quiere conectarse a tu cuenta de Kairos.
        </p>
        {/* En un equipo compartido: de quién es la cuenta que se va a autorizar. */}
        <div className="conectar__cuenta">
          <p className="acceso__cuenta">{yo.correo}</p>
          <Boton
            variante="texto"
            ocupado={saliendo}
            disabled={ocupado}
            onClick={() => {
              setSaliendo(true);
              void salir();
            }}
          >
            No soy yo: cerrar sesión
          </Boton>
        </div>

        <dl className="conectar__dato">
          <dt className="conectar__etiqueta">Al terminar te regresa a</dt>
          <dd className="conectar__url">{solicitud.redirect_uri}</dd>
        </dl>

        <div className="conectar__dato">
          <p className="conectar__etiqueta" id="conectar-permisos">
            Podrá
          </p>
          <ul className="conectar__permisos" aria-labelledby="conectar-permisos">
            {permisos.map(([scope, texto]) => {
              const negado = scope === ESCRIBIR && soloLectura;
              return (
                <li key={scope} className={negado ? "conectar__permiso conectar__permiso--negado" : "conectar__permiso"}>
                  <Icono nombre={negado ? "anular" : "check"} />
                  {negado ? (
                    <span>
                      <s>{texto}</s> <span className="conectar__negado">No se concederá</span>
                    </span>
                  ) : (
                    <span>{texto}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {pideEscritura && (
          <div className="opcion">
            <span className="casilla casilla--opcion">
              <input
                id="conectar-solo-lectura"
                className="casilla__control"
                type="checkbox"
                checked={soloLectura}
                disabled={ocupado}
                aria-describedby="conectar-solo-lectura-ayuda"
                onChange={(e) => setSoloLectura(e.target.checked)}
              />
              <span className="casilla__caja">
                <Icono nombre="check" />
              </span>
            </span>
            <div className="opcion__texto">
              <label htmlFor="conectar-solo-lectura">Solo lectura</label>
              <p className="campo__ayuda" id="conectar-solo-lectura-ayuda">
                Podrá ver tus actividades, pero no cambiarlas.
              </p>
            </div>
          </div>
        )}

        {yo.totp_activo ? (
          <Campo
            id="conectar-codigo"
            ref={refs("codigo")}
            etiqueta="Código de verificación"
            codigo
            className="campo__control--corto-codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            ayuda="El de 6 dígitos de tu aplicación de autenticación. Solo se pide para aceptar."
            value={codigo}
            disabled={ocupado}
            onChange={(e) => {
              setCodigo(e.target.value);
              alCambiar("codigo");
            }}
            {...deCampo("codigo")}
          />
        ) : (
          <Nota icono="candado">
            Para conectar una app necesitas la verificación en dos pasos. Actívala en <Link to="/cuenta">Mi cuenta</Link> y vuelve a conectar desde tu IA.
          </Nota>
        )}

        <p className="acceso__texto">Puedes quitarle el acceso cuando quieras desde Mi cuenta, en «Apps conectadas».</p>

        <div className="conectar__acciones">
          <Boton variante="secundario" ocupado={enviando === "rechazar"} disabled={ocupado} onClick={() => void decidir({ decision: "rechazar" })}>
            Rechazar
          </Boton>
          <Boton type="submit" ocupado={enviando === "aceptar"} disabled={ocupado || !yo.totp_activo}>
            Aceptar
          </Boton>
        </div>
      </form>
    </MarcoAcceso>
  );
}
