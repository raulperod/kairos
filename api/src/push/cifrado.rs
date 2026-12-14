//! Cifrado del contenido de Web Push según RFC 8291 (`Content-Encoding: aes128gcm`, RFC 8188).
//!
//! El cuerpo es un solo registro: `sal(16) ‖ rs(4) ‖ idlen(1) ‖ pública efímera(65) ‖ registro`.
//! Los errores nunca incluyen claves ni contenido.

use crate::error::{ErrorApi, Resultado};
use aes_gcm::Aes128Gcm;
use aes_gcm::aead::{Aead, KeyInit};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use hmac::{Hmac, Mac};
use p256::elliptic_curve::sec1::ToSec1Point;
use p256::{PublicKey, SecretKey};
use sha2::Sha256;
use zeroize::Zeroizing;

/// Claves que entrega el navegador al suscribirse (`p256dh` sin comprimir y `auth`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClavesCliente {
    pub p256dh: [u8; 65],
    pub auth: [u8; 16],
}

/// Largo máximo del cuerpo cifrado que aceptan los servicios de push, en bytes.
pub const LARGO_MAXIMO: usize = 4096;

/// Tamaño de registro (`rs`) del encabezado: el cuerpo entero cabe en un solo registro.
const TAMANO_REGISTRO: u32 = 4096;
/// `sal(16) ‖ rs(4) ‖ idlen(1) ‖ pública(65)`.
const LARGO_ENCABEZADO: usize = 16 + 4 + 1 + 65;
/// Etiqueta de AES-GCM.
const LARGO_ETIQUETA: usize = 16;
/// Delimitador del último (y único) registro (RFC 8188, §2).
const DELIMITADOR_FINAL: u8 = 0x02;

/// Largo total fijo del cuerpo que produce [`cifrar_aleatorio`], en bytes. Deja holgura bajo
/// [`LARGO_MAXIMO`] para servicios que cuentan el límite con margen.
pub const LARGO_RELLENO: usize = 2048;
/// Bytes de texto (UTF-8) que caben en [`LARGO_RELLENO`]: 2048 − 86 de encabezado − 1 de
/// delimitador − 16 de etiqueta = 1945. Quien arma el texto lo recorta hasta aquí.
pub const MAXIMO_TEXTO: usize = LARGO_RELLENO - LARGO_ENCABEZADO - 1 - LARGO_ETIQUETA;
/// Veces que se sortea la clave efímera antes de rendirse.
const INTENTOS_EFIMERA: usize = 3;

/// Lee las claves del cliente en base64url; 422 con el campo (`p256dh` o `auth`) si no valen.
///
/// `p256dh` debe ser un punto válido de P-256 sin comprimir (65 bytes); `auth`, 16 bytes.
pub fn leer_claves(p256dh_b64: &str, auth_b64: &str) -> Resultado<ClavesCliente> {
    let p256dh = decodificar::<65>(p256dh_b64)
        .filter(|bytes| PublicKey::from_sec1_bytes(bytes).is_ok())
        .ok_or_else(|| invalida("p256dh", "La clave p256dh del navegador no es válida"))?;
    let auth = decodificar::<16>(auth_b64)
        .ok_or_else(|| invalida("auth", "La clave auth del navegador no es válida"))?;
    Ok(ClavesCliente { p256dh, auth })
}

/// Base64url sin relleno (tolera `=` al final) con un largo exacto.
fn decodificar<const N: usize>(texto: &str) -> Option<[u8; N]> {
    let bytes = URL_SAFE_NO_PAD.decode(texto.trim_end_matches('=')).ok()?;
    <[u8; N]>::try_from(bytes).ok()
}

fn invalida(campo: &str, mensaje: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some(campo.to_string()),
    }
}

fn interno(detalle: &str) -> ErrorApi {
    ErrorApi::Interno(format!("push: {detalle}"))
}

/// HMAC-SHA256 de las partes concatenadas. Es el `extract` de HKDF y, con `‖ 0x01` al final,
/// su `expand` de un solo bloque (basta: aquí nunca se piden más de 32 bytes).
fn hmac_sha256(clave: &[u8], partes: &[&[u8]]) -> Resultado<[u8; 32]> {
    let mut mac = <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(clave)
        .map_err(|_| interno("clave HMAC inválida"))?;
    for parte in partes {
        mac.update(parte);
    }
    Ok(mac.finalize().into_bytes().into())
}

