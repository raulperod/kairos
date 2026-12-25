# Notas de Rust — Respaldo de la base

Conceptos que aparecieron en el respaldo de la base, agrupados por tema y sin repetir lo que ya explican las notas anteriores (fases 2 a 5, partes A a E y ausencias; cuando un tema vuelve con un matiz nuevo, se dice). Las referencias `archivo:línea` se verificaron contra el código de la rama `respaldo-de-la-base` y pueden moverse si el archivo cambia. Todas las rutas son relativas a `api/`.

# Parte A — El archivo, un cálculo puro

## 1. Un enum con los tipos de SQLite

`Valor` (`src/respaldo/mod.rs`) tiene una variante por cada tipo que guarda SQLite: `Nulo`, `Entero(i64)`, `Real(f64)`, `Texto(String)` y `Binario(Vec<u8>)`. Así el módulo que escribe el SQL no trabaja con `serde_json::Value`, donde un número puede ser entero o decimal y un arreglo puede ser cualquier cosa: la duda se resuelve una vez, en `valor_de_json` (`:74`), y lo demás hace `match` sobre cinco casos cerrados.

## 2. `Option<Vec<_>>` con `collect`: todo o nada

```rust
let bytes: Option<Vec<u8>> = elementos
    .iter()
    .map(|e| e.as_u64().and_then(|n| u8::try_from(n).ok()))
    .collect();
```

(`src/respaldo/mod.rs:84-88`). Matiz sobre el `collect` a `Result` de notas anteriores: también funciona con `Option`. Si un solo elemento da `None` (no es número o pasa de 255), todo el `collect` da `None` y el arreglo se escribe como texto. `map_or_else` elige después entre las dos salidas sin `match`.

## 3. Reexportar desde un módulo privado: `pub use`

`mod sql;` es privado, pero `pub use sql::identificador;` (`src/respaldo/mod.rs:7`) deja que `datos::respaldo` use esa función, la que pone un nombre entre comillas dobles, sin abrir el resto del módulo. Quien la usa escribe `crate::respaldo::identificador`: no sabe en qué archivo vive.

## 4. Separar en dos listas con `partition`

`partition(|o| o.tipo == "table")` (`src/respaldo/mod.rs:163`) recorre los objetos de `sqlite_master` una vez y devuelve dos `Vec`: los que cumplen y los que no, cada uno en su orden original. Así las tablas van antes que las filas, y los índices, disparadores y vistas, después.

## 5. Escribir en un `String` con `write!`

Con `use std::fmt::Write;` (`src/respaldo/sql.rs:3`), `write!(hex, "{byte:02x}")` (`:29`) agrega texto a un `String` sin crear uno nuevo por cada byte, como haría `format!`. Escribir en memoria no puede fallar, pero `write!` devuelve un `Result` de todos modos; `let _ =` dice que se ignora a propósito.

## 6. `{:?}` para que un decimal siga siendo decimal

`format!("{n:?}")` (`src/respaldo/sql.rs:22`) escribe `2.0` para el `f64` 2, mientras que `{n}` escribiría `2`. Al cargar el archivo, `2` sería un entero. El formato de depuración de los `f64` conserva el punto decimal; los no finitos (`NaN`, infinito) se filtran antes con la guarda `if n.is_finite()`.

## 7. `serde(rename_all = "lowercase")` en un enum

`Atraso` (`src/respaldo/mod.rs:67`) se serializa como `"nunca"` o `"vencido"` sin escribir un `rename` en cada variante. Con `Option<Atraso>` en `Hoy`, `None` sale como `null`: la llave `respaldo_atrasado` siempre está y solo cambia su valor.

## 8. Un enum que presta: `Codigo<'a>`

```rust
pub enum Codigo<'a> {
    NoSePide,
    Falta,
    Comprobar { secreto_cifrado: &'a str, codigo: &'a str },
}
```

(`src/respaldo/mod.rs:208`). `codigo_pedido` (`:222`) decide qué pedir del código sin copiar textos: la variante `Comprobar` presta el secreto cifrado del usuario y el código del cuerpo. El `'a` dice que el `Codigo` no puede vivir más que esos dos. Como la decisión es pura, sus casos se prueban con `cargo test` aunque la ruta solo compile a wasm.

## 9. `let ... else` con `Option::filter`

`let Some(secreto_cifrado) = secreto_cifrado.filter(|_| totp_activo) else { return Codigo::NoSePide; };` (`src/respaldo/mod.rs:227`). Matiz sobre el `filter` de las ausencias: aquí la condición no mira el valor (`|_|`), sino otro dato. Un secreto guardado con la verificación apagada cuenta como si no hubiera secreto.

## 10. `filter_map` sobre una tupla de `Option` y `max_by_key`

```rust
.filter_map(|fila| match (fila.get(id), fila.get(nombre)) {
    (Some(Valor::Entero(id)), Some(Valor::Texto(nombre))) => Some((*id, nombre)),
    _ => None,
})
.max_by_key(|(id, _)| *id)
```

(`src/respaldo/mod.rs:106-110`, en `ultima_migracion`). Juntar los dos `Option` en una tupla permite exigir los dos tipos en un solo patrón. `max_by_key` devuelve el elemento con el mayor `id`, no el `id`, así que el nombre viene con él.

# Parte B — La lectura y la ruta

## 11. Sacar dos resultados a la vez con `let ... else`

`let (Some(columnas), Some(filas)) = (resultados.next(), resultados.next()) else { ... };` (`src/datos/respaldo.rs:104`). Los elementos de una tupla se evalúan de izquierda a derecha, así que el primer `next()` da las columnas y el segundo, las filas, en el orden en que se agregaron al lote. Si falta cualquiera de los dos, la función sale con error.

## 12. `collect::<Resultado<Vec<_>>>()` anidado

`tabla` (`src/datos/respaldo.rs:129-155`) convierte cada fila en un `Vec<Valor>` con un `collect` a `Resultado`, y las filas en un `Vec` de esos con otro. Matiz sobre el `collect` a `Result`: anidado, el primer error de cualquier fila corta todo. No se arma un archivo con una columna de menos.

## 13. Salir de un cierre asíncrono con `return`

Matiz sobre el `async ||` de las conexiones: en `confirmar_identidad` (`src/rutas/respaldo.rs:143-157`), `return Ok(Err(..))` sale del cierre, no de la función que lo contiene. El `Ok` de fuera es "la base respondió", el `Err` de dentro es "la contraseña o el código no son correctos". `comprobar_o_fallar` cuenta el intento solo en el segundo caso.
