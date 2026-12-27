# Recorrido de punta a punta

Recorridos de Playwright que comparten el mismo servidor y la misma base (una por corrida, un
solo trabajador): `recorrido.spec.ts` (fase 1), `recorrido-fase-2.spec.ts`,
`recorrido-fase-3.spec.ts`, `recorrido-fase-4.spec.ts`, `recorrido-fase-5.spec.ts`,
`responsables.spec.ts`, `ausencias.spec.ts`, `avisos-estado.spec.ts`, `mcp.spec.ts`,
`festivos.spec.ts` y `plazo.spec.ts`. Usan la aplicación como lo harían varias personas, en un
navegador real, contra el Worker real con la interfaz compilada y una base nueva.

## Qué cubre

El Worker arranca con la verificación en dos pasos obligatoria para los tres roles, como en
producción (el arranque fija `TOTP_OBLIGATORIO_ROLES`, así que no depende de `wrangler.toml`).

1. La administradora entra con la contraseña temporal y la cambia; queda en "Mi cuenta" en modo
   restringido (sin navegación; `/` la devuelve a "Mi cuenta").
2. Activa la verificación en dos pasos: lee la clave del cuadro, calcula el código (RFC 6238) y lo
   escribe con su contraseña; ve los 10 códigos de recuperación, pulsa "Ya los guardé" y llega a "Hoy".
3. Cierra sesión y vuelve a entrar con contraseña y un código nuevo.
4. Crea un equipo y una cuenta de miembro (lee la temporal del cuadro modal) y sale.
5. La miembro entra con su temporal, la cambia, activa su verificación en dos pasos, no ve
   "Administración" y `/administracion` la deja en "Hoy".
6. Crea una actividad "Cada día" con hora y duración (vista previa de cinco fechas) y la ve en "Hoy".
7. La marca como terminada (sello con hora) y guarda un comentario de evidencia.
8. Recarga: sigue terminada, con sello y comentario.
9. La desmarca: vuelve a pendiente, también tras recargar.
10. Cierra sesión.
11. La administradora entra con contraseña y código, y la cuenta ya no "Debe cambiar contraseña".

Además falla (también si la prueba ya había fallado antes) si hay un `console.error`, una
excepción de la página, una respuesta 5xx de `/api/*`, un 4xx o 5xx de cualquier otra ruta, un
recurso estático que recibe HTML en lugar de su contenido o una petición sin respuesta. Los 4xx
de `/api/*` son respuestas esperadas de la aplicación y no cuentan.

## Qué NO cubre

Entrar con un código de recuperación, desactivar la verificación (no se puede con el rol obligado), restablecer
accesos de una cuenta, edición y desactivación de cuentas, cambio de nombre de equipos,
actividades atrasadas y su arrastre, series que no sean diarias, el rol de jefe de equipo,
bloqueo por intentos fallidos, la vista de celular y el tema oscuro.

## Recorrido de la fase 2 (`recorrido-fase-2.spec.ts`)

Una jefa de equipo y su miembro. El arranque siembra por SQL el equipo "Equipo Operaciones" y las
dos cuentas (activas, contraseña ya cambiada) y deja activa la verificación en dos pasos de ambas
por la API; las claves llegan a la prueba por `E2E_CUENTAS_FASE2`. Crear equipos y cuentas,
cambiar la contraseña y activar la verificación ya los demuestra el recorrido de la fase 1 por la
interfaz, y repetirlos aquí alargaría la prueba sin probar nada nuevo. Los datos son de prueba y
la base se borra en cada corrida; los dos recorridos usan correos y nombres distintos.

1. La jefa entra con contraseña y código; en Administración ve solo las categorías de su equipo y
   crea "Respaldos" (Ocre).
2. Asigna al miembro "Verificar respaldos" (cada día, 09:30, 45 min, categoría, dos subtareas) y
   una segunda actividad diaria sin subtareas.
3. El miembro entra, ve las dos en Hoy (categoría, "Asignada por"), marca una subtarea y pospone la
   primera a mañana con motivo (sale de Hoy).
4. La ve mañana, pospuesta y con "1 de 2" subtareas, en la vista de Semana.
5. La jefa elige a su miembro en "Viendo": en Hoy y en la lista del día del Mes (mañana) no hay
   ninguna casilla; la pospuesta muestra su motivo y "Solo lectura".
