# Atrasadas por actividad, no por fecha (crítica 2, P1)

## Intención

La segunda crítica de diseño (28/40) encontró un problema con datos reales. Una actividad repetitiva que nadie atiende llena Hoy con una fila por cada fecha perdida: 14 tiras idénticas en la captura, y lo de hoy a 2,5 pantallas en el celular. Ponerse al día cuesta un toque o una omisión con motivo por cada fecha.

Raul decidió: **"Me basta con saber que se atrasó y que retome desde hoy."** Las fechas perdidas no son deudas que haya que explicar una por una. Lo que cuenta es que la actividad va atrasada, desde cuándo y cuánto.

## Metas

- Hoy muestra **una sola fila por actividad**, sin importar cuántas fechas se perdieron.
- La fila dice desde cuándo y cuántas fechas lleva sin hacer: "atrasada desde 17 nov · 14 sin hacer".
- Retomar es hacer la fecha que toca. Al marcarla, el atraso deja de mostrarse y no queda nada por limpiar.
- El historial no se falsea: las fechas viejas siguen "sin resolver" en la base, y el Seguimiento y las estadísticas las cuentan como hasta ahora.

## Fuera de alcance

- No se escribe nada en automático. No hay omisiones del revisor ni motivos inventados.
- No se agregan acciones en lote: con una fila por actividad ya no hacen falta.
- No cambia el arrastre por defecto de la regla (`regla.ts:77`).
- No se toca el sentido de "Atrasada" en Calendario y Seguimiento. Es el P2 de la crítica y va aparte.

## Lo que sería un fracaso

- Que una actividad atrasada desaparezca de Hoy sin dejar rastro.
- Que las estadísticas cambien sus cifras.

## Enfoques considerados

- **A. La API de Hoy junta las fechas de cada actividad.** Es la elegida. Es un cambio de solo lectura y deja los datos intactos.
- **B. El revisor nocturno omite las fechas viejas.** Se descartó: inventa datos, ensucia la bitácora y no se deshace limpio.
- **C. Agrupar solo en la interfaz, con "Omitir las anteriores".** Se descartó: sigue pidiendo una acción por cada atraso y los conteos seguirían contando fechas.

## Comportamiento (series que arrastran)

Se llama **racha** a las ocurrencias sin resolver más recientes que siguen sin cortarse, hasta hoy. Se cuentan hacia atrás desde la última ocurrencia anterior o igual a hoy, y la racha se corta en la primera resuelta: completada, omitida o pospuesta.

1. **Si hoy toca la actividad:**
   - Atrasadas no muestra nada de ella.
   - La fila de hoy, en la sección Hoy, lleva el atraso si la racha anterior a hoy no está vacía: `desde` (la fecha más vieja de la racha) y `fechas` (cuántas son).
   - Si la de hoy ya está hecha u omitida, no se muestra atraso: ya retomó.
2. **Si hoy no toca:**
   - Atrasadas muestra una sola fila, la de la fecha más reciente sin resolver, si esa es la última ocurrencia.
   - Esa fila lleva el atraso cuando la racha tiene más de una fecha.
   - Sus acciones resuelven esa fecha.
3. **Si la última ocurrencia antes de hoy ya está resuelta**, las fechas sin resolver anteriores no se muestran. La persona ya retomó.
4. **Las actividades de una sola vez** no cambian: tienen una sola ocurrencia.
5. **Las series que no arrastran** no cambian: desaparecen al pasar su día.
6. **Las pospuestas** a una fecha concreta siguen siendo su propia fila, como hoy. Son un compromiso explícito.

## Contrato

- Cada `Item` de `GET /api/hoy` gana `atraso: {desde: "YYYY-MM-DD", fechas: n} | null`.
- `atrasadas` trae como mucho una fila por serie.
- **Avisos:** el resumen matutino por correo y por push se arma de la misma vista. Ya agrupaba por serie, así que dirá lo mismo que Hoy.

## Interfaz

- **Fila con atraso:** la marca va en ámbar (el color de lo atrasado), con fecha en mono: "atrasada desde 17 nov · 14 sin hacer". Va en la fila de Hoy y en la de Atrasadas. Se cuidan las versiones de celular y oscuro.
- **Frase del encabezado:** "Traes N atrasadas…" cuenta las filas de la sección Atrasadas. Las actividades de hoy con atraso se ven en su fila y no se cuentan dos veces. *Esto lo decidí yo.*
- **Maqueta primero:** se aprueba una maqueta antes de tocar la interfaz, como en la crítica 1.

## Lo que decide quien construya

- Dónde vive exactamente la regla de la racha. El candidato natural es `recurrencia/hoy.rs` (`para_hoy`), con pruebas nativas de cada caso de arriba.
- El orden de Atrasadas sigue siendo "la más antigua primero", por la fecha de la fila que se muestra.
- La redacción fina de la marca, en la maqueta.
