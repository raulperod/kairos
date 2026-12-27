# Product

<!-- impeccable:product-schema 1 -->

> Escrito en la Tarea 20 sin ronda de entrevista: el diseñador trabajó como subagente sin
> canal para preguntar a Raul. Todo lo que sigue sale de la especificación
> (`docs/superpowers/specs/2026-11-10-gestor-actividades-design.md`) y del encargo de la
> tarea; lo marcado *(inferido)* debe confirmarlo Raul.
>
> Ampliado en la Tarea 13 de la fase 2 (nombre "Kairos", alcance de jefes y
> administración, calendario y detalle), también sin ronda de entrevista.
>
> Puesto al día el 2026-12-13 con lo que ya está en producción (hasta la 1.8): stack,
> capacidades y lo que sigue fuera de alcance, contrastados con el código.

## Platform

web

## Stack

API en Rust sobre Cloudflare Workers con D1 (`api/`); interfaz web en React (`web/`, en
producción desde la 1.0), instalable como PWA y con conexión obligatoria. Un segundo Worker
en TypeScript (`mcp/`) es el servidor MCP remoto y su proveedor OAuth. Los avisos salen por
correo con Resend y por Web Push (VAPID), desde un Cron Trigger que corre cada 5 minutos.
Cloudflare Access está delante de la aplicación web. Las maquetas de dirección visual son
HTML y CSS estáticos: `docs/maqueta/` (fase 1) y una carpeta por fase o cambio
(`fase-2/` a `fase-5/`, `varios-responsables/` y las críticas).

## Users

Equipo de oficina de menos de 10 personas, con tres papeles: administrador, jefe de
equipo y miembro. Cada mañana abren la vista "Hoy" para ver qué traen atrasado y qué les
toca, y marcan lo terminado con un toque. La usan en el celular, de pie y con una mano, y
en el escritorio *(inferido del encargo)*.

## Product Purpose

Llevar las actividades pendientes del equipo en un calendario. Muchas son periódicas
(diarias, semanales, mensuales) y reaparecen solas. Éxito: al abrir la app, cada persona
ve en dos segundos cuánto trae atrasado y qué sigue; un jefe asigna y ve el cumplimiento
de su gente; nadie ve información de otro equipo.

## Positioning

Una bitácora de control de pendientes recurrentes con evidencia de cumplimiento: cada
ocurrencia se marca hecha con su hora y un comentario opcional, y lo atrasado se arrastra
a la vista del día hasta que se atiende. No es una app de hábitos ni un tablero de
proyectos.

## Operating Context

Oficina en horario laboral. Las actividades pueden referirse a casos u operaciones
delicados; los títulos viajan en correos de aviso (las descripciones, comentarios y motivos
no) y el jefe de equipo ve lo capturado, por lo que los formularios llevan un aviso para no
capturar datos sensibles. La red de la oficina tiene
restricciones (github.com bloqueado; no se garantiza el acceso a Google Fonts).

## Capabilities and Constraints

- Fase 1: inicio de sesión con correo, contraseña y TOTP de 6 dígitos, con códigos de
  recuperación; bloqueo de 15 minutos tras 5 intentos fallidos; series recurrentes, vista
  "Hoy" y completar ocurrencias con comentario de evidencia opcional.
