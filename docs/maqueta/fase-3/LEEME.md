# Maqueta de la fase 3 (Kairos 1.2: Seguimiento)

Maqueta estática (HTML y CSS) de las pantallas nuevas de la fase 3, para que Raul la apruebe
antes de programarlas (Tarea 11). No rediseña: extiende "la charola de kárdex" de las fases
1 y 2 (`DESIGN.md`) con la marca nueva (`web/src/componentes/Marca.tsx`).

## Cómo abrirla

Doble clic en `index.html`; no necesita servidor ni red. La barra oscura de arriba es de la
maqueta: tema, vista (celular a 390 px o escritorio), fuentes y un salto a cada sección.
Responden "Periodo y filtros", los atajos del periodo y "Ver cifras".

Acepta parámetros: `index.html#solo=estadisticas&vista=escritorio&tema=oscuro`. `solo` =
`historial`, `estadisticas`, `bitacora`, `barra`, `piezas` o `pdf`. Con `&captura` se quita
la barra de la maqueta (así se hicieron las capturas).

Archivos:

- `maqueta.css`: importa `../fase-2/maqueta.css` (que trae `../tokens.css` y la fase 1) y
  agrega solo lo nuevo. Copia de producción la marca y su tamaño en la barra. Las fuentes
  salen de `web/node_modules/@fontsource` (las mismas de la aplicación); sin CDN. Si el
  repositorio no tiene `npm install`, se ven las de respaldo.
- `index.html`: seis secciones con datos de ejemplo neutros (Equipo Sistemas; hoy es martes
  17 de noviembre de 2026, como en la fase 2). Ningún campo que la API no dé: las filas
  salen de `FilaSeguimiento`, las cifras de `Estadisticas` (cuadran entre sí: total, semanas,
  meses, personas y categorías suman lo mismo) y la bitácora de `EntradaBitacora`.
- `capturas/`: cada sección a 375 px y 1 280 px, en claro y oscuro (24 imágenes), tomadas
  con Playwright y Edge (`channel: "msedge"`, `locale: es-MX`).

Ningún token nuevo ni color nuevo. El PDF usa los valores del tema claro escritos como
color de impresión (blanco de papel), porque jsPDF no lee variables CSS.

## Qué muestra cada sección

| Sección | Qué se ve |
|---|---|
| A · Historial | Un jefe viendo a todo el equipo en "Este año" (1 984 fechas: aviso de las 500 más recientes). Lista por fecha con hecha a tiempo y tarde, pendiente, pospuesta, atrasada, omitida con motivo y una actividad eliminada. Abajo, un miembro buscando "respaldo" con estado "Tarde" y los filtros abiertos. |
| B · Estadísticas | El mismo jefe, del 1 sep a hoy: resumen en frase, a tiempo contra tarde, por semana y por persona con sus tablas abiertas, por mes, por categoría y rachas. El botón de PDF está en "Generando…". |
| C · Bitácora | La administradora en la bitácora de los últimos 7 días, y el enlace desde Administración. |
| D · Barra | Seis destinos a 320 y 336 px, cinco de un miembro a 320 px, la barra superior completa a 1 280 px y la compacta a 800 px, con lo medido escrito debajo. |
| E · Piezas | Descargar en sus tres estados; historial cargando, vacío sin filtros, vacío con filtros y con error; rango de fechas inválido; estadísticas con texto o estado puestos y un periodo sin datos. |
| F · PDF | Primera página del reporte, tamaño carta vertical. |

## Decisiones de diseño

### 1. Seguimiento: filtros arriba, pestañas abajo

"Seguimiento" tiene el encabezado de pantalla, la hoja de filtros, una línea con el resultado
("1 984 fechas de actividad") y los botones de descarga, y luego las pestañas Historial y
Estadísticas unidas a su charola. Es el mismo orden del calendario (el periodo arriba de Día,
Semana y Mes): los filtros valen para las dos pestañas y para las descargas, y viven en la
URL. Usa el ancho del calendario (76 rem) y lleva el portaetiqueta del alcance.

