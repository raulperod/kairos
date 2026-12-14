# Notas de Rust — Fase 5

Conceptos que aparecieron en las tareas de las notificaciones Web Push, agrupados por tema y sin repetir lo que ya explican las notas anteriores (fases 2 a 4 y partes A a E; cuando un tema vuelve con un matiz nuevo, se dice). Las referencias `archivo:línea` se verificaron contra el código actual de la rama `fase-5` y pueden moverse si el archivo cambia. Todas las rutas son relativas a `api/`.

# Parte A — Cifrado y firma

## 1. Arreglos de largo fijo con genéricos `const`

- **`const N: usize` como parámetro de tipo:** `decodificar::<65>` y `decodificar::<16>` son la misma función con largos distintos (`src/push/cifrado.rs:58`). `<[u8; N]>::try_from(bytes).ok()` convierte el `Vec` en un arreglo solo si mide exactamente `N` (`:60`); si no, da `None`. Así `ClavesCliente` guarda `[u8; 65]` y `[u8; 16]` (`:20-21`), y ningún código posterior tiene que volver a revisar el largo.
- **`first_chunk::<N>()`** toma los primeros `N` bytes como `Option<&[u8; N]>`, sin indexar y sin pánico. Con un `let ... else` sobre una tupla se piden los dos a la vez: `let (Some(cek), Some(nonce)) = (..) else { return Err(..) }` (`:123-125`).
- **`(*cek).into()`:** el `*` copia el arreglo prestado y `into()` lo convierte en el tipo de clave que pide `aes-gcm` (`:132-133`).
- **`to_be_bytes()`** da los bytes de un entero en orden de red (big-endian), como pide el encabezado `aes128gcm` (`:138`). `resize(n, 0)` rellena el `Vec` con ceros hasta el largo fijo (`:131`).

## 2. HKDF con HMAC y la sintaxis totalmente calificada

- `hmac_sha256` (`src/push/cifrado.rs:76`) recibe las partes como `&[&[u8]]` y las pasa una por una a `update`, así no hay que concatenarlas en un `Vec`. Con ella se arma HKDF: "extract" es HMAC(sal, ikm) y "expand" de un bloque es HMAC(prk, info ‖ 0x01) (`:110-122`).
- **`<Hmac<Sha256> as hmac::KeyInit>::new_from_slice(..)`** (`:77`) nombra el trait del que sale el método. Matiz sobre los genéricos de RustCrypto de `parte-c-autenticacion.md`: el archivo ya importa el `KeyInit` de `aes_gcm` (`:8`) para el cifrado, así que nombrar `hmac::KeyInit` deja claro, al leer y al compilar, de qué trait sale `new_from_slice`.
- `mac.finalize().into_bytes().into()` (`:82`) pasa del arreglo genérico de `digest` a un `[u8; 32]` normal.
- **ECDH:** `efimera.diffie_hellman(&navegador)` (`:107`) combina la privada efímera nuestra con la pública del navegador; el navegador obtiene el mismo secreto con su privada y nuestra pública.

## 3. Nunca entrar en pánico ni citar la clave

- **`try_sign` en vez de `sign`:** `sign` puede entrar en pánico; `try_sign` devuelve `Result` (`src/push/vapid.rs:69-71`). JWS pide la firma "cruda" r‖s de 64 bytes, que es lo que da `Signature::to_bytes()` (`:72`), no el formato DER.
- **Largo exacto antes de `from_slice`:** `SigningKey::from_slice` completaría con ceros una clave de 24 a 31 bytes, así que primero se exige `privada.len() == 32` (`vapid.rs:47-53`).
- **`map_err(|_| ..)` descarta el error original** porque su texto podría citar bytes de la clave (`vapid.rs:42-46`). El error nuevo solo dice qué secreto falló.
- **Comprobar el par:** antes de firmar, la pública derivada de la privada se compara con `VAPID_PUBLICA` (`vapid.rs:59-61`).

## 4. `Zeroizing`: borrar secretos al soltarlos

