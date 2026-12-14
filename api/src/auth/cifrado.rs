//! Cifrado del secreto TOTP en reposo con AES-256-GCM.
//!
//! Formato guardado: base64 estándar (con relleno) de `nonce || cifrado || etiqueta`.
//! Los errores nunca incluyen la clave, el nonce ni el contenido.

use crate::error::{ErrorApi, Resultado};
use aes_gcm::Aes256Gcm;
use aes_gcm::aead::{Aead, KeyInit};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;

/// Longitud de la clave AES-256, en bytes.
pub const LONGITUD_CLAVE: usize = 32;
/// Longitud del nonce de AES-GCM, en bytes.
pub const LONGITUD_NONCE: usize = 12;
/// Longitud de la etiqueta de autenticación, en bytes.
pub const LONGITUD_ETIQUETA: usize = 16;

/// Cifra `claro` y devuelve base64 de `nonce || cifrado || etiqueta`.
///
/// `nonce` debe ser aleatorio y no repetirse jamás con la misma clave: repetirlo
/// revela la relación entre los textos y permite falsificar mensajes.
pub fn cifrar(
    clave: &[u8; LONGITUD_CLAVE],
    nonce: &[u8; LONGITUD_NONCE],
    claro: &[u8],
) -> Resultado<String> {
    let cifrador = Aes256Gcm::new(&(*clave).into());
    let cifrado = cifrador
        .encrypt(&(*nonce).into(), claro)
        .map_err(|_| ErrorApi::Interno("cifrado: no se pudo cifrar".to_string()))?;
    let mut salida = Vec::with_capacity(LONGITUD_NONCE + cifrado.len());
    salida.extend_from_slice(nonce);
    salida.extend_from_slice(&cifrado);
    Ok(STANDARD.encode(salida))
}

/// Descifra lo producido por [`cifrar`]; `Err` si está mal formado o no es auténtico.
pub fn descifrar(clave: &[u8; LONGITUD_CLAVE], cifrado_b64: &str) -> Resultado<Vec<u8>> {
    fn interno(detalle: &str) -> ErrorApi {
        ErrorApi::Interno(format!("descifrar: {detalle}"))
    }
    // El error de base64 se descarta: su texto puede citar un byte de la entrada.
    let bytes = STANDARD
        .decode(cifrado_b64)
        .map_err(|_| interno("base64 inválido"))?;
    if bytes.len() < LONGITUD_NONCE + LONGITUD_ETIQUETA {
        return Err(interno("demasiado corto"));
    }
    let Some((nonce, cifrado)) = bytes.split_first_chunk::<LONGITUD_NONCE>() else {
        return Err(interno("demasiado corto"));
    };
    Aes256Gcm::new(&(*clave).into())
        .decrypt(&(*nonce).into(), cifrado)
        .map_err(|_| interno("autenticación fallida"))
}

