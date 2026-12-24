<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/negativo.svg">
    <img src="docs/marca/horizontal.svg" alt="Kairos" width="260">
  </picture>
</p>

# Kairos

Gestor de pendientes diarios y recurrentes para un equipo de oficina pequeño. Cada persona
abre la vista **Hoy**, ve qué trae atrasado y qué le toca, y marca lo terminado con un toque.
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
- **Avisos** por correo (resumen del día, asignaciones, recordatorio previo, resumen semanal
  para jefes) y por notificaciones push del navegador.
- **Conexión con una IA por MCP.** Un servidor MCP remoto con OAuth 2.1 deja que Claude u
  otro cliente lea y, si lo permites, escriba tus pendientes. Ver [docs/mcp/LEEME.md](docs/mcp/LEEME.md).
- **PWA instalable**, con tema claro y oscuro. Necesita conexión: no funciona sin internet.

### Acceso y seguridad

- Cloudflare Access delante de la aplicación, y dentro de ella correo, contraseña
  (Argon2id) y verificación en dos pasos (TOTP) con códigos de recuperación.
- Bloqueo temporal tras varios intentos fallidos y navegadores de confianza.
- El secreto TOTP se guarda cifrado con AES-256 en la base de datos.
- Política de seguridad de contenido estricta; las fuentes se sirven desde el dominio propio.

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

Requisitos: Node.js, Rust con el destino `wasm32-unknown-unknown` y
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

Los tres usan los archivos de producción con `-c`. Un `npx wrangler deploy` a secas tomaría la
plantilla: no lo uses para desplegar.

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
