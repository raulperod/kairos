# Días hábiles y festivos

## Intención

Kairos pide trabajo en días en que la oficina no abre. Una actividad semanal que cae el 16 de septiembre queda atrasada aunque nadie trabaje, y un reporte mensual «el día 15» puede caer en domingo. Hoy la salida es omitirlas o posponerlas a mano, una por una.

Raul decidió:

- La administración lleva una lista de festivos.
- Lo que pasa al caer en festivo depende de **cómo se repite** la actividad: las diarias y semanales se saltan esa fecha; las mensuales y anuales pasan al día hábil siguiente. Se puede cambiar en cada actividad.

Lo demás que dice este documento es propuesta, por aprobar con él.

## Metas

- Un festivo no deja nada atrasado ni sin resolver, no baja el cumplimiento y no rompe rachas.
- Lo mensual y lo anual no se pierde: se mueve a un día en que sí se trabaja.
- Agregar o quitar un festivo se refleja solo, sin datos que limpiar.
- Las fechas y cifras de los días ya pasados no cambian al desplegar ni al agregar un festivo.

## Fuera de alcance

- Festivos distintos por equipo o por persona.
- Otra semana laboral: los días hábiles son de lunes a viernes.
- El plazo en días hábiles: sigue en días naturales, contados desde la fecha ya movida. Un plazo de varios días puede vencer en festivo.
- Medios días.
- Cambiar los avisos: el resumen matutino sigue saliendo en festivo si la persona tiene algo que ver.
- Administrar festivos por el MCP.
- Avisar por correo cuando se agrega un festivo.

## Lo que sería un fracaso

- Que una fecha movida salga dos veces, o que no salga.
- Que agregar un festivo deje algo atrasado de inmediato.
- Que cambie el cumplimiento de meses anteriores.
- Que un sábado marcado a propósito deje de generarse.

## Enfoques considerados

- **A. Calcularlo al vuelo, como las pausas y las ausencias.** Es el elegido. Una tabla de festivos y un dato nuevo en la serie; el motor quita o mueve la fecha al generarla. Agregar o quitar un festivo no deja nada que deshacer. A cambio, toca el motor de recurrencia.
- **B. Al agregar un festivo, omitir o posponer las ocurrencias afectadas.** No toca el motor, pero llena la bitácora de cambios que nadie hizo, obliga a repasar las actividades creadas después y a deshacer todo si el festivo se quita. Además, los fines de semana de las mensuales no tendrían quién los moviera.
- **C. Pausar todas las actividades en cada festivo.** Es lo más chico, pero solo sabe saltar: el reporte mensual desaparecería ese mes.

## Modelo

Migración nueva `migrations/0014_festivos.sql`:

```sql
CREATE TABLE festivos (
  fecha TEXT PRIMARY KEY,       -- día local YYYY-MM-DD
  nombre TEXT NOT NULL,         -- 1 a 80 caracteres
  agregado_el TEXT NOT NULL,    -- día local en que se agregó
  agregado_por INTEGER NOT NULL REFERENCES usuarios (id)
);

ALTER TABLE series ADD COLUMN si_no_habil TEXT NOT NULL DEFAULT 'igual'
  CHECK (si_no_habil IN ('igual', 'saltar', 'siguiente', 'anterior'));

UPDATE series SET si_no_habil = 'saltar' WHERE regla_tipo IN ('diaria', 'semanal');

-- La fecha que tocaba al completar u omitir; NULL = `fecha_original`.
ALTER TABLE ocurrencias ADD COLUMN fecha_tocaba TEXT;
```

Como la tabla empieza vacía y no admite fechas pasadas, el `UPDATE` no cambia ninguna cifra anterior. Las mensuales y anuales que ya existen quedan en `igual` hasta que alguien las edite.

### Qué cuenta como día no hábil

- **Día hábil** es de lunes a viernes y no festivo.
- **`diaria`, `semanal` y `mensual_posicion`** solo reaccionan a los **festivos**. Ahí el día de la semana se eligió a propósito, o la regla dice «cada día».
- **`mensual_dia` y `anual`** reaccionan a **festivos, sábados y domingos**.
- **`unica`** no reacciona a nada y guarda siempre `igual`.

Al mover, el destino siempre es un día hábil.

### Valor por omisión

| Regla | `si_no_habil` si no se manda |
| --- | --- |
| Diaria, semanal | `saltar` |
| Mensual (día o posición), anual | `siguiente` |
| Una sola vez | `igual` |

