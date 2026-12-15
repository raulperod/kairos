# Subtareas por el MCP — diseño

## Para qué

Que un agente conectado al MCP de Kairos maneje las subtareas igual que alguien en la interfaz web: crearlas junto con el pendiente, agregarlas, renombrarlas, marcarlas por día, quitarlas y reordenarlas. Hoy `detalle_pendiente` solo devuelve los títulos y ninguna herramienta las escribe. Las reglas (límite de 20, validación del título, permisos) deben ser exactamente las de la app, no una copia aparte.

## Cómo funcionan hoy las subtareas

- Tabla `subtareas (id, serie_id, titulo, orden)`: son de la actividad (serie), en orden. El `id` nunca se reutiliza (migración 0003).
- «Hecha» no está en la subtarea: está por día en `subtareas_hechas (ocurrencia_id, subtarea_id)`. En una actividad que se repite, cada fecha tiene sus marcas.
- La web edita la lista completa con `PATCH /api/series/:id {subtareas: [{id?, titulo}]}` (las que traen `id` se conservan, sin `id` se crean, las que faltan se borran) y marca con `PUT /api/series/:id/ocurrencias/:fecha/subtareas/:subtarea_id {hecha, version}`.
- Validación en `api/src/actividades/cuerpo.rs`: `SUBTAREAS_MAXIMAS = 20` (`limite_de_subtareas`, «No puede haber más de 20 subtareas») y `titulo_subtarea` (recortado, 1 a `TITULO_SUBTAREA_MAXIMO = 200` caracteres, sin caracteres de control; mensaje `MENSAJE_SUBTAREAS`). El alta `POST /api/series` ya acepta `subtareas: [títulos]`.
- El MCP (`mcp/`) no toca la base: llama al API por Service Binding y el API solo acepta una lista cerrada de rutas (`permiso_de` en `api/src/auth/mcp.rs`, que hoy excluye todo `DELETE`) y de herramientas (`HERRAMIENTAS`, 8). Por el MCP solo se edita lo personal (`exigir_personal_mcp`) y se completa lo que se tiene a cargo (`exigir_a_cargo_mcp`); en las ocurrencias el API rellena la `version` vigente (`con_version_vigente`).

## Metas

- `crear_pendiente` acepta `subtareas` (lista de títulos, máximo 20).
- Herramientas nuevas: `agregar_subtareas`, `editar_subtarea`, `eliminar_subtarea`, `reordenar_subtareas`.
- `detalle_pendiente` devuelve el `subtarea_id` de cada una y, con `fecha`, si está hecha ese día.
- Pruebas del límite de 20, de permisos y de subtarea inexistente.

## No metas

- `editar_pendiente` no cambia subtareas (para eso están las herramientas nuevas).
- La interfaz web no cambia: sigue usando el `PATCH` de la serie.
- Sin cambios de esquema ni migraciones.

## Anti-metas

- Validaciones distintas entre web y MCP (otro límite, otro largo de título, otro mensaje).
- Que el MCP pueda editar subtareas de actividades que no son personales, o ver o tocar las de otro usuario.
- Pasar de 20 subtareas por llamadas simultáneas.
- Guardar títulos de subtareas en la auditoría (pueden traer datos sensibles).

## Enfoques considerados

- **A. Rutas nuevas para subtareas en el API (elegido).** Rutas por subtarea que reutilizan las funciones de validación del backend. Las herramientas funcionan con `subtarea_id` solo, cada cambio es una escritura atómica que no pisa ediciones simultáneas y gasta una llamada del límite diario.
- **B. El MCP manda la lista completa al `PATCH` existente.** Casi sin cambios en el API, pero necesita `actividad_id` en cada herramienta, puede borrar una edición hecha en la web al mismo tiempo y gasta dos llamadas (leer y escribir).

El usuario eligió A.

## Decisiones tomadas

- Marcar o desmarcar exige `fecha` (como `completar_pendiente`); no hay «hoy por omisión». Decidido por el usuario.
- Largo del título: el de la app, 1 a 200 caracteres. El usuario pidió 120, pero también que las reglas sean las de la app; bajarlo a 120 haría fallar la edición de actividades cuyas subtareas ya miden más. **Decisión mía, propuesta al usuario sin objeción;** si quiere 120 se baja en `TITULO_SUBTAREA_MAXIMO` para todos.
- `reordenar_subtareas` entra: la app guarda `orden`.

