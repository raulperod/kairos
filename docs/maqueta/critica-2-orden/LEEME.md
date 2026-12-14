# Maqueta de la crítica 2, orden (2026-12-01): Administración ordenada y la fila sin ruido

Esta maqueta propone cómo se ven dos cambios:

- **Administración** con saltos arriba, la Bitácora a un toque, las cuentas agrupadas por equipo y solo las etiquetas fuera de lo normal;
- **la fila de actividad** sin "Media" y con "Asignada por …" convertido en un icono.

Raul la aprueba antes de tocar `web/src`. La especificación es `docs/superpowers/specs/2026-12-01-administracion-y-fila-design.md`. El plan es `docs/superpowers/plans/2026-12-01-administracion-y-fila.md`, Tarea 1. No hay cambios en la API: todo lo que se usa ya llega.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. Es la portada, con los enlaces a las dos pantallas y el icono nuevo junto al de antes. Las pantallas usan los estilos reales de la app (`web/src/estilos`) y sus fuentes (`web/node_modules/@fontsource`). Lo nuevo está en `maqueta.css` y marcado con comentarios `NUEVO` en el HTML. No se agregaron tokens.
- **Qué muestra:**
  - `administracion.html`: la administración de Adriana Auditora, con 2 equipos con cuentas (Operaciones y Soporte) y 9 cuentas. Hay una cuenta inactiva (Mario Miembro), una bloqueada (Paula Notifica), una sin verificación en dos pasos (Rocío Ávila) y otra que debe cambiar su contraseña (Administradora Prueba), entre cuentas normales. Hay un tercer equipo, vacío, con un nombre largo ("Equipo de Atención a Sucursales del Norte"): solo sirve para probar que "Cambiar nombre" no baja de renglón a 375 px.
  - `hoy.html`: el Hoy de Lucía Miembro, con su jefa Sofía Jefa, el martes 1 de diciembre. Tiene una fila Alta, una Baja, dos Media (que ya no lo dicen) y una propia sin asignar ni categoría, para ver una fila sin datos.
- **Capturas:** están en `capturas/`, en página completa:
  - "después": `administracion-375-claro`, `administracion-375-oscuro`, `administracion-1280-claro`, `hoy-375-claro` y `hoy-375-oscuro`;
  - el icono de cerca: `hoy-fila-detalle-claro` y `hoy-fila-detalle-oscuro` (a 3×);
  - "antes": las mismas pantallas de la app de hoy, con el prefijo `antes-` (copiadas de `.superpowers/capturas/fotos`).
  - Ninguna se desborda a lo ancho a 375 px. En Administración la barra inferior del celular queda a media página porque es fija, igual que en las capturas de la app. Hoy se sacó con una ventana de 1 000 px de alto para que la barra no tape la última fila.

## Qué cambia

Los datos del "antes" no son idénticos: ahí hay 4 equipos y 12 cuentas; aquí, 3 equipos y 9 cuentas. Por eso conviene comparar por fila y por distancia, más que por el alto total.

| | Antes | Después |
|---|---|---|
| Orden de las secciones | Equipos, Cuentas, Categorías, Bitácora | Saltos y Bitácora, Cuentas, Equipos, Categorías |
| Llegar a la Bitácora (375 px) | Al fondo, a unos 3 000 px | Arriba, a unos 150 px: un toque |
| Alto de una cuenta normal (375 px) | Unos 180 px: nombre, correo, papel, etiquetas y "Editar" en su propia línea | 88 px: nombre, correo y papel; "Editar" a la derecha del nombre |
| Alto de una cuenta normal (1 280 px) | Unos 128 px, 4 líneas | 69 px, 2 líneas: nombre y correo, y el papel |
| Cuenta con excepciones (375 px) | Igual que las normales | 120 px con una etiqueta; 148 px con dos (inactiva y sin verificación) |
| Etiquetas | "Activa" y "Verificación en dos pasos" en todas | Solo "Inactiva", "Debe cambiar contraseña", "Sin verificación en dos pasos" y "Bloqueada" |
| Equipo de la cuenta | En la línea del papel: "Miembro · Equipo Soporte" | En el subtítulo del grupo |
| Alto de la página (375 px) | 3 227 px con 12 cuentas | 2 460 px con 9 cuentas y 3 categorías |
| Alto de la página (1 280 px) | 2 445 px | 2 000 px |
| "Cambiar nombre" con nombre largo (375 px) | Baja a su propio renglón | Se queda en el renglón; el nombre se parte en dos |
| Categorías | Arranca en el primer equipo, aunque esté vacío ("0 de 30") | Arranca en el primer equipo con categorías (Equipo Soporte, 3 de 30) |
| Prioridad "Media" en la fila | Se ve y se anuncia | No se ve ni se anuncia; "Alta" y "Baja" siguen con sus barras |
| "Asignada por Sofía Jefa" | Icono de bandeja con flecha y el texto, en su propio renglón | Solo el icono nuevo, primero en los datos, con nombre accesible y `title` |
| Alto de una fila de Hoy (375 px) | Unos 125 a 130 px | 104 px |

