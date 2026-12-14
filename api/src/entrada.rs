//! Lectura del cuerpo JSON de las peticiones, con errores `validacion` que nombran el campo.

use crate::error::{ErrorApi, Resultado};
use serde_json::{Map, Value};

/// Mensaje cuando el cuerpo no es un objeto JSON.
pub const MENSAJE_JSON_INVALIDO: &str = "El cuerpo de la petición no es JSON válido";
/// Mensaje cuando falta un dato obligatorio o no es texto.
pub const MENSAJE_OBLIGATORIO: &str = "Este dato es obligatorio";
/// Mensaje cuando un dato que debía ser booleano trae otro tipo.
pub const MENSAJE_BOOLEANO: &str = "Debe ser verdadero o falso";

/// Objeto JSON desde el texto del cuerpo; un cuerpo vacío equivale a `{}`.
pub fn cuerpo_desde_texto(texto: &str) -> Resultado<Value> {
    if texto.trim().is_empty() {
        return Ok(Value::Object(serde_json::Map::new()));
    }
    match serde_json::from_str::<Value>(texto) {
        Ok(valor @ Value::Object(_)) => Ok(valor),
        _ => Err(ErrorApi::Validacion {
            mensaje: MENSAJE_JSON_INVALIDO.to_string(),
            campo: None,
        }),
    }
}

fn obligatorio(campo: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: MENSAJE_OBLIGATORIO.to_string(),
        campo: Some(campo.to_string()),
    }
}

/// Texto del `campo`; si falta, es `null` o no es cadena, `validacion` con ese campo.
pub fn texto_requerido<'a>(cuerpo: &'a Value, campo: &str) -> Resultado<&'a str> {
    cuerpo
        .get(campo)
        .and_then(Value::as_str)
        .ok_or_else(|| obligatorio(campo))
}

/// Texto del `campo` si viene (`None` si falta o es `null`); otro tipo es `validacion`.
pub fn texto_opcional<'a>(cuerpo: &'a Value, campo: &str) -> Resultado<Option<&'a str>> {
    match cuerpo.get(campo) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(texto)) => Ok(Some(texto)),
        Some(_) => Err(obligatorio(campo)),
    }
}

/// Booleano del `campo` si viene (`None` si falta o es `null`); otro tipo es `validacion`.
pub fn booleano_opcional(cuerpo: &Value, campo: &str) -> Resultado<Option<bool>> {
    match cuerpo.get(campo) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(valor)) => Ok(Some(*valor)),
        Some(_) => Err(validacion(MENSAJE_BOOLEANO, campo)),
    }
}

/// Error `validacion` con su mensaje y su campo.
pub fn validacion(mensaje: &str, campo: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some(campo.to_string()),
    }
}

/// El cuerpo como objeto; otro valor JSON es `validacion` sin campo.
pub fn objeto(cuerpo: &Value) -> Resultado<&Map<String, Value>> {
    cuerpo.as_object().ok_or_else(|| ErrorApi::Validacion {
        mensaje: MENSAJE_JSON_INVALIDO.to_string(),
        campo: None,
    })
}

/// Falla cerrado ante un campo que la ruta no admite (p. ej. `contrasena` o `totp_activo`):
/// mejor un 422 que ignorarlo en silencio.
pub fn solo_campos(campos: &Map<String, Value>, admitidos: &[&str]) -> Resultado<()> {
    match campos.keys().find(|k| !admitidos.contains(&k.as_str())) {
        Some(campo) => Err(validacion("Este dato no se admite", campo)),
        None => Ok(()),
    }
}

/// `true` si el texto no tiene saltos de línea ni otros caracteres de control.
pub fn sin_control(texto: &str) -> bool {
    sin_control_salvo(texto, &[])
}

/// Caracteres de control que admite un texto de varias líneas (descripción, comentario).
pub const CONTROL_DE_TEXTO_LARGO: &[char] = &['\n', '\r', '\t'];

/// `true` si el texto no tiene caracteres de control, salvo los de `admitidos`.
pub fn sin_control_salvo(texto: &str, admitidos: &[char]) -> bool {
    !texto
        .chars()
        .any(|c| c.is_control() && !admitidos.contains(&c))
}

