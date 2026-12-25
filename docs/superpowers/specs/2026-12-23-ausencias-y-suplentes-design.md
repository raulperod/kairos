# Ausencias y suplentes

## Intención

Cuando alguien del equipo sale de vacaciones o se incapacita, sus actividades recurrentes se siguen generando. Se le atrasan, ensucian su Hoy al regresar y le cuentan como incumplimiento en Seguimiento, y lo que sí tenía que hacerse en esos días nadie lo ve. Hoy la única salida es pausar o reasignar actividad por actividad, y deshacerlo al regreso.

Una **ausencia** es un periodo en el que una persona no trabaja. Durante ese periodo, lo que lleva ella sola queda **pausado** por omisión, y el jefe escoge qué actividades **cubre una suplente**, actividad por actividad.

Raul decidió:

- Por omisión se pausa todo lo que lleva sola la persona ausente; en cada ausencia se escoge qué cubre una suplente.
- Una suplente **por actividad**, con un atajo para poner a la misma persona en todas.
- La registra un jefe o la administración (queda aprobada al momento), **o** la pide la propia persona y su jefe la aprueba o la rechaza.
- Lo que cubre la suplente cuenta en las cifras **de la suplente**, en una línea aparte "como suplente", para distinguir su trabajo propio de lo cubierto.
- Se calcula al vuelo, como las pausas: no se guardan ocurrencias por adelantado.
- La sección va en Administración.

## Metas

- Durante una ausencia aprobada, a la persona ausente no se le generan fechas de lo que lleva sola, salvo las cubiertas, que pasan a su suplente.
- Nada de lo pausado le cuenta a nadie: no es esperada, no es atraso y no rompe rachas.
- La suplente ve, resuelve y responde por las fechas cubiertas, y solo por esas.
- Cancelar, acortar o cambiar suplencias se refleja solo, sin datos que limpiar.
- Las actividades y las cifras de quien no tiene ausencias no cambian.

## Fuera de alcance

- Pedir o aprobar ausencias por el MCP (queda de solo lectura para esto).
- Ausencias de medio día o por horas.
- Días hábiles y festivos.
- Tipos de ausencia (vacaciones, incapacidad, permiso) y saldos de días.
- Cubrir actividades compartidas (a cargo de varias personas o del equipo entero).
- Ausencias en el pasado.

## Lo que sería un fracaso

- Que una fecha pausada aparezca como atrasada o sin resolver en Hoy, en un aviso o en Seguimiento.
- Que una fecha cubierta no la vea nadie o la vean dos personas como propia.
- Que la suplente pueda resolver fechas de la actividad fuera de la suplencia.
- Que cancelar o acortar una ausencia en curso cambie las cifras de los días ya pasados.
- Que cambien las cifras de quien no tiene ausencias.

## Enfoques considerados

- **A. Calculada al vuelo, como las pausas.** Es el elegido. Dos tablas nuevas; el cálculo trata una ausencia sin suplencia como una pausa más y marca las fechas cubiertas. Cancelar o editar no tiene casos raros porque nada se guarda por adelantado.
- **B. Al aprobar, crear pausas y cortar las series cubiertas.** Se descartó: parte cada actividad cubierta en tres pedazos, cancelar obliga a deshacer cortes, una edición durante la ausencia toca solo un pedazo y no hay dónde guardar "como suplente".
- **C. Al aprobar, crear las ocurrencias cubiertas.** Se descartó: rompe la regla de que una fila de `ocurrencias` solo existe cuando pasó algo, y cambiar la regla o las fechas deja filas huérfanas.

## Modelo

Migración nueva `migrations/0011_ausencias.sql`:

