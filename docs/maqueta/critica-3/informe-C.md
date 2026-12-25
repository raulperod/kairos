# Crítica C: Calendario y Detalle de actividad

Lectura estática de TSX y CSS en `.worktrees/ui-kit/web/src`. No se renderizó nada: los anchos en px de los hallazgos de columnas y celdas son cálculos a partir del CSS y conviene confirmarlos en el navegador.

## 1. Veredicto de especificidad

Está hecho para Kairos. El vocabulario de cinco estados (palabra, forma y tinta), el jinete de categoría, el registro tecleado, la "tarjeta sacada de la charola" del detalle, la cobertura por suplencia y los nombres accesibles escritos a mano no son intercambiables con un calendario genérico.

La identidad se adelgaza en tres sitios:
- La mitad inferior del detalle: cinco secciones iguales separadas por una regla, como una página de ajustes.
- La agenda del Día: es una agenda de calendario convencional que habla otro idioma que las tiras (sin jinete ámbar, sin sello propio, sin palabra "Omitida").
- El esqueleto de carga, que no se parece a ninguna de las tres vistas.

## 2. Heurísticas de Nielsen

| # | Heurística | Puntos | Qué falta para el siguiente punto |
|---|---|---|---|
| 1 | Visibilidad del estado | 2 | Posponer desde el calendario hace desaparecer la actividad sin ninguna confirmación visible (C03). |
| 2 | Correspondencia con el mundo real | 3 | "Le toca a las 09:00" en fechas pasadas o ya hechas (C31). |
| 3 | Control y libertad | 2 | No hay salto a una fecha y un toque en el velo borra el motivo escrito (C11, C13). |
| 4 | Consistencia y estándares | 2 | Atrasada, omitida, ausente y vacío se resuelven distinto en Día, Semana, Mes y detalle (C07, C14, C19, C22). |
| 5 | Prevención de errores | 2 | "Nueva actividad" en un día vacío crea para hoy, no para ese día (C01). |
| 6 | Reconocimiento antes que recuerdo | 3 | Los bloques cortos ocultan quién y hasta cuándo, y omitida no lleva palabra (C20, C22). |
| 7 | Flexibilidad y eficiencia | 2 | Ni selector de fecha, ni atajos, ni gesto, ni historial clicable (C10, C11). |
| 8 | Estética y minimalismo | 3 | El detalle antepone la ficha completa a la acción principal (C02). |
| 9 | Recuperación de errores | 2 | En la agenda el fallo de un bloque aparece arriba de la página, lejos del bloque, y en celular se duplica (C04, C08). |
| 10 | Ayuda | 3 | Falta el aviso de datos sensibles al omitir (C09). |

**Total: 24/40.**

## 3. Carga cognitiva y recorrido emocional

Fallan 3 de 8 (carga moderada):
- **Jerarquía visual:** en el detalle, lo principal queda debajo de la ficha.
- **Opciones mínimas:** la botonera ofrece 4 acciones seguidas, tres con el mismo peso secundario (`TarjetaOcurrencia.tsx:105-132`).
- **Foco único:** en el detalle, "Pausar" en mitad de la página y "Editar/Eliminar" al pie compiten como tres zonas de acción.

Recorrido: entrar al calendario es claro y sobrio. Los valles son dos: posponer algo y verlo desaparecer en silencio, y abrir el detalle en el celular para marcarlo y tener que desplazarse. El final de eliminar manda a Hoy aunque se venía del Mes.

## 4. Fortalezas

1. **Estados sin depender del color.** `Glifo.tsx`, la leyenda del Mes, las palabras en `.mini__estado` y el orden fijo de `PALABRAS` (`resumen.ts`) son coherentes y legibles.
2. **Accesibilidad trabajada.** Cuadrícula del Mes con un solo punto de tabulación y flechas, anillo de foco distinto del marco de elegido (`calendario.css:752-787`, con `forced-colors`), foco reubicado cuando una fila sale del periodo (`Calendario.tsx:203-206`) y nombres accesibles completos en bloques y minis.
3. **Cuadros que dicen la consecuencia.** `DialogoEliminar` explica qué pasa según haya historial, empieza en "Cancelar" y no pinta de rojo.

