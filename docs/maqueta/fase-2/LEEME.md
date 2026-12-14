# Maqueta de la fase 2 (Kairos 1.1)

Maqueta estática (HTML y CSS) de las pantallas nuevas de la fase 2, para que Raul la
apruebe antes de construir nada en React (Tarea 13). No rediseña: extiende la dirección
aprobada en la fase 1, "la charola de kárdex" (`DESIGN.md`).

## Cómo abrirla

Doble clic en `index.html`; no necesita servidor. La barra oscura de arriba es de la
maqueta: tema (claro u oscuro), vista (celular a 390 px o escritorio a todo lo ancho),
fuentes (Atkinson o las del sistema, para verla sin red) y un salto a cada sección. Los
menús "⋯", las subtareas ("2 de 4"), las casillas y los días del Mes responden.

Acepta parámetros: `index.html#solo=mes&vista=escritorio&tema=oscuro`. `solo` = `hoy`,
`equipo`, `cuadros`, `formulario`, `detalle`, `dia`, `semana`, `mes`, `categorias` o
`piezas`. Con `&captura` se quita la barra de la maqueta y el marco ocupa todo el ancho
(así se hicieron las capturas).

Archivos:

- `maqueta.css`: importa `../tokens.css` y `../maqueta.css` (lo aprobado en la fase 1) y
  agrega solo lo nuevo. Lo marcado "producción" se copió de `web/src/estilos/` (diálogo,
  etiqueta, hoja del formulario, lista) para que se vea igual que la aplicación.
- `index.html`: diez secciones, con datos de ejemplo neutros (Equipo Administración y
  Equipo Sistemas; hoy es martes 17 de noviembre de 2026).
- `capturas/`: cada sección a 375 px y 1280 px, en claro y oscuro (40 imágenes).

### Tokens nuevos

Dos medidas, agregadas a `docs/maqueta/tokens.css` y a `web/src/estilos/tokens.css` (que
siguen idénticos; también cambió el comentario de cabecera a "Kairos"):

- `--ancho-calendario: 76rem`. Semana y Mes necesitan siete columnas legibles; con la
  columna de lectura (46 rem) cada día mediría 105 px y los títulos se cortarían a dos o
  tres palabras. Con 76 rem miden unos 170 px.
- `--hora-alto: 5.5rem`. El alto de una hora en la agenda del Día. Lo usan el riel de
  horas y los bloques (posición y alto), y con este valor media hora mide exactamente
  44 px, el mínimo táctil.

Ningún color nuevo.

## Qué muestra cada sección

| Sección | Qué se ve |
|---|---|
| A · Hoy ampliada | Un jefe (Andrés Valdez) viendo lo suyo: jinete con nombre de categoría, subtareas desplegadas, asignada por otra persona, pospuesta, omitida, sin categoría y el menú de acciones abierto. Arriba, el selector de alcance. |
| B · Hoy de todo el equipo | La jefa Laura Méndez con "Todo el equipo": nombre del responsable en cada fila, filas de solo lectura de su gente y las suyas con casilla. |
| C · Cuadros | Posponer (con motivo), Omitir (sin motivo: botón deshabilitado), Eliminar sin historial y Eliminar con historial visto por la administradora. |
| D · Formulario | Nueva actividad asignada a otra persona (Responsable, Categoría, Prioridad, Subtareas) y la pregunta de Editar ("Toda la actividad" o "Desde una fecha en adelante") con el error de fecha ya resuelta. |
| E · Detalle | Datos, la tarjeta de hoy con subtareas y acciones, descripción, próximas fechas, historial, pausas, Editar y Eliminar. |
| F · Día | Agenda por horas con traslape, hora actual y bloque "Sin hora". |
| G · Semana | Siete columnas en escritorio; lista por día en celular. |
| H · Mes | Cuadrícula con contadores, hoy, día elegido, meses vecinos, leyenda y la lista del día. |
| I · Categorías | Lista de un equipo con una en edición (error de nombre repetido) y la confirmación para eliminar. |
| J · Piezas | Barra de un miembro y de la administración, las marcas de estado lado a lado, una pausa vigente con "Reanudar" y los estados vacío y de error del calendario. |

## Las seis decisiones

### 1. Pospuesta, omitida y solo lectura

Ninguna toma color: el ámbar sigue siendo solo "atrasada", el azul solo "hecha" y el rojo
solo error. Se resuelven con lo que haría alguien sobre la tarjeta de kárdex:

