# Crítica F: Nueva actividad, Editar actividad y Mi cuenta

Base: `web/src` del worktree `ui-kit`. Solo lectura de código: nada se probó en navegador. Las medidas en px son cálculos sobre el CSS. Rutas relativas a `F:\CLAUDE\Kairos\.worktrees\ui-kit\web\src`.

## 1. Veredicto de especificidad

Está hecho para Kairos. La hoja con pestaña, las fechas en mono, «A cargo de» con «Todo {equipo}», la nota de qué pasa al cortar una serie, el aviso de datos sensibles, el interruptor de pestaña y los textos con consecuencias concretas no se podrían copiar a otra app.

Lo genérico está en la composición:
- El formulario es una columna de campos en el orden del modelo de datos.
- Mi cuenta es una pila de seis secciones con el mismo peso visual.

## 2. Heurísticas (0-4)

| # | Heurística | Nota | Qué daría el siguiente punto |
|---|---|---|---|
| 1 | Visibilidad del estado | 3 | «No hay cambios que guardar» se ve donde está el botón (F02) |
| 2 | Correspondencia con el mundo real | 3 | Menos jerga en Apps conectadas (F36) |
| 3 | Control y libertad | 2 | No perder lo escrito en un 409 ni con un «Cancelar» accidental (F01, F12) |
| 4 | Consistencia | 2 | Un solo patrón de ocupado, elegido, carga y error (F09, F17, F20, F21) |
| 5 | Prevención de errores | 3 | Separar y poder deshacer «Quitar subtarea» (F14) |
| 6 | Reconocer antes que recordar | 3 | Heredar el alcance y el día desde donde se abre «Nueva» (F11) |
| 7 | Flexibilidad y eficiencia | 2 | Poner fecha y responsable arriba (F06) |
| 8 | Estética y minimalismo | 2 | Jerarquía clara en Mi cuenta (F08) |
| 9 | Recuperarse de errores | 2 | Conservar el borrador tras un conflicto (F01) |
| 10 | Ayuda | 3 | Explicar «Días para terminarla» (F27) |

**Total: 25/40.**

## 3. Carga cognitiva y recorrido emocional

Fallan 3-4 de 8 puntos (moderada, cerca de alta):
- **Agrupación en trozos:** «Cuándo» junta de 7 a 10 controles.
- **Jerarquía visual:** en Mi cuenta los títulos plegables pesan igual que las secciones.
- **Opciones mínimas:** hay 5 saltos en el índice y 6 tipos en «Se repite».
- **Foco único:** Mi cuenta mezcla avisos, ausencias, seguridad, sesiones e integraciones.

Recorrido:
- **Crear:** empieza tranquilo, con una advertencia antes del título. El tramo de «Cuándo» es el valle. «Próximas fechas» es el mejor momento, porque confirma que la regla se entendió.
- **Peor final:** un 409 al editar. La persona pierde lo escrito y recibe la noticia en una nota de tono informativo.
- **Mi cuenta:** el guardado automático de avisos con hora («Guardado a las 10:42») da confianza.

## 4. Fortalezas

1. **Vista previa «Próximas fechas»** (`componentes/VistaPreviaRegla.tsx`): convierte una regla abstracta en fechas reales, con plazo «lun → mié». Lleva los errores al campo correcto y los anuncia una sola vez.
2. **Manejo del foco y de errores:** foco al primer campo con error, al agregar o quitar subtareas y al plegar la contraseña. Los códigos de recuperación quedan protegidos frente a recargas y salidas.
3. **Avisos que no mienten** (`SeccionAvisos.tsx:154-231`): guardado serializado y reversión a lo guardado si falla.

## 5. Hallazgos

Sin P0. P1: 2. P2: 14. P3: 30.

