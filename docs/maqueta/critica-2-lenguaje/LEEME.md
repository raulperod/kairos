# Maqueta de la crítica 2, P2 (2026-12-01): "Atrasada" con un solo sentido y bitácora con nombres

Esta maqueta propone cómo se ven tres cambios:

- el glifo y la palabra de **"Sin resolver"**;
- el resumen del día en el Calendario;
- la bitácora con nombres y el filtro **"Solo cambios"**.

Raul la aprueba antes de tocar `web/src`. La especificación es `docs/superpowers/specs/2026-12-01-atrasada-y-bitacora-design.md`, secciones "Comportamiento" e "Interfaz". La API ya manda dos cosas:

- `situacion: "sin_resolver"` y `?estado=sin_resolver`;
- `nombres: {equipo, categoria, cuenta, actividad}` y el grupo `cambios`.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. Es la portada, con los cinco glifos, las frases del resumen y los enlaces a cada pantalla. Las pantallas usan los estilos reales de la app (`web/src/estilos`) y sus fuentes (`web/node_modules/@fontsource`). Lo nuevo está en `maqueta.css` y marcado con comentarios `NUEVO` en el HTML.
- **Qué muestra:** los datos de la jefa ("Mis actividades") vistos el martes 1 de diciembre de 2026. Todas las pantallas cuentan lo mismo:
  - **Verificar respaldo nocturno:** diaria, **no arrastra**. Lo que no se hizo el 28 y el 29 de noviembre queda *sin resolver*.
  - **Revisar alertas del firewall:** diaria, arrastra. Su racha actual va del 27 al 30 de noviembre: *atrasada*.
  - **Conciliar accesos…:** diaria, arrastra, y se retomó el 22 de noviembre. Del 18 al 21 queda *sin resolver*, del 23 al 30 *atrasada*. Es la que mejor muestra la diferencia.
  - **Reporte semanal:** el 13 de noviembre quedó antes de retomarla el 20: *sin resolver*.
  - **Inventario y certificado:** el inventario es de una sola vez y vencida; el certificado, pospuesta y vencida. Las dos siguen *atrasadas*, porque Hoy las muestra.
- **Pantallas:**

  | Archivo | Qué es |
  |---|---|
  | `mes.html` | Mes de noviembre, con el domingo 29 elegido |
  | `semana.html` | Semana del 23 al 29 de noviembre |
  | `dia.html` | Día, sábado 28 de noviembre |
  | `seguimiento.html` | Historial buscando «conciliar», con los filtros abiertos |
  | `detalle.html` | La conciliación en su fecha del jueves 19, que está sin resolver |
  | `bitacora.html` | La bitácora sin filtros |
  | `bitacora-cambios.html` | La bitácora con «Solo cambios» |

- **Capturas:** están en `capturas/`, en página completa, a 375 px (claro, y oscuro en las principales) y a 1 280 px. Ninguna se desborda a lo ancho a 375 px. La barra inferior del celular queda a media página porque es fija, igual que en las capturas de la app.

## Qué cambia

| | Antes | Después |
|---|---|---|
| Fecha pasada sin hacer que Hoy ya no cuenta | "Atrasada", en ámbar con el reloj hacia atrás | "Sin resolver", en tinta con su propio glifo |
| Fecha de la racha actual o pospuesta vencida | "Atrasada" | "Atrasada", igual |
| Celda del Mes, 29 nov (Verificar respaldo sin hacer) | "4 atrasadas" | "3 atrasadas, 1 sin resolver" |
| Resumen de la Semana | "22 actividades: 7 hechas, 14 atrasadas, 1 omitida" | "22 actividades: 7 hechas, 12 atrasadas, 2 sin resolver, 1 omitida" |
| Leyenda del Mes | Hechas, Pendientes, Atrasadas, Omitidas | Hechas, Pendientes, Atrasadas, **Sin resolver**, Omitidas |
| Filtro Estado de Seguimiento | Sin "Sin resolver" | "Sin resolver", justo después de "Atrasada" |
| Bitácora, categoría | "creó la categoría n.º 3 del equipo n.º 2" | "creó la categoría «Redes» del equipo «Equipo Soporte»" |
| Bitácora, actividad | "editó la actividad n.º 1" | "editó la actividad «Verificar respaldo nocturno»" (con enlace) |
| Bitácora, fecha de actividad | "completó el 1 dic de la actividad n.º 2" | "completó «Revisar alertas del firewall» del 1 dic" |
| Bitácora, lo que ya no existe | "n.º" | "n.º", igual: "eliminó la actividad n.º 7" |
| Bitácora, responsable y equipo en la nota | "Responsable: cuenta n.º 5." | "Responsable: Lucía Miembro." / "Equipo «Sistemas»." |
| "Entrada rechazada" | Negrita y subrayada (parecía enlace) | Negrita, sin subrayado, con la alerta en tinta |
| Ver solo cambios | Tipo: hay que elegir cada grupo | Atajo "Solo cambios" (o "Todos los cambios" en Tipo) |

## El glifo de "Sin resolver"

