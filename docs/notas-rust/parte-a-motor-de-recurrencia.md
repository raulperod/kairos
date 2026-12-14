# Notas de Rust — Parte A: motor de recurrencia

Conceptos que introdujo cada tarea, escritos por quien la implementó. Las referencias `archivo:línea` corresponden al commit de esa tarea y pueden haberse movido después.

## Tarea 1

- `struct` y `enum` con datos: `Regla` (regla.rs:75) es un enum cuyas variantes cargan datos distintos (`Diaria { intervalo }`, `Anual { mes, dia }`); `DiasSemana(u8)` (línea 10) es un struct de tupla que envuelve un número.
- `match` exhaustivo: el compilador obliga a cubrir todas las variantes (p. ej. `campo()` en línea 100 y `a_campos()` en 208); si se agrega una variante nueva, no compila hasta manejarla.
- `Result<T, E>` y `?`: `desde_campos` (línea 162) devuelve `Result`; el `?` en `validar_intervalo(c.intervalo)?` (línea 167) sale temprano con el error si falla o desenvuelve el valor si sale bien.
- `derive(Debug, Clone, PartialEq)` (líneas 9, 74, 85, 129) genera automáticamente impresión de depuración, copia y comparación, lo que permite `assert_eq!` en las pruebas.


## Tarea 2

- Préstamos: `fechas(serie: &Serie, ...)` (generar.rs, firma de `fechas`) presta la serie sin moverla; el llamador sigue usándola. `Serie::nueva` en cambio recibe `regla` y `pausas` por valor (serie.rs) y los mueve dentro de la serie.
- `Option<T>`: `fecha_fin: Option<NaiveDate>` y `Pausa.hasta` (serie.rs); `is_some_and` evalúa la condición solo si hay valor. `checked_add_days` devuelve `Option` en vez de desbordar, y `while let Some(dia)` en `diaria` (generar.rs) recorre hasta que sea `None`.
- `Vec<T>` e iteradores: `fechas` devuelve un `Vec<NaiveDate>`; `pausas.iter().any(...)` (serie.rs) recorre sin consumir el vector.


## Tareas 3 a 5

`chrono::Weekday` es un enum de días y `Datelike` es un trait que hay que traer con `use` para poder llamar `weekday()` y `num_days_from_ce()` sobre una fecha (generar.rs:5, 27-29). `Weekday::try_from(u8)` convierte un número en día y devuelve `Result`, que aquí se maneja con `.ok()` en vez de `unwrap` (generar.rs:41).


funciones privadas auxiliares (sin `pub`) que solo ve el módulo, para repartir la lógica (generar.rs:58-80). `Option` encadenado con `and_then`, `?` y `ok()` evita pánicos: `anio_y_mes(mes).and_then(|(anio, m)| dia_ajustado(anio, m, dia))` devuelve `None` si algo no es representable y el `while let` termina solo (generar.rs:84-92).


`rem_euclid` da un resto siempre no negativo (generar.rs:105, 112), y los `as u64` van acompañados de comentario porque el valor está acotado. `let ... else { break }` (generar.rs:127) sale del bucle si un `Option` es `None`, y los iteradores encadenados (`filter_map`, `filter`, `collect`) construyen la lista del mes.


## Tarea 6

- `impl`/funciones con `&Serie`: `cortar` (corte.rs) recibe una referencia y no consume la serie. `clone()` (corte.rs, `serie.clone()`) copia de verdad toda la serie (incluido el `Vec` de pausas) para poder modificar `fecha_fin` sin tocar la original.
- `filter` con closures: `generadas.into_iter().filter(|dia| !en_pausa(serie, *dia))` en `fechas` y `.any(|p| ...)` en `en_pausa` (generar.rs); la closure captura `serie` del entorno.


## Tarea 7

- Slices `&[Registro]` (ocurrencia.rs, firma de `ocurrencias`): una vista prestada de una secuencia, sin copiarla ni ser dueño de ella.
- `HashMap` (ocurrencia.rs, `por_fecha`): busca el registro de una fecha en tiempo constante en vez de recorrer la lista por cada fecha; al coleccionar, la clave repetida se sobrescribe, por eso gana el último.
- `sort_by_key` (final de `ocurrencias`): ordena con una clave; la tupla (efectiva, original) ordena por la primera y desempata por la segunda.


## Tareas 8 y 9

- Constantes: `pub const VENTANA_ARRASTRE_DIAS: i64 = 90;` (hoy.rs:8) se evalúa en compilación y no ocupa memoria en ejecución; se usa en hoy.rs:24 en vez del número suelto.
- Fechas con `chrono`: `checked_sub_days(Days::new(..))` (hoy.rs:23-25) devuelve `Option` en lugar de entrar en pánico al desbordar; se resuelve con `unwrap_or`. (Se usó `Days` en vez de `Duration`, porque la resta con `Duration` puede entrar en pánico.)
- Composición: `para_hoy` solo llama a `ocurrencias` (ya probada) y filtra con `.filter(..).collect()`; `match (serie.arrastrar, hoy.pred_opt())` (hoy.rs:19-30) decide con dos valores a la vez.


- Conversión numérica explícita: `f64::from(c.completadas) / f64::from(divisor)` (cumplimiento.rs:46); se usa `From` porque u32 -> f64 no pierde datos (el `as f64` del brief haría lo mismo, pero `From` solo compila si la conversión es segura). `saturating_sub` (línea 45) evita el desbordamiento de u32 al restar.
- `Option` como "no aplica": `porcentaje: Option<f64>` y `(divisor > 0).then(|| ..)` (línea 46) devuelve `None` cuando no hay nada contra qué medir, en vez de dividir entre cero.
- `rev()` en iteradores: `.iter().rev()` (cumplimiento.rs:66) recorre cada tramo del más reciente al más antiguo sin crear otro vector; el `loop` con `return total` sale en cuanto la racha se corta.

