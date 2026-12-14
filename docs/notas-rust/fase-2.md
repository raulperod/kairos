# Notas de Rust — Fase 2

Conceptos que introdujo cada tarea, escritos por quien la implementó. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

# Parte A — Reglas puras

## Tarea 1: permisos nuevos

al agregar variantes a un `enum`, el `match` de `puede` deja de compilar hasta decidir cada una (match exhaustivo), por lo que no se puede olvidar un rol; se ve en `api/src/permisos/mod.rs:135-140` (variantes en `:85-91`). Los guardias por rol `(Rol::Admin, Accion::VerEquipo(equipo))` combinan una tupla (rol, acción) en un solo patrón.

## Tarea 2: alcance y rango del calendario

`Alcance` es un `enum` cuyas variantes cargan un dato (`Persona(i64)`), así la interpretación de la entrada devuelve un valor que ya dice de quién se trata (`alcance.rs:10`). `Option<&str>` modela parámetros opcionales de la URL; `ok_or_else` convierte `None` en error y `?` lo propaga (`alcance.rs:52`, `:45`).

## Tarea 3: acciones sobre una ocurrencia

- **Variantes de `enum` con campos con nombre** (`cuerpo_ocurrencia.rs:24`): `Accion::Posponer { fecha_nueva, motivo }` lleva sus propios datos, así que es imposible tener un "posponer" sin fecha o un "completar" con motivo: el tipo lo impide. Al hacer `match` se desarman con `Accion::Posponer { fecha_nueva, .. }` (`decision.rs:74`), donde `..` ignora los campos que no interesan.
- **`enum` genérico propio** (`decision.rs:16`): `Campo<T>` dice qué hacer con una columna (conservar, poner un valor de tipo `T` o borrar). El mismo tipo sirve para texto (`Campo<&str>`), fechas (`Campo<NaiveDate>`) y para un "sí" sin dato (`Campo<()>`, donde `()` es el tipo vacío). Es más claro que un `Option<Option<T>>`.
- **`match` sobre tuplas `(acción, estado)`** (`decision.rs:68` y `decision.rs:155`): se combinan dos valores en una tupla y cada brazo es una celda de la tabla, p. ej. `(Accion::Posponer { .. }, Some(Completada | Omitida))`; `|` junta varios patrones en uno. El compilador exige cubrir todas las combinaciones, así que no queda ningún caso sin decidir.


## Tarea 4: alta ampliada, edición, corte, pausas y eliminación

- **`Option<Option<T>>`** (`api/src/actividades/edicion.rs:50` y `anulable` en `edicion.rs:204-213`): la capa de fuera dice si el campo vino (`None` = no vino, se conserva) y la de dentro qué valor trae (`Some(None)` = vino `null`, se borra; `Some(Some(x))` = valor nuevo). Con un solo `Option` no se podría distinguir "no tocar" de "quitar".
- **Structs que agrupan una decisión** (`SerieCortada`, `edicion.rs:218`): `planear_corte` no escribe nada; devuelve en un solo valor todo lo que la ruta necesita para escribir (si es en sitio, el fin de la anterior, la serie nueva con sus pausas, hora, duración y responsable). Así la regla se prueba en nativo sin D1.
- **Reutilizar `recurrencia::cortar`** (`edicion.rs:265`): el fin de la serie anterior lo calcula la función del motor que ya estaba probada; como los límites se validan antes con mensajes propios, un error de `cortar` ahí sería un defecto y se convierte en `Interno` con `map_err`.


## Tarea 5: categorías

`[&str; 8]` es un arreglo de tamaño fijo conocido al compilar, ideal para una constante (`categorias.rs:10`); `COLORES.contains(&valor)` busca un elemento (`:56`) y `iter().any(|e| ...)` prueba una condición con un cierre (`:110`, comparando `to_lowercase()` para ignorar mayúsculas, también con ñ). `Option::map(...).transpose()` convierte `Option<Result<_>>` en `Result<Option<_>>` para usar `?` (`:93-97`).

## Tarea 6: item ampliado y calendario