Vale para la web, la API y el MCP. Al editar, si no se manda se conserva el actual, salvo que cambie el tipo de regla: entonces toma el valor de la tabla.

### «Cada día hábil»

No es un tipo nuevo en la base: es `semanal`, intervalo 1, de lunes a viernes (31), con `saltar`. La interfaz reconoce esa combinación, venga de donde venga, y la muestra como «Cada día hábil». Así no hay que reconstruir la tabla `series`, que tiene un `CHECK` con los tipos.

## Comportamiento

1. **Identidad.** `fecha_original` sigue siendo la fecha de la regla. La **fecha que toca** es la original ya movida; la efectiva es esa, salvo que alguien la haya pospuesto a mano, que siempre gana. Una fecha movida por el calendario **no** es una pospuesta: no lleva la marca ni corta la racha.
2. **Saltar.** La fecha no se genera. No es esperada, no es omitida y no rompe la racha.
3. **Siguiente.** Pasa al primer día hábil posterior.
4. **Anterior.** Pasa al último día hábil anterior. Pasa al **siguiente** en su lugar si el anterior cae antes de `fecha_inicio`, o antes del `agregado_el` más reciente de los festivos que se recorren para llegar. Sin esa regla, agregar el domingo el festivo del lunes mandaría la actividad al viernes, ya atrasada. Solo cuentan los festivos que obligan a recorrer un día: uno que cae en sábado o domingo no cuenta, porque ese día se recorre de todos modos. El de la propia fecha cuenta si es la razón de moverla; no cuenta en una mensual de día fijo o una anual que cae en fin de semana, que se movería igual.
5. **Choques.** Si el día de destino ya es una fecha propia de la serie, la que cayó en día no hábil no se genera. Si dos fechas distintas llegan al mismo destino, queda solo la de `fecha_original` más reciente. Una fecha ya resuelta cuenta en el día en que tocaba (punto 11): ahí ocupa el día como si fuera propio, y no compite por el día al que iría hoy. Así, si el viernes se hizo por adelantado y luego jueves y viernes se vuelven festivos, la del jueves toca el lunes. Se mira la regla sin su `fecha_fin`: terminar o cortar la serie justo antes del destino no revive una fecha que ya no salía.
6. **Tope.** Se buscan hasta 31 días. Si no hay día hábil, la fecha se queda donde estaba.
7. **Inicio y fin.** `fecha_inicio` y `fecha_fin` se comparan con la fecha de la regla. La última puede terminar después de `fecha_fin` por el movimiento.
8. **Pausas y ausencias** se comparan con la **fecha que toca**. Si el día 15 pasa al 16 y ese día la persona está ausente, se pausa o la cubre la suplente del 16.
9. **Rangos.** Hoy, calendario, seguimiento y reportes buscan por fecha efectiva, así que deben incluir fechas originales de hasta 31 días antes o después del rango.
10. **Vencimiento, atraso y cumplimiento** se miden desde la fecha que toca. El máximo del plazo por regla no cambia; si al moverse dos fechas quedan más cerca que el plazo, se permite, como al posponer.
11. **Lo ya resuelto no se mueve.** Al completar u omitir se guarda en `fecha_tocaba` la fecha que toca en ese momento, y desde ahí esa ocurrencia ya no se recalcula: sigue en ese día y se mide contra él aunque la lista de festivos cambie. Al reabrirla se borra, vuelve a calcularse y a competir por su día. Todo lo que calcula fechas (vistas, detalle, resolver, ausencias, avisos y cortes) usa ese día, no el que daría la lista de hoy. Las reglas de saltar y de choques solo quitan fechas **sin resolver y sin posponer**.
12. **Comentarios.** Un comentario en una fecha pendiente que se salta deja de verse, y vuelve si se quita el festivo. Es lo mismo que pasa hoy con las pausas.
13. **Cortes de serie.** `si_no_habil` es parte de la regla: cambiarlo usa «desde una fecha», para no mover el pasado. El `desde` que escoge la persona se compara con la **fecha que toca**, que es la que ve; en una ya resuelta, el día en que tocaba:
    - La serie anterior conserva solo las fechas que tocan antes de `desde`; su `fecha_fin` se ajusta a la última de ellas.
    - Si la regla y `si_no_habil` no cambian (por ejemplo, solo cambia la persona), la serie nueva empieza en la primera fecha original que toca en `desde` o después. Así, «desde el lunes 17» se lleva también la del sábado 15 que pasó a ese lunes.
    - Si la regla o `si_no_habil` cambian, la serie nueva empieza en `desde`, salvo que la anterior retenga fechas (ver las excepciones).
    - Si ninguna fecha movida cruza el corte, todo queda como hoy.
    - Excepción aceptada: en una serie que cae en sábado o domingo sin moverse (semanal, diaria cada varios días o mensual por posición), una fecha puede pasar por encima de ese día y el corte no puede separarlas: las dos se quedan en la anterior, aunque una toque en `desde` o después. Pasa con viernes y sábado y `siguiente`, si el viernes pasa al lunes y se corta en ese lunes o el domingo anterior; y con lunes y sábado y `anterior`, si el lunes pasa al viernes y se corta en el sábado. También pasa si la fecha que queda en medio ya se resolvió en su día y luego se volvió festivo: con jueves y viernes, si el viernes ya se hizo y el jueves pasa al lunes. Si solo cambia la persona, esa fecha se queda con la anterior. Si cambia la regla o `si_no_habil`, la nueva empieza el día siguiente a la última retenida, para que no salga doble.
    - Excepciones aceptadas con `anterior`, aunque la regla no cambie: una fecha que no salía por chocar con otra de la serie anterior puede salir el día hábil siguiente; y si el intervalo es mayor que 1 y se corta justo en una fecha adelantada, esa primera fecha puede pasar al día hábil siguiente, o fundirse con otra que ya caiga ese día. Esto último también puede pasar con intervalo 1 si la adelantada llega al día original de una que se resolvió adelantada y cuyo festivo después se quitó.
    - Excepción aceptada al reabrir después de cortar: la fecha vuelve a calcularse en la serie anterior y puede tocar en un día que ya es de la nueva. Ejemplo: semanal de viernes con `siguiente`; el viernes 16 se hace en su día, luego se vuelve festivo, se corta el lunes 19 con otra regla y después se reabre el viernes 16. Pasa al lunes 19, y ese día sale en las dos series.