/// RFC 8291: cuerpo `aes128gcm` (encabezado + registro). `sal` y `efimera` se reciben para poder probar con los vectores.
///
/// `relleno_hasta` es el largo total deseado del cuerpo: se agregan ceros tras el delimitador
/// hasta alcanzarlo (0 = sin relleno). Error interno si el cuerpo pasaría de [`LARGO_MAXIMO`].
pub fn cifrar(
    texto: &[u8],
    cliente: &ClavesCliente,
    sal: [u8; 16],
    efimera_privada: [u8; 32],
    relleno_hasta: usize,
) -> Resultado<Vec<u8>> {
    let natural = LARGO_ENCABEZADO + texto.len() + 1 + LARGO_ETIQUETA;
    let largo = natural.max(relleno_hasta);
    if largo > LARGO_MAXIMO {
        return Err(interno("la carga útil pasa de 4096 bytes"));
    }

    let efimera =
        SecretKey::from_slice(&efimera_privada).map_err(|_| interno("clave efímera inválida"))?;
    let efimera_publica = efimera.public_key().to_sec1_point(false);
    let navegador = PublicKey::from_sec1_bytes(&cliente.p256dh)
        .map_err(|_| interno("clave p256dh inválida"))?;
    let compartido = efimera.diffie_hellman(&navegador);

    // RFC 8291, §3.3 y §3.4.
    let prk_clave = hmac_sha256(&cliente.auth, &[compartido.raw_secret_bytes().as_slice()])?;
    let ikm = hmac_sha256(
        &prk_clave,
        &[
            b"WebPush: info\0",
            &cliente.p256dh,
            efimera_publica.as_bytes(),
            &[1],
        ],
    )?;
    let prk = hmac_sha256(&sal, &[&ikm])?;
    let cek = hmac_sha256(&prk, &[b"Content-Encoding: aes128gcm\0", &[1]])?;
    let nonce = hmac_sha256(&prk, &[b"Content-Encoding: nonce\0", &[1]])?;
    let (Some(cek), Some(nonce)) = (cek.first_chunk::<16>(), nonce.first_chunk::<12>()) else {
        return Err(interno("derivación de claves"));
    };

    // Registro: texto ‖ 0x02 ‖ ceros, hasta que el cuerpo mida `largo`.
    let mut claro = Vec::with_capacity(largo - LARGO_ENCABEZADO - LARGO_ETIQUETA);
    claro.extend_from_slice(texto);
    claro.push(DELIMITADOR_FINAL);
    claro.resize(largo - LARGO_ENCABEZADO - LARGO_ETIQUETA, 0);
    let registro = Aes128Gcm::new(&(*cek).into())
        .encrypt(&(*nonce).into(), claro.as_slice())
        .map_err(|_| interno("no se pudo cifrar"))?;

    let mut cuerpo = Vec::with_capacity(largo);
    cuerpo.extend_from_slice(&sal);
    cuerpo.extend_from_slice(&TAMANO_REGISTRO.to_be_bytes());
    cuerpo.push(65);
    cuerpo.extend_from_slice(efimera_publica.as_bytes());
    cuerpo.extend_from_slice(&registro);
    Ok(cuerpo)
}

/// Como [`cifrar`], con sal y clave efímera nuevas tomadas de `getrandom`, y relleno siempre
/// hasta [`LARGO_RELLENO`] para que el tamaño no revele el largo del texto.
/// Error interno si el texto pasa de [`MAXIMO_TEXTO`] bytes: quien lo arma debe recortarlo antes.
pub fn cifrar_aleatorio(texto: &[u8], cliente: &ClavesCliente) -> Resultado<Vec<u8>> {
    cifrar_con_azar(texto, cliente, &mut |destino: &mut [u8]| {
        getrandom::fill(destino).map_err(|_| interno("getrandom"))
    })
}

/// [`cifrar_aleatorio`] con la fuente de azar como parámetro (las pruebas la sustituyen).
fn cifrar_con_azar(
    texto: &[u8],
    cliente: &ClavesCliente,
    azar: &mut dyn FnMut(&mut [u8]) -> Resultado<()>,
) -> Resultado<Vec<u8>> {
    if texto.len() > MAXIMO_TEXTO {
        return Err(interno("el texto no cabe en el relleno fijo"));
    }
    let mut sal = [0u8; 16];
    azar(&mut sal)?;
    // 32 bytes al azar valen como privada salvo que sean 0 o ≥ n (probabilidad ~2⁻³²).
    let mut efimera = Zeroizing::new([0u8; 32]);
    for _ in 0..INTENTOS_EFIMERA {
        azar(efimera.as_mut_slice())?;
        if SecretKey::from_slice(efimera.as_slice()).is_ok() {
            return cifrar(texto, cliente, sal, *efimera, LARGO_RELLENO);
        }
    }
    Err(interno("no se obtuvo una clave efímera válida"))
}

