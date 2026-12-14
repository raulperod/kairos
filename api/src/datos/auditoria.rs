//! Bitácora de auditoría (solo wasm32).
//!
//! `detalle` jamás lleva contraseñas, códigos, secretos ni el valor de la cookie.

use super::{entero, entero_o_nulo, error_bd, lote, sentencia as preparar, texto};
use crate::bitacora::{ENTRADAS_POR_PAGINA, FiltrosBitacora, IdsMencionados, ids_mencionados};
use crate::error::{ErrorApi, Resultado};
use crate::reloj::{fecha_local, hora_local, inicio_del_dia_utc, instante_iso};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use worker::wasm_bindgen::JsValue;
use worker::{D1Database, D1PreparedStatement, console_error};

/// Una entrada de la bitácora tal como la ve el administrador.
#[derive(Debug, Serialize)]
pub struct EntradaBitacora {
    pub id: i64,
    pub creado_en: String,
    /// Fecha local de `creado_en`.
    pub fecha: NaiveDate,
    /// Hora local `HH:MM` de `creado_en`.
    pub hora: String,
    pub usuario_id: Option<i64>,
    pub usuario_nombre: Option<String>,
    pub accion: String,
    pub entidad: String,
    pub entidad_id: Option<i64>,
    /// El JSON guardado; `{}` si no se puede leer.
    pub detalle: serde_json::Value,
    /// Nombres de hoy de lo que la entrada menciona.
    pub nombres: Nombres,
}

/// Nombre actual de cada cosa que una entrada menciona; `null` si no menciona esa cosa o si
/// ya no existe.
#[derive(Debug, Default, Serialize)]
pub struct Nombres {
    pub equipo: Option<String>,
    pub categoria: Option<String>,
    pub cuenta: Option<String>,
    pub actividad: Option<String>,
    /// Los responsables de `detalle.responsables` (`serie.crear`, `serie.cortar`), en el mismo
    /// orden; quien ya no existe se omite.
    pub responsables: Vec<String>,
}

/// Una página de la bitácora, de la entrada más reciente a la más antigua.
#[derive(Debug, Serialize)]
pub struct PaginaBitacora {
    pub entradas: Vec<EntradaBitacora>,
    /// id para `antes`, o null
    pub siguiente: Option<i64>,
}

/// Fila de `auditoria` con el nombre de quien actuó.
#[derive(Debug, Deserialize)]
struct FilaBitacora {
    id: i64,
    creado_en: String,
    usuario_id: Option<i64>,
    usuario_nombre: Option<String>,
    accion: String,
    entidad: String,
    entidad_id: Option<i64>,
    detalle: Option<String>,
}

/// Consulta de la bitácora: `?1`–`?2` rango, `?3` persona, `?4` `antes`; el grupo se agrega
/// con patrones desde `?5`.
const CONSULTA: &str = "SELECT a.id, a.creado_en, a.usuario_id, u.nombre AS usuario_nombre, \
     a.accion, a.entidad, a.entidad_id, a.detalle \
     FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id \
     WHERE a.creado_en >= ?1 AND a.creado_en < ?2 \
     AND (?3 IS NULL OR a.usuario_id = ?3) AND (?4 IS NULL OR a.id < ?4)";

/// Una página (50 entradas) de la bitácora con los filtros, por id descendente. Se lee una
/// fila de más solo para saber si hay página siguiente.
pub async fn consultar(
    bd: &D1Database,
    filtros: &FiltrosBitacora,
    zona: &str,
) -> Resultado<PaginaBitacora> {
    let dia_siguiente = filtros
        .hasta
        .succ_opt()
        .ok_or_else(|| ErrorApi::Interno(format!("sin día siguiente a {}", filtros.hasta)))?;
    let mut valores = vec![
        texto(&inicio_del_dia_utc(filtros.desde, zona)?),
        texto(&inicio_del_dia_utc(dia_siguiente, zona)?),
        entero_o_nulo(filtros.usuario_id),
        entero_o_nulo(filtros.antes),
    ];
    let mut sql = CONSULTA.to_string();
    if let Some(grupo) = filtros.grupo {
        // Los patrones son constantes del código; aun así van enlazados como parámetros.
        // `cambios` es todo menos esos patrones: `NOT LIKE` y todos a la vez.
        let (operador, unir) = if grupo.excluye() {
            ("NOT LIKE", " AND ")
        } else {
            ("LIKE", " OR ")
        };
        let condiciones: Vec<String> = grupo
            .patrones()
            .iter()
            .enumerate()
            .map(|(i, _)| format!("a.accion {operador} ?{}", valores.len() + 1 + i))
            .collect();
        sql.push_str(&format!(" AND ({})", condiciones.join(unir)));
        valores.extend(grupo.patrones().iter().map(|p| texto(p)));
    }
    sql.push_str(&format!(
        " ORDER BY a.id DESC LIMIT {}",
        ENTRADAS_POR_PAGINA + 1
    ));
    let filas: Vec<FilaBitacora> = preparar(bd, &sql, &valores)?
        .all()
        .await
        .map_err(error_bd)?
        .results()
        .map_err(error_bd)?;
    let mut pagina = pagina(filas, zona)?;
    poner_nombres(bd, &mut pagina.entradas).await?;
    Ok(pagina)
}

