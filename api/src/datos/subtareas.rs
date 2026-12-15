//! Tabla `subtareas`: lectura por id, alta, renombre, borrado y reorden (solo wasm32).
//!
//! Cada escritura va en un lote con su auditoría y todas las sentencias llevan la misma
//! condición contra carreras (la serie sigue sin eliminar, y lo que cada una exige además). La
//! auditoría va PRIMERO: su condición se evalúa antes de que la escritura la cambie.

use super::auditoria::{self, Registro};
use super::{entero, error_bd, filas_cambiadas, lote, sentencia, texto};
use crate::actividades::{FilaSubtarea, SUBTAREAS_MAXIMAS};
use crate::error::{ErrorApi, Resultado};
use worker::{D1Database, D1PreparedStatement, D1Result};

/// Columnas de [`FilaSubtarea`].
const COLUMNAS: &str = "id, serie_id, titulo, orden";

/// La subtarea `id`, de cualquier serie; `None` si no existe. Quien llama decide con
/// `permisos` (por la serie) antes de revelar nada.
pub async fn por_id(bd: &D1Database, id: i64) -> Resultado<Option<FilaSubtarea>> {
    sentencia(
        bd,
        &format!("SELECT {COLUMNAS} FROM subtareas WHERE id = ?1"),
        &[entero(id)],
    )?
    .first(None)
    .await
    .map_err(error_bd)
}

/// La serie `?{n}` sigue sin eliminar y tiene menos de `?{n+1}` subtareas.
fn cabe_otra(n: u8) -> String {
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL) \
         AND (SELECT count(*) FROM subtareas WHERE serie_id = ?{n}) < ?{}",
        n + 1
    )
}

/// Agrega los `titulos` al final de la serie, en ese orden, y devuelve las que sí insertó.
///
/// Cada `INSERT … SELECT` exige que la serie siga sin eliminar y que tenga menos de
/// [`SUBTAREAS_MAXIMAS`] (la condición va en el `INSERT`: dos altas simultáneas nunca pasan
/// del tope); su `orden` es el mayor + 1. Una lista vacía con títulos pedidos: otra petición
/// llenó la lista o eliminó la serie entre la carga y el lote.
///
/// `registro.detalle` se completa con `cuantas`: la auditoría va antes de los `INSERT` y
/// calcula, sobre el estado anterior, cuántas caben de las pedidas.
pub async fn agregar(
    bd: &D1Database,
    serie_id: i64,
    titulos: &[String],
    registro: &Registro<'_>,
) -> Resultado<Vec<FilaSubtarea>> {
    if titulos.is_empty() {
        return Ok(Vec::new());
    }
    let maximas = entero(SUBTAREAS_MAXIMAS as i64);
    let pedidas = entero(titulos.len() as i64);
    let mut sentencias = vec![auditoria::sentencia_si_con(
        bd,
        registro,
        "?6",
        "json_set(?4, '$.cuantas', \
           min(?8, ?7 - (SELECT count(*) FROM subtareas WHERE serie_id = ?6)))",
        &cabe_otra(6),
        &[entero(serie_id), maximas.clone(), pedidas],
    )?];
    for titulo in titulos {
        sentencias.push(sentencia(
            bd,
            &format!(
                "INSERT INTO subtareas (serie_id, titulo, orden) \
                 SELECT ?1, ?3, COALESCE((SELECT max(orden) FROM subtareas WHERE serie_id = ?1), 0) + 1 \
                 WHERE {} RETURNING {COLUMNAS}",
                cabe_otra(1)
            ),
            &[entero(serie_id), maximas.clone(), texto(titulo)],
        )?);
    }
    let resultados = lote(bd, sentencias).await?;
    let mut agregadas = Vec::with_capacity(titulos.len());
    for resultado in resultados.iter().skip(1) {
        let filas: Vec<FilaSubtarea> = resultado.results().map_err(error_bd)?;
        agregadas.extend(filas);
    }
    Ok(agregadas)
}

