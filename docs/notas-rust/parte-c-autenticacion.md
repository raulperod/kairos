# Notas de Rust — Parte C: autenticación

Conceptos que introdujo cada tarea, escritos por quien la implementó. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

## Tarea 12

- **Features de un crate:** interruptores opcionales que activan partes del código de una dependencia. En `api/Cargo.toml:15` (`rsa = { ..., features = ["pkcs1v15"] }`) se enciende el módulo de firmas PKCS#1 v1.5 que necesita RS256; sin él, `rsa::pkcs1v15` ni siquiera existe para el compilador.
- **Dependencias por plataforma:** el bloque `[target.'cfg(target_arch = "wasm32")'.dependencies]` (`api/Cargo.toml:24-25`) solo se usa al compilar a WebAssembly; por eso `getrandom` con `wasm_js` (que le dice a getrandom que pida el azar a `crypto.getRandomValues` de JavaScript) no afecta a `cargo test` nativo.
- **Código muerto y tamaño:** agregar una dependencia que nadie usa casi no cambia el `.wasm` final (257 450 → 257 473 B): el enlazador descarta lo que no se llama. El tamaño crecerá cuando `api/src/auth/` empiece a usar estos crates.

## Tarea 13

- **`&str` contra `String`:** `validar_nueva(contrasena: &str)` (`contrasena.rs:35`) solo *presta* el texto para leerlo, sin copiarlo; `hashear` devuelve `Resultado<String>` (`contrasena.rs:51`) porque crea un texto nuevo que pasa a ser propiedad de quien llama. En `bloqueo.rs:18`, `Option<&str>` permite pasar "quizá un texto prestado" directamente desde la fila de D1 sin clonar.
- **Arreglos de tamaño fijo:** `sal: &[u8; 16]` (`contrasena.rs:51`) y `aleatorio: &[u8; 16]` (`contrasena.rs:91`) hacen que el compilador garantice que siempre llegan exactamente 16 bytes: no hace falta comprobar la longitud en tiempo de ejecución. `ALFABETO_TEMPORAL: &[u8; 32]` (`contrasena.rs:16`) fija también el tamaño del alfabeto en el tipo.
- **Tuplas como retorno:** `tras_fallo` devuelve `(i64, Option<String>)` (`bloqueo.rs:34`): dos valores relacionados (intentos nuevos y bloqueo nuevo) sin definir un `struct`; quien llama los separa con `let (intentos, hasta) = tras_fallo(…)`.


## Tarea 14

- **Bytes contra texto:** `&[u8]` es una secuencia de bytes cualquiera y `&str` es texto UTF-8 garantizado. En `totp.rs:63` el código recibido se mira como bytes (`as_bytes()`) para exigir 6 bytes ASCII. Un dígito Unicode como `٠` ocupa 2 bytes, así que se rechaza sin más. En `recuperacion.rs:39` ocho bytes se convierten en un `u64` con `from_be_bytes` para tomar sus bits.
- **Genéricos de RustCrypto:** `Hmac::<Sha1>` (`totp.rs:33`) es un tipo genérico. El mismo código HMAC sirve para cualquier función hash, que se elige con el parámetro de tipo. En `cifrado.rs:28-30`, `(*clave).into()` convierte un `[u8; 32]` en el `Array` de tamaño fijo que pide `Aes256Gcm`. El compilador deduce ese tamaño del tipo del algoritmo, así que una clave de otro largo ni siquiera compila.
- **Tiempo constante con `subtle`:** `ct_eq` (`totp.rs:71`) compara todos los bytes aunque el primero ya sea distinto y devuelve un `Choice`, no un `bool`. Los resultados se combinan con `|=` para no delatar con el tiempo de respuesta cuántos dígitos acertó un atacante ni en qué paso.


## Tarea 15

- **Lifetimes en structs que prestan texto** (`api/src/auth/access.rs:77`, `pub struct ConfigAccess<'a>`): la estructura
  no es dueña de `emisor` ni `audiencia`, solo los presta; `'a` le dice al compilador que un `ConfigAccess` no puede vivir
  más que los textos que apunta. En `guardia.rs:66-69` se arma con `&dominio` y `&audiencia`, variables locales de
  `correo_de_access`, y el compilador garantiza que `cfg` no se use después de que esas variables se liberen.
- **`thread_local!` + `RefCell`/`Cell`** (`api/src/rutas/guardia.rs:32-36`): un Worker atiende sus peticiones en un solo hilo
  y conserva sus variables globales entre peticiones, así que la caché de claves vive en un `thread_local!`. `RefCell`
  permite modificarla a través de una referencia compartida comprobando los préstamos en tiempo de ejecución (un
  préstamo de escritura mientras hay otro activo sería un pánico); por eso en `guardia.rs:114` y `:164` se toma el
  préstamo con `with_borrow`/`with_borrow_mut` dentro de un cierre que termina antes del `.await`, copiando solo un `Rc`
  (un contador de referencias, barato de clonar). `Cell` sirve para valores `Copy` como el `Option<u64>` del límite de
  60 s: se lee con `get` y se reemplaza con `set`, sin préstamos.


## Tarea 16

- **`async fn` que devuelven `Result`**: `exigir_sesion` (`api/src/rutas/guardia.rs:90`)
  es `async` porque espera a D1, y devuelve `Resultado<Contexto>`: quien la llama escribe
  `.await` para obtener el `Result` y luego decide qué hacer con el error. Las de datos son
  iguales, p. ej. `usuarios::por_correo` (`api/src/datos/usuarios.rs:31`) devuelve
  `Resultado<Option<Usuario>>`: "falló la base" (`Err`) es distinto de "no hay usuario"
  (`Ok(None)`).
- **Encadenado de `?` entre capas**: en `guardia.rs:96-98`, `sesiones::por_id(...).await?`
  propaga un error de D1 (ya convertido en `ErrorApi::Interno` dentro de `datos`), y
  `.ok_or(ErrorApi::NoAutenticado)?` convierte el `None` en el error de "sin sesión". El
  `?` del manejador `iniciar` (`api/src/rutas/sesion.rs:24` en adelante) sube ese mismo
  error hasta `manejar` (`api/src/rutas/mod.rs:145`), que lo traduce a JSON en un único lugar.
- **`Option<&str>`**: `valor_de_cookie` (`api/src/auth/sesion.rs:85`) recibe
  `Option<&str>` (el encabezado puede faltar) y devuelve `Option<&str>` que apunta dentro
  del mismo texto, sin copiarlo. El `?` en la línea 86 (`encabezado_cookie?`) sale con
  `None` si no hay encabezado. `origen_valido` (`sesion.rs:96`) recibe `origen:
  Option<&str>` y trata `None` como "falla cerrado".

---