| ID | P | Heurística | Dónde (archivo:línea) | Qué está mal | Arreglo |
|---|---|---|---|---|---|
| F01 | P1 | 9, 3 | `pantallas/EditarActividad.tsx:37, 229-241` | Tras un 409, `setVuelta` remonta el formulario y borra todo lo escrito. El aviso pide «vuelve a escribirlos». | Guardar los valores escritos antes de recargar. Mantenerlos en el formulario y marcar qué campos cambiaron en el servidor, o como mínimo ofrecer «Recuperar lo que escribí». |
| F02 | P1 | 1 | `EditarActividad.tsx:203-206, 365` | «No hay cambios que guardar» se pinta en la cabecera, arriba de un formulario largo, sin mover el foco ni desplazar. En el celular se pulsa «Guardar cambios» (fijo abajo) y parece no hacer nada. | Mostrar la nota junto a `.formulario__acciones`, o enfocarla y desplazar hasta ella como el aviso de conflicto. |
| F03 | P2 | 4, 8 | `estilos/formulario.css:86-98`; `cuenta.css:456`; `SeccionAusencias.tsx` (`FormularioPedir`) | `.formulario__acciones` es `sticky` en todo celular, también dentro de la caja «Pedir ausencia». Queda una franja `--tarjeta` con sombra sobre una caja `--tarjeta-alzada`, pegada sobre la barra mientras se recorre Mi cuenta. | Acotar la regla a `form.formulario > .formulario__acciones`. |
| F04 | P2 | 8, 4 | `cuenta.css:613-618, 673-678` | `.aviso` tiene `column-gap: var(--e-4)` y `.avisos__cabeza` no tiene gap. El encabezado «Correo» queda 16 px corrido respecto de sus interruptores. | Dar `column-gap: var(--e-4)` a `.avisos__cabeza`, o quitarlo de `.aviso--dos`. |
| F05 | P2 | 5 | `formulario.css:198-202` | «Días de la semana» son 7 columnas. A 375 px cada botón mide unos 40 px de ancho y a 360 px unos 38, menos de los 44 px de PRODUCT.md. | Sangrar la rejilla a los bordes de la tarjeta, bajar el gap a 2 px o usar 4+3 por debajo de 24 rem. |
| F06 | P2 | 7, 8 | `componentes/FormularioActividad.tsx:249-365, 368`; `ConstructorRegla.tsx` (`junto`) | El orden es Título, Descripción, Hora opcional, Duración, «Se repite» y después la fecha. «A cargo de», lo principal para un jefe, queda al fondo, tras vista previa y arrastre. | Orden: Título → A cargo de → Se repite y fecha → hora y duración → categoría y prioridad → descripción y subtareas. |
| F07 | P2 | 1, 9 | `FormularioActividad.tsx:156, 366-374` | `hayResponsable = personas.length > 1`: si las personas cargan lento o fallan, «A cargo de» desaparece sin aviso. Un jefe puede guardarse a sí mismo algo que iba a asignar. | Usar `cargaPersonas` de `useAlcance`: «Cargando personas…» o un error con «Reintentar» en el lugar del bloque. |
| F08 | P2 | 8 | `cuenta.css:85-89, 106-108`; `Pruebas.tsx:239`; `ConectarIa.tsx` | La jerarquía está invertida. «Pruebas», «En Claude» y «En ChatGPT…» van a 16 px negrita en tinta, igual que los h2. Sus padres «Este navegador» y «Conectar una IA» van a 14 px en tinta 2. | `.plegable__titulo` a `--t-dato` fuerte en tinta 2, igual que `.cuenta__subtitulo`. |
| F09 | P2 | 4, 1 | `componentes/Boton.tsx:16` | `ocupado` pone `disabled`: el foco se pierde al enviar y el botón se ve deshabilitado. DESIGN.md («Generando…»), Pruebas y EsteEquipo usan `aria-busy` + `aria-disabled`. | Que `Boton` use el patrón `aria-*`, ignore el clic mientras está ocupado y comparta el estilo de ocupado. |
| F10 | P2 | 3 | `formulario.css:86-98` | No hay `scroll-padding-bottom`: la barra de acciones fija más la de navegación (unos 130 px) pueden tapar el campo enfocado, también el primero con error. | `html { scroll-padding-bottom: … }` en celular, o `scroll-margin-bottom` en los controles del formulario. |
| F11 | P2 | 6, 7 | `pantallas/NuevaActividad.tsx:14-34` | «Nueva» siempre arranca hoy y con «Tú», aunque se venga de ver a Diego o de otro día del calendario. | Preseleccionar la persona o el equipo del alcance y aceptar `?fecha=` desde el calendario. |
| F12 | P2 | 3, 5 | `FormularioActividad.tsx:449-462` | En la barra fija, «Cancelar» está a 8 px de «Guardar» y descarta sin preguntar. DESIGN.md lo decide así, pero en el celular un roce borra todo. | Con cambios sin guardar, pedir confirmación también en «Cancelar», o separarlo al extremo derecho. |
| F13 | P2 | 7, 2 | `pantallas/cuenta/ActivarTotp.tsx:88-101` | En el celular no se puede escanear el QR de la propia pantalla. Solo queda copiar la clave a mano. | Agregar el enlace «Abrir en mi app de autenticación» (`href={uri}`), primero en celular, con el QR como alternativa. |
| F14 | P2 | 5, 3 | `EditorSubtareas.tsx:65-69, 95-108`; `formulario.css:395` | Subir, bajar y quitar van pegados (sin gap). «Quitar» no se puede deshacer y en Editar borra marcas de hecha. | Separar «Quitar» y ofrecer «Deshacer», al menos para las que ya tienen texto. |
| F15 | P2 | 1, 9 | `SeccionAvisos.tsx:218-226, 449-470` | Si falla el guardado, el interruptor regresa solo. La explicación queda bajo la tabla, que en el celular puede estar fuera de vista, y no recibe foco. | Poner el error junto al renglón tocado o llevarlo a la vista. |
| F16 | P2 | 1 | `SeccionAusencias.tsx:72-76`; `SeccionAvisos.tsx:154-159` | (Por verificar en teléfono.) `#ausencias` desplaza al montar, cuando Avisos arriba aún está cargando. Sin anclaje de scroll del navegador, el destino se corre varios cientos de px. | Desplazar cuando las secciones de arriba terminen de cargar. |
| F17 | P3 | 4 | `formulario.css:242-247`; `cuenta.css:853+`; `detalle.css:363` | Hay dos formas de «elegido». Días y Prioridad van con relleno sólido (la forma de «hoy»). Minutos, color y alternativas van con marco y tinte (The Ring Not Frame Rule). | Usar marco, tinte y palomita en todos, o escribir la excepción en DESIGN.md. |
| F18 | P3 | 4 | `cuenta.css:58-62, 560`; `componentes.css` (secundario, interruptor) | El hover de borde es `--tinta` en saltos, minutos e interruptor, `--impresa` en secundario, color y días, y `--tinta-3` en campos. | Un solo token de hover por tipo de control. |
| F19 | P3 | 4 | `componentes.css:435-439, 546-551`; `SecretoUnaVez.tsx:55` | El título del secreto mide 16 px y el de los demás cuadros 20 px. Las acciones van en `space-between` y no como `.dialogo__acciones`. | Usar `.dialogo__titulo` y `.dialogo__acciones`. |
| F20 | P3 | 4 | `componentes.css:121-129`; `seguimiento.css:430-445` | Hay dos giros: `.boton__giro` (16 px, 1400 ms) y `.giro` (20 px, 900 ms), este definido en la hoja de Seguimiento. Con movimiento reducido se ven distinto. | Un solo giro en `componentes.css` con token de duración. |
| F21 | P3 | 4 | `EditarActividad.tsx:70-105`; `SeccionAvisos.tsx:343-351`; `AvisosDiferidos.tsx`; `EsteEquipo.tsx:75` | Carga: esqueleto, caja punteada con giro o texto suelto. Fallo: `.fallo` con botón primario o `.alerta` con secundario. Hay `<button className="boton">` a mano en lugar de `Boton`. | Componentes `Cargando` y `FalloSeccion` del kit, y siempre `Boton`. |
| F22 | P3 | 1 | `SeccionTotp.tsx:85, 92`; `SeccionApps.tsx:86`; `SeccionAusencias.tsx:148` | Activar o desactivar 2FA, revocar o pedir ausencia solo se anuncian al lector. Contraseña y Avisos sí muestran confirmación. | Una `Nota` de éxito igual en todas. |
| F23 | P3 | 4 | `MiCuenta.tsx:94-116`; `cuenta.css:39, 63-71` | DESIGN.md pide 3 saltos solo en celular. Hay 5 (dos renglones a 375 px) y se ven hasta 80 rem. El comentario del CSS aún dice «tres». | Actualizar DESIGN.md o reducir los saltos, y ocultarlos desde 48 rem si es «solo celular». |
| F24 | P3 | 4 | `SeccionAusencias.tsx:181` | El periodo de la ausencia va en texto normal. The Typed Entry Rule pide mono para fechas. | Envolverlo en `.registro`. |
| F25 | P3 | 4 | `api/conexiones.ts:47`; `ConectarIa.tsx` (párrafo final) | La casilla se anuncia como «Solo lectura» y la etiqueta de la lista dice «Lectura». | «Solo lectura» en los dos. |
| F26 | P3 | 4 | `SelectorAlcance.tsx:60`; `Campo.tsx:115` | La flecha del select mide 20 px en el alcance y 16 px en los campos. | `chico` en los dos. |
| F27 | P3 | 10, 4 | `FormularioActividad.tsx:322-339` | «Días para terminarla» no dice qué cambia, va a todo el ancho sin «días» (Duración va corta con «min»), no dice «(opcional)» y usa «1» como placeholder. | Sufijo «días», ancho corto y ayuda «Mientras dura el plazo aparece como pendiente, no atrasada». |
| F28 | P3 | 8 | `FormularioActividad.tsx:265-286` | Duración se muestra deshabilitada con «Indica primero la hora». | Mostrarla solo cuando hay hora. |
| F29 | P3 | 5 | `CamposRegla.tsx:111-126` | «Cada año» deja elegir 31 de febrero sin la ayuda que sí tiene la mensual. | Limitar los días según el mes o dar la misma ayuda. |
| F30 | P3 | 5 | `FormularioActividad.tsx:244-245` | `maxLength` 200 y 2000 recortan lo pegado sin avisar. | Contador al acercarse al límite. |
| F31 | P3 | 4 | `pantallas/nuevaSerie.ts` (`validarLocal`); `ActivarTotp.tsx`; `FormularioActividad.tsx:483` | Unos mensajes llevan punto y otros no («El título es obligatorio» frente a «Elige al menos una persona.»). | Punto en todos. |
| F32 | P3 | 8 | `FormularioActividad.tsx:239` | El aviso de datos sensibles nombra «comentarios», que no existen aquí, y sale en «Desde una fecha», donde no hay texto que capturar. | Mostrarlo solo con los grupos `datos` o `subtareas` y ajustar la frase. |
| F33 | P3 | 4 | `EditarActividad.tsx:403-409` | En la misma pantalla, quedarse se llama «Cancelar» en un cuadro y «Seguir aquí» en el otro. | «Seguir aquí» en los dos. |
| F34 | P3 | 9, 4 | `EditarActividad.tsx:350-364`; `administracion/Suplencias.tsx:20` | El conflicto con pérdida de datos usa `.nota` (tinte informativo). En suplencias el mismo caso es una `.alerta` con «Volver a cargar». | Un solo componente de conflicto. |
| F35 | P3 | 10 | `SeccionAusencias.tsx:187` | Solo las solicitadas tienen «Retirar». Una aprobada futura no dice cómo cancelarla. | «Para cambiarla, pídelo a tu jefe.» |
| F36 | P3 | 2, 8 | `SeccionApps.tsx:95`; `ConectarIa.tsx:39-42, 96-105` | Párrafo de unas 45 palabras y jerga (MCP, OAuth, Streamable HTTP). La frase de jefes la ve también un miembro. | Partirlo en dos líneas, condicionar por rol y dejar la jerga en el plegable técnico. |
| F37 | P3 | 1 | `SeccionAvisos.tsx:373-445` | La columna «Notificación» se puede encender sin ningún navegador activado, y entonces nada llegará. | Con 0 navegadores, decirlo bajo el encabezado de la columna. |
| F38 | P3 | 9 | `EsteEquipo.tsx:151-154` | «Toca el candado junto a la dirección» no sirve en la PWA instalada (sin barra) ni con ratón. | Texto según modo instalado o navegador. |
| F39 | P3 | 4, 2 | `SeccionTotp.tsx:150, 157` | Los botones dicen solo «Activar» y «Desactivar». | «Activar verificación» y «Desactivar verificación». |
| F40 | P3 | 5 | `SeccionContrasena.tsx` | No se puede mostrar la contraseña, con mínimo de 12 caracteres en celular. | Botón «Mostrar» en `Campo` para contraseñas. |
| F41 | P3 | 3 | `FormularioActividad.tsx:112-132` | No se guarda borrador: si el sistema cierra la PWA en segundo plano, se pierde. | Borrador en `sessionStorage`, borrado al guardar o descartar (ojo con los datos sensibles). |
| F42 | P3 | 9, 1 | `VistaPreviaRegla.tsx:56, 101-107` | El fallo de red no ofrece «Reintentar». Cada cambio sustituye la lista por «Calculando…» y la altura brinca. | Conservar la lista atenuada y agregar reintento. |
| F43 | P3 | 6 | `MiCuenta.tsx:80`; `InterruptorTema.tsx` | En Mi cuenta el tema es un icono solo, junto a «Cerrar sesión». | Mostrar «Tema claro/oscuro» en esta ubicación. |
| F44 | P3 | 4 | `detalle.css:344-367` | Las alternativas (tarjetas tocables) no tienen hover ni respuesta al pulsar. | El mismo hover y `:active` que los demás elegibles. |
| F45 | P3 | 4 | `cuenta.css:122, 683, 750, 853`; `componentes.css:584, 603, 615` | Valores sueltos: `160ms ease-out`, `180ms cubic-bezier(...)`, `2px`, `2.75rem`. | `--d-rapida`, `--d-media`, `--curva-salida`, `--tactil`, `--borde-foco`. |
| F46 | P3 | 4 | `SeccionApps.tsx`; `SeccionAusencias.tsx` | Mi cuenta usa clases de otro contexto: `.admin__vacio`, `.avisos__cargando`, `.cat-fila__acciones`, `.acceso__cuenta`. | Renombrarlas como piezas del kit (`.vacio-seccion`, `.cargando-seccion`, `.fila-acciones`). |