/// La subtarea `?{n}` existe y su serie sigue sin eliminar.
fn subtarea_vigente(n: u8) -> String {
    format!(
        "EXISTS (SELECT 1 FROM subtareas st JOIN series s ON s.id = st.serie_id \
           WHERE st.id = ?{n} AND s.eliminada_en IS NULL)"
    )
}

/// Auditoría de una escritura sobre la subtarea `id` (entidad: su serie), con la condición de
/// [`subtarea_vigente`].
fn auditoria_de_subtarea(
    bd: &D1Database,
    registro: &Registro<'_>,
    id: i64,
) -> Resultado<D1PreparedStatement> {
    auditoria::sentencia_si(
        bd,
        registro,
        "(SELECT serie_id FROM subtareas WHERE id = ?6)",
        &subtarea_vigente(6),
        &[entero(id)],
    )
}

/// Pone `titulo` a la subtarea `id`; `false` si no escribió nada (la serie se eliminó o la
/// subtarea ya no está).
pub async fn renombrar(
    bd: &D1Database,
    id: i64,
    titulo: &str,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let sentencias = vec![
        auditoria_de_subtarea(bd, registro, id)?,
        sentencia(
            bd,
            &format!(
                "UPDATE subtareas SET titulo = ?2 WHERE id = ?1 AND {}",
                subtarea_vigente(1)
            ),
            &[entero(id), texto(titulo)],
        )?,
    ];
    escribio_la_segunda(&lote(bd, sentencias).await?)
}

/// Borra la subtarea `id` (sus marcas de hechas se van por `ON DELETE CASCADE`); `false` si no
/// borró nada (la serie se eliminó o la subtarea ya no está).
pub async fn eliminar(bd: &D1Database, id: i64, registro: &Registro<'_>) -> Resultado<bool> {
    let sentencias = vec![
        auditoria_de_subtarea(bd, registro, id)?,
        sentencia(
            bd,
            &format!(
                "DELETE FROM subtareas WHERE id = ?1 AND {}",
                subtarea_vigente(1)
            ),
            &[entero(id)],
        )?,
    ];
    escribio_la_segunda(&lote(bd, sentencias).await?)
}

/// La serie `?{n}` sigue sin eliminar y sus subtareas son exactamente los ids de `?{n+1}` (un
/// arreglo JSON sin repetidos): tantas como el arreglo y ninguna fuera de él.
fn mismo_conjunto(n: u8) -> String {
    let ids = n + 1;
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL) \
         AND (SELECT count(*) FROM subtareas WHERE serie_id = ?{n}) = json_array_length(?{ids}) \
         AND NOT EXISTS (SELECT 1 FROM subtareas WHERE serie_id = ?{n} \
           AND id NOT IN (SELECT value FROM json_each(?{ids})))"
    )
}

/// Deja las subtareas de la serie en el orden de `ids` (`orden` 1..n). Cada sentencia exige
/// que la serie siga sin eliminar y que su conjunto de subtareas siga siendo `ids` (ninguna
/// sentencia lo cambia); `false` si no escribió nada.
pub async fn reordenar(
    bd: &D1Database,
    serie_id: i64,
    ids: &[i64],
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let lista = serde_json::to_string(ids).map_err(|e| ErrorApi::Interno(format!("JSON: {e}")))?;
    let mut sentencias = vec![auditoria::sentencia_si(
        bd,
        registro,
        "?6",
        &mismo_conjunto(6),
        &[entero(serie_id), texto(&lista)],
    )?];
    for (orden, id) in (1_i64..).zip(ids) {
        sentencias.push(sentencia(
            bd,
            &format!(
                "UPDATE subtareas SET orden = ?4 WHERE id = ?3 AND serie_id = ?1 AND {}",
                mismo_conjunto(1)
            ),
            &[entero(serie_id), texto(&lista), entero(*id), entero(orden)],
        )?);
    }
    let resultados = lote(bd, sentencias).await?;
    let auditada = resultados
        .first()
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(auditada)? > 0)
}

/// La segunda sentencia del lote (la escritura, tras la auditoría) cambió alguna fila.
fn escribio_la_segunda(resultados: &[D1Result]) -> Resultado<bool> {
    let escrita = resultados
        .get(1)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(escrita)? > 0)
}
