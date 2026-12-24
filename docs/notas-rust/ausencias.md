# Notas de Rust — Ausencias y suplentes

Conceptos que aparecieron en las tareas de ausencias y suplentes, agrupados por tema y sin repetir lo que ya explican las notas anteriores (fases 2 a 5 y partes A a E; cuando un tema vuelve con un matiz nuevo, se dice). Las referencias `archivo:línea` se verificaron contra el código actual de la rama `ausencias-y-suplentes` y pueden moverse si el archivo cambia. Todas las rutas son relativas a `api/`.

# Parte A — La cobertura, un cálculo puro

## 1. Un módulo sin D1 que decide todo

`ausencias::cobertura` (`src/ausencias/cobertura.rs`) no sabe nada de D1, de rutas ni de la hora: recibe series, ausencias y tramos ya cargados y devuelve una `Cobertura` (`:31-46`). Con ella las rutas preguntan qué fechas quedan en pausa (`pausas_virtuales`, `:50`) y quién cubre cada fecha (`suplente`, `:73`). Matiz sobre lo puro en nativo de la fase 5: aquí todo el módulo es puro, así que sus pruebas (`src/ausencias/pruebas_cobertura.rs`) corren con `cargo test` sin simular nada. Lo mismo pasa con `reglas.rs` y `resumen.rs`: las rutas (`src/rutas/ausencias.rs`) solo cargan, llaman y guardan.

## 2. `BTreeSet` y `BTreeMap` para tener los días en orden

Matiz sobre el `BTreeMap` de la fase 4: `SerieAfectada` guarda los días pausados en un `BTreeSet<NaiveDate>` y los cubiertos en un `BTreeMap<NaiveDate, i64>` (`src/ausencias/cobertura.rs:17-18`). Los dos recorren sus claves de menor a mayor, y de eso depende `pausas_virtuales`: puede juntar días seguidos en rachas con una sola pasada, sin ordenar antes (`:54-60`). Con un `HashSet` el orden sería cualquiera y las rachas saldrían partidas.

## 3. Juntar rachas con `last_mut` y una guarda

```rust
match rachas.last_mut() {
    Some((_, hasta)) if hasta.succ_opt() == Some(dia) => *hasta = dia,
    _ => rachas.push((dia, dia)),
}
```

(`src/ausencias/cobertura.rs:56-59`, y la función `rachas` de `src/actividades/vista.rs:397-406`). `last_mut()` presta el último elemento como `Option<&mut (NaiveDate, NaiveDate)>`. El patrón desarma la tupla prestada, así que `hasta` es un `&mut NaiveDate`, y la guarda `if` solo deja entrar si el día sigue al último de la racha. Dentro, `*hasta = dia` alarga la racha en su lugar; si no, se empieza otra. El brazo `_` no nombra nada de lo prestado, así que ahí el préstamo ya no cuenta y el `push` compila.

## 4. Salir pronto de un iterador con `peekable`

`afectada` filtra las ausencias de la titular sin juntarlas en un `Vec`, y si no hay ninguna devuelve `None` (`src/ausencias/cobertura.rs:120-124`):

```rust
let mut propias = ausencias.iter().filter(|a| a.usuario_id == titular).peekable();
propias.peek()?;
```

`peekable()` envuelve el iterador para poder mirar el siguiente elemento sin consumirlo; `peek()` da `Option<&&Ausencia>` y el `?` sale de la función si es `None`. Después el mismo iterador se recorre entero en el `for` (`:130`), con el primer elemento incluido.

## 5. Recorrer los días de un periodo: `iter_days` y `take_while`

`ausencia.desde.iter_days()` es un iterador sin fin de chrono que da el día y los siguientes; `take_while(|d| *d <= ausencia.hasta)` lo corta en el último día de la ausencia, incluido (`src/ausencias/cobertura.rs:131-135`). Es más claro que un bucle con un contador y `checked_add_days`, y no puede pasarse del final.