## 6. Incoherencias con otras pantallas o DESIGN.md

- **Elegido:** dos formas distintas (F17).
- **Ocupado:** `disabled` en `Boton` frente a `aria-busy` en Seguimiento, Pruebas y EsteEquipo (F09). El texto cambia a «Activando…» o «Pidiendo…», pero «Guardar actividad» y «Cerrar sesión» no cambian.
- **Giros:** dos componentes (F20).
- **Carga y fallo:** tres formas de cargar y dos de fallar (F21).
- **Confirmación de éxito:** `Nota` en Hoy y en el detalle tras crear o editar; en parte de Mi cuenta solo el lector se entera (F22).
- **Aviso de datos sensibles:** `Nota` en la actividad y texto de ayuda gris en «Pedir ausencia».
- **Errores de sección:** `.campo__error` en el guardado de avisos y `.alerta` en el resto.
- **Volver:** Editar tiene «Volver al detalle»; Nueva no tiene «Volver» y «Cancelar» siempre va a Hoy.
- **Borde punteado:** significa omitida, etiqueta apagada, notificaciones bloqueadas y «cargando».
- **DESIGN.md desactualizado:** el orden de Mi cuenta no menciona Ausencias y habla de 3 saltos (F23).
- **Cuadros:** dos tamaños de título (F19).

