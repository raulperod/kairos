# Kairos, fase 5: notificaciones push (diseño)

- **Fecha:** 2026-11-24
- **Estado:** aprobado por Raul el 2026-11-24.
- **Antecedentes:**
  - `docs/superpowers/specs/2026-11-10-gestor-actividades-design.md`, §11: fase 5, notificaciones push.
  - `docs/superpowers/specs/2026-11-15-fase-4-avisos-design.md`, avisos por correo: este diseño extiende sus reglas y manda sobre ellas donde difieran.
- **Versión:** 1.5.0.

## 1. Para qué

Kairos ya avisa por correo (fase 4): el resumen del día, la nueva asignación, el aviso previo y el resumen semanal. Raul quiere enterarse **en el momento**, con una notificación en el celular y en la computadora de la oficina, sin abrir el correo. Lo que nombró:
- cuando le asignan algo;
- para recordar los pendientes;
- los resúmenes semanales.

"Recordar los pendientes" se concreta en dos avisos que ya existen: el **resumen del día** por la mañana y el **aviso previo** ("En 15 minutos: …"), propuesta del diseñador que Raul no corrigió.

**Éxito:** en su celular y en la computadora de la oficina le aparece "Andrés te asignó «…»" pocos minutos después de la asignación. El previo le suena antes de cada actividad con hora. El correo y la notificación de cada aviso se encienden por separado.

## 2. Metas, no metas y antimetas

**Metas**
- Notificaciones push web (estándar Web Push con VAPID) para los cuatro avisos de la fase 4, más una notificación de prueba.
- En Mi cuenta, por cada aviso, un interruptor de **correo** y otro de **notificación**, independientes.
- Activar y desactivar las notificaciones **por equipo**: navegador o app instalada.
- Funcionar en el navegador de escritorio (Edge y Chrome en Windows), en Chrome de Android y en el iPhone con Kairos instalado.

**No metas**
- Funcionar sin conexión, o un service worker que guarde páginas en caché. El service worker solo recibe y muestra notificaciones.
- Avisos nuevos, como cambios en una actividad o comentarios. Los avisos son los mismos de la fase 4.
- Acciones dentro de la notificación, como "Marcar como hecha". Tocarla solo abre Kairos.
- Servicios externos con cuenta (OneSignal, Firebase).

**Antimetas (sería un fracaso aunque funcione)**
- La misma notificación dos veces en un equipo, o una notificación de un aviso apagado.
- Que alguien que cerró sesión en un equipo, o al que le desactivaron la cuenta, siga recibiendo en ese equipo títulos de actividades.
- Que el envío de notificaciones bloquee o retrase el de correos, o el uso de la app.
- Texto capturado por el usuario (descripciones, comentarios, motivos) en una notificación.
- Información de otro equipo para quien no puede verla.

## 3. Restricciones

- Las mismas de la fase 4 (§3 de su diseño). En especial: zona horaria `ZONA_HORARIA`, ningún secreto en el repositorio, nada en producción sin confirmación de Raul y una maqueta aprobada para toda interfaz nueva.
- **Contenido:** con título (decisión de Raul, 2026-11-24): "Andrés te asignó «Revisar licencias de antivirus»". Nunca descripción, comentario, motivo, notas ni subtareas.
- **iPhone:** las notificaciones solo funcionan con Kairos instalado en la pantalla de inicio (iOS 16.4+).
- **Computadora de la oficina:** una política de la empresa podría bloquear las notificaciones del navegador. Se averigua en el despliegue, no en el diseño.
- **Dependencias:** cifrar y firmar con Web Push exige curva P-256 (ECDH y ECDSA), que el proyecto no tiene. Se propone la librería `p256` de RustCrypto, de la misma familia que `aes-gcm`, `sha2` y `hmac`, que ya se usan. Raul la aprueba en el plan antes de agregarla.
- **Claves VAPID:** el par se genera una sola vez. La privada vive como secreto de Wrangler (`VAPID_PRIVADA`, que guarda Raul) y la pública como variable (`VAPID_PUBLICA`).

## 4. Enfoques considerados

1. **Web Push estándar, enviado y cifrado desde el Worker (elegido por Raul).** El revisor de la fase 4 decide qué toca, y por cada aviso con la notificación encendida cifra el contenido (RFC 8291, `aes128gcm`) y lo envía con firma VAPID (RFC 8292) al servicio de push del navegador. El service worker lo muestra. No hay terceros con cuenta y el contenido viaja cifrado.
2. **Push vacío y el service worker pide el contenido.** Evita cifrar, pero la petición del service worker pasa por Cloudflare Access desde segundo plano: si su sesión venció, la notificación sale genérica o no sale. Descartado por frágil.
3. **Servicio externo (OneSignal, Firebase).** Exige otra cuenta, su código en la app y que los títulos pasen por sus servidores. Descartado por privacidad.

## 5. Lo que se decidió con Raul

### 5.1 Avisos y canales

| Aviso | Correo (fase 4) | Notificación (nuevo) |
|---|---|---|
| Resumen del día | Interruptor, hora | Interruptor; misma hora |
| Nueva asignación | Interruptor | Interruptor |
| Aviso previo | Interruptor, minutos | Interruptor; mismos minutos |
| Resumen semanal (jefes y administración) | Interruptor | Interruptor |

- Cada canal se enciende o se apaga por separado (opción 1 de Raul).
- La hora del resumen y los minutos del previo valen para los dos canales.
- Las reglas de cuándo toca cada aviso son las de la fase 4: ventana de 4 horas, no enviar el resumen ni el semanal vacíos, el previo que cruza la medianoche y la asignación por otra persona.