- **Struct que agrupa referencias con un tiempo de vida** (`api/src/actividades/vista.rs:89`):
  `Cargado<'a>` no es dueño de nada; guarda cinco rebanadas `&'a [...]` prestadas de los `Vec`
  que cargó la ruta. El `'a` le dice al compilador que un `Cargado` no puede vivir más que esos
  `Vec`, así se pasa todo junto sin copiar filas. Es `Copy` porque solo son punteros; en
  `rutas/series.rs` se arma con `std::slice::from_ref`, que convierte una sola fila en una
  rebanada de uno sin moverla. `Preparada<'a>` (`vista.rs:202`) hace lo mismo con
  `&'a [&'a FilaSubtarea]`: referencias a referencias, todas atadas al mismo préstamo.
- **`HashMap` de agrupación** (`vista.rs:163`, `:168`, `:175`): `mapa.entry(clave).or_default()`
  busca la lista de esa serie o crea una vacía si no existe, y devuelve `&mut Vec` para hacer
  `push`. Es la forma idiomática de agrupar en una pasada sin buscar dos veces.
- **`retain`** (`vista.rs:326`): `lista.retain(|o| self.visible(o))` quita del propio `Vec`, en
  su lugar, los elementos para los que el cierre devuelve `false` (aquí, lo pendiente o atrasado
  de una serie eliminada), sin crear un `Vec` nuevo.


# Parte B — Datos y API

## Tarea 7: migración, alcance, personas y calendario

- **`async` con varias consultas en un lote** (`api/src/datos/series.rs:167-213`): `del_alcance` es una función `async`. Prepara las cinco sentencias sin ejecutarlas (`.map(...).collect::<Resultado<Vec<_>>>()?`, línea 201, que corta en el primer error) y las manda juntas con un solo `lote(bd, sentencias).await?` (línea 202): un viaje a D1 y una transacción, así que todas ven el mismo estado. Después, `let [series, pausas, ...] = resultados.as_slice() else { ... }` (línea 203) desarma el resultado con un patrón de slice y devuelve error si no llegaron exactamente cinco.
- **SQL con fragmentos constantes y parámetros numerados** (`api/src/datos/series.rs:47-60`, `173-185`): los trozos de SQL son `const &str` y se combinan con `format!`. Solo se elige qué constante usar (`match alcance` → `DE_PERSONA` o `DE_EQUIPO`, línea 173); el texto del usuario nunca entra en el SQL. Los valores van aparte (`let valores = [...]`, línea 177) y se referencian con `?1`, `?2` y `?3`, así que el mismo arreglo sirve para las cinco sentencias aunque repitan un parámetro varias veces.
- En `rutas/mod.rs:206-211` se ve el `.await?` dentro de un `match`: cada rama espera su propia consulta (`personas::activa` o `equipos::existe`) solo cuando hace falta. Además, `&&` evita consultar si el equipo existe cuando `permisos` ya negó.


## Tarea 8: API de categorías
- `Option` encadenado: `nueva.equipo_id.or(actor.equipo_id)` decide el equipo y `equipo.ok_or_else(...)?` lo vuelve error si falta (`rutas/categorias.rs`, función `crear`); `equipo_pedido(...)?.or(actor.equipo_id)` en `listar`.
- Lote con escrituras dependientes: en `datos/categorias.rs::eliminar` el orden de las sentencias importa (la auditoría comprueba la existencia antes del `DELETE`; las series se desligan antes de borrar), y todo se confirma o se revierte junto. En `crear`, la auditoría usa `max(id)` de lo recién insertado.


## Tarea 9: asignación, subtareas y detalle

- **Cargar antes de autorizar y devolver 404 sin revelar** (`api/src/rutas/series.rs:104-109`):
  `series::detalle` busca la serie sin filtrar por responsable y devuelve `Option`; con
  `.ok_or(ErrorApi::NoEncontrado)?` el "no existe" se vuelve 404, y si existe pero
  `permisos::puede(.., VerDe(..))` es `false` se responde el MISMO `ErrorApi::NoEncontrado`. Así
  el cliente no puede distinguir "no existe" de "no te toca", y la decisión sigue en `permisos`
  con los datos reales (el equipo actual del responsable). En el alta (líneas 45-48) el orden es
  el inverso a propósito: la persona se carga primero y `permisos::exigir` da 403.