Queda un caso raro, fuera de los cortes: si dos fechas compiten por el mismo día, una ya se resolvió ahí y se reabre la otra, que se había resuelto en su propio día, la reabierta no sale, porque ese día ya está ocupado. Vuelve a salir si también se reabre la otra y la reabierta es la de `fecha_original` más reciente, o si se quita el festivo que la movía, mientras todavía se pueda quitar.

### Lista de festivos

- Se pueden agregar de **hoy en adelante** y hasta dos años después.
- Se pueden quitar solo los **posteriores a hoy**. Los pasados y el de hoy quedan fijos.
- Tampoco se puede quitar uno futuro si ya pasó el día hábil anterior al que mandaba las actividades con `anterior` (el del punto 4): esa fecha ya se vivió. Ejemplo: el festivo del lunes, agregado hace semanas, ya no se quita el sábado. Si se agregó ese mismo fin de semana, sí.
- El nombre se puede corregir siempre, sin cambiar `agregado_el`. La fecha no se edita.
- **Descansos obligatorios de México** (artículo 74 de la Ley Federal del Trabajo): 1 de enero, primer lunes de febrero, tercer lunes de marzo, 1 de mayo, 16 de septiembre, tercer lunes de noviembre, 25 de diciembre y 1 de octubre cada seis años (2024, 2030, …). No incluye las jornadas electorales. Kairos los calcula y los **propone**; nada se agrega sin que la administración lo confirme.

## Contrato

- `GET /api/festivos?desde=&hasta=` → `[{fecha, nombre}]`. Cualquier sesión; máximo 800 días.
- `GET /api/administracion/festivos` (solo administración) → `{festivos: [{fecha, nombre, agregado_por_nombre, se_puede_quitar}], propuestos: [{fecha, nombre}]}`. Los propuestos son los de este año y el siguiente, de hoy en adelante, que falten.
- `POST /api/administracion/festivos` con `{festivos: [{fecha, nombre}]}`, de 1 a 50. Se guardan todos o ninguno. Fecha repetida, pasada o demasiado lejana → 422 con el campo y la fecha en el mensaje.
- `PATCH /api/administracion/festivos/:fecha` con `{nombre}` → el festivo. 404 si no existe.
- `DELETE /api/administracion/festivos/:fecha` → 404 si no existe, 422 con el motivo si ya no se puede quitar.
- El alta, el corte y la vista previa de series aceptan `si_no_habil`, y toda serie leída lo devuelve. La edición de toda la serie (`PATCH`) no lo acepta, igual que los demás campos de la regla. Otro valor, o uno distinto de `igual` con `unica` → 422 en `si_no_habil`.
- `Item` gana `movida_por`: el nombre del festivo, `"sábado"`, `"domingo"` o `null`. Es `null` si alguien la pospuso.
- La vista previa devuelve, por fecha, la original y `movida_por`, además de las próximas fechas que se saltan con su motivo. Lo que ya devuelve no cambia de forma.
- El calendario devuelve `festivos` del rango.
- Bitácora: `festivo.agregar` (una entrada por festivo), `festivo.renombrar` y `festivo.quitar`, con fecha y nombre.
- MCP: `recurrencia` gana `si_no_habil` en `crear_pendiente`, con los mismos valores y omisiones; las lecturas de una fecha movida llevan `pasa_a` (la fecha que toca) y `movida_por`, en vez de `pospuesta_a`.

