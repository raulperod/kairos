# Respaldo de la base: diseño

## Intención

Tener una copia de la base de Kairos fuera de Cloudflare:

- **Por si ocurre algo:** que se pierda la cuenta de Cloudflare o que se borre la base completa.
- **Para mudarse de plataforma:** llevarse los datos a otro lado sin que nadie tenga que rehacer su cuenta.

Para los errores del día a día (un despliegue o una migración que sale mal) ya está Time Travel de D1, que regresa la base a cualquier minuto de los últimos 30 días (7 en el plan gratuito). Este diseño no lo reemplaza: cubre lo que Time Travel no cubre.

La copia la baja a mano un administrador desde Kairos. Queda en su computadora, fuera de Cloudflare, en un archivo SQL que carga cualquier base compatible con SQLite.

## Objetivos

- Una sección **Administración > Respaldo**, solo para el rol admin, que baja una copia completa de la base en un archivo `.sql`.
- Que esa copia sirva para restaurar en una D1 nueva o en SQLite sin tocarla, y que con ella cada persona entre con su misma contraseña.
- Que bajarla exija confirmar la identidad otra vez y quede en la bitácora.
- Que la administración vea cuándo se bajó el último respaldo, y un recordatorio en Hoy si pasan 30 días sin bajar uno.

## Fuera de alcance

- Restaurar desde la app. La restauración se documenta con comandos; un botón que escribe sobre producción es peligroso y casi nunca se necesita.
- Respaldos automáticos programados (GitHub Actions, un cron que exporta a R2, un script local).
- Avisos de respaldo por correo o push.
- Cifrar el archivo. Se protege con la reautenticación y con las indicaciones de guardarlo como una contraseña.
- Respaldar el KV del Worker del MCP. Después de una mudanza, cada quien vuelve a conectar su IA.

## Qué no debe pasar

- Que el archivo se baje con solo tener una sesión abierta.
- Que alguien que no es admin pueda pedirlo.
- Que el contenido de la base termine en la bitácora, en los registros del Worker o en una caché.
- Que se entregue un archivo cortado o inconsistente como si fuera bueno.
- Que el respaldo de producción se suba al repositorio, que es público, o quede en una prueba.

## Enfoques considerados

1. **El Worker arma el archivo leyendo D1 con su conexión (escogido).** No necesita credenciales nuevas, deja fuera lo que caduca, se prueba como el resto de la API y produce SQL que se carga tal cual.
2. **El Worker pide la exportación a la API de Cloudflare.** Necesita un token de la API de Cloudflare como secreto del Worker, que es una credencial poderosa. Trae todo, sesiones incluidas, y depende de un servicio que puede cambiar.
3. **Exportar a JSON.** Es más fácil de leer para un programa ajeno, pero ya no se carga en SQLite ni en D1 sin un importador.

Raul escogió la copia completa (con datos de acceso) y el enfoque 1.

## Interfaz

### Administración > Respaldo

Sección nueva junto a Bitácora, visible solo para el rol admin. Para un jefe no aparece, y la ruta le responde 403.

Contenido:

- Para qué sirve: "Una copia completa de la base para guardarla fuera de Cloudflare o llevarla a otra plataforma."
- Aviso: "Trae los pendientes y los datos de acceso de todas las cuentas. Guárdalo como guardarías una contraseña y no lo compartas."
- Última descarga: "Último respaldo: 2 dic, por Raúl" o "Todavía no se ha bajado ningún respaldo".
- Formulario con la contraseña y, si la cuenta tiene la verificación en dos pasos activa, el código. El botón es **Bajar respaldo**.
- Al terminar: "Listo: 1.2 MB, 4 318 filas". El archivo se llama `kairos-respaldo-AAAA-MM-DD.sql`, con la fecha del día en America/Hermosillo.

Los errores 422 aparecen junto a su campo. La sección sigue el patrón de las demás de Administración: anclas con `id="respaldo"`, foco y anuncios en una región viva.

### Hoy

Si nadie ha bajado un respaldo en los últimos 30 días (o nunca), cada administrador ve una línea arriba: "Hace más de 30 días que no se baja un respaldo", o "Todavía no se ha bajado ningún respaldo". Lleva a `/administracion#respaldo`. Un jefe o un miembro no la ven.

### Bitácora