```sql
CREATE TABLE ausencias (
  id INTEGER PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios (id),
  desde TEXT NOT NULL,          -- día local YYYY-MM-DD, incluido
  hasta TEXT NOT NULL,          -- día local YYYY-MM-DD, incluido
  estado TEXT NOT NULL CHECK (estado IN ('solicitada', 'aprobada', 'rechazada', 'cancelada')),
  nota TEXT,                    -- de quien la pide o registra, hasta 500 caracteres
  motivo_rechazo TEXT,          -- hasta 500 caracteres
  creada_por INTEGER NOT NULL REFERENCES usuarios (id),
  creada_en TEXT NOT NULL,
  decidida_por INTEGER REFERENCES usuarios (id),
  decidida_en TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  actualizada_en TEXT NOT NULL
);
CREATE INDEX idx_ausencias_usuario ON ausencias (usuario_id, desde);

CREATE TABLE suplencias (
  id INTEGER PRIMARY KEY,
  ausencia_id INTEGER NOT NULL REFERENCES ausencias (id) ON DELETE CASCADE,
  serie_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
  suplente_id INTEGER NOT NULL REFERENCES usuarios (id),
  desde TEXT NOT NULL,          -- día local, dentro de la ausencia
  hasta TEXT NOT NULL           -- día local, dentro de la ausencia
);
CREATE INDEX idx_suplencias_ausencia ON suplencias (ausencia_id, serie_id);
CREATE INDEX idx_suplencias_suplente ON suplencias (suplente_id);
```

Una suplencia cubre una serie en un tramo de la ausencia (`desde`..`hasta`); los tramos de una misma serie en una ausencia no se enciman. Las fechas de la ausencia que no caen en ningún tramo de la serie quedan pausadas. Al aprobar, cada suplencia abarca la ausencia entera; los tramos aparecen solo al cambiar suplencias de una ausencia en curso. Las fechas son días locales de `America/Hermosillo`, como en el resto de Kairos.

### Reglas

- **Duración:** de 1 a 90 días, `desde` ≤ `hasta`.
- **Nada en el pasado:** `desde` no puede ser anterior a hoy al crear. Una ausencia aprobada que ya empezó solo puede acortarse (`hasta` ≥ ayer) o cancelarse; su `desde` no cambia.
- **Sin encimarse:** una persona no puede tener dos ausencias `solicitada` o `aprobada` que se crucen.
- **A qué afecta:** solo a las series que lleva **la persona ausente sola**: no eliminadas, sin `para_equipo` y con exactamente un responsable, ella. Incluye las personales. Las compartidas no cambian.
- **La suplente:** del mismo equipo que la persona ausente en `desde`, activa, distinta de ella, y sin ausencia `aprobada` que se cruce con el periodo al guardar.
- **Suplente que después se ausenta:** si a una suplente se le aprueba una ausencia que se cruza con una suplencia suya, esa suplencia no aplica en los días que se cruzan (esas fechas quedan pausadas) y la pantalla de la ausencia original lo señala para que el jefe escoja otra suplente.
- **Lo que ya traía atrasado** la persona antes de su ausencia se queda con ella.
- **Quién hace qué:**
  - Jefe: registra, aprueba, rechaza, edita y cancela las ausencias de los miembros de su equipo.
  - Administración: lo mismo con cualquier persona, incluidos los jefes.
  - La persona: pide la suya (queda `solicitada`) y la retira mientras siga `solicitada`.
  - Nadie aprueba ni registra como aprobada su propia ausencia. Un jefe que registra una para sí mismo la deja `solicitada` para la administración.
- **Huella:** cada acción va a la bitácora de auditoría.

## Comportamiento

### La regla de fondo

Todo sigue a la **fecha original** de cada ocurrencia. Si cae dentro de una ausencia aprobada de la titular de una serie que lleva sola, la ocurrencia queda pausada o cubierta, según haya suplencia. Si cae fuera, es de la titular como siempre. De ahí salen los casos de borde:

- **Plazo en días:** una ocurrencia que nace antes de la ausencia y vence dentro de ella es de la titular. Una que nace dentro queda pausada o cubierta durante todo su plazo.
- **Posponer:** una fecha cubierta que la suplente pospone para después del regreso sigue siendo de la suplente.
- **Atrasos:** una fecha cubierta sin resolver aparece en las atrasadas de Hoy **de la suplente**, aunque la ausencia ya haya terminado, hasta que se resuelva. No regresa a la titular.

