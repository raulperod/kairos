# Notas de Rust — Días hábiles y festivos

Conceptos que aparecieron en las tareas de festivos, sin repetir los de las notas anteriores. Las
rutas son relativas a `api/`; los números de línea pueden moverse si el archivo cambia.

## 1. `Arc` para compartir una lista entre muchas series

El motor de recurrencia es puro: no consulta la base. Cada `Serie` necesita la lista de festivos, y
una carga de Hoy o del calendario arma muchas series con la misma lista. `Serie` la guarda así
(`src/recurrencia/serie.rs`):

```rust
/// La lista de festivos, compartida entre las series de una misma carga.
pub festivos: Arc<Festivos>,
```

`Arc<T>` es un puntero con contador de referencias: el valor vive en el heap una sola vez y se
libera cuando desaparece el último dueño. Clonarlo no copia la lista, solo suma uno al contador.
Por eso al construir la serie se escribe `Arc::clone(festivos)` (`src/actividades/filas.rs`):

```rust
.map(|serie| {
    serie
        .con_habiles(sin_pausas.si_no_habil, Arc::clone(festivos))
        .con_resueltas(Arc::clone(&self.resueltas))
})
```

`Arc::clone(x)` y `x.clone()` hacen lo mismo aquí; la primera forma deja ver que es barata. Las
otras salidas eran peores: copiar el `BTreeMap` en cada serie, o una referencia `&'a Festivos`, que
metería un parámetro de vida en `Serie` y en todo lo que la contiene. La `A` es de «atómico»: el
contador se puede tocar desde varios hilos. En el Worker solo hay uno y `Rc` alcanzaría, pero `Arc`
además permite la lista vacía en un `static` de las pruebas (`src/actividades/pruebas_vista.rs`),
que exige un tipo `Sync`:

```rust
pub(super) static SIN_FESTIVOS: std::sync::LazyLock<Arc<Festivos>> =
    std::sync::LazyLock::new(Arc::default);
```

`Arc` solo presta el contenido para leer. No hace falta más: la lista no cambia durante una
petición.

## 2. `BTreeMap::range` para «los festivos de este rango»

`Festivos` es un tipo nuevo que envuelve un `BTreeMap` (`src/recurrencia/habiles.rs`), así nadie
de fuera depende de cómo se guarda:

```rust
pub struct Festivos(BTreeMap<NaiveDate, Festivo>);
```

Como el mapa está ordenado por fecha, `range` salta directo a la primera clave del rango, sin
recorrer las anteriores:

```rust
pub fn entre(&self, desde: NaiveDate, hasta: NaiveDate) -> impl Iterator<Item = &Festivo> {
    self.0
        .range(desde..)
        .map(|(_, festivo)| festivo)
        .take_while(move |festivo| festivo.fecha <= hasta)
}
```

Lo natural sería `range(desde..=hasta)`, pero `BTreeMap::range` **entra en pánico** si el inicio es
mayor que el fin. Con `range(desde..)` y `take_while`, un rango al revés da un iterador vacío. El
`move` copia `hasta` dentro de la closure, que sobrevive a la función. En la edición 2024 el
`impl Iterator` de retorno ya toma prestado de `self` sin escribir `+ '_` (compara con la nota de
ausencias).

`en(dia)` usa `get`, y `es_habil` se apoya en él. Con pocas decenas de fechas un `Vec` también
serviría; el mapa da la búsqueda y el rango ordenado sin escribirlos.

## 3. Separar `original` de `toca`

Antes, una fecha de una serie era un `NaiveDate`. Ahora son dos cosas distintas
(`src/recurrencia/generar.rs`):

```rust
/// Una fecha de la serie: la de la regla y el día en que toca hacerla.
pub struct FechaGenerada {
    pub original: NaiveDate,
    pub toca: NaiveDate,
}
```

- `original` es la **identidad**: con ella se guarda lo completado, se pospone y se comenta. No
  cambia aunque cambie la lista de festivos.
- `toca` es **cuándo**: con ella se filtra el rango, se miran las pausas y se mide el atraso.

Dos fechas del mismo tipo se confunden fácil, y el compilador no avisa si se pasan al revés. Un
`struct` con nombres obliga a escribir cuál se quiere (`g.original` o `g.toca`), mejor que una
tupla `(NaiveDate, NaiveDate)`. De paso, `fecha_inicio` y `fecha_fin` se comparan con la original y
`generadas` devuelve las que **tocan** en el rango; para eso busca originales hasta 31 días antes y
después (`margen`).

A dónde va una fecha se dice con un enum, no con un `Option` (`src/recurrencia/habiles.rs`):

```rust
pub enum Destino {
    /// Se queda en su día.
    Queda,
    /// No se genera.
    Salta,
    /// Toca en otro día, que siempre es hábil.
    Pasa(NaiveDate),
}
```

`Queda` y `Pasa` se distinguen al resolver choques: una fecha que está en su propio día le gana a
la que llega de otro (`con_destino`, en `generar.rs`). Una ya resuelta (`Serie::resueltas`) no
pasa por `destino`: está en el día en que tocaba, y ahí gana como una propia.