6. Edita "desde una fecha en adelante" (mañana) la hora a 10:30 (pasos "elegir" y "continuar").
7. El miembro ve en el Mes la pospuesta a su hora de siempre y la de mañana a la hora nueva; omite
   esta última con motivo.
8. La jefa programa una pausa, cancela y luego confirma "Quitar pausa", y pausa la segunda
   actividad desde hoy sin fin.
9. Hoy del miembro queda sin ella.
10. La jefa elimina "Verificar respaldos" de mañana en adelante (confirmación con historial).
11. El miembro, en la vista de Día de mañana, conserva la fecha omitida y la pospuesta, y nada más;
    pasado mañana no hay nada.

Mismas vigilancias que el de la fase 1 (consola, excepciones, 5xx de `/api/*`, etc.).

**Defecto conocido (`test.fixme`):** pausar desde un detalle abierto con `?fecha=` de un día que la
pausa vacía deja la pantalla en "No se encontró la actividad" (la API responde 404 a toda la serie
para esa fecha). El paso 8 abre el detalle sin fecha para poder seguir; el `test.fixme` del final
del archivo reproduce el defecto y se activa al corregirlo.

**No cubre:** reanudar, pausas sobre fechas ya resueltas, "Toda la actividad" de la edición,
categorías (editar y eliminar), el administrador, la vista de celular y el tema oscuro.

## Recorrido de la fase 3 (`recorrido-fase-3.spec.ts`)

Una miembro, su jefa y una administradora. El arranque siembra por SQL el "Equipo Soporte" con
jefa y miembro, y una administradora sin equipo, y deja activa la verificación de las tres por la
API; las claves llegan por `E2E_CUENTAS_FASE3`.

1. La miembro crea dos actividades diarias; completa "Revisión de cámaras" con un comentario que
   lleva "%" y omite la otra con motivo.
2. En Historial busca "revision" (sin acento): la encuentra, resaltada con su acento.
3. Busca "%": solo la del comentario; busca "_": "Nada coincide" (no se toman como comodines).
4. Filtra "Omitida": solo la omitida, con su motivo.
5. En Estadísticas: "Cumpliste el 100 %…" y, con "Ver cifras", la tabla por semana (2 esperadas,
   1 omitida, 1 a tiempo).
6. Descarga el Excel (empieza con `PK`) y el PDF (empieza con `%PDF`).
7. Un periodo sin nada (noviembre de 2025): "Sin datos", ni 0 % ni NaN en la charola, y el Excel
   y el PDF se generan igual.
8. La jefa elige "Todo el equipo" y ve a la miembro en "Por persona" (con sus cifras).
9. La administradora abre la bitácora: "completó" y "omitió" de la miembro y el inicio de sesión
   de la jefa con código.
10. A 336 px "Administración" está en la barra; a 320 px sale de ella y se abre desde Cuenta.
    A 320 px, Cuenta, Historial, Estadísticas y Bitácora no tienen desborde horizontal.

Mismas vigilancias que los otros dos. **No cubre:** reportes grandes (el Excel de miles de filas se
midió aparte, fuera del recorrido), el tope de 500 filas, la bitácora paginada, el tema oscuro.

## Recorrido de la fase 4 (`recorrido-fase-4.spec.ts`)

Una miembro, su jefa y una administradora. El arranque siembra por SQL el "Equipo Avisos" con jefa
y miembro, y una administradora sin equipo, y deja activa la verificación de las tres por la API;
las claves llegan por `E2E_CUENTAS_FASE4`. Resend es el simulador de `pruebas-api/resend-simulado.ts`,
que arranca el propio recorrido en el puerto 8798 (el de `pruebas-api` usa el 8796); el Worker lo
recibe como `RESEND_URL` con `RESEND_API_KEY:prueba`, así que nunca sale un correo de verdad.

1. La miembro abre Mi cuenta: resumen encendido a las 07:30, asignación encendida, previo apagado
   y sin el resumen semanal (no es jefa).
2. Enciende el previo (30 min), pone el resumen a las 08:00 con las dos listas y guarda. Al
   recargar con `/cuenta#avisos`, el foco va al título y todo sigue así.
3. Pide un correo de prueba: sale la nota "Te lo enviamos a las…", el simulador recibe exactamente
   una petición para su correo y el botón queda `aria-disabled` con "Puedes pedir otro desde las…";
   un segundo clic (forzado) no manda nada.
