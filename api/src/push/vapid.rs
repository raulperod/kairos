//! Firma VAPID de Web Push (RFC 8292): un JWT ES256 en la cabecera `Authorization`.
//!
//! Los errores nunca incluyen las claves.

use crate::error::{ErrorApi, Resultado};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use serde_json::json;
use zeroize::Zeroizing;

/// Vida del JWT: 12 horas (el RFC permite hasta 24).
pub const VIDA_JWT_S: i64 = 12 * 60 * 60;

/// Cabecera JWS fija: `{"typ":"JWT","alg":"ES256"}` en base64url.
const CABECERA_JWT: &str = "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9";

fn interno(detalle: &str) -> ErrorApi {
    ErrorApi::Interno(format!("vapid: {detalle}"))
}

/// `Ok` si `publica_b64` es la pública de `privada_b64`; el error dice qué falla, sin las claves.
pub fn par_valido(privada_b64: &str, publica_b64: &str) -> Resultado<()> {
    leer_par(privada_b64, publica_b64).map(|_| ())
}

/// La clave para firmar y los bytes de la pública, si las dos son del mismo par.
fn leer_par(privada_b64: &str, publica_b64: &str) -> Resultado<(SigningKey, Vec<u8>)> {
    // Los errores de base64 y de clave se descartan: su texto puede citar bytes de la clave.
    let privada = Zeroizing::new(
        URL_SAFE_NO_PAD
            .decode(privada_b64.trim())
            .map_err(|_| interno("VAPID_PRIVADA: base64url inválido"))?,
    );
    // `from_slice` completaría con ceros una clave de 24 a 31 bytes: se exige el largo exacto.
    if privada.len() != 32 {
        return Err(interno(&format!(
            "VAPID_PRIVADA: se esperaban 32 bytes y llegaron {}",
            privada.len()
        )));
    }
    let firmante = SigningKey::from_slice(&privada)
        .map_err(|_| interno("VAPID_PRIVADA: no es una clave P-256 válida"))?;
    let publica = URL_SAFE_NO_PAD
        .decode(publica_b64.trim())
        .map_err(|_| interno("VAPID_PUBLICA: base64url inválido"))?;
    if firmante.verifying_key().to_sec1_point(false).as_bytes() != publica.as_slice() {
        return Err(interno("VAPID_PUBLICA no corresponde a VAPID_PRIVADA"));
    }
    Ok((firmante, publica))
}

/// RFC 8292: `vapid t=<jwt>, k=<pública>`.
///
/// `privada_b64` (secreto `VAPID_PRIVADA`, 32 bytes) y `publica_b64` (`VAPID_PUBLICA`, 65 bytes
/// sin comprimir) van en base64url y deben ser del mismo par. `aud` = [`origen`] del `endpoint`;
/// `exp` = `ahora_s` + 12 h.
pub fn autorizacion(
    endpoint: &str,
    sub: &str,
    privada_b64: &str,
    publica_b64: &str,
    ahora_s: i64,
) -> Resultado<String> {
    let Some(aud) = origen(endpoint) else {
        return Err(ErrorApi::Validacion {
            mensaje: "La dirección del navegador no es válida".to_string(),
            campo: Some("endpoint".to_string()),
        });
    };
    let (firmante, publica) = leer_par(privada_b64, publica_b64)?;

    let reclamos = json!({ "aud": aud, "exp": ahora_s + VIDA_JWT_S, "sub": sub });
    let firmado = format!(
        "{CABECERA_JWT}.{}",
        URL_SAFE_NO_PAD.encode(reclamos.to_string())
    );
    // JWS ES256: la firma va como r ‖ s (64 bytes), no en DER.
    let firma: Signature = firmante
        .try_sign(firmado.as_bytes())
        .map_err(|_| interno("no se pudo firmar"))?;
    let firma = URL_SAFE_NO_PAD.encode(firma.to_bytes());
    let k = URL_SAFE_NO_PAD.encode(&publica);
    Ok(format!("vapid t={firmado}.{firma}, k={k}"))
}

