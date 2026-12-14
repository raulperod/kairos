# Notas de Rust — Fase 4

Conceptos que aparecieron en las tareas de los avisos por correo, agrupados por tema y sin repetir. Las referencias `archivo:línea` se verificaron contra el código actual de la rama `fase-4` y pueden moverse si el archivo cambia. Las rutas de las partes A y B son relativas a `api/`; las de la Parte C, a `web/`.

# Parte A — Reglas puras

## 1. Constructor con nombre frente a `Default`

`Default::default()` no recibe argumentos, y los valores por defecto de las preferencias dependen del rol: el resumen semanal solo se enciende para jefes y administración. Por eso hay un constructor con nombre, `Preferencias::por_defecto(rol)` (`src/avisos/preferencias.rs:40`), más honesto que un `impl Default` que tendría que inventar un rol. El rol se decide con `matches!(rol, Rol::Jefe | Rol::Admin)` (`:47`), que es un `match` que devuelve `bool`.

## 2. `const fn` y `NaiveTime` constante

`NaiveTime::from_hms_opt` es `const`, así que `hora_fija` es una `const fn` (`src/avisos/preferencias.rs:19`) y `HORA_RESUMEN` se arma al compilar (`:14`). Si alguien escribiera una hora inválida, el `panic!` del brazo `None` (`:22`) sería un error de compilación, nunca uno en ejecución.

## 3. `#[serde(with = "modulo")]`

Un módulo con las funciones `serialize` y `deserialize` cambia cómo viaja un campo. `resumen_hora` lleva `#[serde(with = "hora_hhmm")]` (`src/avisos/preferencias.rs:30`) y el módulo (`:156`) escribe la hora como `"07:30"` en vez del `"07:30:00"` de chrono. Al leer, `ok_or_else(|| D::Error::custom(..))` convierte el `Option` de `leer_hora` en el error de serde (`:164-167`).

## 4. `?` sobre `Option` y adaptadores

- **`?` dentro de una función que devuelve `Option`** corta en el primer dato que falta, sin `unwrap` (`src/avisos/asignaciones.rs:34-36`): `e.usuario_id?`, `serde_json::from_str(..).ok()?`, `entero(..)?`. El `.ok()` vuelve `Option` un `Result` para poder usar `?`.
- **`filter_map`** junta solo los `Some`: `entradas.iter().filter_map(asignacion).collect()` descarta las entradas que no sirven (`asignaciones.rs:30`).
- **Campo opcional de JSON:** `detalle.get(campo).and_then(Value::as_i64)` da `None` si falta el campo o no es entero (`asignaciones.rs:63`).
- **`then_some` + `filter_map`:** `cambio.then_some(campo)` da `Some(campo)` solo si `cambio` es `true`; `filter_map` deja entonces solo los campos que cambiaron (`src/avisos/preferencias.rs:84`).

## 5. `NaiveDateTime`, `Duration` y `Option` como "no toca"

- `NaiveDateTime` es fecha y hora sin zona. Se le suma una `chrono::Duration` (`inicio + Duration::hours(VENTANA_HORAS)`) y se compara con `<` y `>=` porque implementa `Ord` (`src/avisos/calendario.rs:40` y `:44`). `succ_opt()` devuelve `Option`: si no hay día siguiente, la ventana solo cuenta las horas (`:38`, `:41-44`).
- **`Option` para "no toca":** `toca_resumen` devuelve `None` si no hay que enviar y `Some(clave)` con la clave de idempotencia si toca (`calendario.rs:49-56`).
- **`div_euclid`** divide redondeando hacia abajo también con negativos. Sirve para el inicio del día en UTC (`calendario.rs:108`) y para el redondeo entero hacia arriba al minuto, `(x + paso - 1).div_euclid(paso) * paso` (`:117-120`).

## 6. Enums con datos y `match` exhaustivo

- **`MotivoAtencion`** (`src/actividades/avisos.rs:93`) dice por qué una serie necesita atención y carga el dato de cada motivo: `SinResolverDesde(NaiveDate)`, `Omitida(u32)`, `Tarde(u32)`. `clave_motivo` (`:237`) convierte cada variante en una tupla ordenable.
- **`FalloEnvio`** (`src/correo/resend.rs:5`): cada variante (`Cuota`, `Reintentable`, `Permanente`, `Vencido`) lleva un `String` con el detalle. Quien la recibe decide con `match` y aún tiene el texto para la bitácora; `#[derive(PartialEq)]` permite compararlas completas en las pruebas.
- **Una variante nueva obliga a decidirla.** Al sumar `Vencido`, el `match` del revisor dejó de compilar hasta manejarla (`src/rutas/avisos.rs:506-535`).
- **`match` sobre una tupla con `|` y rangos** (`resend.rs:38-45`): `(429, Some("daily_quota_exceeded" | "monthly_quota_exceeded"))` y `(500..=599, _)` expresan la tabla de fallos directamente. `nombre.as_deref()` pasa de `Option<String>` a `Option<&str>` para poder comparar con literales.

