# Crítica H: Hoy, marco y pantallas de acceso

Solo lectura del código (worktree `ui-kit`). No se usó navegador ni se corrió nada: lo visual y el comportamiento en celular salen de leer TSX y CSS. Rutas relativas a `web/src/`.

## 1. Veredicto de especificidad

Se siente hecho para Kairos. La fila como orilla de tarjeta (jinete en el canto, casilla, registro tecleado, sello azul con hora), el vocabulario de cinco estados, la frase resumen en lugar de tarjetas de cifras y la solo lectura con ficha de iniciales no son intercambiables con un gestor de tareas genérico. Donde pierde carácter es en los bordes: fallo de arranque, error inesperado (el de React Router, en inglés), menú y cuadros son genéricos o quedaron sin resolver.

## 2. Heurísticas de Nielsen (0-4): 26/40

| # | Heurística | Pts | Lo que falta para el siguiente punto |
|---|---|---|---|
| 1 | Estado del sistema | 3 | Posponer quita la fila sin ninguna confirmación visible (H02). |
| 2 | Lenguaje del mundo real | 3 | "Todo lo de hoy está hecho" cuando se omitió (H06); "pendientes" vs "actividades". |
| 3 | Control y libertad | 2 | Texto perdido en comentario y motivo (H04, H07); posponer sin deshacer. |
| 4 | Consistencia | 3 | Fallo, reintento, botón ocupado y código de 6 dígitos se resuelven de varias formas (sección 6). |
| 5 | Prevención de errores | 2 | Marcar una fila de racha no avisa qué pasa con las demás fechas (H03). |
| 6 | Reconocer antes que recordar | 3 | "Asignada" y el tema son solo icono. |
| 7 | Flexibilidad y eficiencia | 2 | Sin atajos, sin lote, sin fechas rápidas al posponer, sin recargar a mano. |
| 8 | Diseño minimalista | 3 | Hasta cuatro notas antes de lo atrasado (H09); ayudas largas repetidas. |
| 9 | Recuperación de errores | 3 | Error de render en inglés y sin salida (H10). |
| 10 | Ayuda | 2 | Entrar no dice qué hacer si olvidaste la contraseña (H19). |

## 3. Carga cognitiva y recorrido emocional

- Fallas de la lista de 8: opciones mínimas (menú de fila con hasta 6) y jerarquía cuando se apilan notas. Son 2: carga moderada.
- El pico bueno es marcar: cambio inmediato, sello y la fila se queda en su lugar.
- Los valles: la caja de evidencia empuja la lista tras cada toque; posponer hace "desaparecer" la fila y manda la página arriba; en una serie atrasada la persona cree que saldó 14 fechas y solo saldó una.
- El cierre del día ("Todo lo de hoy está hecho.") es sobrio y correcto, salvo con omitidas.

## 4. Fortalezas

1. Guardado optimista bien cuidado: giro y "Guardando…" solo pasados 400 ms (`useRetrasado`, `app.css:749-758`), reversión al último dato del servidor, mensaje junto a la fila y foco conservado con `aria-disabled` en vez de `disabled`.
2. Accesibilidad de la fila y los cuadros: la casilla se nombra con título + registro, el menú sigue el patrón de botón de menú completo, `Modal` hace inerte el fondo y devuelve el foco, hay una sola región viva.
3. Jerarquía de Hoy: frase grande con cifras, atrasadas en su separador ámbar con forma, palabra e icono, y en celular el título gana todo el ancho con el registro pasado a la línea de datos.

## 5. Hallazgos