## 5. Hallazgos

| ID | P | Heurística | Dónde (archivo:línea) | Qué está mal | Arreglo |
|---|---|---|---|---|---|
| C01 | P1 | 5 | `calendario/VistaDia.tsx:149`; `NuevaActividad.tsx:16` | En un día vacío (p. ej. el 14 del mes que viene), "Nueva actividad" enlaza a `/nueva` sin fecha y el formulario arranca en hoy. Quien confía en el contexto crea la actividad en el día equivocado. | Enlazar `/nueva?fecha=AAAA-MM-DD` y leerla en `valoresIniciales` (si es pasada, usar hoy y decirlo). Tras guardar, volver al calendario de ese día. |
| C02 | P1 | 8 | `DetalleActividad.tsx:142-174`; `detalle.css:31-35,106-115` | Antes de "Marcar como hecha" van Volver, marbete, título, datos y una ficha de 4 o 5 pares que por debajo de 30 rem se apilan. En un celular de 667 px el botón principal queda bajo el pliegue. | Poner `TarjetaOcurrencia` justo después del título y los datos, y la ficha (`dl.ficha-datos`) debajo de la tarjeta. |
| C03 | P1 | 1 | `Calendario.tsx:201-207` | Al posponer fuera del periodo (o a otro día del Mes), la tira desaparece; el resultado solo va a la región `solo-lector`. La persona no ve a dónde fue ni puede deshacer. | Mostrar una `Nota` visible sobre las pestañas: "«X» pospuesta al jue 12 nov" con botón de texto "Ver" (y "Deshacer", que ya existe en `deshacerPosponer`). |
| C04 | P2 | 9 | `Calendario.tsx:162-165,179-184` | En celular, el Día pinta como tiras también lo que tiene hora, pero `tiras` solo cuenta lo sin hora: el fallo de esas filas sale dos veces (arriba y en la tira). | Calcular `tiras` en el Día como `celular ? cal.items : sin hora` (usar `useCelular`). |
| C05 | P2 | 8, 6 | `calendario.css:248-262`; `VistaDia.tsx:80-96` | Los traslapes reparten el ancho sin mínimo. Con alcance "Todo el equipo" y 6 u 8 diarias a las 09:00, cada carril mide unos 85-115 px, de los que 44 son la casilla: títulos ilegibles. | Fijar un ancho mínimo por carril (p. ej. 11rem) y, a partir de ahí, mostrar "+N a las 09:00" que despliegue tiras; o usar tiras cuando el grupo pase de 3 carriles. |
| C06 | P2 | 7, 1 | `VistaDia.tsx:181-206`; `calendario.css:146-182` | La agenda mide al menos 1056 px (12 h × 88) y no se desplaza a "ahora". Entre 48 y 64 rem, "Sin hora" queda debajo de toda la agenda y pasa inadvertida. | Al montar el día de hoy, desplazar hasta la línea de ahora menos una hora; por debajo de 64 rem, poner "Sin hora" arriba de la agenda. |
| C07 | P2 | 4 | `VistaDia.tsx:109` (no recibe `ausente`) | La marca "Ausente" existe en Semana y Mes, pero el Día no la muestra: justo en la vista más detallada no se sabe que la persona está ausente. | Pasar `ausente` a `VistaDia` y poner `.marca-ausente` en la cabeza del periodo (`Cabeza`). Lo mismo en el título de la lista del día del Mes. |
| C08 | P2 | 9 | `Calendario.tsx:179-184` | El fallo al marcar un bloque de la agenda sale arriba de la página, fuera de vista si se está a las 16:00; no se puede cerrar ni reintentar. La casilla simplemente se revierte. | Hacer el aviso `position: sticky` bajo la barra con botón "Cerrar", o pintar en el bloque un icono de alerta enlazado al mensaje. |
| C09 | P2 | 10, 5 | `componentes/DialogoOmitir.tsx:30` frente a `DialogoPosponer.tsx:65` | El motivo de omitir también lo ven otros, pero su ayuda dice "Obligatorio. Escríbelo para poder omitirla." y no avisa de datos sensibles. Contradice PRODUCT.md. | "Obligatorio. Lo verá tu jefe de equipo y puede ir en los correos de aviso: no captures datos sensibles." |
| C10 | P2 | 7, 3 | `detalle/Historial.tsx:40-42`; `DetalleActividad.tsx:194-204` | Las fechas del historial y de "Próximas fechas" no son enlaces. Para comentar o reabrir una fecha vista en el historial hay que salir al calendario y buscarla. | Enlazar cada fecha a `/actividad/:id?fecha=` (renglón entero, como en Seguimiento) conservando `volver`. |
| C11 | P2 | 7, 3 | `Calendario.tsx:230-240` | Solo hay Anterior, Hoy y Siguiente. Ir a tres meses atrás son varios toques y cada uno añade una entrada al historial del navegador. No hay gesto ni atajo. | Hacer del título del periodo un disparador de `input type="date"`; `replace` en Anterior y Siguiente. |
| C12 | P2 | 5 | `detalle/DialogoEliminar.tsx:74-106` | Con "Borrar también el historial" marcado, el botón sigue diciendo "Eliminar", idéntico al caso reversible en apariencia. | Cambiar a "Eliminar y borrar historial" (y "Borrando…") al marcarla. |
| C13 | P2 | 3, 5 | `componentes/DialogoPosponer.tsx:152` (y `SeccionPausas.tsx:250`) | Un toque en el velo o Escape cierra el cuadro y pierde el motivo escrito. Con una mano en el celular pasa fácil. | Si `motivo.trim() !== ""`, ignorar el velo (cerrar solo con "Cancelar" o Escape). |
| C14 | P2 | 4 | `VistaDia.tsx:266-275`; `calendario.css:604-606`; `VistaMes.tsx` con `Calendario.tsx:121` | "Atrasada" tiene cuatro tratamientos: casilla ámbar en la lista del Mes, borde ámbar en la mini, nada en las tiras del Día ni en el bloque. | Una regla: casilla con borde `aviso-senal` en tira y bloque; quitar `vista === "mes"` de `casillaAtraso` y añadir `.bloque--atrasada .casilla__caja`. |
| C15 | P2 | 8 | `calendario.css:608-686` (`.mini`, umbral 48 rem) | Al pasar a 7 columnas justo en 48 rem, cada columna mide unos 105 px y el texto útil de la mini unos 70 px; `overflow-wrap: anywhere` parte palabras a media sílaba. | Subir el umbral de columnas a 64 rem (lista por día por debajo) y usar `overflow-wrap: break-word` con `hyphens: auto`. |
| C16 | P2 | 8 | `calendario.css:822-829,917-935` | Entre 48 y unos 57 rem las celdas del Mes muestran palabra con `white-space: nowrap`: "1 sin resolver" o "2 pendientes" (unos 105 px) no caben en unos 88 px y se enciman con el día vecino. | Mostrar las palabras desde 60 rem, o permitir que la palabra baje de línea. |
| C17 | P2 | 8 | `calendario.css:938-947`; `VistaMes.tsx:126` | En celular la celda tiene unos 41 px de contenido y "Ausente" a 13 px con borde pide unos 60: se desborda. | En el Mes angosto, sustituir la palabra por un glifo (con su entrada en la leyenda) o rayar el fondo de la celda. |
| C18 | P2 | 7 | `VistaSemana.tsx:17-24` | En celular la semana es una lista de lunes a domingo sin llevar a hoy: un viernes hay que pasar cuatro días antes de ver lo vigente. | Desplazar a `.semana__dia--hoy` al montar, o plegar los días pasados. |
| C19 | P2 | 4 | `VistaDia.tsx:139-155`; `VistaMes.tsx:154-159`; `VistaSemana.tsx:62`; `TarjetaOcurrencia.tsx:177-181` | El mismo "no hay nada" tiene cuatro formas: título, texto y botón; solo título; "Nada"; solo texto. En el Mes no se puede crear desde el día vacío. | Un componente de vacío de día (título y botón con fecha) para Día y Mes; "Nada" solo en columnas de Semana. |
| C20 | P2 | 6 | `VistaDia.tsx:261,269`; `calendario.css:371-377` | Sin duración (lo común) el bloque es "corto" y oculta plazo, "Cubre a", "con Iván" y el sello de quién lo marcó. En vista de equipo no se ve de quién es. | En el bloque corto, poner las iniciales (`InicialesACargo mini`) al final de la línea del título. |
| C21 | P2 | 1 | `detalle/SeccionPausas.tsx:164-168,240-242` | Si al pausar hay un 409 o 404, el cuadro se cierra y "Alguien más cambió esta actividad" solo se oye. Quien ve cree que pausó. | Usar `setMensaje({ tipo: "info", texto })` además de `anunciar`. |
| C22 | P3 | 4, 6 | `VistaDia.tsx:326-328`; `calendario.css:394-404` | En el bloque, "Omitida" y "Pospuesta" no llevan palabra visible (DESIGN.md pide sello "Omitida"). | Añadir `.sello--omitida` en `.bloque__hora` y la palabra "Pospuesta" junto al icono cuando quepa. |
| C23 | P3 | 4 | `Calendario.tsx:154-156` | Marcar desde un bloque no ofrece comentario de evidencia; desde una tira o el detalle, sí. | Ofrecer "Agregar comentario" en el aviso visible tras marcar, o abrir el detalle en modo comentario. |
| C24 | P3 | 4 | `VistaDia.tsx:122`; `VistaMes.tsx:161-168` | Celular Día: "Por hora · N" y "Sin hora · N". Mes: sin "Por hora" ni cuenta, y "Sin hora" es un `li aria-hidden`. | Usar las mismas dos secciones con `h2/h3` en ambas. |
| C25 | P3 | 2 | `VistaDia.tsx:158-170` | La línea de "ahora" usa el reloj del navegador, no `America/Hermosillo`; en otra zona se corre. | Calcular hora y minutos con `Intl.DateTimeFormat` y la zona de la oficina. |
| C26 | P3 | 1 | `Calendario.tsx:174,246-255`; `useCalendario.ts:106-108` | Cada Anterior o Siguiente vacía la vista, quita el resumen y pone 4 barras: la página salta (mucho en el Mes). El esqueleto no anticipa la forma. | Esqueleto por vista con su alto (rejilla en el Mes), o conservar el periodo previo atenuado durante `--espera-lenta`. |
| C27 | P3 | 5 | `calendario.css:731-744` | A 320 px las celdas del Mes miden unos 41 px, bajo los 44 de PRODUCT.md. | Por debajo de 22 rem, quitar el margen lateral de `.app__contenido` a la charola del Mes. |
| C28 | P3 | 1 | `calendario.css:93-98,480-485,746-750` | `.mini`, `.mes__dia`, `.pestanas__pestana` y el bloque no tienen `:active`: al tocar solo queda el resalte del navegador, distinto de `.boton`, casilla y menú. | `:active { background: var(--impresa-tinte) }` y `-webkit-tap-highlight-color: transparent`. |
| C29 | P3 | 4 | `Calendario.tsx:234` | "Hoy" del calendario y "Hoy" de la barra hacen cosas distintas, y el primero no indica si ya se está en hoy. | Nombre accesible "Ir a hoy" y `aria-current="date"` cuando el periodo contiene hoy. |
| C30 | P3 | 3 | `Calendario.tsx:82-90` | Cambiar de periodo o alcance descarta en silencio el comentario a medio escribir. | Preguntar con `DialogoDescartar` si hay texto distinto del inicial. |
| C31 | P3 | 2 | `detalle/TarjetaOcurrencia.tsx:57-63`; `DialogoPosponer.tsx:52` | "Le toca a las 09:00" y "Le toca el mar 10" en fechas pasadas, hechas u omitidas. | "Hora: 09:00" o "Le tocaba" si `fecha < hoy` o no está abierta. |
| C32 | P3 | 2 | `TarjetaOcurrencia.tsx:157-160`; `detalle/Historial.tsx:41,49` | El título de la tarjeta y las fechas del historial no llevan año, aunque el historial puede abarcar varios. "Próximas" y pausas sí lo resuelven. | Usar `fechaLegible(fecha, hoy)` y añadir el año al título si no es el actual. |
| C33 | P3 | 4 | `detalle/Historial.tsx:45-52` frente a `TarjetaOcurrencia.tsx:69-77` | Historial: "Pospuesta al X" (con fecha original al margen). Tarjeta y tiras: "Pospuesta desde X". Seguimiento tacha la original. | Una forma: fecha efectiva al margen, original tachada y "Pospuesta desde X". |
| C34 | P3 | 3 | `DetalleActividad.tsx:248` | Eliminar siempre lleva a Hoy, aunque se venía del calendario o de Seguimiento con filtros. | `navegar(volver.a, { state: { aviso } })` y mostrar el aviso en esas pantallas. |
| C35 | P3 | 3, 4 | `DetalleActividad.tsx:392,417` | El fallo y el "no encontrada" del detalle ignoran `volver` y siempre ofrecen "Volver a Hoy". | Usar `volverDe(useLocation().state)`. |
| C36 | P3 | 1 | `DetalleActividad.tsx:372-385` | El esqueleto no incluye "Volver" ni la tarjeta: con red lenta no hay salida local y la página salta. | Pintar el enlace Volver y un separador con pestaña en el esqueleto. |
| C37 | P3 | 8 | `DetalleActividad.tsx:187-210`; `SeccionPausas.tsx:100-102` | En una actividad de una sola vez, "Próximas fechas: No tiene fechas próximas" y "Pausas: No tiene pausas" (sin permiso) son ruido. | Ocultar ambas cuando no aportan. |
| C38 | P3 | 7 | `DetalleActividad.tsx:212-225` | "Editar" solo está al pie, después de historial y pausas. | Añadir "Editar" (botón de texto) junto al título. |
| C39 | P3 | 4 | `SeccionPausas.tsx:179-199` | `DialogoQuitarPausa` repite a mano `Dialogo`/`useConfirmacion`. | Usar `useConfirmacion`. |
| C40 | P3 | 4 | `detalle.css:155-167`; `app.css:836-842`; `componentes.css` `.campo__error` | Tres clases casi iguales para el error en línea; `.detalle__aviso` además no tiene `role` ni id asociado. | Un solo estilo `.error-en-linea` y asociarlo con `aria-describedby`. |

