//! TOTP (RFC 6238 sobre HOTP, RFC 4226): HMAC-SHA1, 6 dígitos, paso de 30 s.
//!
//! Funciones puras: el instante (`unix_seg`) y el secreto los entrega quien llama.

use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;
use subtle::{Choice, ConditionallySelectable, ConstantTimeEq};

/// Duración de un paso, en segundos.
pub const PASO_SEG: u64 = 30;
/// Instante Unix desde el que se cuentan los pasos.
pub const T0: u64 = 0;
/// Dígitos de cada código.
pub const DIGITOS: usize = 6;
/// Longitud en bytes del secreto TOTP (20 bytes aleatorios, como SHA1).
pub const LONGITUD_SECRETO: usize = 20;

/// 10^DIGITOS: el código es el valor truncado módulo este número.
const MODULO: u32 = 1_000_000;
/// Máscara que quita el bit de signo del valor truncado (RFC 4226 §5.3).
const MASCARA_31_BITS: u32 = 0x7FFF_FFFF;
/// Máscara del desplazamiento dinámico: los 4 bits bajos del último byte.
const MASCARA_DESPLAZAMIENTO: u8 = 0x0F;
/// Bytes que se toman del HMAC a partir del desplazamiento.
const BYTES_TRUNCADOS: usize = 4;

/// Valor HOTP (RFC 4226) del `contador`, ya reducido a `DIGITOS` dígitos.
fn hotp(secreto: &[u8], contador: u64) -> u32 {
    // HMAC acepta claves de cualquier longitud: en hmac 0.13 `new_from_slice`
    // siempre devuelve `Ok` (block_api.rs), así que este `expect` no puede fallar.
    let mut mac =
        Hmac::<Sha1>::new_from_slice(secreto).expect("HMAC acepta claves de cualquier longitud");
    mac.update(&contador.to_be_bytes());
    let resumen = mac.finalize().into_bytes();
    // SHA1 produce 20 bytes; el desplazamiento es como mucho 15 y 15 + 4 <= 20.
    let desplazamiento = usize::from(resumen[resumen.len() - 1] & MASCARA_DESPLAZAMIENTO);
    let mut cuatro = [0u8; BYTES_TRUNCADOS];
    cuatro.copy_from_slice(&resumen[desplazamiento..desplazamiento + BYTES_TRUNCADOS]);
    (u32::from_be_bytes(cuatro) & MASCARA_31_BITS) % MODULO
}

/// Número de paso que corresponde a `unix_seg`.
fn paso(unix_seg: u64) -> u64 {
    unix_seg.saturating_sub(T0) / PASO_SEG
}

/// Código de `DIGITOS` dígitos (con ceros a la izquierda) de un paso.
fn codigo_de_paso(secreto: &[u8], paso: u64) -> String {
    format!("{:0ancho$}", hotp(secreto, paso), ancho = DIGITOS)
}

/// Código TOTP vigente en el instante `unix_seg`.
pub fn codigo(secreto: &[u8], unix_seg: u64) -> String {
    codigo_de_paso(secreto, paso(unix_seg))
}

/// Paso (anterior, actual o siguiente) cuyo código es `codigo`; `None` si no es ninguno.
///
/// El paso identifica el código: quien llama lo guarda para no aceptar el mismo código dos
/// veces (`usuarios.totp_ultimo_paso`). Solo acepta exactamente `DIGITOS` dígitos ASCII.
/// Compara en tiempo constante y evalúa siempre todos los pasos, sin salir al primer acierto.
pub fn verificar(secreto: &[u8], codigo: &str, unix_seg: u64) -> Option<u64> {
    let recibido = codigo.as_bytes();
    if recibido.len() != DIGITOS || !recibido.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let actual = paso(unix_seg);
    let pasos = [actual.checked_sub(1), Some(actual), actual.checked_add(1)];
    let mut acierto = Choice::from(0);
    let mut paso_acertado = 0u64;
    for p in pasos.into_iter().flatten() {
        let coincide = codigo_de_paso(secreto, p).as_bytes().ct_eq(recibido);
        paso_acertado.conditional_assign(&p, coincide);
        acierto |= coincide;
    }
    bool::from(acierto).then_some(paso_acertado)
}

/// URI `otpauth://` para el código QR de la aplicación autenticadora.
pub fn uri(secreto: &[u8], correo: &str, emisor: &str) -> String {
    let emisor = codificar_url(emisor);
    format!(
        "otpauth://totp/{emisor}:{correo}?secret={secreto}&issuer={emisor}\
         &algorithm=SHA1&digits={DIGITOS}&period={PASO_SEG}",
        correo = codificar_url(correo),
        secreto = BASE32_NOPAD.encode(secreto),
    )
}

/// Codificación por porcentaje: solo quedan tal cual letras y dígitos ASCII y `-._~`.
fn codificar_url(texto: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut salida = String::with_capacity(texto.len());
    for b in texto.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            salida.push(char::from(b));
        } else {
            salida.push('%');
            salida.push(char::from(HEX[usize::from(b >> 4)]));
            salida.push(char::from(HEX[usize::from(b & 0x0F)]));
        }
    }
    salida
}

#[cfg(test)]
mod pruebas {
    use super::*;

    /// Secreto de los vectores de prueba del RFC 6238 para SHA1.
    const SECRETO_RFC: &[u8] = b"12345678901234567890";

