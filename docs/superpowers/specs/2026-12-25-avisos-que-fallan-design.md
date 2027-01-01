# Avisos que fallan sin avisar

## Para qué

Si los avisos (correos y notificaciones push) dejan de salir, hoy nadie se entera: el resultado de
cada pasada del revisor solo queda en los registros de Cloudflare. Raul quiere enterarse antes que
su equipo. Para eso hay que corregir los tres casos en que un aviso se pierde o se atora sin dejar
rastro, guardar el resultado de cada pasada y mostrarlo a la administración, con una franja en Hoy
cuando algo anda mal.

## Metas

- Que un par de claves VAPID que no corresponden no pierda notificaciones y quede a la vista.
- Que un error de D1 en una sección del revisor no corte las demás.
- Que un aviso apartado y nunca enviado (no se pudo liberar o el Worker se cortó) se reintente solo.
- Guardar por día de Hermosillo cuántos avisos salieron, cuántos fallaron y el último problema.
- Una sección «Avisos» en Administración con el estado de hoy y de los últimos 7 días.
- Una franja en Hoy, solo para la administración, cuando la regla de alerta se cumple.

## Fuera de alcance

- Avisar del problema por correo (si el que falla es el correo, tampoco llega) o por push.
- Historia por pasada: el detalle de cada pasada sigue en los registros de Cloudflare.
- Reintentar los fallos permanentes, que se conservan como hoy.
- Los demás pendientes de las fases 4 y 5 (renovación en el service worker, carrera de suscribir,
  etc.).

## Enfoques considerados

1. **Dónde guardar el resultado de las pasadas.**
   - **A (elegido por Raul):** una fila por día en una tabla nueva, `estado_avisos`, que cada pasada
     incrementa. Son unas 30 filas vivas y una escritura por pasada, y la ruta lee pocas filas.
     No guarda el detalle de cada pasada.
   - **B:** una fila por pasada (288 al día) con limpieza a 7 días. Da historia, pero son más
     escrituras, más limpieza y una pantalla que nadie pidió.
   - **C:** sin tabla, contando `avisos_enviados`. Ahí no quedan los fallos ni la hora de la última
     pasada: no resuelve el problema.
2. **Cómo avisar a la administración.** Elegida por Raul: una franja en Hoy, solo para la
   administración. Se descartó el correo: si lo que falla es el correo, ese aviso tampoco llega.
3. **Apartados que se quedan atorados.** Un vencimiento del apartado (`en_curso_hasta`) es el único
   enfoque sensato. Liberarlos a mano desde la pantalla sigue dependiendo de que alguien lo note, y
   no hacer nada deja el problema como está.

## Diseño

### 1. Claves VAPID que no corresponden

- `config_push` (`api/src/rutas/avisos.rs`) comprueba que `VAPID_PUBLICA` sea la pública de
  `VAPID_PRIVADA`, con la misma revisión que hoy hace `vapid::autorizacion`. Esa revisión se separa
  en una función pública de `push/vapid.rs` (por ejemplo `par_valido(privada, publica) -> Resultado<()>`)
  que usan las dos. Los errores nunca incluyen bytes de las claves.
- Si no corresponden, `config_push` falla con un error distinto de «falta VAPID_PRIVADA». Así la
  pasada lo trata como «sin VAPID»: no aparta ni intenta notificaciones, y el correo sale igual. La
  pasada anota el problema `ClavesVapid` en el informe. Que falten las claves no es un problema: es
  el estado normal mientras no se configuran.
- Como `vapid_publica` de las preferencias (`cuerpo_preferencias`) ya sale de `config_push(env).ok()`,
  Mi cuenta deja de ofrecer activar notificaciones que no pueden llegar sin ningún cambio extra. La
  notificación de prueba se comporta igual que sin claves.

### 2. Un error de D1 ya no corta la pasada

- `correr` ejecuta las cinco secciones (asignaciones, ausencias, previos, resúmenes, semanales) una
  por una. Un `Err` de una sección se registra (`console_error!` con la sección y el error, sin datos
  personales), suma 1 a `informe.errores_bd`, anota el problema `BaseDeDatos(seccion)` y la pasada
  sigue con la siguiente sección.
