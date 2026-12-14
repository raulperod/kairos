# Maqueta de la fase 4 (Kairos 1.3: avisos por correo)

Maqueta de los correos de aviso y de la sección "Avisos" de Mi cuenta, para que Raul la
apruebe antes de programar las plantillas (Tarea 6) y la pantalla (Tarea 10). No rediseña:
lleva "la charola de kárdex" (`DESIGN.md`) al correo y agrega un interruptor.

## Cómo abrirla

- **Página completa:** doble clic en `index.html`; no necesita red. La barra oscura de arriba es de la maqueta. Ahí eliges el tema, la vista (celular a 375 px o escritorio), las fuentes y saltas a cada sección. Los interruptores y los minutos responden.
- **Texto plano dentro de la página:** solo se ve con un servidor local, por ejemplo `python -m http.server` desde la raíz y luego `http://localhost:8000/docs/maqueta/fase-4/`. Sin servidor, abre los `.txt` directamente.
- **Cada correo suelto:** está en `correos/` y se abre con doble clic. Así se ve en un navegador; en un cliente de correo puede variar un poco.
- **Parámetros:** acepta `index.html#solo=avisos&vista=escritorio&tema=oscuro`. `solo` puede ser `correos`, `avisos` o `piezas`. Con `&captura` se quita la barra de la maqueta.

Archivos:

- `correos/*.html` y `correos/*.txt`: los seis correos, en HTML y en texto plano. Son la referencia de la Tarea 6.
- `maqueta.css`: importa `../fase-3/maqueta.css`, que trae las fases 2 y 1 y los tokens, y agrega solo lo nuevo:
  - Una copia de producción de Mi cuenta.
  - El interruptor.
  - La lista de avisos.
  - Los minutos y la hora.
  - Los estados.
- `index.html`: tres secciones con datos de ejemplo neutros. Usa el Equipo Sistemas, el Equipo Soporte y el martes 17 de noviembre de 2026, como en las fases 2 y 3. Ningún dato sale de algo que la API no dé:
  - Las líneas de los correos salen de `ResumenDia`, `SemanalEquipo` y `AvisoActividad`, de la Tarea 3.
  - La sección Avisos sale de `Preferencias`, de la Tarea 1.
- `capturar.mjs` y `capturas/`: las capturas se hacen con Playwright y Edge, como en la fase 3. Se corre desde la raíz con `node docs/maqueta/fase-4/capturar.mjs` y produce 20 imágenes:
  - Cada correo a 375 y 600 px.
  - La sección y sus estados a 375 y 1 280 px, en claro y en oscuro.

Ningún token nuevo ni color nuevo.

## Qué muestra cada sección

| Sección | Qué se ve |
|---|---|
| A · Correos | Los seis correos, en HTML al lado de su texto plano y con su asunto: resumen del día de Iván, nueva asignación para Paola, semanal del Equipo Sistemas para Andrés, semanal de dos equipos para Marta (administradora), aviso previo de 15 minutos y correo de prueba. |
| B · Avisos | B1: Andrés, jefe, en escritorio, recién guardado. Tiene el resumen a las 07:30, la asignación y el semanal encendidos, y el previo apagado. B2: Iván, miembro, en celular, con el resumen a las 08:15 y el previo de 15 minutos recién encendido, sin guardar. No ve el semanal. |
| C · Estados | Cargando, no se pudieron cargar, guardando y no se guardaron. El correo de prueba enviando, enviado, en espera y con fallo. |

## Decisiones de diseño

### 1. El correo es una hoja de la charola

Cada correo repite la vista Hoy en papel:
- **Arriba:** la palabra "Kairos" y la fecha tecleada.
- **Hoja:** abre con la frase de resumen ("Traes **2 atrasadas** y **4 pendientes** para hoy.").
- **Grupos:** separadores con pestaña que llevan las tiras. La hora va tecleada al margen y lo atrasado lleva "desde vie 13".
- **Ámbar:** solo en Atrasadas, como en la aplicación.
- **Final:** un solo botón y un pie que dice por qué te llega y lleva a "Cambiar mis avisos".

Así quien abre Kairos después del correo encuentra lo mismo en el mismo orden.

### 2. Hecho para clientes de correo

- **Estructura:** tablas y estilos en línea, 600 px como máximo y una sola columna. En celular se reducen los márgenes y se quitan las barras del semanal.
- **Sin imágenes:** Gmail quita el SVG incrustado y la especificación no admite imágenes externas, así que la marca va como **texto** en la tinta impresa (pregunta 2).
- **Colores:** van en hexadecimal. Las reglas semitransparentes se aplanan sobre la tarjeta, porque varios clientes no leen `rgba` ni variables.
- **Fuentes:** la pila empieza por Atkinson Hyperlegible, que casi nadie tendrá instalada, y cae en Segoe UI, Roboto o Helvetica. Los registros caen en Consolas o Menlo.
- **Texto previo:** cada correo trae un texto oculto que la bandeja muestra junto al asunto, por ejemplo "2 atrasadas y 4 para hoy. Lo primero, a las 08:00: …".
- **Accesibilidad:** las tablas son `role="presentation"`, el idioma es español y los botones dicen a dónde llevan.

### 3. Qué dice cada correo

- **Resumen:** primero lo atrasado, con desde cuándo (la fecha original más vieja sin resolver), y luego lo de hoy. Las que tienen hora van primero, con su hora. Es el mismo orden de Hoy.
- **Asignación:**
  - Dice quién te la dejó, el título, cuándo empieza (fecha y hora) y cómo se repite en una palabra ("Semanal").
  - El botón abre el detalle en esa fecha.
  - Una reasignación usa el mismo correo y nombra a quien hizo el cambio.
