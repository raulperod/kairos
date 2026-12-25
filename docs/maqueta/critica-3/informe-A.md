# Crítica de diseño (área A): Administración, Bitácora y Seguimiento

Lectura de código en `F:\CLAUDE\Kairos\.worktrees\ui-kit\web\src`, sin navegador. Lo que depende del render (anchos a 320 px, teclado del campo de fecha) va marcado «verificar».
Rutas abreviadas: `adm/` = `pantallas/administracion/`, `seg/` = `pantallas/seguimiento/`.

## 1. Veredicto de especificidad
**Hecho para Kairos en Seguimiento y Bitácora; genérico en Administración.**
- Seguimiento y Bitácora son reconocibles: resumen en frase («Cumpliste el 89 %…»), glifo por estado en la columna de la casilla, jinete de categoría, hora tecleada al margen, relleno = porcentaje, frases de bitácora con «» y vacíos que dicen qué se filtró.
- Administración es una pila de cinco CRUD (título, botón secundario, filas con regla y enlaces de texto). La mitad (Ausencias, Respaldo) parece añadida al final: otra jerarquía, otros vacíos y otros nombres de acción. La charola de kárdex solo se nota en colores y reglas.

## 2. Heurísticas de Nielsen (26/40)
| # | Heurística | Nota | Lo que da el siguiente punto |
|---|---|---|---|
| 1 | Visibilidad del estado | 3 | Aviso visible tras guardar en Administración (hoy solo región `solo-lector`), y nada de saltos de diseño al llegar con ancla (A-05, A-06). |
| 2 | Lenguaje del mundo real | 3 | Quitar «n.º 7», «Access» y «Rol»/«papel» (A-17, A-19, A-20). |
| 3 | Control y libertad | 2 | No perder lo capturado al cambiar de formulario o volver de Suplencias (A-03, A-04). |
| 4 | Consistencia | 2 | Un solo patrón para ocupado, error, vacío y acciones de fila (sección 6). |
| 5 | Prevención de errores | 2 | Resolver «Cancelar / Cancelar la ausencia» y el campo de fecha que consulta a medio teclear (A-01, A-02). |
| 6 | Reconocer antes que recordar | 3 | Acciones de ausencia que digan qué abren (A-08). |
| 7 | Flexibilidad y eficiencia | 2 | De una cifra al historial filtrado; atajos de periodo en Bitácora (A-14, A-15). |
| 8 | Estética y minimalismo | 3 | Jerarquía de títulos en Administración y menos controles antes del contenido (A-07, A-14). |
| 9 | Recuperación de errores | 3 | `motivoDelFallo` en todas partes y error junto a lo que falló (A-09, A-10). |
| 10 | Ayuda | 3 | Explicar en Suplencias qué es «Pausada» y que «Aprobar» aprueba la ausencia (A-12). |

## 3. Carga cognitiva y recorrido emocional
**Carga: moderada (3 de 8 fallos).**
- Falla *foco único*: Administración junta cinco tareas en una página.
- Falla *pocas opciones*: 5 saltos más Bitácora arriba; en Seguimiento, buscar, 5 atajos, 2 fechas, 2 listas, 2 descargas y 2 pestañas antes de la primera fila.
- Falla *jerarquía visual*: en Administración el nombre de una cuenta (17 px) pesa más que el título de su sección (16 px).
- Bien: agrupación, revelado progresivo (filtros en celular, anteriores, cifras), memoria de trabajo y una decisión por cuadro.

**Recorrido.** Seguimiento es sereno: la frase abre, las formas no alarman y los vacíos ofrecen salida. El valle está en Administración: aprobar una ausencia obliga a ir a otra vista, elegir suplente actividad por actividad y confiar en que «Volver» no borra nada (sí borra). El otro pico de ansiedad es el diálogo «Cancelar» contra «Cancelar la ausencia». El cierre de cada acción es invisible a la vista: el formulario desaparece sin confirmación.

## 4. Fortalezas
1. **Estados por forma y palabra** (`seg/Historial.tsx`, `.hist--*`; `seg/Grafica.tsx` con tabla siempre en el DOM; `.muestra-serie`): nada depende del color.
2. **Carga, vacío y fallo resueltos**: esqueletos con la forma real, vacíos que nombran el filtro («Nada coincide con «x» en Compras»), 422 llevado a su campo, filtros en la URL y respuestas tardías descartadas.
3. **Foco y concurrencia cuidados**: `useFoco` devuelve el foco al botón de origen, el 409 ofrece «Volver a cargar», «Generando…» conserva el foco y el secreto de una vez no se cierra por accidente.