- Dentro de una sección, un error con un destinatario (por ejemplo `ya_reclamado` o leer su carga)
  salta a esa persona y sigue con las demás. Cuenta igual en `errores_bd`.
- **Fusible:** al tercer error de D1 en la misma pasada, la pasada se detiene (`detenida = true`) y
  anota el problema `PasadaDetenida`. Tres errores seguidos apuntan a una caída de D1, no a un caso
  suelto. Lo que no salió se intenta en la pasada siguiente.
- Leer `destinatarios` al principio sigue siendo fatal: sin esa lista no hay nada que hacer. La
  pasada intenta anotar el problema `NoEmpezo` (ver §4) y devuelve el error, como hoy.

### 3. Apartados que vencen

- Migración nueva `0013_estado_avisos.sql`: `ALTER TABLE avisos_enviados ADD COLUMN en_curso_hasta TEXT`
  (nulo). Nulo quiere decir «hecho». Las filas que ya existen quedan nulas, o sea hechas.
- `registro::reclamar` aparta con `en_curso_hasta = ahora + 15 minutos` (instante ISO, como
  `enviado_en`). Si ya existe una fila con la misma `(usuario_id, tipo, clave)` cuyo `en_curso_hasta`
  no es nulo y es menor que ahora, la toma otra vez (`INSERT … ON CONFLICT DO UPDATE … WHERE`
  `en_curso_hasta IS NOT NULL AND en_curso_hasta < ?`) y devuelve `true`. Una fila hecha, o apartada
  y vigente, devuelve `false` como hoy.
- Una función nueva `registro::confirmar` pone `en_curso_hasta = NULL`. Se llama:
  - tras un envío de correo entregado o con fallo permanente;
  - tras una notificación con al menos un equipo entregado o con fallo permanente (los mismos casos
    en que hoy no se suelta).

  Si `confirmar` falla, se reintenta una vez y después solo se registra. El costo aceptado es que el
  aviso se repita unos 15 minutos después. Un aviso repetido es mejor que uno perdido.
- `soltar` sigue borrando la fila. Si no puede ni al reintentar, ya no hace falta borrarla a mano:
  vence sola. Se actualiza el mensaje del registro y se quita la instrucción de borrarla a mano. Un
  `soltar` fallido ya no detiene la pasada: cuenta en `fallidos` y en `errores_bd` (también cuenta
  para el fusible).
- `reclamar_sin_enviar` (semanal vacío) inserta la fila ya hecha (`en_curso_hasta` nulo).
- `ya_reclamado` cuenta solo las filas hechas o con el apartado vigente: si contara un apartado
  vencido, previos, resúmenes y semanales (que lo preguntan antes de apartar) nunca se retomarían.
  `enviados_desde` (tope de 60) sigue contando todas las filas: un aviso apartado cuenta para el
  tope, como hoy.
- `reclamar` se queda como está (fila hecha) para la prueba de correo y de push y el semanal vacío.
  El revisor aparta con una función nueva con vencimiento. Así la prueba de Mi cuenta no cambia.
- 15 minutos supera de sobra lo que dura una pasada. El cron corre cada 5 minutos, así que un
  apartado vencido se retoma a más tardar unos 20 minutos después.

### 4. La tabla `estado_avisos`

En la misma migración `0013`:

| Columna | Tipo | Qué es |
| --- | --- | --- |
| `fecha` | TEXT PRIMARY KEY | Día de Hermosillo, AAAA-MM-DD |
| `pasadas` | INTEGER NOT NULL DEFAULT 0 | Pasadas que anotaron ese día |
| `ultima_pasada_en` | TEXT NOT NULL | Instante ISO programado de la última pasada (el que usa el cron), no el de su fin |
| `correos_enviados`, `correos_fallidos`, `correos_permanentes` | INTEGER NOT NULL DEFAULT 0 | Del `Informe` |
| `push_enviados`, `push_fallidos`, `push_borradas` | INTEGER NOT NULL DEFAULT 0 | Del `Informe` |
| `errores_bd` | INTEGER NOT NULL DEFAULT 0 | Errores de D1 contados en el revisor |
| `por_tope`, `por_cuota` | INTEGER NOT NULL DEFAULT 0 | 1 si alguna pasada del día se detuvo por eso |
| `ultimo_problema` | TEXT | Código del último problema del día, o nulo |
| `ultimo_problema_en` | TEXT | Instante ISO en que empezó el problema vigente; se conserva mientras el código no cambie |