### 5.2 Texto de las notificaciones

Título y cuerpo cortos. El texto exacto se fija en la maqueta. Ejemplos:
- **Asignación:** "Andrés te asignó una actividad" / "Revisar licencias de antivirus · empieza el lun 23 nov".
- **Resumen:** "Tu día: 2 atrasadas, 4 para hoy" / "Lo primero, 08:00: Verificar respaldo nocturno".
- **Previo:** "En 15 minutos, a las 08:00" / "Verificar respaldo nocturno".
- **Semanal:** "Equipo Sistemas: 89 % la semana pasada" / "4 actividades necesitan atención". La administración recibe una por equipo o una agrupada; lo decide la maqueta.
- **Prueba:** "Las notificaciones de Kairos funcionan en este equipo".

Al tocarla se abre la misma página que el botón del correo: el detalle de la actividad, Hoy o Estadísticas.

### 5.3 Las notificaciones sobreviven a que la sesión venza sola

Decisión de Raul (2026-11-24, opción 1): si la sesión de Kairos de un equipo vence sola (8 horas sin uso, o los 7 días de confianza), ese equipo **sigue recibiendo** notificaciones, para que el resumen de la mañana llegue aunque la sesión haya vencido en la noche. Las notificaciones de un equipo se detienen solo con:
- "Cerrar sesión" en ese equipo;
- "Cerrar sesión en todos mis dispositivos";
- un cambio o restablecimiento de contraseña;
- la desactivación de la cuenta;
- o que el servicio de push dé por muerta la suscripción.

Riesgo aceptado: un equipo olvidado en el que nunca se cerró sesión sigue mostrando títulos hasta que se use "Cerrar sesión en todos".

## 6. Propuestas del diseñador (Raul puede corregirlas)

- **Por equipo.** Cada navegador o app instalada se suscribe al aceptar el permiso del navegador en Mi cuenta ("Activar notificaciones en este equipo"). Una persona puede tener varios equipos y la notificación llega a todos.
- **Valores al empezar.** Las notificaciones de cada aviso arrancan apagadas. La **primera vez en la vida de la cuenta** que alguien activa un equipo, se encienden las mismas que tiene por correo. Esto se guarda con una marca persistente, para que volver a activar tras cerrar sesión no pise lo que la persona eligió. Después cada interruptor es independiente.
- **Cerrar sesión desactiva las notificaciones.**
  - "Cerrar sesión" en un equipo borra la suscripción de ese equipo.
  - "Cerrar sesión en todos mis dispositivos", restablecer la contraseña y desactivar la cuenta borran todas las de esa persona.
  - Así nadie recibe títulos en un equipo del que salió (antimeta 2).
- **Un equipo, una suscripción.** El `endpoint` es único. Si otra cuenta se suscribe desde el mismo navegador, la suscripción pasa a esa cuenta. Al cerrar sesión, el navegador manda su `endpoint` para que se borre la suya.
- **Aviso previo con varias actividades a la misma hora:** una notificación por actividad, igual que el correo, con claves distintas.
- **Suscripciones muertas.** Si el servicio de push responde 404 o 410, la suscripción se borra.
- **Duplicados.** El correo y la notificación del mismo aviso se reclaman por separado en `avisos_enviados`, para que uno no impida ni duplique al otro. Una notificación ya enviada no se repite aunque el equipo cambie.
- **Fallos.** Si un servicio de push falla, eso no afecta a los correos ni a los demás equipos. Aplica la misma clasificación de la fase 4 (reintentable, permanente, vencido), con su límite de tiempo por envío. Los registros nunca llevan direcciones de push, correos ni nombres.
- **Topes.** Las notificaciones no cuentan para el tope diario de Resend (`AVISOS_TOPE_DIARIO`), que es una cuota de correo.
- **Notificación de prueba.** Desde Mi cuenta, a lo más una cada 10 minutos por persona, enviada a todos sus equipos activados, como el correo de prueba.
- **iPhone sin instalar.** En Mi cuenta, en lugar del botón, una nota: "Para recibir notificaciones en el iPhone, instala Kairos: Compartir › Agregar a inicio."
- **Encendido.** Las notificaciones automáticas usan la misma compuerta `AVISOS_ACTIVOS`; no hace falta una nueva.

## 7. Lo que queda al constructor

- **Esquema:** las columnas nuevas de `preferencias_avisos` (cuatro interruptores de notificación), la tabla de suscripciones (endpoint, claves `p256dh` y `auth`, usuario y fechas) y cómo distinguir el canal en el reclamo de `avisos_enviados`, con una migración aplicada antes del despliegue.
- **El service worker:** cómo se registra y se actualiza (scope `/`), cómo convive con Cloudflare Access y con la CSP, y qué pasa con una suscripción que el navegador renueva.
- **Las rutas:** `GET` y `PUT /api/yo/avisos` crecen con los cuatro interruptores; además, suscribir, desuscribir y probar.
- **Las pruebas:** el cifrado y la firma se prueban nativos con los vectores de RFC 8291 y RFC 8292, y el envío contra un servicio de push simulado, como Resend en la fase 4.
- **La maqueta** de Mi cuenta (dos interruptores por aviso, el estado del equipo, el iPhone sin instalar) y de cada notificación, con la skill `impeccable`, aprobada por Raul antes de construir.
- **El orden de despliegue:** migración, claves VAPID, Worker apagado, prueba de Raul en celular y oficina, y encendido.
