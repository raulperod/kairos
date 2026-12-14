# Maqueta de la fase 5 (Kairos 1.5: notificaciones)

Maqueta de la sección "Avisos" de Mi cuenta con dos canales y de cómo se ve cada notificación, para que Raul la apruebe antes de programar el texto (Tarea 3) y la pantalla (Tarea 9). Extiende la maqueta aprobada de la fase 4 (`../fase-4/`) sin rediseñar nada.

## Cómo abrirla

- **Abrirla:** doble clic en `index.html`. La barra oscura de arriba es de la maqueta: tema, vista (celular a 375 px o escritorio) y un salto a cada sección. Los interruptores responden.
- **Parámetros:** acepta `index.html#solo=notis&vista=escritorio&tema=oscuro`, donde `solo` puede ser `avisos`, `piezas` o `notis`. Con `&captura` se quita la barra.
- **Capturas:** `node docs/maqueta/fase-5/capturar.mjs` desde la raíz, en la terminal de Raul, con Playwright y Edge. Da 12 imágenes en `capturas/`: las tres secciones a 375 y 1 280 px, en claro y oscuro.
- **Estilos:** `maqueta.css` importa `../fase-4/maqueta.css` y agrega solo lo nuevo. Ningún token ni color nuevo, salvo el marco de las notificaciones, que imita al sistema operativo y no es de Kairos.

## Qué muestra cada sección

| Sección | Qué se ve |
|---|---|
| A · Avisos | **A1:** Andrés, jefe, en escritorio, con notificaciones en 2 equipos. El semanal le llega solo por correo y el previo solo como notificación. **A2:** Iván, miembro, en celular, sin ningún equipo activado. |
| B · Estados | Este equipo esperando el permiso, bloqueado por el navegador, el iPhone sin instalar y un navegador que no admite notificaciones. Lo que pasa al activar el primer equipo. La notificación de prueba enviada, sin equipos y con fallo. |
| C · Notificaciones | Asignación, resumen, previo, previo de madrugada, semanal de un equipo, semanal de la administración, un título largo recortado y la prueba, cada una en Windows (Edge), Android (Chrome) y el iPhone con Kairos instalado. |

## Decisiones de diseño

### 1. Una sección "Avisos" con dos columnas

"Avisos por correo" pasa a llamarse **"Avisos"**, con la línea "Por correo a … y como notificación en los equipos donde las actives".

Cada aviso conserva su renglón de la fase 4: nombre, ayuda debajo y ajuste (hora o minutos). Lo nuevo son **dos interruptores en columnas** bajo un encabezado con icono y palabra: **Correo** y **Notificación**.
- Las columnas se leen de un vistazo y el lector de pantalla nombra cada interruptor "Resumen del día, Correo" o "Resumen del día, Notificación".
- La hora y los minutos se muestran si al menos un canal está encendido, y valen para los dos.
- Hay un solo "Guardar avisos", como en la fase 4.

### 2. "Este equipo", arriba

Una tarjeta antes de la lista dice si **este** navegador recibe notificaciones y ofrece el único botón que lo cambia:
- **Activadas:** borde en la tinta impresa, "Desactivar en este equipo" y cuántos equipos las reciben.
- **Desactivadas:** "Activar notificaciones en este equipo". Al tocarlo, el navegador pide permiso y el botón dice "Esperando el permiso…".
- **Bloqueadas:** borde punteado y cómo permitirlas desde el candado de la dirección.
- **iPhone sin instalar:** los tres pasos para instalar Kairos.
- **Navegador sin soporte:** que siga por correo.

Va arriba porque, sin un equipo activado, los interruptores de notificación no hacen llegar nada. Aun así se pueden dejar elegidos.

### 3. Al activar el primer equipo

Las notificaciones de cada aviso se encienden igual que el correo (pieza C5). Pasa una sola vez en la vida de la cuenta. Después cada interruptor es independiente.

### 4. Las pruebas, juntas

"Pruebas" reúne "Enviarme un correo de prueba" y "Enviarme una notificación de prueba". La notificación va a todos tus equipos, como máximo una cada 10 minutos. Sin equipos, dice "Activa las notificaciones en este equipo primero."

### 5. El texto de las notificaciones

Un **título que se entiende solo**, aunque el sistema recorte el cuerpo, y un **cuerpo con el dato**:

| Aviso | Título | Cuerpo |
|---|---|---|
| Asignación | Andrés Valdez te asignó una actividad | Conciliar accesos de usuarios · empieza el lun 23 nov, 09:00 |
| Resumen | Tu día: 2 atrasadas, 4 para hoy | Lo primero, a las 08:00: Verificar respaldo nocturno |
| Previo | En 15 minutos, a las 08:00 | Verificar respaldo nocturno |
| Previo de madrugada | En 15 minutos, a las 00:10 de mañana | Revisar bitácora del servidor |
| Semanal de un equipo | Equipo Sistemas: 89 % la semana pasada | 5 puntos más que la anterior · 4 actividades necesitan atención |
| Semanal de la administración | Tus 2 equipos la semana pasada | Sistemas 89 % · Soporte 81 % · 7 actividades necesitan atención |
| Prueba | Las notificaciones de Kairos funcionan | Te llegarán aquí, en este equipo. |

- **Contenido:** títulos de actividades, nombres, fechas y horas. Nunca descripciones ni comentarios.
- **Largo:** cada sistema recorta los textos largos a su manera (dos líneas en Windows y Android, una en el título del iPhone); Kairos recorta antes, con "…".
- **Al tocarla:** se abre lo mismo que el botón del correo.
- **Sin repetirse:** cada notificación tiene su etiqueta, así que una nueva del mismo aviso reemplaza a la anterior en vez de amontonarse.

## Preguntas para Raul

1. **El semanal de la administración.** ¿Una sola notificación con los equipos juntos ("Tus 2 equipos la semana pasada", la recomendada, para que no te lleguen varias a la vez), o una por equipo?
2. **Lugar de "Este equipo".** ¿Arriba de la lista (recomendado, porque es lo primero que hay que hacer) o debajo, junto a las pruebas?
3. **Los textos de la tabla del punto 5.** ¿Te sirven así o quieres cambiar alguno? Por ejemplo, el título del resumen podría ser "Buenos días: 2 atrasadas, 4 para hoy".
4. **El nombre de la sección.** ¿"Avisos" (recomendado) o "Avisos y notificaciones"?

## Aprobación (2026-11-24)

Raul aprobó la maqueta y aceptó lo recomendado en las cuatro preguntas:

1. El semanal de la administración es **una sola** notificación con los equipos juntos ("Tus 2 equipos la semana pasada").
2. "Este equipo" va **arriba** de la lista de avisos.
3. Los textos de la tabla del punto 5 quedan **tal cual**.
4. La sección se llama **"Avisos"**.