## 5. Hallazgos
| ID | P | Heurística | Dónde (archivo:línea) | Qué está mal | Arreglo |
|---|---|---|---|---|---|
| A-01 | P1 | 5, 2 | `adm/SeccionAusencias.tsx:141` + `componentes/Dialogo.tsx` | El diálogo ofrece «Cancelar» (no hacer nada) junto a «Cancelar la ausencia» (hacerlo). Es fácil pulsar el contrario, sobre todo en celular. La fila también dice «Cancelar» (l. 292-294), igual que el de cerrar formularios. | Añadir `cancelar?: string` a `Pregunta` y pasar «Conservar la ausencia»; en la fila, «Cancelar ausencia». |
| A-02 | P1 | 5, 9 | `seg/Filtros.tsx:78-79`, `adm/Bitacora.tsx` (`bita-desde`/`bita-hasta`), `fechas.ts:79` | El campo de fecha es controlado y `fechaValida` acepta el año 0002. Al teclear el año, cada dígito es una fecha válida: se reescribe la URL y salta «El periodo pasa de 366 días» a media captura. Borrar el campo no hace nada. Verificar en navegador. | Borrador local y aplicar en `onBlur`/Enter, o ignorar años menores de 2000. Un solo componente de periodo para las dos pantallas. |
| A-03 | P1 | 3, 5 | `adm/Suplencias.tsx:262` | «Volver a las ausencias» descarta sin avisar todas las suplentes elegidas. El formulario de actividad sí pregunta «¿Salir sin guardar?». | Si `elecciones` difiere de lo cargado, usar `DialogoDescartar`. |
| A-04 | P2 | 3 | `adm/SeccionCuentas.tsx:167`, `adm/SeccionCategorias.tsx:319`, `adm/SeccionAusencias.tsx` (`cambiando`) | Pulsar «Editar» en otra fila cierra la abierta y pierde lo escrito, sin aviso. Cuentas además permite «Nueva cuenta» y una edición a la vez, y ningún formulario en línea se cierra con Escape. | Un solo formulario abierto por sección; si tiene cambios, preguntar; Escape = Cancelar. |
| A-05 | P2 | 1 | `adm/SeccionRespaldo.tsx:51-55`, `adm/SeccionAusencias.tsx:52-56` | Al llegar con `#respaldo` o `#ausencias` se hace scroll al montar, cuando Categorías y Ausencias aún cargan; al crecer empujan el destino fuera de vista. | Desplazar cuando las secciones de arriba terminen, o reservarles altura. |
| A-06 | P2 | 1 | `Administracion.tsx:126-129` (y l. 75-78) | El éxito («Cuenta actualizada», «Categoría creada», «Ausencia aprobada») solo existe en `p.solo-lector`. Quien ve la pantalla solo nota que el formulario desapareció. | Línea de estado visible junto a la sección, como «Guardado a las 10:42» de Mi cuenta, con palomita impresa. |
| A-07 | P2 | 8, 6 | `formulario.css:63` (`.formulario__titulo`), `cuenta.css:407` (`.cuenta-fila__nombre`) | Los títulos de sección miden 16 px, menos que el nombre de cada cuenta (17 px) e igual que `.cuenta-formulario__titulo` y `.suplencias__titulo`. En una página de cinco secciones no se sabe dónde empieza cada una. | `.admin__seccion > h2, .admin__cabeza h2` a `--t-encabezado` (20 px). |
| A-08 | P2 | 2, 6 | `adm/SeccionAusencias.tsx:286-290` | «Editar» abre Suplencias, no edita la ausencia; las fechas están en «Cambiar fechas». | «Suplencias» en lugar de «Editar». |
| A-09 | P2 | 9 | `adm/SeccionCuentas.tsx:113,147` | Si falla restablecer, el `Alerta` aparece arriba de toda la sección, lejos de la fila, y el foco hace saltar la página. | Pintar el aviso dentro de la fila abierta. |
| A-10 | P2 | 9, 4 | `adm/SeccionCuentas.tsx:113`, `adm/FormularioCuenta.tsx:102`, `adm/SeccionEquipos.tsx:35` | Muestran `error.mensaje`; el resto usa `motivoDelFallo`. Sin red, Cuentas y Equipos no dicen «Revisa tu conexión a la red de la oficina». | `motivoDelFallo(error)` en los tres. |
| A-11 | P2 | 4 | `componentes/Boton.tsx`, `seg/Exportar.tsx:84`, `adm/Bitacora.tsx:90`, `seguimiento.css:422-438`, `componentes.css:120-129` | Tres «ocupado»: `Boton ocupado` usa `disabled` (pierde el foco); Exportar usa `aria-disabled` + `.giro` (900 ms, 20 px); «Cargar más» usa `aria-disabled` + `.boton__giro` y queda gris con `cursor: not-allowed`, como deshabilitado. | Que `Boton ocupado` use `aria-busy` + `aria-disabled` e ignore el clic; llevar `.exportar .boton[aria-busy]` a `componentes.css`; un solo giro. |
| A-12 | P2 | 2, 3 | `adm/Suplencias.tsx:259`; `adm/SeccionAusencias.tsx:244-249` | Dentro de «Revisar», «Aprobar» no dice qué aprueba, no hay «Rechazar» y «Pausada» no se explica. | «Aprobar ausencia», «Rechazar» en la misma vista y una línea: «Pausada: no corre ni cuenta como atraso». |
| A-13 | P2 | 4, 8 | `formulario.css:89-97` + `cuenta.css:456` | La barra fija de celular `.formulario__acciones` se aplica dentro de `.cuenta-formulario`: fondo `tarjeta` sobre caja `tarjeta-alzada`, márgenes negativos sobre el borde y sombra de barra en una fila de lista. Verificar. | Limitar lo pegajoso a `.hoja__tarjeta > .formulario`, o en `.cuenta-formulario` poner `position: static; margin-inline: 0; box-shadow: none`. |
| A-14 | P2 | 8, 7 | `adm/Bitacora.tsx:42`, función `Filtros` | En celular, Desde, Hasta, Persona, Tipo, atajo y ayuda ocupan la pantalla antes de la primera entrada; no hay atajos de periodo. Seguimiento sí pliega y sí tiene atajos. | Plegar tras «Periodo y filtros» con resumen y reutilizar `.atajos`. |
| A-15 | P2 | 7 | `seg/Estadisticas.tsx:209` (`NotaPeriodo`) y «Por persona»/«Por categoría» | «52 siguen sin resolver» no lleva a ningún lado; hay que cambiar de pestaña, abrir filtros y elegir estado. | Enlace a `/seguimiento?…&estado=sin_resolver` (igual por categoría en su tabla). |
| A-16 | P2 | 4, A11y | `seg/Grafica.tsx:120` | Cuatro o cinco botones se llaman igual, «Ver cifras»; en la lista de botones del lector no se distinguen. | Añadir `<span className="solo-lector"> {titulo}</span>`. |
| A-17 | P2 | 2 | `adm/describirEntrada.ts:290` | «renombró el equipo n.º 3 a «X»»: jerga de base de datos aunque el equipo existe. | «renombró un equipo a «X»» (o guardar el nombre anterior en el detalle). |
| A-18 | P2 | A11y, 6 | `seguimiento.css:1099-1113` (`.racha__titulo`, `seg/Estadisticas.tsx:421`) | El enlace es tinta plena sin subrayado y solo se revela al pasar el cursor; en celular no se sabe que se toca, y mide unos 22 px de alto. | Que todo `.racha` responda (patrón `::after` de `.hist__titulo`) o subrayado permanente. |
| A-19 | P3 | 4, 2 | `adm/FormularioCuenta.tsx:129` | Etiqueta «Rol»; la bitácora y DESIGN dicen «Papel». | «Papel». |
| A-20 | P3 | 2 | `adm/describirEntrada.ts:216,259,402,474` | «Correo de Access», «Cuenta n.º 5», «actividad n.º 88» y la acción técnica cruda (`serie.x`). | «Correo con el que pasó el acceso de la red», nombres cuando existan y, para lo desconocido, «hizo un cambio (serie.x)». |
| A-21 | P3 | 4 | `adm/SeccionAusencias.tsx:754` contra l. 501 y 617 | En el cuadro de rechazo el aviso general va bajo el campo; en los demás formularios, arriba. | Arriba. |
| A-22 | P3 | 4 | `adm/SeccionRespaldo.tsx:164` | Único botón ocupado que no cambia de texto. | «Bajando…». |
| A-23 | P3 | 4 | `adm/SeccionRespaldo.tsx:164` y `seg/Exportar.tsx:86` | «Bajar» contra «Descargar». | «Descargar respaldo». |
| A-24 | P3 | 4 | `adm/SeccionRespaldo.tsx:177`, `adm/SeccionEquipos.tsx:85` | Frases sin punto final, los demás vacíos sí lo llevan. | Añadir punto. |
| A-25 | P3 | 4 | `adm/SeccionCategorias.tsx:208` | Solo «Eliminar categoría» lleva icono en la confirmación. | Regla única: icono en todas o en ninguna. |
| A-26 | P3 | 5 | `adm/SeccionCategorias.tsx:354` | Toda categoría nueva nace «azul»; salen repetidas. | Preseleccionar el primer color libre. |
| A-27 | P3 | A11y, 5 | `cuenta.css:488` (`.cat-fila__acciones`, `gap: var(--e-1)`) | «Editar» y «Eliminar» a 4 px; con tres botones no hay `flex-wrap` y a 320 px probablemente desborda (verificar). | `flex-wrap: wrap; gap: var(--e-2)`. |
| A-28 | P3 | 1, A11y | `adm/Suplencias.tsx:202` | «Poner en todas» no anuncia nada. | Anunciar «N actividades quedan con Ana». |
| A-29 | P3 | 4 | `cuenta.css:1228` (`.suplencias__no-aplica`) | Rojo `peligro` para una advertencia que no es un error (DESIGN: rojo solo errores). | Tinta normal con icono, como `.nota`. |
| A-30 | P3 | 1 | `seg/Filtros.tsx:40,118` | Con los filtros plegados no se pueden quitar: «Quitar filtros» vive dentro. | Sacar `.filtros__pie` junto al resumen en celular. |
| A-31 | P3 | 1 | `seg/Seguimiento.tsx:141` | El `Suspense` pinta una charola vacía de 2 px y luego salta al esqueleto. | Usar `EstadisticasCargando` (en archivo que no arrastre la carga diferida). |
| A-32 | P3 | 2 | `seg/Historial.tsx:90`, `adm/Bitacora.tsx:73`, `fechas.ts:61` | La cabeza de día no lleva año; en periodos de otro año o que lo cruzan es ambigua. | `fechaLargaConAnio` cuando no es el año en curso. |
| A-33 | P3 | 6 | `seg/Historial.tsx:97` | El número suelto a la derecha del día («3») no dice qué es. | «3 fechas». |
| A-34 | P3 | 9 | `adm/Bitacora.tsx:120` (`useCuentas`) | Si fallan las cuentas, «Persona» queda solo en «Todas», sin explicación. | Ayuda bajo el campo y reintento. |
| A-35 | P3 | 7, 4 | `adm/Bitacora.tsx:271` | El vacío sin filtros pide un periodo más largo pero no da botón (Seguimiento sí: «Ver los últimos 30 días»). | Botón «Ver los últimos 30 días». |
| A-36 | P3 | 8 | `seg/Seguimiento.tsx:119`, `.seg-barra` | En celular las descargas van a todo el ancho antes de las pestañas y del historial. | Moverlas al pie o a un botón «Descargar» compacto. |