Acción nueva `respaldo.descargar`, en un grupo nuevo "respaldo". El `detalle` guarda `{bytes, filas}` y nunca contenido de la base. La frase de Administración > Bitácora: "Bajó un respaldo (1.2 MB, 4 318 filas)".

## Contrato

| Ruta | Cuerpo | Quién |
|---|---|---|
| `GET /api/respaldo` | Responde `{ultimo: {fecha, por_nombre} \| null}` | Admin |
| `POST /api/respaldo` | Recibe `{contrasena, codigo_totp?}`; responde el archivo | Admin |

`POST /api/respaldo` responde:

- **200:** `Content-Type: application/sql; charset=utf-8`, `Content-Disposition: attachment; filename="kairos-respaldo-AAAA-MM-DD.sql"`, `Cache-Control: no-store`, y las cabeceras `X-Respaldo-Bytes` y `X-Respaldo-Filas` para el mensaje de la web.
- **422 en `contrasena` o `codigo_totp`** si no son correctos. El intento cuenta para el bloqueo de la cuenta, como al iniciar sesión. Se reutilizan las funciones existentes: la comparación de contraseña de `rutas/yo.rs`, `usar_codigo_totp` y `anotar_fallo`.
- **Cuenta bloqueada:** el error de siempre.
- **403** si quien pide no es admin. **401** si no hay sesión.
- **500** si falla la lectura de D1. No se entrega un archivo a medias.

`Hoy` agrega `respaldo_atrasado: "nunca" | "vencido" | null`. Es `null` para jefes y miembros, y para un admin cuando hay un respaldo de los últimos 30 días. "Hace 30 días" se cuenta en días locales de America/Hermosillo.

La última descarga sale de la bitácora: la entrada `respaldo.descargar` más reciente. No hace falta una migración.

## El archivo

### Contenido

1. Un encabezado de comentarios con:
   - "Respaldo de Kairos";
   - la fecha y hora de America/Hermosillo;
   - la última migración aplicada;
   - el aviso de que trae datos de acceso;
   - cómo restaurarlo (una línea que remite al README).
2. `PRAGMA defer_foreign_keys=TRUE;`, que es lo que usa la exportación de la propia D1.
3. La estructura de todas las tablas, índices, vistas y disparadores, tal como los guarda `sqlite_master`, en el orden en que se crearon. Las tablas van antes que sus índices.
4. Las filas de cada tabla, con `INSERT INTO "tabla" ("col", …) VALUES (…);`.
5. Las filas de `sqlite_sequence`, para conservar los contadores de AUTOINCREMENT y que no se reutilicen ids. La migración 0003 corrigió justo eso.

### Lo que no entra

- **Las filas de estas tablas, que caducan solas y no sirven en otra plataforma:**
  - `sesiones`;
  - `solicitudes_mcp`;
  - `limites_mcp`;
  - `avisos_enviados`.

  Su estructura sí entra, así que la base restaurada queda igual, con esas tablas vacías.
- **Las tablas internas de SQLite y de Cloudflare:** `sqlite_*` (salvo las filas de `sqlite_sequence`) y `_cf_*`.

### Lo que sí entra y conviene saber

- **`d1_migrations`:** así una D1 restaurada sabe qué migraciones ya tiene y `migrations apply` solo corre las nuevas.
- **Los datos de acceso, tal como están en la base:**
  - los hashes de las contraseñas (Argon2id) y de los códigos de recuperación;
  - los secretos TOTP, cifrados con `CLAVE_TOTP`. La llave no va en el archivo.
  - las suscripciones push.
- **`conexiones_mcp` y `accesos_mcp`:** van como historia. Los permisos de las conexiones viven en el KV del MCP, así que después de mudarse no funcionan.

### Formato de los valores

- `NULL` para nulo.
- Enteros y decimales tal cual. Un decimal no finito se escribe como `NULL`, aunque SQLite no los guarda.
- Texto entre comillas simples, con cada `'` escrita dos veces. Los saltos de línea, acentos y emojis van tal cual en UTF-8.
- Datos binarios como `X'…'` en hexadecimal.
- Los nombres de tablas y columnas, entre comillas dobles.

El archivo no lleva `BEGIN TRANSACTION`: D1 rechaza transacciones explícitas en un archivo de `wrangler d1 execute`. Cargarlo en una base vacía con `sqlite3` también funciona sin ella.

### Cómo se arma

