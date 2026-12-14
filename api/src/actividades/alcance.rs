//! Alcance (de quién) y rango de fechas del calendario.

use super::cuerpo::fecha_estricta;
use crate::entrada::validacion;
use crate::error::Resultado;
use chrono::NaiveDate;

/// De quién se muestran las actividades.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Alcance {
    Persona(i64),
    Equipo(i64),
}

/// Días como máximo (contando ambos extremos) que abarca una consulta de calendario.
pub const DIAS_MAXIMOS_CALENDARIO: i64 = 62;

/// Entero positivo de un parámetro de consulta; otro texto es `validacion` en `campo`.
pub(crate) fn id_positivo(texto: &str, campo: &str) -> Resultado<i64> {
    // Solo dígitos: `parse` aceptaría también un `+` inicial.
    let solo_digitos = !texto.is_empty() && texto.bytes().all(|b| b.is_ascii_digit());
    match texto.parse::<i64>() {
        Ok(id) if solo_digitos && id > 0 => Ok(id),
        _ => Err(validacion("El identificador no es válido", campo)),
    }
}

/// Sin parámetros -> `Persona(actor_id)`. Los dos a la vez -> 422 en `equipo`.
/// Un valor que no es un entero positivo -> 422 en su campo.
pub fn alcance_pedido(
    usuario: Option<&str>,
    equipo: Option<&str>,
    actor_id: i64,
) -> Resultado<Alcance> {
    if usuario.is_some() && equipo.is_some() {
        return Err(validacion(
            "Indica un usuario o un equipo, no ambos",
            "equipo",
        ));
    }
    if let Some(texto) = equipo {
        return Ok(Alcance::Equipo(id_positivo(texto, "equipo")?));
    }
    match usuario {
        Some(texto) => Ok(Alcance::Persona(id_positivo(texto, "usuario")?)),
        None => Ok(Alcance::Persona(actor_id)),
    }
}

/// Fecha estricta obligatoria de un parámetro de consulta.
fn fecha_pedida(texto: Option<&str>, campo: &str) -> Resultado<NaiveDate> {
    let texto = texto.ok_or_else(|| validacion("Este dato es obligatorio", campo))?;
    fecha_estricta(texto).ok_or_else(|| validacion("La fecha debe ser AAAA-MM-DD", campo))
}

/// Ambos obligatorios y con formato estricto; `desde > hasta` -> 422 en `hasta`;
/// más de 62 días (contando ambos extremos) -> 422 en `hasta`.
pub fn rango(desde: Option<&str>, hasta: Option<&str>) -> Resultado<(NaiveDate, NaiveDate)> {
    rango_con_tope(desde, hasta, DIAS_MAXIMOS_CALENDARIO)
}

/// Como `rango`, con otro tope de días.
pub(crate) fn rango_con_tope(
    desde: Option<&str>,
    hasta: Option<&str>,
    maximo: i64,
) -> Resultado<(NaiveDate, NaiveDate)> {
    let desde = fecha_pedida(desde, "desde")?;
    let hasta = fecha_pedida(hasta, "hasta")?;
    if desde > hasta {
        return Err(validacion(
            "«hasta» no puede ser anterior a «desde»",
            "hasta",
        ));
    }
    if (hasta - desde).num_days() + 1 > maximo {
        return Err(validacion(
            &format!("El rango no puede pasar de {maximo} días"),
            "hasta",
        ));
    }
    Ok((desde, hasta))
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;

    fn campo_de<T: std::fmt::Debug>(r: Resultado<T>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    fn fecha(texto: &str) -> NaiveDate {
        fecha_estricta(texto).unwrap()
    }

    #[test]
    fn sin_parametros_es_el_actor() {
        assert_eq!(alcance_pedido(None, None, 7), Ok(Alcance::Persona(7)));
    }

    #[test]
    fn usuario_o_equipo_solos_se_interpretan() {
        assert_eq!(alcance_pedido(Some("3"), None, 7), Ok(Alcance::Persona(3)));
        assert_eq!(alcance_pedido(None, Some("2"), 7), Ok(Alcance::Equipo(2)));
    }

    #[test]
    fn usuario_y_equipo_a_la_vez_es_422_en_equipo() {
        assert_eq!(
            campo_de(alcance_pedido(Some("3"), Some("2"), 7)),
            Some("equipo".to_string())
        );
    }

    #[test]
    fn usuario_no_numerico_o_cero_o_negativa_es_422() {
        for texto in [
            "",
            "abc",
            "0",
            "-1",
            "+1",
            " 1",
            "1.5",
            "99999999999999999999",
        ] {
            assert_eq!(
                campo_de(alcance_pedido(Some(texto), None, 7)),
                Some("usuario".to_string()),
                "usuario {texto:?}"
            );
            assert_eq!(
                campo_de(alcance_pedido(None, Some(texto), 7)),
                Some("equipo".to_string()),
                "equipo {texto:?}"
            );
        }
    }

    #[test]
    fn rango_valido_se_devuelve() {
        assert_eq!(
            rango(Some("2026-11-01"), Some("2026-11-30")),
            Ok((fecha("2026-11-01"), fecha("2026-11-30")))
        );
        // Un solo día.
        assert!(rango(Some("2026-11-10"), Some("2026-11-10")).is_ok());
    }

    #[test]
    fn rango_de_62_dias_pasa_y_de_63_no() {
        assert!(rango(Some("2026-11-01"), Some("2027-01-01")).is_ok());
        assert_eq!(
            campo_de(rango(Some("2026-11-01"), Some("2027-01-02"))),
            Some("hasta".to_string())
        );
    }

    #[test]
    fn rango_calendario_sigue_en_62() {
        assert!(rango(Some("2026-11-01"), Some("2027-01-01")).is_ok());
        match rango(Some("2026-11-01"), Some("2027-01-02")) {
            Err(ErrorApi::Validacion { mensaje, .. }) => assert!(mensaje.contains("62")),
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    #[test]
    fn rango_de_366_pasa_y_de_367_no() {
        assert!(rango_con_tope(Some("2026-01-01"), Some("2027-01-01"), 366).is_ok());
        match rango_con_tope(Some("2026-01-01"), Some("2027-01-02"), 366) {
            Err(ErrorApi::Validacion { mensaje, campo }) => {
                assert!(mensaje.contains("366"), "{mensaje}");
                assert_eq!(campo, Some("hasta".to_string()));
            }
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    #[test]
    fn rango_invertido_es_422_en_hasta() {
        assert_eq!(
            campo_de(rango(Some("2026-11-10"), Some("2026-11-09"))),
            Some("hasta".to_string())
        );
    }

    #[test]
    fn rango_sin_desde_es_422_en_desde() {
        assert_eq!(
            campo_de(rango(None, Some("2026-11-09"))),
            Some("desde".to_string())
        );
    }

    #[test]
    fn rango_sin_hasta_es_422_en_hasta() {
        assert_eq!(
            campo_de(rango(Some("2026-11-09"), None)),
            Some("hasta".to_string())
        );
    }

    #[test]
    fn rango_con_fecha_inexistente_es_422() {
        assert_eq!(
            campo_de(rango(Some("2026-02-30"), Some("2026-03-05"))),
            Some("desde".to_string())
        );
        assert_eq!(
            campo_de(rango(Some("2026-02-01"), Some("2026-02-30"))),
            Some("hasta".to_string())
        );
        assert_eq!(
            campo_de(rango(Some("2026-2-1"), Some("2026-03-05"))),
            Some("desde".to_string())
        );
    }
}