#[cfg(test)]
mod pruebas {
    // Trae también los `use` del módulo: AES-GCM, HMAC, SHA-256, base64url y P-256.
    use super::*;

    // RFC 8291, sección 5 (y Apéndice A), escritos a mano desde el texto del RFC.
    const TEXTO_RFC: &[u8] = b"When I grow up, I want to be a watermelon";
    const AS_PRIVADA: &str = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
    const AS_PUBLICA: &str =
        "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    const UA_PRIVADA: &str = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94";
    const UA_PUBLICA: &str =
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
    const SAL: &str = "DGv6ra1nlYgDCS1FRnbzlw";
    const AUTH: &str = "BTBZMqHH6r4Tts7J_aSIgg";
    const CUERPO_RFC: &str = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

    fn b64(texto: &str) -> Vec<u8> {
        URL_SAFE_NO_PAD.decode(texto).unwrap()
    }

    fn arreglo<const N: usize>(texto: &str) -> [u8; N] {
        b64(texto).try_into().unwrap()
    }

    fn publica_de(privada: &[u8]) -> Vec<u8> {
        let secreta = SecretKey::from_slice(privada).unwrap();
        secreta
            .public_key()
            .to_sec1_point(false)
            .as_bytes()
            .to_vec()
    }

    fn hmac(clave: &[u8], datos: &[&[u8]]) -> [u8; 32] {
        let mut mac = <Hmac<Sha256> as hmac::KeyInit>::new_from_slice(clave).unwrap();
        for d in datos {
            mac.update(d);
        }
        mac.finalize().into_bytes().into()
    }

    /// Descifrador de prueba: el camino inverso del RFC 8291 paso a paso, con la privada del navegador.
    fn descifrar(cuerpo: &[u8], ua_privada: &[u8], auth: &[u8; 16]) -> Vec<u8> {
        let sal = &cuerpo[..16];
        let rs = u32::from_be_bytes(cuerpo[16..20].try_into().unwrap());
        assert_eq!(rs, 4096);
        assert_eq!(cuerpo[20], 65);
        let as_publica = &cuerpo[21..86];
        let registro = &cuerpo[86..];
        assert!(registro.len() <= rs as usize);

        let ua_secreta = SecretKey::from_slice(ua_privada).unwrap();
        let ua_publica = ua_secreta.public_key().to_sec1_point(false);
        let remitente = PublicKey::from_sec1_bytes(as_publica).unwrap();
        let compartido = ua_secreta.diffie_hellman(&remitente);

        let prk_clave = hmac(auth, &[compartido.raw_secret_bytes().as_slice()]);
        let ikm = hmac(
            &prk_clave,
            &[b"WebPush: info\0", ua_publica.as_bytes(), as_publica, &[1]],
        );
        let prk = hmac(sal, &[&ikm]);
        let cek = hmac(&prk, &[b"Content-Encoding: aes128gcm\0", &[1]]);
        let nonce = hmac(&prk, &[b"Content-Encoding: nonce\0", &[1]]);
        let cek: [u8; 16] = cek[..16].try_into().unwrap();
        let nonce: [u8; 12] = nonce[..12].try_into().unwrap();

        let claro = Aes128Gcm::new(&cek.into())
            .decrypt(&nonce.into(), registro)
            .unwrap();
        // Último registro: el delimitador es 0x02 y después solo hay ceros.
        let fin = claro.iter().rposition(|b| *b != 0).unwrap();
        assert_eq!(claro[fin], 2);
        claro[..fin].to_vec()
    }

    fn claves_rfc() -> ClavesCliente {
        ClavesCliente {
            p256dh: arreglo(UA_PUBLICA),
            auth: arreglo(AUTH),
        }
    }

    #[test]
    fn los_vectores_escritos_son_coherentes() {
        // Si alguna clave se copió mal, su pública no coincidiría con su privada.
        assert_eq!(publica_de(&b64(AS_PRIVADA)), b64(AS_PUBLICA));
        assert_eq!(publica_de(&b64(UA_PRIVADA)), b64(UA_PUBLICA));
    }

