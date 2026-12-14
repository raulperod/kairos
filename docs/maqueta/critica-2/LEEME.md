# Maqueta de la crítica 2 (2026-12-01): atrasadas por actividad

Propuesta para que una actividad que nadie atendió ocupe una sola fila en Hoy y diga desde cuándo va atrasada y cuántas fechas lleva sin hacer. Raul la aprueba antes de tocar la interfaz. La especificación es `docs/superpowers/specs/2026-12-01-atrasadas-por-actividad-design.md`, sección "Interfaz". La API ya manda `atraso: {desde, fechas}` en cada fila.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. Usa los estilos reales de la app (`web/src/estilos`) y sus fuentes (`web/node_modules/@fontsource`), así que se ve como la app. Lo nuevo está en `maqueta.css`.
- **Qué muestra:** Hoy de la jefa ("Mis actividades") el martes 1 de diciembre. El HTML sigue al de la app (`FilaActividad.tsx`, `Hoy.tsx`). Lo nuevo va marcado con comentarios `NUEVO` en el HTML.
- **Capturas:** en `capturas/`, en página completa. La barra inferior del celular queda a media página porque es fija, igual que en las capturas de la app.
  - "antes": la app de hoy con datos reales (`.superpowers/capturas`), a 375 px en claro y oscuro y a 1 280 px;
  - "después": la maqueta, en los mismos tres tamaños.

## Qué cambia

| | Antes | Después |
|---|---|---|
| Filas en Atrasadas | 15 (14 de la misma serie, una por fecha) | 3 (una por actividad) |
| Frase de arriba | "Traes **15 atrasadas**…" | "Traes **3 atrasadas** y **2 pendientes** para hoy." |
| Alto de la página (375 px) | 2 808 px, unas 3,5 pantallas | 1 316 px (−53 %), unas 1,6 pantallas |
| Distancia a la pestaña "Hoy" (375 px) | unos 2 140 px, a 2,6 pantallas | 756 px, casi en la primera pantalla |
| Alto de la página (1 280 px) | 2 307 px | 1 041 px (−55 %) |
| Ponerse al día con la serie | Un toque (u omitir con motivo) por cada una de 14 fechas | Un toque: se marca la fecha que toca y el atraso se va |
| Serie que hoy toca y trae atraso | Sus fechas viejas en Atrasadas y la de hoy suelta, sin relación | Solo su fila de hoy, con la marca "Atrasada desde 26 nov · 4 fechas sin hacer" |

Los datos del "antes" no son idénticos a los de la maqueta (ahí la conciliación también tocaba hoy). La comparación es de forma: cuántas filas deja una serie atrasada y a qué distancia queda lo de hoy.

## La marca de atraso

Es una **anotación bajo el título**, con la misma forma que "Pospuesta desde vie 20 nov": icono a la izquierda, una línea fuerte y, si hace falta, una segunda en tinta 2. Cambia el color: la primera línea va en ámbar, porque significa "atrasada". Las fechas y la cifra van en mono.

| Dónde | Margen (registro) | Anotación |
|---|---|---|
| Hoy, serie con atraso (10:30) | `10:30` `30 min`, como siempre | ↺ **Atrasada** desde `26 nov` / `4` fechas sin hacer |
| Atrasadas, serie con racha | `desde` `17 nov` `14 días` (con `atraso.desde`) | ↺ `14` **fechas sin hacer** |
| Atrasadas, una sola fecha o pospuesta | `desde 29 nov · 2 días`, como siempre | ninguna |

- En escritorio la anotación de Hoy cabe en una línea: "Atrasada desde jue 26 nov · 4 fechas sin hacer". En el celular se parte en dos y el día de la semana se quita, como en el margen.
- **Lector de pantalla:** la casilla se nombra con título y registro, y el registro dice "atrasada desde 17 nov · 14 fechas sin hacer" (o "10:30 · 30 min; atrasada desde 26 nov · 4 fechas sin hacer"). La anotación visible va `aria-hidden` para no oírla dos veces.

## Decisiones

1. **Anotación, no dato.** Entre prioridad y categoría la frase no cabe a 375 px y se perdería entre los datos. Bajo el título se lee en orden: qué es, cómo va y luego los datos. Ya existe esa forma para "Pospuesta", así que no es un componente nuevo.
2. **Nada se dice solo con color.** El icono es el reloj hacia atrás de la pestaña Atrasadas y la palabra "Atrasada" (o "sin hacer") va escrita. El ámbar solo refuerza.
3. **En Atrasadas no se repite el "desde".** El margen ya dice "desde 17 nov · 14 días" en ámbar a un lado. La anotación agrega solo lo que falta: cuántas fechas. En una serie semanal se ve por qué no es lo mismo: "desde 3 nov · 28 días" y "4 fechas sin hacer".
4. **"Fechas", no solo "sin hacer".** Junto a "14 días" del margen, "14 sin hacer" se leería como días. "Fechas sin hacer" dice que se cuentan ocurrencias.
5. **La fila de hoy no se pinta de ámbar.** Su casilla y su hora siguen como cualquier fila de hoy: marcarla es retomar. Solo la anotación lleva el ámbar.
6. **Las filas sin atraso no cambian.** La pospuesta vencida y la de una sola vez se ven igual que hoy. La anotación solo aparece cuando `atraso` no es nulo.
7. **Sin colores ni tipos nuevos.** Todo sale de los tokens: `aviso` para la marca, el icono `atraso` y la anotación de la fase 2.

## Preguntas para Raul

1. ¿Te sirve la anotación bajo el título (recomendado), o prefieres la marca en la línea de prioridad y categoría?
2. En Atrasadas, ¿basta con "14 fechas sin hacer" junto al margen (recomendado), o quieres la frase entera "Atrasada desde 17 nov · 14 fechas sin hacer" también ahí, aunque repita el margen?

## Aprobación

Aprobada por Raul el 2026-12-01, tal como está: la marca bajo el título y, en Atrasadas, solo "N fechas sin hacer" (el "desde" queda en el margen).
