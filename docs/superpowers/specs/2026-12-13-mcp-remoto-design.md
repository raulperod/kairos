# Servidor MCP remoto de Kairos: diseño

Fecha: 2026-12-13. Estado: borrador para la aprobación de Raul (Fase 2).

## Intención

Que cada usuario de Kairos conecte Kairos como **conector propio** en su IA (Claude, ChatGPT,
Copilot, Cursor u otro cliente MCP con OAuth), y que esa IA **lea y escriba sus pendientes** con
la cuenta y la verificación en dos pasos que ya tiene en Kairos. Todo el código, los comentarios y
los nombres de las herramientas van en español.

En Kairos, un «pendiente» es una **actividad** (una serie con su regla de recurrencia) y sus
**ocurrencias** por fecha.

## Metas

- Un endpoint MCP remoto (Streamable HTTP) que funcione con cualquier cliente MCP estándar.
- OAuth 2.1 propio con PKCE, registro dinámico de clientes y Client ID Metadata Documents.
- Permisos separados `pendientes:leer` y `pendientes:escribir`. El usuario puede conceder solo lectura.
- Una vista «Apps conectadas» en Mi cuenta para ver cada app y **revocarla con efecto inmediato**.
- Límites de uso por usuario y por app, más estrictos para escritura.
- Registro de cada uso del MCP **sin guardar el contenido** de los pendientes.

## No metas

- Borrar actividades u ocurrencias por el MCP. **No existe ninguna herramienta que borre.**
- Vistas del equipo para jefes o administradores: el MCP solo trabaja con lo del usuario.
- Gestionar cuentas, equipos, categorías o la bitácora por el MCP.
- Cambiar la regla de recurrencia de una actividad existente (ver «Decisiones del constructor»).

## Antimetas (fracaso aunque funcione)

- Que el MCP abra una puerta que salte la contraseña y el TOTP de Kairos.
- Que un token lea o toque datos de otro usuario.
- Que revocar una app no la corte en ese momento.
- Que las reglas de recurrencia y permisos se dupliquen en otro lenguaje y se desincronicen.
- Que el MCP rompa algo de lo que hoy funciona en Kairos.

## Restricciones

- Kairos es un Worker en **Rust** (`worker` crate) con D1 y la web en React, en
  `kairos.example.com`, detrás de **Cloudflare Access** (política «Equipo Kairos», PIN por correo).
- La API exige el JWT de Access en todo `/api/*` salvo `/api/salud`, más la sesión propia
  (`__Host-sesion`, `SameSite=Strict`) con contraseña y TOTP obligatorio (`api/src/rutas/mod.rs`,
  `api/src/rutas/guardia.rs`).
- Los clientes MCP llaman desde **sus servidores**: no pasan Access. El MCP vive fuera de Access.
- `workers-oauth-provider` existe solo en **TypeScript**; no hay versión en Rust.
- Especificación MCP vigente: **2026-07-28** (sin sesiones ni saludo inicial, `server/discover`,
  cabeceras `Mcp-Method` y `Mcp-Name`, registro dinámico marcado como obsoleto a favor de los
  Client ID Metadata Documents, enlace de audiencia RFC 8707 obligatorio).
- El limitador de Workers solo acepta periodos de 10 o 60 s y es aproximado por ubicación.
- Plan gratuito de Cloudflare. **Bot Fight Mode se apaga** en la zona (decisión de Raul), porque
  bloquearía las llamadas de los servidores de las IA.
- En la oficina GitHub está bloqueado: las dependencias se instalan desde npm.

## Enfoques considerados

| Enfoque | Ventaja | Costo | Decisión |
|---|---|---|---|
| **A. Worker TypeScript `kairos-mcp` (OAuth + MCP) que llama al Worker Rust por Service Binding** | OAuth probado (`workers-oauth-provider`); las reglas de negocio siguen en un solo lugar (Rust) | Un segundo Worker, un KV y un secreto compartido | **Elegido** por Raul |
| B. Todo en el Worker Rust | Un solo Worker | Escribir un servidor OAuth a mano: lo más riesgoso | Descartado |
| C. Worker TypeScript que lee D1 directamente | Sin ida y vuelta entre Workers | Duplica recurrencia y permisos en TypeScript | Descartado |