**Filtros.** "Buscar" siempre a la vista. Periodo con cinco atajos (botones de 44 px; el
elegido con marco interior sobre el tinte de acción, como los colores de categoría) y Desde
y Hasta; Categoría y Estado como listas nativas. En celular, periodo, categoría y estado se
pliegan tras "Periodo y filtros" (con cuántos hay puestos) y debajo queda el resumen en
texto; en escritorio, todo a la vista.

### 2. Historial: el libro de registro

Una lista por fecha efectiva, de lo más reciente a lo más antiguo. Cada renglón conserva la
geometría de la tira (jinete, columna de 44 px, margen tecleado, cuerpo), pero como aquí no
se marca nada, la columna de la casilla lleva el **glifo del estado** de la fase 2 (cuadro
lleno con palomita, cuadro vacío, reloj, cuadro punteado): no queda vacía y se recorre con
la vista. El estado se dice además con palabra: sello "Hecha 08:12" (con fecha si fue otro
día) y "A tiempo" o "Tarde"; "Pendiente"; "Atrasada" en ámbar; sello punteado "Omitida".
Pospuesta: la fecha original tachada al margen y la anotación de la fase 2. Todo el renglón
abre el detalle en esa fecha (`?fecha=`). En escritorio el estado pasa a su propia columna,
alineada como en un libro de registro; en celular va en una línea bajo el título.

Lo encontrado por el texto se marca con el tinte de acción y un subrayado (no solo color),
también dentro de un comentario o motivo, para que se entienda por qué apareció.

Una actividad eliminada sigue en el historial (decisión 4 del plan), sin enlace y con la
etiqueta punteada "Actividad eliminada".