`Zeroizing::new(..)` envuelve un valor y lo llena de ceros en su `Drop`, cuando sale de alcance. Se usa con los bytes de `VAPID_PRIVADA` (`src/push/vapid.rs:42`) y con la efímera (`src/push/cifrado.rs:166`). Como implementa `Deref`, se usa casi como el valor de dentro: `efimera.as_mut_slice()` (`:168`), y `*efimera` saca una copia del arreglo para `cifrar` (`:170`). Esa copia no se borra, porque `cifrar` recibe el arreglo por valor.

## 5. Inyectar el azar con `&mut dyn FnMut`

- `cifrar_con_azar` recibe la fuente de azar como `&mut dyn FnMut(&mut [u8]) -> Resultado<()>` (`src/push/cifrado.rs:155-158`): un objeto de trait, es decir, cualquier closure con esa firma. `cifrar_aleatorio` le pasa una closure con `getrandom::fill` (`:148-151`).
- **En la prueba**, `azar_con_efimeras_malas` devuelve `impl FnMut` (`:337`): una closure `move` que se lleva el contador `quedan` y lo modifica en cada llamada (`:338-347`). Así se prueba el reintento de la efímera inválida sin depender de la suerte.

## 6. Texto: separar, buscar y recortar

- **`split_once`** parte un `&str` en el primer separador y devuelve `Option<(&str, &str)>`, que encaja con `?` (`src/push/vapid.rs:82`). `find(['/', '?', '#'])` busca el primero de varios caracteres: un arreglo de `char` sirve como patrón (`:89`).
- **Guarda en un brazo:** `Some(p) if p != puerto_de_siempre => ..` (`vapid.rs:109`) solo coincide si además se cumple la condición; si no, cae en `_`.
- **`trim_end_matches('=')`** tolera el relleno que algunos navegadores dejan en base64url antes de decodificar con `URL_SAFE_NO_PAD` (`src/push/cifrado.rs:59`).
- **Recortar por caracteres** (matiz sobre los iteradores de texto de la fase 3): `recortar` cuenta con `chars().count()` y corta con `chars().take(n)` (`src/push/mensajes.rs:26-33`). Cortar por bytes podría partir una "ñ" o un emoji y dar pánico. `saturating_sub(1)` deja sitio para "…" sin desbordar si `maximo` es 0 (`:30`).

# Parte B — Envío y revisor

## 7. Patrones con `@`, rangos y enums anidados

Matiz sobre el `match` con `|` y rangos de la fase 4:

- **`@` guarda el valor que coincidió:** `Some(fallo @ (429 | 500..=599))` (`src/push/envio.rs:54`) y `Some(redireccion @ 300..=399)` (`:57`) usan el número en el texto del fallo sin volver a sacarlo del `Option`.
- **Dos niveles de enum en un patrón:** `ResultadoPush::Fallo(FalloEnvio::Vencido(_)) => true` (`envio.rs:77`). El brazo siguiente compara lo que lleva dentro: `Reintentable(texto) => texto == SIN_RESPUESTA` (`:78`).
- **`match` sobre una tupla con enums de otra crate:** `(url.scheme(), url.host())` con brazos como `("https", Some(Host::Domain(host)))` (`src/push/endpoints.rs:37-43`).
- **El aviso y su par push en un brazo:** `TipoAviso::Resumen | TipoAviso::ResumenPush => TipoAviso::ResumenPush` (`src/avisos/calendario.rs:56`). Al sumar las variantes `*Push`, el compilador obligó a cubrirlas en `como_texto` y en `en_push` (`:54-61`).

## 8. `let ... else` para salir pronto sin el error

Matiz sobre el `let ... else` de `parte-a-motor-de-recurrencia.md`: en `enviar`, cada paso que puede fallar (leer claves, serializar, cifrar, firmar) se escribe `let Ok(x) = .. else { return permanente(".."); }` (`src/push/envio.rs:105-117`). El `Err` ni se nombra: no hay forma de que su texto, que podría traer claves, termine en la bitácora.

