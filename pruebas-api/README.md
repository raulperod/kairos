# Pruebas de integración de la API

Pruebas con Vitest contra un `wrangler dev` real (puerto 8799, datos en `.wrangler/pruebas`).

- `wrangler dev` exige que exista `web/dist/` (los archivos estáticos). Si la interfaz no
  está compilada, el `globalSetup` copia `marcador.html` a `web/dist/index.html`; si ya hay
  un build, lo deja. Las pruebas no compilan la interfaz y pasan con cualquiera de los dos.
- Requisitos: `npm install` en la raíz y `worker-build` en el `PATH` (`~/.cargo/bin`).

```sh
npm run probar:api    # levanta wrangler dev, corre las pruebas y lo detiene
npm run probar:rust   # pruebas nativas del crate api/
```

## Base de datos

- Las migraciones están en `migrations/`. `npm run migrar:local` las aplica a la base local de `wrangler dev`.
- Antes de arrancar, el `globalSetup` comprueba que el puerto 8799 esté libre (si no, falla con un aviso),
  borra `.wrangler/pruebas` y aplica las migraciones ahí: cada corrida parte de una base limpia.
- `bd.ts` exporta `sql(consulta)`: abre con `node:sqlite` el archivo de la base local, ejecuta el
  SQL en una transacción y devuelve las filas (lanza si la consulta falla). Sirve para sembrar datos
  y comprobar resultados. Funciona con el servidor encendido: el Worker ve los cambios.

- `bd.ts` exporta también `lit(valor)`: el literal SQL de un valor (texto con `'` duplicadas,
  `NULL` para null/undefined, números tal cual, booleanos 1/0). Úsalo SIEMPRE que un valor
  entre en una consulta de siembra.
- `sqlVarias(consulta) → Fila[][]`: como `sql`, pero devuelve las filas de cada sentencia por
  separado.
- `sqlArchivo(ruta)`: aplica un archivo `.sql` con `wrangler d1 execute --file`, el comando real.
- `RAIZ`: ruta absoluta de la raíz del repositorio.
- Los archivos de pruebas se corren de uno en uno (`fileParallelism: false`): comparten la base.
  Por eso no uses ids fijos al sembrar (`INSERT ... RETURNING id`), filtra la auditoría también por
  `entidad` (el mismo `entidad_id` existe en varias) y no dejes activo lo que otro archivo cuente.
- Cada `fetch` abre su propia conexión (`sin-reutilizar.ts`) y los dos `wrangler dev` usan un
  registro local propio, dentro de `.wrangler/pruebas`.

## Variables con que arranca `wrangler dev`

`ACCESS_MODO=dev`, `CLAVE_TOTP` (clave fija de prueba, nunca para producción),
`MCP_INTERNO` (secreto fijo del modo interno MCP, `MCP_INTERNO_PRUEBA` en `base.ts`) y
`TOTP_OBLIGATORIO_ROLES=admin`: en las pruebas, el TOTP es obligatorio para `admin` y
opcional para `jefe` y `miembro`.

En modo dev (y solo ahí) la API acepta `X-Dev-Correo` (correo de Access) y `X-Dev-Ahora`
(instante simulado en milisegundos Unix, para probar vencimientos y bloqueos).

## Semillas y cliente (`semillas.ts`)

Para las pruebas que necesitan una sesión. Cada prueba siembra sus propios usuarios.

- `CONTRASENA_PRUEBA`, `HASH_PRUEBA`: contraseña de los usuarios sembrados y su hash Argon2id fijo.
- `ORIGEN`: origen del servidor de pruebas (lo que va en `Origin`).
- `correoUnico(prefijo?)`: correo distinto en cada llamada.
- `instante(ms)`: `YYYY-MM-DDTHH:MM:SSZ` de unos milisegundos.
- `sembrarEquipo(nombre?) → id`.
- `sembrarUsuario({ correo?, nombre?, rol?, equipoId?, debeCambiarContrasena?, activo?, hash? })
  → { id, correo }`: por omisión, miembro activo sin equipo con `CONTRASENA_PRUEBA`.
