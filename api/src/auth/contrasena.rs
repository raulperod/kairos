//! Contraseñas: validación, hash Argon2id en formato PHC y contraseñas temporales.

use crate::error::{ErrorApi, Resultado};
use argon2::{
    ARGON2ID_IDENT, Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier,
    Version,
};

/// Longitud mínima de una contraseña nueva, en caracteres (no bytes).
pub const LONGITUD_MINIMA: usize = 12;
/// Longitud máxima de una contraseña nueva, en caracteres.
pub const LONGITUD_MAXIMA: usize = 256;

/// Alfabeto de las contraseñas temporales: sin `0`, `O`, `1`, `l`, `I`. Tiene 32
/// símbolos; como 256 es múltiplo de 32, reducir un byte con `% 32` no tiene sesgo.
pub const ALFABETO_TEMPORAL: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Memoria de Argon2id para hashes nuevos, en KiB (medida en la Tarea 12).
pub const ARGON2_M_KIB: u32 = 19_456;
/// Iteraciones de Argon2id para hashes nuevos.
pub const ARGON2_T: u32 = 2;
/// Paralelismo de Argon2id para hashes nuevos.
pub const ARGON2_P: u32 = 1;
/// Longitud de la salida de Argon2id, en bytes.
pub const ARGON2_SALIDA: usize = 32;

/// Máxima memoria aceptada al verificar un hash guardado, en KiB.
pub const VERIFICAR_MAX_M_KIB: u32 = 65_536;
/// Máximas iteraciones aceptadas al verificar.
pub const VERIFICAR_MAX_T: u32 = 10;
/// Máximo paralelismo aceptado al verificar.
pub const VERIFICAR_MAX_P: u32 = 4;

/// Valida la longitud de una contraseña nueva.
pub fn validar_nueva(contrasena: &str) -> Resultado<()> {
    let caracteres = contrasena.chars().count();
    let mensaje = if caracteres < LONGITUD_MINIMA {
        "La contraseña debe tener al menos 12 caracteres"
    } else if caracteres > LONGITUD_MAXIMA {
        "La contraseña no puede tener más de 256 caracteres"
    } else {
        return Ok(());
    };
    Err(ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some("contrasena".to_string()),
    })
}

/// Hash Argon2id de `contrasena` con la sal dada, como cadena PHC (`$argon2id$…`).
pub fn hashear(contrasena: &str, sal: &[u8; 16]) -> Resultado<String> {
    // Los errores de argon2 describen parámetros o tamaños, nunca la contraseña.
    fn interno(e: impl std::fmt::Display) -> ErrorApi {
        ErrorApi::Interno(format!("argon2: {e}"))
    }
    let params =
        Params::new(ARGON2_M_KIB, ARGON2_T, ARGON2_P, Some(ARGON2_SALIDA)).map_err(interno)?;
    let hash = Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_with_salt(contrasena.as_bytes(), sal)
        .map_err(interno)?;
    Ok(hash.to_string())
}

/// `true` si `contrasena` corresponde a `hash_phc`; `false` ante cualquier error.
///
/// Los parámetros se leen de la propia cadena, pero solo se acepta Argon2id y con
/// costos acotados, para que un hash manipulado no agote memoria ni CPU.
pub fn verificar(contrasena: &str, hash_phc: &str) -> bool {
    let Ok(hash) = PasswordHash::new(hash_phc) else {
        return false;
    };
    if hash.algorithm != ARGON2ID_IDENT {
        return false;
    }
    let Ok(params) = Params::try_from(&hash) else {
        return false;
    };
    if params.m_cost() > VERIFICAR_MAX_M_KIB
        || params.t_cost() > VERIFICAR_MAX_T
        || params.p_cost() > VERIFICAR_MAX_P
    {
        return false;
    }
    // `verify_password` usa los parámetros de `hash`; compara en tiempo constante.
    Argon2::default()
        .verify_password(contrasena.as_bytes(), &hash)
        .is_ok()
}

/// Contraseña temporal de 16 caracteres, un carácter por byte aleatorio.
pub fn temporal(aleatorio: &[u8; 16]) -> String {
    aleatorio
        .iter()
        .map(|&b| char::from(ALFABETO_TEMPORAL[usize::from(b) % ALFABETO_TEMPORAL.len()]))
        .collect()
}

#[cfg(test)]
mod pruebas {
    use super::*;

    const SAL: [u8; 16] = *b"sal-de-prueba-16";

    fn es_validacion_de_contrasena(resultado: Resultado<()>) -> bool {
        matches!(
            resultado,
            Err(ErrorApi::Validacion { campo: Some(campo), .. }) if campo == "contrasena"
        )
    }

    /// Cadena PHC con parámetros pequeños (rápida de calcular) para `contrasena`.
    fn hash_con(algoritmo: Algorithm, m: u32, t: u32, p: u32, contrasena: &str) -> String {
        let params = Params::new(m, t, p, Some(32)).unwrap();
        Argon2::new(algoritmo, Version::V0x13, params)
            .hash_password_with_salt(contrasena.as_bytes(), &SAL)
            .unwrap()
            .to_string()
    }

    #[test]
    fn once_caracteres_es_validacion_con_campo_contrasena() {
        assert!(es_validacion_de_contrasena(validar_nueva("abcdefghijk")));
    }