## 6. `Option::filter` para descartar un valor que no sirve

`.map(|t| t.suplente_id).filter(|&s| ausencia_en(ausencias, s, dia).is_none())` (`src/ausencias/cobertura.rs:141-142`): si la suplente de ese tramo también está ausente ese día, el `Some` se vuelve `None` y el día queda pausado. `filter` sobre un `Option` se lee como el de los iteradores: conserva el valor solo si cumple. El mismo truco en `Parte::recortar` (`src/actividades/vista.rs:364`): `desde.filter(|d| *d < inicio)` solo agrega la pausa de antes si hay hueco.

## 7. Devolver un iterador que presta: `impl Iterator + '_`

```rust
pub fn cubiertas(&self, serie_id: i64) -> impl Iterator<Item = (NaiveDate, i64)> + '_ {
    self.series.get(&serie_id).into_iter().flat_map(|s| s.cubiertos.iter().map(|(dia, suplente)| (*dia, *suplente)))
}
```

(`src/ausencias/cobertura.rs:78-83`). El tipo real de ese iterador es largo e imposible de escribir; `impl Iterator<Item = ..>` dice solo lo que promete. El `+ '_` avisa que el iterador presta de `self`: no puede vivir más que la `Cobertura`. `Option::into_iter()` convierte el `Option<&SerieAfectada>` en un iterador de cero o un elementos, así una serie no afectada da un iterador vacío sin `match`. Matiz sobre el `'_` de la fase 5: aquí va en el tipo de retorno, no en un parámetro.

En la otra punta, `rachas(dias: impl Iterator<Item = NaiveDate>)` (`src/actividades/vista.rs:397`) usa `impl Trait` como parámetro: acepta cualquier iterador de fechas, como el `map` de `cubiertas` (`:344`) o ese mismo con un `filter` encima (`:353-358`).

## 8. Patrones de slice para "exactamente una persona"

Matiz sobre los patrones de la fase 2: `match personas.as_slice() { [unica] => Some(unica.id), _ => None }` (`src/ausencias/cobertura.rs:101-106`). `[unica]` solo coincide con un slice de un elemento y lo nombra; cero o dos o más caen en `_`. Es la regla "con exactamente un responsable" escrita tal cual, sin `len() == 1` ni `[0]`. La repite `nombre_de_la_titular` (`src/actividades/vista.rs:409-417`).

# Parte B — Reglas y tramos

## 9. Tipos `Copy` y la sintaxis de actualización `..tramo`

`Ausencia` y `Tramo` derivan `Clone, Copy` (`src/ausencias/filas.rs:69`, `:78`): solo llevan números y fechas, así que copiarlos cuesta lo mismo que copiar una referencia. Eso permite:

- **`for &tramo in actuales`** (`src/ausencias/reglas.rs:110`): el patrón `&tramo` desarma la referencia y copia el valor.
- **Actualizar un campo y copiar el resto:** `Tramo { hasta: tramo.hasta.min(ausencia.hasta), ..tramo }` (`reglas.rs:119-122`). El `..tramo` va al final y llena los campos que no se nombraron. Como `Tramo` es `Copy`, `tramo` sigue usable después; con un tipo que no lo fuera, los campos movidos lo dejarían inservible. Lo mismo en `recortar_tramos` con `.map(|&t| Tramo { hasta: .., ..t })` (`:155-158`) y en la ruta de cancelar, `Ausencia { hasta, ..vieja }` (`src/rutas/ausencias.rs:392`).

## 10. Un enum con dato para la decisión de cancelar

`Cancelacion` tiene una variante sin dato y otra con la fecha a la que se acorta (`src/ausencias/reglas.rs:81-86`). La función pura decide (`:88-94`) y la ruta hace `match` sobre el resultado sin repetir la regla (`src/rutas/ausencias.rs:371-388`). Así "cancelar una que empezó hoy" no puede terminar en un periodo con `hasta` antes de `desde`: ese caso no tiene variante.

