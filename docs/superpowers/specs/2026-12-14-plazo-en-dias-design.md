# Plazo en días para terminar una actividad

## Intención

Hoy cada ocurrencia vive un solo día. Si ese día pasa sin resolverse, al siguiente ya cuenta como atrasada (o sin resolver). Algunas actividades del equipo no son así: empiezan el lunes y se tienen hasta el miércoles para terminar. Marcarlas atrasadas el martes es falso y ensucia Hoy, los avisos y las estadísticas.

Raul decidió:

- Durante el plazo, la actividad aparece en Hoy **cada día** como pendiente, con el dato de cuándo vence.
- Si pasa el plazo sin hacerse, se vuelve atrasada (o sin resolver), como hoy pasa al día siguiente.
- El plazo sirve también para las actividades que se repiten.
- Se cuenta en **días naturales**.
- En el calendario se ve **solo el día que empieza**.

## Metas

- Una actividad con plazo no se marca atrasada ni sin resolver antes de su vencimiento.
- Hoy la muestra cada día del plazo, con "vence mié 16" (o "vence hoy").
- Completarla dentro del plazo cuenta "a tiempo".
- Las actividades que ya existen se comportan igual que antes (plazo 1).

## Fuera de alcance

- Un aviso nuevo de "vence hoy".
- Días hábiles o festivos.
- Extender el plazo de una sola fecha sin tocar las demás: para eso está posponer.
- Mostrar la actividad en cada día del plazo en el calendario.

## Lo que sería un fracaso

- Que una actividad dentro de su plazo aparezca como atrasada en Hoy, en el resumen matutino o en Seguimiento.
- Que dos fechas de la misma actividad estén vivas a la vez por culpa del plazo.
- Que cambien las cifras de las actividades sin plazo.

## Enfoques considerados

- **A. Plazo en días en la serie.** Es el elegido. Un solo dato nuevo; el vencimiento se calcula para cada ocurrencia.
- **B. Fecha límite guardada por ocurrencia.** Se descartó: más datos, casos raros al editar la serie, y posponer ya cubre el ajuste de una sola fecha.
- **C. Actividad de varios días en el calendario.** Se descartó: contradice mostrarla solo el día que empieza.

## Modelo

- Columna nueva `series.plazo_dias INTEGER NOT NULL DEFAULT 1 CHECK (plazo_dias BETWEEN 1 AND 31)`, migración `migrations/0010_plazo_dias.sql`.
- `plazo_dias` cuenta el día de inicio: 3 días = lunes, martes y miércoles.
- **Vencimiento** de una ocurrencia: `vence = fecha_efectiva + (plazo_dias − 1)`.
- `Serie` (recurrencia) gana `plazo_dias: u32`. Con 1, todo se calcula exactamente como hoy.

### Máximo por regla

El plazo no puede alcanzar la siguiente fecha de la serie, así nunca hay dos ocurrencias de la misma serie vivas a la vez. El máximo es el menor hueco entre dos fechas consecutivas de la regla, con tope de 31:

| Regla | Máximo |
| --- | --- |
| Una sola vez | 31 |
| Diaria cada *n* días | *n* |
| Semanal cada *n* semanas en ciertos días | el menor hueco en días entre los días marcados, contando el salto al primer día del siguiente ciclo (7·*n* − lo que abarcan) |
| Mensual (día o posición) cada *n* meses | 28·*n*, con tope 31 |
| Anual | 31 |

Ejemplos: semanal en lunes → 7; lunes y jueves → 3; diaria → 1.

Posponer puede mover una fecha cerca de la siguiente; eso se permite, como hoy.

## Comportamiento

1. **Situación** de una ocurrencia sin resolver:
   - `hoy ≤ vence` → **pendiente**.
   - `hoy > vence` → **atrasada** o **sin resolver**, con la misma regla de hoy (arrastre, ventana de 90 días) pero midiendo desde `vence` en lugar de `fecha_efectiva`.