## 6. Incoherencias con otras pantallas y con DESIGN.md

- **Historial duplicado:** `pantallas/detalle/Historial.tsx` y `pantallas/seguimiento/Historial.tsx` muestran lo mismo con renglón, enlace, glifo y textos distintos ("Completó X" frente a "por X" en las tiras) (C10, C33).
- **Vacíos:** cuatro formas dentro de mi área (C19); Seguimiento y Bitácora usan además `.seg-vacio` y `.bita-vacio` con título y sugerencia.
- **Títulos de fallo:** "No se pudo cargar el calendario" sin punto; "No se pudo cargar la actividad." y "No se pudo cargar tu lista." con punto (`Calendario.tsx:263`, `DetalleActividad.tsx:399`, `EstadoVista.tsx`).
- **Clase prestada:** `.fallo.cal-fallo` se usa también en Seguimiento; debería ser un modificador genérico.
- **Cargando:** Calendario, Detalle y Hoy usan esqueleto; Administración usa `.cargando` con texto. El esqueleto del calendario no tiene texto visible.
- **Historial del navegador:** pestañas y Anterior/Siguiente agregan entrada; elegir día en el Mes usa `replace`.
- **DESIGN.md, Ring Not Frame:** se cumple en el Mes. Las pestañas marcan lo elegido con regla superior (documentado).
- **DESIGN.md, Omitida:** falta el sello en el bloque del Día (C22).
- **DESIGN.md, Nota informativa:** el aviso de datos sensibles va como `ayuda` de campo en cuadros y comentario, y falta en Omitir (C09).
- **Valores sueltos en `calendario.css`:** `3.75rem` (:186), `4.25rem` (:468, :491, :622), `4.75rem` (:737, :918 usa `7rem`), `7rem` (:79), `16rem` (:27), `line-height: 1.6` (:772, :946), `stroke-width: 1.6` (:867). El 4.25rem repetido pide una variable; la línea 1.6 pide token. En `detalle.css`: `14rem` (:294), `16rem` (:431). Fuera de área: `.nota--enlace a { font-weight: 600 }` sin token, `.ficha--varias { gap: 2px }`.