## Alcance de los datos (decidido por Raul: opción A)

- **Leer:** lo que el usuario ya ve en su pantalla Hoy y en su búsqueda personal, incluidas las
  actividades del equipo que tiene a cargo.
- **Completar y reabrir:** las ocurrencias de las que el usuario es responsable, también las del
  equipo (la misma regla `ResolverOcurrencia` de `api/src/permisos/mod.rs`).
- **Crear y editar:** solo actividades **personales**: creadas por el usuario, con el usuario
  como **único** responsable y sin `para_equipo`. Es más estricto que `EditarSerie`.
- Para jefes y administradores es igual: solo lo suyo, sin vistas de equipo.

## Arquitectura

```
IA (servidor del cliente MCP)
   │  HTTPS, Bearer token
   ▼
mcp.example.com  ── Worker TypeScript «kairos-mcp» (fuera de Access)
   │  · OAuth: metadatos, registro, /autorizar, /token  (workers-oauth-provider, KV «OAUTH_KV»)
   │  · /mcp: Streamable HTTP sin estado (createMcpHandler, SDK compatible con 2026-07-28)
   │  · límite por minuto (binding de Rate Limiting)
   │
   │  Service Binding «KAIROS» + secreto «MCP_INTERNO»
   ▼
Worker Rust «kairos» ── rutas internas /interno/mcp/*  ── D1 «kairos»
   (reutiliza hoy, búsqueda, detalle, crear, editar y resolver; permisos; bitácora)

Navegador del usuario (solo durante la autorización)
   mcp.example.com/autorizar → kairos.example.com/conectar (detrás de Access)
   → consentimiento → mcp.example.com/autorizar/fin
```

### Worker `kairos-mcp` (TypeScript, carpeta nueva `mcp/`)

- Dominio propio `mcp.example.com`. **No** lo cubre ninguna aplicación de Access.
- `workers-oauth-provider`:
  - registro dinámico activado (`clientRegistrationEndpoint`) y Client ID Metadata Documents
    activados (`clientIdMetadataDocumentEnabled`, con la bandera de compatibilidad
    `global_fetch_strictly_public`);
  - `scopesSupported`: `pendientes:leer`, `pendientes:escribir`;
  - `resources`: `https://mcp.example.com/mcp` (audiencia de los tokens; se rechaza otra);
  - PKCE obligatorio con S256; tokens de acceso de **1 h**; refresh de **30 días** con rotación.
- `/.well-known/oauth-protected-resource` y `WWW-Authenticate: Bearer resource_metadata=...` en
  todo 401 de `/mcp`.
- `/mcp`: `createMcpHandler` envuelto en el validador de tokens del proveedor. Cada herramienta
  lee de los `props` del token: `usuario_id`, `conexion_id` y `scopes`.
- Nada de lógica de negocio aquí: cada herramienta valida su scope y la forma de la entrada, y
  llama a la ruta interna de Rust correspondiente.

### Rutas internas en el Worker Rust

- Prefijo `/interno/mcp/`. La guardia (en `api/src/rutas/mod.rs`) las atiende **solo** si traen
  el secreto `MCP_INTERNO` correcto (comparación en tiempo constante). Si no, 404, antes de
  cualquier otra guardia. No pasan por la guardia de Access ni de sesión: su identidad viene de
  la conexión.
- En cada llamada, en este orden y fallando cerrado:
  1. la **conexión** existe en D1, pertenece a `usuario_id`, no está revocada y concede el scope
     de la herramienta;
  2. el **usuario** está activo y no está en modo restringido (debe cambiar contraseña o
     configurar TOTP);
  3. el **límite diario** no se superó (contadores en D1);
  4. se ejecuta la operación con el usuario como actor, con las reglas de alcance de arriba;
  5. se anota el acceso en `accesos_mcp` y se actualiza el último uso (como mucho una vez por
     minuto).