## El icono de "asignada"

- **La forma:** una persona (cabeza y hombro) y, a su derecha, la flecha que sale de ella. Quiere decir "te la pasó alguien".
  - En 24 × 24: `<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.6 3.6-5.5 6.5-5.5 1.6 0 3 .5 4.2 1.5"/><path d="M15 17.5h6M18.5 15l2.5 2.5-2.5 2.5"/>`.
  - La flecha es la misma de "Pospuesta" (`M15 17.5h6M18.5 15l2.5 2.5-2.5 2.5`). El trazo y las puntas son los de `.icono`.
- **Cómo se distingue:**
  - de "descargar", porque no hay bandeja ni flecha hacia abajo;
  - de "Responsable" (la persona sola, centrada), por la flecha y porque la persona va corrida a la izquierda.
- **Color:** `tinta-3`, como el de antes y el de Responsable.
- **Accesibilidad:** el SVG sigue `aria-hidden`. Lo envuelve un `<span role="img" aria-label="Asignada por Sofía Jefa" title="Asignada por Sofía Jefa">`. El lector lo oye una vez, y el ratón ve el nombre al pasar. El nombre visible queda en el detalle.

## Decisiones

1. **Los saltos se quedan también a 1 280 px.** En Mi cuenta se ocultan porque la página cabe. Aquí no cabe (2 000 px), y en el mismo renglón vive el acceso a la Bitácora, que no puede desaparecer.
2. **La Bitácora es un enlace a otra página, no un salto.** Va junto a los saltos, con la misma forma, pero lleva el icono del documento y la flecha a la derecha. Queda fuera del `nav` "En esta página". A 375 px baja a un segundo renglón: los cuatro no caben en 309 px.
3. **El orden de los grupos:** "Administración" primero y luego los equipos por nombre, como propone la especificación. Por eso Operaciones va antes que Soporte. Dentro de cada grupo, el orden de hoy (alfabético). Un equipo sin cuentas no forma grupo.
4. **El subtítulo del grupo** es `cuenta__subtitulo` de Mi cuenta: dato, fuerte, tinta 2. Debajo del título "Cuentas" se lee como un nivel menos.
5. **Nombre y correo en una línea cuando caben.** A 1 280 px la cuenta ocupa dos líneas. A 375 px el correo baja solo, y la cuenta queda en tres líneas cortas. Lo que más altura ahorra es que "Editar" ya no tiene renglón propio: va arriba a la derecha, con su área táctil de 44 px.
6. **La cuenta inactiva** conserva el nombre en tinta 3 y la etiqueta punteada. Si además no tiene verificación, lleva las dos etiquetas: no se esconde nada que la administración deba ver.
7. **El icono de "asignada" va primero en los datos de la fila,** antes de la prioridad. Al final quedaba solo en un renglón cuando la fila trae "Baja" y una categoría larga. Primero, lo que se parte es la categoría, que es una palabra.
8. **Una fila sin datos** (media, sin categoría, propia) queda solo con título y registro. Se ve limpia y no hace falta nada más.
9. **Las filas de Categorías no se tocaron:** a 375 px "Editar" y "Eliminar" siguen bajando a su renglón, como hoy. Queda fuera de esta especificación.

## Lo que hay que vigilar

- **Sin "Media" ya no se ve que una actividad es media.** Una fila sin barras ahora significa "media", y eso hay que aprenderlo. El detalle y el formulario la siguen mostrando.
- **La persona con flecha puede leerse como "compartir con alguien"**, en el sentido contrario. Con el `title` y el detalle se resuelve, pero se dibuja más chico que la palabra que reemplaza.

## Preguntas para Raul

1. ¿Te sirve el icono de la persona con la flecha (recomendado), o prefieres otro, por ejemplo la persona sola con un punto?
2. ¿Dejamos los saltos y la Bitácora visibles también en escritorio (recomendado), o en escritorio solo el acceso a la Bitácora?

## Aprobación

Aprobada por Raul el 2026-12-01, tal como está: saltos con la Bitácora aparte, cuentas agrupadas por equipo con etiquetas solo de excepción, y en la fila sin "Media" y con el icono de persona con flecha para "asignada".