### Cálculo

Al cargar para Hoy, el calendario, Seguimiento, el detalle o un aviso, además de series, pausas y ocurrencias se cargan:

- las ausencias `aprobada` de los responsables de las series cargadas que se cruzan con el rango;
- sus suplencias;
- con alcance de una persona, también las series que esa persona cubre como suplente en el rango, aunque no sea responsable.

En el índice que agrupa las pausas por serie (`api/src/actividades/vista.rs`, `Indice`):

- **Sin suplencia:** la ausencia entra como una pausa más (`desde`..`hasta`), solo en memoria. El motor ya no genera fechas en una pausa.
- **Con suplencia:** las fechas se generan normal y cada ocurrencia con fecha original en el periodo se marca cubierta por la suplente. Eso decide:
  - **Quién la ve:** la suplente, en su Hoy y su calendario, con `cubre_a`. No aparece en el Hoy de la titular. El jefe la ve en el equipo como "Ana cubre a Laura".
  - **Quién la resuelve:** la suplente puede completar, posponer, omitir, comentar y reabrir solo las fechas cubiertas. El permiso de resolver pasa a decidirse también por fecha. La titular no resuelve fechas cubiertas. El jefe sigue sin resolver por su gente.
  - **Quién la puede ver en detalle:** la suplente puede ver la serie mientras tenga una suplencia en ella, y después, por las fechas que cubrió.
  - **A quién cuenta:** a la suplente, en su línea "como suplente". A la titular no.

### Cambios a una ausencia

- **Acortar:** mueve `hasta`. Las fechas que quedan fuera vuelven solas a la titular.
- **Aprobar tarde:** aprobar una solicitud cuyo `desde` ya pasó la hace empezar el día en que se aprueba. Los días anteriores no se pausan ni cambian sus cifras: lo que la persona traía atrasado sigue con ella. Quien aprueba no puede fecharla hacia atrás, y desde ese momento se trata como una ausencia que empieza hoy: solo se acorta o se cancela.
- **Cancelar antes de que empiece:** `estado = 'cancelada'`.
- **Cancelar ya empezada:** `hasta = ayer`. Lo hecho sigue contando a la suplente. Si empezó hoy, queda `cancelada`.
- **Cambiar o quitar una suplencia:** aplica de hoy en adelante. En una ausencia que no ha empezado se reemplaza el tramo. En una en curso, el tramo vigente se cierra en ayer y, si hay suplente nueva, se abre otro desde hoy. Las fechas anteriores a hoy siguen siendo de quien las cubría, incluidas las atrasadas. Solo se cambian suplencias de una ausencia que no ha terminado.
- **Acortar y tramos:** al acortar, los tramos se recortan al nuevo `hasta` y se borran los que quedan enteros fuera.
- **Editar la serie durante la ausencia:** la suplencia sigue a la serie. Un corte desde una fecha crea una serie nueva: los tramos de suplencia desde la fecha del corte **pasan** a la serie nueva si esta sigue a cargo solo de la titular, y se cierran en la víspera del corte si no.
- **Guardar después de un corte:** volver a guardar las suplencias tal como las muestra la pantalla no cambia nada. El tramo de la serie anterior sigue cerrado en la víspera del corte, el de la serie nueva sigue desde el día del corte y la bitácora no lo registra como un cambio de suplencias.

## Contrato

Rutas nuevas; errores con los mensajes y la forma de los demás (`422` con campo, `403`, `404`, `409`).