## Rutas nuevas del API

Todas usan las mismas cargas y permisos que el `PATCH` de la serie (`cargar_editable`, luego `exigir_personal_mcp` en modo MCP), salvo el marcado, que usa los de `marcar_subtarea` (`cargar_autorizada`, a cargo). Una subtarea inexistente o de una serie que el usuario no puede ver es 404 (nunca se distingue «existe pero no es tuya»). Una serie eliminada da lo que ya dan esas cargas (409), igual que en las rutas viejas. **Decisión mía.**

Tras un corte, las subtareas se copian a la serie nueva con ids nuevos; un `subtarea_id` leído antes del corte apunta a la serie vieja y da el error que corresponda. Las descripciones de las herramientas dicen que los ids salen de `detalle_pendiente` y que, ante un error, conviene releerlo.

1. `POST /api/series/:id/subtareas {titulos: [string]}` → 200 `{agregadas: [{id, titulo, orden}], omitidas: n, subtareas: [...lista completa en orden]}`.
   - Cada título pasa por `titulo_subtarea`; si alguno es inválido, 422 en `titulos` y no se guarda nada. Lista vacía o de más de 20: 422.
   - Se agregan al final (`orden` = máximo + 1, …) las que caben hasta 20; `omitidas` cuenta las que no. Si ya hay 20, 422 con el mensaje de `limite_de_subtareas`.
   - El límite se respeta en la escritura misma (inserción condicionada al conteo en el mismo lote), no solo al validar: dos llamadas simultáneas a esta ruta no dejan más de 20. El `PATCH` de la serie que usa la web no se toca (no meta); su carrera con esta ruta es la que ya existe entre dos ediciones web. **Decisión mía.**
   - Auditoría `subtarea.agregar` con `{serie_id, cuantas}` (sin títulos), vía `con_via_mcp`.
2. `PATCH /api/subtareas/:id {titulo}` → 200 con la subtarea `{id, serie_id, titulo, orden}`. Título por `titulo_subtarea` (422 en `titulo`). Auditoría `subtarea.renombrar` `{serie_id, subtarea_id}`.
3. `DELETE /api/subtareas/:id` → 204. Sus marcas de hechas se van por `ON DELETE CASCADE`. El `orden` de las demás no se renumera (el detalle ordena por `orden, id`). Auditoría `subtarea.eliminar` `{serie_id, subtarea_id}`.
4. `PUT /api/series/:id/subtareas/orden {ids: [int]}` → 200 con la lista en el nuevo orden. `ids` debe ser exactamente el conjunto de subtareas de la serie, sin repetidos (si no, 422 en `ids` con «La lista debe tener todas las subtareas de esta actividad, una vez cada una»). Escribe `orden` 1..n en un lote, condicionado a que el conjunto de subtareas siga siendo el leído; si una alta o baja simultánea lo cambió, 409 y no se escribe nada. **Decisión mía.** Auditoría `subtarea.reordenar` `{serie_id}`.
5. `PUT /api/subtareas/:id/ocurrencias/:fecha {hecha, version?}` → el `Item` como `marcar_subtarea`. Resuelve la serie de la subtarea y hace exactamente lo de `marcar_subtarea` (misma función compartida, no una copia). En modo MCP la `version` se rellena con la vigente (`con_version_vigente`).

Para resolver «serie de una subtarea» se agrega una lectura en `api/src/datos/` (subtarea por id con su `serie_id`); el resto reutiliza las cargas existentes.

### Lista cerrada del MCP (`api/src/auth/mcp.rs`)

- `permiso_de` agrega, como `Escribir`: `POST series/:id/subtareas`, `PUT series/:id/subtareas/orden`, `PATCH subtareas/:id`, `PUT subtareas/:id/ocurrencias/:fecha` y **`DELETE subtareas/:id`, el primer `DELETE` permitido**: solo ese, y la prueba que hoy dice «incluido todo DELETE» se ajusta para seguir rechazando los demás (`DELETE /api/series/1`, `DELETE …/ocurrencias/…`).
- `HERRAMIENTAS` pasa de 8 a 12 con los cuatro nombres nuevos.
- La ruta vieja de marcar (`PUT series/:id/ocurrencias/:fecha/subtareas/:sid`) sigue fuera de la lista.
- El registro de accesos MCP (`ubicacion_de`, usado en `rutas/mod.rs`) liga cada acceso a su serie y fecha a partir de la ruta. Las rutas con `series/:id` la siguen dando; en las de `subtareas/:id` se registra sin serie (y con la fecha, si la ruta la trae) en vez de leer la base antes del registro. **Decisión mía.**