4. La jefa le asigna una actividad diaria y se corre `POST /api/dev/avisos/correr` (sin
   `X-Dev-Ahora`: con la hora real, la asignación cae en la ventana de 60 minutos). El simulador
   recibe "Kairos · {jefa} te asignó «…»" para la miembro.
5. La administradora ve en la bitácora "{miembro} cambió sus avisos: hora del resumen…".

Mismas vigilancias que los otros tres. **No cubre:** el resumen del día, el previo y el semanal
(los cubren las pruebas de la API con instantes simulados), el tope diario, los fallos de Resend y
el correo en sí (su HTML lo prueban las pruebas de Rust).

## Recorrido de la fase 5 (`recorrido-fase-5.spec.ts`)

Una miembro y su jefa. El arranque siembra por SQL el "Equipo Notificaciones" con las dos cuentas y
deja activa su verificación por la API; las claves llegan por `E2E_CUENTAS_FASE5`. Nada sale a un
servicio de push de verdad:

- El Worker recibe un par VAPID nuevo en cada corrida (`preparacion.ts`) y manda las notificaciones
  al simulador de `pruebas-api/push-simulado.ts`, que arranca el propio recorrido en el puerto 8794
  (el de `pruebas-api` usa el 8795). Resend es el simulador de siempre, en el 8798.
- En el contexto de la miembro, `context.grantPermissions(["notifications"])` da el permiso y un
  `addInitScript` reemplaza `PushManager.prototype.subscribe` y `getSubscription`: la suscripción es
  falsa, con `endpoint` `http://127.0.0.1:8794/push/fase5-…` (permitido solo en modo dev) y claves
  válidas, un par P-256 y 16 bytes de `auth` generados en Node con `parCliente()`. La guarda en
  `localStorage` (sobrevive a recargas) y `unsubscribe` la quita. Como la privada se queda en Node,
  el recorrido descifra lo que recibe el simulador. El service worker (`/sw.js`) se registra de
  verdad; solo `PushManager` es falso.

1. La miembro abre Mi cuenta: la tarjeta "Este equipo" dice "desactivadas" y los interruptores de
   notificación están apagados. Activa las notificaciones: la tarjeta pasa a "activadas" y dice
   "Las recibes en 1 navegador: este.".
2. Los interruptores de notificación copian los de correo (resumen y asignación encendidos, previo
   apagado) sin cambios pendientes. Apaga la notificación de asignación y guarda; al recargar sigue
   apagada y el equipo sigue activado.
3. La jefa le asigna una actividad y se corre el revisor: llega el correo y ninguna notificación de
   asignación a ese `endpoint`. La miembro enciende la de asignación y guarda; una segunda asignación
   y otra pasada: llega el correo y exactamente una notificación de esa asignación, con
   `Content-Encoding: aes128gcm`, `TTL: 86400`, `Urgency: normal` y `Authorization: vapid t=…, k=…`.
   Se descifra y se comprueba el título ("{jefa} te asignó una actividad"), el cuerpo, la `url` y
   la etiqueta. (En esa pasada también llega la de la primera asignación, que sigue en la ventana
   de 60 minutos y no tenía su reclamo de notificación: el recorrido no la cuenta.)
4. Cierra sesión: el `DELETE /api/sesion` lleva `{endpoint}` y la suscripción local se suelta. Una
   tercera asignación y otra pasada: el correo llega y el simulador de push no recibe nada más.

Mismas vigilancias que los otros cuatro. **No cubre:** una suscripción real en un servicio de push
(FCM, Mozilla, Windows) desde un navegador, el service worker mostrando la notificación y abriendo
su URL al tocarla (lo prueba `web/src/notificaciones/sw.test.ts` con un `self` simulado),
`pushsubscriptionchange`, el iPhone (Kairos instalado en la pantalla de inicio), el permiso negado,
los fallos del servicio de push (404/410, 413, 429…: los cubren las pruebas de la API), el resumen,
el previo, el semanal y la prueba por notificación.

## Tareas del equipo entero (`responsables.spec.ts`)

