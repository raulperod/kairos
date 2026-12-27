# Notas de Rust — Avisos que fallan

Conceptos que aparecieron al hacer que los avisos no se pierdan ni se atoren sin dejar rastro, agrupados por tema y sin repetir lo que ya explican las notas anteriores (fases 2 a 5, partes A a E, ausencias y respaldo; cuando un tema vuelve con un matiz nuevo, se dice). Las referencias `archivo:línea` se verificaron contra el código de la rama `avisos-que-fallan` y pueden moverse si el archivo cambia. Todas las rutas son relativas a `api/`.

# Parte A — Apartar, confirmar y soltar

## 1. `ON CONFLICT … DO UPDATE … WHERE`: un apartado que vence

```sql
INSERT INTO avisos_enviados (usuario_id, tipo, clave, enviado_en, en_curso_hasta)
VALUES (?1, ?2, ?3, ?4, ?5)
ON CONFLICT (usuario_id, tipo, clave) DO UPDATE SET
       enviado_en = excluded.enviado_en, en_curso_hasta = excluded.en_curso_hasta
WHERE avisos_enviados.en_curso_hasta IS NOT NULL
  AND avisos_enviados.en_curso_hasta < ?4
```

(`src/datos/avisos.rs:277`, `apartar`). Con una sola sentencia hay tres resultados: si no había fila, se inserta; si había una con el apartado vencido, se retoma; si está hecha (`NULL`) o apartada y vigente, el `WHERE` del `DO UPDATE` no se cumple y no cambia nada. `excluded` es la fila que se quiso insertar. Rust solo pregunta cuántas filas cambiaron: `filas_cambiadas(&resultado)? == 1`. Como SQLite resuelve la decisión dentro de la sentencia, dos pasadas simultáneas no pueden quedarse con el mismo aviso; leer primero y escribir después sí lo permitiría.

El vencimiento sale de una constante, `APARTADO_MS` (`src/rutas/avisos.rs:63`), sumada al "ahora" de la pasada. Los instantes se comparan como texto, lo que vale porque todos tienen el mismo formato.

## 2. Fallar sin `?`: cuándo un error no debe cortar nada

`confirmar` y `soltar` de `Pasada` (`src/rutas/avisos.rs:1023` y `:1044`) no devuelven `Result`: reintentan una vez y, si tampoco, lo anotan y siguen. `confirmar` no devuelve nada y `soltar` devuelve un `bool`. La firma dice que quien llama no tiene que decidir nada más.

- **`let Err(primero) = … else { return true; };`** (`:1046`) es el `let … else` de siempre usado al revés: el patrón es el error, y el `else` es el camino feliz.
- En `correr` (`:137`), cada sección devuelve `Resultado<()>` y el error se recoge con `if let Err(error)` en lugar de `?`. Así una sección que falla no impide las siguientes.

# Parte B — Problemas como tipos

## 3. Un enum con datos y su código de texto

`Problema` (`src/avisos/estado.rs:52`) tiene variantes sin datos y una con datos, `BaseDeDatos(Seccion)`. En la base se guarda un texto, así que hay ida y vuelta:

- `codigo` (`:63`) arma `base_de_datos:resumenes` con `format!`.
- `desde_codigo` (`:75`) resuelve los códigos fijos con un `match` sobre `&str` y, en el brazo `otro`, quita el prefijo con `strip_prefix(..)?`. Luego busca la sección en `Seccion::TODAS` con `find` y la envuelve con `map(Problema::BaseDeDatos)`: **una variante con datos es también una función** que se puede pasar a `map`.
- La prueba `codigos_ida_y_vuelta` recorre todas las variantes. El `match` de `codigo` obliga a cubrir una variante nueva; el de `desde_codigo` no (parte de un texto), así que la prueba cubre ese hueco, siempre que se le agregue la variante a su lista.

## 4. `const TODAS`: recorrer un enum

Rust no recorre las variantes de un enum por sí solo. `Seccion::TODAS` es un arreglo constante (`src/avisos/estado.rs:22`) que sirve para dos cosas: buscar por código y fijar el orden del revisor, `for seccion in Seccion::TODAS` (`src/rutas/avisos.rs:140`). Dentro, un `match` elige el método de cada sección, y ahí sí el compilador avisa si falta una.

En `nombre` (`estado.rs:42`), el brazo `otra => otra.codigo()` reutiliza el código para las secciones cuyo nombre no lleva acento y solo trata aparte `Resumenes`.