2. **A tiempo**: completada en o antes de `vence`. Después, "tarde".
3. **Hoy (vista)**: entran las ocurrencias cuya ventana `[fecha_efectiva, vence]` contiene `hoy`. Cuentan en "pendientes para hoy".
4. **Racha de atraso** ("desde 30 nov · 14 días"): `desde` es el `vence` más viejo de la racha; los días se cuentan desde ahí.
5. **Posponer**: cambia `fecha_efectiva`; el vencimiento se recorre y conserva el largo.
6. **Calendario**: la ocurrencia solo aparece en su `fecha_efectiva`.
7. **Estadísticas y cumplimiento**: una ocurrencia es "esperada" cuando `vence ≤ hoy` (hoy se usa `fecha_efectiva ≤ hoy`; una completada por adelantado tampoco cuenta todavía, igual que ahora). Una que vence el miércoles no cuenta el lunes. "Necesitan atención" del resumen semanal usa la misma regla y reporta el `vence` más viejo.
8. **Vista previa de la regla** (`POST /api/series/vista-previa`): además de las fechas, devuelve `plazo_maximo` de esa regla. El formulario lo usa para la ayuda y la validación local; el cálculo del máximo vive solo en el API.
9. **Filtros de Seguimiento** (`a_tiempo`, `tarde`, `atrasada`, `sin_resolver`): usan `vence`.

## Contrato

- `POST /api/series` y `PUT /api/series/:id` aceptan `plazo_dias` (opcional, por omisión 1). Fuera de 1–31 o por encima del máximo de la regla → 422 con `campo: "plazo_dias"` y un mensaje que dice el máximo ("Hasta 7 días: la siguiente es el lunes 21").
- Toda ocurrencia que devuelve la API (`Item` en Hoy, calendario, detalle, historial) trae `vence` (fecha `AAAA-MM-DD`) y `plazo_dias`. Con plazo 1, `vence` es igual a `fecha_efectiva`.
- El detalle de la serie trae `plazo_dias`.
- MCP:
  - `crear_pendiente` y `editar_pendiente` aceptan `plazo_dias` o, para las de una sola vez, `fecha_limite` (se convierte a días; no se aceptan los dos).
  - `pendientes_de_hoy` incluye las que están dentro de su plazo y devuelve `vence`.
  - `pendientes_atrasados` usa `vence`.
- Avisos: el resumen matutino lista las de dentro del plazo con "vence mié 16"; "Necesitan atención" usa `vence`. Siguen sin incluir descripción, comentarios ni subtareas.

## Interfaz

- **Formulario, grupo "Cuándo"**:
  - Si se repite: campo numérico "Días para terminarla" (1 por omisión) con ayuda del máximo de la regla elegida.
  - Si es de una sola vez: "Fecha límite (opcional)"; vacía = el mismo día. No puede ser anterior a la fecha de inicio ni pasar de 31 días.
  - "Próximas fechas" muestra el plazo: "lun 14 dic → mié 16 dic".
  - Validación local con el mismo máximo que la API; el error va junto al campo y recibe el foco según el orden del formulario.
- **Hoy**:
  - El día que empieza, el registro muestra la hora como hoy (o "—").
  - Los días siguientes, "vence mié 16"; el último, "vence hoy" en negritas sin color de aviso.
  - En celular va en la línea corta del registro (`.tira__registro-corto`).
  - El nombre accesible de la casilla incluye el vencimiento: "Entregar el informe, vence el miércoles 16".
- **Calendario**: solo en su día de inicio, con el dato "hasta mié 16" cuando el plazo es de más de un día.
- **Detalle**: línea "Plazo: lun 14 → mié 16 dic" cuando el plazo es de más de un día.
- **Seguimiento (historial)**: muestra "vence mié 16" cuando el plazo es de más de un día.

## Pruebas

- **Rust (recurrencia)**: situación antes, en y después del vencimiento; a tiempo y tarde; racha desde el vencimiento; posponer recorre el plazo; máximo por cada tipo de regla (incluido semanal con varios días e intervalo); plazo 1 da los mismos resultados que antes.
- **Rust (configuración)**: la migración agrega la columna con su valor por omisión.
- **Integración del API**: crear y editar con plazo; 422 por encima del máximo; Hoy incluye la ocurrencia del lunes el martes y el miércoles, y el jueves la trae como atrasada.
- **MCP**: `crear_pendiente` con `plazo_dias` y con `fecha_limite`; `pendientes_de_hoy` devuelve `vence`.
- **Web**: formulario (campo según la regla, máximo, error y foco), Hoy ("vence mié 16" y "vence hoy"), calendario ("hasta"), detalle (línea de plazo).
- **Punta a punta**: una actividad lunes → miércoles sigue pendiente el martes y pasa a atrasada el jueves.

## Despliegue

- Correr `npm run migrar:remoto` antes de `npm run desplegar` y `npm run desplegar:mcp`.
- La columna tiene valor por omisión: el código anterior sigue funcionando con la base migrada.