    #[test]
    fn cifra_igual_que_el_ejemplo_de_rfc8291() {
        let cuerpo = cifrar(
            TEXTO_RFC,
            &claves_rfc(),
            arreglo(SAL),
            arreglo(AS_PRIVADA),
            0,
        )
        .unwrap();
        assert_eq!(URL_SAFE_NO_PAD.encode(&cuerpo), CUERPO_RFC);
        assert_eq!(
            descifrar(&cuerpo, &b64(UA_PRIVADA), &arreglo(AUTH)),
            TEXTO_RFC
        );
    }

    #[test]
    fn cifrado_aleatorio_se_descifra() {
        let mut ua_privada = [0u8; 32];
        getrandom::fill(&mut ua_privada).unwrap();
        let cliente = ClavesCliente {
            p256dh: publica_de(&ua_privada).try_into().unwrap(),
            auth: [9; 16],
        };
        let texto = "Resumen de hoy: 3 actividades".as_bytes();
        let a = cifrar_aleatorio(texto, &cliente).unwrap();
        let b = cifrar_aleatorio(texto, &cliente).unwrap();
        assert_ne!(a[..16], b[..16], "sal nueva cada vez");
        assert_ne!(a[21..86], b[21..86], "clave efímera nueva cada vez");
        assert!(a.len() <= LARGO_MAXIMO);
        assert_eq!(descifrar(&a, &ua_privada, &cliente.auth), texto);
        assert_eq!(descifrar(&b, &ua_privada, &cliente.auth), texto);
    }

    fn cliente_nuevo() -> ([u8; 32], ClavesCliente) {
        let mut ua_privada = [0u8; 32];
        getrandom::fill(&mut ua_privada).unwrap();
        let cliente = ClavesCliente {
            p256dh: publica_de(&ua_privada).try_into().unwrap(),
            auth: [5; 16],
        };
        (ua_privada, cliente)
    }

    #[test]
    fn textos_de_distinto_largo_dan_el_mismo_tamano() {
        assert_eq!(MAXIMO_TEXTO, 2048 - 86 - 1 - 16);
        let (ua_privada, cliente) = cliente_nuevo();
        let largo = vec![b'x'; 500];
        let justo = vec![b'y'; MAXIMO_TEXTO];
        for texto in [&b""[..], b"a", &largo, &justo] {
            let cuerpo = cifrar_aleatorio(texto, &cliente).unwrap();
            assert_eq!(cuerpo.len(), LARGO_RELLENO, "{}", texto.len());
            assert_eq!(descifrar(&cuerpo, &ua_privada, &cliente.auth), texto);
        }
    }

    #[test]
    fn texto_que_no_cabe_en_el_relleno_es_error() {
        let (_, cliente) = cliente_nuevo();
        for n in [MAXIMO_TEXTO + 1, LARGO_MAXIMO] {
            assert!(matches!(
                cifrar_aleatorio(&vec![b'x'; n], &cliente),
                Err(ErrorApi::Interno(_))
            ));
        }
    }

    /// Azar de prueba: las primeras `malas` claves efímeras son cero (inválidas); lo demás, del sistema.
    fn azar_con_efimeras_malas(malas: usize) -> impl FnMut(&mut [u8]) -> Resultado<()> {
        let mut quedan = malas;
        move |destino: &mut [u8]| {
            if destino.len() == 32 && quedan > 0 {
                quedan -= 1;
                destino.fill(0);
            } else {
                getrandom::fill(destino).unwrap();
            }
            Ok(())
        }
    }

    #[test]
    fn efimera_aleatoria_invalida_se_reintenta() {
        let (ua_privada, cliente) = cliente_nuevo();
        let mut azar = azar_con_efimeras_malas(INTENTOS_EFIMERA - 1);
        let cuerpo = cifrar_con_azar(b"hola", &cliente, &mut azar).unwrap();
        assert_eq!(descifrar(&cuerpo, &ua_privada, &cliente.auth), b"hola");
        // Si todas salen inválidas, error interno (no pánico ni bucle sin fin).
        let mut azar = azar_con_efimeras_malas(INTENTOS_EFIMERA);
        assert!(matches!(
            cifrar_con_azar(b"hola", &cliente, &mut azar),
            Err(ErrorApi::Interno(_))
        ));
    }

