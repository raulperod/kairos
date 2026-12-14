# Varios responsables y tareas del equipo entero

## Intención

Raul pidió poder poner a varios responsables en una actividad, o al equipo entero. El motivo, en sus palabras: **"Hay tareas que hacemos entre varios y cualquiera puede completarlas."**

Hoy cada actividad (serie) tiene un solo `responsable_id`. Una tarea compartida tiene que inventarse un dueño, y los demás no la ven en su Hoy ni pueden marcarla.

## Metas

- Una actividad puede estar a cargo de **una persona**, de **varias personas** o del **equipo entero**.
- Es **una sola tarea compartida**: cada fecha tiene un solo estado. Cualquier responsable la completa, pospone u omite, y queda así para todos.
- A cada responsable le aparece en Hoy, en el calendario, en el seguimiento, en las estadísticas y en sus avisos, igual que una tarea propia.
- **"Equipo entero" sigue al equipo.** Se resuelve contra los miembros activos del equipo en cada momento: quien entra después la ve y quien sale deja de verla.

## Fuera de alcance

- Que cada responsable haga "su propia" copia de la tarea, con un estado por persona.
- Responsables de equipos distintos en una misma actividad.
- Avisar a los demás cuando un compañero completa la tarea.
- Que un miembro cree tareas compartidas.

## Lo que sería un fracaso

- Que una tarea compartida se vea como pendiente para unos y hecha para otros.
- Que las atrasadas por racha (1.5.2) o la distinción "Atrasada" / "Sin resolver" (1.5.3) se comporten distinto en una tarea compartida.
- Que cambiar responsables reescriba las cifras pasadas.
- Que una tarea del equipo aparezca repetida, una vez por miembro, en la vista de equipo o en el libro exportado.
- Perder o alterar datos de producción en la migración.

## Decisiones de Raul

1. **Tarea compartida:** cualquiera de los responsables la completa y queda hecha para todos.
2. **Estadísticas: cuenta para todos.** Cada fecha de una tarea compartida suma en el cumplimiento de **cada** responsable: cumplida si se hizo, no cumplida si no. Por eso la suma de las personas ya no coincide con el total del equipo. El total del equipo cuenta cada fecha una sola vez.
3. **Quién crea tareas compartidas:** solo el jefe, dentro de su equipo, y el administrador. Un miembro sigue creando tareas solo para sí mismo.
4. **Enfoque: una lista de responsables para todas las actividades** (ver Enfoques).
5. **Se guarda desde cuándo está cada quien en su equipo.** Una tarea del equipo entero solo cuenta para una persona en las fechas en que estaba en el equipo. Esto aplica en Hoy, en las atrasadas, en el calendario, en las estadísticas y en los avisos. Así, quien entra no hereda atrasadas ajenas y quien sale conserva sus cifras pasadas.

## Enfoques considerados

- **1. Una lista de responsables para todas las series.** Es el elegido. Hay una tabla nueva con una fila por persona, más una marca de "equipo entero". Las series de hoy pasan con su único responsable y `responsable_id` deja de ser la fuente de verdad. Hay un solo camino para todo (Hoy, permisos, estadísticas, avisos), a cambio de tocar casi todas las consultas que usan `responsable_id` y de una migración de datos de producción.
- **2. Conservar `responsable_id` y añadir una tabla de responsables extra.** Se descartó porque cada parte tendría que mirar dos lugares, que es donde se cuelan errores en atrasadas, estadísticas y avisos. Además, uno de los responsables quedaría como "principal" sin significar nada.
- **Copiar la serie para cada persona.** Se descartó porque deja de ser una sola tarea.
- **Guardar "equipo entero" como la lista de miembros del momento.** Se descartó porque Raul quiere que la tarea siga al equipo.

## Modelo de datos