| ID | P | Heurística | Dónde (archivo:línea) | Qué está mal | Arreglo |
|---|---|---|---|---|---|
| H01 | P1 | 5, 9 | `pantallas/Entrar.tsx:133` (ayuda en :137) | El campo del código usa `inputMode="numeric"` pero la ayuda pide escribir ahí el código de recuperación, que lleva letras (`xxxxx-xxxxx`, `api/src/auth/recuperacion.rs`). En el teclado numérico del celular no se pueden teclear: quien perdió la app de autenticación solo entra pegándolo. | Quitar `inputMode="numeric"` en Entrar, o agregar "Usar un código de recuperación" que cambie a un campo de texto (mono, sin teclado numérico). Conectar y los demás TOTP se quedan numéricos. |
| H02 | P1 | 1, 3 | `pantallas/useMarcado.ts:247-249`, `pantallas/Hoy.tsx:146-149,171-176` | Al posponer a otro día la fila se quita y la única confirmación es `solo-lector`. Quien ve la pantalla no sabe a qué fecha se fue ni puede deshacerlo desde Hoy ("Deshacer posponer" vivía en la fila que ya no está). | Aviso visible persistente sobre la lista (o en el lugar de la fila): "«Título» pospuesta al mar 17 nov · Deshacer · Ver". Sin autocierre que mueva la lista. |
| H03 | P1 | 5, 2 | `componentes/FilaActividad.tsx:209,339-341`, `pantallas/useMarcado.ts:147-159`; `api/src/recurrencia/hoy.rs:97-135` | La fila de una serie atrasada dice "14 fechas sin hacer", pero la casilla completa solo la fecha más reciente; las otras pasan a "sin resolver" y salen de Hoy. Nada lo dice, ni antes ni después. La persona cree que quedó al día y en el cumplimiento del jefe cuenta 13 sin hacer. | Decirlo junto a la anotación ("Marcar salda solo la del vie 13") y después, en el sello/anuncio: "Hecha la del 30 nov. 13 fechas quedaron sin resolver · Verlas". |
| H04 | P2 | 3, 5 | `pantallas/useMarcado.ts:52,144` | Marcar otra fila cierra los comentarios abiertos y tira lo escrito sin avisar (también el abierto desde el menú). | Cerrar solo los cajones vacíos o sin cambios; los que tienen texto se quedan abiertos (o conservan borrador por fila). |
| H05 | P2 | 8, 5 | `pantallas/Hoy.tsx:125-134`, `componentes/ComentarioEvidencia.tsx:40-70`, `app.css:853-868` | Cada marcado inserta unos 200 px (campo, ayuda de dos frases y dos botones) y marcar la siguiente fila cierra uno y abre otro: la lista salta bajo el pulgar. Choca con "completar cuesta un toque". | Ofrecer una línea compacta "Agregar comentario" dentro de la fila hecha y abrir el campo solo al tocarla. |
| H06 | P2 | 2, 1 | `componentes/EncabezadoHoy.tsx:37,40` | Con lo de hoy omitido (incluso todo), la frase dice "Todo lo de hoy está hecho." o "lo de hoy ya está hecho". Es falso en una bitácora de cumplimiento. | Con `omitidas > 0`: "De hoy no queda nada pendiente: 3 hechas y 1 omitida." |
| H07 | P2 | 3, 5 | `componentes/DialogoPosponer.tsx:152`, `componentes/Modal.tsx:65,140` | En Posponer y Omitir, Escape o un toque en el velo descartan un motivo ya escrito (hasta 500 caracteres) sin preguntar, al revés que los formularios (`DialogoDescartar`). | Si `motivo.trim()` no está vacío, ignorar velo y Escape (solo "Cancelar" cierra). |
| H08 | P2 | 3, 1 | `pantallas/Hoy.tsx:21-22,81,282-286`; `app.css:383-386` | El aviso "Actividad creada" se autodestruye a los 6 s y toda la lista sube unos 70 px; un toque en curso cae en la casilla de otra actividad. | Mostrarlo flotante sobre la barra inferior (no ocupa flujo), o dejarlo hasta que la persona actúe. |
| H09 | P2 | 8 | `pantallas/Hoy.tsx:150-159` | Se pueden apilar aviso, ausencias por revisar, respaldo, "Estás ausente" y huérfanos antes de "Atrasadas". Contradice el principio 1 de PRODUCT.md. | Juntar los recordatorios administrativos en una sola nota bajo las charolas; arriba solo ausencia y fallos. |
| H10 | P2 | 9 | `main.tsx:41-52`, `componentes/LimiteDeError.tsx` | No hay `errorElement` ni límite de error general. Un fallo de render (o un `import()` que no llega, fuera de Avisos) muestra la pantalla por omisión de React Router, "Unexpected Application Error!", en inglés y sin botón. | `errorElement` con la hoja de acceso: "Algo falló al mostrar la página" + "Recargar". |
| H11 | P2 | 4 (One Meaning) | `pantallas/Hoy.tsx:245-246`, `componentes/FilaActividad.tsx:410`, `app.css:428-439,487` | Con todas las atrasadas resueltas, sigue un separador ámbar "Atrasadas 0"; en escritorio el margen de una fila ya hecha sigue en ámbar (en celular se apaga, `app.css:1068`). El ámbar deja de significar "atrasada". | `.tira--hecha .tira__desde, .tira--omitida .tira__desde { color: var(--tinta-3) }` y quitar `--atrasadas` (tinte) cuando la cuenta es 0. |
| H12 | P2 | 1, 4 | `componentes/FilaActividad.tsx:50-52`, `pantallas/useMarcado.ts:148` | Al marcar una atrasada con racha, `atraso: null` hace que el margen cambie de "desde 17 nov · 14 días" a "desde 30 nov · 1 día" y desaparezca la anotación: la fila se reescribe y encoge al hacerla. | En una fila hecha, mostrar en el margen la fecha que se hizo (sin "desde" ni días), o conservar el registro previo. |
| H13 | P2 | 3, 4 | `pantallas/Hoy.tsx:174`, `componentes/useFoco.ts:12`, `app.css:1616-1618` | Tras posponer, el foco salta al `h1`: la página se desplaza arriba y se pierde el lugar; además `.dia__fecha:focus {outline:none}` anula también `:focus-visible`, así que con teclado no se ve dónde quedó. | Enfocar la casilla de la fila siguiente (o el aviso de H02); cambiar a `:focus:not(:focus-visible)`. |
| H14 | P2 | 5 | `componentes/DialogoOmitir.tsx:30` (contrasta con `DialogoPosponer.tsx:65`) | El motivo de omitir no lleva la advertencia de datos sensibles, aunque lo ve el jefe y queda en historial. | Misma ayuda en los dos: "Obligatorio. Lo verá tu jefe de equipo: no captures datos sensibles." |
| H15 | P2 | 2 | `componentes/DialogoPosponer.tsx:65`, `componentes/ComentarioEvidencia.tsx:60-61` | Dicen que el motivo y el comentario "pueden ir en los correos de aviso". Las plantillas no los llevan (prueba `ninguna_plantilla_lleva_descripcion_ni_comentario`; DESIGN.md "Correo de aviso"). PRODUCT.md:54 dice lo contrario sobre los comentarios. | Dejar "correos" solo para el título; corregir PRODUCT.md. |
| H16 | P2 | 4 (accesibilidad) | `componentes/ListaSubtareas.tsx:45`, `app.css:657-728`; `pantallas/Conectar.tsx:213` | No existe estilo de casilla deshabilitada: en solo lectura las subtareas se ven marcables, con cursor de mano, hover y hundimiento, y no hacen nada. | `.casilla__control:disabled + .casilla__caja` (fondo `campo`, borde `regla`, cursor normal); o en solo lectura usar glifos en vez de casillas. |
| H17 | P2 | 5 (consentimiento) | `pantallas/Conectar.tsx:173-176` | La pantalla dice "tu cuenta de Kairos" sin decir cuál. En un equipo compartido se puede autorizar la IA sobre la cuenta de otra persona. Entrar y Cambiar contraseña sí muestran el correo. | Añadir `<p class="acceso__cuenta">{yo.correo}</p>` con "No soy yo / Cerrar sesión". |
| H18 | P3 | 1 | `pantallas/useVistaHoy.ts:58-90` (`cargar` silencioso), `:117-124` | La recarga al volver falla en silencio y no hay recarga si la pestaña queda visible al cambiar de día; en la PWA no hay botón de actualizar. | Línea "Lista de las 08:10 · Actualizar" y recarga al cambiar de día. |
| H19 | P3 | 10 | `pantallas/Entrar.tsx:154-190` | No dice qué hacer si olvidaste la contraseña (la restablece la administración). | Texto bajo "Entrar": "¿Olvidaste tu contraseña? Pide a la administración que la restablezca." |
| H20 | P3 | 5 | `pantallas/Entrar.tsx:165`, `pantallas/CambiarContrasena.tsx:25-27` | Sin "Mostrar contraseña"; con mínimo de 12 caracteres en celular se falla seguido. Entrar tampoco enfoca Correo al abrir. | Botón de 44 px "Mostrar" en `Campo` de contraseña; `autoFocus` en Correo en escritorio. |
| H21 | P3 | 6, 8 | `componentes/AccionesFila.tsx:135-163`, `app.css:1200-1215` | El menú llega a 6 opciones (Ver detalle duplica el título) y siempre abre hacia abajo: en las últimas filas queda fuera de la ventana. | Abrir hacia arriba si no cabe; quitar "Ver detalle" cuando el título ya es enlace. |
| H22 | P3 | 8 | `app.css:1138-1151` | En celular la casilla y "⋯" quedan pegados (0 px entre dos blancos de 44) y cada fila mide al menos 104 px aunque el título sea de una línea: caben pocas por pantalla y el toque erróneo marca. | "⋯" en la esquina superior derecha también en celular, o separar 8 px. |
| H23 | P3 | 4 | `pantallas/Hoy.tsx:246,251`, `componentes/EncabezadoHoy.tsx:12` | La cuenta de "Atrasadas" es de las abiertas; la de "Hoy" incluye hechas y omitidas. | Mismo criterio, o "Hoy 3 de 8". |
| H24 | P3 | 2 | `componentes/EncabezadoHoy.tsx:40-41` | "Todo lo de hoy está hecho" y "Nada atrasado y nada pendiente" no nombran a quién se está viendo. Con lista vacía, la frase y `vacio__titulo` dicen lo mismo dos veces. | Usar el sujeto; ocultar la frase cuando hay estado vacío. |
| H25 | P3 | 8 | `componentes/FilaActividad.tsx:340,416` | En Atrasadas, "14 días" al margen y "14 fechas sin hacer" en la anotación se leen como el mismo dato repetido (en series diarias). | Margen solo "desde 17 nov". |
| H26 | P3 | 4 (accesibilidad) | `componentes/Marco.tsx:45-112` | Sin enlace "Saltar al contenido"; en celular la nav va primero en el DOM y abajo en pantalla. | Enlace de salto a `main`. |
| H27 | P3 | 1 | `index.html:7`, `rutas.tsx` | El título del documento es siempre "Kairos" y no se enfoca el encabezado al cambiar de ruta. | `document.title` por pantalla ("Hoy · Kairos"). |
| H28 | P3 | 6 | `componentes/InterruptorTema.tsx:14-20`, `componentes.css:275-293` | Solo icono (muestra el estado y el nombre dice la acción), sin `:active` ni forma de volver a "como el sistema". `theme-color` (`index.html:11-12`) sigue al sistema, no a la elección. | Texto "Tema: claro" en Mi cuenta, con opción Sistema; actualizar `theme-color` desde `aplicarTema`. |
| H29 | P3 | accesibilidad | `componentes.css:52-60`, `app.css:968-972` vs `app.css:1182-1185` | Con movimiento reducido, `.boton` y `.boton-icono` siguen encogiéndose: la regla de `.boton:active` tiene menor especificidad y la de `.boton-icono:active` va antes que la que debe anular. | `.boton:active:not([aria-disabled="true"])` dentro del media; mover lo de `.boton-icono` después de la línea 1185. |
| H30 | P3 | 5 | `pantallas/Conectar.tsx:262` vs `Entrar.tsx:187`, `componentes/DialogoPosponer.tsx:188` | "Aceptar" deshabilitado sin decir por qué; Entrar en cambio habilita y valida al enviar. | Habilitar y mostrar "Escribe el código" en el campo. |
| H31 | P3 | 8 | `componentes/ComentarioEvidencia.tsx:65` | Si la fila ya traía comentario, "Sin comentario" cierra y lo conserva: el texto promete lo contrario. | "Cerrar" cuando `inicial` no está vacío. |
| H32 | P3 | 4 | `pantallas/FalloConexion.tsx:14` | Sirve para red y para error del servidor, pero siempre culpa a "la red de la oficina". | Usar `motivoDelFallo(error)` como las demás. |
| H33 | P3 | 4 | `pantallas/EnConstruccion.tsx` | Componente sin usos. | Borrarlo (no llevarlo al UI kit). |