## 6. Incoherencias con otras pantallas y con DESIGN.md
- **Orden de secciones:** jefe ve Ausencias y luego Categorías (`Administracion.tsx:79-80`); admin, Categorías y luego Ausencias (l. 167-168). Fijar Ausencias primero tras Cuentas/Equipos, o primero de todo cuando hay pendientes.
- **DESIGN.md desactualizado:** «Administración (crítica 2)» describe tres saltos; el código tiene cinco (Ausencias y Respaldo) y no hay sección de Ausencias ni del orden.
- **Vacíos, tres formas:** `p.admin__vacio` (Cuentas/Equipos/Categorías/Ausencias), `Nota` («Aún no hay equipos. Crea un equipo primero…») y `.vacio` con título y texto (Seguimiento/Bitácora).
- **Encabezado de página:** Seguimiento usa `h1` plano en `.cal-cabeza`; Administración y Bitácora, `h1.separador__pestana` sobre `.hoja`.
- **Resultados largos:** Bitácora «Cargar más»; Historial corta en 500 con nota arriba y abajo.
- **Cabeza de día:** `.hist-dia__cabeza` (cuenta, `regla`) contra `.bita-dia__cabeza` (sin cuenta, `regla-fuerte`).
- **Caja de fallo:** `.fallo` dentro de `.hoja__tarjeta` queda como caja dentro de caja; los vacíos sí se aplanan (`.seg-vacio`, `.bita-vacio`) y los fallos no.
- **Acciones de fila:** «Editar» (cuentas, categorías, ausencias), «Cambiar nombre» (equipos), y en ausencias hasta tres enlaces.
- **Cargando:** `.cargando` con giro en Administración; esqueleto en Seguimiento y Bitácora.
- **Valores sueltos que deberían ser tokens:** `900ms` (`seguimiento.css:437`), `160ms ease-out` (`cuenta.css:122`), `160ms`/`180ms` y la curva escrita a mano (`componentes.css:603,615`), `grid-template-columns: 3.25rem/4rem` repetido en `.entrada` y `.bita-esqueleto`, `16rem` en `.hist` y `.suplencias__fila`.
- **Clases prestadas:** Administración usa `cuenta__salto`, `cuenta__indice`, `cuenta__subtitulo`, `cuenta__formulario` y `cat-fila__acciones` (también en ausencias), y a la vez `cuenta-formulario` contra `cuenta__formulario` (dos cosas distintas con casi el mismo nombre). Para el ui-kit: `ListaFilas`, `AccionesDeFila`, `FormularioEnFila`, `Vacio`, `Fallo`, `Cargando`, `Periodo`.
- **Duplicados:** el bloque `.fallo` + «Reintentar» está copiado en al menos 7 sitios del área; `porDia` (Bitácora) y `agrupar` (Historial) son el mismo algoritmo.
- **PDF:** `seg/pdf.ts` usa `REGLA #c9d2cd`, distinta de los valores aplanados de DESIGN.

