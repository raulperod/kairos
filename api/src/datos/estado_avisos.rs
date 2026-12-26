//! La tabla `estado_avisos`: una fila por día local con lo que sumaron las pasadas del revisor
//! (solo wasm32).

use super::{en_lote, entero, error_bd, sentencia, texto, texto_o_nulo};
use crate::avisos::envio::Informe;
use crate::avisos::estado::FilaEstado;
use crate::error::Resultado;
use chrono::NaiveDate;
use serde::Deserialize;
use worker::D1Database;

/// Suma la pasada a la fila de `fecha` (la crea si no existe) y borra las anteriores a
/// `borrar_antes`, en un solo lote. El último problema solo cambia si la pasada trae uno, y
/// `ultimo_problema_en` solo si además es otro: es desde cuándo está el problema vigente.
pub async fn anotar(
    bd: &D1Database,
    fecha: NaiveDate,
    ahora_iso: &str,
    informe: &Informe,
    borrar_antes: NaiveDate,
) -> Resultado<()> {
    let problema = informe.problema.map(|p| p.codigo());
    let sumar = sentencia(
        bd,
        "INSERT INTO estado_avisos (fecha, pasadas, ultima_pasada_en, correos_enviados, \
             correos_fallidos, correos_permanentes, push_enviados, push_fallidos, push_borradas, \
             errores_bd, por_tope, por_cuota, ultimo_problema, ultimo_problema_en) \
         VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) \
         ON CONFLICT(fecha) DO UPDATE SET \
             pasadas = pasadas + 1, \
             ultima_pasada_en = excluded.ultima_pasada_en, \
             correos_enviados = correos_enviados + excluded.correos_enviados, \
             correos_fallidos = correos_fallidos + excluded.correos_fallidos, \
             correos_permanentes = correos_permanentes + excluded.correos_permanentes, \
             push_enviados = push_enviados + excluded.push_enviados, \
             push_fallidos = push_fallidos + excluded.push_fallidos, \
             push_borradas = push_borradas + excluded.push_borradas, \
             errores_bd = errores_bd + excluded.errores_bd, \
             por_tope = MAX(por_tope, excluded.por_tope), \
             por_cuota = MAX(por_cuota, excluded.por_cuota), \
             ultimo_problema = COALESCE(excluded.ultimo_problema, ultimo_problema), \
             ultimo_problema_en = COALESCE(CASE WHEN excluded.ultimo_problema = ultimo_problema \
                 THEN ultimo_problema_en ELSE excluded.ultimo_problema_en END, ultimo_problema_en)",
        &[
            texto(&fecha.to_string()),
            texto(ahora_iso),
            entero(informe.enviados.into()),
            entero(informe.fallidos.into()),
            entero(informe.permanentes.into()),
            entero(informe.push_enviados.into()),
            entero(informe.push_fallidos.into()),
            entero(informe.push_borradas.into()),
            entero(informe.errores_bd.into()),
            entero(informe.por_tope.into()),
            entero(informe.por_cuota.into()),
            texto_o_nulo(problema.as_deref()),
            texto_o_nulo(problema.as_ref().map(|_| ahora_iso)),
        ],
    )?;
    let limpiar = sentencia(
        bd,
        "DELETE FROM estado_avisos WHERE fecha < ?1",
        &[texto(&borrar_antes.to_string())],
    )?;
    en_lote(bd, vec![sumar, limpiar]).await
}

/// Las filas con `fecha >= desde`, de la más reciente a la más vieja.
pub async fn desde(bd: &D1Database, desde: NaiveDate) -> Resultado<Vec<FilaEstado>> {
    sentencia(
        bd,
        "SELECT fecha, pasadas, ultima_pasada_en, correos_enviados, correos_fallidos, \
             correos_permanentes, push_enviados, push_fallidos, push_borradas, errores_bd, \
             por_tope, por_cuota, ultimo_problema, ultimo_problema_en \
         FROM estado_avisos WHERE fecha >= ?1 ORDER BY fecha DESC",
        &[texto(&desde.to_string())],
    )?
    .all()
    .await
    .map_err(error_bd)?
    .results()
    .map_err(error_bd)
}

#[derive(Deserialize)]
struct FilaUltima {
    ultima: Option<String>,
}

/// El instante ISO de la última pasada anotada, de cualquier día.
pub async fn ultima_pasada(bd: &D1Database) -> Resultado<Option<String>> {
    let fila: Option<FilaUltima> = bd
        .prepare("SELECT MAX(ultima_pasada_en) AS ultima FROM estado_avisos")
        .first(None)
        .await
        .map_err(error_bd)?;
    Ok(fila.and_then(|f| f.ultima))
}
