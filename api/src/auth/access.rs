//! Token de Cloudflare Access: claves públicas (JWK) y verificación del JWT RS256.
//!
//! Código puro: la descarga de las claves y la lectura del encabezado están en
//! `rutas::guardia` (solo wasm32).

use crate::error::{ErrorApi, Resultado};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use rsa::{BoxedUint, PublicKey};
use serde_json::{Map, Value};
use sha2::Sha256;

/// Tamaño máximo aceptado del token (los de Access miden alrededor de 1 KB).
const LONGITUD_MAXIMA_TOKEN: usize = 8192;
/// Módulo RSA mínimo aceptado, en bits.
const BITS_MINIMOS: usize = 2048;
/// Módulo RSA máximo aceptado, en bits (el límite por defecto de `rsa`).
const BITS_MAXIMOS: usize = PublicKey::MAX_SIZE;

/// Clave pública RSA de Access (módulo y exponente en bytes big-endian).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClaveAccess {
    pub kid: String,
    pub n: Vec<u8>,
    pub e: Vec<u8>,
}

impl ClaveAccess {
    /// Clave lista para verificar; `None` si el módulo o el exponente no son válidos
    /// o el módulo está fuera de 2048–8192 bits.
    fn publica(&self) -> Option<PublicKey> {
        PublicKey::new_with_size_limits(
            BoxedUint::from_be_slice_vartime(&self.n),
            BoxedUint::from_be_slice_vartime(&self.e),
            BITS_MINIMOS..=BITS_MAXIMOS,
        )
        .ok()
    }
}

/// Lee el campo `keys` (JWK) del JSON de `/cdn-cgi/access/certs`.
///
/// Se ignoran las entradas que no son RSA, las incompletas y las de menos de 2048 bits.
pub fn claves_desde_json(cuerpo: &str) -> Resultado<Vec<ClaveAccess>> {
    let valor: Value = serde_json::from_str(cuerpo)
        .map_err(|_| ErrorApi::Interno("claves de Access: JSON inválido".to_string()))?;
    let lista = valor
        .get("keys")
        .and_then(Value::as_array)
        .ok_or_else(|| ErrorApi::Interno("claves de Access: falta `keys`".to_string()))?;
    Ok(lista.iter().filter_map(clave_de_jwk).collect())
}

/// Una entrada JWK, si es una clave RSA completa y aceptable.
fn clave_de_jwk(jwk: &Value) -> Option<ClaveAccess> {
    if jwk.get("kty")?.as_str()? != "RSA" {
        return None;
    }
    let kid = jwk.get("kid")?.as_str()?;
    if kid.is_empty() {
        return None;
    }
    let clave = ClaveAccess {
        kid: kid.to_string(),
        n: decodificar(jwk.get("n")?.as_str()?)?,
        e: decodificar(jwk.get("e")?.as_str()?)?,
    };
    clave.publica().map(|_| clave)
}

/// Base64url sin relleno (rechaza `+`, `/`, `=` y bits sobrantes).
fn decodificar(texto: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(texto).ok()
}

/// Lo que el token debe declarar. `emisor` = `https://<equipo>.cloudflareaccess.com`.
pub struct ConfigAccess<'a> {
    pub emisor: &'a str,
    pub audiencia: &'a str,
}

/// Motivo por el que se rechaza un token (va a la bitácora, nunca al cliente).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FalloAccess {
    Malformado,
    AlgoritmoNoPermitido,
    KidDesconocido,
    FirmaInvalida,
    EmisorIncorrecto,
    AudienciaIncorrecta,
    Expirado,
    SinCorreo,
}

/// Al cliente no se le dice el motivo: todo fallo es `NoAutenticado`.
impl From<FalloAccess> for ErrorApi {
    fn from(_fallo: FalloAccess) -> Self {
        ErrorApi::NoAutenticado
    }
}