- **`WITH RECURSIVE` desde Rust** (`api/src/datos/series.rs:27`, se usa en la línea 229): la
  consulta es un `&str` constante; la parte recursiva va sumando `saltos + 1` y se detiene con
  `c.saltos < ?2`, lo que también corta un ciclo de `serie_origen_id`. Los valores (id, 20 y 50)
  se pasan con `bind` como `?1`–`?3`, nunca concatenados, y D1 la ejecuta como cualquier otra
  sentencia dentro del `batch`; serde convierte cada fila en `FilaHistorial`.


## Tarea 10: posponer, omitir, comentar y subtareas

- **Traducir un `enum` a SQL con `CASE`:** `Campo<T>` tiene tres variantes y SQL no sabe de
  enums, así que se descompone en dos datos simples: `valor()` (`api/src/actividades/decision.rs:26`)
  da lo que va en la columna (`Some` solo con `Poner`, `None` = NULL con las otras dos) y
  `conserva()` (`decision.rs:34`) dice si al actualizar se deja la columna como está. El `impl<T>
  Campo<T>` (`decision.rs:24`) es genérico: sirve igual para `Campo<&str>`, `Campo<NaiveDate>` y
  `Campo<()>`. En `api/src/datos/ocurrencias.rs:120` el ayudante `conserva` lo convierte a 0/1 y
  cada columna del `DO UPDATE` usa `CASE WHEN ?N = 1 THEN ocurrencias.col ELSE excluded.col END`
  (`ocurrencias.rs:185` en adelante): `Borrar` funciona solo, porque `excluded.col` es NULL.
- **Una sola sentencia con `ON CONFLICT … WHERE version`:** `INSERT … ON CONFLICT (serie_id,
  fecha_original) DO UPDATE SET … WHERE ocurrencias.version = ?15` (`ocurrencias.rs:184` y `:196`)
  hace "insertar si no hay fila, actualizar si la hay y la versión coincide" de forma atómica; si
  no coincide no cambia ninguna fila, y `filas_cambiadas == 0` se traduce a `None` → 409. Los
  parámetros numerados (`?1`…`?16`) permiten usar el mismo valor en varias partes del SQL sin
  repetirlo en el `bind`.


## Tarea 11: editar y cortar la serie
- **Un lote como transacción con sentencias condicionadas** (`api/src/datos/series.rs:475` `sin_cambios_desde` y `:503` `cortar`): D1 ejecuta `batch` como una transacción, pero no deja tomar decisiones a la mitad. Por eso cada sentencia trae en su `WHERE` la misma condición (serie sin eliminar, con la `fecha_fin` leída y sin ocurrencias desde `desde`), y la única que la cambia (`UPDATE … fecha_fin`) va al final: o se cumplen todas o ninguna escribe, y `filas_cambiadas` del `INSERT` dice cuál fue el caso (`Option<i64>`: `None` → 409).
- **`INSERT … SELECT` para heredar columnas** (`api/src/datos/series.rs:572`): en lugar de leer la fila en Rust y volver a mandar cada valor, el `SELECT` toma título, descripción, prioridad y creador de la serie anterior (`s.titulo`, …) y mezcla parámetros nuevos (`?5`, `?6`…); si el `WHERE` no se cumple, no inserta ninguna fila. Igual se copian las subtareas (`INSERT INTO subtareas … SELECT … FROM subtareas`).
- **Closure que toma prestado de forma mutable** (`api/src/datos/series.rs:389` `poner`): la closure captura `valores` y `cambios` como `&mut` mientras se usa; al dejar de usarla, el préstamo termina (NLL) y ya se pueden leer los vectores.


## Tarea 12: pausas y eliminación