    #[test]
    fn relleno_hasta_fija_el_largo_sin_pasar_de_4096() {
        let mut ua_privada = [0u8; 32];
        getrandom::fill(&mut ua_privada).unwrap();
        let cliente = ClavesCliente {
            p256dh: publica_de(&ua_privada).try_into().unwrap(),
            auth: [3; 16],
        };
        let efimera: [u8; 32] = arreglo(AS_PRIVADA);
        // Sin relleno: 86 de encabezado + texto + delimitador + 16 de etiqueta.
        let sin = cifrar(b"hola", &cliente, [1; 16], efimera, 0).unwrap();
        assert_eq!(sin.len(), 86 + 4 + 1 + 16);
        for objetivo in [500, LARGO_MAXIMO] {
            let con = cifrar(b"hola", &cliente, [1; 16], efimera, objetivo).unwrap();
            assert_eq!(con.len(), objetivo);
            assert_eq!(descifrar(&con, &ua_privada, &cliente.auth), b"hola");
        }
        // El máximo exacto que cabe y uno más.
        let cabe = vec![b'x'; LARGO_MAXIMO - 86 - 1 - 16];
        let lleno = cifrar(&cabe, &cliente, [1; 16], efimera, 0).unwrap();
        assert_eq!(lleno.len(), LARGO_MAXIMO);
        assert_eq!(descifrar(&lleno, &ua_privada, &cliente.auth), cabe);
        let grande = vec![b'x'; LARGO_MAXIMO - 86 - 1 - 16 + 1];
        assert!(matches!(
            cifrar(&grande, &cliente, [1; 16], efimera, 0),
            Err(ErrorApi::Interno(_))
        ));
        assert!(matches!(
            cifrar(b"hola", &cliente, [1; 16], efimera, LARGO_MAXIMO + 1),
            Err(ErrorApi::Interno(_))
        ));
    }

    #[test]
    fn efimera_invalida_es_error_interno() {
        for efimera in [[0u8; 32], [0xff; 32]] {
            assert!(matches!(
                cifrar(b"x", &claves_rfc(), [1; 16], efimera, 0),
                Err(ErrorApi::Interno(_))
            ));
        }
    }

    #[test]
    fn leer_claves_acepta_las_del_navegador() {
        let claves = leer_claves(UA_PUBLICA, AUTH).unwrap();
        assert_eq!(claves, claves_rfc());
        // Algunos clientes dejan el relleno `=`.
        assert_eq!(
            leer_claves(&format!("{UA_PUBLICA}="), &format!("{AUTH}==")).unwrap(),
            claves_rfc()
        );
    }

    fn campo_422(r: Resultado<ClavesCliente>) -> String {
        match r {
            Err(e @ ErrorApi::Validacion { .. }) => {
                assert_eq!(e.estado(), 422);
                let ErrorApi::Validacion { campo, mensaje } = e else {
                    unreachable!()
                };
                assert!(!mensaje.contains("BCVx"), "{mensaje}");
                campo.unwrap()
            }
            otro => panic!("{otro:?}"),
        }
    }

    #[test]
    fn claves_invalidas_son_422() {
        let mut punto_fuera = b64(UA_PUBLICA);
        punto_fuera[64] ^= 0x01;
        let punto_fuera = URL_SAFE_NO_PAD.encode(punto_fuera);
        // Comprimida (33 bytes): válida como punto, pero el RFC exige la forma sin comprimir.
        let secreta = SecretKey::from_slice(&b64(UA_PRIVADA)).unwrap();
        let comprimida =
            URL_SAFE_NO_PAD.encode(secreta.public_key().to_sec1_point(true).as_bytes());
        let corta = URL_SAFE_NO_PAD.encode([4u8; 64]);
        for p256dh in [
            "",
            "no es base64!",
            "BCVx+r7N/eNg",
            corta.as_str(),
            punto_fuera.as_str(),
            comprimida.as_str(),
        ] {
            assert_eq!(campo_422(leer_claves(p256dh, AUTH)), "p256dh", "{p256dh:?}");
        }
        let auth_15 = URL_SAFE_NO_PAD.encode([1u8; 15]);
        let auth_17 = URL_SAFE_NO_PAD.encode([1u8; 17]);
        for auth in ["", "no es base64!", auth_15.as_str(), auth_17.as_str()] {
            assert_eq!(campo_422(leer_claves(UA_PUBLICA, auth)), "auth", "{auth:?}");
        }
    }
}
