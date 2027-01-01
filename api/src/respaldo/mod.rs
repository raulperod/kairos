//! El respaldo de la base: un archivo SQL que carga una D1 nueva o SQLite.
//!
//! Aquí solo se escribe el texto a partir de lo ya leído; no sabe de D1 ni de HTTP.

mod sql;

pub use sql::identificador;

use chrono::{NaiveDate, NaiveDateTime, Timelike};
use serde::Serialize;
use serde_json::Value;

#[cfg(test)]
mod pruebas;

/// Tablas cuyas filas caducan solas y no sirven en otra base: solo va su estructura.
pub const TABLAS_SIN_FILAS: [&str; 5] = [
    "sesiones",
    "solicitudes_mcp",
    "limites_mcp",
    "avisos_enviados",
    "estado_avisos",
];

/// Un valor de una columna, como lo guarda SQLite.
#[derive(Debug, Clone, PartialEq)]
pub enum Valor {
    Nulo,
    Entero(i64),
    Real(f64),
    Texto(String),
    Binario(Vec<u8>),
}

/// Una fila de `sqlite_master`; se reciben en orden de `rowid`.
pub struct Objeto {
    pub tipo: String,
    pub nombre: String,
    pub tabla: String,
    /// Nulo en los índices automáticos.
    pub sql: Option<String>,
}

/// Las filas leídas de una tabla.
pub struct Tabla {
    pub nombre: String,
    pub columnas: Vec<String>,
    pub filas: Vec<Vec<Valor>>,
}

/// Todo lo leído de la base para armar el respaldo.
pub struct Lectura {
    pub objetos: Vec<Objeto>,
    pub tablas: Vec<Tabla>,
    /// Los contadores de `sqlite_sequence`: tabla y último id.
    pub secuencias: Vec<(String, i64)>,
}

/// El archivo armado.
pub struct Respaldo {
    pub texto: String,
    /// Filas de tablas, sin contar las de `sqlite_sequence`.
    pub filas: u64,
}

/// Lo que le falta a la administración en cuanto a respaldos.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Atraso {
    Nunca,
    Vencido,
}

/// Convierte un valor como llega de D1. Un arreglo de bytes es un dato binario.
pub fn valor_de_json(v: &Value) -> Valor {
    match v {
        Value::Null => Valor::Nulo,
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(entero), _) => Valor::Entero(entero),
            (None, Some(real)) => Valor::Real(real),
            (None, None) => Valor::Texto(n.to_string()),
        },
        Value::String(t) => Valor::Texto(t.clone()),
        Value::Array(elementos) => {
            let bytes: Option<Vec<u8>> = elementos
                .iter()
                .map(|e| e.as_u64().and_then(|n| u8::try_from(n).ok()))
                .collect();
            bytes.map_or_else(|| Valor::Texto(v.to_string()), Valor::Binario)
        }
        otro => Valor::Texto(otro.to_string()),
    }
}

/// Marca como revocadas las conexiones MCP que seguían vigentes: sus permisos viven en el KV de
/// `kairos-mcp` y no deben valer en la base restaurada, donde una cuenta dada de baja después del
/// respaldo vuelve a estar activa. Cada quien conecta su IA otra vez.
pub fn revocar_conexiones(lectura: &mut Lectura, ahora_iso: &str) {
    for tabla in &mut lectura.tablas {
        if tabla.nombre != "conexiones_mcp" {
            continue;
        }
        let Some(columna) = tabla.columnas.iter().position(|c| c == "revocada_en") else {
            continue;
        };
        for valor in tabla.filas.iter_mut().filter_map(|f| f.get_mut(columna)) {
            if *valor == Valor::Nulo {
                *valor = Valor::Texto(ahora_iso.to_string());
            }
        }
    }
}