Total: P0 0 · P1 3 · P2 14 · P3 16.

## 6. Incoherencias (entre pantallas o con DESIGN.md)

Para el UI kit:

1. **Fallo de carga**: `VistaFallo` (botón primario, `EstadoVista.tsx:69-83`); Conectar usa `Alerta` + botón secundario (`Conectar.tsx:148-160`); `FalloConexion` usa `.fallo` con `h1` y sin pestaña. El mismo bloque `.fallo` está copiado a mano en Calendario, Historial, Estadísticas, Detalle, Editar, Administración y sus secciones y Bitácora, en vez de usar un componente.
2. **Vacío**: `.vacio` escrito a mano en Bitácora, Historial, Estadísticas, Día, Mes y Detalle; `VistaVacia` solo lo usa Hoy.
3. **Cargando**: esqueleto en Hoy, `.cargando` con giro (repetido a mano en 8+ sitios) en acceso y administración. Falta un `<Cargando texto>`.
4. **Alertas y notas**: `Hoy.tsx:155` (y Calendario) arman `.alerta--suelta` a mano en vez de `Alerta`; `PorRevisar` y `RespaldoAtrasado` arman `.nota` sin `Nota`.
5. **Diálogos**: `DialogoDescartar.tsx` duplica `Dialogo.tsx`; bastaría una prop para el texto de cancelar.
6. **Botón ocupado**: `Boton ocupado` usa `disabled` (`Boton.tsx:16`), pierde el foco y se pinta gris; DESIGN.md pide para "Generando…" `aria-disabled` conservando el foco.
7. **Código de 6 dígitos**: ancho limitado en Conectar (`campo__control--corto-codigo`), a todo lo ancho en Entrar.
8. **Giros**: tres (`.boton__giro`, `.cargando__giro`, `.casilla__giro`) más el de Seguimiento con 900 ms (`seguimiento.css:437`) en lugar de `--d-pulso`.
9. **Flecha de lista**: `SelectorAlcance.tsx:60` usa `Icono abajo` normal; `CampoSeleccion` lo usa `chico`.
10. **Pestaña de acceso**: pestaña en `--tarjeta` sobre hoja `--tarjeta-alzada` (`componentes.css:306`, `acceso.css` `.acceso__tarjeta`): no se funden como los separadores (visible en oscuro).
11. **Vocabulario**: Conectar habla de "pendientes" (`Conectar.tsx:25-26`); el resto de "actividades".
12. **Valores sueltos**: `componentes.css:603,615` (160 ms, 180 ms, `ease-out` y la curva repetida), `:609-621` (3px, 6px), `:578-579` (2.75rem en lugar de `--tactil`); `componentes.css:270` `font-weight: 600` (no hay token ni se carga el 600); `app.css:1393` `gap: 2px`; `.dialogo` 28rem, `.menu` 13.5rem, `z-index` 2 y 5 sin token.
13. **Tokens**: el bloque oscuro está duplicado entero en `tokens.css:141-186` y `188-236`.
14. **The Meaning Rule**: ver H11.