## 7. Inventario de movimiento

| Dónde | Qué |
|---|---|
| `estilos/tokens.css` (bloque «Movimiento» y final) | `--d-rapida` 120 ms, `--d-media` 200 ms, `--d-pulso` 1400 ms, `--espera-lenta` 400 ms, `--curva-salida`; con movimiento reducido las tres duraciones van a 0 |
| `componentes.css:46-53` | `.boton`: transición de fondo, borde y transform; `:active` escala 0.97 |
| `componentes.css:56-60` | Sin escala con movimiento reducido |
| `componentes.css:128` | `.boton__giro`: `girar` 1400 ms |
| `componentes.css:153` | `.campo__control`: `border-color` |
| `componentes.css:354-362` | `.cargando__giro`; los dos giros se apagan con movimiento reducido |
| `componentes.css:603, 615, 672-677` | Interruptor: pista 160 ms, pestaña 180 ms; la palomita aparece sin transición; respeta movimiento reducido |
| `formulario.css:232-233` | `.dias__dia`: fondo y borde; sin `:active` |
| `cuenta.css:122-133` | Flecha de `.plegable` gira 160 ms; respeta movimiento reducido; el contenido aparece de golpe |
| `seguimiento.css:430-445` | `.giro` 900 ms; estático con movimiento reducido |
| `app.css:688, 698` | `.casilla__caja` (opciones del formulario): transición y escala 0.92 |
| `app.css:918, 948-962` | Esqueleto de Editar: `pulso`; apagado con movimiento reducido |
| `app.css:1178-1184` | `.boton-icono` (subtareas): transición y escala 0.95 |
| `SeccionAvisos.tsx:158`, `cuenta/SeccionAusencias.tsx:74` | `scrollIntoView` instantáneo; los saltos `<a href="#…">` también |