## 9. Encadenar `Result<()>` y conversiones que saturan

- `Headers::set` devuelve `Result<()>`; `.and_then(|()| cabeceras.set(..))` encadena las cinco cabeceras y basta con un `is_err()` al final (`src/push/envio.rs:120-127`). El patrón `|()|` dice que el valor de éxito no trae nada.
- `u32::try_from(faltan).map_or(TTL_MINIMO_S, |s| s.max(TTL_MINIMO_S))` (`envio.rs:21-24`): si los segundos son negativos (la actividad ya pasó), la conversión falla y queda el mínimo, sin `as` que daría un número enorme.

## 10. Lo puro en nativo, lo de red en wasm, y `const { assert! }`

- `clasificar` y `activa_el_fusible` son puras y se prueban en nativo (`src/push/envio.rs:50`, `:75`); `enviar` lleva `#[cfg(target_arch = "wasm32")]` porque usa `fetch` (`:88`). Matiz sobre el `cfg` de `parte-b-worker-y-datos.md`: separar así una sola función impura deja casi todo el módulo probado con `cargo test`.
- **`const { assert!(..) }`** (`envio.rs:260`): la comparación entre dos constantes (`LIMITE_PUSH_MS < LIMITE_ENVIO_MS`) se evalúa al compilar. Clippy pide esta forma porque un `assert!` normal sobre constantes siempre da lo mismo.

## 11. Préstamos disjuntos de campos

`let Some(config) = &self.push else { return; }` (`src/rutas/avisos.rs:730`) presta solo el campo `push`. Mientras `config` vive, el bucle puede hacer `self.informe.push_enviados += 1` (`:765`) y `self.push_suspendido = true` (`:811`): el compilador ve que son campos distintos y permite un préstamo de lectura y otro de escritura a la vez. Llamar en ese momento a un método `&mut self` no compilaría, porque pediría la estructura entera.

## 12. `EnvioPush<'_>` y el bloque `async` como valor

- `EnvioPush<'a>` (`src/rutas/avisos.rs:839`) agrupa `&'a str` y `&'a Notificacion` sin copiarlos (el concepto es el de `Cargado<'a>` de la fase 2). El matiz: en la firma de `enviar_push` se escribe `&EnvioPush<'_>` (`:727`), el tiempo de vida anónimo, porque la función no necesita nombrarlo.
- **Un bloque `async` guardado en una variable** (`:699-704`): dentro, `?` sale del bloque, no de la función. Después `match consulta.await` (`:705`) convierte cualquier error de D1 en una línea de la bitácora y una lista vacía, así un fallo de push nunca detiene la pasada del correo.

## 13. Degradar sin fallar: `Option` de configuración y el fusible

- **`Result` a `Option` a propósito:** si falta VAPID, `match config_push(env)` registra el motivo y guarda `None` (`src/rutas/avisos.rs:167-173`). La pasada sigue y solo envía correos.
- **El fusible es un `bool` en la estructura:** cuando `activa_el_fusible` da `true`, `enviar_push` enciende `push_suspendido` y corta el `for` con `break` (`:809-816`). `equipos_por_notificar` mira ese campo y `self.push.is_none()` antes de consultar nada (`:694`).

## 14. `if let` encadenados con `&&`

Desde la edición 2024 (`Cargo.toml:4`), un `if` puede encadenar varios `let` con `&&`: `if let Some(endpoint) = .. && let Err(error) = borrar_endpoint(..).await { .. }` (`src/rutas/sesion.rs:177-179`) solo entra si hay `endpoint` **y** el borrado falló. El error se registra en lugar de propagarse con `?`, y la sesión se cierra igual. La prueba de push usa lo mismo para responder 429 si la última prueba fue hace menos de 10 minutos (`src/rutas/avisos.rs:1049-1050`).

## 15. `Serialize` escrito a mano