| Ruta | Qué hace | Quién |
|---|---|---|
| `GET /api/ausencias?equipo=…` o `?usuario=…` | Lista con estado, fechas, nota, quién la creó y decidió, y resumen (`cubiertas`, `pausadas`). Sin parámetros, las propias | Jefe y administración en su alcance; la persona, las suyas |
| `POST /api/ausencias` | `{usuario_id, desde, hasta, nota?, suplencias?: [{serie_id, suplente_id}]}`. Crea `aprobada` si el actor puede aprobarla, `solicitada` si es la propia persona (o un jefe para sí mismo). Una solicitada no lleva suplencias | Todos, según las reglas |
| `GET /api/ausencias/:id/actividades` | Series que lleva sola la persona y que tienen al menos una fecha en el periodo: id, título, categoría, número de fechas y suplente actual (o `null`). Más el número de las que no tienen fechas en el periodo | Jefe y administración |
| `PUT /api/ausencias/:id` | `{version, desde?, hasta?, nota?, suplencias: [{serie_id, suplente_id}], aprobar?: true}`. Aprueba una solicitada o edita una aprobada. `suplencias` es la lista completa de cómo queda **de hoy en adelante**; el servidor arma los tramos | Jefe y administración |
| `POST /api/ausencias/:id/rechazar` | `{version, motivo?}` | Jefe y administración |
| `POST /api/ausencias/:id/cancelar` | `{version}`. Cancela o acorta a ayer. La persona solo retira una `solicitada` | Jefe, administración; la persona |

- Una `version` vieja responde `409` "Alguien más la cambió; vuelve a cargarla".
- Las rutas existentes no cambian de forma. Agregan:
  - `cubre_a` (nombre de la titular, o `null`) en cada fila de Hoy, el calendario, el detalle y el historial de Seguimiento;
  - `ausente_hasta` (fecha o `null`) en `GET /api/hoy`;
  - `ausencias_por_revisar` (número) en `GET /api/hoy` para jefes y administración;
  - en las estadísticas por persona, `como_suplente` (un `Resumen`, o `null` si no cubrió nada en el periodo).

## Interfaz

### Administración > Ausencias (jefes y administración)

- **Por revisar:** solicitudes pendientes con persona, fechas y nota; botones *Revisar* (abre suplencias) y *Rechazar* (motivo opcional).
- **Próximas y en curso:** aprobadas que no han terminado, con "8 pausadas · 3 cubiertas", *Editar* y *Cancelar*.
- **Anteriores:** terminadas, rechazadas y canceladas, plegado.
- **Registrar ausencia:** persona, desde, hasta y nota; sigue a la pantalla de suplencias.

### Pantalla de suplencias

```
Ausencia de Laura · lun 5 – vie 16 de enero
Poner a [ Ana ▾ ] en todas

Reporte diario de caja      10 fechas   [ Ana       ▾ ]
Conciliación semanal         2 fechas   [ Pausada   ▾ ]
Cierre de mes                1 fecha    [ Luis      ▾ ]
Otras 5 actividades no tienen fechas en estos días.
                                        [ Aprobar ]
```

- Cada selector ofrece "Pausada" (por omisión) y las personas que pueden ser suplentes.
- Una suplencia que ya no aplica (la suplente se ausentó) se señala en su fila.
- El botón dice *Aprobar* en una solicitada y *Guardar* en una aprobada.
- En celular, cada fila apila el título y el selector, con áreas táctiles de 44 px.

### Mi cuenta > Mis ausencias

Lista de las propias con su estado y, si se rechazó, el motivo. Botón *Pedir ausencia* (desde, hasta, nota con el aviso de no capturar datos sensibles) y *Retirar* en las solicitadas.

### Hoy

- **La persona ausente:** nota sobria "Estás ausente hasta el vie 16. Tus actividades están pausadas o las cubre alguien más." Debajo, lo atrasado de antes.
- **La suplente:** las fechas cubiertas, mezcladas con lo suyo, con la línea "Cubre a Laura" en la fila (texto, no solo color).
- **Jefe o administración con solicitudes:** una línea arriba, "1 solicitud de ausencia por revisar", que lleva a Administración > Ausencias.

### Calendario, detalle y Seguimiento

- Calendario de la titular: los días de su ausencia llevan la marca "Ausente".
- Detalle de una actividad cubierta: las fechas del periodo dicen "La cubre Ana".
- Seguimiento, cifras por persona: debajo de cada persona con suplencias en el periodo, una línea "como suplente" con sus conteos. Excel y PDF la incluyen.