/// El nombre de la última migración aplicada: la fila de `d1_migrations` con el mayor `id`, de la
/// misma lectura que el resto del archivo. `None` si la tabla no está o no tiene filas.
pub fn ultima_migracion(lectura: &Lectura) -> Option<String> {
    let tabla = lectura
        .tablas
        .iter()
        .find(|t| t.nombre == "d1_migrations")?;
    let posicion = |nombre: &str| tabla.columnas.iter().position(|c| c == nombre);
    let (id, nombre) = (posicion("id")?, posicion("name")?);
    tabla
        .filas
        .iter()
        .filter_map(|fila| match (fila.get(id), fila.get(nombre)) {
            (Some(Valor::Entero(id)), Some(Valor::Texto(nombre))) => Some((*id, nombre)),
            _ => None,
        })
        .max_by_key(|(id, _)| *id)
        .map(|(_, nombre)| nombre.clone())
}

/// Las tablas de SQLite y de Cloudflare no son de Kairos.
fn es_interna(nombre: &str) -> bool {
    nombre.starts_with("sqlite_") || nombre.starts_with("_cf_")
}

fn lleva_filas(nombre: &str) -> bool {
    !es_interna(nombre) && !TABLAS_SIN_FILAS.contains(&nombre)
}

/// Las tablas cuyas filas hay que leer.
pub fn tablas_a_leer(objetos: &[Objeto]) -> Vec<String> {
    objetos
        .iter()
        .filter(|o| o.tipo == "table" && lleva_filas(&o.nombre))
        .map(|o| o.nombre.clone())
        .collect()
}

/// Escribe el archivo: tablas, filas, índices, disparadores, vistas y contadores.
/// `generado` es la hora local de Hermosillo.
pub fn armar(
    lectura: &Lectura,
    generado: NaiveDateTime,
    ultima_migracion: Option<&str>,
) -> Respaldo {
    // Todo va a un solo `String`, línea por línea, sin juntar antes las líneas en un `Vec`. La
    // capacidad inicial es una estimación: si se queda corta, el `String` crece y el pico de
    // memoria puede pasar del tamaño del archivo.
    let mut texto = String::with_capacity(capacidad_estimada(lectura));
    let mut linea = |l: &str| {
        texto.push_str(l);
        texto.push('\n');
    };
    linea("-- Respaldo de Kairos");
    linea(&format!(
        "-- Generado: {} {:02}:{:02} (America/Hermosillo)",
        generado.date(),
        generado.hour(),
        generado.minute()
    ));
    linea(&format!(
        "-- Última migración: {}",
        ultima_migracion.unwrap_or("ninguna")
    ));
    linea(
        "-- Trae los pendientes y los datos de acceso de todas las cuentas. \
         Guárdalo como guardarías una contraseña y no lo compartas.",
    );
    linea("-- Para restaurarlo, sigue la sección «Respaldo y mudanza» del README.");
    linea("PRAGMA defer_foreign_keys=TRUE;");

    // Primero las tablas; lo demás va después de las filas, para que no se dispare al cargarlas.
    let (tablas, resto): (Vec<&Objeto>, Vec<&Objeto>) = lectura
        .objetos
        .iter()
        .filter(|o| !es_interna(&o.nombre) && !es_interna(&o.tabla))
        .partition(|o| o.tipo == "table");
    let sentencia = |o: &&Objeto| o.sql.as_deref().map(terminar);

    for s in tablas.iter().filter_map(sentencia) {
        linea(&s);
    }
    let mut filas = 0;
    for tabla in lectura.tablas.iter().filter(|t| lleva_filas(&t.nombre)) {
        for fila in &tabla.filas {
            linea(&sql::insercion(&tabla.nombre, &tabla.columnas, fila));
            filas += 1;
        }
    }
    for s in resto.iter().filter_map(sentencia) {
        linea(&s);
    }

    if !lectura.secuencias.is_empty() {
        // Cargar las filas ya dejó un contador por tabla, y `sqlite_sequence` no tiene llave: sin
        // borrarlo quedarían dos y SQLite haría caso al primero, con lo que reutilizaría ids.
        linea(&format!(
            "DELETE FROM {};",
            sql::identificador("sqlite_sequence")
        ));
        let columnas = ["name".to_string(), "seq".to_string()];
        for (nombre, seq) in &lectura.secuencias {
            let fila = [Valor::Texto(nombre.clone()), Valor::Entero(*seq)];
            linea(&sql::insercion("sqlite_sequence", &columnas, &fila));
        }
    }

    Respaldo { texto, filas }
}

