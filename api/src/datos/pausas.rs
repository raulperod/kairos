//! Tabla `pausas`: alta, cierre y borrado de una pausa de una serie (solo wasm32).
//!
//! Cada escritura va en un lote con su auditoría y las dos llevan la misma condición: que la
//! serie siga sin eliminar y que la pausa siga como se leyó (contra carreras). La auditoría va
//! PRIMERO: su condición se evalúa antes de que la escritura la cambie.

use super::auditoria::{self, Registro};
use super::{entero, error_bd, filas_cambiadas, lote, proximo_id, sentencia, texto, texto_o_nulo};
use crate::actividades::{FilaPausa, NuevaPausa};
use crate::error::{ErrorApi, Resultado};
use chrono::NaiveDate;
use worker::{D1Database, D1Result};

/// La serie `?{n}` sigue sin eliminar y no tiene una pausa que se traslape con
/// [`?{n+1}`, `?{n+2}`] (`?{n+2}` NULL: sin fin).
fn alta_posible(n: u8) -> String {
    let (desde, hasta) = (n + 1, n + 2);
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{n} AND eliminada_en IS NULL) \
         AND NOT EXISTS (SELECT 1 FROM pausas WHERE serie_id = ?{n} \
           AND (hasta IS NULL OR ?{desde} <= hasta) AND (?{hasta} IS NULL OR desde <= ?{hasta}))"
    )
}

/// Crea la pausa de la serie `serie_id` y la devuelve; `None` si no escribió nada (la serie se
/// eliminó o apareció una pausa que se traslapa entre la carga y el lote).
///
/// `registro.detalle` se completa con `pausa_id`: la auditoría va antes del `INSERT` (para
/// evaluar la misma condición sobre el estado anterior), así que lleva el id que SQLite le
/// dará a la fila nueva ([`proximo_id`]: `pausas.id` es `AUTOINCREMENT`).
pub async fn crear(
    bd: &D1Database,
    serie_id: i64,
    nueva: &NuevaPausa,
    registro: &Registro<'_>,
) -> Resultado<Option<FilaPausa>> {
    let hasta = nueva.hasta.map(|h| h.to_string());
    let valores = [
        entero(serie_id),
        texto(&nueva.desde.to_string()),
        texto_o_nulo(hasta.as_deref()),
    ];
    let sentencias = vec![
        auditoria::sentencia_si_con(
            bd,
            registro,
            "?6",
            &format!("json_set(?4, '$.pausa_id', {})", proximo_id("pausas")),
            &alta_posible(6),
            &valores,
        )?,
        sentencia(
            bd,
            &format!(
                "INSERT INTO pausas (serie_id, desde, hasta) SELECT ?1, ?2, ?3 WHERE {} \
                 RETURNING id, serie_id, desde, hasta",
                alta_posible(1)
            ),
            &valores,
        )?,
    ];
    let resultados = lote(bd, sentencias).await?;
    let filas: Vec<FilaPausa> = resultados
        .get(1)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?
        .results()
        .map_err(error_bd)?;
    Ok(filas.into_iter().next())
}

/// La pausa `?{n}` es de la serie `?{n+1}`, que sigue sin eliminar, y conserva el `hasta`
/// leído (`?{n+2}`).
fn como_se_leyo(n: u8) -> String {
    let (serie, hasta) = (n + 1, n + 2);
    format!(
        "EXISTS (SELECT 1 FROM series WHERE id = ?{serie} AND eliminada_en IS NULL) \
         AND EXISTS (SELECT 1 FROM pausas WHERE id = ?{n} AND serie_id = ?{serie} \
           AND hasta IS ?{hasta})"
    )
}

/// Pone `hasta` a la pausa; `false` si no escribió nada (la serie se eliminó, la pausa cambió o
/// apareció otra que se traslapa con [`desde`, `hasta`]).
pub async fn cerrar(
    bd: &D1Database,
    pausa: &FilaPausa,
    hasta: NaiveDate,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let hasta = hasta.to_string();
    // ?n..?n+2: como se leyó; ?n+3: desde; ?n+4: hasta nuevo.
    let condicion = |n: u8| {
        let (serie, desde, nuevo) = (n + 1, n + 3, n + 4);
        format!(
            "{} AND NOT EXISTS (SELECT 1 FROM pausas WHERE serie_id = ?{serie} AND id <> ?{n} \
               AND (hasta IS NULL OR ?{desde} <= hasta) AND desde <= ?{nuevo})",
            como_se_leyo(n)
        )
    };
    let valores = [
        entero(pausa.id),
        entero(pausa.serie_id),
        texto_o_nulo(pausa.hasta.as_deref()),
        texto(&pausa.desde),
        texto(&hasta),
    ];
    let sentencias = vec![
        auditoria::sentencia_si(bd, registro, "?7", &condicion(6), &valores)?,
        sentencia(
            bd,
            &format!(
                "UPDATE pausas SET hasta = ?5 WHERE id = ?1 AND {}",
                condicion(1)
            ),
            &valores,
        )?,
    ];
    escribio_la_segunda(&lote(bd, sentencias).await?)
}

/// Borra la pausa; `false` si no borró nada (la serie se eliminó o la pausa cambió).
pub async fn borrar(
    bd: &D1Database,
    pausa: &FilaPausa,
    registro: &Registro<'_>,
) -> Resultado<bool> {
    let valores = [
        entero(pausa.id),
        entero(pausa.serie_id),
        texto_o_nulo(pausa.hasta.as_deref()),
    ];
    let sentencias = vec![
        auditoria::sentencia_si(bd, registro, "?7", &como_se_leyo(6), &valores)?,
        sentencia(
            bd,
            &format!("DELETE FROM pausas WHERE id = ?1 AND {}", como_se_leyo(1)),
            &valores,
        )?,
    ];
    escribio_la_segunda(&lote(bd, sentencias).await?)
}

/// La segunda sentencia del lote (la escritura, tras la auditoría) cambió alguna fila.
fn escribio_la_segunda(resultados: &[D1Result]) -> Resultado<bool> {
    let escrita = resultados
        .get(1)
        .ok_or_else(|| ErrorApi::Interno("lote sin resultados".to_string()))?;
    Ok(filas_cambiadas(escrita)? > 0)
}
