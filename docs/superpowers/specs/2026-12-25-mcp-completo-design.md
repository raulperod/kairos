# Completar el MCP: posponer, omitir, comentar y cumplimiento del equipo

## Para qué

Que se pueda operar Kairos desde una IA conectada por MCP sin abrir la app, y que un jefe de
equipo le pueda preguntar cómo va su equipo. Hoy el MCP solo crea, edita, completa y reabre, y
maneja subtareas. Para posponer, omitir con motivo o comentar hay que ir a la app, y un jefe no
tiene por el MCP ninguna vista de su equipo.

## Metas

- Tres herramientas de escritura: `posponer_pendiente`, `omitir_pendiente` y
  `comentar_pendiente`, con las mismas reglas y permisos que la app.
- Una herramienta de lectura, `cumplimiento_del_equipo`, para jefes y administración, que dé
  **solo cifras**.
- Que la IA vea lo necesario para no pisar lo que no conoce: el motivo de lo pospuesto u omitido,
  la fecha a la que se pospuso y el comentario.

## Fuera de alcance

- Que la IA vea títulos, comentarios o motivos de pendientes de otras personas. La regla del MCP
  ("la IA solo ve lo que la persona tiene a cargo") se mantiene. La única excepción es la de
  cumplimiento, y queda limitada a cifras.
- Cambiar la hora de un pendiente al posponerlo: la app tampoco lo hace.
- Borrar un comentario desde la IA.
- Una vista de "todos los equipos" para la administración.

## Enfoques considerados

1. **Las tres acciones por la ruta que ya usan la web y `completar_pendiente`**
   (`PUT /api/series/:id/ocurrencias/:fecha`). Es el único razonable: el motor, los permisos, la
   versión y la bitácora son los mismos. Hoy el MCP rechaza esas acciones a propósito
   (`accion_admitida`), y basta con permitirlas según la herramienta.
2. **Cumplimiento.**
   - **A (elegido):** una ruta nueva solo para el MCP, `GET /api/mcp/cumplimiento`, que reutiliza
     el cálculo de Seguimiento y arma la respuesta con un tipo propio que solo tiene cifras.
     Garantiza "solo cifras" en el código, aunque Seguimiento crezca.
   - **B:** abrirle al MCP `GET /api/estadisticas` con una excepción para jefes y recortar en el
     MCP. Es menos código, pero la API entregaría de más (las rachas traen títulos), y un campo
     nuevo de Seguimiento llegaría a la IA sin que nadie lo note.

## Diseño

### Herramientas de escritura

Piden el permiso `pendientes:escribir`. Una conexión de solo lectura no las ve ni las puede
llamar. Todas identifican la fecha por `actividad_id` y `fecha`, la fecha **original** de la
ocurrencia (también después de posponerla), como `completar_pendiente`. La versión la pone la
API. Si otra persona cambió la fecha al mismo tiempo, la respuesta es 409.

| Herramienta | Entrada | Reglas |
|---|---|---|
| `posponer_pendiente` | `actividad_id`, `fecha`, `fecha_nueva`, `motivo` | `fecha_nueva` de hoy a +366 días, distinta de la fecha vigente. Motivo obligatorio, 1 a 500 caracteres. No se pospone algo completado u omitido. Para volver a la fecha original se usa `reabrir_pendiente`. |
| `omitir_pendiente` | `actividad_id`, `fecha`, `motivo` | Motivo obligatorio, 1 a 500 caracteres. No se omite algo completado ni algo ya omitido. |
| `comentar_pendiente` | `actividad_id`, `fecha`, `comentario` | De 1 a 1000 caracteres, igual que la app. **Reemplaza** el comentario anterior, en cualquier estado. La respuesta trae `comentario_anterior` (o `null`). La IA no puede borrar: un texto vacío se rechaza. |

- **Permisos:** los de la app más el límite que ya tiene el MCP. Solo se actúa sobre lo que la
  persona tiene a cargo o sobre una fecha que cubre como suplente; si no, es 404 "Esa actividad
  no existe".
- **Series de equipo:** posponer u omitir aplica para todo el equipo, como en la app. La
  descripción de las herramientas lo advierte.
- **Descripción de `comentar_pendiente`:** le pide a la IA leer antes el pendiente con
  `detalle_pendiente`, porque el comentario se reemplaza.
- **Bitácora:** queda con `via: "mcp"` y la conexión, sin el texto del motivo ni del
  comentario, como las demás acciones del MCP.
- **`completar_pendiente` con comentario:** también reemplaza el que haya, así que su respuesta
  trae `comentario_anterior` y su descripción pide leerlo antes con `detalle_pendiente`. Un
  `comentario` vacío o de puros espacios se ignora (las IA suelen mandar `""` en un campo
  opcional): el MCP no lo manda y la API, en cualquier acción por el MCP, lo quita del cuerpo, para
  que nunca borre.
- **Validación en el MCP:** los mismos límites que la API (500 y 1000), para que la IA reciba el
  error antes de llamar.

### Lo que la IA ve de más

- En los pendientes de las listas (`pendientes_de_hoy`, `pendientes_atrasados`,
  `buscar_pendientes`): `pospuesta_a` cuando la fecha vigente difiere de la original, `motivo`
  cuando está pospuesta u omitida, y `tiene_comentario`.