- **Tabla nueva `responsables_serie (serie_id, usuario_id)`**, con clave primaria compuesta, `ON DELETE CASCADE` en la serie e índice por `usuario_id`.
- **Columna nueva `series.para_equipo`** (0/1). Con 1, la serie no tiene filas en `responsables_serie`: sus responsables son las cuentas activas cuyo equipo **actual** es `series.equipo_id`. Con 0, tiene una o más filas.
- `series.equipo_id` ya existe y guarda el equipo de los responsables al crear o cortar. En una serie de equipo es **el** equipo responsable y no cambia.
- **Tabla nueva `pertenencias (usuario_id, equipo_id, desde, hasta)`**: el historial de equipos de cada cuenta, con fechas locales `YYYY-MM-DD` y `hasta` en `NULL` mientras siga ahí. Al migrar, cada cuenta con equipo recibe una fila abierta con `desde` = la fecha local de `usuarios.creado_en`. *Esto lo decidí yo:* no hay mejor dato, y con dos equipos casi sin cambios es una aproximación razonable. Cuando el administrador cambia a alguien de equipo, se cierra la fila (`hasta` = ayer) y se abre otra (`desde` = hoy), en el mismo lote que el cambio. Desactivar una cuenta no cierra la fila, porque las cuentas inactivas ya se excluyen como hoy. `usuarios.equipo_id` sigue siendo el equipo actual.
- **Migración (0007):** se copia cada `series.responsable_id` a `responsables_serie` y se pone `para_equipo = 0`. Qué pasa con la columna `responsable_id` lo decide el constructor (ver Lo que queda al constructor). Antes de aplicarla en producción se saca un respaldo en `respaldos/`, como en la 1.1.0, y se aplica solo con la confirmación de Raul.
- **Las ocurrencias no cambian:** siguen con un estado por (serie, fecha) y con `completada_por`.

## Comportamiento

### Alcance (Hoy, calendario, seguimiento, estadísticas, exportar)

- **Persona X:** las series con una fila de X en `responsables_serie`, más las series `para_equipo = 1` de un equipo al que X pertenece o perteneció (según `pertenencias`), recortadas a sus fechas de pertenencia. Las cuentas inactivas se tratan como hoy.
- **Equipo E:** las series con algún responsable activo de equipo actual E, más las series `para_equipo = 1` con `equipo_id = E`. Cada serie aparece **una sola vez**.
- Una persona que cambia de equipo sigue con sus series personales y compartidas, como hoy. Deja de ver las del equipo entero del equipo anterior y empieza a ver las del nuevo.
- **Fechas que cuentan para cada quien en una serie de equipo:** solo las fechas efectivas que caen dentro de alguna de sus `pertenencias` a ese equipo. Para la persona, las fechas de fuera no existen: no salen en su Hoy ni en su calendario, no forman parte de su racha de atrasadas y no suman en sus estadísticas. En la vista de equipo y en el total se ven todas, porque la serie es del equipo.
- **Historial de quien ya se fue:** al ver las cifras de una persona que salió del equipo, por ejemplo un administrador mirando un periodo pasado, las fechas de las series de su equipo anterior en que sí estaba siguen sumando. *Esto lo decidí yo:* el alcance "persona X" incluye las series de equipo de cualquier equipo al que X haya pertenecido, recortadas a sus fechas de pertenencia.

### Estados

- Un solo estado por fecha y compartido. "Completada por" se muestra como hoy.
- La racha de atrasadas (1.5.2) y "Atrasada" frente a "Sin resolver" (1.5.3) se calculan sobre ese estado único, así que no cambian. Una tarea compartida atrasada sale atrasada a todos sus responsables.

### Permisos (`permisos/mod.rs`)

- `DatosSerie` pasa de un `responsable_id` a **la lista de responsables**, con el equipo actual de cada uno, más `para_equipo` y `equipo_id`.
- **Resolver** (completar, posponer, omitir, comentar, subtareas): el administrador o cualquier responsable. En una serie de equipo, cualquier miembro activo del equipo actual.
- **Editar o eliminar:** el administrador, o el creador con la regla de hoy aplicada a la lista. Es decir, si él mismo es el único responsable, o si todos los responsables siguen en su equipo. Si es de equipo, si sigue siendo su equipo.
- **Asignar a varios o al equipo:** solo el jefe, a personas o al equipo de su propio equipo, y el administrador, a personas de un solo equipo o a cualquier equipo. Un miembro solo se asigna a sí mismo, como hoy.
- **Ver:** puede ver una serie quien alcanza a alguno de sus responsables, o al equipo si es de equipo.

### Crear y cambiar responsables