- **`DELETE` con `ON DELETE CASCADE` y por qué el orden del lote importa** (`api/src/datos/series.rs:646-690`): un `DELETE FROM series` se lleva solo las filas hijas declaradas con `ON DELETE CASCADE` (pausas, subtareas, ocurrencias y, por ellas, las marcas). `serie_origen_id` no tiene cascada, así que con las claves foráneas activas el `DELETE` fallaría si otra serie todavía apunta a esta: por eso el `UPDATE … SET serie_origen_id = NULL` va antes. La auditoría va primero de todo porque su condición ("la serie existe y no tiene ocurrencias") dejaría de cumplirse después del borrado; un lote de D1 es una transacción y sus sentencias se ejecutan en orden.
- **Parámetros de consulta booleanos** (`api/src/actividades/edicion.rs:453`, usado en `api/src/rutas/series.rs:220`): la URL solo trae texto, así que `?definitivo=1` llega como `Option<String>`. `definitivo` lo convierte con un `match` sobre `Option<&str>` (`None` → `false`, `Some("1")` → `true`, cualquier otra cosa → 422) en vez de aceptar "true", "0" o vacío por accidente; `.as_deref()` pasa de `Option<String>` a `Option<&str>` sin copiar.
- **Enums para decisiones puras** (`api/src/actividades/edicion.rs:434`): `cerrar_pausa` devuelve `CierrePausa::Quitar` o `CierrePausa::Cerrar(fecha)`; la ruta hace `match` y el compilador obliga a manejar los dos casos (borrar o actualizar).


# Parte C — Interfaz

Estas notas no son de Rust: explican los conceptos de React y de accesibilidad que introdujo cada pantalla.

## Tarea 14: cliente, alcance y navegación

- **Contexto de React para un estado que cruza pantallas.** `createContext` crea un canal
  (`web/src/alcance/ProveedorAlcance.tsx:36`); el proveedor lo llena con el valor
  (`ProveedorAlcance.tsx:107`) y cualquier componente debajo lo lee con `useAlcance()`
  (`ProveedorAlcance.tsx:111`) sin pasarlo de padre a hijo. Como el proveedor envuelve a las
  rutas (`main.tsx`), el alcance no se pierde al pasar de Hoy a Cuenta y volver: Hoy se desmonta,
  pero el estado vive arriba.
- **Ajustar el estado durante el render.** Cuando cambia la sesión, el proveedor rehace su estado
  en el mismo render (`ProveedorAlcance.tsx:59`) en vez de en un `useEffect`: los efectos de los
  hijos corren antes que los del padre, así que con un efecto Hoy alcanzaría a pedir datos con el
  alcance de la sesión anterior.
- **Parámetros de consulta.** El alcance no cambia la ruta sino la consulta: `parametrosDeAlcance`
  (`web/src/api/actividades.ts:17`) lo traduce a pares `["usuario", "9"]`, y `conConsulta`
  (`actividades.ts:24`) los arma con `URLSearchParams`, que escapa cada valor y no deja un `?`
  suelto cuando no hay parámetros.


## Tarea 15: Hoy ampliada
- **Actualización optimista con reversión** (`web/src/pantallas/useMarcado.ts:103-125`): la fila cambia en pantalla antes de enviar el `PUT`. Si la API lo rechaza, vuelve al último estado conocido del servidor (`delServidor`, línea 118) y se anuncia. La guarda `vigente(gen)` (líneas 112 y 116) evita que una respuesta tardía cambie la vista de otro alcance.
- **Menú accesible con teclado** (`web/src/componentes/AccionesFila.tsx:54-100`): el botón lleva `aria-haspopup="menu"` y `aria-expanded`. Al abrirse, el foco va a la primera opción (línea 54). Las opciones tienen `tabIndex={-1}` (líneas 174 y 180) para salir del orden de Tab, y se recorren con flechas, Inicio y Fin en `alTeclearMenu` (línea 82). Escape cierra el menú y devuelve el foco al botón (línea 93).
- **Reutilizar `Modal`** (`web/src/componentes/DialogoPosponer.tsx:133`): los cuadros no se reimplementan. Usan el `<dialog>` modal existente, que pone el fondo inerte, atrapa el foco y lo devuelve al botón "⋯" al cerrar (antes de abrir el cuadro, el menú le devuelve el foco a ese botón).


## Tarea 16: formulario de actividad
Un formulario con modos: `FormularioActividad` recibe valores iniciales, grupos visibles y una función `alEnviar` en vez de saber a dónde guardar (FormularioActividad.tsx:37-55), así la edición futura lo reutiliza. Lista editable accesible: cada fila tiene clave estable (`id`) y el foco se pide por nombre tras el render (EditorSubtareas.tsx:35-48), con nombres accesibles que incluyen el título.