- **La forma:** el cuadro de la casilla, de trazo continuo, con una raya horizontal al centro. Quiere decir que la casilla quedó en blanco.
  - En 16 × 16: `<rect x="2" y="2" width="12" height="12" rx="2"/><path d="M5.2 8h5.6"/>`.
  - El icono de 24 × 24 que va junto a la palabra: `<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8.5 12h7"/>`.
  - Usa el mismo trazo y las mismas puntas que los otros glifos.
- **Cómo se distingue de los demás:**
  - del reloj hacia atrás (atrasada), porque es otra familia de forma;
  - de *pendiente* (cuadro vacío), por la raya;
  - de *omitida*, porque su borde no es punteado y su raya es horizontal, no diagonal.
- **Color:** `tinta`, sin ámbar.
  - Pendiente va en tinta 2 y omitida en tinta 3. Sin resolver sube a tinta plena porque es algo que no se hizo, pero no pide atención.
- **La palabra lo acompaña siempre que se nombra un estado:** "Sin resolver" en peso medio, junto al glifo.
  - Lo lleva la lista del día del Mes, la mini tarjeta de la Semana, el bloque del Día, el historial de Seguimiento, la tarjeta del detalle y su historial.
  - La celda del Mes en el celular lleva solo glifo y cifra, como los demás estados. La leyenda y el nombre accesible de la celda lo dicen en palabras.

## Decisiones

1. **"Sin resolver" en tinta, peso medio. "Atrasada" sigue en ámbar y negrita.** Uno al lado del otro, el ámbar es lo único que llama. Así se cumple *The One Meaning Rule*: el ámbar significa "atrasada" y nada más. El historial de Seguimiento lo muestra mejor: la misma conciliación pasa de atrasada a sin resolver justo en el 22 de noviembre, cuando se retomó.
2. **La casilla de una sin resolver no se pinta.** En la lista del día del Mes, la atrasada lleva la casilla ámbar y la sin resolver la casilla normal. Las dos se pueden marcar.
3. **El orden del resumen:** hechas, pendientes, atrasadas, sin resolver, omitidas. Va de lo más vivo a lo cerrado. "Sin resolver" no cambia en plural: "2 sin resolver".
4. **En la tarjeta del detalle**, la fecha sin resolver dice su estado igual que el historial y conserva todas sus acciones (marcar, posponer, omitir, comentar).
5. **Bitácora: el nombre entre comillas latinas, y el enlace solo en el nombre.** Las comillas « » quedan fuera del enlace: «[Verificar respaldo nocturno]». Las categorías y los equipos no llevan enlace (hoy tampoco). Lo que ya no existe vuelve a "n.º 7".
6. **Fechas de actividades: primero qué, después cuándo.** "completó «Revisar alertas del firewall» del 1 dic" se lee mejor que "completó el 1 dic de «…»" ahora que hay un título largo en medio.
7. **"Entrada rechazada" y "Cuenta bloqueada" sin subrayado.** Mantienen la negrita y el icono en tinta plena. El subrayado queda solo para los enlaces, que van en tinta impresa. Siguen sin rojo, porque no son un error de la aplicación.
8. **"Solo cambios": un atajo, no un control nuevo de filtro.**
   - Es un botón con `aria-pressed`, con la forma de los atajos del periodo de Seguimiento: 44 px; elegido, marco interior sobre `impresa-tinte` y la palomita.
   - Al lado lleva la ayuda "Todo menos las sesiones", enlazada con `aria-describedby`.
   - Pone `grupo=cambios`. El select **Tipo** gana la opción "Todos los cambios", que es el mismo filtro, así que el estado vive en un solo parámetro de la URL.
   - Elegir otro tipo apaga el atajo.
   - La frase de arriba lo dice: "…, sin sesiones, lo más reciente primero."
   - Se prefirió al select solo porque es el filtro que más se va a usar: hoy unas 60 entradas de sesión entierran los cambios. Con el atajo basta un toque, en vez de abrir una lista y leerla.
9. **Con "Solo cambios" no se ven las entradas rechazadas ni los bloqueos**, porque son del grupo Sesiones. Es lo que pide la especificación (todo menos las sesiones).
10. **La nota punteada de Seguimiento** ("Opciones de «Estado»") es solo de la maqueta. Muestra las opciones del control nativo, que cerrado no se ven.

## Lo que hay que vigilar

- **En el bloque corto del Día a 375 px**, la palabra "Sin resolver" se come casi todo el título ("Sin resolver Verificar respal…"). "Atrasada" tiene el mismo problema hoy. Si molesta, el bloque podría llevar solo el glifo y dejar la palabra al lector de pantalla.
- **El cuadro con raya se parece al botón "−" de contraer.** Aquí no hay ese control y siempre va con su palabra o en la leyenda, pero conviene tenerlo presente.

## Preguntas para Raul

1. ¿Te sirve el glifo del cuadro con raya (recomendado), o prefieres otra forma, por ejemplo un círculo vacío, que no sea de la familia de la casilla?
2. ¿Quieres "Solo cambios" como atajo junto a los filtros, sincronizado con "Todos los cambios" en Tipo (recomendado), o solo como opción del select Tipo, sin atajo?

## Aprobación

Aprobada por Raul el 2026-12-01, tal como está: el glifo del cuadro con raya para "Sin resolver" y el atajo "Solo cambios" junto con la opción "Todos los cambios" del selector Tipo.
