# Maqueta: varios responsables y equipo entero (2026-12-02)

Esta maqueta propone cómo se ve una actividad que está a cargo de **varias personas** o de **todo el equipo**. Es la Tarea 8 (Parte B) del plan. La especificación es `docs/superpowers/specs/2026-12-01-varios-responsables-design.md`, secciones "Comportamiento" e "Interfaz".

Raul la aprueba antes de tocar `web/src`.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. Es la portada, con:
  - los iconos y las fichas nuevas;
  - la regla del texto compacto;
  - los enlaces a cada pantalla.
- **De dónde salen los estilos:** las pantallas usan los estilos reales de la app (`web/src/estilos`) y sus fuentes (`web/node_modules/@fontsource`). Lo nuevo está en `maqueta.css` y marcado con comentarios `NUEVO` en el HTML. No se agregaron tokens ni colores.
- **Los datos:** el miércoles 2 de diciembre de 2026.
  - **Equipo Soporte:** Marta Vega (jefa), Ana Ruiz, Iván Soto, Luis Mora y Rosa Díaz.
  - **Equipo Sistemas:** Diego Robles, Carla Núñez y Pablo Ortiz.
  - **Administración:** Elena Campos.
  - **Las actividades:**

    | Actividad | A cargo de |
    |---|---|
    | Verificar respaldo nocturno | 4 personas: Ana, Iván, Luis y Rosa. Hoy la hizo Iván a las 08:05 |
    | Revisar la cola de tickets sin asignar | Todo el Equipo Soporte. Atrasada desde el 27 de noviembre |
    | Actualizar inventario de impresoras | Solo Ana |
    | Revisar alertas del antivirus | 3 personas: Ana, Iván y Luis |
    | Preparar el reporte semanal de soporte | Marta y Rosa |
    | Cambiar contraseñas de impresoras | Solo Luis. Atrasada |
- **Capturas:** están en `capturas/`, en página completa, a 375 px (claro, y oscuro en `nueva`, `hoy`, `hoy-equipo`, `semana` y `detalle`) y a 1 280 px.
  - Ninguna se desborda a lo ancho a 375 px. Se revisó con un script que mide cada elemento.
  - La barra inferior del celular queda a media página porque es fija, igual que en las capturas de la app.
  - Se sacaron con el Edge instalado (Playwright con `channel: "msedge"`). El Chromium de Playwright no está descargado y no se bajó nada.

## Pantallas

| Archivo | Qué muestra |
|---|---|
| `nueva.html` | Nueva actividad de la jefa: "Personas" con tres elegidas (Ana, Iván, Luis), "3 elegidas" y la ayuda |
| `nueva-equipo.html` | Nueva actividad de la jefa: "Todo el equipo" elegido, con su ayuda |
| `nueva-admin.html` | Nueva actividad de la administración: "Equipo" arriba (Equipo Sistemas) y el error "Elige al menos una persona." al intentar guardar sin nadie |
| `editar-elegir.html` | Editar, primer paso. El texto de "Desde una fecha en adelante" dice ahora "Quién la lleva, …" |
| `editar.html` | Editar desde el jue 3 dic: se suma a Luis. Una nota dice qué pasa con lo anterior y a quién le llega aviso |
| `hoy.html` | Hoy de Ana (miembro). Tiene cuatro filas: una propia sin cambios, una compartida pendiente ("con Iván y Luis"), una compartida hecha por otro ("Hecha 08:05" y "por Iván") y una del equipo, atrasada, con la anotación de siempre |
| `hoy-equipo.html` | Hoy de la jefa en «Todo el equipo»: fichas de una persona, de varias ("AR" en pila y "+3") y filas compartidas con ella. Cada compartida sale una sola vez |
| `semana.html` | Semana de la jefa en «Todo el equipo»: mini tarjetas con ficha de persona, de varias ("AR +2") y de equipo (icono) |
| `dia.html` | Día de Ana: bloques de una compartida, de una del equipo y de una propia |
| `detalle.html` | Detalle de una compartida: "A cargo de: Ana Ruiz (tú), Iván Soto y Luis Mora · Equipo Soporte", y en el historial, "Completó Iván Soto" |
| `detalle-equipo.html` | Detalle de una del equipo: "A cargo de: Todo el equipo · Equipo Soporte" |
| `seguimiento.html` | Historial de la jefa en «Todo el equipo»: el responsable con el texto compacto y "por Iván" junto al sello |

## Qué cambia

