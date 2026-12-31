---
name: Kairos
description: Charola de kárdex para los pendientes diarios y recurrentes de un equipo de oficina.
colors:
  charola: "#e8edea"
  tarjeta: "#f5f8f5"
  tarjeta-alzada: "#fbfcfb"
  campo: "#edf1ee"
  tinta: "#16201c"
  tinta-2: "#3c4a44"
  tinta-3: "#4f5d57"
  tinta-apagada: "#5d6b65"
  impresa: "#1b5a51"
  impresa-fuerte: "#134640"
  impresa-tinte: "#d7e6e1"
  sobre-impresa: "#f5f8f5"
  exito: "#33388f"
  exito-tinte: "#e2e3f2"
  aviso: "#7f4c00"
  aviso-senal: "#a86f0c"
  aviso-tinte: "#f4ead6"
  peligro: "#9f241c"
  peligro-tinte: "#f5e0dc"
  cat-azul: "#2f6bb3"
  cat-verde: "#2c8250"
  cat-ocre: "#a8740f"
  cat-ladrillo: "#b2472d"
  cat-ciruela: "#8a4d9e"
  cat-petroleo: "#1d7f85"
  cat-rosa: "#b4416c"
  cat-grafito: "#646e69"
typography:
  resumen:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  encabezado:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  fila:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 500
    lineHeight: 1.35
  cuerpo:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  dato:
    fontFamily: "Atkinson Hyperlegible Next, system-ui, Segoe UI, Roboto, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  registro:
    fontFamily: "Atkinson Hyperlegible Mono, ui-monospace, Cascadia Mono, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: "0.02em"
rounded:
  s: "2px"
  m: "4px"
  l: "6px"
spacing:
  e-1: "4px"
  e-2: "8px"
  e-3: "12px"
  e-4: "16px"
  e-5: "24px"
  e-6: "32px"
  e-7: "48px"
  e-8: "64px"
components:
  boton-primario:
    backgroundColor: "{colors.impresa}"
    textColor: "{colors.sobre-impresa}"
    rounded: "{rounded.m}"
    padding: "0 16px"
    height: "44px"
  boton-primario-hover:
    backgroundColor: "{colors.impresa-fuerte}"
  boton-secundario:
    backgroundColor: "{colors.tarjeta-alzada}"
    textColor: "{colors.tinta}"
    rounded: "{rounded.m}"
    height: "44px"
  campo:
    backgroundColor: "{colors.campo}"
    textColor: "{colors.tinta}"
    rounded: "{rounded.m}"
    height: "44px"
  pestana-atrasadas:
    backgroundColor: "{colors.aviso-tinte}"
    textColor: "{colors.aviso}"
    rounded: "{rounded.l}"
  sello-hecha:
    textColor: "{colors.exito}"
    typography: "{typography.registro}"
    rounded: "{rounded.s}"
  marca-sin-resolver:
    textColor: "{colors.tinta}"
---

# Design System: Kairos

Fuente de verdad de los valores: `docs/maqueta/tokens.css` (los de arriba son el tema
claro; el oscuro redefine las mismas variables), copiado tal cual en
`web/src/estilos/tokens.css`. Referencias vivas: `docs/maqueta/index.html` (fase 1: acceso
y Hoy) y `docs/maqueta/fase-2/index.html` (fase 2: Hoy ampliada, cuadros, formulario,
detalle, calendario y categorías), `docs/maqueta/fase-3/index.html` (fase 3: Seguimiento con historial y estadísticas, descargas, bitácora, barra de seis destinos y muestra del PDF) `docs/maqueta/fase-4/index.html` (fase 4: los correos de aviso en `correos/` y la sección "Avisos" de Mi cuenta) y `docs/maqueta/fase-5/index.html` (fase 5: avisos con dos canales, "Este equipo" y las notificaciones; pendiente de aprobar).

## Overview

**Creative North Star: "La charola de kárdex"**

La vista "Hoy" se comporta como el tarjetero de control de una oficina: cada actividad es
la orilla visible de una tarjeta, con su señal de color montada en el canto y su registro
de hora o fecha tecleado al margen. Lo atrasado va en su propio separador, con un tinte
ámbar de señal; lo hecho recibe un sello azul con la hora y no se mueve de su lugar.

**Key Characteristics:**

- Cartulina verde grisácea fría, no crema ni blanco puro.
- Una sola tinta de acción (verde petróleo impreso) para botones, enlaces, foco y lugar actual.
- Registros (horas, fechas, sellos, código) en mono; todo lo demás en un sans de alta legibilidad.
- Reglas de 1 px y radios mínimos; sombra solo en lo que flota.
- Nada se comunica solo con color: barras de prioridad, palabra, icono o sello.

## Colors

### Primary