- Un módulo puro, `api/src/respaldo/`, recibe la estructura y las filas ya leídas y escribe el texto. No sabe de D1 ni de HTTP, y lleva sus propias pruebas.
- La ruta lee todo en **un solo lote de D1**: la estructura de `sqlite_master`, `SELECT *` de cada tabla y `sqlite_sequence`. D1 corre el lote en una transacción, así que el archivo es una foto de un mismo instante.
- La lista de tablas sale de `sqlite_master` en cada descarga. Una tabla nueva de una migración futura entra sola, sin tocar el código. La lista de tablas cuyas filas no entran vive en el módulo.
- El tamaño cabe de sobra en un Worker a la escala de un equipo. Si la lectura falla por tamaño, la ruta responde 500 con un mensaje claro y no entrega un archivo cortado.
- Después de armar el archivo, y antes de responder, se escribe la entrada `respaldo.descargar` en la bitácora.

## Documentación

- **README**, sección nueva "Respaldo y mudanza":
  - cómo bajar el respaldo;
  - cómo restaurarlo en una D1 nueva y vacía, sin aplicar las migraciones antes y con su `database_id` ya puesto en `wrangler.produccion.toml` (los pasos exactos están en el README);
  - cómo abrirlo en SQLite: `sqlite3 kairos.db < kairos-respaldo-AAAA-MM-DD.sql`;
  - qué secretos guardar fuera de Cloudflare. `CLAVE_TOTP` es indispensable para que la verificación en dos pasos siga funcionando; también conviene guardar `VAPID_PRIVADA` y `RESEND_API_KEY`.
  - que Time Travel de D1 sigue siendo la red para los errores del día a día.
- **SECURITY.md:** que el respaldo trae datos de acceso, solo lo baja el rol admin con reautenticación y queda en la bitácora.
- **PRODUCT.md:** la capacidad nueva.
- **`docs/notas-rust/respaldo.md`:** los conceptos de Rust que introduzca esta fase.
- Ejemplos con `kairos.example.com` y datos inventados. Nunca un respaldo real.

## Pruebas

### Rust (módulo `respaldo`)

- `escapa_texto_con_comillas_saltos_y_emojis`, `escribe_nulos_numeros_y_binarios`.
- `omite_filas_de_tablas_que_caducan_pero_conserva_su_estructura`.
- `omite_tablas_internas_salvo_sqlite_sequence`.
- `encabezado_con_fecha_de_hermosillo` (con un caso cerca de la medianoche), `nombre_de_archivo_con_el_dia_local`.
- `estructura_antes_que_filas_e_indices_despues_de_su_tabla`.

### Integración (`pruebas-api/respaldo.test.ts`)

- `ida y vuelta`: siembra datos, baja el respaldo, lo carga en una base SQLite nueva y compara, tabla por tabla, el número de filas y una muestra de valores (acentos, comillas, nulos) contra la base de pruebas.
- `las tablas que caducan llegan vacías`.
- `la base restaurada conserva d1_migrations y sqlite_sequence`.
- `un jefe y un miembro reciben 403; sin sesión, 401`.
- `contraseña o código incorrectos dan 422 y cuentan para el bloqueo`.
- `la descarga queda en la bitácora sin contenido y aparece como último respaldo`.
- `recordatorio en Hoy`: aparece "nunca" sin descargas y "vencido" con una de hace 31 días, solo para admin. Desaparece después de una descarga.

### Web (Testing Library)

- `respaldo_pide_contrasena_y_codigo`, `respaldo_baja_el_archivo_y_muestra_listo`, `respaldo_error_junto_a_su_campo`.
- `jefe_no_ve_la_seccion`.
- `hoy_admin_enlaza_al_respaldo`.
- `bitacora_describe_respaldo_descargar`.

## Despliegue

- Sin migración: la última descarga y el recordatorio salen de la bitácora.
- `npm run desplegar`. El Worker del MCP no cambia. Lo corre Raul.
- Prueba a mano después de desplegar: bajar un respaldo en producción, cargarlo en un SQLite local, revisarlo y borrarlo al terminar. Trae datos reales y nunca va al repositorio.

## Lo que queda al implementador

- Cómo pasar las filas de D1 al módulo: el tipo de valor y si las columnas se leen de la respuesta o de `PRAGMA table_info`.
- El orden exacto de la estructura cuando `sqlite_master` no basta, por ejemplo una vista que depende de otra.
- Cómo la web descarga el archivo (un `Blob` y un enlace temporal) siguiendo el patrón de las exportaciones de Seguimiento.
