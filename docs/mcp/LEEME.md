# Conectar tu IA a Kairos (MCP)

Kairos tiene un servidor MCP remoto: tu IA puede leer y, si tú lo permites, escribir tus pendientes
con tu cuenta de Kairos, sin que le des tu contraseña.

- **Dirección del servidor:** la de tu instalación, que Kairos muestra en **Mi cuenta > Apps
  conectadas > Conectar una IA**. En esta guía se usa `https://mcp.example.com/mcp` como ejemplo.
- **Cómo se autoriza:** OAuth 2.1 con PKCE. Aceptas en Kairos con tu sesión y tu código de
  verificación (TOTP).
- **Protocolo:** MCP, Streamable HTTP. Se habla la revisión `2026-07-28` y también se atiende a los
  clientes de 2025.

Dentro de Kairos, cada usuario tiene esta misma guía resumida en **Mi cuenta > Apps conectadas >
Conectar una IA**: la dirección del servidor con el botón **Copiar dirección** y los pasos plegados
para Claude y para otros clientes (desde la 1.8.1).

## Qué puede hacer la IA

Doce herramientas. Solo `eliminar_subtarea` quita algo (una subtarea); no se puede borrar una actividad:

| Herramienta | Permiso | Qué hace |
|---|---|---|
| `pendientes_de_hoy` | leer | Lo de hoy, incluidas las recurrentes |
| `pendientes_atrasados` | leer | Las atrasadas de Hoy (últimos 90 días, series con arrastre) |
| `buscar_pendientes` | leer | Búsqueda por texto, periodo, categoría y estado |
| `detalle_pendiente` | leer | Notas, subtareas (con su `subtarea_id`, y si están hechas ese día) e historial de una actividad |
| `crear_pendiente` | escribir | Crea una actividad **personal**, con subtareas si se indican |
| `editar_pendiente` | escribir | Edita una actividad **personal** |
| `completar_pendiente` | escribir | Completa la ocurrencia de una fecha |
| `reabrir_pendiente` | escribir | Deshace ese completar |
| `agregar_subtareas` | escribir | Agrega subtareas (máximo 20) a una actividad **personal** |
| `editar_subtarea` | escribir | Renombra una subtarea (**personal**) y/o la marca o desmarca en una fecha |
| `eliminar_subtarea` | escribir | Quita una subtarea (**personal**) y sus marcas |
| `reordenar_subtareas` | escribir | Cambia el orden de las subtareas (**personal**) |

Alcance, igual para todos los roles (también jefes y administradores):

- **Leer:** lo que tú ves en Hoy y en tu búsqueda, incluido lo del equipo que tienes a cargo.
- **Completar y reabrir**, y marcar subtareas en una fecha: lo que tienes a cargo.
- **Crear y editar** (también agregar, renombrar, quitar y reordenar subtareas): solo actividades personales (tuyas, solo contigo como responsable, sin
  «para el equipo»).
- Editar nunca corta una serie con historial: la hora y la fecha de fin de una actividad con
  historial se cambian desde Kairos. La regla de recurrencia tampoco se edita por la IA.
- Las fechas se interpretan siempre en la zona `America/Hermosillo`.
- **Ausencias:** una fecha que cubres como suplente de alguien ausente sale en tus lecturas como
  cualquier pendiente tuyo, con el campo `cubre_a` y el nombre de esa persona (por ejemplo
  `"cubre_a": "Laura Méndez"`); también en el detalle, en la ocurrencia y en las entradas del
  historial que cubrió una suplente. Sin suplencia, `cubre_a` no aparece. La IA puede completar
  y reabrir esas fechas como las demás, pero no pide, aprueba ni cambia ausencias: eso se hace
  en Kairos.
- **`cubre_a` en lo del equipo:** `cubre_a` siempre trae el nombre de la persona ausente, no el
  de quien cubre. Si eres jefe o administrador y ves una fecha de alguien de tu equipo con
  `"cubre_a": "Laura Méndez"`, quiere decir que Laura está ausente y una suplente cubre esa
  fecha; por lo general es otra persona del equipo, no tú. El MCP no dice quién es la suplente:
  eso se ve en Kairos. Como cualquier fecha de tu gente, la IA no la puede completar por ti; solo
  si tú eres la suplente, la fecha sale también en tus pendientes de hoy y la puedes completar.

Los permisos son `pendientes:leer` y `pendientes:escribir`. Al aceptar puedes marcar **Solo
lectura** para negar la escritura.

## Conectar Claude

Los nombres de menú son los de la ayuda de Claude consultada el 2026-12-13 («Get started with custom
connectors using remote MCP»). Claude cambia su interfaz seguido: si algo no coincide, busca
«conectores personalizados» en su ayuda.

**Cuenta Pro o Max** (también Free, con un solo conector personalizado):