## Tarea 17: detalle, edición, pausas y eliminar
- **Pantalla que carga por parámetro de ruta.** `useParams` y `useSearchParams` dan el `id` y la `fecha` (`pantallas/DetalleActividad.tsx:43`); `useDetalle` pide el detalle en un `useEffect` que depende de ellos (`pantallas/detalle/useDetalle.ts:39`) y numera cada petición para que una respuesta vieja (otra actividad, o la pantalla ya cerrada) no pinte nada. Los tres estados —cargando, error (404 = "No se encontró") y lista— se resuelven antes de pintar el detalle.
- **Confirmar acciones destructivas.** Eliminar abre un `alertdialog` modal que dice exactamente qué pasará y empieza con el foco en "Cancelar" (`pantallas/detalle/DialogoEliminar.tsx:53`), para que un Enter distraído no borre nada; al cerrarse, `Modal` devuelve el foco al botón que lo abrió (`componentes/Modal.tsx:118`). La opción más grave ("Borrar también el historial") es una casilla aparte, sin marcar por omisión.


## Tarea 18: calendario: Día

- **Estado en la URL** (`web/src/pantallas/Calendario.tsx:37` y `:44`): la vista y la fecha no
  viven en `useState` sino en `?vista=…&fecha=…`; la pantalla las lee con `useSearchParams` en cada
  render y para cambiarlas usa enlaces normales. Así el botón Atrás vuelve a la vista anterior, la
  dirección se puede compartir y recargar no pierde el lugar; lo que llega mal en la URL se corrige
  al leerlo (fecha inválida → hoy).
- **Rangos sin `Date` local** (`web/src/pantallas/calendario/rango.ts:16` y `:45`,
  `web/src/fechas.ts:67`): `new Date("2026-11-17")` se interpreta en UTC y, mostrado en la zona del
  navegador, puede dar el día anterior. Por eso las fechas son texto y se suman días con el número
  de días desde 1970 (`sumarDias`): el lunes de la semana es la fecha menos su día de la semana, y
  mover un mes es aritmética de año·12+mes con el día recortado a `diasDelMes`. Las pruebas corren
  en cuatro husos a 25 h de distancia para demostrarlo.
- **Respuestas tardías** (`web/src/pantallas/calendario/useCalendario.ts:33`): la consulta se
  resume en una clave de texto; al cambiar, se sube un contador de generación y la respuesta que
  llega de una consulta anterior se ignora.


## Tarea 19: calendario: Semana y Mes

- **Una misma información en dos disposiciones según el ancho del contenedor**
  (`web/src/estilos/calendario.css:392` y `:564`): la Semana es un solo marcado (una `section`
  por día). Por omisión es una lista vertical; la consulta `@container app (min-width: 48rem)`
  la vuelve una rejilla de siete columnas y cambia el nombre largo del día por el corto. Se
  pregunta por el ancho del contenedor de la aplicación, no de la ventana, así que funciona igual
  aunque la columna se angoste por otra razón. El Mes hace lo mismo con la palabra de los
  contadores (`:827`).
- **Tabla accesible para una cuadrícula de fechas** (`web/src/pantallas/calendario/VistaMes.tsx:88`):
  una `table` con `caption` y `th scope="col"` hace que el lector anuncie "tabla, 7 columnas" y
  la columna de cada día. Cada celda lleva un botón con su frase completa en `aria-label` (`:117`),
  porque visualmente solo hay glifos y cifras.
- **Tabindex itinerante** (`VistaMes.tsx:50` y `:114`): solo un día tiene `tabIndex=0`; las
  flechas mueven el foco y ese 0 entre botones. Así la cuadrícula es un solo punto de tabulación
  (no 42) y se recorre como una hoja de cálculo.


## Tarea 20: gestión de categorías
Elegir un color entre opciones con nombre: un grupo de radios (`<fieldset>` con `<legend>` "Color", `SeccionCategorias.tsx` en `FormularioCategoria`) donde cada `<label>` envuelve el radio, la muestra (decorativa, `aria-hidden`) y el nombre; así el nombre accesible es "Azul", "Ocre"... y el color nunca va solo. El radio real queda invisible sobre la caja (`.color input`, cuenta.css) para que toda la caja sea el área táctil y `:has(input:checked)` dibuja la selección con borde, fondo y palomita. El color se aplica con clases `cat--*` en vez de `style` porque la política de seguridad de contenido prohíbe estilos en línea.