/// Verifica firma RS256, iss, aud (cadena o lista) y exp. Devuelve el correo en minúsculas.
///
/// Ningún claim se lee antes de comprobar la firma. Sin margen de tolerancia de reloj.
pub fn verificar(
    token: &str,
    claves: &[ClaveAccess],
    cfg: &ConfigAccess,
    unix_seg: u64,
) -> Result<String, FalloAccess> {
    if token.len() > LONGITUD_MAXIMA_TOKEN {
        return Err(FalloAccess::Malformado);
    }
    let mut partes = token.split('.');
    let (Some(enc_b64), Some(cuerpo_b64), Some(firma_b64), None) =
        (partes.next(), partes.next(), partes.next(), partes.next())
    else {
        return Err(FalloAccess::Malformado);
    };
    let encabezado = decodificar(enc_b64).ok_or(FalloAccess::Malformado)?;
    let cuerpo = decodificar(cuerpo_b64).ok_or(FalloAccess::Malformado)?;
    let firma = decodificar(firma_b64).ok_or(FalloAccess::Malformado)?;

    let encabezado = objeto_json(&encabezado)?;
    if encabezado.get("alg").and_then(Value::as_str) != Some("RS256") {
        return Err(FalloAccess::AlgoritmoNoPermitido);
    }
    let kid = encabezado
        .get("kid")
        .and_then(Value::as_str)
        .ok_or(FalloAccess::KidDesconocido)?;
    let clave = claves
        .iter()
        .find(|c| c.kid == kid)
        .ok_or(FalloAccess::KidDesconocido)?;

    // Se firma el texto `encabezado.cuerpo` tal como llegó, no una versión re-codificada.
    let firmado = &token[..enc_b64.len() + 1 + cuerpo_b64.len()];
    let publica = clave.publica().ok_or(FalloAccess::FirmaInvalida)?;
    publica
        .pkcs1v15_verify::<Sha256>(firmado.as_bytes(), &firma)
        .map_err(|_| FalloAccess::FirmaInvalida)?;

    // Desde aquí el contenido es auténtico.
    let claims = objeto_json(&cuerpo)?;
    if claims.get("iss").and_then(Value::as_str) != Some(cfg.emisor) {
        return Err(FalloAccess::EmisorIncorrecto);
    }
    if !contiene_audiencia(claims.get("aud"), cfg.audiencia) {
        return Err(FalloAccess::AudienciaIncorrecta);
    }
    match claims.get("exp").map(Value::as_u64) {
        Some(Some(exp)) if unix_seg < exp => {}
        _ => return Err(FalloAccess::Expirado),
    }
    match claims.get("nbf").map(Value::as_u64) {
        None => {}
        Some(Some(nbf)) if unix_seg >= nbf => {}
        // Aún no vigente, o un `nbf` que no es un entero: se rechaza.
        Some(_) => return Err(FalloAccess::Expirado),
    }
    let correo = claims
        .get("email")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or(FalloAccess::SinCorreo)?;
    Ok(correo.to_lowercase())
}

/// Bytes de un segmento como objeto JSON.
fn objeto_json(bytes: &[u8]) -> Result<Map<String, Value>, FalloAccess> {
    match serde_json::from_slice(bytes) {
        Ok(Value::Object(objeto)) => Ok(objeto),
        _ => Err(FalloAccess::Malformado),
    }
}

/// `aud` puede ser una cadena o una lista de cadenas.
fn contiene_audiencia(aud: Option<&Value>, audiencia: &str) -> bool {
    match aud {
        Some(Value::String(unica)) => unica == audiencia,
        Some(Value::Array(lista)) => lista.iter().any(|a| a.as_str() == Some(audiencia)),
        _ => false,
    }
}

/// Modo desarrollo: solo con `ACCESS_MODO == "dev"` y una petición a `localhost`/`127.0.0.1`.
///
/// Defensa en profundidad: si la variable llegara a producción, en el dominio real no surte efecto.
pub fn modo_dev(access_modo: Option<&str>, host: &str) -> bool {
    access_modo == Some("dev") && matches!(host, "localhost" | "127.0.0.1")
}