## 7. Inventario de movimiento

| Dónde | Qué |
|---|---|
| `tokens.css:130-137` | `--d-rapida` 120 ms, `--d-media` 200 ms, `--d-pulso` 1400 ms, `--espera-lenta` 400 ms, `--curva-salida` |
| `tokens.css:239-245` | movimiento reducido: duraciones a 0 |
| `base.css:100` | `@keyframes girar` |
| `componentes.css:46-60` | transición y `scale(0.97)` de `.boton` (reducido en :56, ineficaz, H29) |
| `componentes.css:128` | `.boton__giro` |
| `componentes.css:153` | borde de `.campo__control` |
| `componentes.css:354` | `.cargando__giro` |
| `componentes.css:357-362` | sin giro con movimiento reducido |
| `componentes.css:603,615` | interruptor 160/180 ms; :672 reducido |
| `app.css:105,117-119` | icono de nav, `scale(0.92)` |
| `app.css:688-700` | caja de casilla, `scale(0.92)` |
| `app.css:746-770` | giro de la casilla, `ocultar-tarde` / `mostrar-tarde` |
| `app.css:918,948-956` | `pulso` del esqueleto |
| `app.css:958-973` | reducido (esqueleto, casilla, nav, boton-icono) |
| `app.css:1178-1185` | `.boton-icono` transición y `scale(0.95)` |
| `app.css:1297-1302` | flecha de subtareas gira 180° |
| `componentes/useRetrasado.ts:8` | 400 ms duplicados en JS |
| `pantallas/Hoy.tsx:22` | aviso 6000 ms |