## 7. Inventario de movimiento
| Dónde | Qué |
|---|---|
| `seguimiento.css:175-182` | Flecha de «Periodo y filtros» gira con `--d-media`; el panel aparece sin transición. |
| `seguimiento.css:430-446` | `.giro` 900 ms; con movimiento reducido, quieto y con otro borde. |
| `seguimiento.css:752-765` | `.esqueleto__glifo` pulso `--d-pulso`; apagado con reducido. |
| `app.css:913-966` | `.esqueleto__barra`, `@keyframes pulso`; apagado con reducido. |
| `cuenta.css:115-133` | `.plegable__flecha` 160 ms ease-out («Anteriores» de ausencias); apagado con reducido. |
| `componentes.css:46-60` | `.boton`: fondo, borde y `scale(0.97)` al pulsar; sin escala con reducido. |
| `componentes.css:128,354-362` | `.boton__giro`, `.cargando__giro`; apagados con reducido. |
| `componentes.css:153` | Borde de `.campo__control`. |
| `base.css:100` | `@keyframes girar`. |
| `seg/opcionesGraficas.ts:189,289` | ECharts con `animation: false`. |
| `adm/SeccionAusencias.tsx:54`, `adm/SeccionRespaldo.tsx:53` | `scrollIntoView` sin `behavior` (salto seco). |
| Sin movimiento | Diálogos y `Modal`, formularios en línea, `.atajo`, `.cuenta__salto`, `.pestanas__pestana`, `.color`, fondo de `.hist` al pasar el cursor, «Ver cifras», cambio de pestaña. `.atajo`, `.cuenta__salto` y las pestañas no tienen `:active`, los `.boton` sí. |