- Las escrituras dejan además su entrada normal en la bitácora (`serie.crear`, `serie.editar`,
  `ocurrencia.completar`, `ocurrencia.reabrir`) con `"via": "mcp"` y `conexion_id` en el detalle.

### Datos nuevos (migración `0008`)

- `solicitudes_mcp`: solicitud de autorización pendiente. Columnas: id aleatorio, `cliente_id`,
  nombre del cliente, URL de redirección, scopes pedidos, creada, expira (10 min), estado,
  `usuario_id` y scopes concedidos (al aprobar), hash del ticket, usada.
- `conexiones_mcp`: una por app autorizada por un usuario. Columnas: id, `usuario_id`,
  `cliente_id`, nombre, URL de redirección, scopes concedidos, `grant_id` del proveedor,
  autorizada_en, ultimo_uso_en, revocada_en.
- `accesos_mcp`: usuario, conexión, herramienta, instante, id de la actividad y fecha de la
  ocurrencia afectadas, resultado. **Sin** títulos, notas ni comentarios.
- `limites_mcp`: contadores diarios por (usuario, conexión, tipo lectura/escritura, día UTC).

## Flujo de autorización

1. La IA manda al navegador a `mcp.example.com/autorizar?...`. `kairos-mcp` valida cliente,
   redirección, PKCE y `resource` (`parseAuthRequest`), guarda la solicitud en `solicitudes_mcp`
   y redirige a `kairos.example.com/conectar?solicitud=<id>`.
2. `/conectar` es una pantalla de la web de Kairos, **detrás de Access**. Si no hay sesión,
   muestra el inicio de sesión normal (contraseña y código). La cookie `SameSite=Strict` no viaja
   en la redirección, pero sí en las peticiones de la propia web.
3. **Pantalla de consentimiento:** nombre de la app, su URL de redirección y los permisos pedidos,
   con la casilla «Solo lectura» para negar la escritura. Botones **Aceptar** y **Rechazar**.
   **Aceptar pide el código TOTP actual** (ver «Decisiones del constructor»).
4. Al aceptar, Rust marca la solicitud como aprobada, crea la fila de `conexiones_mcp`, genera un
   ticket de un solo uso (se guarda solo su hash) y la web redirige a
   `mcp.example.com/autorizar/fin?solicitud=<id>&ticket=<t>`.
5. `kairos-mcp` verifica el ticket (no usado, no vencido, de esa solicitud; se marca usado en una
   sola sentencia), llama a `completeAuthorization` con `userId`, los scopes **concedidos** y los
   `props`, guarda el `grant_id` en la conexión y redirige a la IA.
6. **Rechazar** marca la solicitud y redirige a la IA con `error=access_denied`.

Una solicitud vencida, usada o ajena responde con una página de error y no redirige a ningún lado.

## Herramientas