/// Tablas de las que salen los nombres, en el orden de [`Nombres`]: tabla y columna.
const TABLAS: [(&str, &str); 4] = [
    ("equipos", "nombre"),
    ("categorias", "nombre"),
    ("usuarios", "nombre"),
    // También las actividades terminadas: la fila sigue y tiene título.
    ("series", "titulo"),
];

#[derive(Debug, Deserialize)]
struct FilaNombre {
    id: i64,
    nombre: String,
}

/// Ids enlazados como máximo en una sentencia (D1 admite 100 parámetros por consulta).
const IDS_POR_SENTENCIA: usize = 100;

/// Completa `nombres` con una sola ida a D1: un lote con las lecturas de las 4 tablas, con
/// los ids como parámetros enlazados y a lo más [`IDS_POR_SENTENCIA`] por sentencia. Los
/// responsables se resuelven en la misma lectura de `usuarios` que las cuentas. Tabla y
/// columna son constantes; nada de texto del usuario entra en el SQL.
async fn poner_nombres(bd: &D1Database, entradas: &mut [EntradaBitacora]) -> Resultado<()> {
    let menciones: Vec<IdsMencionados> = entradas
        .iter()
        .map(|e| ids_mencionados(&e.accion, &e.entidad, e.entidad_id, &e.detalle))
        .collect();
    let de_tabla = |i: usize, m: &IdsMencionados| -> Vec<i64> {
        match i {
            0 => m.equipo.into_iter().collect(),
            1 => m.categoria.into_iter().collect(),
            2 => m
                .cuenta
                .into_iter()
                .chain(m.responsables.iter().copied())
                .collect(),
            _ => m.actividad.into_iter().collect(),
        }
    };
    let mut sentencias = Vec::new();
    let mut tablas = Vec::new();
    for (i, (tabla, columna)) in TABLAS.iter().enumerate() {
        let mut ids: Vec<i64> = menciones.iter().flat_map(|m| de_tabla(i, m)).collect();
        ids.sort_unstable();
        ids.dedup();
        for tramo in ids.chunks(IDS_POR_SENTENCIA) {
            let marcas: Vec<String> = (1..=tramo.len()).map(|n| format!("?{n}")).collect();
            let sql = format!(
                "SELECT id, {columna} AS nombre FROM {tabla} WHERE id IN ({})",
                marcas.join(", ")
            );
            let valores: Vec<_> = tramo.iter().map(|id| entero(*id)).collect();
            sentencias.push(preparar(bd, &sql, &valores)?);
            tablas.push(i);
        }
    }
    if sentencias.is_empty() {
        return Ok(());
    }
    let resultados = lote(bd, sentencias).await?;
    let mut nombres: [HashMap<i64, String>; 4] = Default::default();
    for (resultado, i) in resultados.iter().zip(tablas) {
        let filas: Vec<FilaNombre> = resultado.results().map_err(error_bd)?;
        nombres[i].extend(filas.into_iter().map(|f| (f.id, f.nombre)));
    }
    let buscar = |i: usize, id: Option<i64>| id.and_then(|id| nombres[i].get(&id).cloned());
    for (entrada, m) in entradas.iter_mut().zip(&menciones) {
        entrada.nombres = Nombres {
            equipo: buscar(0, m.equipo),
            categoria: buscar(1, m.categoria),
            cuenta: buscar(2, m.cuenta),
            actividad: buscar(3, m.actividad),
            responsables: m
                .responsables
                .iter()
                .filter_map(|id| buscar(2, Some(*id)))
                .collect(),
        };
    }
    Ok(())
}

/// Corta en [`ENTRADAS_POR_PAGINA`] y convierte cada fila a la hora local.
fn pagina(mut filas: Vec<FilaBitacora>, zona: &str) -> Resultado<PaginaBitacora> {
    let hay_mas = filas.len() > ENTRADAS_POR_PAGINA;
    filas.truncate(ENTRADAS_POR_PAGINA);
    let siguiente = if hay_mas {
        filas.last().map(|f| f.id)
    } else {
        None
    };
    let entradas = filas
        .into_iter()
        .map(|f| entrada(f, zona))
        .collect::<Resultado<Vec<_>>>()?;
    Ok(PaginaBitacora {
        entradas,
        siguiente,
    })
}

fn entrada(fila: FilaBitacora, zona: &str) -> Resultado<EntradaBitacora> {
    let detalle = fila
        .detalle
        .as_deref()
        .and_then(|t| serde_json::from_str(t).ok())
        .unwrap_or_else(|| serde_json::Value::Object(serde_json::Map::new()));
    Ok(EntradaBitacora {
        id: fila.id,
        fecha: fecha_local(&fila.creado_en, zona)?,
        hora: hora_local(&fila.creado_en, zona)?,
        creado_en: fila.creado_en,
        usuario_id: fila.usuario_id,
        usuario_nombre: fila.usuario_nombre,
        accion: fila.accion,
        entidad: fila.entidad,
        entidad_id: fila.entidad_id,
        detalle,
        nombres: Nombres::default(),
    })
}