/// Bytes aproximados del archivo, para reservar de una vez: la estructura, y por cada fila sus
/// nombres de columna y unos bytes por valor. Si se queda corta, el `String` crece solo.
fn capacidad_estimada(lectura: &Lectura) -> usize {
    let estructura: usize = lectura
        .objetos
        .iter()
        .filter_map(|o| o.sql.as_ref())
        .map(|s| s.len() + 2)
        .sum();
    let filas: usize = lectura
        .tablas
        .iter()
        .map(|t| {
            let fija = 30 + t.nombre.len() + t.columnas.iter().map(|c| c.len() + 4).sum::<usize>();
            t.filas.len() * (fija + t.columnas.len() * 16)
        })
        .sum();
    1024 + estructura + filas + lectura.secuencias.len() * 64
}

/// Cierra una sentencia de la estructura. SQLite guarda el `sql` sin los espacios del final: si
/// la última línea trae un comentario `--`, el `;` pegado quedaría dentro de él.
fn terminar(sql: &str) -> String {
    let ultima = sql.lines().last().unwrap_or("");
    if ultima.contains("--") {
        format!("{sql}\n;")
    } else {
        format!("{sql};")
    }
}

/// Lo que falta comprobar del código de verificación al bajar el respaldo.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Codigo<'a> {
    /// La cuenta no tiene la verificación en dos pasos activa: basta la contraseña, y un código
    /// que llegue se ignora.
    NoSePide,
    /// Está activa pero no hay secreto guardado: un estado roto. No basta la contraseña; la
    /// ruta responde un error interno, como el inicio de sesión.
    SinSecreto,
    /// Está activa y no llegó código (o llegó en blanco): 422 sin contar como intento.
    Falta,
    /// Está activa: hay que comprobar este código, ya sin espacios, con el secreto cifrado.
    Comprobar {
        secreto_cifrado: &'a str,
        codigo: &'a str,
    },
}

/// Qué pedir del código según la cuenta: `totp_activo` y su secreto cifrado, y el código recibido.
pub fn codigo_pedido<'a>(
    totp_activo: bool,
    secreto_cifrado: Option<&'a str>,
    codigo: Option<&'a str>,
) -> Codigo<'a> {
    if !totp_activo {
        return Codigo::NoSePide;
    }
    let Some(secreto_cifrado) = secreto_cifrado else {
        return Codigo::SinSecreto;
    };
    match codigo.map(str::trim).filter(|c| !c.is_empty()) {
        Some(codigo) => Codigo::Comprobar {
            secreto_cifrado,
            codigo,
        },
        None => Codigo::Falta,
    }
}

/// El aviso de respaldo atrasado de Hoy a partir de la consulta del último (`creado_en`). Si la
/// consulta falló o la fecha no se lee, `Err` con un motivo para la bitácora del Worker, sin
/// valores de los datos: la ruta lo anota y no muestra el aviso, en vez de tumbar Hoy.
pub fn atraso_para_hoy<E>(
    ultimo: Result<Option<&str>, E>,
    zona: &str,
    hoy: NaiveDate,
) -> Result<Option<Atraso>, &'static str> {
    let ultimo = match ultimo {
        Ok(None) => None,
        Ok(Some(creado_en)) => Some(
            crate::reloj::fecha_local(creado_en, zona)
                .map_err(|_| "la fecha del último respaldo no se puede leer")?,
        ),
        Err(_) => return Err("no se pudo consultar el último respaldo"),
    };
    Ok(atraso(ultimo, hoy))
}

/// Nombre del archivo que baja el navegador, con el día local.
pub fn nombre_de_archivo(dia: NaiveDate) -> String {
    format!("kairos-respaldo-{dia}.sql")
}

/// `None` si hay un respaldo de los últimos 30 días.
pub fn atraso(ultimo: Option<NaiveDate>, hoy: NaiveDate) -> Option<Atraso> {
    match ultimo {
        None => Some(Atraso::Nunca),
        Some(ultimo) if (hoy - ultimo).num_days() > 30 => Some(Atraso::Vencido),
        Some(_) => None,
    }
}