/// Esquema y host (con puerto si no es el de siempre) del `endpoint`: el `aud` del JWT.
///
/// Solo `https:` y `http:`; `None` si falta el host, trae usuario (`@`), un puerto inválido o
/// caracteres fuera de un nombre de host.
pub fn origen(endpoint: &str) -> Option<String> {
    let (esquema, resto) = endpoint.split_once("://")?;
    let esquema = esquema.to_ascii_lowercase();
    let puerto_de_siempre = match esquema.as_str() {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let fin = resto.find(['/', '?', '#']).unwrap_or(resto.len());
    let autoridad = &resto[..fin];
    let (host, puerto) = match autoridad.split_once(':') {
        Some((host, puerto)) => {
            if puerto.is_empty() || !puerto.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            (host, Some(puerto.parse::<u16>().ok()?))
        }
        None => (autoridad, None),
    };
    let host_valido = !host.is_empty()
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.');
    if !host_valido {
        return None;
    }
    let host = host.to_ascii_lowercase();
    Some(match puerto {
        Some(p) if p != puerto_de_siempre => format!("{esquema}://{host}:{p}"),
        _ => format!("{esquema}://{host}"),
    })
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use p256::ecdsa::VerifyingKey;
    use p256::ecdsa::signature::Verifier;
    use serde_json::Value;

    const ENDPOINT: &str = "https://fcm.googleapis.com/fcm/send/abc:def";
    const SUB: &str = "https://kairos.example.com";
    const AHORA: i64 = 1_795_000_000;

    /// Par nuevo de la prueba: (privada, pública sin comprimir), en base64url.
    fn par() -> (String, String) {
        loop {
            let mut bytes = [0u8; 32];
            getrandom::fill(&mut bytes).unwrap();
            if let Ok(firma) = SigningKey::from_slice(&bytes) {
                let publica = firma.verifying_key().to_sec1_point(false);
                return (
                    URL_SAFE_NO_PAD.encode(bytes),
                    URL_SAFE_NO_PAD.encode(publica.as_bytes()),
                );
            }
        }
    }

    fn json_de(segmento: &str) -> Value {
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(segmento).unwrap()).unwrap()
    }

    #[test]
    fn jwt_vapid_tiene_aud_exp_sub_y_firma_valida() {
        let (privada, publica) = par();
        let cabecera = autorizacion(ENDPOINT, SUB, &privada, &publica, AHORA).unwrap();
        let resto = cabecera.strip_prefix("vapid t=").unwrap();
        let (jwt, k) = resto.split_once(", k=").unwrap();
        assert_eq!(k, publica);

        let partes: Vec<&str> = jwt.split('.').collect();
        assert_eq!(partes.len(), 3);
        assert_eq!(json_de(partes[0]), json!({ "typ": "JWT", "alg": "ES256" }));
        assert_eq!(
            json_de(partes[1]),
            json!({ "aud": "https://fcm.googleapis.com", "exp": AHORA + 12 * 3600, "sub": SUB })
        );

        // Firma JWS: r ‖ s, 64 bytes, sobre `cabecera.reclamos`.
        let firma = URL_SAFE_NO_PAD.decode(partes[2]).unwrap();
        assert_eq!(firma.len(), 64);
        let firma = Signature::from_slice(&firma).unwrap();
        let verificador =
            VerifyingKey::from_sec1_bytes(&URL_SAFE_NO_PAD.decode(&publica).unwrap()).unwrap();
        let firmado = format!("{}.{}", partes[0], partes[1]);
        assert!(verificador.verify(firmado.as_bytes(), &firma).is_ok());
        assert!(verificador.verify(b"otro texto", &firma).is_err());
        // Otra clave no la verifica.
        let (_, ajena) = par();
        let ajena = VerifyingKey::from_sec1_bytes(&URL_SAFE_NO_PAD.decode(ajena).unwrap()).unwrap();
        assert!(ajena.verify(firmado.as_bytes(), &firma).is_err());
    }

    #[test]
    fn claves_vapid_invalidas_son_error_interno_sin_la_clave() {
        let (privada, publica) = par();
        let (_, otra_publica) = par();
        let cero = URL_SAFE_NO_PAD.encode([0u8; 32]);
        // 31 bytes que `from_slice` sí aceptaría (completa con ceros) y 33 bytes: se rechazan
        // antes, por el largo, con un mensaje que lo dice.
        let bytes = URL_SAFE_NO_PAD.decode(&privada).unwrap();
        let corta = URL_SAFE_NO_PAD.encode(&bytes[1..]);
        let larga = URL_SAFE_NO_PAD.encode([&[0u8][..], &bytes].concat());
        for p in [&corta, &larga] {
            match autorizacion(ENDPOINT, SUB, p, &publica, AHORA) {
                Err(ErrorApi::Interno(detalle)) => {
                    assert!(detalle.contains("se esperaban 32 bytes"), "{detalle}")
                }
                otro => panic!("{otro:?}"),
            }
        }
        let casos = [
            (privada.as_str(), otra_publica.as_str()), // la pública no es de esa privada
            (privada.as_str(), "no es base64!"),
            ("no es base64!", publica.as_str()),
            (corta.as_str(), publica.as_str()),
            (larga.as_str(), publica.as_str()),
            (cero.as_str(), publica.as_str()),
        ];
        for (p, k) in casos {
            match autorizacion(ENDPOINT, SUB, p, k, AHORA) {
                Err(ErrorApi::Interno(detalle)) => {
                    assert!(!detalle.contains(&privada[..8]), "{detalle}");
                    assert!(!detalle.contains(&publica[..8]), "{detalle}");
                }
                otro => panic!("{p:?} {k:?}: {otro:?}"),
            }
        }
        // Tolera espacios y saltos de línea alrededor del secreto.
        assert!(autorizacion(ENDPOINT, SUB, &format!(" {privada}\n"), &publica, AHORA).is_ok());
    }

    #[test]
    fn par_valido_acepta_su_par() {
        let (privada, publica) = par();
        assert!(par_valido(&privada, &publica).is_ok());
    }

    #[test]
    fn par_cruzado_se_rechaza_sin_bytes() {
        let (privada, _) = par();
        let (_, otra_publica) = par();
        match par_valido(&privada, &otra_publica) {
            Err(ErrorApi::Interno(detalle)) => {
                assert!(
                    detalle.ends_with("VAPID_PUBLICA no corresponde a VAPID_PRIVADA"),
                    "{detalle}"
                );
                assert!(!detalle.contains(&privada[..8]), "{detalle}");
                assert!(!detalle.contains(&otra_publica[..8]), "{detalle}");
            }
            otro => panic!("{otro:?}"),
        }
    }

    #[test]
    fn endpoint_sin_origen_es_422_en_endpoint() {
        let (privada, publica) = par();
        match autorizacion("fcm.googleapis.com/x", SUB, &privada, &publica, AHORA) {
            Err(ErrorApi::Validacion { campo, .. }) => {
                assert_eq!(campo.as_deref(), Some("endpoint"))
            }
            otro => panic!("{otro:?}"),
        }
    }

    #[test]
    fn origen_de_endpoint() {
        let casos = [
            (ENDPOINT, "https://fcm.googleapis.com"),
            (
                "https://updates.push.services.mozilla.com/wpush/v2/gAAA?x=1",
                "https://updates.push.services.mozilla.com",
            ),
            ("https://web.push.apple.com", "https://web.push.apple.com"),
            (
                "https://wns2-bl2p.notify.windows.com/w/?token=a",
                "https://wns2-bl2p.notify.windows.com",
            ),
            (
                "https://FCM.GoogleAPIs.com:443/x",
                "https://fcm.googleapis.com",
            ),
            (
                "https://fcm.googleapis.com:8443/x",
                "https://fcm.googleapis.com:8443",
            ),
            ("http://127.0.0.1:8787/push/1", "http://127.0.0.1:8787"),
            ("https://evil.com#fcm.googleapis.com", "https://evil.com"),
        ];
        for (endpoint, esperado) in casos {
            assert_eq!(origen(endpoint).as_deref(), Some(esperado), "{endpoint}");
        }
        for endpoint in [
            "",
            "fcm.googleapis.com/fcm",
            "ftp://fcm.googleapis.com/x",
            "https://",
            "https:///x",
            "https://usuario@evil.com/",
            "https://fcm.googleapis.com:/x",
            "https://fcm.googleapis.com:puerto/x",
            "javascript:alert(1)",
        ] {
            assert_eq!(origen(endpoint), None, "{endpoint:?}");
        }
    }
}