## Herramientas del MCP

Descripciones en español, claras para un agente; mismo estilo que `mcp/src/herramientas/escritura.ts` (`definir`, `z.strictObject`, esquemas compartidos en `esquemas.ts`, errores con `ErrorDeHerramienta`, salida compacta).

- `crear_pendiente`: nuevo `subtareas` opcional, arreglo de 1 a 20 títulos; se manda tal cual en el alta. La salida incluye las subtareas creadas con su `subtarea_id`.
- `agregar_subtareas(actividad_id, titulos[])`: llama la ruta 1. Responde las agregadas con su `subtarea_id` y, si `omitidas > 0`, un aviso «No cupieron N: el máximo es 20 por actividad».
- `editar_subtarea(subtarea_id, titulo?, completada?, fecha?)`: al menos `titulo` o `completada`; `fecha` es obligatoria si viene `completada` y no se acepta sin ella. Con título, ruta 2; con completada, ruta 5. Si vienen los dos, primero el título; si luego falla el marcado, el error dice que el título sí se guardó y por qué no se marcó (renombrar exige actividad personal y marcar, tenerla a cargo, así que una mitad puede pasar y la otra no). **Decisión mía:** no se intenta deshacer el título. Responde la subtarea y, si se marcó, el estado de la ocurrencia de esa fecha compactado.
- `eliminar_subtarea(subtarea_id)`: ruta 3. Anotación `destructiveHint: true`. Responde `{eliminada: subtarea_id}`.
- `reordenar_subtareas(actividad_id, subtarea_ids[])`: ruta 4. Responde la lista en el nuevo orden.
- `detalle_pendiente`: `subtareas` pasa de títulos a `[{subtarea_id, titulo}]`; con `fecha` y ocurrencia, cada una trae `hecha`.

Hoy `pedir` del MCP convierte todo 404 en «Esa actividad no existe». En las herramientas que reciben `subtarea_id`, un 404 dice «Esa subtarea no existe (o no la puedes ver); vuelve a leer detalle_pendiente», y en el marcado, si la fecha no corresponde, el mensaje lo dice. **Decisión mía.**

Los esquemas zod del MCP validan forma (tipos, 1 a 20 elementos, ids enteros positivos); el largo y el contenido del título los decide el API, para que el mensaje sea el mismo que en la web.

## Pruebas

- Rust (unitarias): `permiso_de` con las rutas nuevas y los `DELETE` que siguen rechazados; `HERRAMIENTAS`; validación del cuerpo de agregar y de reordenar.
- `pruebas-api/` (integración): límite de 20 (19 + 3 → agrega 1, `omitidas` 2; con 20 → 422; títulos inválidos → nada guardado), permisos (otro usuario → 404; por MCP en una serie no personal → 403; marcar por MCP lo que no se tiene a cargo → 404), subtarea inexistente en renombrar, eliminar y marcar → 404, reordenar con ids faltantes, ajenos o repetidos → 422, eliminar borra sus marcas.
- `mcp/` (Vitest): cada herramienta nueva arma la llamada correcta, `fecha` obligatoria con `completada`, aviso de omitidas, `detalle_pendiente` con ids y `hecha`.

## Despliegue

Sin migración. `npm run desplegar` (API y web) y luego `npm run desplegar:mcp`; en ese orden, porque el MCP nuevo llama rutas que el API viejo rechaza. Tras desplegar, el conector de Kairos en Claude debe volver a cargar la lista de herramientas (desconectar y reconectar, o abrir una conversación nueva); los scopes no cambian.

## Lo que queda al constructor

- Nombres de funciones y archivos dentro de `api/src/` y `mcp/src/`, y cómo se comparte la lógica de `marcar_subtarea` entre la ruta vieja y la nueva.
- Cómo se expresa en SQL la inserción condicionada al límite.
- La descripción de las acciones nuevas de auditoría en la pantalla de administración (`web/src/pantallas/administracion/describirEntrada.ts`), siguiendo las existentes.