## 8. Personas
**Alex (administra con prisa), aprobar una ausencia.** Entra por el aviso, la página se mueve (A-05), pulsa «Revisar», elige «Poner a» y «Poner en todas», «Aprobar». Bien: atajo masivo y equipo con pendientes preseleccionado. Banderas: sin Escape en formularios en línea, sin «Rechazar» dentro, sin confirmación visible (A-06).

**Sam (teclado y lector), ver cumplimiento.** Encabezado, filtros, pestaña, resumen en frase y tablas: recorrido bueno, foco visible y región viva única. Banderas: botones «Ver cifras» iguales (A-16); teclear fechas dispara alertas a medias (A-02); cambiar de pestaña no mueve el foco.

**Casey (celular, una mano), revisar su historial.** Buscar a la vista y filtros plegados: bien. Banderas: descargas antes del contenido (A-36), no puede quitar filtros sin abrir (A-30), rachas que no parecen tocables (A-18), en Bitácora media pantalla de filtros (A-14).

**Marta, jefa de un equipo de 6 (PRODUCT.md).** Abre «Admin.», registra una ausencia y reparte pendientes. Lee «Editar» y espera cambiar fechas (A-08); vuelve a la lista y pierde lo elegido (A-03); quiere cancelar y el cuadro le ofrece dos «Cancelar» (A-01). En Seguimiento ve que hay sin resolver pero no puede tocar la cifra (A-15).