Una jefa y dos miembros. El arranque siembra por SQL el "Equipo Guardias" con las tres cuentas y
deja activa su verificación por la API; las claves llegan por `E2E_CUENTAS_RESPONSABLES`. Como todas
las cuentas sembradas con equipo, cada una recibe su pertenencia abierta (`pertenencias`, desde
`DESDE_EQUIPO_SIEMBRA` de `pruebas-api/semillas.ts`): sin ella no vería las tareas del equipo entero.

1. La jefa crea "Revisar respaldos" (cada día) y en "A cargo de" elige "Todo Equipo Guardias"
   ("Hoy son 3 personas."); el aviso dice "Actividad asignada a todo Equipo Guardias" y la ve en su Hoy,
   a cargo de todo el equipo.
2. Una miembro la ve en su Hoy (con "Equipo Guardias" y "Asignada por") y la completa: sello
   "Hecha hh:mm", sin "por".
3. El otro miembro la ve ya hecha, con la misma hora y "por Iván" (el lector oye "hecha a las hh:mm
   por Iván Guardia"); sigue así tras recargar.
4. La jefa, en Estadísticas con "Todo el equipo": el total cuenta la fecha una vez (1 esperada,
   1 a tiempo, 100 %) y "Por persona" la cuenta para cada una de las tres personas del equipo.

Mismas vigilancias que los otros. **No cubre:** varias personas sin ser el equipo entero, quien
entra o sale del equipo (las fechas recortadas por pertenencia las cubren las pruebas de la API),
editar los responsables, el calendario y el seguimiento de una tarea compartida.

## Ausencias y suplentes (`ausencias.spec.ts`)

Una jefa, dos miembros y una administradora. El arranque siembra por SQL el "Equipo Relevos" con
jefa, ausente y suplente, y una administradora sin equipo, y deja activa su verificación por la
API; las claves llegan por `E2E_CUENTAS_AUSENCIAS`. Las personas y el equipo son solo de este
recorrido y la base es nueva en cada corrida, así que no depende de lo que dejen los otros.

1. La ausente crea por la API una actividad de una sola vez para hoy (crear por la interfaz ya lo
   prueban los otros), la ve en Hoy y en Mi cuenta pide ausencia de hoy a pasado mañana: queda
   "Solicitada".
2. La jefa abre Administración, revisa la ausencia, cambia la actividad de "Pausada" a la suplente
   y aprueba: la ausencia pasa a "Próximas y en curso", "En curso", y ya no hay solicitudes por
   revisar.
3. La suplente ve la actividad en su Hoy con "Cubre a {ausente}" y la completa; tras recargar
   sigue hecha y cubierta.
4. La administradora ve en la bitácora "{ausente} pidió ausencia del …", "{jefa} aprobó la
   ausencia de {ausente} del … al … (1 cubierta, 0 pausadas)" y "{suplente} completó «…»"; con
   `?grupo=ausencias` solo quedan las de ausencias.

Mismas vigilancias que los otros. **No cubre:** rechazar, retirar, editar o cancelar una ausencia,
registrarla desde Administración, varias suplentes, tramos al cambiar suplencias de una ausencia
en curso, lo que la ausente ve en su Hoy durante la ausencia y los avisos de ausencias (los cubren
las pruebas de la API y de la interfaz).

En los recorridos de las fases 2, 4 y 5, la jefa asigna con la lista "A cargo de" (desmarca "Tú" y
marca a su miembro; `aCargoSoloDe` en `ayudas.ts`) en lugar del antiguo selector "Responsable".

## Franja de avisos (`avisos-estado.spec.ts`)

Una administradora (la de la fase 3). El recorrido vacía por SQL `estado_avisos`, así que empieza sin
pasadas del revisor anotadas:

1. Entra y Hoy muestra la franja "Los avisos tienen un problema: Los avisos no han corrido en los
   últimos 30 minutos."
2. A 320 px de ancho la franja y su enlace "Ver estado" se ven, sin desborde horizontal.
3. "Ver estado" lleva a `/administracion#avisos`: el foco va al título y la sección dice "Con
   problemas" y "Todavía no ha corrido".

**No cubre:** los demás problemas ni la tabla de los 7 días (los cubren las pruebas de la
API y de la interfaz).

## Conexión con una IA (`mcp.spec.ts`)

Una miembro en su propio equipo ("Equipo Conexiones"). `kairos-mcp` no corre aquí:

1. La solicitud de autorización se siembra por SQL; la miembro la acepta con solo lectura, ve la
   app en Mi cuenta y la revoca.
2. Con otra conexión sembrada con escritura, la prueba llama a la API como lo haría `kairos-mcp`
   (cabeceras internas y `MCP_INTERNO` de prueba): crea un pendiente, lo pospone a mañana y lo
   comenta, y la miembro lo ve así en el detalle.

**No cubre:** el Worker `kairos-mcp` ni sus herramientas (`npm --prefix mcp test` y las pruebas de
la API).

## Festivos (`festivos.spec.ts`)

Usa a la administradora del recorrido de ausencias (sin equipo, cuentas en
`E2E_CUENTAS_AUSENCIAS`). El día del festivo se calcula desde hoy: el primero después de hoy que sea
de lunes a jueves y no pase del 27, para que el día siguiente sea hábil y caiga en la misma semana y
en el mismo mes, corra cuando corra.

1. Crea por la API una actividad diaria y una mensual cuyo día fijo es el de ese día, sin
   `si_no_habil`, y las ve las dos en la Semana.
2. Agrega el festivo desde Administración > Festivos.
3. En la Semana: el encabezado del día lleva el nombre del festivo, la diaria no sale ese día y sí
   el siguiente, y la mensual está en el día siguiente con "Pasó del … por …".

La lista de festivos es de toda la base: al terminar, también si falla, quita el festivo y borra las
dos actividades para que los recorridos que siguen no los vean.

**No cubre:** los descansos obligatorios, cambiar el nombre, el formulario de actividad, `anterior`,
la vista previa ni las vistas de Día, Mes y Hoy (los cubren las pruebas de la API y de la
interfaz).

## Cómo correrlo

```sh
npm run probar:e2e
```

Necesita:

- `npm install` en la raíz y en `web/`.
- Microsoft Edge instalado (la configuración usa `channel: "msedge"`; no se descarga ningún navegador).
- Rust (`cargo`) y `worker-build` en el `PATH`, y `herramientas/` con `wasm-bindgen` y `wasm-opt`
  si no hay acceso a github.com (ver `pruebas-api/README.md`).
- Los puertos 8794, 8797 y 8798 libres (el arranque falla con un aviso si ya responde algo).

El arranque (`preparacion.ts`) compila la interfaz (`npm --prefix web run build`), borra y recrea
`.wrangler/e2e`, aplica las migraciones, siembra SOLO al primer administrador con el binario
`crear-admin` y levanta `wrangler dev` en el puerto 8797 (la primera compilación a wasm puede
tardar minutos). Al terminar mata el árbol de procesos. La contraseña temporal pasa a la prueba por
la variable de entorno `E2E_ADMIN_TEMPORAL`; no se imprime.

Trazas y capturas solo se guardan al fallar (`test-results/`): las corridas buenas no dejan
contraseñas temporales en artefactos. Sin reintentos.

## Instalación en el celular (a mano)

La instalación no se puede automatizar: depende del navegador del teléfono. Lo que sí se comprueba
solo es el manifiesto (`web/src/componentes/Marca.test.tsx`): `id`, `start_url` y `scope` en `/`,
`display: standalone`, iconos de 192 y 512 px (uno con máscara) y la etiqueta `apple-touch-icon` en
`index.html` (el archivo mide 180 px; la prueba no mide las imágenes). El service worker de Kairos (`web/public/sw.js`) solo muestra notificaciones: Kairos no funciona sin conexión; Chrome y Safari ya no lo
piden para instalar.

Tras cada despliegue que toque el manifiesto o los iconos, en `https://kairos.example.com`:

- **Android (Chrome):** entrar (Access y sesión), menú ⋮ › "Instalar aplicación" o "Agregar a la
  pantalla principal". Debe abrir sin barra de direcciones, con el icono de la K sobre fondo verde
  y la charola de fondo al arrancar.
- **iPhone (Safari):** entrar, botón Compartir › "Agregar a inicio". Debe usar el icono de 180 px y
  abrir a pantalla completa con el nombre "Kairos".
- **Escritorio (Edge o Chrome):** el icono de instalar en la barra de direcciones; en
  Herramientas de desarrollo › Aplicación › Manifiesto no debe haber avisos de instalación.

Si Access caduca la sesión, la app instalada muestra la pantalla de Access dentro de la ventana;
se entra de nuevo y sigue funcionando (el manifiesto se pide con `crossorigin="use-credentials"`).
