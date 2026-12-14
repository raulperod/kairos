# Notas de Rust — Parte D: permisos y API

Conceptos que introdujo cada tarea, escritos por quien la implementó. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

## Tarea 17

`match` sobre la tupla `(actor.rol, accion)` con brazos exhaustivos y sin `_` (mod.rs, fn `puede`): si se agrega una Accion, no compila hasta decidirla. `Accion<'a>` presta datos con referencias y un parametro de vida (mod.rs, enum Accion). Pruebas con helpers de construccion en pruebas.rs. `matches!` con guarda para "mismo equipo" (Some/None).


## Tarea 18

- **Binarios dentro de un crate:**
  - `api/Cargo.toml:29` declara un segundo destino, `[[bin]] name = "crear-admin"`, junto a la
    biblioteca.
  - El binario es otro programa que usa la biblioteca como una dependencia más: `use api::cuentas;`
    en `api/src/bin/crear_admin.rs:22`.
  - Como el crate también se compila a wasm32, `#[cfg(not(target_arch = "wasm32"))]`
    (`crear_admin.rs:11` y `:19`) deja el código real solo en nativo. En wasm32 queda un `main` vacío
    (`:17`).
- **`std::env::args`:** en `crear_admin.rs:13` da los argumentos de la línea de comandos como un
  iterador de `String`. `.skip(1)` salta el nombre del programa. `leer_argumentos` (`:58`) recibe
  cualquier `IntoIterator<Item = String>`, así que las pruebas le pasan un `Vec` en lugar de los
  argumentos reales.
- **`std::fs`:** `OpenOptions::new().write(true).create_new(true).open(…)` (`crear_admin.rs:163-166`)
  crea el archivo solo si no existía, en una sola operación del sistema. Si existía, devuelve un
  error de tipo `AlreadyExists`, que se traduce a un mensaje en español. `writeln!(archivo, …)`
  (`:152`) escribe a través del trait `std::io::Write`.
- **Ámbito de `main() -> Result`:** `main` (`crear_admin.rs:12`) devuelve `Result<(), ErrorCli>`, así
  que dentro de todo el programa se puede usar `?`. Si llega un `Err` a `main`, Rust imprime su
  `Debug` por stderr y sale con código 1. Por eso `ErrorCli` implementa `Debug` (`:39`) para escribir
  solo el mensaje en español, sin comillas ni nombre de tipo.

---


## Tarea 19

- **`TryFrom`.** Es una conversión que puede fallar.
  - `api/src/actividades/filas.rs:121`: `impl TryFrom<&FilaSerie> for Serie` convierte la fila tal como llega de D1 (textos y enteros sueltos) en el tipo del motor (`Regla` validada, `NaiveDate`). Devuelve `Err(ErrorApi::Interno)` si la base trae algo corrupto.
  - Lo mismo hace `TryFrom<&FilaPausa> for Pausa` en `:152`.
  - Quien la usa escribe `Serie::try_from(self)?` (`:104`) y el `?` propaga el error.
- **`serde` con `Option` y `rename_all`.**
  - En `api/src/actividades/vista.rs:39`, `a_tiempo: Option<bool>` se serializa como `null` cuando es `None`, y como `true`/`false` cuando es `Some`.
  - `#[serde(rename_all = "snake_case")]` (`vista.rs:19`) hace que la variante `SituacionItem::Completada` salga como `"completada"` sin escribir el nombre a mano.
  - Al leer, `#[serde(default)]` (`filas.rs:36`) deja `equipo_responsable_id` en `None` cuando la columna no viene, como en el `RETURNING` de un alta.
  - `#[serde(skip)]` (`vista.rs:53`) deja fuera del JSON las series descartadas.
- **`iter().map().collect::<Result<Vec<_>, _>>()`.**
  - En `filas.rs:109`, `pausas.iter().map(|p| Pausa::try_from(*p)).collect::<Resultado<Vec<_>>>()?` convierte una lista de resultados en un resultado de lista. Si todas salen bien da `Ok(vec)`, y en el primer error se detiene y devuelve ese `Err`.
  - Lo mismo en `vista.rs:155` con los registros de ocurrencias.
  - Por eso una sola fila corrupta descarta su serie entera.
