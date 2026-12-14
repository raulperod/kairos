import { BotonCopiar } from "../../componentes/BotonCopiar";
import { Icono } from "../../componentes/Icono";

/** Un camino de menús ("Customize, luego Connectors"): cada paso en negrita y la flecha dibujada. */
function Menu({ pasos }: { pasos: string[] }) {
  return (
    <span className="conectar-ia__menu">
      {pasos.map((paso, i) => (
        <span key={paso} className="conectar-ia__menu-paso">
          {i > 0 && (
            <>
              <Icono nombre="derecha" clase="icono--linea conectar-ia__flecha" />
              <span className="solo-lector">, luego </span>
            </>
          )}
          <strong>{paso}</strong>
        </span>
      ))}
    </span>
  );
}

/**
 * "Conectar una IA", al pie de "Apps conectadas": la dirección del servidor con "Copiar dirección"
 * y los pasos plegados para Claude y para cualquier otro cliente MCP, más lo que hay que revisar al
 * aceptar. Los nombres de menú de Claude van en inglés, como los muestra su interfaz (ayuda de
 * Claude consultada el 2026-12-13); los de otros clientes no se nombran porque cambian entre ellos.
 *
 * `url` es la dirección del servidor MCP (Worker `kairos-mcp`, ver `docs/mcp/LEEME.md`), que la API
 * da en `url_mcp` de `GET /api/yo`. Es pública: la IA la necesita para pedir la autorización, que
 * siempre se acepta aquí, en Kairos.
 */
export function ConectarIa({ url, anunciar }: { url: string; anunciar(mensaje: string): void }) {
  return (
    <div className="conectar-ia" role="group" aria-labelledby="conectar-ia-titulo">
      <h3 className="cuenta__subtitulo" id="conectar-ia-titulo">
        Conectar una IA
      </h3>
      <p className="conectar-ia__texto">
        Sirve con Claude, ChatGPT, Cursor y cualquier IA que acepte servidores MCP remotos con OAuth. No le das tu contraseña: la IA te
        trae aquí y aceptas con tu código de verificación.
      </p>

      <div className="conectar-ia__direccion">
        <p className="campo__ayuda" id="conectar-ia-direccion">
          Dirección del servidor
        </p>
        <div className="conectar-ia__copiar">
          {/* Si no cabe, se parte antes de "/mcp" y no en medio de una palabra. */}
          <p className="clave conectar-ia__url" aria-labelledby="conectar-ia-direccion">
            {url.replace(/\/mcp$/, "")}
            <wbr />
            /mcp
          </p>
          <BotonCopiar texto={url} etiqueta="Copiar dirección" anunciar={anunciar} />
        </div>
      </div>

      <details className="plegable conectar-ia__cliente">
        <summary className="plegable__resumen">
          <span className="plegable__titulo">En Claude</span>
          <span className="plegable__texto">Pro, Max y Free; al final, Team y Enterprise.</span>
          <Icono nombre="abajo" clase="plegable__flecha" />
        </summary>
        <ol className="conectar-ia__pasos">
          <li>
            Abre <Menu pasos={["Customize", "Connectors"]} />.
          </li>
          <li>
            Pulsa <strong>+ Add</strong> y luego <strong>Add custom connector</strong>.
          </li>
          <li>
            Pega la dirección del servidor y pulsa <strong>Continue</strong>.
          </li>
          <li>
            En <strong>Sign-in method</strong> elige <strong>OAuth</strong>; cualquiera de los dos clientes que ofrece sirve.
          </li>
          <li>
            Pulsa <strong>Add</strong> y luego <strong>Connect</strong>. Se abre Kairos: entra si te lo pide y acepta.
          </li>
          <li>
            En un chat, pulsa <strong>+</strong> abajo a la izquierda, luego <strong>Connectors</strong>, y activa Kairos.
          </li>
        </ol>
        <p className="conectar-ia__nota">
          <strong>Team y Enterprise:</strong> quien administra la organización lo agrega en <Menu pasos={["Organization settings", "Connectors"]} /> con la misma dirección; después cada persona pulsa <strong>Connect</strong> en <Menu pasos={["Customize", "Connectors"]} />.
        </p>
      </details>

      <details className="plegable conectar-ia__cliente">
        <summary className="plegable__resumen">
          <span className="plegable__titulo">En ChatGPT, Cursor u otro cliente</span>
          <span className="plegable__texto">Los menús cambian en cada uno; busca «servidor MCP remoto» o «conector personalizado».</span>
          <Icono nombre="abajo" clase="plegable__flecha" />
        </summary>
        <ol className="conectar-ia__pasos">
          <li>
            Agrega un servidor remoto de tipo <strong>Streamable HTTP</strong> con la dirección del servidor.
          </li>
          <li>
            Elige autenticación <strong>OAuth</strong>. No hace falta registrar un cliente propio ni una llave: Kairos se presenta solo.
          </li>
          <li>El cliente abre Kairos en el navegador: entra si te lo pide y acepta.</li>
        </ol>
        <p className="conectar-ia__nota">Una IA que no sepa OAuth no puede conectarse: Kairos no da llaves de API.</p>
      </details>

      <p className="conectar-ia__texto">
        <strong>Al aceptar,</strong> revisa que la dirección de redirección sea la de tu IA; si no la reconoces, rechaza. Marca{" "}
        <strong>Solo lectura</strong> si no quieres que escriba. La solicitud vence a los 10 minutos.
      </p>
    </div>
  );
}