| Herramienta | Scope | Anotaciones | Qué hace (en términos de Kairos) |
|---|---|---|---|
| `pendientes_de_hoy` | leer | `readOnlyHint: true` | Las ocurrencias del día del usuario (`del_dia` de Hoy), incluidas las recurrentes |
| `pendientes_atrasados` | leer | `readOnlyHint: true` | Las atrasadas de Hoy (`atrasadas`: series con arrastre, últimos 90 días) |
| `buscar_pendientes` | leer | `readOnlyHint: true` | Búsqueda con texto libre y filtros opcionales de periodo, categoría y estado |
| `detalle_pendiente` | leer | `readOnlyHint: true` | Notas, subtareas y historial de ocurrencias de una actividad |
| `crear_pendiente` | escribir | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` | Actividad personal: título, fecha, categoría, notas, prioridad, hora y recurrencia opcionales |
| `editar_pendiente` | escribir | `destructiveHint: false`, `idempotentHint: true` | Cambia solo los campos enviados de una actividad personal |
| `completar_pendiente` | escribir | `destructiveHint: false`, `idempotentHint: true` | Completa la ocurrencia de una fecha (en recurrentes, solo esa), con comentario opcional |
| `reabrir_pendiente` | escribir | `destructiveHint: false`, `idempotentHint: true` | Deshace el completar de esa fecha |

Todas llevan `openWorldHint: false`.

**Entradas:** se identifican por `actividad_id` y, en las ocurrencias, `fecha` (`AAAA-MM-DD`).
La validación de forma (tipos, longitudes, fechas) se hace en `kairos-mcp` y se repite en Rust
con las reglas que ya existen (`api/src/actividades/cuerpo.rs`, `api/src/entrada.rs`). Un id que
el usuario no alcanza responde igual que uno que no existe. La versión optimista que pide hoy la
API la resuelve la ruta interna: carga la versión vigente justo antes de escribir.

**Salidas compactas:** solo id, título, fecha, estado, prioridad, hora y categoría. Las notas y
subtareas solo en `detalle_pendiente`. Nunca datos de otras personas más allá del nombre de quien
completó.

**Errores:** mensajes en español que la IA pueda mostrar («No tienes permiso de escritura en esta
conexión», «Esa actividad no existe»).

## Límites de uso

| Límite | Lectura | Escritura | Dónde |
|---|---|---|---|
| Por usuario y app, por minuto | 60 | 20 | binding de Rate Limiting en `kairos-mcp` (aproximado) |
| Por usuario (todas sus apps), por minuto | 120 | 30 | binding de Rate Limiting |
| Por usuario y app, por día (UTC) | 2 000 | 300 | `limites_mcp` en D1 (exacto) |
| Por usuario (todas sus apps), por día (UTC) | 4 000 | 600 | `limites_mcp` en D1 (exacto) |

Al exceder: HTTP **429** con `Retry-After` (segundos hasta liberar el periodo) y un error
JSON-RPC con el mensaje «Llegaste al límite de uso; intenta de nuevo en N segundos».

## Apps conectadas (Mi cuenta)

- Una sección nueva en Mi cuenta con la lista de `conexiones_mcp` vigentes del usuario: nombre de
  la app, permisos («Lectura» o «Lectura y escritura»), fecha de autorización y último uso.
- **Revocar** pide confirmación, marca `revocada_en` (desde ese momento toda llamada falla en el
  paso 1 de la ruta interna) y pide a `kairos-mcp`, por un segundo Service Binding, que borre el
  grant y sus tokens del KV.
- La pantalla se diseña con la skill `impeccable`, como el resto de la interfaz de Kairos.

## Registro

- `accesos_mcp`: cada llamada a herramienta, con su resultado (ok, rechazada, límite).
- Bitácora: `mcp.autorizar` y `mcp.revocar`, en un tipo nuevo «Conexiones de IA», y las
  escrituras con `"via": "mcp"`. Las lecturas no van a la bitácora, para no inundarla; se
  consultan en `accesos_mcp`.

## Pruebas (Fase 3)

- Token ausente, inválido, vencido, de otra audiencia o revocado → 401 con `WWW-Authenticate`.
- Revocación inmediata: la llamada siguiente a revocar ya falla, aunque el KV conserve el token.
- Aislamiento: el token de un usuario no ve ni toca actividades de otro, ni las del equipo que no
  tiene a cargo.
- Un token con solo `pendientes:leer` no puede usar ninguna herramienta de escritura.
- No existe ninguna herramienta ni ruta interna que borre (se comprueba la lista de herramientas
  y las rutas `/interno/mcp/*`).
- Validación de entradas en las cuatro herramientas de escritura.
- Consentimiento: rechazar devuelve `access_denied` y no crea conexión; solicitud vencida o ticket
  reutilizado no autorizan.
- Rutas internas: sin el secreto correcto responden 404.
- Límite: al superarlo, 429 con `Retry-After`.
- Kairos sigue igual: las suites actuales de Rust, web, API y e2e pasan sin cambios.

## Entrega (Fase 4)

- URL del endpoint: `https://mcp.example.com/mcp`.
- Pasos para agregarlo en Claude (conector personalizado) y en otro cliente MCP.
- Configuración en Cloudflare: dominio `mcp.example.com`, KV `OAUTH_KV`, secreto `MCP_INTERNO`
  en ambos Workers, Bot Fight Mode apagado y confirmar que ninguna aplicación de Access cubre
  `mcp.example.com`.
- Lista de riesgos que queden.

## Decisiones del constructor

Las tomó Claude y Raul puede corregirlas:

- **Pedir el TOTP al aceptar** el consentimiento, aunque haya sesión. Conceder escritura a una app
  externa es sensible y cuesta un código.
- **Editar nunca corta una serie.** En Kairos, cambiar la regla, la hora o la fecha de fin de una
  serie con historial la corta en dos (`CAMPOS_CORTE` en `api/src/actividades/edicion.rs`, ruta
  `cortar`). Por el MCP:
  - título, notas, prioridad y categoría se editan siempre (edición de la serie entera);
  - **hora y fecha de fin** solo cuando el cambio se puede hacer en el lugar: actividades únicas,
    o un corte en la propia `fecha_inicio`. En cualquier otro caso, error claro: «Esta actividad
    tiene historial; cambia la hora o la fecha de fin desde Kairos»;
  - la regla de recurrencia no se edita. Para cambiarla, la web.
- Vigencias: acceso 1 h, refresh 30 días con rotación; las solicitudes vencen a los 10 min.
- Si se desactiva una cuenta, sus conexiones dejan de funcionar (paso 2 de la ruta interna). Cerrar sesión en
  todos los dispositivos **no** revoca las apps conectadas: se revocan en su propia sección.
- `pendientes_atrasados` devuelve lo mismo que la sección «Atrasadas» de Hoy, con su ventana de
  90 días y solo las series con arrastre.
- Lecturas en `accesos_mcp` y no en la bitácora.
- **Una app = una conexión por (usuario, `cliente_id`).** Si el mismo cliente vuelve a pedir
  autorización, la conexión anterior se revoca (y su grant se borra del KV) y queda la nueva: «Apps
  conectadas» no se llena de duplicados. Como un cliente con registro dinámico puede volver a
  registrarse con otro `cliente_id`, se agrega un **límite diario por usuario** sobre todas sus
  apps: 4 000 lecturas y 600 escrituras.
- **Categoría por nombre.** `crear_pendiente`, `editar_pendiente` y `buscar_pendientes` reciben el
  **nombre** de la categoría y Rust lo resuelve, sin distinguir mayúsculas ni acentos, entre las
  categorías que el usuario puede usar (`categoria_del_equipo`). Si no existe o hay más de una con
  ese nombre, el error lista los nombres válidos, para que la IA corrija. Así no hace falta una
  herramienta extra y la lista de ocho se mantiene.
- **SDK:** en npm hay `@cloudflare/workers-oauth-provider` 1.4.2 (2026-12-09), `agents` 0.36.0
  (2026-12-10) y `@modelcontextprotocol/sdk` 1.32.2. Al empezar la Fase 3 se comprueba que soporten
  la revisión 2026-07-28 y los Client ID Metadata Documents. Si alguna pieza aún no los soporta,
  se usa la 2025-11-25 con registro dinámico (lo que hoy aceptan Claude y ChatGPT) y se anota como
  pendiente; no se espera.

## Lo que queda al constructor

- La versión exacta del SDK MCP y de `workers-oauth-provider`, siempre que el SDK implemente la
  revisión 2026-07-28 y acepte clientes de la 2025-11-25.
- La forma exacta de los esquemas de entrada y salida de cada herramienta.
- Cómo levantar los dos Workers juntos en las pruebas locales.
