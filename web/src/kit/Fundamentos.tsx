import { useEffect, useState, useSyncExternalStore } from "react";
import { Boton } from "../componentes/Boton";
import { Giro } from "../componentes/Giro";
import { suscribirTema, temaActual } from "../tema";
import { Estado, Pieza, Seccion } from "./Pieza";

/** Nombre del token y para qué se usa (DESIGN.md, "Colors"). */
const COLORES: [string, [string, string][]][] = [
  [
    "Superficies",
    [
      ["charola", "Fondo de la página."],
      ["tarjeta", "Superficie: charolas, hojas, filas."],
      ["tarjeta-alzada", "Lo que flota: cuadros, menús."],
      ["campo", "Entradas, hundidas."],
      ["campo-borde", "Borde de campos y del botón secundario (3:1)."],
    ],
  ],
  [
    "Tinta y reglas",
    [
      ["tinta", "Texto principal."],
      ["tinta-2", "Texto secundario."],
      ["tinta-3", "Metadatos y ayudas."],
      ["tinta-apagada", "Solo deshabilitado; nunca texto legible."],
      ["regla-suave", "Divisiones ligeras."],
      ["regla", "Divisiones y marcos."],
      ["regla-fuerte", "Marco que debe notarse."],
    ],
  ],
  [
    "Tinta impresa (acción)",
    [
      ["impresa", "Botones, enlaces, foco y lugar actual."],
      ["impresa-fuerte", "Al pasar el cursor."],
      ["impresa-tinte", "Lo elegido y la nota informativa."],
      ["sobre-impresa", "Texto sobre la tinta impresa."],
      ["foco", "El anillo del teclado."],
    ],
  ],
  [
    "Semánticos: un solo significado cada uno",
    [
      ["exito", "Solo «hecha»: el sello y la casilla marcada."],
      ["exito-tinte", "Fondo de lo hecho."],
      ["aviso", "Solo «atrasada» (lo que Hoy todavía pide). Nunca «sin resolver»."],
      ["aviso-senal", "Borde de la casilla atrasada."],
      ["aviso-tinte", "Fondo del separador de atrasadas."],
      ["peligro", "Solo errores. Ningún botón destructivo va en rojo."],
      ["peligro-tinte", "Fondo de una alerta."],
    ],
  ],
  ["Categorías (marcas, no texto)", ["azul", "verde", "ocre", "ladrillo", "ciruela", "petroleo", "rosa", "grafito"].map((c) => [`cat-${c}`, "Jinete y señal de la categoría."])],
];

const TIPOS: [string, string, string][] = [
  ["t-resumen-amplio", "peso-normal", "Frase-resumen en escritorio"],
  ["t-codigo", "peso-normal", "Código de verificación"],
  ["t-resumen", "peso-normal", "Frase-resumen en celular"],
  ["t-encabezado", "peso-fuerte", "Título de pantalla y de sección"],
  ["t-fila", "peso-medio", "Título de actividad"],
  ["t-cuerpo", "peso-normal", "Texto y campos"],
  ["t-pestana", "peso-fuerte", "Pestañas de separadores y subtítulos de un detalle"],
  ["t-dato", "peso-normal", "Metadatos y ayudas"],
  ["t-registro", "peso-normal", "Horas, fechas y sellos (en mono)"],
];

const ESPACIOS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `e-${n}`);
const RADIOS = ["radio-s", "radio-m", "radio-l", "radio-pleno"];

const MOVIMIENTO: [string, string][] = [
  ["d-rapida", "Respuesta al pulsar y piezas chicas."],
  ["d-media", "Entradas: cuadro, sello, pestaña del interruptor."],
  ["d-salida", "Lo que se cierra o se apaga: más rápido que la entrada."],
  ["retraso-sello", "El sello cae cuando la casilla ya se está llenando."],
  ["d-color", "Cambios de color (se quedan con movimiento reducido)."],
  ["d-fundido", "Fundidos (se quedan con movimiento reducido)."],
  ["espera-lenta", "Antes de enseñar «guardando» o un esqueleto."],
];

/** El valor vigente de cada token (cambia con el tema y con el movimiento reducido). */
function useTokens(): (nombre: string) => string {
  const tema = useSyncExternalStore(suscribirTema, temaActual);
  const [valores, setValores] = useState<CSSStyleDeclaration | null>(null);
  // Tras pintar: para entonces `data-theme` ya es el del tema.
  useEffect(() => setValores(getComputedStyle(document.documentElement)), [tema]);
  return (nombre) => valores?.getPropertyValue(`--${nombre}`).trim() ?? "";
}