Sin movimiento hoy:
- Entrada y salida de `Modal`.
- Cambio de paso en Editar.
- Campos que aparecen según «Se repite».
- «Desde» y la lista de personas dentro de las alternativas.
- Agregar, quitar y reordenar subtareas.
- Desplegar el formulario de contraseña, 2FA o ausencia.
- Fila que desaparece al revocar.
- `:active` en `.minuto`, `.color`, `.cuenta__salto`, `.alternativa` y `.tema`.

## 8. Personas

**Casey (celular, una mano). Crear una actividad semanal.**
- Lee la advertencia, escribe el título y baja más allá de descripción, hora y duración para elegir «Se repite» (F06).
- Toca días de unos 38-40 px de ancho (F05).
- «Cancelar» está junto a «Guardar» (F12).
- Si la interrumpen y el sistema cierra la app, pierde todo (F41).

**Jordan (primera vez). Activar la verificación y los avisos.**
- El botón «Activar» no dice qué activa (F39).
- En el teléfono no puede escanear su propio QR (F13).
- Enciende «Notificación» y cree que ya llegarán (F37).
- En Apps conectadas encuentra MCP y OAuth (F36).

**Sam (teclado y lector).**
- Al pulsar «Guardar», el botón queda `disabled` y el foco cae al documento (F09).
- La barra fija puede tapar el campo enfocado (F10).
- A favor: etiquetas, `aria-describedby`, foco al error y cuadros atrapados.

**Jefa de equipo (PRODUCT.md). Asignar a alguien mientras ve sus pendientes.**
- Está viendo a Diego, pulsa «Nueva» y el formulario dice «Tú» (F11).
- «A cargo de» está al final (F06).
- Si las personas no cargaron, el bloque ni aparece y se asigna a sí misma (F07).
- Al editar en paralelo con alguien, pierde lo escrito (F01).