- **Pospuesta = corrección tecleada.** En el margen, la fecha original tachada debajo de la
  hora nueva; bajo el título, una anotación con icono de calendario y flecha: "**Pospuesta**
  desde jue 12 nov" y el motivo. Si la nueva fecha también pasa, la fila va a Atrasadas
  (ámbar, por estar atrasada) y conserva la anotación.
- **Omitida = tarjeta anulada.** Título tachado en tinta clara, sello "OMITIDA" con borde
  punteado (el de "hecha" es sólido y azul: misma familia, otra forma), casilla anulada
  (caja punteada con una raya) y "Reabrir" visible. El motivo va debajo con el icono de
  omitir. Conserva su lugar en la lista, como la hecha.
- **Solo lectura (un jefe mirando lo de su gente).** En lugar de la casilla, una ficha con
  las iniciales del responsable tecleadas (DR, SC): ocupa el mismo lugar, dice de quién es
  y deja claro que no hay nada que marcar. En lugar del menú, una flecha a "Ver detalle".
  El nombre completo va en los datos. Una columna vacía parecería un error de carga.

### 2. Navegación con "Calendario"

- **Celular:** cinco destinos en la barra inferior (Hoy, Calendario, Nueva, Cuenta,
  Admin.). En vez de cinco columnas iguales (75 px, donde "Calendario" a 13 px no cabe),
  cada destino toma el ancho de su palabra y se reparte el resto: "Calendario" recibe
  más, "Hoy" menos. Medido: a 375 px van de 57 px (Hoy) a 95 px (Calendario); a 320 px,
  de 46 a 84 px; todos con 68 px de alto y ninguna palabra cortada.
  Ninguna palabra se abrevia más que en la fase 1 ("Admin."). Nueva queda al centro. Un
  miembro ve cuatro.
- **Escritorio:** "Calendario" entra en la barra superior entre Hoy y Cuenta.
- **Selector de alcance:** una franja propia bajo la barra (el "portaetiqueta" del cajón
  que se está viendo), con "Viendo" y una lista desplegable nativa: "Mis actividades" y,
  por equipo, "Todo el equipo" y cada persona. Es la misma pieza en celular (arriba del
  contenido) y en escritorio (bajo la barra superior). Solo aparece a jefes y
  administración, y solo en Hoy y el calendario, donde aplica. Fuera de "Mis actividades"
  ofrece "Volver a mis actividades" y el resumen cambia de sujeto ("El equipo trae…").

### 3. Un día en el Mes

Contadores con **glifo + cifra + palabra**: "■✓ 3 hechas", "□ 6 pendientes",
"⟲ 1 atrasada", "▨ 1 omitida" (cada glifo es un dibujo propio, no un punto de color). Solo
aparecen los estados que hay. En celular la celda mide unos 49 px de ancho: se quedan
glifo y cifra, apilados, con una leyenda debajo de la cuadrícula. El nombre accesible de
cada celda es la frase completa ("lunes 16 de noviembre: 3 hechas, 1 atrasada"). Hoy:
número impreso en tinta de acción. Día elegido: marco de 2 px. Meses vecinos: atenuados
sobre la charola. Debajo, la lista del día elegido con las tiras de siempre.

### 4. Semana

Escritorio: siete columnas de lunes a domingo en una charola, con día y fecha arriba
(hoy con la regla de tinta de acción y la palabra "Hoy"; sábado y domingo sobre la
charola). Cada actividad es una mini tarjeta (jinete, hora tecleada, título hasta 3
líneas y su sello o palabra si ya no está pendiente) que abre el detalle en esa fecha.
Celular: la misma información como lista por día, con la hora al margen; los días sin
nada ocupan una línea ("Nada").

### 5. Día

Agenda por horas: cada bloque empieza en su hora y su alto es su duración (lo de 15 min
o sin duración mide 44 px). Si dos se traslapan, se reparten el ancho. La línea de
"ahora" en tinta de acción, con la hora tecleada en el riel, pasa por detrás de los
bloques para no tapar texto. Cada bloque tiene su casilla y el resto del bloque abre el
detalle. "Sin hora" va aparte con las tiras normales: debajo de la agenda en celular, a
la derecha desde 64 rem.

### 6. Acciones de la fila

Un solo botón "⋯" de 44 px por fila; su menú tiene Ver detalle, Comentar, Posponer…,
Omitir… y, tras una regla, Editar actividad (solo con `puede_editar`). Los "…" avisan que
se abre un cuadro. Dónde va el botón:

- Escritorio: en la esquina superior derecha de la tarjeta, a la altura del título.
- Celular: en la columna de la casilla, justo debajo de ella. La columna sobra debajo de
  la casilla en casi todas las filas, y así el título y los datos usan todo el ancho; las
  dos áreas de 44 px quedan una sobre otra, sin traslaparse. El menú abre hacia la derecha.

Comentar abre la caja de evidencia de la fase 1 dentro de la fila; Posponer y Omitir,
sus cuadros. Una omitida muestra "Reabrir" fuera del menú, porque es lo único que se le
puede hacer.

## Otras decisiones menores

- Eliminar no es rojo (el rojo es solo error): botón primario con icono de bote y un
  texto que dice exactamente qué pasa. En el detalle, "Eliminar" se aparta a la derecha.
- "A tiempo" y "Tarde" en el historial son etiquetas en tinta, con palabra; "Tarde" lleva
  el icono de reloj pero no ámbar, porque no es "atrasada" (ya está resuelta).
- La subtarea marcada usa el azul del sello: es una "hecha" pequeña.
- La prioridad elegida en el formulario se imprime en tinta de acción (es una elección,
  como los días de la semana), con sus barras y su palabra.

## Accesibilidad comprobada

- Contraste AA calculado con la fórmula WCAG sobre `tokens.css` para los pares nuevos
  (44 pares, ninguno bajo 4.5), entre ellos: `exito` sobre `tarjeta-alzada` 9.71 / 7.69;
  `aviso` sobre `charola` 6.04 / 9.77; `tinta-3` sobre `charola` 5.84 / 7.37;
  `tinta-2` sobre `aviso-tinte` 7.80 / 8.65; `impresa` sobre `impresa-tinte` 6.20 / 6.58;
  `tinta-2` sobre `impresa-tinte` 7.23 / 7.70 (claro / oscuro). Señales de categoría sobre
  `tarjeta-alzada` (no texto, mínimo 3): 3.95 a 5.62 en claro, 5.42 a 6.96 en oscuro.
- Medido en Edge, en las 40 combinaciones: sin desbordamiento horizontal, y todo lo
  interactivo de 44 px o más. Dos excepciones conocidas: los días L–D del formulario miden
  41 × 44 px a 375 px (es el componente que ya está en producción) y el enlace de título
  de un bloque del Día mide menos, pero todo el bloque es su área de toque.
- Foco visible en todo; nada se comunica solo con color; con `prefers-reduced-motion` no
  hay giro ni pulso (lo nuevo no anima nada salvo el giro del chevron, que hereda las
  duraciones de los tokens).

## Preguntas para Raul

1. **Pospuesta y omitida** (decisión 1): ¿apruebas la fecha tachada al margen con su
   anotación, y la tarjeta anulada con sello punteado? Alternativa: una sola etiqueta con
   la palabra ("Pospuesta", "Omitida") sin tachar nada; más plana, se ve menos al recorrer
   la lista.
2. **Filas de solo lectura**: ¿la ficha con iniciales en lugar de la casilla te parece
   clara? Alternativa: dejar la casilla gris y deshabilitada; recomiendo la ficha porque
   una casilla deshabilitada invita a tocarla.
3. **Barra de cinco** (decisión 2): ¿te gustan los anchos según la palabra? Alternativa:
   cinco columnas iguales con "Calend." abreviado.
4. **Selector de alcance**: la especificación dice "en la barra superior". En escritorio
   lo puse en una franja bajo la barra, no dentro, porque a anchos medianos (768 a
   1100 px) la barra ya va llena. ¿Te parece bien?
5. **Botón de acciones en celular** (decisión 6): ¿debajo de la casilla, o prefieres a la
   derecha del título como en escritorio (el título pierde unos 32 px y en celular se
   cortan más títulos)?
6. **Eliminar sin rojo**: ¿de acuerdo con que eliminar use la tinta de acción y lo diga
   con palabras e icono, para mantener el rojo solo para errores?
7. **"Sin hora" en el Día**: va después de la agenda (como en Hoy). Si lo sin hora suele
   ser lo más, se puede poner antes.

## Lo que la maqueta no fija

- El texto exacto de los avisos de éxito ("Actividad pospuesta al 18 nov") y los estados
  de carga de cada pantalla nueva: siguen el patrón de Hoy (esqueleto, "Reintentar").
- El cuadro de Comentar: es la caja de evidencia de la fase 1, sin cambios.