| | Antes | Después |
|---|---|---|
| Formulario, quién | Lista "Responsable" con "Yo (nombre)" y cada persona | "A cargo de": dos opciones grandes, **Personas** (casillas de 44 px, "Tú" primero, "3 elegidas") y **Todo el equipo** |
| Formulario, administración | La lista "Responsable" agrupada por equipo | Arriba "Equipo" (lista desplegable); debajo, las personas de ese equipo |
| Formulario, nadie elegido | No pasaba (la lista siempre tenía a alguien) | Error de campo "Elige al menos una persona." con icono, y las cajas con borde de error |
| Editar, primer paso | "Regla, hora, duración, responsable y arrastre." | "Quién la lleva, regla, hora, duración y arrastre." |
| Editar, cambiar quién | Cambiar el responsable cortaba la serie, sin decirlo | Igual, y una nota lo dice: desde cuándo, cómo queda lo anterior y a quién le llega aviso |
| Fila propia compartida | (no existía) | Dato con el icono de dos personas: "con Iván y Luis" |
| Fila del equipo | (no existía) | Dato con el icono de tres personas: "Equipo Soporte" |
| Fila hecha por otro | "Hecha 08:05" | "Hecha 08:05 por Iván" (el sello no cambia; "por Iván" va en tinta 2, fuera del sello) |
| Ficha de solo lectura, varias | (no existía) | Iniciales de la primera sobre una pila de fichas y "+N" tecleado debajo |
| Ficha, todo el equipo | (no existía) | El icono de equipo dentro de la ficha |
| Detalle, ficha de datos | "Responsable: Sofía Jefa (tú) · Equipo Soporte" | "A cargo de: Ana Ruiz (tú), Iván Soto y Luis Mora · Equipo Soporte", con una línea que explica que es compartida |
| Historial del detalle | "Completó Sofía Jefa" | Igual: "Completó Iván Soto" (ver la decisión 7) |
| Seguimiento | "Responsable" con icono de persona | El mismo texto compacto de Hoy, y "por Iván" junto al sello |

## Decisiones

Las marcadas con *(mía)* no venían en el encargo, o lo afinan.

1. **"A cargo de" con dos opciones grandes.** Son las mismas `.alternativa` de Editar ("Toda la actividad" / "Desde una fecha"). La lista de personas vive **dentro** de la opción "Personas", igual que "Desde" vive dentro de "Desde una fecha en adelante". Así, elegir "Todo el equipo" esconde la lista sin dejar un hueco.
2. **El texto de cada opción** *(mía)*:
   - "Personas": "Tú, una o varias personas de Equipo Soporte."
   - "Todo el equipo": "Equipo Soporte: hoy son 5 personas."

   La cifra de hoy ayuda a entender que la lista no queda fija: cambia con el equipo.
3. **La cuenta "3 elegidas"** va tecleada (mono), a la derecha del nombre del equipo, sobre una regla. También se anuncia en una región viva. Por defecto solo está marcada quien crea.
4. **Las ayudas** van bajo el bloque, con el icono de lo que describen:
   - con 2 personas o más: "Cualquiera de las 3 personas puede marcarla y queda hecha para todas. Editarla o eliminarla, solo tú." *(mía: la segunda frase ya existe hoy cuando se asigna a otro, y se conserva)*;
   - con una sola persona que no es quien crea, queda la ayuda de hoy ("Iván podrá completarla…");
   - con todo el equipo: "La verá cada día quien esté en el equipo, también quien entre después. Cualquiera puede marcarla y queda hecha para todo el equipo."
5. **La administración** *(mía)*:
   - El "Equipo" de arriba ofrece también "Ninguno: solo tú (Elena Campos)", porque una cuenta sin equipo solo puede ser la única responsable.
   - Una ayuda avisa que cambiar de equipo quita a las personas marcadas y la categoría. Hoy, cambiar de responsable a otro equipo ya limpia la categoría.
6. **El texto compacto** *(mía, sobre la propuesta)*:
   - Con varias personas se usan los nombres de pila.
   - De **2 o 3** personas se ven todos los nombres ("Ana, Iván y Luis"); desde **4**, dos y "+N" ("Ana, Iván +2").
   - "Tú" va siempre primero ("Tú y Rosa").
   - Viendo lo propio, la lista va sin "Tú" y empieza con "con" ("con Iván y Luis").
   - Una sola persona sigue con el nombre completo, como hoy.
   - El lector de pantalla oye la lista completa: "A cargo de Ana Ruiz, Iván Soto y Luis Mora", o "A cargo de todo el equipo: Equipo Soporte".
7. **"Hecha por"** *(mía)*:
   - En la fila y en Seguimiento, junto al sello: "Hecha 08:05 por Iván". Va solo si la marcó otra persona.
   - En el historial del detalle se queda "Completó Iván Soto", que ya existe. El sello de al lado ya dice "Hecha", así que "Hecha por Iván Soto" lo repetiría.