## 11. Rangos como valores: `(1..=90).contains(&dias)`

`validar_duracion` comprueba la duración con un rango inclusivo (`src/ausencias/reglas.rs:18-19`). `1..=DIAS_MAXIMOS` es un valor de tipo `RangeInclusive<i64>` y `contains` recibe una referencia. Se lee como la regla: "de 1 a 90 días, los dos incluidos".

## 12. `sort_unstable` + `dedup` y `slice::from_ref`

- Para comparar o consultar listas de ids sin repetidos, las rutas ordenan y quitan duplicados: `personas.sort_unstable(); personas.dedup();` (`src/rutas/ausencias.rs:554-555`). `dedup` solo quita repetidos **seguidos**, por eso va después de ordenar. `sort_unstable` no conserva el orden de los iguales, que con enteros da lo mismo, y no pide memoria extra.
- **`std::slice::from_ref(&escrita)`** (`src/rutas/ausencias.rs:542`) convierte una referencia a un valor en un slice de un elemento, sin copiarlo ni crear un `Vec`. Así `con_resumen`, que recibe `&[AusenciaListada]`, sirve igual para la lista completa y para la ausencia recién escrita.

## 13. `TryFrom` pasado como función

Matiz sobre el `TryFrom` de `parte-d-permisos-y-api.md`: las filas de D1 se convierten con `.map(Ausencia::try_from)` y `.map(Tramo::try_from)` (`src/ausencias/filas.rs:127`, `:132`), sin escribir una closure: el método asociado ya es una función de `&FilaAusencia` a `Resultado<Ausencia>`. Dentro, la closure `corrupta` arma el error y se reutiliza con `ok_or_else(corrupta)` en las dos fechas (`:91-96`), así el texto del error se escribe una sola vez y solo se arma si falla.

# Parte C — Partes de una serie en `vista.rs`

## 14. Un enum `Copy + Hash` como parte de una clave

`Parte` (`src/actividades/vista.rs:299-307`) dice de quién son las fechas de una serie: `Toda`, `Titular` o `Suplente(i64)`. Deriva `Copy`, `PartialEq`, `Eq` y `Hash`, así que:

- Sus métodos lo reciben por valor (`fn tiene(self, ..)`, `:335`) y se compara con `==` (`:336`).
- Sirve dentro de una clave de `HashMap`: `type Atenciones = HashMap<(i64, Parte), Atencion>;` (`src/actividades/detalle.rs:376`) guarda una racha por cada par (serie, parte). Una tupla es `Hash` si todos sus campos lo son.

`Parte::recortar` (`src/actividades/vista.rs:340-379`) convierte cada parte en pausas del motor de recurrencia: el motor no sabe de ausencias, solo de pausas, así que la titular ve su serie con lo cubierto en pausa y cada suplente la ve con todo lo demás en pausa.

## 15. `NaiveDate::MIN`, `pred_opt` y `succ_opt` en los extremos

Para pausar "todo lo de fuera" de las rachas de una suplente, `recortar` empieza en `NaiveDate::MIN` (`src/actividades/vista.rs:362`) y avanza con `fin.succ_opt()` (`:370`). `succ_opt` y `pred_opt` devuelven `Option` porque la primera y la última fecha representables no tienen día anterior o siguiente: en vez de un pánico, `desde` queda en `None` y no se agrega la pausa final (`:372-374`). Matiz sobre el `succ_opt` de la fase 4: aquí el `None` es parte del algoritmo, no un caso imposible.

## 16. `let ... else` con un patrón anidado

Matiz sobre el `let ... else` de las notas anteriores: `let Some(Alcance::Persona(persona)) = alcance else { return true; };` (`src/actividades/vista.rs:383-385`) pide a la vez que haya alcance y que sea de una persona. Un equipo o una carga sin alcance salen por el `else` en una línea, y el resto de la función trabaja con `persona` sin anidar `match`.