    #[test]
    fn vectores_del_rfc_6238() {
        let casos = [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (1_111_111_111, "050471"),
            (1_234_567_890, "005924"),
            (2_000_000_000, "279037"),
            (20_000_000_000, "353130"),
        ];
        for (t, esperado) in casos {
            assert_eq!(codigo(SECRETO_RFC, t), esperado, "T={t}");
        }
    }

    #[test]
    fn verificar_acepta_paso_anterior_actual_y_siguiente() {
        let t = 1_111_111_109;
        let actual = codigo(SECRETO_RFC, t);
        assert!(verificar(SECRETO_RFC, &actual, t).is_some());
        // El código de hace un paso todavía vale.
        assert!(verificar(SECRETO_RFC, &actual, t + PASO_SEG).is_some());
        // El del paso siguiente también (reloj del teléfono adelantado).
        assert!(verificar(SECRETO_RFC, &actual, t - PASO_SEG).is_some());
    }

    #[test]
    fn verificar_dice_que_paso_coincidio() {
        let t = 1_111_111_109;
        let p = t / PASO_SEG;
        let actual = codigo(SECRETO_RFC, t);
        // El mismo código es siempre el mismo paso, lo verifique quien lo verifique y cuando sea
        // dentro de la ventana: es lo que permite rechazarlo la segunda vez.
        assert_eq!(verificar(SECRETO_RFC, &actual, t), Some(p));
        assert_eq!(verificar(SECRETO_RFC, &actual, t + PASO_SEG), Some(p));
        assert_eq!(verificar(SECRETO_RFC, &actual, t - PASO_SEG), Some(p));
        let anterior = codigo(SECRETO_RFC, t - PASO_SEG);
        let siguiente = codigo(SECRETO_RFC, t + PASO_SEG);
        assert_eq!(verificar(SECRETO_RFC, &anterior, t), Some(p - 1));
        assert_eq!(verificar(SECRETO_RFC, &siguiente, t), Some(p + 1));
    }

    #[test]
    fn verificar_rechaza_dos_pasos_de_distancia() {
        let t = 1_111_111_109;
        let viejo = codigo(SECRETO_RFC, t);
        assert_eq!(verificar(SECRETO_RFC, &viejo, t + 2 * PASO_SEG), None);
        assert_eq!(verificar(SECRETO_RFC, &viejo, t - 2 * PASO_SEG), None);
    }

    #[test]
    fn verificar_rechaza_otro_secreto() {
        let t = 59;
        assert_eq!(
            verificar(b"otro secreto de veinte", &codigo(SECRETO_RFC, t), t),
            None
        );
    }

    #[test]
    fn verificar_rechaza_lo_que_no_son_seis_digitos_ascii() {
        let t = 1_111_111_109; // código "081804"
        for texto in [
            "12345",
            "abcdef",
            "",
            "0818040",
            "81804",
            " 081804",
            "081804 ",
            "081 804",
            "08180a",
            "０８１８０４", // dígitos de ancho completo
            "٠٨١٨٠٤",       // dígitos arábigo-índicos
        ] {
            assert_eq!(verificar(SECRETO_RFC, texto, t), None, "{texto:?}");
        }
    }

    #[test]
    fn verificar_cerca_de_cero_no_desborda() {
        assert_eq!(verificar(SECRETO_RFC, &codigo(SECRETO_RFC, 0), 0), Some(0));
        assert_eq!(
            verificar(SECRETO_RFC, &codigo(SECRETO_RFC, PASO_SEG), 0),
            Some(1)
        );
        assert_eq!(
            verificar(SECRETO_RFC, &codigo(SECRETO_RFC, 0), PASO_SEG),
            Some(0)
        );
        assert_eq!(
            verificar(SECRETO_RFC, &codigo(SECRETO_RFC, 2 * PASO_SEG), 0),
            None
        );
    }

    #[test]
    fn verificar_en_el_maximo_no_desborda() {
        let codigo_max = codigo(SECRETO_RFC, u64::MAX);
        assert_eq!(codigo_max.len(), DIGITOS);
        assert_eq!(
            verificar(SECRETO_RFC, &codigo_max, u64::MAX),
            Some(u64::MAX / PASO_SEG)
        );
    }

    #[test]
    fn uri_contiene_el_secreto_en_base32() {
        let u = uri(SECRETO_RFC, "ana@ejemplo.com", "Gestor");
        assert!(u.contains("secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"), "{u}");
    }

    #[test]
    fn uri_completa_y_codificada() {
        assert_eq!(
            uri(SECRETO_RFC, "ana@ejemplo.com", "Kairos"),
            "otpauth://totp/Kairos:ana%40ejemplo.com\
             ?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ\
             &issuer=Kairos&algorithm=SHA1&digits=6&period=30"
        );
    }

    #[test]
    fn codificar_url_solo_deja_no_reservados() {
        assert_eq!(codificar_url("aZ09-._~"), "aZ09-._~");
        assert_eq!(codificar_url(" ñ:/?&=+"), "%20%C3%B1%3A%2F%3F%26%3D%2B");
    }

    #[test]
    fn longitud_del_secreto_es_la_del_rfc() {
        assert_eq!(LONGITUD_SECRETO, SECRETO_RFC.len());
    }
}
