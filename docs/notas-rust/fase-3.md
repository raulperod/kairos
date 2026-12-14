# Notas de Rust — Fase 3

Conceptos que aparecieron en las tareas 1 a 10, agrupados por tema y sin repetir. Las referencias `archivo:línea` se verificaron contra el código actual de la rama `fase-3` y pueden moverse si el archivo cambia. Las rutas son relativas a `api/`.

# Parte A — Reglas puras

## 1. Enums con datos y `match` exhaustivo

- **Agregar una variante obliga a decidirla en todos lados.** Al sumar acciones a `Accion`, el `match` de `puede` deja de compilar hasta cubrirlas (`src/permisos/mod.rs:137-143`). Con `|` varios patrones comparten brazo si ligan la misma variable: `Accion::VerEquipo(equipo) | Accion::ExportarEquipo(equipo)`.
- **Una variante puede cargar el dato que la distingue.** `FiltroCategoria::Una(i64)` separa "una categoría concreta" de "ninguna" sin valores mágicos como `-1` (`src/actividades/filtros.rs:15`).
- **Un enum genérico propio.** `Campo<T>` (`src/actividades/decision.rs:16`) dice qué hacer con una columna: conservarla, poner un valor de tipo `T` o borrarla. Sirve igual para `Campo<&str>`, `Campo<NaiveDate>` y `Campo<()>`.

## 2. Texto, tablas constantes y fechas locales

- **Iteradores para normalizar texto** (`src/actividades/filtros.rs:45-59`): `chars().flat_map(char::to_lowercase)` pasa a minúsculas carácter por carácter (un carácter puede dar varios al bajarlo) y `split_whitespace().collect::<Vec<_>>().join(" ")` deja un solo espacio entre palabras.
- **Tabla constante `&'static [&'static str]`** (`src/bitacora.rs:36`): los patrones `LIKE` viven en el binario y el `match` devuelve una u otra rebanada. El texto del usuario nunca entra al SQL.
- **Una hora local puede ser ambigua o no existir** (cambio de horario). Por eso `inicio_del_dia_utc` usa `from_local_datetime(..).earliest()`, que devuelve `Option`, y `ok_or_else` lo vuelve error si la medianoche no existe (`src/reloj.rs:52-54`).

## 3. Visibilidad `pub(super)`

`Indice`, `Preparada` y `orden_del_dia` son `pub(super)` en `vista.rs` (`src/actividades/vista.rs:160`, `:212`, `:146`): los ve todo el módulo padre `actividades`, y por tanto su hermano `seguimiento`, que los importa con `use super::vista::{..}` (`src/actividades/seguimiento.rs:7`). Fuera de `actividades` siguen invisibles.

## 4. Ordenar con varios criterios

```rust
a.fecha_efectiva
    .cmp(&b.fecha_efectiva)
    .then_with(|| orden_del_dia(a, b))
```

(`src/actividades/seguimiento.rs:174-177`). `then_with` solo evalúa el segundo criterio si el primero da `Equal`. En `buscar` se usa `sort_by_key(|fila| Reverse(fila.fecha_efectiva))` (`seguimiento.rs:187`): `Reverse` invierte el orden de la clave y, como el ordenamiento de `slice` es estable, los empates conservan el orden previo. Cuando calcular la clave es caro, `sort_by_cached_key` la calcula una vez por elemento (`src/actividades/estadisticas.rs:170`).

## 5. `Option` y sus ayudantes

`serie.categoria_id.is_some_and(|c| c == id)` es `true` solo si hay valor y cumple la condición (`src/actividades/seguimiento.rs:304`); evita un `match` o un `map_or(false, ..)`.

## 6. `HashMap` para agrupar

`personas.entry(id).or_insert_with(|| Grupo { .. })` busca el grupo de esa clave y, si no existe, lo crea al momento; así se acumula sin preguntar antes si ya estaba (`src/actividades/estadisticas.rs:141-143`). Un `HashMap` no guarda orden: al final se pasa a `Vec` con `into_values().collect()` y se ordena (`:169-170`). La clave de las categorías es `Option<i64>`: `None` es "Sin categoría" (`:134`); los `Option` y las tuplas pueden ser claves porque implementan `Hash` y `Eq`.

## 7. Métodos con `&mut self` y `From`

`Resumen::sumar(&mut self, otro: &Resumen)` modifica el valor en su lugar: suma los conteos y recalcula el porcentaje (`src/actividades/estadisticas.rs:57`). Junto a él, `impl From<Cumplimiento> for Resumen` (`:33`) permite escribir `cumplimiento(..).into()`.

## 8. Devolver tuplas

`racha_hasta` devuelve `(u32, bool)` sin definir un struct (`src/recurrencia/cumplimiento.rs:69`). Quien llama separa los valores con un patrón: `let (dias, tope) = racha_hasta(..)` (`src/actividades/estadisticas.rs:300`). `tramos` devuelve una lista de pares `(desde, hasta)` (`:207`).

# Parte B — Datos y API

## 9. Traducir un `enum` a SQL con `CASE`