/// Lo que describe una fila de `auditoria` (salvo `entidad_id`).
#[derive(Debug, Clone, Copy)]
pub struct Registro<'a> {
    /// Quien actúa.
    pub usuario_id: Option<i64>,
    pub accion: &'a str,
    pub entidad: &'a str,
    /// JSON sin contraseñas, hashes, secretos ni códigos.
    pub detalle: &'a str,
    pub ahora_ms: i64,
}

/// Sentencia que inserta la fila, para meterla en el MISMO lote que la operación que
/// describe: o quedan las dos o ninguna.
pub fn sentencia(
    bd: &D1Database,
    registro: &Registro,
    entidad_id: Option<i64>,
) -> Resultado<D1PreparedStatement> {
    preparar(
        bd,
        "INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en) \
         VALUES (?, ?, ?, ?, ?, ?)",
        &[
            entero_o_nulo(registro.usuario_id),
            texto(registro.accion),
            texto(registro.entidad),
            entero_o_nulo(entidad_id),
            texto(registro.detalle),
            texto(&instante_iso(registro.ahora_ms)),
        ],
    )
}

/// Como [`sentencia`], pero la fila solo se inserta si se cumple `condicion` (SQL), y
/// `entidad_id` es una expresión SQL (p. ej. una subconsulta por el registro recién creado).
///
/// Sirve para operaciones condicionadas (`ON CONFLICT DO NOTHING`, `UPDATE … WHERE …`): la
/// condición debe cumplirse solo si la operación ocurrió. En `entidad_id` y `condicion`, los
/// parámetros son `?6`, `?7`, … y se toman de `valores` en orden (`?1`–`?5` son del registro).
pub fn sentencia_si(
    bd: &D1Database,
    registro: &Registro,
    entidad_id: &str,
    condicion: &str,
    valores: &[JsValue],
) -> Resultado<D1PreparedStatement> {
    sentencia_si_con(bd, registro, entidad_id, "?4", condicion, valores)
}

/// Como [`sentencia_si`], pero `detalle` es una expresión SQL en la que `?4` es
/// `registro.detalle` (p. ej. `json_set(?4, '$.id', (SELECT max(id) FROM series))` para
/// completarlo con el id de una fila creada en el mismo lote).
pub fn sentencia_si_con(
    bd: &D1Database,
    registro: &Registro,
    entidad_id: &str,
    detalle: &str,
    condicion: &str,
    valores: &[JsValue],
) -> Resultado<D1PreparedStatement> {
    let sql = format!(
        "INSERT INTO auditoria (usuario_id, accion, entidad, entidad_id, detalle, creado_en) \
         SELECT ?1, ?2, ?3, {entidad_id}, {detalle}, ?5 WHERE {condicion}"
    );
    let mut todos = vec![
        entero_o_nulo(registro.usuario_id),
        texto(registro.accion),
        texto(registro.entidad),
        texto(registro.detalle),
        texto(&instante_iso(registro.ahora_ms)),
    ];
    todos.extend_from_slice(valores);
    preparar(bd, &sql, &todos)
}

/// Inserta una fila en `auditoria`.
pub async fn registrar(
    bd: &D1Database,
    usuario_id: Option<i64>,
    accion: &str,
    entidad: &str,
    entidad_id: Option<i64>,
    detalle: &str,
    ahora_ms: i64,
) -> Resultado<()> {
    let registro = Registro {
        usuario_id,
        accion,
        entidad,
        detalle,
        ahora_ms,
    };
    sentencia(bd, &registro, entidad_id)?
        .run()
        .await
        .map_err(error_bd)?;
    Ok(())
}

/// Como [`registrar`], pero un fallo solo va a la bitácora: la operación ya se realizó.
pub async fn anotar(
    bd: &D1Database,
    usuario_id: Option<i64>,
    accion: &str,
    entidad: &str,
    entidad_id: Option<i64>,
    detalle: &str,
    ahora_ms: i64,
) {
    if let Err(error) = registrar(
        bd, usuario_id, accion, entidad, entidad_id, detalle, ahora_ms,
    )
    .await
    {
        console_error!("auditoría: no se pudo registrar {accion}: {error:?}");
    }
}

/// Atajo para la entidad `usuario` (la mayoría de las acciones de sesión).
pub async fn anotar_usuario(
    bd: &D1Database,
    usuario_id: i64,
    accion: &str,
    detalle: &str,
    ahora_ms: i64,
) {
    anotar(
        bd,
        Some(usuario_id),
        accion,
        "usuario",
        Some(usuario_id),
        detalle,
        ahora_ms,
    )
    .await;
}