- `sembrarUsuarios([opciones, ...]) → [{ id, correo }, ...]`: varios con una sola llamada a `sql`.
- `sembrarSerie({ titulo, usuarioId, reglaTipo, fechaInicio, siNoHabil?, ... }) → id`: directamente en
  la base (`siNoHabil`, por omisión `igual`).
- `sembrarFestivo(fecha, nombre, agregadoEl?)` y `quitarFestivo(fecha)`: la base es la misma para
  todos los archivos, así que quita al terminar los que agregues.
- `pedir(metodo, ruta, { correo?, cookie?, cuerpo?, ahora?, origen? }) → Response`: pone
  `X-Dev-Correo`, `Cookie`, `X-Dev-Ahora`, el cuerpo como JSON y `Origin: ORIGEN` en los
  métodos que modifican (`origen: null` lo omite; otro texto lo reemplaza).
- `iniciarSesion(correo, contrasena?, codigo?, ahora?) → "__Host-sesion=..."`: el encabezado `Cookie`
  para `pedir`; lanza si no responde 200.
- `cookieDe(respuesta)`: `__Host-sesion=...` del `Set-Cookie`.
- `secretoDeUri(uri)`, `codigoTotp(secretoBase32, ahoraMs)`: TOTP (RFC 6238) calculado en Node.
- `activarTotp(correo, cookie, ahora, contrasena?) → { secreto, codigos }`: activa TOTP
  (la confirmación lleva `{codigo, contrasena}`; por omisión `CONTRASENA_PRUEBA`) y devuelve
  los 10 códigos de recuperación.
- `sesionAdmin(opciones?) → { id, correo, cookie }`: siembra un `admin`, inicia sesión y activa
  su TOTP (obligatorio para `admin` en las pruebas; sin él queda en modo restringido).
  `conSesionAdmin(usuarioSembrado)` hace lo mismo con un admin ya sembrado.
- Las pruebas que necesitan una base sin (otros) administradores (`catalogos.test.ts`, comando
  `crear-admin`) los pasan temporalmente a `miembro` y restauran su rol al terminar
  (`conSoloEstosAdministradores`); funciona porque archivos y pruebas corren de uno en uno.
- `actividades.ts` (series, "Hoy" y ocurrencias): `AHORA` (2026-11-10 12:00 en la zona) y
  `NOCHE`, `personas([opciones])` (siembra con un solo `sql` e inicia sesión en `AHORA`; los
  `admin` activan TOTP), `como`, `crearSerie`, `hoyDe`, `resolver`.
- La prueba de `crear-admin` ejecuta `cargo run --bin crear-admin`: `cargo` debe estar en el `PATH`.

La primera ejecución compila a wasm y puede tardar varios minutos.

## Sin acceso a github.com

worker-build descarga `wasm-bindgen` y `wasm-opt` de github.com, salvo que las variables
`WASM_BINDGEN_BIN` y `WASM_OPT_BIN` apunten a ejecutables propios. En una red sin acceso:

1. Descarga aparte `wasm-bindgen-0.2.130-x86_64-pc-windows-msvc.tar.gz` (releases de
   wasm-bindgen) y `binaryen-version_132-x86_64-windows.tar.gz` (releases de binaryen).
2. Descomprímelos en `herramientas/wasm-bindgen/` y `herramientas/binaryen/`, en la raíz
   del repo. Esa carpeta está ignorada por git.
3. Define `WASM_BINDGEN_BIN` (`herramientas/wasm-bindgen/wasm-bindgen.exe`) y `WASM_OPT_BIN`
   (`herramientas/binaryen/bin/wasm-opt.exe`) con la ruta absoluta. `npm run dev` las necesita.
   `npm run probar:api` las toma de `herramientas/` si no vienen definidas.