## 5. Conservar el máximo con `Option`

`anotar_problema` (`src/avisos/envio.rs:75`) guarda el problema solo si es más grave que el anotado:

```rust
if self.problema.is_none_or(|anotado| problema.gravedad() > anotado.gravedad()) {
    self.problema = Some(problema);
}
```

`is_none_or` da `true` si no hay nada o si la condición se cumple. La gravedad es un método con un `match` explícito (`estado.rs:108`), no el orden en que se declaran las variantes: reordenarlas no cambia cuál gana. La alerta usa el mismo `is_none_or` para la antigüedad: sin última pasada, o con una de hace más de 30 minutos, es `sin_pasadas` (`estado.rs:186`).

`bool::then` (`estado.rs:208`) convierte una condición en `Option`: `(n > 0).then(|| Alerta { .. })`.

## 6. Un enum para tres casos que antes eran dos

Leer las claves VAPID daba `Ok` o `Err`. `EstadoPush` (`src/rutas/avisos.rs:246`) distingue `Listo(ConfigPush)`, `SinClaves(ErrorApi)` y `NoCorresponden(ErrorApi)`, porque el último sí es un problema que la administración debe ver y el segundo no. Las dos variantes de falla llevan su error: cada quien decide si lo registra o lo ignora con `_`. `estado_push` (`:255`) traduce el `Result` de `config_push` y de `par_valido` a esas variantes.

`par_valido` es `leer_par(..).map(|_| ())` (`src/push/vapid.rs:24`): la misma revisión que antes de firmar, descartando las claves leídas para que no salgan de la función.

## 7. El estado compartido de un bucle, en una estructura

Para que el semanal de cada persona fuera un método aparte (y pudiera fallar solo), las tres variables que vivían fuera del bucle pasaron a `CacheSemanal` con `#[derive(Default)]` (`src/rutas/avisos.rs:96`). Se presta como `&mut CacheSemanal` junto a `&mut self` (`:763`) sin pleito con el prestamista, porque no es parte de `Pasada`.

# Parte C — D1 y Serde

## 8. Sumar en la base con un lote

`anotar` (`src/datos/estado_avisos.rs:14`) arma dos sentencias, el `upsert` que suma a la fila del día y el `DELETE` de lo de más de 30 días, y las manda juntas con `en_lote`, que usa `bd.batch` (`src/datos/mod.rs:79`): D1 las ejecuta como una sola transacción.

- En el `DO UPDATE`, `pasadas + 1` y `correos_enviados + excluded.correos_enviados` suman en SQL: no hay que leer la fila antes.
- `MAX(por_tope, excluded.por_tope)` es un "o" lógico con 0 y 1.
- `COALESCE(excluded.ultimo_problema, ultimo_problema)` conserva el anterior cuando la pasada no trae problema.
- `problema.as_ref().map(|_| ahora_iso)` pone el instante solo si hay problema: se descarta el valor y se conserva el `Some`.

## 9. Atributos de Serde en un solo sentido

`FilaEstado` (`src/avisos/estado.rs:127`) se lee de D1 y se escribe en el JSON de la ruta, con dos diferencias:

- `#[serde(skip_serializing)]` en `ultima_pasada_en` (`:136`): se lee de la base, pero no sale en cada día.
- `#[serde(skip_deserializing)]` en `ultimo_problema_mensaje` (`:152`): no es una columna; al leer queda en `None` y lo llena `completar_mensaje`.

## 10. `deserialize_with` para los booleanos de D1

SQLite no tiene booleanos, y D1 devuelve 0 o 1. `#[serde(deserialize_with = "desde_entero")]` cambia cómo se lee un campo:

```rust
fn desde_entero<'de, D: Deserializer<'de>>(d: D) -> Result<bool, D::Error> {
    Ok(u8::deserialize(d)? != 0)
}
```

(`src/avisos/estado.rs:168`). El campo sigue siendo `bool` en Rust y sale como `true`/`false` en el JSON. `'de` es el tiempo de vida de los datos de entrada, que exige el trait `Deserializer`.

## 11. Serializar a mano campos opcionales

Matiz sobre el `Serialize` manual de `Informe` de la fase 5: `serialize_struct` pide cuántos campos habrá, y `usize::from(bool)` suma 1 por cada campo que aparece solo a veces (`src/avisos/envio.rs:44-45`).
