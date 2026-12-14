# "Atrasada" con un solo sentido y bitácora con nombres (crítica 2, P2)

## Intención

La segunda crítica de diseño (`.impeccable/critique/2026-12-01T19-36-08Z__web-src.md`) señaló dos problemas de lenguaje:

- **"Atrasada" significa cosas distintas según la pantalla.**
  - En Hoy (desde la 1.5.2) es lo que todavía pide atención.
  - En el Calendario, el Seguimiento y el detalle es cualquier fecha pasada sin hacer, aunque Hoy ya no la muestre.
  - Resultado: el ámbar dice "atiéndeme" de cosas que nadie va a pedir.
- **La bitácora habla en números:** "creó la categoría n.º 3 del equipo n.º 2", "la actividad n.º 12".
  - La administradora tiene que traducir cada entrada.
  - Las entradas de sesión (unas 60) entierran los cambios.

Raul decidió que **una fecha pasada que no se hizo y que ya no pide atención diga "Sin resolver", sin ámbar.** Para la bitácora eligió que **el servidor ponga los nombres** (enfoque A).

## Metas

- **"Atrasada" (ámbar, reloj hacia atrás) solo para las fechas de la racha actual de una serie que arrastra.** Son las que Hoy junta en su fila "N fechas sin hacer", incluida la que se muestra.
- **"Sin resolver" para cualquier otra fecha pasada sin hacer:**
  - de series que no arrastran;
  - anteriores a la última vez que se retomó;
  - fuera de la ventana de 90 días.
  - Va en tinta normal, con un glifo propio que no sea ámbar.
- **El mismo estado en todas las pantallas que lo muestran:**
  - el Calendario (Día, Semana, Mes y su resumen "2 hechas, 1 atrasada…");
  - el historial del detalle y su tarjeta;
  - el Historial de Seguimiento y su filtro de estado;
  - el Excel y el PDF.
- **Bitácora:**
  - cada equipo, categoría, cuenta y actividad que menciona una entrada sale con su nombre actual;
  - "n.º" solo cuando lo nombrado ya no existe;
  - un filtro rápido "Solo cambios" (todo menos las sesiones);
  - "Entrada rechazada" deja de parecer un enlace (negrita con el icono de alerta, sin subrayado).

## Fuera de alcance

- **Estadísticas no cambia sus cifras.** "Siguen sin resolver" sigue contando todo lo que no se hizo, atrasado o no, que es lo correcto para medir cumplimiento.
- **No se escribe nada en la base.** El estado se calcula al leer.
- **Nada de lo demás de la crítica:**
  - Administración ordenada (P2-c);
  - el ruido de fila (P3);
  - los pendientes de la crítica 1.

## Lo que sería un fracaso

- Que una fecha salga "Atrasada" en el Calendario y Hoy no la cuente en ninguna fila, o al revés.
- Que la bitácora muestre un nombre equivocado, por ejemplo el de otra cosa con el mismo número.
- Que la bitácora deje ver algo a quien no debe. Hoy solo la ve la administración, y eso no cambia.

## Enfoques

- **"Atrasada" / "Sin resolver":** hay una sola forma sensata, en el servidor.
  - El servidor usa la misma racha de la 1.5.2 (`recurrencia/hoy.rs`) y la convierte en un estado nuevo, `sin_resolver`, de `SituacionItem`.
  - La interfaz no puede decidirlo, porque no conoce la racha.
- **Bitácora:**
  - **A. Elegido:** el servidor pone los nombres.
  - **B. Descartado:** que la interfaz cargue equipos, categorías y títulos. Son más peticiones y no tendría los nombres de lo ya borrado.

## Comportamiento

### Situación de una ocurrencia pasada sin resolver

- **Atrasada:** la serie arrastra y la fecha está en la racha actual, tal como la define la 1.5.2:
  - desde la última ocurrencia anterior o igual a hoy;
  - hacia atrás;
  - cortada en la primera resuelta (completada, omitida o pospuesta).
- **Sin resolver:** cualquier otra fecha anterior a hoy que no está resuelta.
- **Sin cambios:**
  - la de hoy sigue "Pendiente";
  - las resueltas siguen como están;
  - una pospuesta vencida sigue "Atrasada", porque Hoy la muestra suelta y pide atención.

### Seguimiento

- El filtro de estado gana la opción "Sin resolver" junto a "Atrasada".
- Los textos y glifos del Historial, el Excel y el PDF usan los dos estados.

### Contrato

- `situacion` en `Item` y en las filas de búsqueda y reporte acepta `"sin_resolver"`.
- `?estado=sin_resolver` en los filtros.
- La bitácora agrega a cada entrada los nombres que menciona. Por ejemplo, un objeto `nombres` con `equipo`, `categoria`, `cuenta` y `actividad`. La forma exacta la decide quien construya. Cada nombre es `null` si lo nombrado ya no existe.

### Interfaz

- **Glifo y forma visual de "Sin resolver":** el ámbar y el reloj hacia atrás quedan solo para "Atrasada". "Sin resolver" lleva un glifo propio en tinta, con la palabra al lado.
- **Maqueta primero:** el glifo, el resumen del día en el Mes y la bitácora con "Solo cambios" se aprueban en una maqueta antes de tocar `web/src`.

## Lo que decide quien construya

- **Dónde se reclasifica:** el candidato es una función del motor que devuelva las fechas de la racha actual de una serie, usada por `armar_hoy`, `armar_calendario`, el detalle y la búsqueda.
- **Cómo se buscan los nombres de la bitácora:** con una consulta por página que junte equipos, categorías, cuentas y títulos de series a partir de los identificadores de las 50 entradas.
- **La redacción fina, en la maqueta.**