export function Fundamentos() {
  const valor = useTokens();
  const [movido, setMovido] = useState(false);
  return (
    <Seccion id="fundamentos" titulo="Fundamentos">
      {COLORES.map(([grupo, colores]) => (
        <Pieza key={grupo} nombre={grupo} cuando="Siempre por su token de estilos/tokens.css; nada de colores literales.">
          <ul className="kit-colores">
            {colores.map(([token, uso]) => (
              <li key={token} className="kit-color">
                <span className="kit-muestra" style={{ background: `var(--${token})` }} />
                <span>
                  <code className="kit-codigo">--{token}</code> <span className="kit-rotulo">{valor(token)}</span>
                  <br />
                  {uso}
                </span>
              </li>
            ))}
          </ul>
        </Pieza>
      ))}

      <Pieza nombre="Escala tipográfica" cuando="Texto en Atkinson Hyperlegible Next; mono solo para lo que en papel se teclearía o sellaría.">
        <ul className="kit-lista">
          {TIPOS.map(([token, peso, uso]) => (
            <li key={token} style={{ fontSize: `var(--${token})`, fontWeight: `var(--${peso})`, fontFamily: token === "t-registro" || token === "t-codigo" ? "var(--fuente-registro)" : undefined }}>
              {uso} <code className="kit-codigo">--{token}</code> <span className="kit-rotulo">{valor(token)}</span>
            </li>
          ))}
        </ul>
      </Pieza>

      <Pieza nombre="Espaciado" cuando="Márgenes, rellenos y huecos: múltiplos de 4 px, con más aire arriba de cada separador que dentro.">
        <ul className="kit-lista">
          {ESPACIOS.map((token) => (
            <li key={token} className="kit-espacio">
              <code className="kit-codigo">--{token}</code>
              <span className="kit-barra" style={{ width: `var(--${token})` }} />
              <span className="kit-rotulo">{valor(token)}</span>
            </li>
          ))}
        </ul>
      </Pieza>

      <Pieza nombre="Radios" cuando="Esquinas de tarjeta de kárdex: s en etiquetas y sellos, m en botones y campos, l en hojas y cuadros.">
        {RADIOS.map((token) => (
          <Estado key={token} rotulo={`--${token} ${valor(token)}`}>
            <span className="kit-radio" style={{ borderRadius: `var(--${token})` }} />
          </Estado>
        ))}
      </Pieza>

      <Pieza nombre="Movimiento" cuando="Toda duración y curva sale de estos tokens. Con movimiento reducido nada se desplaza; quedan fundidos y color.">
        <Estado rotulo="Mueve las muestras" ancho>
          <Boton variante="secundario" aria-pressed={movido} onClick={() => setMovido((m) => !m)}>
            Probar
          </Boton>
        </Estado>
        <ul className="kit-lista kit-estado--ancho">
          {MOVIMIENTO.map(([token, uso]) => (
            <li key={token} className="kit-movimiento">
              <code className="kit-codigo">--{token}</code> <span className="kit-rotulo">{valor(token)}</span> {uso}
              <span className="kit-riel">
                <span
                  className={movido ? "kit-ficha kit-ficha--movida" : "kit-ficha"}
                  style={
                    token.startsWith("d-")
                      ? { transitionDuration: `var(--${token})` }
                      : { transitionDuration: "var(--d-media)", transitionDelay: `var(--${token})` }
                  }
                />
              </span>
            </li>
          ))}
        </ul>
        <Estado rotulo={`--curva-salida ${valor("curva-salida")} (lo que entra o responde)`} ancho>
          <span className="kit-riel">
            <span className={movido ? "kit-ficha kit-ficha--movida kit-ficha--lenta" : "kit-ficha kit-ficha--lenta"} />
          </span>
        </Estado>
        <Estado rotulo={`--curva-mover ${valor("curva-mover")} (lo que ya está en pantalla y se mueve)`} ancho>
          <span className="kit-riel">
            <span className={movido ? "kit-ficha kit-ficha--movida kit-ficha--lenta kit-ficha--mover" : "kit-ficha kit-ficha--lenta kit-ficha--mover"} />
          </span>
        </Estado>
        <Estado rotulo={`--d-pulso ${valor("d-pulso")}`}>
          <span className="esqueleto__barra esqueleto__barra--titulo kit-pulso" />
        </Estado>
        <Estado rotulo={`--d-giro ${valor("d-giro")}`}>
          <Giro />
        </Estado>
      </Pieza>

      <Pieza nombre="Foco visible" cuando="Anillo de 2 px por fuera, separado 2 px. Lo elegido es un marco por dentro sobre el tinte: se distinguen por forma, no por color.">
        <Estado rotulo="Foco (usa Tab)">
          <Boton variante="secundario" className="kit-foco">
            Con foco
          </Boton>
        </Estado>
        <Estado rotulo="Elegido">
          <span className="kit-elegido">Elegido</span>
        </Estado>
      </Pieza>

      <Pieza nombre="Tamaño táctil" cuando="Todo control mide al menos --tactil de alto (y de ancho si es solo un icono).">
        <Estado rotulo={`--tactil ${valor("tactil")} = 44 px`}>
          <span className="kit-tactil" />
        </Estado>
      </Pieza>
    </Seccion>
  );
}