SQL no conoce los enums, así que `Campo<T>` se descompone en dos datos simples: `valor()` da lo que va en la columna (`Some` solo con `Poner`, `None` = NULL con las otras dos) y `conserva()` dice si al actualizar se deja como está (`src/actividades/decision.rs:26` y `:34`, dentro del `impl<T> Campo<T>` de `:24`). En `src/datos/ocurrencias.rs:97` el ayudante `conserva` lo convierte a 0/1 y cada columna del `DO UPDATE` lo usa:

```sql
estado = CASE WHEN ?4 = 1 THEN ocurrencias.estado ELSE excluded.estado END
```

(`ocurrencias.rs:173` en adelante). `Borrar` funciona solo, porque `excluded.col` es NULL.

## 10. Una sola sentencia con `ON CONFLICT … WHERE version`

`INSERT … ON CONFLICT (serie_id, fecha_original) DO UPDATE SET … WHERE ocurrencias.version = ?15` (`src/datos/ocurrencias.rs:172` y `:184`) hace "insertar si no hay fila, actualizar si la hay y la versión coincide" de forma atómica. Si no coincide, no cambia ninguna fila: `filas_cambiadas(..) == 0` (`ocurrencias.rs:343`) se traduce a `None` y la ruta responde 409. Los parámetros numerados (`?1`…`?16`) permiten usar el mismo valor en varias partes del SQL sin repetirlo en el `bind`.

## 11. `LEFT JOIN` y `serde` con columnas opcionales

- **`LEFT JOIN`** conserva la serie cuyo responsable no tiene equipo (el admin) o la ocurrencia que nadie completó; la columna llega como `NULL` (`src/datos/series.rs:66` y `:774`). En Rust ese `NULL` se deserializa como `None` porque el campo es `Option<String>`.
- **`#[serde(default)]`** (`src/actividades/filas.rs:40` y `:106`): si una consulta no trae la columna (por ejemplo `RETURNING {COLUMNAS}`), serde usa `Default` (`None`) en vez de fallar, así las consultas que no cambiaron siguen funcionando.
- **`#[serde(skip)]`** (`src/actividades/seguimiento.rs:55`): el campo existe en la estructura para la ruta, pero `Serialize` lo omite y no se filtra al JSON.

## 12. Datos dinámicos y errores en cadena (bitácora)

- **`serde_json::Value`** guarda un JSON sin forma fija (`src/datos/auditoria.rs:29`). Al leerlo se encadenan `Option`: `as_deref()` pasa de `Option<String>` a `Option<&str>`, `and_then(.. .ok())` convierte el error de parseo en `None` y `unwrap_or_else` pone `{}`; no hay `unwrap` que pueda entrar en pánico (`:123-127`).
- **`collect` sobre `Result`**: `collect::<Resultado<Vec<_>>>()?` convierte un iterador de `Resultado<Entrada>` en un `Resultado<Vec<Entrada>>`; se detiene en el primer error (`:115`).
- **`Serialize` y `Deserialize` por separado**: la fila de D1 (`FilaBitacora`, privada) solo se deserializa y la respuesta (`EntradaBitacora`) solo se serializa (`:15`, `:33`, `:41`). `NaiveDate` sale como `"YYYY-MM-DD"` gracias a la característica `serde` de `chrono`.

## 13. `await` condicional y `Option` para la carga opcional

En `src/rutas/estadisticas.rs:53` se espera la carga del periodo. Solo si no cubre los 366 días de las rachas se hace un segundo `await` (`:60`); si los cubre, se sale antes con `return Ok((periodo, None))` (`:58`). La función devuelve `(CargaAlcance, Option<CargaAlcance>)` (`:52`), donde `None` significa "usa la del periodo". Quien llama escribe `aparte.as_ref().unwrap_or(&periodo)` (`estadisticas.rs:31`, `src/rutas/reportes.rs:63`): `as_ref` convierte `&Option<T>` en `Option<&T>` sin mover el valor y las dos ramas terminan con un `&CargaAlcance`, sin copiar nada.

## 14. Reporte en Excel

- **Dependencias por destino** (`Cargo.toml:15` y `:42`): `rust_xlsxwriter` se declara para todos los destinos y otra vez, con la feature `wasm`, dentro de `[target.'cfg(target_arch = "wasm32")'.dependencies]`. Cargo junta ambas: en nativo se compila sin `wasm` y en wasm32 con ella (usa `js-sys` para la hora, porque ahí no hay reloj del sistema).
- **`Vec<u8>` como resultado binario**: `libro` devuelve los bytes del .xlsx en memoria con `save_to_buffer` (`src/actividades/libro.rs:38` y `:43`). En un Worker no hay disco.
- **`map_err` para unificar errores**: las funciones de `rust_xlsxwriter` devuelven `Result<_, XlsxError>`; `.map_err(interno)?` (`libro.rs:67`) lo cambia por `ErrorApi::Interno` y `?` lo propaga, así el resto del código solo conoce `ErrorApi`.
- **Respuesta con cuerpo binario** (`src/rutas/reportes.rs:34-45`): `Response::from_bytes(bytes)` crea la respuesta y las cabeceras se agregan con `headers_mut().set(..)`, que devuelve `Result`. Un arreglo de tuplas `[(clave, valor), ..]` recorrido con `for` evita repetir el mismo `set` + `map_err`. `TIPO_XLSX` es un `const &str` fijo en compilación.