/// Clave de 32 bytes desde el secreto de Wrangler `CLAVE_TOTP` (base64 estándar).
///
/// Tolera espacios y saltos de línea al inicio y al final.
pub fn clave_desde_secreto(base64: &str) -> Resultado<[u8; LONGITUD_CLAVE]> {
    // El error de base64 se descarta: su texto puede citar un byte de la clave.
    let bytes = STANDARD
        .decode(base64.trim())
        .map_err(|_| ErrorApi::Interno("CLAVE_TOTP: base64 inválido".to_string()))?;
    <[u8; LONGITUD_CLAVE]>::try_from(bytes).map_err(|bytes| {
        ErrorApi::Interno(format!(
            "CLAVE_TOTP: se esperaban {LONGITUD_CLAVE} bytes y llegaron {}",
            bytes.len()
        ))
    })
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::STANDARD;

    const CLAVE: [u8; 32] = [7; 32];
    const OTRA_CLAVE: [u8; 32] = [8; 32];
    const NONCE: [u8; 12] = *b"nonce-12byte";
    const OTRO_NONCE: [u8; 12] = *b"otro-nonce12";

    fn es_interno<T: std::fmt::Debug>(r: Resultado<T>) -> bool {
        matches!(r, Err(ErrorApi::Interno(_)))
    }

    /// Cifra `b"secreto"` y altera el byte `indice` del resultado decodificado.
    fn alterado(indice: usize) -> String {
        let mut bytes = STANDARD
            .decode(cifrar(&CLAVE, &NONCE, b"secreto").unwrap())
            .unwrap();
        bytes[indice] ^= 0x01;
        STANDARD.encode(bytes)
    }

    #[test]
    fn ida_y_vuelta() {
        let c = cifrar(&CLAVE, &NONCE, b"x").unwrap();
        assert_eq!(descifrar(&CLAVE, &c).unwrap(), b"x");
        let vacio = cifrar(&CLAVE, &NONCE, b"").unwrap();
        assert_eq!(descifrar(&CLAVE, &vacio).unwrap(), b"");
    }

    #[test]
    fn formato_nonce_cifrado_etiqueta() {
        let c = cifrar(&CLAVE, &NONCE, b"secreto").unwrap();
        let bytes = STANDARD.decode(&c).unwrap();
        assert_eq!(
            bytes.len(),
            LONGITUD_NONCE + b"secreto".len() + LONGITUD_ETIQUETA
        );
        assert_eq!(&bytes[..LONGITUD_NONCE], &NONCE);
        assert!(!c.contains("secreto"));
    }

    #[test]
    fn otra_clave_falla() {
        let c = cifrar(&CLAVE, &NONCE, b"x").unwrap();
        assert!(es_interno(descifrar(&OTRA_CLAVE, &c)));
    }

    #[test]
    fn un_byte_alterado_falla() {
        let longitud = LONGITUD_NONCE + b"secreto".len() + LONGITUD_ETIQUETA;
        // En el nonce, en el texto cifrado y en la etiqueta.
        for indice in [
            0,
            LONGITUD_NONCE - 1,
            LONGITUD_NONCE,
            LONGITUD_NONCE + 3,
            longitud - 1,
        ] {
            assert!(es_interno(descifrar(&CLAVE, &alterado(indice))), "{indice}");
        }
    }

    #[test]
    fn entradas_invalidas_fallan_sin_panico() {
        let corta = STANDARD.encode([0u8; LONGITUD_NONCE + LONGITUD_ETIQUETA - 1]);
        let justa = STANDARD.encode([0u8; LONGITUD_NONCE + LONGITUD_ETIQUETA]);
        for texto in ["", "no es base64!", "QUJD", corta.as_str(), justa.as_str()] {
            assert!(es_interno(descifrar(&CLAVE, texto)), "{texto:?}");
        }
    }

    #[test]
    fn dos_nonces_dan_cifrados_distintos() {
        let a = cifrar(&CLAVE, &NONCE, b"secreto").unwrap();
        let b = cifrar(&CLAVE, &OTRO_NONCE, b"secreto").unwrap();
        let (a, b) = (STANDARD.decode(a).unwrap(), STANDARD.decode(b).unwrap());
        assert_ne!(a[LONGITUD_NONCE..], b[LONGITUD_NONCE..]);
    }

    #[test]
    fn clave_desde_secreto_exige_32_bytes() {
        let k = STANDARD.encode([5u8; 32]);
        assert_eq!(clave_desde_secreto(&k).unwrap(), [5u8; 32]);
        assert_eq!(clave_desde_secreto(&format!("  {k}\n")).unwrap(), [5u8; 32]);
        assert_eq!(
            clave_desde_secreto(&format!("\r\n{k}\r\n")).unwrap(),
            [5u8; 32]
        );
        for n in [31, 33, 0] {
            let r = clave_desde_secreto(&STANDARD.encode(vec![5u8; n]));
            match r {
                Err(ErrorApi::Interno(detalle)) => {
                    assert!(detalle.contains(&n.to_string()), "{detalle}")
                }
                otro => panic!("{n}: {otro:?}"),
            }
        }
        assert!(es_interno(clave_desde_secreto("no es base64!")));
    }

    #[test]
    fn el_error_no_muestra_el_contenido() {
        // Base64 válido salvo un símbolo: el error no debe repetir ningún trozo.
        let k = format!("{}*", STANDARD.encode([5u8; 32]).trim_end_matches('='));
        match clave_desde_secreto(&k) {
            Err(ErrorApi::Interno(detalle)) => {
                assert!(!detalle.contains("BQUF"), "{detalle}");
                assert!(!detalle.contains('*'), "{detalle}");
            }
            otro => panic!("{otro:?}"),
        }
    }
}
