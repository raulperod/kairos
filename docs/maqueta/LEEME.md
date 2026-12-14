# Maqueta de la dirección visual

Maqueta estática (HTML y CSS, sin lógica de aplicación) para que Raul apruebe tipografía,
paleta, densidad y componentes antes de construir la interfaz en React (Tarea 20).

## Cómo abrirla

Doble clic en `index.html`. No necesita servidor ni compilación. La barra oscura de arriba
es de la maqueta, no del diseño: cambia tema (claro u oscuro), vista (celular a 390 px o
escritorio a ancho completo) y fuentes (Atkinson o las del sistema, para ver cómo se ve sin
red). Las casillas de la pantalla "Hoy" se pueden marcar y desmarcar.

También acepta parámetros en la dirección, por ejemplo
`index.html#tema=oscuro&vista=escritorio&solo=hoy` (`solo` = `acceso`, `hoy`, `estados`
o `componentes`). En `capturas/` hay una imagen por pantalla y modo.

Archivos:

- `tokens.css`: solo variables CSS. Se copia tal cual a la aplicación.
- `maqueta.css`: componentes, usando solo esas variables. Las clases `.mq-*` son de la maqueta.
- `index.html`: las dos pantallas con todos sus estados.

## La dirección: "charola de kárdex"

"Hoy" se lee como el tarjetero de control de una oficina. Cada actividad es la orilla
visible de una tarjeta: casilla, un margen con la hora tecleada (o "desde 2 nov · 8 días"
si viene atrasada) y el título. La categoría va como una señal de color montada en el canto
de la tarjeta. Las atrasadas tienen su propio separador con pestaña y un tinte ámbar, sin
rojo. Lo terminado recibe un sello azul "HECHA 08:41" y no cambia de lugar.

- **Tipografía.** Atkinson Hyperlegible Next para todo el texto y Atkinson Hyperlegible
  Mono para horas, fechas, sellos y el código de 6 dígitos. La diseñó el Braille Institute
  para distinguir de un vistazo letras y números que se confunden (1, l, I; 0, O), que es
  justo lo que pide leer horas y códigos en el celular, de pie. Paquetes:
  `@fontsource-variable/atkinson-hyperlegible-next` y
  `@fontsource-variable/atkinson-hyperlegible-mono`. Sin red se usan Segoe UI y
  Cascadia Mono/Consolas, y la maqueta se ve bien así (pruébalo con "Del sistema").
- **Paleta.** Cartulina verde grisácea fría y una sola tinta de acción, verde petróleo, como
  la de un formulario impreso. Cada color de estado tiene un solo significado: ámbar =
  atrasada, azul sello = hecha, rojo = error. La prioridad no usa color: 3, 2 o 1 barras más
  la palabra.
- **Densidad.** Media: filas de unos 70 px con área táctil de 44 px, para que quepan las
  atrasadas y lo siguiente en la primera pantalla del celular, sin apretar los dedos.

## Accesibilidad comprobada

- Contraste AA en texto normal en ambos temas, calculado con la fórmula WCAG sobre los
  valores de `tokens.css` (57 pares por tema, sin fallos). Los principales:

  | Par | Claro | Oscuro |
  |---|---|---|
  | `--tinta` sobre `--charola` | 14.10 | 15.36 |
  | `--tinta-2` sobre `--tarjeta` | 8.70 | 9.62 |
  | `--tinta-3` sobre `--charola` | 5.84 | 7.37 |
  | `--tinta-3` sobre `--aviso-tinte` | 5.79 | 6.16 |
  | `--tinta-apagada` (deshabilitado) sobre `--campo` | 4.90 | 5.14 |
  | `--impresa` sobre `--tarjeta` | 7.47 | 8.22 |
  | `--sobre-impresa` sobre `--impresa` (botón) | 7.47 | 8.37 |
  | `--exito` (sello) sobre `--tarjeta` | 9.33 | 8.40 |
  | `--aviso` sobre `--aviso-tinte` | 5.99 | 8.17 |
  | `--peligro` sobre `--peligro-tinte` | 6.04 | 6.56 |
  | Borde de campo sobre `--campo` (no texto, mínimo 3) | 3.31 | 3.48 |
  | Señales de categoría sobre `--tarjeta` (no texto, mínimo 3) | 3.80 a 5.40 | 5.92 a 7.60 |

- Foco visible de 2 px en todo lo interactivo; áreas táctiles de 44 px o más (medido en el
  navegador); nada se comunica solo con color; con `prefers-reduced-motion` no hay giro ni
  pulso; sin desbordamiento horizontal a 360 px.

## Decisiones para Raul

1. **Dirección general.** ¿Apruebas la "charola de kárdex"? Alternativa razonable: una
   bitácora con sello fechador (lista continua tipo libreta, sin separadores con pestaña),
   más familiar y algo más plana. Recomiendo el kárdex: separa mejor lo atrasado de lo del día.
2. **Tema por defecto.** La maqueta sigue al sistema (claro u oscuro según el teléfono o la
   computadora) y el interruptor lo fija. Alternativa: claro siempre, salvo que se elija
   oscuro. Recomiendo seguir al sistema.
3. **Corte de títulos largos.** En la fila se ven hasta 3 líneas y después "…"; el título
   completo irá en el detalle. Alternativa: mostrar siempre el título completo. Recomiendo
   el corte a 3 líneas para que la lista se lea de un vistazo.

Nombre de marca, logotipo y colores institucionales: no hay ninguno definido; la maqueta
usa "Gestor de actividades" con un icono neutro. Si la oficina tiene una identidad que
deba respetarse, hay que indicarlo.