    #[test]
    fn mensaje_de_minimo_en_espanol() {
        assert_eq!(
            validar_nueva("corta"),
            Err(ErrorApi::Validacion {
                mensaje: "La contraseña debe tener al menos 12 caracteres".to_string(),
                campo: Some("contrasena".to_string()),
            })
        );
    }

    #[test]
    fn doce_caracteres_con_acentos_es_valida() {
        // 12 caracteres pero 13 bytes: cuenta caracteres, no bytes.
        assert_eq!("contraseñaaa".chars().count(), 12);
        assert_eq!(validar_nueva("contraseñaaa"), Ok(()));
    }

    #[test]
    fn once_caracteres_con_acentos_no_basta_aunque_sean_12_bytes() {
        assert_eq!("contraseñaa".len(), 12);
        assert!(es_validacion_de_contrasena(validar_nueva("contraseñaa")));
    }

    #[test]
    fn maximo_256_caracteres() {
        assert_eq!(validar_nueva(&"ñ".repeat(256)), Ok(()));
        assert_eq!(
            validar_nueva(&"a".repeat(257)),
            Err(ErrorApi::Validacion {
                mensaje: "La contraseña no puede tener más de 256 caracteres".to_string(),
                campo: Some("contrasena".to_string()),
            })
        );
    }

    #[test]
    fn hashear_y_verificar() {
        let p = "una contraseña larga";
        let hash = hashear(p, &SAL).unwrap();
        assert!(hash.starts_with("$argon2id$"));
        assert!(
            hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"),
            "{hash}"
        );
        assert!(verificar(p, &hash));
        assert!(!verificar("otra contraseña larga", &hash));
    }

    #[test]
    fn hashear_es_determinista_con_la_misma_sal() {
        let p = "una contraseña larga";
        assert_eq!(hashear(p, &SAL).unwrap(), hashear(p, &SAL).unwrap());
        assert_ne!(
            hashear(p, &SAL).unwrap(),
            hashear(p, b"otra-sal-de-16by").unwrap()
        );
    }

    #[test]
    fn verificar_texto_que_no_es_hash_es_false() {
        assert!(!verificar("x", "no-es-un-hash"));
        assert!(!verificar("x", ""));
        assert!(!verificar("x", "$"));
        assert!(!verificar("x", "$argon2id$v=19$m=abc,t=2,p=1$c2Fs$aGFzaA"));
        assert!(!verificar("x", "$argon2id$v=19$m=19456,t=2,p=1"));
    }

    #[test]
    fn verificar_acepta_hash_antiguo_con_otros_parametros() {
        let hash = hash_con(Algorithm::Argon2id, 64, 1, 1, "antigua contraseña");
        assert!(hash.starts_with("$argon2id$v=19$m=64,t=1,p=1$"), "{hash}");
        assert!(verificar("antigua contraseña", &hash));
        assert!(!verificar("otra", &hash));
    }

    #[test]
    fn verificar_rechaza_otras_variantes_de_argon2() {
        for algoritmo in [Algorithm::Argon2i, Algorithm::Argon2d] {
            let hash = hash_con(algoritmo, 64, 1, 1, "antigua contraseña");
            assert!(!verificar("antigua contraseña", &hash), "{hash}");
        }
    }

    #[test]
    fn verificar_rechaza_parametros_desmesurados() {
        // Se toma un hash válido y solo se reescriben los parámetros: el rechazo
        // ocurre antes de calcular nada, así que la prueba es instantánea.
        let valido = hash_con(Algorithm::Argon2id, 64, 1, 1, "x");
        let resto = valido.strip_prefix("$argon2id$v=19$m=64,t=1,p=1$").unwrap();
        for params in ["m=65537,t=1,p=1", "m=64,t=11,p=1", "m=64,t=1,p=5"] {
            let hash = format!("$argon2id$v=19${params}${resto}");
            assert!(!verificar("x", &hash), "{hash}");
        }
        // En el límite se acepta (con t y p pequeños para que sea rápido).
        let limite_p = hash_con(Algorithm::Argon2id, 64, 1, 4, "x");
        assert!(verificar("x", &limite_p));
    }

    #[test]
    fn temporal_tiene_16_caracteres_sin_ambiguos() {
        let mut todos = [0u8; 16];
        for inicio in (0..=255u8).step_by(16) {
            for (i, b) in todos.iter_mut().enumerate() {
                *b = inicio.wrapping_add(i as u8);
            }
            let t = temporal(&todos);
            assert_eq!(t.chars().count(), 16);
            assert!(!t.contains(['0', 'O', '1', 'l', 'I']), "{t}");
            assert!(t.chars().all(|c| ALFABETO_TEMPORAL.contains(&(c as u8))));
        }
    }

    #[test]
    fn temporal_es_determinista_y_valida() {
        let bytes = [7u8, 200, 31, 32, 0, 255, 64, 99, 1, 2, 3, 4, 5, 6, 8, 9];
        let t = temporal(&bytes);
        assert_eq!(t, temporal(&bytes));
        assert_ne!(t, temporal(&[0u8; 16]));
        assert_eq!(validar_nueva(&t), Ok(()));
    }

    #[test]
    fn alfabeto_temporal_tiene_32_simbolos_distintos() {
        assert_eq!(ALFABETO_TEMPORAL.len(), 32);
        let mut ordenado = ALFABETO_TEMPORAL.to_vec();
        ordenado.sort_unstable();
        ordenado.dedup();
        assert_eq!(ordenado.len(), 32);
    }
}