## 7. Ordenar con varios criterios y agrupar con `BTreeMap`

- **`sort_by` con clave compuesta y `Option` al final** (`src/actividades/avisos.rs:154-157`): `then_with` solo evalúa el criterio siguiente si el anterior dio `Equal`. Para mandar los `None` al final, `por_porcentaje` hace `match` sobre el par `(a, b)` (`:172-179`). Los `f64` no tienen orden total (por `NaN`), así que se comparan con `total_cmp` (`:174`).
- **`sort_by_cached_key`** calcula la clave una vez por elemento, lo que conviene porque `normalizar` reserva memoria (`:224`). `Reverse(n)` invierte el orden de un campo dentro de la tupla, para ordenar "de más a menos" (`:239-241`).
- **`BTreeMap`** agrupa por serie: `entry(id).and_modify(..).or_insert_with(..)` actualiza la línea si ya existía (se queda con la fecha mínima) o la crea (`:44-49`). A diferencia de `HashMap`, recorre sus claves en orden, así que el resultado es determinista.

# Parte B — Correo, Worker y datos

## 8. Escapar HTML y `write!` sobre `String`

- **Escapar con una función propia:** `escapar` recorre `chars()` y con un `match` cambia cada carácter peligroso por su entidad (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#x27;`) (`src/correo/plantillas.rs:74-78`). Reserva antes con `String::with_capacity`, porque el resultado mide por lo menos lo mismo que la entrada (`:75`).
- **`write!` sobre un `String`:** `String` implementa `std::fmt::Write`, así que `write!(texto, ..)` y `writeln!` agregan texto formateado al final sin `String` intermedio (`plantillas.rs:458-460`). Hay que importar el trait (`:7`). Devuelven `fmt::Result`, pero escribir en memoria no falla, por eso se descarta con `let _ =`, como explica el comentario del módulo (`:5`).
- **Tablas `const` y `.get()`:** los días y meses son arreglos `const` (`:45`). `dia_corto` usa `DIAS_CORTOS.get(i).copied().unwrap_or_default()` en vez de `DIAS_CORTOS[i]` (`:93`), así no queda ningún camino a un pánico.

## 9. `serde_json::json!`

La macro arma un `Value` con sintaxis de JSON y valores de Rust: el cuerpo que se manda a Resend (`src/correo/resend.rs:96-102`) y el cuerpo de error de la API (`src/error.rs:104`). Después se le agregan campos con indexación, `error["campo"] = json!(campo)` (`error.rs:109`).

## 10. `Request::new_with_init`, `Headers` y cuerpo JSON

A diferencia de `guardia.rs`, que hace un `GET` simple con `Fetch::Url`, aquí se arma la petición completa (`src/correo/resend.rs:88-114`): `Headers::new()` y `set` por cada cabecera (cada `set` devuelve `Result`, de ahí el `map_err`), un `RequestInit` mutable configurado con métodos encadenados (`with_method`, `with_headers`, `with_body`, `:105-108`), el cuerpo convertido con `JsValue::from_str`, `Request::new_with_init` (`:109`) y por último `Fetch::Request(peticion).send_with_signal(..)` (`:113-114`).

## 11. Cancelar con `AbortController` y carrera con `Delay`

- `AbortController::default()` crea el control y `signal()` la señal que se pasa a `send_with_signal` (`src/correo/resend.rs:110-114`). Si el tiempo se cumple, `controlador.abort()` cancela el `fetch` y el resultado es `FalloEnvio::Vencido` (`:128-130`).
- **Carrera de dos futuros sin dependencias** (`con_limite`, `:142-150`): `pin!` fija en la pila el trabajo y un `worker::Delay` (`:146-147`), y `poll_fn` arma un futuro a mano que en cada `poll` pregunta primero por el trabajo y luego por la espera. El primero que esté `Ready` decide.

## 12. `#[event(scheduled)]`

La macro de `worker` exige tres argumentos, `(ScheduledEvent, Env, ScheduleContext)`, y genera la exportación que Cloudflare llama en cada disparo del cron (`src/lib.rs:35-42`). `evento.schedule()` da el instante programado en milisegundos como `f64`; se usa como "ahora" en vez del reloj para que la pasada sea la de ese disparo, y se pasa a `i64` con `as` sin perder nada (`src/rutas/avisos.rs:102-103`).

## 13. Préstamos y `await`: `get` + `insert` en vez de `entry`

En `semanales`, Clippy sugería la API `entry` del `HashMap`, pero no sirve porque calcular el valor necesita `.await` y `entry` mantendría el mapa prestado durante la espera. Por eso se usa `match calculados.get(&id)` y, si falta, se calcula y luego se hace `insert` (`src/rutas/avisos.rs:365-371`).

## 14. `INSERT OR IGNORE` y `meta.changes`

El reclamo de un aviso escribe la fila (única por usuario, tipo y clave) antes de enviar, con `INSERT OR IGNORE` (`src/datos/avisos.rs:227`): si dos procesos compiten, solo uno la inserta. Cuántas filas cambió lo dice `meta.changes`, que `filas_cambiadas` lee y, si D1 no lo informa, falla con `Interno` (`src/datos/mod.rs:87-92`). `reclamar` devuelve `filas_cambiadas(..)? == 1` (`datos/avisos.rs:239`): `true` solo para quien insertó.

## 15. Variantes nuevas de `ErrorApi` con datos

- **`Demasiadas { enviado_a_las, otra_desde }`** (`src/error.rs:31`) carga las dos horas del 429; `PruebaEnCurso` (409, `:36`) y `ServicioCorreo` (502, `:38`) son variantes sin datos. El `match` del código HTTP usa `ErrorApi::Demasiadas { .. }` para ignorar los campos (`:56`).
- **`cuerpo()` agrega los datos con `if let`** sobre el patrón de la variante (`error.rs:111-118`). Como `mensaje()` ahora puede armar texto, pasó de `&str` a `String` (`:78`).
- **Un manejador con estado propio:** `json_ok(..)?.with_status(202)` (`src/rutas/avisos.rs:691`).

# Parte C — Interfaz

## 16. Guardar con un botón, no al vuelo

- `SeccionAvisos` guarda en el estado lo que la persona elige y aparte lo último guardado; compararlos da `pendiente` ("Tienes cambios sin guardar") (`web/src/pantallas/cuenta/SeccionAvisos.tsx:143`). Solo `guardar()` manda a la API (`:106`), así que mover dos listas de la hora no dispara dos guardados.
- **Un cambio durante "Guardando…" no se pierde:** `guardar` conserva lo enviado en `enviada` (`:114`) y al responder reemplaza solo si la persona no tocó nada, `setEleccion((actual) => actual === enviada ? editables(nuevas) : actual)` (`:118`).
- **`aria-busy` y `aria-disabled`, no `disabled`:** un botón deshabilitado pierde el foco; este lo conserva (`:234-235`; igual en `CorreoPrueba.tsx:120-121`).

## 17. Errores 422 en su campo y una sola región viva

- `useErroresDeCampo` (`SeccionAvisos.tsx:63`) guarda un error por campo o un aviso general, nunca los dos. Un 422 de `resumen_hora` va con `mostrarErrores` a su `fieldset` (`:128`); un fallo de red, con `mostrarAviso` bajo el botón (`:131`, `:133`). `alCambiar` borra el error del campo al editarlo.
- **Una sola región viva:** Mi cuenta tiene un único `role="status"` (`web/src/pantallas/MiCuenta.tsx:55`) y las secciones reciben `anunciar` (`:63`) para escribir ahí. Dos regiones vivas competirían y el lector de pantalla podría saltarse una.

## 18. `lazy` y `Suspense`

`lazy(() => import("./SeccionAvisos").then((m) => ({ default: m.SeccionAvisos })))` separa la sección en otro fragmento (`web/src/pantallas/cuenta/AvisosDiferidos.tsx:8`); el `.then(..)` es necesario porque `lazy` espera una exportación `default`. Mientras llega el código, `Suspense` muestra su `fallback` (`:52`). La Bitácora usa el mismo patrón en las rutas (`web/src/rutas.tsx:18` y `:93`). Con esto `index-*.js` bajó de 503 kB a 440 kB y Vite dejó de avisar de fragmentos de más de 500 kB.

## 19. Límite de error (componente de clase)

Los límites de error solo existen como clases: `LimiteDeError extends Component` (`web/src/componentes/LimiteDeError.tsx:15`) y su `static getDerivedStateFromError()` (`:18`) pone `fallo: true`. Si un hijo lanza al pintarse, muestra `alFallar(reintentar)` en lugar de los hijos (`:28`). Como React recuerda el `import()` fallido, `AvisosDiferidos` crea un `lazy()` nuevo en cada intento (`AvisosDiferidos.tsx:7`).

## 20. `role="switch"`

El interruptor es una casilla nativa (`<input type="checkbox">`, `web/src/componentes/Interruptor.tsx:29`) con `role="switch"` (`:30`): conserva teclado y espacio, y el lector dice "activado/desactivado". La pista dibujada va con `aria-hidden` (`:34`), y `aria-labelledby` puede apuntar a dos ids para que el nombre sume el título y la etiqueta (`:31`). Encendido o apagado lo dice la casilla, no solo el color.

## 21. Temporizadores con limpieza

`CorreoPrueba` guarda el temporizador en un `useRef` (`web/src/pantallas/cuenta/CorreoPrueba.tsx:64`), limpia el anterior antes de armar otro (`:71-72`) y lo cancela al desmontar con la función de retorno de `useEffect` (`:66`). La espera es una función pura, `esperaHastaOtra`, fácil de probar con un reloj inventado: sigue el reloj del dispositivo, nunca menos de un mínimo ni más que el tramo entre `enviado_a_las` y `otra_desde`, y toma la hora más cercana a ahora para cruzar la medianoche (`:38-48`).