**Más de 500.** Una nota informativa arriba ("Se muestran las 500 más recientes de 1 984.
Para ver las demás, acota el periodo o los filtros. El Excel y el PDF sí llevan todas.") y
una línea al final de la lista. No es ámbar: no es un atraso.

### 3. Estadísticas: frase arriba y renglones de cumplimiento

- **Resumen en frase**, como el de Hoy, sin el patrón de cifra grande con etiqueta: "El
  equipo cumplió el **89 %**: completó **429 de 481** fechas, 36 de ellas tarde." Debajo, lo
  que no entra en la cuenta: sin resolver y omitidas. Sin datos dice "Sin datos", nunca 0 %.
- **Renglones de cumplimiento** para semana, mes, persona y categoría: barras horizontales,
  una por renglón, con la etiqueta tecleada a la izquierda y la cifra a la derecha. El largo
  de la barra es lo que contaba (esperadas menos omitidas) y lo lleno es lo completado: lo
  lleno **es** el porcentaje. A tiempo es lleno en la tinta del sello (lo hecho), tarde es
  rayado en la misma tinta y sin resolver es hueco. Tres formas, no tres colores; ni ámbar
  (tarde ya está resuelta) ni rojo. Así caben a 320 px sin girar etiquetas y se leen igual en
  pantalla, en el PDF y en blanco y negro.
- **A tiempo contra tarde**: una sola cinta del total, con sus cifras al pie.
- **Cada gráfica con su tabla**: la tabla está siempre en el documento (para lector de
  pantalla); "Ver cifras" la muestra. En celular la tabla se desliza dentro de su caja, con
  la primera columna fija; la página nunca se desliza de lado.
- **Por persona** aparece solo en alcance de equipo.
- **Rachas**: un libro de renglones (título, responsable, "58 días"); la que llegó al tope dice
  "más de un año".
- La semana y el mes en curso llevan la etiqueta en tinta de acción ("16 nov–hoy") y una nota
  explica por qué bajan: lo de hoy ya cuenta aunque siga a tiempo.

### 4. Descargar Excel y PDF

Dos botones secundarios con icono, en la línea del resultado. Al generar, el mismo botón
conserva el foco (`aria-busy` y `aria-disabled`, no `disabled`), cambia el icono por un giro
y dice "Generando…"; una región viva lo anuncia. El error va justo debajo de los botones, como
el de un campo, enlazado al botón. En celular, los dos botones se reparten el ancho.

### 5. Bitácora

En Administración, un enlace "Ver la bitácora" (solo la administración). La pantalla tiene
el enlace de vuelta "‹ Administración", filtros de periodo (7 días por defecto), persona y tipo, y las
entradas agrupadas por día: hora al margen, icono del tipo y una frase con quien actúa en
negrita. Las actividades se nombran por número (la bitácora no guarda títulos) y llevan
enlace solo si existen. Entrada rechazada y cuenta bloqueada se distinguen con icono en
tinta plena, negrita y subrayado, sin rojo: el rojo es solo para errores de la aplicación.
Al final, "Cargar más" con cuántas se ven.

### 6. La barra con "Seguimiento"

Medido en Edge con Atkinson (sección D; la maqueta escribe la medida debajo de cada barra):

- **Celular, seis destinos (jefes y administración).** Con el relleno de la fase 2 no caben.
  Con 2 px a cada lado de la palabra y el bloque de "Nueva" a 40 px (su área sigue en 44)
  caben desde **336 px**, sin cortar ni abreviar nada: a 336 px, 44·69·81·46·48·48 px; a
  375 px, 44·77·91·53·55·55. **A 320 px no caben: faltan 2 px.** Propuesta: por debajo de
  336 px, "Admin." sale de la barra y la administración se abre desde Cuenta (D1).
- **Celular, cinco destinos (miembro):** caben a 320 px (44·76·90·56·54).
- **Escritorio.** Con seis destinos la barra superior completa (marca, destinos, nombre, tema
  y "Cerrar sesión") choca hasta unos 1 200 px. Propuesta: completa desde 1 280 px (80 rem);
  entre 768 y 1 280 px el bloque de la persona vive en Cuenta, como en celular, y "Nueva" y
  "Admin." usan su texto corto (D5). El nombre largo se corta con puntos suspensivos.

### 7. PDF

Carta vertical con márgenes de 0.6 in y Helvetica (decisión 8 del plan). Cabecera con la
marca en una tinta y, a la derecha, título, equipo, de quién y periodo; luego filtros y
"Generado", la frase de resumen, cuatro casillas de cifras, las dos gráficas con las mismas
formas de la pantalla (renglones por semana; cinta a tiempo contra tarde, con una tabla
corta por persona debajo) y la tabla de actividades (encabezado en tinta, renglones alternos)
con "Página n de m" al pie.

## Accesibilidad comprobada

- Medido en Edge en las 24 capturas y además a 320 px: sin desborde horizontal de la página
  y todo lo interactivo de 44 px o más. Única excepción: el enlace del título de un renglón
  del historial mide 23 px de alto, pero todo el renglón es su área de toque (como el bloque
  del Día en la fase 2).
- Contraste: solo pares de tokens ya medidos en las fases 1 y 2 (texto en `tinta`,
  `tinta-2`, `impresa`, `exito` y `aviso` sobre `tarjeta`, `charola`, `tarjeta-alzada` e
  `impresa-tinte`, todos 4.5:1 o más en los dos temas). Las formas de las gráficas son
  marcas, no texto: `exito` y `tinta-3` sobre `tarjeta` pasan de 3:1 en los dos temas.
- Nada solo con color: estados con glifo y palabra; series de las gráficas con forma, clave
  con palabra, cifra al final y tabla; lo encontrado con subrayado; categoría con nombre.
- Foco visible en todo (el renglón del historial dibuja el anillo por dentro); con
  `prefers-reduced-motion` el giro de "Generando…" se detiene.
- Detector de `impeccable`: avisa de la Helvetica del PDF (intencional, documentada) y de
  interlineado justo en la frase de resumen (es el token `--interlinea-justa` de Hoy).

## Preguntas abiertas para Raul

1. **Categoría sin series en el periodo, en el encabezado del reporte.** Si se filtra por una
   categoría que no tiene ninguna actividad en el periodo, el encabezado del Excel y del PDF
   dice "Categoría: n.º {id}" en vez del nombre, para no revelar el nombre de categorías de
   otro equipo. ¿Te parece bien, o prefieres "Categoría: (sin actividades en el periodo)"?
2. **Barra de seis a 320 px**: ¿apruebas que por debajo de 336 px "Admin." salga de la barra
   y se abra desde Cuenta? Alternativa: dejar siempre "Admin." en Cuenta en celular (barra de
   cinco para todos), más simple y sin cambio según el ancho.
3. **Barra superior entre 768 y 1 280 px**: ¿de acuerdo con pasar nombre, tema y "Cerrar
   sesión" a Cuenta y usar "Nueva" y "Admin." en corto? Cambia también lo que hoy ve un
   miembro en esos anchos.
4. **Gráficas en renglones horizontales** en lugar de columnas con línea de porcentaje (como
   dice la Tarea 14). Ventajas: lo lleno es el porcentaje, caben a 320 px y son iguales en el
   PDF. Se pierde ver la tendencia como línea. ¿Renglones, o columnas con línea en escritorio?
5. **"Ver cifras"**: ¿las tablas ocultas hasta pedirlas (como en la maqueta), o siempre a la
   vista bajo cada gráfica?
6. **Filtros arriba de las pestañas**, comunes a Historial y Estadísticas (como el periodo del
   calendario). ¿Bien, o los quieres dentro de cada pestaña?
7. **"Tarde" en la tinta del sello, rayada**, y no en ámbar: el ámbar sigue siendo solo
   "atrasada" (lo que no se ha hecho). ¿De acuerdo?
8. **Entrada rechazada y cuenta bloqueada sin rojo** en la bitácora (icono, negrita y
   subrayado). ¿Las quieres más llamativas?
9. **Botón "Generando…"**: dice solo "Generando…" (lo pide el plan). ¿Prefieres "Generando el
   Excel…" y "Generando el PDF…", que se distinguen mejor cuando se generan los dos?
10. **PDF**: además de lo que pide el plan, puse una tabla corta "Por persona" junto a la
    cinta. ¿La dejamos o la quitamos?
11. **Racha en el tope**: "más de un año". ¿O "366 días o más"?

## Lo que la maqueta no fija

- La paleta exacta que ECharts recibirá: los mismos tokens (`--exito`, `--tinta-3`, `--campo`)
  leídos con `getComputedStyle`; la textura de "tarde" va como `decal`.
- La segunda hoja y las siguientes del PDF: repiten el encabezado de la tabla y el pie.
- Las frases exactas de cada acción de la bitácora (las fija `describirEntrada`, Tarea 16).

## Aprobación (2026-11-14)

Raul aprobó la maqueta con estas respuestas a las preguntas abiertas:

1. "Categoría: n.º {id}" se queda tal cual.
2. Por debajo de 336 px, "Admin." sale de la barra y la administración se abre desde Cuenta.
3. Entre 768 y 1 280 px, el nombre, el tema y "Cerrar sesión" pasan a Cuenta; "Nueva" y "Admin." en texto corto. Desde 1 280 px, la barra completa.
4. Gráficas en renglones horizontales (lo lleno es el porcentaje), también en escritorio.
5. Las tablas de cifras van tras "Ver cifras".
6. Filtros comunes arriba de las pestañas Historial y Estadísticas.
7. "Tarde" en la tinta del sello y rayada, sin ámbar.
8. En la bitácora, rechazos y bloqueos con icono, negrita y subrayado, sin rojo.
9. El botón dice "Generando el Excel…" o "Generando el PDF…".
10. La tabla "Por persona" se queda en el PDF.
11. La racha que llega al tope dice "más de un año".