/// Id numérico de un parámetro de ruta (`/api/equipos/:id`); otro texto es `NoEncontrado`.
pub fn id_de_ruta(texto: &str) -> Resultado<i64> {
    // Solo dígitos: `parse` aceptaría también un `+` inicial.
    if texto.is_empty() || !texto.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ErrorApi::NoEncontrado);
    }
    match texto.parse::<i64>() {
        Ok(id) if id > 0 => Ok(id),
        _ => Err(ErrorApi::NoEncontrado),
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use serde_json::json;

    fn campo_de(r: Resultado<impl std::fmt::Debug>) -> Option<String> {
        match r {
            Err(ErrorApi::Validacion { campo, .. }) => campo,
            otro => panic!("se esperaba validación: {otro:?}"),
        }
    }

    #[test]
    fn sin_control_salvo_admite_solo_los_indicados() {
        assert!(sin_control_salvo("a\nb\r\n\tc", CONTROL_DE_TEXTO_LARGO));
        for texto in ["a\u{0}b", "a\u{1b}[31m", "a\u{85}b", "a\u{7f}b"] {
            assert!(
                !sin_control_salvo(texto, CONTROL_DE_TEXTO_LARGO),
                "{texto:?}"
            );
        }
        // Sin admitidos es `sin_control`: también rechaza los saltos y el tabulador.
        for texto in ["a\nb", "a\rb", "a\tb"] {
            assert!(!sin_control_salvo(texto, &[]), "{texto:?}");
            assert!(!sin_control(texto), "{texto:?}");
        }
        assert!(sin_control_salvo("Ana López", &[]));
    }

    #[test]
    fn cuerpo_vacio_es_objeto_vacio() {
        assert_eq!(cuerpo_desde_texto("").unwrap(), json!({}));
        assert_eq!(cuerpo_desde_texto("  \n").unwrap(), json!({}));
        assert_eq!(
            cuerpo_desde_texto(r#"{"a":"b"}"#).unwrap(),
            json!({"a": "b"})
        );
    }

    #[test]
    fn cuerpo_que_no_es_objeto_es_validacion_sin_campo() {
        for texto in ["{", "[]", "\"x\"", "3", "null", "no json"] {
            assert_eq!(
                cuerpo_desde_texto(texto),
                Err(ErrorApi::Validacion {
                    mensaje: MENSAJE_JSON_INVALIDO.to_string(),
                    campo: None
                }),
                "{texto:?}"
            );
        }
    }

    #[test]
    fn texto_requerido_exige_cadena() {
        let c = json!({ "correo": "a@b.mx", "n": 3, "nulo": null });
        assert_eq!(texto_requerido(&c, "correo"), Ok("a@b.mx"));
        for campo in ["n", "nulo", "falta"] {
            assert_eq!(
                campo_de(texto_requerido(&c, campo)),
                Some(campo.to_string())
            );
        }
        assert_eq!(
            texto_requerido(&c, "falta"),
            Err(ErrorApi::Validacion {
                mensaje: MENSAJE_OBLIGATORIO.to_string(),
                campo: Some("falta".to_string())
            })
        );
    }

    #[test]
    fn texto_opcional_tolera_ausente_y_null() {
        let c = json!({ "codigo": "123456", "n": 3, "nulo": null });
        assert_eq!(texto_opcional(&c, "codigo"), Ok(Some("123456")));
        assert_eq!(texto_opcional(&c, "nulo"), Ok(None));
        assert_eq!(texto_opcional(&c, "falta"), Ok(None));
        assert_eq!(campo_de(texto_opcional(&c, "n")), Some("n".to_string()));
    }

    #[test]
    fn booleano_opcional_tolera_ausente_y_null() {
        let c = json!({ "si": true, "no": false, "nulo": null, "texto": "si", "uno": 1 });
        assert_eq!(booleano_opcional(&c, "si"), Ok(Some(true)));
        assert_eq!(booleano_opcional(&c, "no"), Ok(Some(false)));
        assert_eq!(booleano_opcional(&c, "nulo"), Ok(None));
        assert_eq!(booleano_opcional(&c, "falta"), Ok(None));
        for campo in ["texto", "uno"] {
            assert_eq!(
                booleano_opcional(&c, campo),
                Err(ErrorApi::Validacion {
                    mensaje: MENSAJE_BOOLEANO.to_string(),
                    campo: Some(campo.to_string())
                })
            );
        }
    }

    #[test]
    fn id_de_ruta_solo_digitos_positivos() {
        assert_eq!(id_de_ruta("1"), Ok(1));
        assert_eq!(id_de_ruta("42"), Ok(42));
        for texto in [
            "",
            "0",
            "-1",
            "+1",
            " 1",
            "1a",
            "1.0",
            "99999999999999999999",
        ] {
            assert_eq!(id_de_ruta(texto), Err(ErrorApi::NoEncontrado), "{texto:?}");
        }
    }
}
