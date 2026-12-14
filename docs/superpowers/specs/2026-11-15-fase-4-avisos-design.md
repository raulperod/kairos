# Kairos, fase 4: avisos por correo y móvil (diseño)

- **Fecha:** 2026-11-15
- **Estado:** aprobado por Raul el 2026-11-15
- **Especificación general:** `docs/superpowers/specs/2026-11-10-gestor-actividades-design.md` (secciones 9 "Diseño", 10 "Avisos por correo", 11 "Fases", 13 "Pruebas"). Este documento la concreta para la fase 4 y manda sobre ella donde difieran.

## 1. Para qué

Hoy Kairos solo informa a quien lo abre. Raul quiere que el equipo (menos de 10 personas) se entere sin entrar a la app de tres cosas:

1. **Qué le toca hoy y qué trae atrasado.** A la gente se le olvida lo del día.
2. **Que le asignaron algo.** Un jefe asigna y la persona no lo ve hasta días después.
3. **Cómo va el equipo** (para jefes y administrador), sin entrar a revisar.

El aviso previo ("N minutos antes") y la instalación en el celular están en la especificación, pero Raul no los marcó como prioridad: se hacen en su versión simple.

**Éxito:** cada mañana cada persona recibe en su bandeja su día, sabe de una asignación nueva en pocos minutos, y el lunes Raul sabe a quién hablarle y qué se está cayendo sin abrir Kairos.

## 2. Metas, no metas y antimetas

**Metas**
- Cuatro avisos por correo: resumen matutino, nueva asignación, resumen semanal del equipo y aviso previo.
- Preferencias de avisos por usuario en Mi cuenta (`GET/PUT /api/yo/avisos`).
- Un revisor programado (Cron Trigger) cada 5 minutos en el mismo Worker.
- Instalación en el celular revisada y funcionando (Android y iOS).

**No metas (esta fase)**
- Notificaciones push (fase 5).
- Funcionamiento sin conexión.
- Recuperación de contraseña por correo y cualquier otro correo que no sea un aviso.
- Responder a un correo para actuar sobre la actividad.
- Avisos por cambios que no sean una asignación (edición, reprogramación, comentario).

**Antimetas (sería un fracaso aunque funcione)**
- Correos repetidos: la misma persona recibe dos veces el mismo aviso.
- Correos vacíos o de puro ruido: un resumen sin nada que decir.
- Un fallo del servicio de correo que bloquee o haga lento el uso de la app.
- Texto capturado por el usuario (comentarios, descripciones, motivos) viajando en correos.
- Avisos con información de otro equipo para quien no puede verla.

## 3. Restricciones

- Equipo pequeño, menos de 10 personas. Hoy reciben en cuentas personales (Gmail y similares); más adelante, en correo institucional del trabajo.
- El aviso va a `usuarios.correo`, el mismo con que entra cada quien (Access y su cuenta). No hay correo aparte para avisos.
- Zona horaria del equipo: `ZONA_HORARIA` (`America/Hermosillo`, sin horario de verano). Todas las horas de este documento son locales.
- Workers Paid de 5 USD; el CPU por invocación del cron entra en sus límites.
- Ningún secreto se escribe en el repositorio ni se pide a Raul que lo pegue en el chat: la clave de Resend la guarda Raul con `wrangler secret put`.
- Nada de producción sin confirmación explícita de Raul.
- Las tablas `preferencias_avisos` y `avisos_enviados` ya existen desde `migrations/0001_inicial.sql` y están vacías en producción.
- Toda interfaz nueva (pantalla de preferencias y diseño de los correos) pasa por maqueta aprobada por Raul, con la skill `impeccable`.
- Las reglas de trabajo de las fases anteriores siguen: TDD, explicar el Rust, una parte a la vez con confirmación.

## 4. Enfoques considerados

| Enfoque | A favor | En contra |
|---|---|---|
| **Resend** (elegido) | Raul ya lo usa en otros proyectos; maduro y documentado con Workers; gratis hasta 3,000 al mes | Tope gratuito de 100 correos al día; una cuenta y un secreto más; los títulos pasan por un tercero |
| Cloudflare Email Service | Mismo proveedor que la base y Access; incluido en Workers Paid; DNS en el mismo panel | En beta; límite diario inicial no publicado; incierto si `workers-rs` 0.8.7 trae la conexión |
| Amazon SES | El más barato a escala | Firmar peticiones de AWS desde Rust en wasm es mucho trabajo; trámite para salir del modo de prueba |