## Avisos

Usan los canales y los interruptores que ya existen (correo y push):

- **Al jefe** (o a la administración, si la pide un jefe): "Laura pidió ausencia del 5 al 16 de enero". Con el interruptor de asignaciones.
- **A la persona:** al aprobarse o rechazarse. Con el interruptor de asignaciones.
- **A cada suplente:** al aprobar o cambiar suplencias, "Cubrirás 2 actividades de Laura del 5 al 16 de enero". Con el interruptor de asignaciones.
- **Resumen del día y recordatorio previo:** los de la suplente incluyen lo cubierto. A la persona ausente no se le mandan durante su ausencia.
- **Semanal del jefe** (y el de la administración): lista las ausencias aprobadas que tocan la semana que empieza ese lunes, no la semana que revisa, que es la que ya pasó.

## MCP

Solo de lectura en esto. `pendientes_de_hoy`, `pendientes_atrasados`, `buscar_pendientes` y `detalle_pendiente` devuelven `cubre_a`. La IA resuelve las fechas cubiertas como cualquier pendiente de la persona, porque pasa por los mismos permisos. Sin herramientas nuevas.

## Bitácora

Acciones nuevas: `ausencia.solicitar`, `ausencia.registrar`, `ausencia.aprobar`, `ausencia.rechazar`, `ausencia.editar` (fechas o suplencias), `ausencia.cancelar` y `ausencia.retirar`. El `detalle` guarda persona, fechas y, cuando aplica, suplencias (`[{serie_id, suplente_id}]`). Las frases de Administración > Bitácora las describen: "Aprobó la ausencia de Laura del 5 al 16 de enero (3 cubiertas, 8 pausadas)".

## Pruebas

- **Rust:**
  - bordes de fecha (día que empieza, que termina y el siguiente; 23:30 de Hermosillo);
  - plazo en días que cruza el inicio;
  - pausada sin esperada, sin atraso y sin romper racha;
  - cubierta en el Hoy de la suplente y no en el de la titular, atrasada después del fin, pospuesta;
  - compartidas sin cambios;
  - acortar y cancelar en curso;
  - estadísticas de titular, suplente ("como suplente") y totales del equipo;
  - permisos de resolver por fecha, de ver y de aprobar;
  - validaciones (1 a 90 días, pasado, encimadas, suplente válida);
  - suplente que después se ausenta;
  - corte de serie con suplencia.
- **Integración** (`pruebas-api/ausencias.test.ts`): pedir, aprobar con suplencias, Hoy de cada quien, completar como suplente, rechazar, retirar y cancelar; `403` y `404` en cada ruta; el `409` de dos aprobaciones; el esquema en `esquema.test.ts`.
- **Interfaz:** sección Ausencias, pantalla de suplencias con el atajo, Mis ausencias, nota de Hoy, línea "Cubre a" y línea "como suplente".
- **MCP:** `cubre_a` en las herramientas de lectura.
- **Playwright** (`e2e/ausencias.spec.ts`): un miembro pide, el jefe aprueba con una suplente y la suplente la ve y la completa.
- **A mano, después de desplegar:** avisos de solicitud, aprobación y suplencia por correo y push con una ausencia de prueba, y la pantalla de suplencias en el celular.

## Despliegue

1. `npm run migrar:remoto` con `0011_ausencias.sql`.
2. `npm run desplegar` (Worker `kairos`).
3. `npm run desplegar:mcp`, porque cambian las respuestas de lectura.

Los tres los corre Raul.

## Lo que queda al criterio de quien lo construya

- Los nombres internos de tipos y funciones en Rust y TypeScript.
- Cómo se pasa la marca de cubierta por el motor, siempre que el cálculo siga siendo al vuelo.
- El texto exacto de los correos y las notificaciones, en el tono sobrio de los demás avisos.
- La disposición fina de la sección en Administración, siguiendo `DESIGN.md`.