- **Códigos de problema** (`ultimo_problema`), con su texto fijo en español. El texto lo arma la API
  y no se guarda:
  - `claves_vapid`: «Las claves de notificaciones no corresponden»
  - `base_de_datos:<seccion>`: «La base de datos falló en ‹asignaciones / ausencias / previos /
    resúmenes / semanales›»
  - `pasada_detenida`: «La pasada se detuvo por errores de la base de datos»
  - `tope_diario`: «El tope diario dejó correos sin enviar»
  - `cuota_resend`: «Resend agotó su cuota»
  - `no_empezo`: «La pasada no pudo empezar»

  Si en una pasada hay varios problemas, se guarda el más grave en este orden: `no_empezo`,
  `pasada_detenida`, `claves_vapid`, `base_de_datos`, `cuota_resend`, `tope_diario`. Ningún código ni
  texto lleva nombres, correos ni ids.
- **Escritura:** al terminar, `programado` (y `correr_dev`) anotan el informe con un solo
  `INSERT … ON CONFLICT(fecha) DO UPDATE` que suma los contadores, pone `ultima_pasada_en`, marca
  `por_tope`/`por_cuota` con `MAX` y, si la pasada trae problema, reemplaza `ultimo_problema`;
  `ultimo_problema_en` solo cambia si el código es distinto del que ya había. Va en el mismo lote que `DELETE FROM estado_avisos WHERE fecha < ‹hoy − 30 días›`.
  Si la escritura falla, solo se registra.
- Con `AVISOS_ACTIVOS` distinto de `"si"` no se anota nada, como hoy la pasada no hace nada.
- El `Informe` gana `errores_bd: u32` y `problema: Option<Problema>`. En el JSON de `correr_dev`
  aparecen solo si no están en cero o nulo, para no romper las pruebas que comparan el JSON de las
  fases 4 y 5.

### 5. Ruta `GET /api/administracion/avisos/estado`

Solo la administración (403 a los demás antes de leer, como `exigir_admin` en `rutas/respaldo.rs`).
Responde:

```json
{
  "activos": true,
  "ultima_pasada_en": "2026-12-25T17:05:00Z",
  "alerta": { "codigo": "claves_vapid", "mensaje": "Las claves de notificaciones no corresponden", "desde": "2026-12-25T15:15:00Z" },
  "dias": [
    { "fecha": "2026-12-25", "pasadas": 120, "correos_enviados": 4, "correos_fallidos": 0,
      "correos_permanentes": 0, "push_enviados": 6, "push_fallidos": 1, "push_borradas": 0,
      "errores_bd": 0, "por_tope": false, "por_cuota": false,
      "ultimo_problema": null, "ultimo_problema_en": null }
  ]
}
```

- `dias`: los últimos 7 días de Hermosillo, del más reciente al más viejo, **solo los que tienen
  fila**. La web pinta los que faltan como días sin pasadas.
- `ultima_pasada_en`: la mayor de todas las filas (puede ser de ayer), o nulo.
- `alerta`: la calcula una función pura en Rust (`avisos::estado::alerta(...)`), con prueba
  unitaria. Es `null` si `activos` es falso. Si no, es la primera condición que se cumpla:
  1. `sin_pasadas`: «Los avisos no han corrido en los últimos 30 minutos», si `ultima_pasada_en` es
     nulo o tiene más de 30 minutos. `desde` es `ultima_pasada_en`.
  2. Hoy hay `ultimo_problema` (cualquiera de los códigos de §4): su mensaje, con `desde` =
     `ultimo_problema_en`.
  3. Hoy hay `correos_permanentes > 0`: «Hubo correos que no se pudieron entregar».

  Los fallos pasajeros (`correos_fallidos`, `push_fallidos`) no sacan alerta.

### 6. Sección «Avisos» en Administración

`web/src/pantallas/administracion/SeccionAvisos.tsx`, después de Respaldo, con su cliente en
`web/src/api/`.