Sin movimiento alguno: menú de fila, diálogos y velo, aparición de la caja de evidencia, lista de subtareas, sello al marcar, salida de la fila pospuesta, avisos.

## 8. Personas (acción principal: ver y marcar)

**Casey (celular, una mano).** Abre Hoy, lee la frase, toca la casilla: bien. Aparece la caja y empuja la lista (H05); toca la siguiente y vuelve a saltar. Si acaba de crear algo, a los 6 s todo sube (H08). Al buscar "⋯" puede marcar la casilla pegada (H22). Escribe un motivo, toca fuera por accidente y lo pierde (H07).

**Sam (teclado y lector).** El recorrido casilla, título, menú funciona y los anuncios nombran la fila. Problemas: sin salto al contenido (H26), foco invisible tras posponer (H13), título de página fijo (H27), casillas deshabilitadas que solo se distinguen por el estado nativo (H16).

**Alex (rápido, escritorio).** Marca varias seguidas: cada una abre una caja; no hay lote ni atajos; para posponer son cuatro pasos sin fechas rápidas ("lunes", "en una semana"). Se le cierra el comentario a medias al marcar otra (H04).

**Lupita, miembro del equipo (PRODUCT.md: cada mañana, de pie, celular).** Ve "Traes 1 atrasada y 4 pendientes". La atrasada dice "14 fechas sin hacer"; la marca y cree haber quedado al día; su jefe ve 13 sin resolver (H03). Pospone otra y la ve desaparecer sin saber a cuándo (H02). Si cambió de teléfono e intenta entrar con su código de recuperación, el teclado no tiene letras (H01).

## Pendiente de verificar en navegador

Contraste y alineación reales, posición del menú en las últimas filas (H21), comportamiento del cuadro con el teclado abierto en iOS y el hueco visual de la pestaña de acceso.