- Fase 2 (1.1): categorías por equipo con uno de ocho colores, prioridad, subtareas,
  asignar a otra persona, posponer y omitir con motivo, comentar y reabrir, detalle con
  historial, editar toda la serie o desde una fecha, pausas, eliminar, calendario con
  vistas Día, Semana y Mes, y un selector de alcance para jefes y administración ("Mis
  actividades", una persona o todo el equipo). Un jefe ve lo de su gente pero no lo
  completa: esas filas son de solo lectura.
- Fase 3: Seguimiento, con historial y búsqueda (texto sin distinguir acentos, periodo,
  categoría y estado), estadísticas de cumplimiento con gráficas y cifras por semana y por
  persona, y descargas a Excel y PDF; bitácora de auditoría para la administración.
- Fase 4: avisos por correo, que cada persona configura en Mi cuenta: resumen del día a la
  hora que elija, asignaciones, recordatorio previo y, para jefes, resumen semanal del
  equipo. Hay un tope diario de envíos y un correo de prueba.
- Navegador de confianza (1.4): al entrar se puede marcar "Confiar en este navegador
  durante 7 días", y Mi cuenta tiene "Cerrar sesión en todos mis dispositivos".
- Fase 5 (1.5): notificaciones push del navegador, con los mismos avisos que el correo y
  sus propios interruptores; se activan por equipo (navegador) en Mi cuenta.
- Varios responsables (1.6): una actividad puede quedar a cargo de varias personas o del
  equipo entero; la completa cualquiera de ellas y se ve quién lo hizo.
- Servidor MCP remoto (1.8): una IA (Claude u otro cliente MCP) lee y, si la persona lo
  permite, escribe sus pendientes con OAuth 2.1; se acepta en Kairos con el código de
  verificación, y las conexiones se revisan y revocan en Mi cuenta > Apps conectadas. La
  IA crea y edita solo actividades personales y no borra actividades; también completa,
  reabre, pospone, omite y comenta lo que la persona tiene a cargo, y a jefes y
  administración les da el cumplimiento del equipo, solo cifras (`docs/mcp/LEEME.md`).
- Plazo en días: una actividad puede tener varios días (naturales, de 1 a 31) para terminarse.
  Durante el plazo aparece en Hoy como pendiente, con su vencimiento ("vence mié 16"); solo
  después se cuenta como atrasada o sin resolver, y si se completa dentro del plazo cuenta a
  tiempo. En las series que se repiten el máximo es lo que separa una fecha de la siguiente; en
  una sola vez se puede fijar una fecha límite.
- Ausencias y suplentes: una persona pide en Mi cuenta los días que no estará (de 1 a 90, desde
  hoy) y su jefe la aprueba o la rechaza en Administración; un jefe o la administración también
  la registran ya aprobada, nunca la propia. Lo que la persona lleva sola (no lo compartido) se
  pausa durante la ausencia y no cuenta como atraso ni rompe rachas, salvo las actividades que el
  jefe deja a una suplente del mismo equipo. La suplente las ve en Hoy y en el calendario con
  "Cubre a …", las resuelve solo en esas fechas y le cuentan en Seguimiento en una línea aparte,
  como suplente. Se calcula al vuelo: cancelar, acortar o cambiar suplencias no deja datos que
  limpiar. El MCP solo lee: muestra `cubre_a`, pero no pide ni aprueba ausencias.
- Respaldo de la base: en Administración > Respaldo, solo el rol admin baja una copia completa
  de la base en un archivo `.sql` que carga tal cual una D1 nueva o SQLite, para guardarla fuera
  de Cloudflare o mudarse de plataforma. Pide otra vez la contraseña y el código, queda en la
  bitácora y muestra el último respaldo; si pasan 30 días sin uno, la administración ve un
  recordatorio en Hoy. Restaurar no se hace desde la app: se documenta con comandos en el README.
  Time Travel de D1 sigue cubriendo los errores del día a día.
- Días hábiles y festivos: la administración lleva la lista de días en que la oficina no abre
  (y puede agregar los descansos obligatorios de México que Kairos le propone). Las actividades
  diarias y semanales se saltan esa fecha y las mensuales y anuales pasan al día hábil siguiente
  (las del día fijo del mes y las anuales, también cuando caen en sábado o domingo); se puede
  cambiar en cada actividad, y existe "Cada día hábil". Las mensuales y anuales que ya existían no
  se mueven hasta que alguien las edita. Una fecha movida dice por qué y
  no cuenta como pospuesta; lo ya resuelto no se mueve. Se calcula al vuelo. La semana hábil es de
  lunes a viernes y la lista es la misma para todos los equipos.
- Fuera de alcance: el plazo contado en días hábiles (sigue en días naturales), festivos por
  equipo o por persona, ausencias de medio día, tipos de ausencia y saldos
  de días, uso sin conexión (el service worker solo
  muestra notificaciones), recuperación de contraseña por correo (la restablece la
  administración) y adjuntos.
- Todo el texto de la interfaz en español. Fechas y horas en la zona horaria de la
  oficina.
- Las fuentes se servirán desde el dominio propio (paquetes `@fontsource`).

## Brand Commitments

El producto se llama **Kairos** (definido por Raul; la aplicación en producción ya lo usa).
Logotipo entregado por Raul (2026-11-13), en `docs/marca/`: un símbolo (una tarjeta y su
pestaña que forman la K) y la palabra "Kairos" en trazo grueso, en una sola tinta. Versiones:
horizontal (símbolo y palabra), palabra sola, símbolo solo, positivo (tinta), negativo
(cartulina clara), favicon y el icono de la PWA. Sin colores institucionales propios: la
marca toma la tinta impresa del sistema. Tono sobrio y de trabajo *(del encargo)*.

## Evidence on Hand

No hay datos reales; la maqueta usa actividades de ejemplo neutras y no debe incluir
nombres de casos reales ni datos sensibles.

## Product Principles

1. Lo atrasado y lo siguiente se leen antes que cualquier otra cosa.
2. Completar cuesta un toque; la evidencia es opcional y breve.
3. Sobriedad: el producto toca asuntos delicados y no celebra ni alarma.
4. Nada se comunica solo con color.

## Accessibility & Inclusion

Contraste AA en texto normal en ambos temas, foco visible, áreas táctiles de al menos
44 px en celular, respeto a `prefers-reduced-motion`.