- **Semanal:**
  - Una frase con el porcentaje y la comparación ("5 puntos más que la semana anterior (84 %)").
  - Por persona, de peor a mejor, con su barra (lo lleno es el porcentaje, en tinta de sello) y sus atrasadas en ámbar. Quien no tuvo nada que contar dice "sin datos", con una barra punteada.
  - "Necesitan atención", hasta 10 líneas: atrasada desde una fecha, omitida N veces o terminada tarde N veces.
  - El botón abre Estadísticas con esa semana ya filtrada.
- **Semanal de la administración:** un solo correo. Arriba un índice con el porcentaje de cada equipo y luego una sección por equipo con la misma forma.
- **Previo:** "En 15 minutos, a las **08:00**, te toca:" y la tira de esa actividad.
- **Prueba:** confirma que llega, qué avisos tienes encendidos y qué hacer si cayó en spam.

Ninguno lleva descripción, comentario, motivo, notas ni subtareas.

### 4. Modo oscuro de Gmail y Outlook

Los correos declaran solo tema claro (`color-scheme: light only`):
- **Apple Mail:** lo respeta.
- **Gmail en el celular y Outlook:** invierten los colores por su cuenta y no se puede impedir. Por eso el fondo es la charola y no blanco, el texto es tinta casi negra y el ámbar va siempre con su palabra. Al invertirse, la charola queda gris oscuro, la tinta clara y el ámbar café, y cada par conserva el contraste.

Esto no se puede comprobar sin clientes reales. Queda para el correo de prueba real de la Tarea 7, en Gmail del celular y en Outlook.

### 5. La sección "Avisos" de Mi cuenta

- **Lugar:** va justo bajo los datos de la persona, antes de la verificación en dos pasos, porque es lo que más se va a tocar (pregunta 4).
- **Renglones:** cada aviso tiene su nombre, una línea que dice cuándo llega y el interruptor a la derecha.
  - El interruptor es una pestaña que se corre, con los radios del sistema, no una píldora. Encendido lleva palomita, así que no se lee solo por el color.
  - Encendido, el resumen muestra su hora y el previo sus minutos. Apagado, ese ajuste se oculta, pero lo elegido se conserva.
- **Hora:** son dos listas nativas en 24 h, horas y minutos de 5 en 5, en mono. El campo de hora del navegador muestra "07:30 a. m." en es-MX y no se puede cambiar (pregunta 3).
- **Minutos del previo:** cuatro botones de 44 px con la forma de los atajos del periodo de Seguimiento.
- **Semanal:** lleva la etiqueta "Jefes y administración" y un miembro no lo ve. El jefe lee "a tu equipo" y la administración "a cada equipo".
- **Guardar:** hay un botón "Guardar avisos", porque la API recibe las seis preferencias juntas (pregunta 5). Al lado, el estado: "Tienes cambios sin guardar" o "Guardado a las 10:42".
- **Correo de prueba:** va debajo, tras una regla punteada. Mientras sale dice "Enviando…" y conserva el foco, como "Descargar PDF". Enviado, avisa que puede tardar y desde qué hora puedes pedir otro (uno cada 10 minutos).
- **Errores:** dicen qué pasó y qué hacer. Al fallar el guardado, lo que elegiste se queda en pantalla.

## Preguntas para Raul

1. **Asunto del resumen.** La especificación muestra "(4 actividades)" junto a "Atrasadas (2)" y "Hoy (4)", así que no queda claro qué se cuenta.
   - La maqueta cuenta todo: "Tu día — martes 17 nov (6 actividades)".
   - La alternativa es "Tu día — martes 17 nov: 2 atrasadas, 4 para hoy".
   - Recomiendo la alternativa: el asunto ya dice lo urgente.
2. **La marca en el correo.**
   - Texto "Kairos" en tinta impresa, como en la maqueta, que es lo que recomiendo.
   - O el logotipo como imagen PNG incrustada en el correo. No es una imagen externa, pero algunos clientes la muestran como adjunto y sube el tamaño.
3. **Hora del resumen.** ¿Dos listas en 24 h (recomendado) o el campo de hora del navegador, que muestra "a. m." y "p. m."?
4. **Lugar de la sección.** ¿Bajo tus datos (recomendado) o al final de Mi cuenta?
5. **Guardar.**
   - Con un botón "Guardar avisos", como en la maqueta, que es lo que recomiendo.
   - O al instante, en cada cambio. Es un paso menos, pero cambiar la hora con dos listas mandaría dos guardados.
6. **Palabra del semanal.** Por persona y en "Necesitan atención" dice "atrasadas", como en la especificación. En la pantalla de Estadísticas la misma cifra se llama "sin resolver". ¿"atrasadas" (recomendado, se entiende mejor en un correo) o "sin resolver" (igual que la pantalla)?

## Aprobación (2026-11-17)

Raul aprobó la maqueta y aceptó lo recomendado en las seis preguntas:

1. El asunto del resumen dice qué trae: "Kairos · Tu día — martes 17 nov: 2 atrasadas, 4 para hoy" (sin atrasadas: "Tu día — martes 17 nov: 4 para hoy").
2. La marca va como texto "Kairos" en la tinta impresa; sin imagen.
3. La hora del resumen con dos listas en 24 h.
4. La sección "Avisos por correo" va bajo los datos de la persona.
5. Se guarda con el botón "Guardar avisos".
6. El semanal dice "atrasadas".
