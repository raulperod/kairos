<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/negativo.svg">
    <img src="docs/marca/horizontal.svg" alt="Kairos" width="260">
  </picture>
</p>

# Kairos

Gestor de pendientes diarios y recurrentes para un equipo de oficina pequeño. Cada persona
abre la vista **Hoy**, ve qué trae atrasado y qué le toca, y marca lo terminado con un
toque: lo hecho sale de la lista.
Muchas actividades son periódicas (diarias, semanales, mensuales) y reaparecen solas; cada
fecha queda registrada con su hora y, si hace falta, un comentario de evidencia.

No es una app de hábitos ni un tablero de proyectos: es una bitácora de control con
evidencia de cumplimiento.

<p align="center">
  <img src="docs/maqueta/fase-2/capturas/hoy-escritorio-claro.png" alt="Vista Hoy en escritorio" width="68%">
  <img src="docs/maqueta/fase-2/capturas/hoy-celular-oscuro.png" alt="Vista Hoy en celular, tema oscuro" width="22%">
</p>

<sub>Las capturas son de las maquetas de diseño (`docs/maqueta/`), con datos de ejemplo.</sub>

## Qué hace

- **Hoy.** Lo atrasado y lo que sigue, antes que cualquier otra cosa. Completar, posponer u
  omitir con motivo, comentar y reabrir.
- **Actividades recurrentes.** Series con regla de recurrencia, hora y duración; se edita
  toda la serie o desde una fecha en adelante, se pausan y se eliminan sin perder el historial.