8. **La pila de fichas** *(mía)*:
   - Para varias personas, la ficha lleva las iniciales de la primera y, detrás, asoma otra ficha corrida 3 px. Es el kárdex: varias tarjetas en el mismo lugar.
   - No es una sombra: es un borde y un fondo de tarjeta, y en alto contraste pasa a `CanvasText`.
   - En la fila, "+3" va tecleado **debajo**, dentro de los 44 px, porque en el celular el botón de la fila va justo abajo.
   - En la mini tarjeta de la Semana va **al lado**: "AR +2".
9. **Iconos nuevos, de autor:**
   - **dos personas**, la de atrás asomando, para varias;
   - **tres personas** en hilera, para el equipo.

   Tienen el mismo trazo de 1.75 y las mismas puntas redondas que "Cuenta". Van en tinta 3, como el de persona. Se distinguen por la forma (una, dos o tres cabezas), no por el color. El icono `equipos` que ya existe es una computadora, por eso no se usó.
10. **En el bloque del Día** *(mía)*, el icono de varias o de equipo encabeza el título. Así se ve también en el bloque corto, que no muestra la hora. El texto compacto va en la línea de la hora cuando cabe.
11. **En el detalle**, bajo los nombres, una línea en `dato`:
    - "Cualquiera de las 3 personas la marca y queda hecha para todas.";
    - en uno del equipo: "Quien esté en el equipo cada día; hoy son 5 personas. …".
12. **Al cortar la serie** *(mía)*, la edición lo explica con una nota informativa (no ámbar): "Desde el jue 3 dic la llevan Ana, Iván y Luis. Hasta el mié 2 dic queda como estaba: Ana e Iván. A Luis Mora le llega un aviso." Responde lo que pregunta quien edita: qué pasa con lo de antes y a quién se le avisa (la especificación: solo a quien se agrega).
13. **Las reglas de siempre se mantienen:**
    - el ámbar solo en la anotación de atraso y en Atrasadas;
    - el sello azul solo en "Hecha";
    - nada se dice solo con color;
    - las casillas, de 44 px;
    - el foco, el de la app.

## Lo que encontré al armarla

- **La ficha con el icono de equipo casi no sale en Hoy.** En una tarea del equipo entero, la jefa es del equipo y la puede marcar, y la administración puede resolver todo. Por eso en `hoy-equipo.html` esa fila lleva casilla, no ficha. La ficha de equipo sí se ve en la Semana, que pone la ficha cada vez que se ve a otros. Lo mismo pasa con una compartida que incluye a la jefa: casilla, y la lista dice "Tú y Rosa".
- **El nombre del equipo ya empieza con "Equipo"** ("Equipo Soporte"). Por eso el detalle dice "Todo el equipo · Equipo Soporte" y no "Todo el equipo Soporte", que tendría que recortar el nombre.
- **"Hecha 08:05 por Iván" a 375 px** cabe justo en un renglón. Con un nombre largo, "por …" baja al renglón siguiente, alineado con el sello.

## Preguntas para Raul

1. ¿Te sirve la **pila de fichas** con "+N" para varias personas (recomendado), o prefieres solo "AR +2" en texto, sin la ficha de atrás?
2. **Texto compacto:** ¿todos los nombres hasta 3 y "+N" desde 4 (recomendado), o siempre dos nombres y "+N" ("Ana, Iván +1")?
3. ¿"**por Iván**" junto al sello en Hoy y en Seguimiento (recomendado), o solo en el detalle?
4. **Equipo:** ¿"Todo el equipo · Equipo Soporte" está bien, o quieres quitar "Equipo" del nombre de los equipos para poder decir "Todo el equipo Soporte"?
5. **Administración:** ¿la opción "Ninguno: solo tú" en el selector de Equipo te parece bien para asignarse a sí misma?

## Aprobación (2026-12-02)

Raul aprobó la maqueta con estas respuestas a las dudas. Mandan sobre lo que dibuja la maqueta:

1. **Varias personas en la ficha de solo lectura:** solo "AR +2" en un renglón, como en la Semana. No va la pila de fichas.
2. **Texto compacto:** todos los nombres de pila hasta 3 personas; desde 4, dos y "+N".
3. **"por Iván":** se muestra en Hoy y en Seguimiento, junto al sello, cuando la marcó otra persona. En el detalle se queda "Completó Iván Soto".
4. **Opción del equipo en el formulario:** "Todo Equipo Soporte". En las filas, "Equipo Soporte".
5. **Administración:** se queda la opción "Ninguno: solo tú" en el selector de Equipo.