/// Mínimo entre dos intentos de descarga de las claves, en milisegundos.
pub const INTERVALO_DESCARGA_MS: u64 = 60 * 1000;

/// `true` si ya pasaron 60 s desde el último intento de descarga (o nunca hubo uno).
pub fn puede_intentar_descarga(ultimo_intento_ms: Option<u64>, ahora_ms: u64) -> bool {
    // Un reloj que retrocede (`ahora < último`) cuenta como "recién": no se descarga.
    ultimo_intento_ms.is_none_or(|t| ahora_ms.saturating_sub(t) >= INTERVALO_DESCARGA_MS)
}

/// Cuánto tiempo, desde su descarga, se siguen aceptando las claves anteriores mientras
/// no se puedan descargar las nuevas. Pasado ese plazo se falla cerrado.
pub const MAXIMO_CLAVES_ANTERIORES_MS: u64 = 24 * 60 * 60 * 1000;

/// Si una petición que no encontró claves vigentes debe descargarlas. Sin otras de respaldo,
/// siempre: esperar los 60 s negaría a quien llega mientras otra petición aún las descarga (al
/// abrir la app salen dos a la vez) y su sesión parecería cerrada.
pub fn debe_descargar(hay_respaldo: bool, ultimo_intento_ms: Option<u64>, ahora_ms: u64) -> bool {
    !hay_respaldo || puede_intentar_descarga(ultimo_intento_ms, ahora_ms)
}