## Interfaz

- **Administración › Festivos**, sección nueva `#festivos`:
  - Próximos festivos con fecha, nombre, «Cambiar nombre» y «Quitar», que pide confirmación. Los pasados van plegados.
  - Formulario de fecha y nombre.
  - «Agregar descansos obligatorios» abre la lista propuesta, con todos marcados, para confirmar. Si no falta ninguno, el botón no sale.
  - Sin festivos, el estado vacío explica para qué sirven y ofrece ese mismo botón.
- **Formulario de actividad:**
  - «Cada día hábil» en «Se repite», después de «Cada día». Usa el mismo valor inicial de arrastre que «Cada día» y no pide intervalo ni días.
  - Campo «Si cae en festivo», o «Si cae en fin de semana o festivo» para el día fijo del mes y la anual. Opciones: «No toca esa vez», «Pasa al día hábil siguiente», «Pasa al día hábil anterior» y «Se hace ese día». No sale en «Una sola vez» ni en «Cada día hábil».
  - Al cambiar el tipo de repetición, vuelve al valor por omisión.
  - Las próximas fechas muestran «lun 17 may · pasa del sáb 15» y «jue 16 sep · no toca: Día de la Independencia».
  - En «Una sola vez», si la fecha es festivo, un aviso lo dice y no impide guardar.
- **Hoy, calendario y detalle:** una fecha movida dice «Pasó del 15 de mayo por ser sábado», o «por Día del Trabajo». En la fila de Hoy va en la línea de datos, sin color de aviso.
- **Calendario:** el festivo muestra su nombre en el encabezado del día, con texto y no solo con color.
- **Detalle:** la regla en palabras añade lo que pasa en día no hábil cuando no es el valor por omisión.

Se usan los componentes del kit y DESIGN.md.

## Pruebas

- **Rust, motor:** cada valor con cada tipo de regla; festivo pegado al fin de semana; varios seguidos; cruce de mes y de año; `anterior` antes del inicio y antes de `agregado_el`; los dos tipos de choque; fecha movida que entra o sale por los dos extremos del rango; posponer sobre una movida; pausa y ausencia sobre la fecha que toca; una resuelta que no se mueve al agregar o quitar un festivo, y que se recalcula al reabrirla; cortes con una fecha movida a cada lado de `desde`, con y sin cambio de regla; racha y cumplimiento con un festivo en medio. Sin festivos y con `igual`, los resultados son idénticos a los de antes.
- **Rust, festivos:** los descansos obligatorios de 2027 a 2030, con el 1 de octubre solo en 2030.
- **Migración:** diarias y semanales quedan en `saltar`; las demás, en `igual`.
- **API:** permisos, límites, todo o nada en el alta y bitácora. Un festivo agregado hoy saca de Hoy una diaria; quitar uno futuro la devuelve; no se puede quitar uno cuyo día hábil anterior ya pasó; resolver una fecha movida funciona con su fecha original.
- **Avisos:** el aviso previo de una actividad movida sale el día que toca, y no el festivo.
- **Web y MCP:** formulario, vista previa, sección de administración, calendario, fila movida y `si_no_habil`.
- **e2e:** la administración agrega un festivo y una actividad diaria no sale ese día en el calendario; una mensual aparece al día hábil siguiente con su explicación.

## Despliegue

`npm run migrar:remoto` antes de `npm run desplegar`, y luego `npm run desplegar:mcp`. El código anterior sigue funcionando con la base migrada. Después, la administración entra a Administración › Festivos y confirma los descansos obligatorios.

## Queda a quien lo construya

- Cómo llega la lista de festivos al motor, sin una consulta por serie.
- Los nombres internos y la división en módulos. El motor sigue siendo Rust puro, sin D1.
- El acomodo visual dentro de DESIGN.md.