**Elegido: Resend**, por decisión de Raul (lo conoce). El envío vive en un solo módulo con una interfaz propia, de modo que cambiar a Cloudflare Email Service más adelante sea reemplazar ese módulo.

Para el revisor programado hay una sola forma razonable: un Cron Trigger del mismo Worker (`*/5 * * * *`) con su manejador `scheduled`. Un Worker aparte duplicaría el código de datos y permisos.

## 5. Lo que se decidió con Raul

### 5.1 Resumen matutino (todos)

- A la hora que elija cada usuario. Por defecto, 07:30.
- Trae **sus** actividades: primero lo atrasado (con desde cuándo), luego las de hoy en orden (las que tienen hora, con su hora).
- Si no hay nada atrasado ni nada para hoy, **no se envía**.
- Un jefe recibe solo lo suyo; el panorama del equipo le llega el lunes.

```
Asunto: Kairos · Tu día — martes 17 nov (4 actividades)

Atrasadas (2)
  · Revisar licencias — desde el viernes
  · Inventario de cómputo — desde ayer
Hoy (4)
  08:00  Verificar respaldo nocturno
  10:30  Revisar correo de alertas
         Actualizar inventario
         Preparar reporte mensual
[Abrir Kairos]
```

### 5.2 Nueva asignación (todos)

- Llega en la siguiente pasada del revisor (a más tardar unos 5 minutos).
- Dice qué se le asignó, quién lo asignó y cuándo empieza (o su regla de repetición en palabras), con enlace al detalle.
- Si alguien se asigna algo a sí mismo, no hay correo.

### 5.3 Resumen semanal del equipo (jefes y administrador)

- Lunes por la mañana, sobre la semana anterior (lunes a domingo).
- Arriba, el cumplimiento del equipo comparado con la semana anterior; luego **por persona, de peor a mejor**, con sus atrasadas; al final **"Necesitan atención"**: actividades atrasadas, omitidas o terminadas tarde, con su responsable.
- El administrador recibe **un solo correo con una sección por equipo**.
- Las cifras salen del mismo cálculo que Estadísticas (fase 3), para que el correo y la pantalla nunca se contradigan.

```
Asunto: Kairos · Equipo Sistemas — semana del 9 al 15 nov

Cumplimiento 89 % (semana anterior 84 %)

Por persona
  Iván Ruiz        78 %   4 atrasadas
  Jorge Salas      85 %   2 atrasadas
  Andrés Valdez    91 %
  Paola Encinas    95 %

Necesitan atención
  · Revisar licencias (Iván) — atrasada desde el 10 nov
  · Respaldo semanal (Jorge) — omitida 2 veces
[Ver estadísticas]
```

### 5.4 Aviso previo (versión simple)

- Solo para actividades con hora, N minutos antes, con N elegido por el usuario entre unas pocas opciones.
- Por la cadencia del revisor puede llegar hasta 5 minutos después de lo ideal; se acepta.

### 5.5 Valores por defecto

Hoy la base tiene todo apagado. Se cambia a:

| Aviso | Por defecto |
|---|---|
| Resumen matutino | Activado, 07:30, para todos |
| Nueva asignación | Activado, para todos |
| Resumen semanal | Activado para jefes y administrador |
| Aviso previo | Apagado |

Aplica a las cuentas existentes (con una migración) y a las nuevas. Cada quien lo cambia en Mi cuenta.

### 5.6 Contenido y privacidad

- Los correos llevan **títulos, fechas, horas, nombres de personas y de equipo**. **Nunca** comentarios, descripciones, motivos ni notas.
- Cada correo enlaza a Kairos (`https://kairos.example.com/...`). Al abrirlo, la persona pasa por Access e inicio de sesión como siempre.
- Ningún enlace hace algo con solo abrirse (los filtros corporativos abren los enlaces para revisarlos).
- Pie con "Cambiar mis avisos" que lleva a Mi cuenta.

### 5.7 Instalación en el celular

- El manifiesto y los iconos ya existen (`web/public/manifest.webmanifest`). Se revisa que Kairos se pueda instalar en Android (Chrome) y en iOS (Safari, "Agregar a inicio") y se corrige lo que falle. Sin funcionamiento sin conexión.

### 5.8 Correo institucional

Cuando el equipo pase a correo del trabajo, antes de cambiar las cuentas se manda una prueba de entrega a una cuenta real; si el filtro corporativo lo detiene, se pide a sistemas que marque el remitente como confiable. No cambia el código.

## 6. Lo que queda al constructor

Con estas restricciones, el plan decide:

- **Cómo detectar una asignación nueva** (por ejemplo, desde la bitácora `serie.crear` con responsable distinto del autor, o con una marca en la serie), cumpliendo: cada asignación avisa una sola vez, a más tardar en la pasada siguiente, y nunca por asignarse a uno mismo.
- **Las claves de `avisos_enviados`** por tipo (por ejemplo, fecha local del resumen; semana ISO del semanal; serie y fecha de la ocurrencia del previo), de modo que la restricción `UNIQUE (usuario_id, tipo, clave)` impida duplicados aun si dos pasadas se cruzan.
- **Ventana de recuperación:** si una pasada se pierde, el resumen matutino se envía en la siguiente pasada del mismo día, pero no después de una hora límite (propuesta: 12:00); el semanal, el mismo lunes; el previo, solo antes de la hora de la actividad.
- **Reintentos:** un envío fallido no se marca como enviado y se reintenta en la siguiente pasada, dentro de su ventana; un error permanente de Resend (dirección inválida) no se reintenta sin fin y queda en los registros del Worker.
- **Formato:** HTML sencillo con versión de texto plano, en español, con la marca de Kairos y el diseño aprobado en maqueta. Asuntos como en los ejemplos.
- **Remitente:** dirección en el dominio de Raul (propuesta: `Kairos <avisos@example.com>`), en una variable de configuración; los registros SPF, DKIM y DMARC que pida Resend los agrega Raul en Cloudflare.
- **Pantalla de preferencias en Mi cuenta:** activar o apagar cada aviso, hora del resumen, minutos del previo; el semanal solo se ofrece a jefes y administrador.
- **Pruebas:** el cálculo de qué enviar a quién es Rust puro y se prueba nativo (dado un "ahora", preferencias y actividades → lista de correos); el envío se prueba contra un Resend simulado (URL configurable) en las pruebas de integración, disparando el revisor con `wrangler dev`; un correo real de prueba a una cuenta de Raul antes de activar el cron en producción.
- **Usuarios inactivos o bloqueados** no reciben avisos.

## 7. Decisiones del diseñador (Raul puede corregirlas)

- **"Atrasada" en el resumen matutino** = exactamente lo que muestra la vista Hoy: solo series con arrastre, dentro de su ventana de 90 días. Una diaria olvidada no se arrastra y no llena el correo. Así el correo y la app dicen lo mismo.
- **"Atrasadas" y "Necesitan atención" en el semanal** = sobre la semana revisada, con el mismo cálculo de Estadísticas (`sin_resolver` del periodo). "Omitida N veces" cuenta las omitidas de esa serie en la semana. Así el correo nunca contradice la pantalla con el mismo periodo.
- **Hora del semanal:** lunes a las 07:30 (no hay columna para elegirla; no se agrega).
- **Opciones del aviso previo:** 5, 15, 30 y 60 minutos; por defecto 15 al activarlo.
- **Asignaciones anteriores a la puesta en marcha** no generan correo: solo avisan las posteriores a que el revisor empiece a correr en producción.
- **Cuentas que aún deben cambiar su contraseña temporal** reciben avisos igual si están activas; el enlace las lleva a entrar como siempre.
- **Volver al enlace del correo tras entrar** (`/entrar` → destino original): se hace si la app no lo hace ya.

## 8. Respuestas de Raul tras la revisión

- **La reasignación avisa** como nueva asignación (2026-11-15). Cuenta cuando cambia el responsable de una serie (corte con otro responsable, en sitio o con serie nueva); el correo dice **quién hizo el cambio**, no quién creó la serie. Devolverse una actividad a uno mismo no avisa. Cualquier otro corte o edición (hora, regla, título) nunca avisa.
- **Cuenta de Resend:** la misma que Raul usa en otros proyectos, en el **plan gratuito**; el DNS del dominio está en Cloudflare. Consecuencias:
  - El tope de 100 correos al día es **compartido** con esos proyectos. Kairos con menos de 10 personas envía del orden de 10 a 30 al día, pero el revisor debe tolerar que Resend rechace por cuota (no marcar como enviado, reintentar dentro de la ventana y dejarlo en los registros), y el plan incluye un tope diario propio configurable para no agotar la cuota de los otros proyectos.
  - El plan gratuito admite **un solo dominio**. El primer paso del plan es que Raul confirme en el panel de Resend qué dominio tiene verificado: si es `example.com` (o un subdominio suyo), se envía desde ahí sin tocar DNS; si es otro, Raul decide entre enviar desde ese dominio, abrir otra cuenta o pagar el plan.
