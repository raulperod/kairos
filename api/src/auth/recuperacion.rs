//! Códigos de recuperación de un solo uso para cuando no se tiene el teléfono.
//!
//! Se guarda solo su hash. Un SHA-256 simple (sin sal ni costo, a diferencia de
//! las contraseñas) basta porque cada código lleva 50 bits de azar: no hay
//! diccionario que probar y la fuerza bruta sobre 2^50 por código no es viable.

use data_encoding::HEXLOWER;
use sha2::{Digest, Sha256};

/// Códigos que se generan por usuario.
pub const CANTIDAD: usize = 10;

/// Alfabeto de 32 símbolos en minúsculas. Es propio y no `contrasena::ALFABETO_TEMPORAL`
/// porque aquel está en mayúsculas e incluye la `L`, que en minúscula (`l`) se
/// confunde con `1`. Aquí faltan `0`, `o`, `1` y `l`.
pub const ALFABETO: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";

/// Bytes aleatorios que consume cada código.
const BYTES_POR_CODIGO: usize = 8;
/// Caracteres de cada código (sin contar el guion).
const CARACTERES: usize = 10;
/// Bits por carácter: 2^5 = 32 símbolos.
const BITS_POR_CARACTER: u32 = 5;
/// Máscara de los 5 bits de un carácter.
const MASCARA_CARACTER: u64 = 0x1F;
/// Posición del guion: tras el quinto carácter.
const POSICION_GUION: usize = 5;

/// 10 códigos `xxxxx-xxxxx` a partir de 80 bytes aleatorios (8 por código).
///
/// De los 64 bits de cada grupo se usan los 50 altos, de 5 en 5: cada carácter
/// sale de exactamente 5 bits uniformes, así que no hay sesgo.
pub fn generar(aleatorio: &[u8; CANTIDAD * BYTES_POR_CODIGO]) -> Vec<String> {
    // 80 es múltiplo de 8: el resto de `as_chunks` siempre está vacío.
    let (grupos, _resto) = aleatorio.as_chunks::<BYTES_POR_CODIGO>();
    grupos
        .iter()
        .map(|grupo| {
            let valor = u64::from_be_bytes(*grupo);
            let mut codigo = String::with_capacity(CARACTERES + 1);
            for i in 0..CARACTERES {
                if i == POSICION_GUION {
                    codigo.push('-');
                }
                // i < 10, así que el desplazamiento va de 59 a 14: nunca desborda.
                let desplazamiento = u64::BITS - BITS_POR_CARACTER * (i as u32 + 1);
                let indice = (valor >> desplazamiento) & MASCARA_CARACTER;
                codigo.push(char::from(ALFABETO[indice as usize]));
            }
            codigo
        })
        .collect()
}

/// Quita guiones y espacios y pasa a minúsculas.
fn normalizar(codigo: &str) -> String {
    codigo
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

/// SHA-256 del código normalizado, en hexadecimal minúsculo (64 caracteres).
pub fn hash(codigo: &str) -> String {
    HEXLOWER.encode(&Sha256::digest(normalizar(codigo).as_bytes()))
}

/// `true` si, normalizado, son exactamente 10 caracteres del alfabeto (no un TOTP).
pub fn parece_codigo(texto: &str) -> bool {
    let normal = normalizar(texto);
    normal.len() == CARACTERES && normal.bytes().all(|b| ALFABETO.contains(&b))
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn secuencia() -> [u8; 80] {
        let mut bytes = [0u8; 80];
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = (i as u8).wrapping_mul(37).wrapping_add(11);
        }
        bytes
    }

    #[test]
    fn generar_da_diez_codigos_distintos_con_formato() {
        let codigos = generar(&secuencia());
        assert_eq!(codigos.len(), CANTIDAD);
        for c in &codigos {
            assert_eq!(c.len(), 11, "{c}");
            assert_eq!(&c[5..6], "-", "{c}");
            assert!(
                c.bytes()
                    .filter(|&b| b != b'-')
                    .all(|b| ALFABETO.contains(&b)),
                "{c}"
            );
            assert!(parece_codigo(c), "{c}");
        }
        let mut unicos = codigos.clone();
        unicos.sort();
        unicos.dedup();
        assert_eq!(unicos.len(), CANTIDAD);
    }

    #[test]
    fn generar_es_determinista() {
        assert_eq!(generar(&secuencia()), generar(&secuencia()));
    }

    #[test]
    fn generar_toma_cinco_bits_por_caracter_de_los_50_altos() {
        assert!(generar(&[0u8; 80]).iter().all(|c| c == "aaaaa-aaaaa"));
        assert!(generar(&[0xFF; 80]).iter().all(|c| c == "99999-99999"));

        let mut bytes = [0u8; 80];
        bytes[0] = 0b0000_1000; // bit 4 desde arriba → primer carácter vale 1
        bytes[8 + 6] = 0b0100_0000; // bit 49 → último carácter del 2.º código vale 1
        bytes[16 + 6] = 0b0011_1111; // bits 50..55: se descartan
        bytes[16 + 7] = 0xFF; // bits 56..63: se descartan
        let codigos = generar(&bytes);
        assert_eq!(codigos[0], "baaaa-aaaaa");
        assert_eq!(codigos[1], "aaaaa-aaaab");
        assert_eq!(codigos[2], "aaaaa-aaaaa");
    }

    #[test]
    fn hash_normaliza_mayusculas_guion_y_espacios() {
        assert_eq!(hash("ABCDE-12345"), hash("abcde12345"));
        assert_eq!(hash(" abcde 12345 "), hash("abcde12345"));
        assert_eq!(
            hash("abcde12345"),
            "a7411a3704a56d0f9319ab779f26e6b14ab739435ecfa99f4b7c8dafb649b7d8"
        );
        assert_ne!(hash("abcde12345"), hash("abcde12346"));
    }

    #[test]
    fn parece_codigo_distingue_de_totp() {
        assert!(parece_codigo("abcde-fghij"));
        assert!(parece_codigo("ABCDE-FGHIJ"));
        assert!(parece_codigo("abcdefghij"));
        assert!(parece_codigo(" abcde fghij "));
        for texto in [
            "",
            "123456",
            "abcde-fghi",
            "abcde-fghijk",
            "abcd0-fghij", // 0 no está en el alfabeto
            "abcdl-fghij", // l tampoco
            "abcdé-fghij",
        ] {
            assert!(!parece_codigo(texto), "{texto:?}");
        }
    }

    #[test]
    fn alfabeto_tiene_32_simbolos_distintos_sin_ambiguos() {
        assert_eq!(ALFABETO.len(), 32);
        let mut ordenado = ALFABETO.to_vec();
        ordenado.sort_unstable();
        ordenado.dedup();
        assert_eq!(ordenado.len(), 32);
        for ambiguo in *b"0o1l" {
            assert!(!ALFABETO.contains(&ambiguo), "{}", ambiguo as char);
        }
        assert!(ALFABETO.iter().all(|b| !b.is_ascii_uppercase()));
    }
}