/// `true` si las claves descargadas en `descargadas_ms` aún pueden usarse de respaldo.
pub fn claves_anteriores_utilizables(descargadas_ms: u64, ahora_ms: u64) -> bool {
    // Un reloj que retrocede cuenta como "recién descargadas".
    ahora_ms.saturating_sub(descargadas_ms) < MAXIMO_CLAVES_ANTERIORES_MS
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use base64::Engine;
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use getrandom::SysRng;
    use rsa::PrivateKey;
    use rsa::traits::PublicKeyParts;
    use serde_json::{Value, json};
    use sha2::Sha256;
    use std::sync::OnceLock;

    const EMISOR: &str = "https://miequipo.cloudflareaccess.com";
    const AUDIENCIA: &str = "aud-de-prueba-123";
    const AHORA: u64 = 1_800_000_000;
    const KID: &str = "kid-actual";

    /// Generar claves de 2048 bits es lento: una sola vez por corrida.
    fn clave_privada() -> &'static PrivateKey {
        static CLAVE: OnceLock<PrivateKey> = OnceLock::new();
        CLAVE.get_or_init(|| PrivateKey::new(&mut SysRng, 2048).expect("clave de prueba"))
    }

    /// Otra clave, para firmar tokens que se hacen pasar por la conocida.
    fn otra_clave_privada() -> &'static PrivateKey {
        static CLAVE: OnceLock<PrivateKey> = OnceLock::new();
        CLAVE.get_or_init(|| PrivateKey::new(&mut SysRng, 2048).expect("clave de prueba"))
    }

    fn b64(bytes: &[u8]) -> String {
        URL_SAFE_NO_PAD.encode(bytes)
    }

    fn clave_publica(kid: &str, privada: &PrivateKey) -> ClaveAccess {
        ClaveAccess {
            kid: kid.to_string(),
            n: privada.n_bytes().to_vec(),
            e: privada.e_bytes().to_vec(),
        }
    }

    fn claves() -> Vec<ClaveAccess> {
        vec![clave_publica(KID, clave_privada())]
    }

    fn jwk(kid: &str, privada: &PrivateKey) -> Value {
        json!({
            "kid": kid, "kty": "RSA", "alg": "RS256", "use": "sig",
            "n": b64(&privada.n_bytes()), "e": b64(&privada.e_bytes()),
        })
    }

    fn cfg() -> ConfigAccess<'static> {
        ConfigAccess {
            emisor: EMISOR,
            audiencia: AUDIENCIA,
        }
    }

    fn encabezado() -> Value {
        json!({ "alg": "RS256", "kid": KID, "typ": "JWT" })
    }

    fn claims() -> Value {
        json!({
            "iss": EMISOR,
            "aud": [AUDIENCIA],
            "email": "Raul@Ejemplo.MX",
            "iat": AHORA - 10,
            "nbf": AHORA - 10,
            "exp": AHORA + 3600,
            "sub": "id-de-usuario",
            "type": "app",
        })
    }

    /// `encabezado.cuerpo.firma` firmado con `privada` (RS256).
    fn firmar(encabezado: &Value, cuerpo: &Value, privada: &PrivateKey) -> String {
        let entrada = format!(
            "{}.{}",
            b64(encabezado.to_string().as_bytes()),
            b64(cuerpo.to_string().as_bytes())
        );
        let firma = privada
            .pkcs1v15_sign::<Sha256>(entrada.as_bytes())
            .expect("firma de prueba");
        format!("{entrada}.{}", b64(&firma))
    }

    fn token(cuerpo: &Value) -> String {
        firmar(&encabezado(), cuerpo, clave_privada())
    }

    fn con(campo: &str, valor: Value) -> Value {
        let mut c = claims();
        c[campo] = valor;
        c
    }

    fn sin(campo: &str) -> Value {
        let mut c = claims();
        c.as_object_mut().expect("objeto").remove(campo);
        c
    }

    fn verifica(token: &str) -> Result<String, FalloAccess> {
        verificar(token, &claves(), &cfg(), AHORA)
    }

    /// Token con el encabezado dado y una firma cualquiera (no debe llegar a revisarse).
    fn con_encabezado(enc: Value) -> String {
        firmar(&enc, &claims(), clave_privada())
    }

    // --- Casos válidos ---

    #[test]
    fn token_valido_devuelve_el_correo_en_minusculas() {
        assert_eq!(
            verifica(&token(&claims())),
            Ok("raul@ejemplo.mx".to_string())
        );
    }

    #[test]
    fn aud_como_lista_que_contiene_la_audiencia() {
        let t = token(&con("aud", json!(["otra-app", AUDIENCIA])));
        assert_eq!(verifica(&t), Ok("raul@ejemplo.mx".to_string()));
    }

    #[test]
    fn aud_como_cadena_igual() {
        let t = token(&con("aud", json!(AUDIENCIA)));
        assert_eq!(verifica(&t), Ok("raul@ejemplo.mx".to_string()));
    }

    #[test]
    fn correo_con_espacios_y_mayusculas_se_normaliza() {
        let t = token(&con("email", json!("  Raul@Ejemplo.MX ")));
        assert_eq!(verifica(&t), Ok("raul@ejemplo.mx".to_string()));
    }

    #[test]
    fn exp_un_segundo_en_el_futuro_es_valido() {
        let t = token(&con("exp", json!(AHORA + 1)));
        assert_eq!(verifica(&t), Ok("raul@ejemplo.mx".to_string()));
    }

    #[test]
    fn se_elige_la_clave_por_kid_entre_varias() {
        let lista = vec![
            clave_publica("kid-anterior", otra_clave_privada()),
            clave_publica(KID, clave_privada()),
        ];
        let t = token(&claims());
        assert_eq!(
            verificar(&t, &lista, &cfg(), AHORA),
            Ok("raul@ejemplo.mx".to_string())
        );
    }

    // --- Malformado ---

    #[test]
    fn token_vacio_es_malformado() {
        assert_eq!(verifica(""), Err(FalloAccess::Malformado));
    }

    #[test]
    fn token_con_2_o_4_segmentos_es_malformado() {
        let t = token(&claims());
        let partes: Vec<&str> = t.split('.').collect();
        let dos = format!("{}.{}", partes[0], partes[1]);
        let cuatro = format!("{t}.{}", partes[2]);
        assert_eq!(verifica(&dos), Err(FalloAccess::Malformado));
        assert_eq!(verifica(&cuatro), Err(FalloAccess::Malformado));
    }

    #[test]
    fn token_de_mas_de_8192_bytes_es_malformado() {
        let largo = format!("{}{}", token(&claims()), "A".repeat(8192));
        assert_eq!(verifica(&largo), Err(FalloAccess::Malformado));
    }

    #[test]
    fn segmento_que_no_es_base64url_es_malformado() {
        let t = token(&claims());
        let partes: Vec<&str> = t.split('.').collect();
        // `+` y `/` son del alfabeto estándar; `=` es relleno: ninguno vale en base64url sin relleno.
        for malo in ["a+b", "a/b", "ab==", "a!b"] {
            let en_encabezado = format!("{malo}.{}.{}", partes[1], partes[2]);
            let en_firma = format!("{}.{}.{malo}", partes[0], partes[1]);
            assert_eq!(
                verifica(&en_encabezado),
                Err(FalloAccess::Malformado),
                "{malo}"
            );
            assert_eq!(verifica(&en_firma), Err(FalloAccess::Malformado), "{malo}");
        }
    }

    #[test]
    fn encabezado_que_no_es_json_es_malformado() {
        let t = token(&claims());
        let partes: Vec<&str> = t.split('.').collect();
        let malo = format!("{}.{}.{}", b64(b"no es json"), partes[1], partes[2]);
        assert_eq!(verifica(&malo), Err(FalloAccess::Malformado));
    }

    #[test]
    fn cuerpo_firmado_que_no_es_json_es_malformado() {
        let entrada = format!(
            "{}.{}",
            b64(encabezado().to_string().as_bytes()),
            b64(b"{roto")
        );
        let firma = clave_privada()
            .pkcs1v15_sign::<Sha256>(entrada.as_bytes())
            .expect("firma de prueba");
        let t = format!("{entrada}.{}", b64(&firma));
        assert_eq!(verifica(&t), Err(FalloAccess::Malformado));
    }

    // --- Algoritmo ---

    #[test]
    fn algoritmos_distintos_de_rs256_no_se_permiten() {
        for alg in ["none", "HS256", "RS384", "rs256", "Rs256", "PS256", ""] {
            let t = con_encabezado(json!({ "alg": alg, "kid": KID }));
            assert_eq!(
                verifica(&t),
                Err(FalloAccess::AlgoritmoNoPermitido),
                "{alg}"
            );
        }
    }

    #[test]
    fn alg_none_sin_firma_no_se_permite() {
        let t = format!(
            "{}.{}.",
            b64(json!({ "alg": "none", "kid": KID }).to_string().as_bytes()),
            b64(claims().to_string().as_bytes())
        );
        assert_eq!(verifica(&t), Err(FalloAccess::AlgoritmoNoPermitido));
    }

    #[test]
    fn sin_alg_o_alg_no_textual_no_se_permite() {
        assert_eq!(
            verifica(&con_encabezado(json!({ "kid": KID }))),
            Err(FalloAccess::AlgoritmoNoPermitido)
        );
        assert_eq!(
            verifica(&con_encabezado(json!({ "alg": ["RS256"], "kid": KID }))),
            Err(FalloAccess::AlgoritmoNoPermitido)
        );
    }

    // --- Kid ---

    #[test]
    fn kid_desconocido() {
        let t = con_encabezado(json!({ "alg": "RS256", "kid": "kid-inventado" }));
        assert_eq!(verifica(&t), Err(FalloAccess::KidDesconocido));
    }

    #[test]
    fn token_sin_kid_es_kid_desconocido() {
        let t = con_encabezado(json!({ "alg": "RS256" }));
        assert_eq!(verifica(&t), Err(FalloAccess::KidDesconocido));
    }

    #[test]
    fn sin_claves_es_kid_desconocido() {
        let t = token(&claims());
        assert_eq!(
            verificar(&t, &[], &cfg(), AHORA),
            Err(FalloAccess::KidDesconocido)
        );
    }

    // --- Firma ---

    #[test]
    fn cuerpo_alterado_despues_de_firmar_es_firma_invalida() {
        let t = token(&claims());
        let partes: Vec<&str> = t.split('.').collect();
        let alterado = con("email", json!("intruso@ejemplo.mx"));
        let falso = format!(
            "{}.{}.{}",
            partes[0],
            b64(alterado.to_string().as_bytes()),
            partes[2]
        );
        assert_eq!(verifica(&falso), Err(FalloAccess::FirmaInvalida));
    }

    #[test]
    fn firmado_con_otra_clave_y_kid_conocido_es_firma_invalida() {
        let t = firmar(&encabezado(), &claims(), otra_clave_privada());
        assert_eq!(verifica(&t), Err(FalloAccess::FirmaInvalida));
    }

    #[test]
    fn firma_vacia_o_cambiada_es_firma_invalida() {
        let t = token(&claims());
        let (entrada, firma) = t.rsplit_once('.').expect("tres segmentos");
        let vacia = format!("{entrada}.");
        assert_eq!(verifica(&vacia), Err(FalloAccess::FirmaInvalida));

        let mut bytes = URL_SAFE_NO_PAD.decode(firma).expect("base64url");
        bytes[10] ^= 0x01;
        let cambiada = format!("{entrada}.{}", b64(&bytes));
        assert_eq!(verifica(&cambiada), Err(FalloAccess::FirmaInvalida));
    }

    #[test]
    fn la_firma_se_revisa_antes_que_los_claims() {
        // Vencido, de otro emisor y sin correo, pero con firma ajena: manda la firma.
        let mut malo = con("exp", json!(AHORA - 1));
        malo["iss"] = json!("https://otro.cloudflareaccess.com");
        let t = firmar(&encabezado(), &malo, otra_clave_privada());
        assert_eq!(verifica(&t), Err(FalloAccess::FirmaInvalida));
    }

    // --- Claims ---

    #[test]
    fn emisor_distinto_es_emisor_incorrecto() {
        let t = token(&con("iss", json!("https://otro.cloudflareaccess.com")));
        assert_eq!(verifica(&t), Err(FalloAccess::EmisorIncorrecto));
    }

    #[test]
    fn emisor_con_barra_final_de_mas_es_emisor_incorrecto() {
        let t = token(&con("iss", json!(format!("{EMISOR}/"))));
        assert_eq!(verifica(&t), Err(FalloAccess::EmisorIncorrecto));
    }

    #[test]
    fn sin_emisor_es_emisor_incorrecto() {
        assert_eq!(
            verifica(&token(&sin("iss"))),
            Err(FalloAccess::EmisorIncorrecto)
        );
    }

    #[test]
    fn aud_lista_sin_la_audiencia_es_audiencia_incorrecta() {
        let t = token(&con("aud", json!(["otra-app", "tercera"])));
        assert_eq!(verifica(&t), Err(FalloAccess::AudienciaIncorrecta));
    }

    #[test]
    fn aud_cadena_distinta_o_ausente_es_audiencia_incorrecta() {
        let t = token(&con("aud", json!("otra-app")));
        assert_eq!(verifica(&t), Err(FalloAccess::AudienciaIncorrecta));
        assert_eq!(
            verifica(&token(&sin("aud"))),
            Err(FalloAccess::AudienciaIncorrecta)
        );
    }

    #[test]
    fn exp_un_segundo_en_el_pasado_es_expirado() {
        let t = token(&con("exp", json!(AHORA - 1)));
        assert_eq!(verifica(&t), Err(FalloAccess::Expirado));
    }

    #[test]
    fn exp_igual_al_instante_actual_es_expirado() {
        let t = token(&con("exp", json!(AHORA)));
        assert_eq!(verifica(&t), Err(FalloAccess::Expirado));
    }

    #[test]
    fn sin_exp_o_exp_no_numerico_es_expirado() {
        assert_eq!(verifica(&token(&sin("exp"))), Err(FalloAccess::Expirado));
        let t = token(&con("exp", json!("1900000000")));
        assert_eq!(verifica(&t), Err(FalloAccess::Expirado));
    }

    #[test]
    fn nbf_en_el_futuro_es_expirado() {
        let t = token(&con("nbf", json!(AHORA + 1)));
        assert_eq!(verifica(&t), Err(FalloAccess::Expirado));
        // nbf igual al instante actual ya es vigente.
        let t = token(&con("nbf", json!(AHORA)));
        assert_eq!(verifica(&t), Ok("raul@ejemplo.mx".to_string()));
    }

    #[test]
    fn sin_correo_es_sin_correo() {
        assert_eq!(verifica(&token(&sin("email"))), Err(FalloAccess::SinCorreo));
    }

    #[test]
    fn correo_vacio_o_solo_espacios_es_sin_correo() {
        for vacio in ["", "   "] {
            let t = token(&con("email", json!(vacio)));
            assert_eq!(verifica(&t), Err(FalloAccess::SinCorreo), "{vacio:?}");
        }
    }

    // --- Conversión a ErrorApi ---

    #[test]
    fn todo_fallo_es_no_autenticado() {
        let fallos = [
            FalloAccess::Malformado,
            FalloAccess::AlgoritmoNoPermitido,
            FalloAccess::KidDesconocido,
            FalloAccess::FirmaInvalida,
            FalloAccess::EmisorIncorrecto,
            FalloAccess::AudienciaIncorrecta,
            FalloAccess::Expirado,
            FalloAccess::SinCorreo,
        ];
        for fallo in fallos {
            assert_eq!(ErrorApi::from(fallo), ErrorApi::NoAutenticado, "{fallo:?}");
        }
    }

    // --- claves_desde_json ---

    #[test]
    fn claves_desde_json_con_dos_claves_devuelve_dos() {
        let cuerpo = json!({
            "keys": [jwk("kid-actual", clave_privada()), jwk("kid-anterior", otra_clave_privada())],
            "public_cert": { "kid": "kid-actual", "cert": "-----BEGIN CERTIFICATE-----..." },
            "public_certs": [],
        });
        let claves = claves_desde_json(&cuerpo.to_string()).expect("claves");
        assert_eq!(
            claves,
            vec![
                clave_publica("kid-actual", clave_privada()),
                clave_publica("kid-anterior", otra_clave_privada()),
            ]
        );
    }

    #[test]
    fn claves_leidas_del_json_verifican_un_token() {
        let cuerpo = json!({ "keys": [jwk(KID, clave_privada())] }).to_string();
        let claves = claves_desde_json(&cuerpo).expect("claves");
        let t = token(&claims());
        assert_eq!(
            verificar(&t, &claves, &cfg(), AHORA),
            Ok("raul@ejemplo.mx".to_string())
        );
    }

    #[test]
    fn claves_desde_json_ignora_ec_y_rsa_de_1024_bits() {
        // Módulo impar de exactamente 1024 bits.
        let n_1024 = vec![0xC5; 128];
        let cuerpo = json!({ "keys": [
            { "kid": "kid-ec", "kty": "EC", "crv": "P-256", "x": "AAAA", "y": "AAAA" },
            { "kid": "kid-corta", "kty": "RSA", "n": b64(&n_1024), "e": "AQAB" },
            jwk(KID, clave_privada()),
        ]});
        let claves = claves_desde_json(&cuerpo.to_string()).expect("claves");
        assert_eq!(claves, vec![clave_publica(KID, clave_privada())]);
    }

    #[test]
    fn claves_desde_json_ignora_entradas_incompletas() {
        let completa = jwk(KID, clave_privada());
        let mut sin_kid = completa.clone();
        sin_kid.as_object_mut().expect("objeto").remove("kid");
        let mut sin_n = completa.clone();
        sin_n.as_object_mut().expect("objeto").remove("n");
        let mut sin_e = completa.clone();
        sin_e.as_object_mut().expect("objeto").remove("e");
        let mut n_no_base64 = completa.clone();
        n_no_base64["n"] = json!("no+es/base64url==");
        let cuerpo = json!({ "keys": [sin_kid, sin_n, sin_e, n_no_base64, "texto", 7] });
        assert_eq!(claves_desde_json(&cuerpo.to_string()), Ok(vec![]));
    }

    #[test]
    fn claves_desde_json_con_lista_vacia_da_lista_vacia() {
        assert_eq!(claves_desde_json(r#"{"keys":[]}"#), Ok(vec![]));
    }

    #[test]
    fn claves_desde_json_sin_keys_o_no_json_es_error_interno() {
        for cuerpo in [
            r#"{"public_certs":[]}"#,
            r#"{"keys":"x"}"#,
            "no es json",
            "",
        ] {
            assert!(
                matches!(claves_desde_json(cuerpo), Err(ErrorApi::Interno(_))),
                "{cuerpo:?}"
            );
        }
    }

    // --- modo_dev ---

    #[test]
    fn modo_dev_solo_con_dev_y_host_local() {
        assert!(modo_dev(Some("dev"), "localhost"));
        assert!(modo_dev(Some("dev"), "127.0.0.1"));
    }

    #[test]
    fn modo_dev_se_niega_en_cualquier_otro_caso() {
        let casos = [
            (Some("dev"), "app.ejemplo.mx"),
            (Some("DEV"), "localhost"),
            (None, "localhost"),
            (Some("dev"), "localhost.evil.mx"),
            (Some("dev"), ""),
        ];
        for (modo, host) in casos {
            assert!(!modo_dev(modo, host), "{modo:?} {host:?}");
        }
    }

    // --- puede_intentar_descarga ---

    #[test]
    fn descarga_permitida_sin_intento_previo_o_tras_60_s() {
        assert!(puede_intentar_descarga(None, 1_000));
        assert!(puede_intentar_descarga(Some(1_000), 61_000));
        assert!(puede_intentar_descarga(Some(1_000), 100_000));
    }

    #[test]
    fn descarga_negada_antes_de_60_s() {
        assert!(!puede_intentar_descarga(Some(1_000), 1_000));
        assert!(!puede_intentar_descarga(Some(1_000), 60_999));
        // Un reloj que retrocede no habilita descargas seguidas.
        assert!(!puede_intentar_descarga(Some(5_000), 1_000));
    }

    // --- debe_descargar ---

    #[test]
    fn sin_respaldo_descarga_aunque_otra_peticion_acabe_de_empezar() {
        assert!(debe_descargar(false, None, 1_000));
        assert!(debe_descargar(false, Some(1_000), 1_000));
        assert!(debe_descargar(false, Some(1_000), 1_017));
    }

    #[test]
    fn con_respaldo_descarga_una_vez_cada_60_s() {
        assert!(debe_descargar(true, None, 1_000));
        assert!(!debe_descargar(true, Some(1_000), 60_999));
        assert!(debe_descargar(true, Some(1_000), 61_000));
    }

    // --- claves_anteriores_utilizables ---

    const HORA_MS: u64 = 60 * 60 * 1000;

    #[test]
    fn claves_anteriores_valen_hasta_24_h_despues_de_descargadas() {
        assert!(claves_anteriores_utilizables(1_000, 1_000));
        assert!(claves_anteriores_utilizables(1_000, 1_000 + 24 * HORA_MS - 1));
        // Un reloj que retrocede no las invalida.
        assert!(claves_anteriores_utilizables(5_000, 1_000));
    }

    #[test]
    fn claves_anteriores_se_rechazan_pasadas_24_h() {
        assert!(!claves_anteriores_utilizables(1_000, 1_000 + 24 * HORA_MS));
        assert!(!claves_anteriores_utilizables(1_000, 1_000 + 48 * HORA_MS));
    }
}