- **Calendario** con vistas de Día, Semana y Mes.
- **Días hábiles y festivos.** La administración lleva los días en que la oficina no abre; las
  actividades se saltan esa fecha o pasan a un día hábil. Ver
  [Días hábiles y festivos](#días-hábiles-y-festivos).
- **Equipos y roles.** Administrador, jefe de equipo y miembro. Un jefe asigna y ve el
  cumplimiento de su gente, pero no completa por ella; nadie ve lo de otro equipo. Una
  actividad puede quedar a cargo de varias personas o del equipo entero.
- **Ausencias y suplentes.** Una persona pide los días que no estará y su jefe la aprueba o la
  rechaza; un jefe o la administración también pueden registrarla ya aprobada. Durante la
  ausencia, lo que lleva sola se pausa y no le cuenta a nadie, salvo lo que el jefe deja
  cubierto por una suplente del equipo, actividad por actividad. La suplente lo ve en su Hoy
  ("Cubre a Laura"), lo resuelve y le cuenta aparte, como suplente.
- **Categorías, prioridad y subtareas** por actividad.
- **Seguimiento.** Historial con búsqueda y filtros, estadísticas de cumplimiento con
  gráficas, y descargas a Excel y PDF.
- **Bitácora de auditoría** para la administración.
- **Respaldo de la base.** La administración baja una copia completa en un archivo `.sql` que
  carga tal cual una D1 nueva o SQLite. Ver [Respaldo y mudanza](#respaldo-y-mudanza).
- **Avisos** por correo (resumen del día, asignaciones, recordatorio previo, resumen semanal
  para jefes) y por notificaciones push del navegador. La administración ve si están corriendo
  en **Administración > Avisos** (`/administracion#avisos`) y, si algo falla, una franja en Hoy.
- **Conexión con una IA por MCP.** Un servidor MCP remoto con OAuth 2.1 deja que Claude u
  otro cliente lea y, si lo permites, escriba tus pendientes. Ver [docs/mcp/LEEME.md](docs/mcp/LEEME.md).
- **PWA instalable**, con tema claro y oscuro. Necesita conexión: no funciona sin internet.

### Acceso y seguridad

- Cloudflare Access delante de la aplicación, y dentro de ella correo, contraseña
  (Argon2id) y verificación en dos pasos (TOTP) con códigos de recuperación.
- Bloqueo temporal tras varios intentos fallidos y navegadores de confianza.
- El secreto TOTP se guarda cifrado con AES-256 en la base de datos.
- Política de seguridad de contenido estricta; las fuentes se sirven desde el dominio propio.

## Días hábiles y festivos

Un día hábil es de lunes a viernes y no festivo. La lista de festivos es una sola para toda la
oficina.

### La sección Festivos

En **Administración > Festivos** (`/administracion#festivos`, solo el rol admin):

- **Agregar** un festivo con su fecha y su nombre (hasta 80 caracteres), de hoy a dos años
  después. No se admiten fechas pasadas.
- **Agregar descansos obligatorios** propone los del artículo 74 de la Ley Federal del Trabajo de
  este año y el siguiente que falten, todos marcados; nada se agrega sin confirmar. No incluye las
  jornadas electorales.
- **Cambiar nombre**, en cualquier momento. La fecha no se edita.
- **Quitar**, solo los posteriores a hoy, y no si ya pasó el día hábil al que ese festivo
  adelantaba las actividades.

La lista empieza vacía: después de instalar esta versión hay que entrar y confirmar los descansos.

### Qué pasa con cada actividad

El formulario pregunta **Si cae en festivo** (en «Cada mes, un día fijo» y «Cada año», **Si cae en
fin de semana o festivo**):

| Opción | `si_no_habil` | Qué hace |
|---|---|---|
| No toca esa vez | `saltar` | La fecha no se genera: no cuenta como esperada ni omitida, y no rompe la racha |
| Pasa al día hábil siguiente | `siguiente` | Se mueve al primer día hábil posterior |
| Pasa al día hábil anterior | `anterior` | Se mueve al último día hábil anterior; si ese ya pasó al agregar el festivo, o es anterior al inicio, pasa al siguiente |
| Se hace ese día | `igual` | No cambia nada |

Si una fecha movida cae en un día que ya tiene la suya, o si dos llegan al mismo día, solo sale
una.

| Cómo se repite | Valor por omisión | A qué reacciona |
|---|---|---|
| Cada día, cada semana | No toca esa vez | Festivos |
| Cada mes, por posición | Pasa al siguiente | Festivos |
| Cada mes, un día fijo; cada año | Pasa al siguiente | Festivos, sábados y domingos |
| Una sola vez | Se hace ese día | Nada: el formulario solo avisa que la fecha es festivo |

**Cada día hábil** es una opción de «Se repite»: de lunes a viernes, saltando los festivos. Por
dentro es una semanal con esos cinco días, así que una semanal de lunes a viernes que ya existía
se ve como «Cada día hábil».

Las actividades **diarias y semanales que ya existían pasan a saltarse los festivos**. Las
mensuales y anuales que ya existían siguen haciéndose ese día hasta que alguien las edite
(«Desde una fecha en adelante»).

Una fecha movida dice por qué («Pasó del 15 de mayo por ser sábado»), sigue identificándose por su
fecha original y no cuenta como pospuesta. El vencimiento, el atraso y el plazo (en días
naturales) se miden desde el día al que pasó. Las pausas y las ausencias también se comparan con
ese día. Lo ya completado u omitido no se mueve si la lista cambia, ni le quita el lugar a otra
pendiente que ahora vaya a otro día. El calendario muestra el nombre del festivo en su día.

### Rutas

| Ruta | Quién | Qué hace |
|---|---|---|
| `GET /api/festivos?desde=&hasta=` | cualquier sesión | `[{fecha, nombre}]`, hasta 800 días |
| `GET /api/administracion/festivos` | admin | La lista completa y los descansos obligatorios que faltan |
| `POST /api/administracion/festivos` | admin | `{festivos: [{fecha, nombre}]}`, de 1 a 50; se guardan todos o ninguno |
| `PATCH /api/administracion/festivos/:fecha` | admin | `{nombre}` |
| `DELETE /api/administracion/festivos/:fecha` | admin | Quita el festivo; 422 con el motivo si ya no se puede |

El alta, el corte y la vista previa de las actividades aceptan `si_no_habil`.

### En el MCP

`crear_pendiente` acepta `si_no_habil` dentro de `recurrencia`, con los mismos valores y
omisiones. Las lecturas de una fecha movida traen `fecha` (la original, la que piden las demás
herramientas), `pasa_a` (el día en que toca) y `movida_por` (el festivo, «sábado» o «domingo»). El
MCP no administra festivos.

## Arquitectura

| Carpeta | Qué es |
|---|---|
| [`api/`](api) | API en **Rust** compilada a WebAssembly para **Cloudflare Workers**, con base **D1**. Incluye el motor de recurrencia, permisos, avisos y Web Push. |
| [`web/`](web) | Interfaz en **React 19 + TypeScript + Vite**. El Worker sirve su build como archivos estáticos y la API bajo `/api/*`. |
| [`mcp/`](mcp) | Worker `kairos-mcp` en TypeScript: servidor MCP remoto y proveedor OAuth. Llama a la API por un enlace de servicio. |
| [`migrations/`](migrations) | Migraciones SQL de D1. |
| [`pruebas-api/`](pruebas-api) | Pruebas de integración (Vitest) contra un `wrangler dev` real. |
| [`e2e/`](e2e) | Recorridos de punta a punta con Playwright. |
| [`docs/`](docs) | Maquetas, marca, especificaciones, planes y notas. |

Un Cron Trigger corre cada 5 minutos para revisar y enviar los avisos (correo con Resend y
notificaciones push con VAPID). El sistema visual está descrito en [DESIGN.md](DESIGN.md) y
el producto en [PRODUCT.md](PRODUCT.md).

## Desarrollo local

Requisitos: Node.js (22.13 o posterior; en la rama 23, 23.4 o posterior), Rust con el destino `wasm32-unknown-unknown` y
[`worker-build`](https://crates.io/crates/worker-build) en el `PATH`. Para los recorridos
de punta a punta hace falta además Microsoft Edge.

```sh
npm install
npm --prefix web install
npm --prefix mcp install

cp .dev.vars.example .dev.vars   # y genera tu propia CLAVE_TOTP (el archivo explica cómo)
npm run migrar:local             # aplica las migraciones a la base local
```

Crea la primera cuenta de administrador (la contraseña temporal se muestra una sola vez):

```sh
cargo run --manifest-path api/Cargo.toml --bin crear-admin -- --nombre "Tu nombre" --correo "tu@correo.mx" --salida admin.sql.tmp
npx wrangler d1 execute kairos --local --file admin.sql.tmp
```

Y levanta todo:

```sh
# Terminal 1: el Worker en http://127.0.0.1:8787
npm run web:build
npm run dev

# Terminal 2: Vite en http://localhost:5173, con /api hacia el Worker
DEV_CORREO=tu@correo.mx npm run web:dev
```

En local no hay Cloudflare Access: el proxy de Vite manda el correo de `DEV_CORREO` en su
lugar, y sin esa variable la API responde 401 a todo. Los detalles están en
[web/README.md](web/README.md). Si tu red no tiene acceso a github.com, mira «Sin acceso a
github.com» en [pruebas-api/README.md](pruebas-api/README.md).

## Pruebas

| Comando | Qué corre |
|---|---|
| `npm run probar:rust` | Pruebas nativas del crate `api/` |
| `npm run probar:web` | Pruebas de la interfaz (Vitest + Testing Library) |
| `npm run probar:api` | Integración contra `wrangler dev` ([pruebas-api/README.md](pruebas-api/README.md)) |
| `npm run probar:e2e` | Recorridos con Playwright ([e2e/README.md](e2e/README.md)) |
| `npm run probar` | Todo lo anterior y la comprobación de tipos, en serie |
| `npm --prefix mcp test` | Pruebas del servidor MCP |

La primera compilación a wasm puede tardar varios minutos.

## Despliegue

Se despliega en Cloudflare con Wrangler. La configuración de cada instalación está separada del
código:

- [`wrangler.toml`](wrangler.toml) y [`mcp/wrangler.toml`](mcp/wrangler.toml) son **plantillas**
  con valores de ejemplo (`kairos.example.com`, identificadores en ceros). Sirven tal cual para
  el desarrollo local y las pruebas, y no se despliega con ellas.
- `wrangler.produccion.toml` y `mcp/wrangler.produccion.toml` llevan los valores reales. Están
  ignorados por git: cada quien tiene los suyos.

Para preparar una instalación propia:

```sh
cp wrangler.toml wrangler.produccion.toml
cp mcp/wrangler.toml mcp/wrangler.produccion.toml
```

Y en esas dos copias cambia:

| Qué | Dónde |
|---|---|
| Dominios de `[[routes]]` | los dos archivos |
| `database_id` de D1 (`npx wrangler d1 create kairos`), el mismo en los dos | los dos archivos |
| `ACCESS_EQUIPO_DOMINIO` y `ACCESS_AUD` de Cloudflare Access | raíz |
| `AVISOS_REMITENTE` y `URL_PUBLICA` | raíz |
| `VAPID_PUBLICA`, la pública de tu par VAPID | raíz |
| `URL_MCP`, la dirección pública del servidor MCP, igual en los dos | los dos archivos |
| `URL_KAIROS`, la dirección de la web | `mcp/` |
| `id` del espacio KV (`npx wrangler kv namespace create OAUTH_KV`) | `mcp/` |

`npm run probar:rust` comprueba que cada copia tenga las mismas claves que su plantilla, para
que una variable nueva no se quede fuera de producción.

Los secretos no están en ningún archivo; se cargan con `npx wrangler secret put`:

| Secreto | Worker | Para qué |
|---|---|---|
| `CLAVE_TOTP` | `kairos` | Cifrar los secretos TOTP |
| `RESEND_API_KEY` | `kairos` | Enviar los correos de aviso |
| `VAPID_PRIVADA` | `kairos` | Firmar las notificaciones push |
| `MCP_INTERNO` | `kairos` y `kairos-mcp` | Secreto compartido entre los dos Workers |

```sh
npx wrangler secret put CLAVE_TOTP -c wrangler.produccion.toml
npx wrangler secret put MCP_INTERNO -c mcp/wrangler.produccion.toml
```

Y para desplegar:

```sh
npm run migrar:remoto   # migraciones de D1 en la base remota
npm run desplegar       # compila la interfaz y despliega el Worker kairos
npm run desplegar:mcp   # despliega el Worker kairos-mcp
```

Un cambio en el esquema (una migración nueva) se aplica con `npm run migrar:remoto` **antes** de
`npm run desplegar`: el Worker nuevo ya espera las columnas nuevas. Si cambió el servidor MCP,
despliégalo también con `npm run desplegar:mcp`.

Con la migración de los festivos (`0014_festivos.sql`), aplica la migración y despliega seguidos:
una actividad diaria o semanal que se cree entre los dos pasos queda en «Se hace ese día».

Los tres usan los archivos de producción con `-c`. Un `npx wrangler deploy` a secas tomaría la
plantilla: no lo uses para desplegar.

## Respaldo y mudanza

Para los errores del día a día (un despliegue o una migración que sale mal) está Time Travel de
D1, que regresa la base a cualquier minuto de los últimos 30 días (7 en el plan gratuito). Sigue
siendo la primera red. También regresa las cuentas: las contraseñas, la verificación en dos pasos,
las sesiones y las apps conectadas vuelven a ese minuto, así que después revisa las cuentas dadas de
baja o restablecidas desde entonces. El respaldo cubre lo que Time Travel no cubre: que se pierda la cuenta de
Cloudflare, que se borre la base completa o que haya que mudarse a otra plataforma.

### Bajar el respaldo

En **Administración > Respaldo** (`https://kairos.example.com/administracion#respaldo`, solo el
rol admin) se escribe otra vez la contraseña y, si la cuenta tiene la verificación en dos pasos
activa, el código. El archivo se llama
`kairos-respaldo-AAAA-MM-DD.sql`, con el día de la oficina, y trae:

- la estructura de todas las tablas, índices, vistas y disparadores;
- las filas de todas las tablas, con `d1_migrations` y los contadores de `sqlite_sequence`;
- los datos de acceso tal como están en la base: los hashes de las contraseñas y de los códigos
  de recuperación, los secretos TOTP cifrados y las suscripciones push.

No trae las filas de `sesiones`, `solicitudes_mcp`, `limites_mcp`, `avisos_enviados` ni
`estado_avisos`, que caducan solas: sus tablas llegan vacías. Tampoco trae el KV del servidor MCP.

Cada descarga queda en la bitácora con su tamaño y su número de filas. Si pasan 30 días sin que
nadie baje uno, la administración ve un recordatorio en Hoy.

Guarda el archivo como guardarías una contraseña, fuera de Cloudflare, y no lo subas a ningún
repositorio.

### Restaurar en una D1 nueva

La base debe ser nueva y estar vacía. **No apliques las migraciones antes**: el archivo trae la
estructura y la tabla `d1_migrations`.

1. Crea la base:

   ```sh
   npx wrangler d1 create kairos
   ```

2. Pon el `database_id` que te da en `wrangler.produccion.toml` y en
   `mcp/wrangler.produccion.toml` (el servidor MCP usa la misma base). wrangler busca la base
   por su nombre en esa configuración, así que este paso va antes de cargar el archivo.
3. Crea un KV nuevo para el servidor MCP y pon su `id` en el enlace `OAUTH_KV` de
   `mcp/wrangler.produccion.toml`. El anterior conserva los permisos de las apps de IA que se
   autorizaron antes:

   ```sh
   npx wrangler kv namespace create OAUTH_KV_NUEVO
   ```

4. Carga el respaldo:

   ```sh
   npx wrangler d1 execute kairos --remote -c wrangler.produccion.toml --file kairos-respaldo-AAAA-MM-DD.sql
   ```

5. Después, `npm run migrar:remoto` solo aplica las migraciones que sean más nuevas que el
   respaldo.
6. Despliega los dos Workers (`npm run desplegar` y `npm run desplegar:mcp`): hasta entonces
   siguen con la base y el KV de antes.
7. Repite en **Administración** lo que cambió después del respaldo: las cuentas dadas de baja
   vuelven activas, y los roles y equipos, como estaban ese día.

### Abrirlo en SQLite

```sh
sqlite3 kairos.db < kairos-respaldo-AAAA-MM-DD.sql
```

Al cargarlo con la línea de comandos de `sqlite3`, los saltos `\r\n` dentro de los textos pueden
quedar como `\n`.

### Los secretos

El respaldo no lleva los secretos del Worker. Guárdalos fuera de Cloudflare:

- `CLAVE_TOTP` es indispensable: sin ella los secretos TOTP del respaldo no se pueden descifrar
  y nadie con la verificación en dos pasos activa podría entrar.
- También conviene guardar `VAPID_PRIVADA` (sin ella las suscripciones push dejan de servir y
  cada quien tiene que activarlas otra vez) y `RESEND_API_KEY`.

Con la base restaurada y los mismos secretos, cada persona entra con su misma contraseña. Las
sesiones no viajan, así que todos vuelven a iniciar sesión, y cada quien vuelve a conectar su IA
en Mi cuenta.

## Documentación

- [PRODUCT.md](PRODUCT.md): para quién es y qué principios sigue.
- [DESIGN.md](DESIGN.md): el sistema de diseño, «la charola de kárdex».
- [docs/mcp/LEEME.md](docs/mcp/LEEME.md): cómo conectar una IA.
- [SECURITY.md](SECURITY.md): cómo reportar una vulnerabilidad.
- [docs/superpowers/specs/](docs/superpowers/specs): las especificaciones de cada fase.
- [docs/notas-rust/](docs/notas-rust): conceptos de Rust que introdujo cada tarea del proyecto.
- [docs/marca/](docs/marca): el logotipo y sus versiones.

## Licencia

[MIT](LICENSE).