- En `detalle_pendiente`: el `comentario` y el `motivo` de la ocurrencia que muestra.

Todo es de pendientes que la persona ya puede ver por el MCP; no cambia el alcance.

### `cumplimiento_del_equipo`

Es de lectura: pide `pendientes:leer`. Entrada: `desde?`, `hasta?` (AAAA-MM-DD) y `equipo?`
(nombre o id).

- **Periodo:** por omisión, del lunes de esta semana a hoy, en días locales de
  America/Hermosillo. A lo más 366 días, como Seguimiento. Si `desde` es posterior a `hasta`, o
  el periodo es más largo, la respuesta es 422.
- **Quién la usa:**
  - **Jefe de equipo:** su equipo. Si pide otro, recibe "Ese equipo no existe", el mismo mensaje
    que para uno inexistente.
  - **Administración:** elige el equipo por nombre (sin distinguir mayúsculas) o por id. Sin
    equipo, recibe la lista de equipos (`id`, `nombre`) para escoger, sin cifras.
  - **Primero el id:** si `equipo` es un número y hay un equipo con ese id, es ese; si no, se busca
    por nombre. El nombre no es único: si lo tienen varios, la administración recibe la lista solo
    de esos. Al jefe solo le vale si lo pedido incluye su equipo.
  - La ruta admite `equipo` en la consulta, pero la guardia del MCP sigue rechazando otro
    `usuario` (404), como en las demás rutas.
  - **Miembro:** 403 "Solo jefes de equipo y la administración pueden ver el cumplimiento de un
    equipo."
- **Respuesta** (tipo propio, solo cifras):
  - `equipo` (`id`, `nombre`), `desde`, `hasta`;
  - `total`: `esperadas`, `completadas`, `a_tiempo`, `tarde`, `omitidas`, `sin_resolver`,
    `porcentaje` (0 a 1, o `null` sin esperadas);
  - `por_persona[]`: `nombre` y el mismo resumen, más `como_suplente` (resumen o `null`);
  - `por_semana[]`: el lunes de la semana y su resumen.
- **No trae** títulos de actividades, rachas, categorías, comentarios ni motivos. Las cifras son
  las de Seguimiento para el mismo equipo y periodo: una fecha cubierta cuenta para la suplente,
  no para la titular.
- **Ruta:** `GET /api/mcp/cumplimiento?desde&hasta&equipo`, solo con las cabeceras internas del
  MCP; desde la web es 404. Queda en el registro de accesos de la conexión, como las demás
  lecturas, y no en la bitácora.

### Cambios en las piezas que ya existen

- **API:**
  - la lista cerrada de herramientas (`HERRAMIENTAS`), que pasa de 12 a 16;
  - `accion_admitida`, para que cada herramienta permita solo su acción;
  - `permiso_de`, para la ruta nueva.
- **MCP:** las cuatro definiciones, los esquemas compartidos y el compactado de pendientes con los
  campos nuevos.
- **Web:** el texto de la pantalla de autorización para el permiso de escritura dice "completar,
  reabrir, posponer, omitir y comentar", y el de lectura avisa que incluye las cifras de
  cumplimiento del equipo para jefes y la administración. Las conexiones que ya tienen ese permiso reciben las
  acciones nuevas sin volver a autorizar.
- **Documentación:** `docs/mcp/LEEME.md`, con la tabla de herramientas, los permisos, la
  excepción del cumplimiento y sus riesgos.

### Riesgos

- **Texto de otras personas que la IA lee:** comentarios y motivos de pendientes propios o de
  equipo. Ya pasaba con títulos y descripciones; se documenta en los riesgos del MCP.
- **El cumplimiento expone nombres y cifras del equipo a la IA del jefe.** Es lo mismo que ve en
  Seguimiento, y Raul lo aceptó para cifras.
- **Una acción equivocada de la IA en una serie de equipo afecta a todos.** Se puede deshacer con
  `reabrir_pendiente` y queda en la bitácora como "vía MCP".

## Pruebas

- **Rust:**
  - la lista de 16 herramientas;
  - qué acción admite cada una;
  - `permiso_de` con la ruta nueva;
  - el periodo por omisión cerca de la medianoche de Hermosillo;
  - el armado de la respuesta de cumplimiento sin campos de texto.
- **MCP:**
  - esquemas y límites;
  - la descripción de comentar;
  - que una conexión de solo lectura no vea las de escritura;
  - el compactado con `pospuesta_a`, `motivo` y `tiene_comentario`.
- **API** (`pruebas-api/mcp-*.test.ts`):
  - las tres acciones con 200, y la bitácora con `via: "mcp"` sin el texto;
  - algo ajeno da 404 y una conexión de solo lectura da 403;
  - posponer fuera de rango y omitir algo completado dan 422;
  - comentar devuelve `comentario_anterior`, y el texto vacío da 422;
  - un jefe ve su equipo, y otro equipo da "Ese equipo no existe";
  - la administración elige el equipo por nombre y, sin equipo, recibe la lista;
  - un miembro da 403;
  - la respuesta no contiene ningún título de actividad del equipo.
- **e2e:** el recorrido del MCP pospone y comenta una vez.

## Despliegue

Sin migración. Primero `npm run desplegar` y luego `npm run desplegar:mcp`. Después hay que
reconectar el conector en Claude para que aparezcan las cuatro herramientas.