- **Tinta impresa** (`impresa` #1b5a51; oscuro #6cc2b2): acciones, enlaces, foco, pestaña actual de la navegación.

### Secondary

- **Sello** (`exito` #33388f; oscuro #aab0f3): solo para "Hecha hh:mm" y la casilla marcada.

### Tertiary

- **Ámbar de señal** (`aviso` #7f4c00, `aviso-tinte`, `aviso-senal`): solo para atrasadas (lo que Hoy todavía pide). Nunca para "sin resolver".
- **Peligro** (`peligro` #9f241c): solo errores (credenciales, bloqueo, fallo de carga).

### Neutral

- `charola` (fondo), `tarjeta` (superficie), `tarjeta-alzada` (lo que flota), `campo` (entradas, hundidas).
- Cuatro tintas de texto: `tinta`, `tinta-2`, `tinta-3`, `tinta-apagada` (deshabilitado).
- Ocho señales de categoría `cat-*`, contraste de 3:1 o más sobre la tarjeta en ambos temas.

### Named Rules

**The One Meaning Rule.** El ámbar significa "atrasada" y nada más; el sello azul significa "hecha" y nada más; el rojo significa error y nada más.

**The State Vocabulary.** (Crítica 2.) Cada fecha de una actividad está en uno de cinco estados, y cada uno tiene una sola palabra en toda la app (pantallas, nombres accesibles, PDF y filtros):

- **Hecha** (en filtros y reportes, "Completada"): sello en tinta de sello.
- **Pendiente**: hoy o más adelante; etiqueta en tinta 2.
- **Atrasada**: solo lo que Hoy todavía pide, que es la racha actual de una serie que arrastra y la pospuesta vencida. Va en ámbar y negrita, con el reloj hacia atrás.
- **Sin resolver**: cualquier otra fecha pasada que no se resolvió y que ya nadie pide. Va en tinta plena, peso medio, con su glifo (`marca-sin-resolver`), nunca en ámbar. Sigue abierta: se completa, se pospone, se omite o se comenta igual que la atrasada, pero su casilla no se pinta. No cambia en plural ("2 sin resolver").
- **Omitida**: sello punteado en tinta y tarjeta anulada.

Los resúmenes los dicen en este orden, de lo más vivo a lo cerrado: hechas, pendientes, atrasadas, sin resolver, omitidas. Por ejemplo, "22 actividades: 7 hechas, 12 atrasadas, 2 sin resolver, 1 omitida". Hoy nunca muestra "sin resolver".

**The Rank Not Hue Rule.** La prioridad se expresa con tinta más o menos intensa y con 3, 2 o 1 barras, más la palabra (en la fila, la media no se muestra); nunca con un color propio.

**The Correction Not Color Rule.** (Fase 2.) Los estados que no son "atrasada", "hecha" ni error se dicen con los recursos del papel, en tinta normal: *pospuesta* es una corrección tecleada (la fecha original tachada al margen y una anotación "Pospuesta desde …" con su motivo); *omitida* es una tarjeta anulada (título tachado, sello punteado "OMITIDA" en tinta, casilla anulada con una raya). Ninguno toma color.

**The Shape Per State Rule.** (Fase 2.) Donde un estado se resume sin palabra completa (celdas del Mes en celular), cada uno tiene glifo propio: cuadro lleno con palomita (hecha), cuadro vacío (pendiente), reloj con flecha atrás (atrasada), cuadro de trazo continuo con una raya horizontal al centro (sin resolver, crítica 2: la casilla quedó en blanco), cuadro punteado con raya diagonal (omitida). El color solo refuerza al glifo y a la cifra: tinta de sello, tinta 2, ámbar, tinta plena y tinta 3. (Fase 3.) El historial de Seguimiento pone estos mismos glifos en la columna de la casilla.

- **Sin resolver** en 16 × 16 (`Glifo`): `<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M5.2 8h5.6"/>`.
- **Sin resolver** en 24 × 24, junto a la palabra (`Icono` `sinResolver`): `<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8.5 12h7"/>`.
- Tienen el mismo trazo y las mismas puntas que los demás.
- Se distingue del reloj (atrasada) porque es otra familia de forma.
- Se distingue de pendiente por la raya.
- Se distingue de omitida porque el borde es continuo y la raya es horizontal.
- Se parece al "−" de contraer, así que siempre va con su palabra o en la leyenda.

**The Filled Is The Percent Rule.** (Fase 3.) En las gráficas de cumplimiento cada barra mide lo que contaba (esperadas menos omitidas) y lo lleno es lo completado, así que lo lleno *es* el porcentaje. Tres formas, no tres colores: *a tiempo* lleno en tinta de sello (`exito`, porque es lo hecho), *tarde* rayado a 135° en la misma tinta con borde, *sin resolver* hueco sobre `campo` con borde `tinta-3`. Ni ámbar (tarde ya está resuelta) ni rojo. Cada gráfica lleva su clave con muestra y palabra, la cifra al final del renglón y su tabla de datos.

**The Ring Not Frame Rule.** (Fase 2.) `foco` e `impresa` son la misma tinta, así que el foco del teclado y "lo elegido" se distinguen por forma, nunca por color: el **foco** es un anillo de 2 px por *fuera* del control, separado de él por 2 px (`--separacion-foco`); lo **elegido** es un marco de 2 px por *dentro* sobre `impresa-tinte` (como la opción elegida de los colores de categoría); **hoy** es el número impreso sobre tinta de acción. Los tres se pueden sumar en una celda (foco en el día elegido: anillo fuera del marco). En alto contraste de Windows (`forced-colors: active`), donde se pierden sombras y fondos, el elegido pasa a borde interior en `Highlight`, el foco a contorno exterior en `CanvasText` y hoy a número enmarcado.

## Typography

**Atkinson Hyperlegible Next** para texto e interfaz y **Atkinson Hyperlegible Mono** para registros. Se servirán con `@fontsource-variable/atkinson-hyperlegible-next` y `@fontsource-variable/atkinson-hyperlegible-mono`; la pila degrada a `system-ui`/Segoe UI y a Cascadia Mono/Consolas.

### Hierarchy

- **Resumen** (24 px celular, 30 px escritorio): la frase "Traes N atrasadas y M pendientes para hoy", con los números en negrita.
- **Encabezado** (20 px, 700): fecha del día, títulos de pantalla.
- **Fila** (17 px, 500): título de actividad, hasta tres líneas y luego se corta.
- **Cuerpo** (16 px) y **dato** (14 px): campos, metadatos.
- **Registro** (13 px mono): horas, duraciones, "desde", sellos, código de verificación.

### Named Rules

**The Typed Entry Rule.** Mono solo para lo que en papel se teclearía o sellaría: horas, fechas, sellos y códigos. (Fase 3.) También las cifras de las gráficas y de sus tablas, y las fechas de los filtros.

El PDF que genera jsPDF usa Helvetica (jsPDF no lee woff2); es la única excepción y solo vive en el archivo descargado.

## Layout

Columna de lectura de 46 rem centrada; el calendario usa `--ancho-calendario` (76 rem) para que siete columnas se lean. La fila es una rejilla de tres columnas: casilla de 44 px, margen de registro (4.75 rem celular, 6.5 rem escritorio) y cuerpo. Celular por debajo de 48 rem de ancho del contenedor: barra inferior con Hoy, Calendario, Nueva, Cuenta y Admin. (esta última para jefes y administración); escritorio: barra superior con marca, navegación, "Nueva actividad" a la derecha, nombre, interruptor de tema y "Cerrar sesión". Para jefes y administración, en Hoy y en el calendario, una franja bajo la barra lleva el selector de alcance (el portaetiqueta). (Fase 3.) Seguimiento usa también `--ancho-calendario` y lleva el portaetiqueta; la barra suma "Seguimiento" entre Calendario y Nueva (ver Navigation). Espaciado en múltiplos de 4 px; más aire arriba de cada separador que dentro de él.

## Elevation & Depth

Bordes primero. Solo dos sombras: `sombra-alzada` (tarjeta de acceso) y `sombra-barra` (barra inferior). En oscuro, las superficies suben de claridad en pasos pequeños.

## Shapes

Radios de 2, 4 y 6 px. Los separadores tienen pestaña con esquinas superiores redondeadas y la charola pierde la esquina superior izquierda donde se apoya la pestaña.

## Components

### Buttons

Primario en tinta impresa, secundario en tarjeta alzada con borde de campo, de texto en tinta impresa sobre fondo transparente. Altura mínima de 44 px. Deshabilitado sobre `campo` con `tinta-apagada`. **Ocupado** no es deshabilitado: lleva `aria-busy` y `aria-disabled` (nunca `disabled`), conserva el foco y su color (el secundario se hunde en `campo`), muestra el giro junto al texto ("Guardando…") e ignora el clic y el envío.

### Inputs / Fields

Fondo `campo` (hundido), borde `campo-borde` con 3:1, etiqueta visible arriba, ayuda abajo. Error con borde `peligro` y alerta asociada por `aria-describedby`.

### Marca

El logotipo de `docs/marca/` (símbolo de tarjeta con pestaña + palabra "Kairos") va como SVG en línea (`web/src/componentes/Marca.tsx`), siempre en una sola tinta por `currentColor`: `impresa` en el tema claro y `tinta` en el oscuro (la versión negativa); en alto contraste, `CanvasText`. Barra de escritorio: 26 px de alto, enlace a Hoy. Pantalla de acceso: 36 px, centrada sobre la hoja. En la barra inferior del celular no va marca. Favicon y PWA: `web/public/favicon.svg`, `pwa.svg` y sus PNG (192, 512, máscara a sangre y Apple 180), con el manifiesto en `manifest.webmanifest`.

**The One Ink Mark Rule.** La marca nunca lleva dos colores ni se pinta con ámbar, sello o categoría: es una sola tinta, la del lugar donde está.

### Navigation

Celular: hasta cinco destinos (Hoy, Calendario, Nueva, Cuenta, Admin.). Cada uno toma el ancho de su palabra y se reparte el resto, así "Calendario" no se corta y ninguno baja de 44 px; a 375 px van de 57 px (Hoy) a 95 px (Calendario), y a 320 px el más angosto mide 46 px. "Nueva" queda al centro con el icono en un bloque de tinta impresa. Actual con texto en tinta impresa, negrita y regla de 2 px. Un miembro ve cuatro (sin Admin.).

(Fase 3, pendiente de aprobar.) Con "Seguimiento" (icono de eje con línea de avance) entre Calendario y Nueva: un miembro ve cinco y jefes y administración seis. Con seis, el relleno a cada lado de la palabra baja a 2 px y el bloque de "Nueva" a 40 px; caben desde 21 rem (336 px), con el más angosto en 44 px. Por debajo de 21 rem, "Admin." sale de la barra y se abre desde Cuenta. Barra superior completa (marca, destinos con texto amplio, nombre, tema, "Cerrar sesión") desde 80 rem; entre 48 y 80 rem el bloque de la persona vive en Cuenta, como en celular, y "Nueva" y "Admin." usan su texto corto.

### Portaetiqueta: selector de alcance (fase 2)

Franja en `tarjeta` con regla inferior, entre la barra y el contenido, solo para jefes y administración y solo en Hoy y el calendario. "Viendo" + lista desplegable nativa ("Mis actividades"; por equipo, "Todo el equipo" y cada persona). Fuera de "Mis actividades" aparece "Volver a mis actividades" y el resumen cambia de sujeto ("El equipo trae…", "Diego Robles trae…").

### Separador con pestaña (signature)

`h2.separador__pestana` + `ul.charola`. Variante `--atrasadas` con tinte ámbar en pestaña y charola.

### Tira (signature)
 El título es el enlace al detalle (en su tinta, sin subrayado; subrayado al pasar el cursor y con el anillo de foco en cada línea); la casilla y "⋯" son blancos aparte. El botón "⋯" se nombra "Acciones de «título»". En el detalle, "Volver" regresa a donde se estaba, con su vista y filtros ("Volver al calendario", "Volver al seguimiento", "Volver a la bitácora"), y si no se sabe, "Volver a Hoy".
`li.tira` con jinete de categoría en el canto superior, casilla, registro y cuerpo. Estados: pendiente, `--atrasada`, `--hecha` (sello y tinta-3 en el título), `--guardando` (giro en la casilla, "Guardando…"). Hoy solo lista lo que falta: al guardarse, lo hecho y lo omitido se va y lo dice el aviso con acciones. En el detalle y el calendario, el comentario de evidencia se ofrece dentro de la tira recién marcada.

#### Tira en la fase 2

- **Jinete**: color de la categoría en el canto y su nombre en los datos (`categoria`). Sin categoría, ni jinete ni dato.
- **Acciones**: un botón "⋯" de 44 px. Escritorio: esquina superior derecha (el título le deja 32 px). Celular: en la columna de la casilla, justo debajo de ella, para que el título use todo el ancho. Abre un menú flotante (`tarjeta-alzada`, `sombra-alzada`): Ver detalle, Comentar, Posponer…, Omitir… y, tras una regla, Editar actividad (si `puede_editar`). Los "…" anuncian un cuadro.
- **Subtareas**: el avance "2 de 4" es un botón en tinta impresa que despliega la lista dentro de la tira, separada por una regla punteada; cada subtarea con su casilla de 44 px.
- **Prioridad** (crítica 2): la fila no muestra ni anuncia "Media"; solo "Alta" y "Baja" llevan sus barras y su palabra. El detalle y el formulario no cambian.
- **Asignada** (crítica 2): solo un icono (persona con la flecha de "Pospuesta"), en tinta 3 y primero en los datos (tras las marcas de atraso); `span role="img"` con nombre accesible y `title` "Asignada por {nombre}" (se oye una vez). El nombre visible queda en el detalle. **Responsable**: dato con icono de persona (en alcance de equipo, en todas las filas; las propias dicen "Tú").
- **Movida por el calendario** (`tira__movida`): un dato más en la línea de datos, sin color de aviso ni marca de "Pospuesta": "Pasó del 15 de mayo por ser sábado", "… por Día del Trabajo" o, sin motivo conocido, "Pasó del 15 de mayo". También va en la tarjeta, las próximas fechas y el historial del detalle, y en la mini tarjeta de la Semana y el bloque del Día (con el mismo texto en su nombre accesible). En un bloque de menos de una hora o repartido en carriles va el icono `movida` con el texto en su `title`. En las próximas fechas va en su renglón, en letra de texto; en el PDF, "(pasó del 15/05)".
- **Pospuesta** (`tira__antes` + `anotacion`): fecha original tachada al margen; debajo del título, icono de calendario con flecha, "**Pospuesta** desde jue 12 nov" y el motivo.
- **A cargo de varias o del equipo** (varios responsables, aprobación 2026-12-02): el dato lleva el icono de dos o tres cabezas y el texto compacto (hasta 3 nombres de pila; desde 4, dos y "+N"); se parte entre palabras, nunca desborda. El equipo se nombra **"Todo {Equipo X}"** en el formulario y en las frases (aviso al crear, bitácora: "A cargo de: todo Equipo Soporte."), **"{Equipo X}"** en los datos de las filas, y en el detalle "Todo el equipo · Equipo X". La palabra es siempre "A cargo de", nunca "Responsable". "por Iván" junto al sello va a la vista solo en Seguimiento y en la lista del día del Mes; en el Día y la Semana, solo el sello, y "por …" en el nombre accesible.
- **Omitida** (`tira--omitida`): título tachado en `tinta-3`, `sello--omitida` (borde punteado, tinta), casilla anulada (`anulada`) y "Reabrir" visible; el motivo con el icono de omitir.
- **Solo lectura** (`tira--lectura`): en lugar de la casilla, la ficha con las iniciales del responsable (mono, regla fuerte, fondo charola); en lugar del menú, una flecha a "Ver detalle".
- **Atraso de la serie** (`anotacion--atraso`, crítica 2): una serie atrasada ocupa una sola fila y lo dice con la misma anotación bajo el título, en ámbar (`aviso`), con el reloj hacia atrás; fechas y cifra en mono. En la fila de hoy: "**Atrasada** desde jue 26 nov · 4 fechas sin hacer" ("1 fecha" en singular; en celular, en dos líneas y sin el día de la semana); su casilla y su hora no cambian, porque marcarla es retomar y el atraso se va. En Atrasadas, el margen dice "desde 17 nov · 14 días" con `atraso.desde` y la anotación solo "14 **fechas sin hacer**". La anotación va `aria-hidden`: el lector oye la frase entera en el registro de la casilla ("atrasada desde 17 nov · 14 fechas sin hacer"). Sin atraso, la fila no cambia.
- **Atrasada fuera de Hoy** (`marca-atraso`): icono y la palabra "Atrasada" en ámbar.
- **Sin resolver** (`marca-sin-resolver`, crítica 2): icono de la casilla con raya y la palabra "Sin resolver" en tinta plena, peso medio. Sin casilla ámbar. La llevan la lista del día del Mes, la mini tarjeta de la Semana (que sube de tinta 2 a tinta), el bloque del Día (encabeza el título como "Atrasada"; su nombre accesible empieza con "Sin resolver: "), el historial de Seguimiento, y la tarjeta y el historial del detalle.

### Cuadros (fase 2)

El diálogo de producción (`dialogo`). Posponer: la actividad en una cajita, "Nueva fecha" (mañana por defecto, de hoy a un año) y "Motivo" obligatorio; sin motivo, el botón no se habilita. Omitir: igual, solo con motivo. Eliminar: dice qué pasará según haya historial o no; la administración ve además "Borrar también el historial", sin marcar. Ningún botón destructivo se pinta de rojo.

### Formulario ampliado (fase 2)
Responsable (lista; solo si se puede asignar), Categoría (lista con la señal de la elegida dentro del control), Prioridad (tres opciones con barras y palabra; la elegida en tinta de acción) y Subtareas (número tecleado, campo, subir, bajar y quitar; en celular los botones bajan bajo el campo; "3 de 20"). Editar pregunta antes "Toda la actividad" o "Desde una fecha en adelante" con dos opciones grandes. Con algo capturado sin guardar, salir por la barra, "Atrás", un enlace o **"Cancelar"** abre el cuadro "¿Salir sin guardar?" ("Seguir aquí" con el foco, secundario; "Salir sin guardar", primario; Escape y el velo se quedan), y cerrar o recargar la pestaña lo advierte el navegador. Guardar con éxito sale sin preguntar. La prioridad y los días de la semana elegidos llevan marco por dentro sobre el tinte.

Días hábiles: "Cada día hábil" va en "Se repite", tras "Cada día", sin intervalo ni días. La lista "Si cae en festivo" ("… en fin de semana o festivo" en el día fijo del mes y en la anual) no sale en "Una sola vez" ni en "Cada día hábil"; en "Una sola vez", una nota informativa dice "Ese día es festivo: {nombre}" y no impide guardar. Las próximas fechas de la vista previa añaden en su renglón "· pasa del sáb 15" o "· no toca: {motivo}". La regla en palabras del detalle añade "; si cae en día no hábil, …" solo si no es el valor por omisión.

### Detalle (fase 2)

Marbete de categoría (el jinete sobre una etiqueta con el nombre), título a 24 px, ficha de datos (`dl`), la tarjeta de la fecha en un separador con pestaña (estado, subtareas y acciones), descripción, próximas fechas en mono, historial como bitácora (fecha tecleada al margen; sello, "A tiempo" o "Tarde" como etiqueta; quién; comentario o motivo), pausas (Programada, Vigente con "Reanudar", Terminada) y al final Editar y Eliminar, este apartado a la derecha.

### Calendario (fase 2)

- **Pestañas Día, Semana, Mes**: pestañas de tarjetero; la elegida se une a la charola, en tinta impresa con regla de 2 px arriba. Encima, el periodo en palabras y Anterior, Hoy, Siguiente.
- **Día**: agenda por horas (`--hora-alto` = 5.5 rem; 30 min = 44 px). Cada bloque arranca en su hora, su alto es su duración (mínimo 44 px) y los traslapes se reparten el ancho por carriles. Línea de "ahora" en tinta impresa, detrás de los bloques. "Sin hora" aparte: debajo en celular, columna derecha desde 64 rem.
- **Semana**: siete columnas con día y fecha (hoy con regla impresa y la palabra "Hoy"; fin de semana sobre la charola). Mini tarjetas con jinete, hora tecleada, título hasta 3 líneas y sello o palabra de estado. Viendo a otra persona o al equipo, junto a la hora, la ficha con las iniciales del responsable (la de las filas de solo lectura). En celular, lista por día; los días vacíos dicen "Nada".
- **Festivo** (`marca-festivo`): su nombre en el encabezado del día, en una caja de regla continua ("Ausente" va punteada). "Festivo: {nombre}" entero bajo el título del Día y en el de la lista del día del Mes; solo el nombre, en la Semana (entero en la lista; cortado con puntos suspensivos en siete columnas, cuyas cabezas miden todas lo mismo) y en la celda del Mes (sin caja en celular), siempre sin ensanchar la columna; la celda, cuyo nombre accesible lo dice completo ("lunes 16 de noviembre, festivo: …"). Un festivo sin actividades conserva su estado vacío.
- **Mes**: tabla de seis semanas. Cada celda: número tecleado y contadores con glifo, cifra y palabra (en celular, glifo y cifra; leyenda "Glifos" debajo; el nombre accesible es la frase completa). Hoy: número impreso en tinta de acción. Elegido: marco interior de 2 px sobre `impresa-tinte`. Foco: anillo exterior separado (The Ring Not Frame Rule). Meses vecinos: atenuados sobre la charola. Debajo, la lista del día elegido (", hoy" en su título si lo es) con las tiras normales; una atrasada lleva la palabra "Atrasada" y la casilla ámbar, con su hora en el margen; una sin resolver, la palabra "Sin resolver" en tinta y la casilla normal. La leyenda: Hechas, Pendientes, Atrasadas, Sin resolver, Omitidas. Nombre de una celda: "domingo 29 de noviembre: 3 atrasadas, 1 sin resolver".
- **Al guardar un cambio** (marcar, reabrir, posponer, omitir, comentar; no las subtareas), el calendario vuelve a pedir su periodo en silencio. Completar la fecha de hoy corta la racha, y las atrasadas de esa serie pasan a "sin resolver".

### Categorías (fase 2)

Lista con señal, nombre y nombre del color. El color se elige entre ocho opciones con muestra y nombre (dos columnas en celular, cuatro en escritorio); la elegida se marca con borde y tinte de acción, peso y palomita.

### Nota informativa

Tinte de tinta impresa, icono de información, texto en tinta. Lleva el aviso de datos sensibles en los formularios. (Fase 3.) También el aviso "Se muestran las 500 más recientes de N" y el de que texto y estado no cambian las estadísticas: informan, no alarman, así que nunca van en ámbar.

### Aviso con acciones

Lo que acaba de pasar, en una nota a la vista, sin autocierre: se queda hasta que se cierra o lo reemplaza otro. Hasta dos acciones de texto y el botón de cerrar. Al posponer en Hoy: "«título» pospuesta al …" con **Deshacer** y **Ver**; al marcar, "«título»: hecha." con **Deshacer** y **Comentar** (con fechas anteriores sin resolver, **Deshacer** y **Verlas**); al omitir, **Deshacer**. En Hoy y en el calendario flota al pie (sobre la barra en celular); en Administración, uno por sección.

### Filtros de seguimiento (fase 3)

Hoja en `tarjeta` con regla y radio l, arriba de las pestañas Historial y Estadísticas (como el periodo del calendario va arriba de Día, Semana y Mes), porque valen para las dos y para las descargas. "Buscar" siempre a la vista (lupa dentro del campo, hasta 100 caracteres). Periodo con atajos (Últimos 30 días, Esta semana, Este mes, Mes pasado, Este año) como botones de 44 px con `aria-pressed`, el elegido con marco interior sobre `impresa-tinte` (The Ring Not Frame Rule), y "Desde"/"Hasta" con la fecha en mono; Categoría (Todas, cada una, Sin categoría) y Estado (Todos y los ocho). En celular, periodo, categoría y estado se pliegan tras "Periodo y filtros" (con cuántos hay puestos en una cajita tecleada) y debajo queda el resumen en texto: "Este año · todas las categorías · todos los estados". En escritorio todo a la vista. Error de rango en el campo "Hasta". "Quitar filtros" como botón de texto.

### Historial (fase 3)

Lista agrupada por fecha efectiva, de lo más reciente a lo más antiguo, dentro de la charola de las pestañas. Cabeza de cada día en `dato` negrita con la cuenta tecleada a la derecha ("· Hoy" en tinta impresa). Cada renglón: jinete de categoría en el canto, glifo del estado en la columna de la casilla (no se marca desde aquí), hora al margen (con la fecha original tachada si se pospuso), título que abre el detalle en esa fecha (todo el renglón responde), categoría y responsable, y el estado en palabra: sello "Hecha hh:mm" (con fecha si fue otro día) más "A tiempo" o "Tarde" (con reloj); "Pendiente" como etiqueta; "Atrasada" en ámbar; "Sin resolver" en tinta con su glifo (crítica 2); sello punteado "Omitida" con su motivo. El filtro Estado ofrece "Sin resolver" justo después de "Atrasada" (`?estado=sin_resolver`). Una actividad eliminada no lleva enlace y dice "Actividad eliminada" en etiqueta punteada. Lo encontrado por el texto va en `mark`: tinte de acción con subrayado de 2 px. En escritorio el estado pasa a su propia columna de 16 rem; en celular, a una línea bajo el título que toma también el margen.

### Gráfica con su tabla (fase 3)

`figure` con título (`t-pestana`, negrita), botón de texto "Ver cifras"/"Ocultar cifras" y la clave (muestra + palabra). La gráfica son **renglones de cumplimiento** (The Filled Is The Percent Rule): etiqueta tecleada (o nombre, con muestra de categoría) a la izquierda, barra de 24 px y a la derecha la cifra ("89 %" en negrita y "429/481" debajo, mono). Lo que está en curso lleva la etiqueta en tinta impresa ("16 nov–hoy"); un tramo sin nada que contar, una caja punteada "Sin datos" y "—". La tabla de cifras está siempre en el documento (para lector de pantalla); el botón solo la muestra, en una caja `tarjeta-alzada` que se desliza sola en celular con la primera columna fija. En la aplicación las barras las dibuja ECharts con estos colores y textura (decal); la cinta "A tiempo contra tarde" es una sola barra de 32 px con sus dos cifras al pie. Las estadísticas abren con el resumen en frase (`t-resumen`, la cifra en negrita dentro de la oración, nunca una cifra grande con etiqueta). Las rachas son un libro de renglones: título, responsable y "58 días" en mono; la que llegó al tope dice "más de un año" en palabras.

### Botón con estado "Generando…" (fase 3)

"Descargar Excel" y "Descargar PDF" son secundarios con icono (hoja de cálculo, documento con palomita). Mientras se genera, el mismo botón conserva el foco con `aria-busy` y `aria-disabled` (no `disabled`), pasa a fondo `campo` con texto `tinta-2`, cambia el icono por un giro de 20 px (tinta impresa sobre regla; sin giro con movimiento reducido) y dice "Generando…"; una región viva anuncia "Generando el PDF…". El error va justo debajo de los botones, como el de un campo (`campo__error`, icono y palabra), y queda enlazado al botón con `aria-describedby`.

### Entrada de bitácora (fase 3)

Renglón de tres columnas: hora tecleada al margen (52 px; 64 en escritorio), icono del tipo (llave: sesión; persona: cuenta; tarjeta: actividad; calendario, posponer u omitir: fecha de actividad; etiqueta: categoría) y la frase. Quien actúa va en negrita; lo que se menciona va por su nombre de hoy entre « » ("creó la categoría «Redes» del equipo «Equipo Soporte»"), y lo que ya no existe vuelve a "n.º 7" sin romper la frase. La actividad es enlace solo si existe y el enlace cubre únicamente su título ("editó la actividad «[Verificar respaldo]»"); las fechas de actividad dicen primero qué y después cuándo ("completó «Revisar alertas» del 1 dic"). Las fechas van en mono; un dato de más ("Papel: jefe de equipo. Equipo «Sistemas».") va debajo en `dato`. Entrada rechazada y cuenta bloqueada: icono en tinta plena y la primera palabra en negrita, **sin subrayado** (el subrayado es de los enlaces) y sin rojo (no es un error de la aplicación). Arriba, junto a los filtros, el atajo **"Solo cambios"** con la forma de los atajos del periodo de Seguimiento (botón de 44 px con `aria-pressed`; elegido, marco interior sobre `impresa-tinte` y la palomita) y, al lado, la ayuda "Todo menos sesiones, consultas y respaldos" enlazada con `aria-describedby`. Es el mismo filtro que la opción "Todos los cambios" del select Tipo (`grupo=cambios`, un solo parámetro de la URL; elegir otro tipo lo apaga) y la frase de arriba añade ", sin sesiones, consultas ni respaldos". Maqueta aprobada en `docs/maqueta/critica-2-lenguaje/`. Agrupadas por día con una regla fuerte bajo la cabeza; al final, "Cargar más" centrado con cuántas se ven. En celular, periodo, persona y tipo se pliegan tras "Periodo y filtros" (con el resumen en texto debajo), y el periodo tiene atajos con la forma de los de Seguimiento.

### Muestra del PDF (fase 3)

Carta vertical, márgenes de 0.6 in, Helvetica, tinta oscura sobre blanco. Cabecera con la marca en tinta impresa a la izquierda y, a la derecha, "Reporte de actividades" y "equipo · de quién · periodo"; una regla gruesa debajo. Luego filtros y "Generado", la frase de resumen, cuatro casillas (Esperadas, Completadas, Omitidas, Sin resolver), las dos gráficas con las mismas formas de la pantalla (renglones por semana y cinta a tiempo contra tarde, más una tabla corta por persona) y la tabla de actividades con encabezado en tinta y renglones alternos en un tinte apenas verde. Pie con "Página n de m".

### Interruptor (fase 4)

Para encender o apagar un aviso. Una **pestaña que se corre** (no una píldora): pista de 48 × 26 px con radio m y pestaña cuadrada de 18 px con radio s. Encendido: pista en tinta impresa y la pestaña clara a la derecha, con su palomita en tinta impresa. Apagado: pista hundida (`campo`) con borde `campo-borde` y la pestaña en `tinta-3` a la izquierda, sin palomita. Posición, palomita y relleno dicen el estado; el color solo lo refuerza. Es un `input type="checkbox"` con `role="switch"`, nombrado por el renglón que lo lleva, con área táctil de 44 px; foco con el anillo exterior de siempre. En alto contraste: borde `CanvasText`, encendido sobre `Highlight`.

### Mi cuenta (crítica del 2026-11-27)
Maqueta aprobada en `docs/maqueta/critica-1/`. Arriba, "Tus datos" una sola vez (nombre, correo en mono, papel) y, por debajo de 1 280 px, el tema y "Cerrar sesión" junto a ellos (y Administración por debajo de 336 px); en escritorio están en la barra. El tema se elige con palabras en una lista: "Como el sistema", "Claro" u "Oscuro". Después, solo por debajo de 48 rem, cinco saltos a anclas ("Avisos · Ausencias · Seguridad · Sesiones · Apps conectadas"; el segundo lleva a "Mis ausencias") con la forma de los atajos de minutos y 44 px de alto. Luego "Avisos" (con "Pruebas" plegadas en un `details`: título, una línea que dice para qué son y la flecha que gira), "Seguridad" (un solo título con dos subsecciones en `dato` fuerte y tinta 2, separadas por una regla punteada: "Verificación en dos pasos" y "Contraseña", esta plegada tras "Cambiar contraseña", que abre los campos con el foco en el primero; "Cancelar" o el éxito la pliegan y el foco vuelve al botón) y "Tus sesiones".

### Apps conectadas y "Conectar una IA" (MCP, 1.8)

"Apps conectadas" va al final de Mi cuenta: las IA con acceso (nombre, permisos en etiqueta, "Autorizada el" y "Último uso" tecleados) y "Revocar" (secundario, con confirmación). Al pie, tras la regla punteada de las subsecciones, **"Conectar una IA"** con el subtítulo de Seguridad (`dato` fuerte, tinta 2): una línea de para qué sirve, la **dirección del servidor** tecleada en mono sobre la cartulina (como la clave del TOTP, seleccionable de un toque; en el celular baja a `dato` para caber en un renglón y, si aun así no cabe, se parte antes de "/mcp") con "Copiar dirección" al lado, y los pasos plegados en dos `details` con la forma de "Pruebas": "En Claude" y "En ChatGPT, Cursor u otro cliente". Los pasos son una lista numerada en `dato` y tinta 2; los nombres de menú, en negrita y tinta, en el idioma en que los muestra cada cliente, y un camino de menús lleva la flecha dibujada entre pasos (nunca un "›" tecleado). Cierra con qué revisar al aceptar (la redirección, "Solo lectura", el vencimiento de 10 minutos). Con la lista vacía, "Ninguna IA conectada todavía."

### Administración (crítica 2)

Maqueta aprobada en `docs/maqueta/critica-2-orden/`. Arriba, para la administración, los saltos, "Cuentas · Equipos · Ausencias · Categorías · Festivos · Respaldo · Avisos", con la forma de los de Mi cuenta (44 px de alto) y, en el mismo renglón pero fuera del `nav` "En esta página", el acceso a la **Bitácora**: la misma forma, con el icono del documento y la flecha a la derecha, porque lleva a otra página. A diferencia de Mi cuenta, los saltos se quedan también en escritorio: la página no cabe y ahí vive el acceso a la Bitácora. A 375 px la Bitácora baja a un segundo renglón. Luego, en este orden, Cuentas, Equipos, Ausencias, Categorías, Festivos, Respaldo y Avisos. Cada sección dice lo que acaba de pasar a la vista, con su propio aviso (ver Aviso con acciones), y admite **un solo formulario en línea abierto**: Escape equivale a "Cancelar" y, si hay cambios, abrir otro pregunta "¿Salir sin guardar?".

- **Cuentas:** agrupadas con el subtítulo de Mi cuenta (`dato` fuerte, tinta 2): "Administración" (las cuentas sin equipo) primero y luego cada equipo por nombre; un equipo sin cuentas no forma grupo. Cada cuenta: nombre (con "(tú)" en la propia) y correo en mono en una línea (a 375 px el correo baja), el papel debajo, y "Editar" arriba a la derecha, sin renglón propio. El equipo lo dice el grupo.
- **Etiquetas solo de excepción:** "Inactiva" (punteada, con el nombre en tinta 3), "Debe cambiar contraseña", "Sin verificación en dos pasos" y "Bloqueada" (con candado). Una cuenta normal no lleva ninguna.
- **Equipos:** lista compacta; "Cambiar nombre" siempre en el renglón del nombre: un nombre largo se parte, el botón no baja.
- **Categorías:** el selector arranca en el primer equipo que tiene categorías (si ninguno tiene, en el primero).
- **Festivos:** los próximos, con nombre y fecha larga, "Cambiar nombre" y "Quitar" (con confirmación; no sale si ya no se puede quitar); los pasados, plegados. El alta de uno está siempre a la vista; "Agregar descansos obligatorios" abre la lista propuesta con todo marcado y solo sale si falta alguno.

La jefa ve solo las Ausencias y las Categorías de su equipo, sin saltos ni Bitácora.

### Avisos en Mi cuenta (fase 4)

Sección "Avisos por correo" justo bajo los datos de la persona, con la dirección a la que llegan en mono. Los avisos son renglones de una hoja en `tarjeta-alzada` con reglas suaves: nombre (`fila`), una línea en `dato` que dice cuándo llega y el interruptor a la derecha. Encendido, el resumen muestra "Hora del resumen" (dos listas nativas en 24 h, hora y minutos de 5 en 5, en mono: el campo de hora del navegador muestra "a. m." en es-MX) y el previo "Cuánto antes" (cuatro radios con la forma de los atajos del periodo, el elegido con marco interior sobre `impresa-tinte`). Apagado, el ajuste se oculta y se conserva. El semanal no aparece para un miembro. Cada cambio se guarda al momento, sin botón (crítica del 2026-11-27: un interruptor promete efecto inmediato). Bajo la lista, una sola línea de estado: "Cada cambio se guarda al momento." al llegar, "Guardando…" con el giro, "Guardado a las 10:42" (palomita impresa) o, si falla, el error con el controlador ya devuelto a lo guardado ("No se guardó tu cambio y quedó como estaba…"). Un guardado a la vez; lo que se toca mientras tanto sale junto en el siguiente. Debajo, tras una regla punteada, "Correo de prueba" con su botón secundario (icono de sobre), que sigue el patrón "Generando…" de la fase 3 ("Enviando…"); enviado, una nota informativa y "Puedes pedir otro desde las 10:52".

### Avisos con dos canales y "Este navegador" (fase 5)

La sección se llama "Avisos". Cada aviso conserva su renglón y gana dos interruptores en columnas fijas, bajo un encabezado con icono y palabra: **Correo** (sobre) y **Notificación** (campana); cada interruptor se nombra con el aviso y su columna. La hora y los minutos se muestran si al menos un canal está encendido y valen para los dos. Arriba, la tarjeta **"Este navegador"** (`tarjeta-alzada`, regla, radio l, icono de campana): activadas con borde y marco interior en tinta impresa (The Ring Not Frame Rule) y "Desactivar en este navegador" como botón de texto; desactivadas con "Activar notificaciones en este navegador" (secundario); bloqueadas con borde punteado y cómo permitirlas; el iPhone sin instalar con los tres pasos numerados. "Pruebas" reúne el correo y la notificación de prueba. **"Equipo" es solo el grupo de personas** (crítica del 2026-11-27): lo que recibe notificaciones es "este navegador", como en "Confiar en este navegador" al entrar, y en plural "navegadores". La maqueta aprobada decía "Este equipo"; manda este texto.

### Notificación push (fase 5)

El marco lo pone el sistema operativo; Kairos decide el texto y el icono (la K sobre tinta impresa, `icono-192.png`). Título que se entiende solo y cuerpo con el dato; nunca descripciones ni comentarios; Kairos recorta con "…" antes que el sistema; cada aviso lleva su etiqueta para reemplazar a la anterior. Textos aprobados en `docs/maqueta/fase-5/LEEME.md`, salvo el cuerpo de la prueba, que ahora dice "Te llegarán aquí, en este navegador."

### Correo de aviso (fase 4)

Seis correos (`docs/maqueta/fase-4/correos/`): resumen del día, nueva asignación, semanal de un equipo, semanal de la administración, previo y prueba. HTML apto para correo: tablas y estilos en línea, 600 px como máximo, sin imágenes ni SVG (Gmail quita el SVG y la especificación no admite imágenes externas), así que la marca es la palabra **Kairos** en tinta impresa, 22 px, negrita; a la derecha la fecha tecleada. Fondo de charola, hoja en `tarjeta` con regla y radio l. Abre con la frase de resumen (22 px, cifras en negrita, como en Hoy). Los grupos son **separadores con pestaña** que llevan tiras en `tarjeta-alzada`, con la hora o "desde vie 13" tecleada al margen (ámbar solo en Atrasadas). En el semanal, por persona de peor a mejor con la barra de cumplimiento (lo lleno es el porcentaje, en tinta de sello; en celular se quita y quedan cifra y palabra) y "Necesitan atención". Un solo botón primario. Pie en `dato`: por qué le llega y "Cambiar mis avisos". Los colores de los tokens se escriben en hexadecimal y las reglas `rgba` se aplanan sobre la tarjeta (`regla` #d2d9d5, `regla-suave` #e1e6e3, `regla-fuerte` #b3bdb9), porque varios clientes no leen variables ni `rgba`. Declaran solo tema claro. Cada uno lleva su versión de texto plano. Nunca llevan descripción, comentario, motivo, notas ni subtareas.

## Kit

El catálogo vivo de lo anterior, con los componentes reales de la aplicación y sus estados: `npm --prefix web run dev` y abrir `/kit.html` (solo desarrollo; el build no lo incluye). Su código está en `web/src/kit/`, y `coherencia.test.ts` falla si un CSS escribe una duración, una curva o un color fuera de `tokens.css`, si una pantalla copia el marcado de una pieza o si `tokens.css` difiere de la maqueta.

| Pieza (`web/src/componentes/`) | Cuándo usarla |
| --- | --- |
| `Boton` | Toda acción: primario la principal, secundario las demás, texto las de una fila y "Cancelar". Mientras trabaja, `ocupado`. Si navega, un `Link` con las clases `boton`. |
| `BotonIcono` | Una acción que se entiende por su icono; `nombre` obligatorio. |
| `Campo`, `CampoArea`, `CampoSeleccion` | Toda entrada, con su ayuda y su error. |
| `Casilla` | Marcar algo hecho o una opción que se guarda con el formulario. |
| `Interruptor` | Encender o apagar algo que se guarda al momento. |
| `Glifo`, `Icono` | El estado donde no cabe la palabra; el dibujo que acompaña un texto. |
| `Jinete`, `DatoCategoria` | La categoría en una fila. |
| `Nota` | Informar sin alarmar, o decir junto a lo hecho que salió bien (icono de palomita). |
| `Alerta` | Falló un formulario o una acción de la pantalla. |
| `AvisoAccion` | Lo que acaba de pasar en una lista, con Deshacer, Ver o Comentar. |
| `Fallo`, `Vacio`, `Cargando` (`EstadoVista`) | No se pudo cargar; no hay nada; se está cargando. Hoy, calendario, detalle y Seguimiento usan esqueleto con su forma. |
| `Giro` | El único indicador de "en curso", siempre junto al texto que dice qué pasa. |
| `Dialogo` (`useConfirmacion`), `DialogoDescartar`, `Modal` | Confirmar algo delicado; antes de perder lo escrito; un cuadro propio. |
| `FilaActividad` | Una actividad en una lista. |
| `InterruptorTema` | El tema: botón en las barras, lista con palabras en Mi cuenta. |

Sin componente, por clase: `.separador` con su pestaña, `.hoja` y `.hoja__tarjeta`, `.seccion__titulo` y `.seccion__subtitulo`, `.formulario__acciones`, `.alta` (formulario en línea), `.lista` y `.lista__fila` con `.fila-acciones`, `.etiqueta` y `.error-en-linea` (el error de una acción, junto a ella).

### Movimiento

Toda duración y curva sale de `tokens.css`. Se desplaza o cambia de tamaño con `--d-rapida` (120 ms, al pulsar), `--d-media` (200 ms, entradas) y `--d-salida` (100 ms, lo que se cierra o apaga); esas tres y `--d-pulso` (esqueleto) valen 0 con movimiento reducido. El color (`--d-color`) y los fundidos (`--d-fundido`) se quedan. Lo que entra o responde usa `--curva-salida`; lo que ya está en pantalla y se mueve, `--curva-mover`. El giro da una vuelta en `--d-giro` y se queda quieto con movimiento reducido. `--espera-lenta` (400 ms) es lo que se aguarda antes de mostrar "Guardando" o un esqueleto.

**La regla del sello.** El sello "HECHA" cae y asienta, sin rebote, `--retraso-sello` después de la casilla, y solo en la fila que se marcó a la vista: la que ya llegó hecha se pinta quieta. Marcado con el teclado aparece sin animación y, con movimiento reducido, solo funde.

## Do's and Don'ts

### Do:

- Do mantener la fila en su lugar al completarla y darle su sello.
- Do acompañar todo color con forma, palabra o icono.
- Do usar mono solo para registros tecleados.

### Don't:

- Don't usar ámbar fuera de lo atrasado ni rojo fuera de los errores.
- Don't poner franjas de color gruesas a un lado de filas o avisos; la categoría va en el jinete del canto.
- Don't usar cremas cálidos ni blanco puro como fondo.
- Don't poner rótulos o "eyebrows" encima de los encabezados.
- Don't dar color propio a "pospuesta" u "omitida", ni pintar de rojo un botón de eliminar.
- Don't dejar vacía la columna de la casilla: si no se puede marcar, va la ficha o la casilla anulada.