En vez de `#[derive(Serialize)]`, `impl Serialize for Informe` (`src/avisos/envio.rs:31`) decide en ejecución qué campos salen: `serialize_struct` recibe cuántos habrá (8 o 5, `:34`), cada `serialize_field` agrega uno y `end()` cierra (`:45`). Los `push_*` aparecen solo si alguno no es cero (`:33`, `:40-44`), así el JSON de una pasada sin notificaciones es idéntico al de la fase 4.

# Parte C — Preferencias y datos

## 16. `Option<bool>`: tres estados

- Un `bool` es sí o no; `Option<bool>` añade `None`, que corresponde al `NULL` de SQL: la persona nunca eligió (`src/avisos/preferencias.rs:39-44`). Al leer la base, `interruptor` traduce `NULL`, 0, 1 o un valor corrupto con un `match` sobre `Option<i64>` (`src/datos/avisos.rs:52-58`).
- **`map` respeta el `None`:** `self.notificaciones.semanal.map(|s| s && con_semanal)` cambia el valor solo si existe (`preferencias.rs:103`).
- **`== Some(true)`** lee "sin inicializar" como apagado en una expresión (`:116-119`). La closure `distinto` (`:129`) aplica lo mismo para comparar dos interruptores.

## 17. Actualización de struct con `..`, anidada y con `clone`

- **Anidada:** `segun_el_rol` crea `Notificaciones { semanal: .., ..self.notificaciones }` dentro de `Preferencias { .., ..self }` (`src/avisos/preferencias.rs:100-107`). Funciona porque `Notificaciones` es `Copy` (`:38`): copiarla no mueve `self`.
- **Con `&self`:** `por_notificacion` recibe una referencia, así que no puede mover los campos; escribe `..self.clone()` (`:120`). `completar_notificaciones`, que recibe `self` por valor, usa `..self` directamente (`:166-169`).

## 18. `pub use` y `pub(crate)`

- **`pub use`** reexporta: `datos::notificaciones` ofrece `endpoint_permitido`, que vive en `push::endpoints` (`src/datos/notificaciones.rs:12`). Las rutas lo llaman desde el módulo de datos sin saber dónde está.
- **`pub(crate)`** (matiz sobre `pub(super)` de la fase 3) hace visible un ayudante en todo el crate, pero no fuera de él. Así `push::mensajes` comparte `fecha_corta` y otros con las plantillas de correo (`src/correo/plantillas.rs:119`), y `push::envio` reutiliza `con_limite` de Resend sin duplicarlo (`src/correo/resend.rs:141`).

## 19. UPSERT que cambia de dueño

Matiz sobre el `ON CONFLICT` de las fases 2 y 3: `ON CONFLICT (endpoint) DO UPDATE SET ..` (`src/datos/notificaciones.rs:100-111`) actualiza la fila del mismo equipo en lugar de fallar, y `excluded.x` es el valor que se intentó insertar. Dentro del `SET`, SQLite evalúa `suscripciones_push.usuario_id` siempre con el valor anterior, aunque se asigne antes en la misma lista; por eso los `CASE` saben si cambió el dueño (`:108-111`). La versión `DO NOTHING` crea las preferencias solo si no existen (`:77`), y las tres sentencias van en un lote (`:120`).

## 20. Valores por defecto perezosos y conversiones pequeñas

- **`unwrap_or_else(|| endpoint.to_string())`** (`src/datos/notificaciones.rs:171`) solo crea el `String` si `normalizar` da `None`. Un texto que no es URL se compara tal cual y simplemente no se encuentra; `cuenta.is_some_and(|c| c.n > 0)` responde en una expresión (`:180`).
- **`map_or(0, |c| c.n)`** da 0 si no hay fila (`:148`), y `u32::try_from(n)` lo pasa al tipo de la respuesta con error si fuera negativo (`:149-150`).
- **`i64::from(b)`** convierte un `bool` en 0 o 1 sin `as`; la closure `bandera` lo envuelve para los parámetros de D1 (`:66`).