## 7. Inventario de movimiento

`calendario.css` y `detalle.css` no declaran `transition`, `animation` ni `@keyframes`. Todo lo que se mueve en el área viene de fuera:

| Dónde | Qué |
|---|---|
| `componentes.css:46-60` | `.boton`: transición de fondo, borde y transform; `:active` escala 0.97; anulada con movimiento reducido. Cubre Anterior, Hoy, Siguiente y la botonera. |
| `componentes.css:128` | `.boton__giro`: `girar` infinito (espera de "Guardando un cambio anterior…"). |
| `componentes.css:153` | `.campo__control`: transición de `border-color` (cuadros). |
| `app.css:688-699` | `.casilla__caja`: transición de fondo, borde y transform; `:active` 0.92 (bloques y tiras). |
| `app.css:736-771` | `.casilla__giro`, `ocultar-tarde`, `mostrar-tarde` (guardando tras `--espera-lenta`). |
| `app.css:913-973` | `.esqueleto__barra`: `pulso`; anulado con movimiento reducido (calendario y detalle cargando). |
| `app.css:1178`, `:1297` | `.boton-icono` y chevrón de subtareas en las tiras. |
| `tokens.css:130-137, 239-245` | `--d-rapida`, `--d-media`, `--d-pulso`, `--curva-salida`; a 0 ms con movimiento reducido. |