- El cuerpo de `POST /api/series` y de la edición acepta **o** una lista `responsables: [ids]` (uno o más, sin repetidos, todos del mismo equipo) **o** `para_equipo: true` con el equipo. Para crear y editar sigue habiendo compatibilidad con `responsable_id` en el cuerpo mientras la web cambia; si se quita, lo decide el constructor.
- Cambiar los responsables funciona como hoy cambiar al responsable: **corta la serie** en la fecha indicada. La serie vieja conserva su lista y la nueva lleva la nueva. Repetir la misma lista, en cualquier orden, no es un cambio.
- La categoría debe ser del equipo de los responsables (`series.equipo_id`).
- **"Mismo equipo" solo se valida cuando cambia la lista.** Editar el título de una serie cuyo responsable ya cambió de equipo, enviando la misma lista, no se rechaza. *Esto lo decidí yo.*
- **Cuentas sin equipo** (el administrador puede no tener): solo pueden ser responsable única, como hoy. Una lista de dos o más personas exige que todas tengan el mismo equipo. *Esto lo decidí yo.*

### Estadísticas

- **Por persona:** cada serie suma su resumen a cada uno de sus responsables. En las de equipo, a cada persona le suman solo sus fechas de pertenencia.
- **En la vista de equipo E, "por persona" muestra solo a los miembros de E**, como hoy. Un responsable que ya se fue a otro equipo o está inactivo no sale ahí, aunque la serie sí cuente en el total. *Esto lo decidí yo:* evita que un jefe vea cifras de gente de otro equipo.
- **Total y por categoría:** cada serie cuenta una vez.
- El PDF y el libro de Excel siguen la misma regla.

### Avisos (correo y push)

- **Asignación:** se dispara con las mismas acciones de la bitácora (`serie.crear`, `serie.cortar`) y nunca se le manda a quien asignó. *Esto lo decidí yo:*
  - Al crear, va a todos los responsables. En una serie de equipo, a los miembros activos del equipo en ese momento.
  - Al cortar, solo a quienes **se agregan**. Por ejemplo, de [A, B] a [A, B, C] se avisa solo a C. De una lista a "equipo entero", a los miembros que no estaban en la lista. De "equipo entero" a una lista, a nadie, porque todos ya la tenían.
  - Para eso, `serie.cortar` guarda en `detalle` la lista anterior (`responsables_anteriores` o `para_equipo_anterior`). Las entradas viejas con `responsable_anterior_id` se siguen entendiendo.
  - Quien entra al equipo después no recibe aviso de asignación.
- **Resumen y aviso previo:** se arman de la vista Hoy de cada persona, así que las tareas compartidas entran solas.
- **Semanal del equipo:** cuenta cada serie una vez, como el total.

### Bitácora

- `serie.crear` y `serie.cortar` guardan en `detalle` `responsables: [ids]` o `para_equipo: true, equipo_id`.
- Las entradas viejas con `responsable_id` se siguen leyendo, tanto en `bitacora.rs` como en `describirEntrada.ts` y `avisos/asignaciones.rs`.
- La descripción en Administración nombra a las personas ("a Iván, Ana y Luis") o al equipo ("al equipo Soporte").

## Interfaz

- El formulario de nueva actividad y el de edición cambian el selector de responsable. El jefe y el administrador pueden elegir una o varias personas, o "Equipo entero". El miembro no ve el selector, como hoy.
- Las filas (Hoy, calendario, seguimiento, detalle) muestran a los responsables de forma compacta: "Iván, Ana +2" o "Equipo Soporte". Al completarse, sale "Completada por Ana".
- **La forma exacta se diseña con la skill `impeccable`, con maqueta aprobada por Raul antes de tocar `web/src`.** Se cuidan el celular y el modo oscuro.

## Lo que queda al constructor

- Si la columna `series.responsable_id` se elimina en la migración o se deja sin uso. En SQLite, quitar el `NOT NULL` obliga a reconstruir la tabla. El requisito es que nada la lea como fuente de verdad.
- La forma exacta del JSON de respuesta, por ejemplo `responsables: [{id, nombre}]` y `para_equipo`, siempre que la web pueda pintar los nombres y el equipo.
- Cómo se cargan los nombres de los responsables en las consultas de vistas, sin una consulta por serie.
- El orden de las Partes del plan: migración y API primero, la web después de la maqueta.

## Restricciones

- Nada en producción sin la confirmación explícita de Raul. Migración con respaldo previo.
- Las suites de la API (`npm run probar:api`, más de 10 minutos) y el e2e se corren en la terminal de Raul.
- Se resume y se confirma antes de cada Parte del plan.