1. Abre **Customize > Connectors**.
2. Pulsa **+ Add** y luego **Add custom connector**.
3. Pega `https://mcp.example.com/mcp` (en Kairos, **Copiar dirección** la copia) y pulsa
   **Continue**.
4. En **Sign-in method** elige **OAuth**. Para el cliente OAuth, **Claude's OAuth client (CIMD)** o
   **Automatic registration (DCR)**; Kairos acepta las dos.
5. Pulsa **Add** y luego **Connect**. Se abre el navegador: inicia sesión en Kairos si te lo pide.
6. En la pantalla de Kairos revisa el nombre de la app, la dirección de redirección y los permisos.
   Marca **Solo lectura** si no quieres que escriba. Escribe tu código de verificación y pulsa
   **Aceptar**.
7. En un chat, pulsa **+** abajo a la izquierda, luego **Connectors**, y activa Kairos.

**Team y Enterprise:** un propietario lo agrega en **Organization settings > Connectors > Add >
Custom > Web** con la misma dirección; después cada persona entra a **Customize > Connectors** y
pulsa **Connect** en el conector.

## Conectar otro cliente MCP

Cualquier cliente MCP con OAuth sirve (ChatGPT, Copilot, Cursor, etc.). Los nombres de menú cambian
entre clientes y no los verificamos aquí; busca «servidor MCP remoto» o «conector personalizado».

1. Agrega un servidor remoto de tipo **Streamable HTTP** con la dirección
   `https://mcp.example.com/mcp`.
2. Elige autenticación **OAuth**. Si te pide un cliente propio, no hace falta: Kairos anuncia sus
   metadatos en `https://mcp.example.com/.well-known/oauth-protected-resource/mcp`, acepta Client ID
   Metadata Documents y registro dinámico (`/registro`).
3. El cliente abre el navegador en Kairos: inicia sesión, revisa la pantalla y pulsa **Aceptar** con
   tu código de verificación.
4. Si el cliente pide el alcance, son `pendientes:leer` y `pendientes:escribir`.

Un cliente que no sepa OAuth no puede usarse: no hay llaves de API.

## La pantalla de consentimiento

Está en `https://kairos.example.com/conectar`, detrás de Cloudflare Access, y siempre pide tu
código de verificación al aceptar. **Mira la dirección de redirección completa**: debe ser la de la
app que crees estar autorizando. Si no la reconoces, pulsa **Rechazar**. La solicitud vence a los 10
minutos.

## Ver y revocar apps

En Kairos: **Mi cuenta > Apps conectadas**. Ahí ves cada app, sus permisos, cuándo la autorizaste y
su último uso. **Revocar** corta el acceso al instante. Al pie de la misma sección está **Conectar una
IA**, con la dirección y los pasos para conectar otra.

- Cerrar sesión en todos los dispositivos **no** revoca las apps: se revocan aquí.
- Si se desactiva una cuenta, sus conexiones dejan de funcionar.
- Si tu cuenta tiene pendiente configurar la verificación en dos pasos (o cambiar la contraseña),
  el MCP responde 401 (la app dice que no está autorizada) hasta que lo termines en Kairos.
- Si la misma app vuelve a pedir autorización, la conexión anterior se revoca y queda la nueva.

## Límites de uso

| Límite | Lectura | Escritura |
|---|---|---|
| Por app y minuto | 60 | 20 |
| Por usuario y minuto | 120 | 30 |
| Por app y día (UTC) | 2 000 | 300 |
| Por usuario y día (UTC) | 4 000 | 600 |

Al pasarlos, el servidor responde 429 con `Retry-After` y «Llegaste al límite de uso; intenta de
nuevo en N segundos».

## Qué se registra

Cada llamada a una herramienta queda en `accesos_mcp` (herramienta, instante, id de la actividad y
fecha afectadas, resultado), **sin títulos, notas ni comentarios**. Las escrituras quedan además en
la bitácora con `"via": "mcp"`; autorizar y revocar, como «Conexiones de IA».

## Riesgos que debes conocer

- **La IA puede escribir** (crear, editar, completar, reabrir) dentro de su alcance. Si no lo quieres,
  acepta con **Solo lectura**. Con escritura también puede **quitar subtareas** de tus actividades
  personales (y sus marcas de hecha; no se deshace). No puede borrar actividades.
- **Inyección de instrucciones:** el texto de tus pendientes (títulos, notas, comentarios) se le
  entrega a la IA. Si alguien te asigna o comparte un pendiente con texto hostil, podría intentar
  darle órdenes a tu IA. Con permiso de escritura el daño posible son cambios en tus pendientes
  personales y completar lo que tienes a cargo; revisa lo que hace tu IA.
- El diseño completo, con sus restricciones y decisiones, está en
  `docs/superpowers/specs/2026-12-13-mcp-remoto-design.md`.

El despliegue en producción está en la sección «Despliegue» del `README.md`.