Sin movimiento: cambio de vista y de periodo, aparición y cierre de cuadros (`.dialogo`), menú de fila, apertura del comentario, salida de una tira al posponer, hover de `.mini`, `.mes__dia` y pestañas. La línea de "ahora" salta cada 60 s.

## 8. Personas

**Alex (usuario experto), "marcar lo de hoy":** en Día de escritorio marca desde el bloque, bien. Pasa a Semana y no puede marcar (cada mini obliga a abrir el detalle y volver). No hay atajos ni salto a fecha (C11). No puede abrir fechas desde el historial (C10).

**Sam (teclado y lector):** el Mes se recorre muy bien con flechas y el foco salta a la lista del día. Faltan RePág/AvPág para cambiar de mes. En el Día con muchas actividades cada bloque son dos paradas de Tab, sin salto a "Sin hora". El error de un bloque se anuncia una vez y queda arriba sin asociarse a la casilla (C08).

**Casey (celular, una mano):** pestañas y Anterior/Siguiente están arriba, fuera del pulgar, y no hay gesto. La semana no empieza en hoy (C18). En el detalle tiene que desplazarse para marcar (C02). Un toque fuera del cuadro le borra el motivo (C13).

**Jefa de equipo (PRODUCT.md), "ver cómo va mi gente el miércoles":** elige "Todo el equipo" y en escritorio la agenda del Día le corta los títulos cuando todos tienen la diaria a la misma hora (C05); los bloques cortos no dicen quién (C20). Si ve a una persona ausente, el Día no lo indica (C07). La Semana es la vista que mejor le sirve, salvo entre 48 y 64 rem (C15).
