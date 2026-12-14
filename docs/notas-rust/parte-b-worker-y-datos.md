# Notas de Rust — Parte B: Worker y datos

Conceptos que introdujo cada tarea, escritos por quien la implementó. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

## Tarea 10
- **Traits `From` y `?`**: `impl From<ErrorRegla> for ErrorApi` (`api/src/error.rs`, bloque `impl From`)
  dice cómo convertir un error de regla en un error de API. Cuando una función devuelve
  `Resultado<T>` y escribes `algo_que_falla_con_ErrorRegla?`, el operador `?` llama a `From::from`
  por ti. La prueba `signo_de_interrogacion_convierte_error_de_regla` lo muestra.
- **`async`/`await` sin hilos**: `atender` (`api/src/rutas/mod.rs:8`) es `async`. En Workers solo hay
  un hilo de JavaScript, así que las tareas no corren en paralelo: se turnan. `await` cede el
  turno mientras se espera E/S. Por eso no hay `tokio` multihilo ni `std::thread`.
- **Compilación condicional `cfg`**: `#[cfg(target_arch = "wasm32")]` (`api/src/lib.rs:7` y `:11`) y la
  sección `[target.'cfg(target_arch = "wasm32")'.dependencies]` de `Cargo.toml` hacen que el código
  y los crates de Workers existan solo al compilar a wasm. `cargo test` en nativo ni los ve.


## Tarea 11
`map_err` (`api/src/datos/mod.rs`, en `bd`) convierte el error de `worker` en `ErrorApi` para poder usar `?`/devolver `Resultado`. `error_bd` toma el `worker::Error` por valor y arma `Interno` con `format!`. `serde::Deserialize` aún no se usa (nada lee filas todavía); llegará con las consultas (`first::<T>`).