- **Estado en una línea:** «Funcionando», «Con problemas» (si hay `alerta`) o «Apagados» (si
  `activos` es falso), con «Última pasada: hace 3 min (10:05)» en hora de Hermosillo. Si nunca ha
  corrido: «Todavía no ha corrido».
- **Si hay alerta:** su mensaje y «desde las HH:MM» (o la fecha, si no es de hoy).
- **Hoy:** correos enviados y fallidos, notificaciones enviadas y fallidas, y errores de la base.
- **Últimos 7 días:** tabla con fecha, pasadas, correos (enviados/fallidos), notificaciones
  (enviadas/fallidas) y problema. Los días sin fila o sin nada se ven atenuados.
- **Nota:** «Los fallos pasajeros se reintentan solos en la pasada siguiente.»
- Los estados de carga, error y vacío usan `EstadoVista` del kit. La tabla y la nota usan las piezas
  que ya existen. Si sale una pieza nueva, se agrega al kit (`web/src/kit/`) y a la prueba de
  coherencia.

### 7. Franja en Hoy

- `GET /api/hoy` trae un campo nuevo, `avisos_alerta` (la misma `alerta` de §5), que solo se llena
  para la administración y es `null` para los demás, como `respaldo_atrasado`. No hay consulta
  aparte ni periódica.
- Si `alerta` no es nula, arriba de la lista: «Los avisos tienen un problema: ‹mensaje›.», con el
  enlace «Ver estado» a la sección de Avisos en Administración.
- Usa el estilo de aviso de atención del kit, sin el rojo de error. No se puede cerrar: desaparece
  sola cuando la regla deja de cumplirse.
- Si calcular la alerta falla en el servidor, `avisos_alerta` sale `null` y Hoy carga igual: un
  fallo de la base no debe tumbar la pantalla ni alarmar.

## Pruebas

- **Rust (unitarias):**
  - `par_valido` acepta el par de prueba y rechaza un par cruzado sin citar bytes;
  - `alerta`: cada condición, el orden entre ellas, `activos = false`, el límite de 30 minutos
    exacto y una última pasada de ayer;
  - la gravedad entre problemas;
  - la serialización del `Informe` sin campos nuevos cuando están en cero.
- **API (`pruebas-api/`):**
  - un apartado vencido se retoma y uno vigente no;
  - un envío confirmado deja `en_curso_hasta` nulo;
  - un par VAPID cruzado no aparta notificaciones, el correo sale y queda `claves_vapid` en la fila
    del día;
  - la fila del día suma dos pasadas;
  - se borran las filas de más de 30 días;
  - la ruta da 403 a jefe y a persona, y a la administración la forma de arriba;
  - con avisos apagados no se escribe nada.
  - Para el error de D1 en una sección, si el arnés no permite forzarlo sin fragilidad, basta con la
    prueba unitaria de la lógica de continuar y el fusible.
- **Web (Vitest):**
  - `SeccionAvisos` en sus cuatro estados (funcionando, con problemas, apagados, nunca corrió) y con
    error de carga;
  - la franja aparece solo para la administración y solo con alerta, y no aparece si la consulta
    falla.
- **e2e:** un recorrido corto. La administración con alerta ve la franja en Hoy y llega con «Ver
  estado» a la sección.

## Despliegue

1. Aplicar la migración `0013` en producción (`npm run migrar:remoto`, lo corre Raul) **antes** de
   publicar el Worker. El código nuevo escribe `en_curso_hasta` y `estado_avisos`, que sin la
   migración no existen.
2. Publicar el Worker y la web (`npm run desplegar`).
3. La primera pasada crea la fila del día. La sección debe decir «Funcionando» a los 5 minutos.

## Riesgos

- **Aviso repetido** si el envío salió pero `confirmar` falla dos veces: llega otra vez unos
  15 minutos después. Aceptado.
- **La franja depende de que el cron corra.** Si el cron se detiene, la regla de 30 minutos lo
  detecta. Si se cae toda la app, tampoco hay franja, pero eso se nota de otra forma.
- **Una escritura más por pasada** (288 al día) en D1: irrelevante a esta escala.

## Lo que queda al criterio de quien implemente

- Los nombres internos de tipos y funciones, salvo los que fija la ruta y la tabla.
- La forma exacta de la tabla de 7 días en celular, siguiendo `DESIGN.md` y las secciones
  existentes.
