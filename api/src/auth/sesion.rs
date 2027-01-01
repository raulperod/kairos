//! Sesión propia: cookie, vigencia, origen de la petición, modo restringido y la decisión
//! de un intento de inicio de sesión a partir de datos ya leídos.
//!
//! Funciones puras: el instante, los bytes aleatorios y la verificación de la contraseña
//! los entrega quien llama.

use crate::auth::{contrasena, recuperacion};
use crate::permisos::Rol;
use crate::reloj::{instante_iso, ms_desde_iso};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use data_encoding::HEXLOWER;
use sha2::{Digest, Sha256};

/// Horas sin uso tras las que la sesión vence.
pub const INACTIVIDAD_HORAS: i64 = 8;
/// Días tras los que la sesión vence aunque se use.
pub const MAXIMO_DIAS: i64 = 7;
/// Nombre de la cookie de sesión. El prefijo `__Host-` obliga al navegador a aceptarla solo con
/// `Secure`, `Path=/` y sin `Domain`: un subdominio no puede escribirla ni pisarla.
pub const NOMBRE_COOKIE: &str = "__Host-sesion";
/// Bytes aleatorios del valor de la cookie.
pub const BYTES_VALOR: usize = 32;
/// `ultimo_uso_en` solo se reescribe si pasó más que esto desde el valor guardado.
pub const INTERVALO_USO_MS: i64 = 60 * 1000;

/// Hash Argon2id (parámetros de producción) de un texto aleatorio que nadie conoce. Se
/// verifica contra él cuando la cuenta no existe, para que el tiempo de respuesta no lo delate.
pub const HASH_SENUELO: &str = "$argon2id$v=19$m=19456,t=2,p=1$hDu01PO8pLUyhCuOEG6OCg$yLd1d4qNPtfWnFZrT5JGO2NJExs6QSaIokmNUnVCRro";

const HORA_MS: i64 = 60 * 60 * 1000;
const DIA_MS: i64 = 24 * HORA_MS;
/// Atributos comunes de la cookie (sin `Max-Age`).
const ATRIBUTOS: &str = "HttpOnly; Secure; SameSite=Strict; Path=/";
/// Rutas que se permiten en modo restringido (método, ruta exacta).
const RUTAS_RESTRINGIDO: [(&str, &str); 5] = [
    ("GET", "/api/yo"),
    ("POST", "/api/yo/contrasena"),
    ("POST", "/api/yo/totp"),
    ("DELETE", "/api/sesion"),
    ("DELETE", "/api/sesiones"),
];

/// Valor de la cookie: los bytes en base64url sin relleno (43 caracteres).
pub fn valor_nuevo(aleatorio: &[u8; BYTES_VALOR]) -> String {
    URL_SAFE_NO_PAD.encode(aleatorio)
}

/// `sesiones.id`: SHA-256 en hexadecimal del texto de la cookie. El valor en claro no se guarda.
pub fn id_desde_cookie(valor: &str) -> String {
    HEXLOWER.encode(&Sha256::digest(valor.as_bytes()))
}

/// `expira_en` de una sesión creada en `creada_ms`: siete días después.
pub fn expira_en(creada_ms: i64) -> String {
    instante_iso(creada_ms.saturating_add(MAXIMO_DIAS * DIA_MS))
}

/// `true` si aún no llega `expira_en` y, salvo en una sesión confiable, no pasaron más de 8 h
/// desde el último uso. Un instante mal formado da `false` (falla cerrado).
pub fn vigente(ultimo_uso_en: &str, expira_en: &str, confiable: bool, ahora_ms: i64) -> bool {
    let (Some(uso), Some(expira)) = (ms_desde_iso(ultimo_uso_en), ms_desde_iso(expira_en)) else {
        return false;
    };
    (confiable || ahora_ms.saturating_sub(uso) <= INACTIVIDAD_HORAS * HORA_MS) && ahora_ms < expira
}

/// `true` si conviene reescribir `ultimo_uso_en` (pasó más de un minuto).
pub fn debe_registrar_uso(ultimo_uso_en: &str, ahora_ms: i64) -> bool {
    ms_desde_iso(ultimo_uso_en).is_none_or(|uso| ahora_ms.saturating_sub(uso) > INTERVALO_USO_MS)
}

/// Encabezado `Set-Cookie` de una sesión nueva.
pub fn cookie(valor: &str) -> String {
    format!(
        "{NOMBRE_COOKIE}={valor}; {ATRIBUTOS}; Max-Age={}",
        MAXIMO_DIAS * DIA_MS / 1000
    )
}

/// Encabezado `Set-Cookie` que borra la cookie de sesión.
pub fn cookie_borrar() -> String {
    format!("{NOMBRE_COOKIE}=; {ATRIBUTOS}; Max-Age=0")
}

/// Valor de la cookie `__Host-sesion` dentro de un encabezado `Cookie`; `None` si falta o está vacío.
pub fn valor_de_cookie(encabezado_cookie: Option<&str>) -> Option<&str> {
    encabezado_cookie?
        .split(';')
        .filter_map(|par| par.split_once('='))
        .find(|(nombre, _)| nombre.trim() == NOMBRE_COOKIE)
        .map(|(_, valor)| valor.trim())
        .filter(|valor| !valor.is_empty())
}

/// `GET`, `HEAD` y `OPTIONS` siempre pasan; los demás exigen `Origin` con el mismo esquema,
/// host y puerto que la URL de la petición.
pub fn origen_valido(metodo: &str, origen: Option<&str>, url_peticion: &str) -> bool {
    if matches!(metodo, "GET" | "HEAD" | "OPTIONS") {
        return true;
    }
    let Some(origen) = origen else {
        return false;
    };
    // El encabezado `Origin` es solo `esquema://host[:puerto]`: sin ruta, consulta ni fragmento.
    let Some((_, autoridad)) = origen.split_once("://") else {
        return false;
    };
    if autoridad.contains(['/', '?', '#']) {
        return false;
    }
    match (origen_de(origen), origen_de(url_peticion)) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// (esquema, host, puerto) de una URL `http`/`https`; `None` si no se puede leer con certeza.
fn origen_de(url: &str) -> Option<(String, String, u16)> {
    let (esquema, resto) = url.split_once("://")?;
    let esquema = esquema.to_ascii_lowercase();
    let defecto = match esquema.as_str() {
        "http" => 80,
        "https" => 443,
        _ => return None,
    };
    let autoridad = resto.split(['/', '?', '#']).next()?;
    if autoridad.contains(['@', '\\']) {
        return None;
    }
    // Con IPv6 entre corchetes, el puerto va después del `]`.
    let (host, puerto) = if autoridad.starts_with('[') {
        let fin = autoridad.find(']')?;
        let (host, tras) = autoridad.split_at(fin + 1);
        let puerto = if tras.is_empty() {
            None
        } else {
            Some(tras.strip_prefix(':')?)
        };
        (host, puerto)
    } else {
        match autoridad.split_once(':') {
            Some((host, puerto)) => (host, Some(puerto)),
            None => (autoridad, None),
        }
    };
    let puerto = match puerto {
        None => defecto,
        Some(texto) if !texto.is_empty() && texto.bytes().all(|b| b.is_ascii_digit()) => {
            texto.parse().ok()?
        }
        Some(_) => return None,
    };
    if host.is_empty() || host == "[]" {
        return None;
    }
    Some((esquema, host.to_ascii_lowercase(), puerto))
}

/// `true` si `rol` está en `TOTP_OBLIGATORIO_ROLES` (separada por comas; vacía = nadie).
pub fn totp_requerido(rol: Rol, roles_obligatorios: &str) -> bool {
    roles_obligatorios
        .split(',')
        .any(|r| r.trim().eq_ignore_ascii_case(rol.como_texto()))
}

/// Modo restringido: debe cambiar la contraseña, o su rol exige TOTP y no lo tiene activo.
pub fn restringido(debe_cambiar_contrasena: bool, totp_requerido: bool, totp_activo: bool) -> bool {
    debe_cambiar_contrasena || (totp_requerido && !totp_activo)
}

/// Rutas que se permiten en modo restringido.
pub fn permitida_en_restringido(metodo: &str, ruta: &str) -> bool {
    RUTAS_RESTRINGIDO.contains(&(metodo, ruta))
}

/// `true` si la contraseña recibida puede llegar a Argon2 (como mucho
/// `contrasena::LONGITUD_MAXIMA` caracteres). Una más larga se trata como incorrecta.
pub fn contrasena_admisible(contrasena: &str) -> bool {
    contrasena.chars().count() <= contrasena::LONGITUD_MAXIMA
}

/// Cuenta inexistente o desactivada: verifica contra [`HASH_SENUELO`] (si la contraseña es
/// admisible) para que el tiempo de respuesta sea el de una cuenta real. Nada se reserva.
pub fn verificar_senuelo(contrasena: &str, verificar: impl FnOnce(&str, &str) -> bool) {
    if contrasena_admisible(contrasena) {
        // Mismo costo que con una cuenta real; el resultado no importa.
        let _ = verificar(contrasena, HASH_SENUELO);
    }
}

/// Resultado de comprobar una contraseña o un código cuyo intento ya se intentó reservar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Comprobacion {
    /// No se pudo reservar el intento: la cuenta está bloqueada (423); no se comprobó nada.
    Bloqueada,
    /// El intento ya quedó contado al reservarlo.
    Incorrecta,
    Correcta,
}

/// Sin reserva no llama a `correcta` (bloqueada); con reserva, la llama.
pub fn comprobar(reservado: bool, correcta: impl FnOnce() -> bool) -> Comprobacion {
    if !reservado {
        Comprobacion::Bloqueada
    } else if correcta() {
        Comprobacion::Correcta
    } else {
        Comprobacion::Incorrecta
    }
}

/// Segundo factor que hay que comprobar contra la base o el secreto.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SegundoFactor<'c> {
    Recuperacion(&'c str),
    Totp(&'c str),
}

/// El segundo factor que se escribió en el campo del código; `None` si está en blanco.
pub fn factor_de(codigo: &str) -> Option<SegundoFactor<'_>> {
    match codigo.trim() {
        "" => None,
        c if recuperacion::parece_codigo(c) => Some(SegundoFactor::Recuperacion(c)),
        c => Some(SegundoFactor::Totp(c)),
    }
}

/// Qué hacer con un intento de inicio de sesión de una cuenta activa.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Intento<'c> {
    /// No se pudo reservar el intento: 423, sin verificar la contraseña.
    Bloqueada,
    /// Contraseña incorrecta (o demasiado larga): 401; el intento ya quedó contado.
    Fallo,
    /// TOTP activo y no llegó código: 422 en `codigo`. Como la contraseña era correcta, el
    /// intento reservado se devuelve (`datos::usuarios::devolver_intento`); el contador no se
    /// reinicia: eso solo ocurre al completar el inicio de sesión.
    FaltaCodigo,
    /// Contraseña correcta; falta comprobar el segundo factor.
    Codigo(SegundoFactor<'c>),
    Exito,
}

/// Decide un intento ya reservado (o no) hasta donde no hace falta la base.
/// `verificar(contrasena, hash)` es `contrasena::verificar`; se llama a lo sumo una vez.
pub fn intentar<'c>(
    reservado: bool,
    hash_contrasena: &str,
    totp_activo: bool,
    contrasena: &str,
    codigo: Option<&'c str>,
    verificar: impl FnOnce(&str, &str) -> bool,
) -> Intento<'c> {
    let correcta = || contrasena_admisible(contrasena) && verificar(contrasena, hash_contrasena);
    match comprobar(reservado, correcta) {
        Comprobacion::Bloqueada => Intento::Bloqueada,
        Comprobacion::Incorrecta => Intento::Fallo,
        Comprobacion::Correcta if !totp_activo => Intento::Exito,
        Comprobacion::Correcta => match codigo.and_then(factor_de) {
            None => Intento::FaltaCodigo,
            Some(factor) => Intento::Codigo(factor),
        },
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::reloj::instante_iso;
    use std::cell::{Cell, RefCell};

    /// 2026-11-11T02:00:00Z
    const T: i64 = 1_794_362_400_000;
    const SEG: i64 = 1_000;
    const MIN: i64 = 60 * SEG;
    const HORA: i64 = 60 * MIN;
    const DIA: i64 = 24 * HORA;

    // --- valor, id y cookie ---

    #[test]
    fn valor_nuevo_es_base64url_sin_relleno() {
        assert_eq!(valor_nuevo(&[0; 32]), "A".repeat(43));
        assert_eq!(valor_nuevo(&[0xFF; 32]), format!("{}8", "_".repeat(42)));
        let mut bytes = [0u8; 32];
        bytes[0] = 0xFB; // 111110 11 → '-' en base64url
        assert!(valor_nuevo(&bytes).starts_with('-'));
    }

    #[test]
    fn id_es_sha256_hex_del_texto() {
        assert_eq!(
            id_desde_cookie("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_ne!(id_desde_cookie("abc"), id_desde_cookie("abd"));
    }

    #[test]
    fn cookie_tiene_los_atributos_de_seguridad() {
        let c = cookie("abc");
        assert!(c.contains("HttpOnly"), "{c}");
        assert!(c.contains("Secure"), "{c}");
        assert!(c.contains("SameSite=Strict"), "{c}");
        assert_eq!(
            c,
            "__Host-sesion=abc; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800"
        );
    }

    #[test]
    fn cookie_borrar_vacia_y_max_age_cero() {
        assert_eq!(
            cookie_borrar(),
            "__Host-sesion=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0"
        );
    }

    #[test]
    fn valor_de_cookie_entre_varias() {
        assert_eq!(valor_de_cookie(Some("__Host-sesion=abc")), Some("abc"));
        assert_eq!(
            valor_de_cookie(Some("a=1; __Host-sesion=abc; b=2")),
            Some("abc")
        );
        assert_eq!(
            valor_de_cookie(Some("otrasesion=x; __Host-sesion=abc")),
            Some("abc")
        );
        assert_eq!(
            valor_de_cookie(Some("__Host-sesionx=1;__Host-sesion=abc")),
            Some("abc")
        );
        assert_eq!(
            valor_de_cookie(Some("  __Host-sesion = abc ;")),
            Some("abc")
        );
    }

    #[test]
    fn valor_de_cookie_ausente_o_vacio() {
        for encabezado in [
            None,
            Some(""),
            Some("otrasesion=x"),
            Some("__Host-sesionx=1"),
            Some("__Host-sesion="),
            Some("__Host-sesion"),
            Some("a=1; b=2"),
            // La cookie de antes del prefijo `__Host-` ya no vale: hay que iniciar sesión otra vez.
            Some("sesion=abc"),
        ] {
            assert_eq!(valor_de_cookie(encabezado), None, "{encabezado:?}");
        }
    }

    // --- vigencia ---

    #[test]
    fn expira_a_los_siete_dias() {
        assert_eq!(expira_en(T), "2026-11-18T02:00:00Z");
    }

    #[test]
    fn vigente_hasta_ocho_horas_sin_uso() {
        let (uso, expira) = (instante_iso(T), expira_en(T));
        assert!(vigente(&uso, &expira, false, T));
        assert!(vigente(&uso, &expira, false, T + 7 * HORA + 59 * MIN));
        assert!(vigente(&uso, &expira, false, T + 8 * HORA));
        assert!(!vigente(&uso, &expira, false, T + 8 * HORA + SEG));
    }

    #[test]
    fn vencida_pasado_expira_aunque_haya_uso_reciente() {
        let expira = expira_en(T);
        let uso = instante_iso(T + 7 * DIA - HORA);
        assert!(vigente(&uso, &expira, false, T + 7 * DIA - SEG));
        assert!(!vigente(&uso, &expira, false, T + 7 * DIA));
        assert!(!vigente(&uso, &expira, false, T + 7 * DIA + MIN));
    }

    #[test]
    fn confiable_no_vence_por_inactividad() {
        let (uso, expira) = (instante_iso(T), expira_en(T));
        assert!(vigente(&uso, &expira, true, T + 3 * DIA));
        assert!(!vigente(&uso, &expira, false, T + 3 * DIA));
    }

    #[test]
    fn confiable_vence_a_los_siete_dias() {
        let (uso, expira) = (instante_iso(T), expira_en(T));
        assert!(!vigente(&uso, &expira, true, T + 7 * DIA));
        assert!(vigente(&uso, &expira, true, T + 7 * DIA - 1));
    }

    #[test]
    fn vigencia_con_instantes_mal_formados_es_false() {
        let (uso, expira) = (instante_iso(T), expira_en(T));
        assert!(!vigente("", &expira, false, T));
        assert!(!vigente(&uso, "2026-11-18", false, T));
        assert!(!vigente("basura", "basura", false, T));
    }

    #[test]
    fn uso_se_registra_solo_pasado_un_minuto() {
        let uso = instante_iso(T);
        assert!(!debe_registrar_uso(&uso, T));
        assert!(!debe_registrar_uso(&uso, T + MIN));
        assert!(debe_registrar_uso(&uso, T + MIN + 1));
        assert!(!debe_registrar_uso(&uso, T - HORA));
        assert!(debe_registrar_uso("basura", T));
    }

    // --- origen ---

    #[test]
    fn origen_de_los_casos_del_brief() {
        let url = "https://app.mx/api/x";
        assert!(!origen_valido("POST", Some("https://otro.mx"), url));
        assert!(origen_valido("POST", Some("https://app.mx"), url));
        assert!(!origen_valido("POST", None, url));
        assert!(origen_valido("GET", None, url));
    }

    #[test]
    fn metodos_seguros_no_exigen_origen() {
        for metodo in ["GET", "HEAD", "OPTIONS"] {
            assert!(origen_valido(metodo, None, "https://app.mx/api/x"));
            assert!(origen_valido(
                metodo,
                Some("https://otro.mx"),
                "https://app.mx/"
            ));
        }
    }

    #[test]
    fn metodos_que_modifican_exigen_mismo_origen() {
        let url = "http://127.0.0.1:8799/api/sesion";
        for metodo in ["POST", "PUT", "PATCH", "DELETE", "get", "FOO", ""] {
            assert!(!origen_valido(metodo, None, url), "{metodo}");
            assert!(!origen_valido(metodo, Some("null"), url), "{metodo}");
        }
        assert!(origen_valido("DELETE", Some("http://127.0.0.1:8799"), url));
        assert!(origen_valido("PUT", Some("HTTP://127.0.0.1:8799"), url));
    }

    #[test]
    fn origen_compara_esquema_host_y_puerto() {
        let url = "https://app.mx/api/x";
        for origen in [
            "https://app.mx.evil.com",
            "https://evil.app.mx",
            "https://app.mxx",
            "http://app.mx",
            "https://app.mx:8443",
            "https://app.mx/",
            "https://app.mx/api",
            "https://usuario@app.mx",
            "app.mx",
            "",
            "https://",
            "ftp://app.mx",
            "https://app.mx:abc",
        ] {
            assert!(!origen_valido("POST", Some(origen), url), "{origen:?}");
        }
        assert!(origen_valido("POST", Some("https://app.mx:443"), url));
        assert!(origen_valido("POST", Some("https://APP.mx"), url));
        assert!(origen_valido(
            "POST",
            Some("https://app.mx:8443"),
            "https://app.mx:8443/x"
        ));
        assert!(origen_valido(
            "POST",
            Some("http://[::1]:8799"),
            "http://[::1]:8799/api/x"
        ));
        assert!(!origen_valido(
            "POST",
            Some("http://[::1]:8798"),
            "http://[::1]:8799/api/x"
        ));
    }

    #[test]
    fn url_de_peticion_mal_formada_niega() {
        assert!(!origen_valido("POST", Some("https://app.mx"), "no es url"));
        assert!(!origen_valido("POST", Some("https://app.mx"), ""));
    }

    // --- modo restringido ---

    #[test]
    fn totp_requerido_por_lista_de_roles() {
        assert!(totp_requerido(Rol::Admin, "admin"));
        assert!(totp_requerido(Rol::Jefe, "admin, jefe"));
        assert!(totp_requerido(Rol::Jefe, " admin ,jefe "));
        assert!(!totp_requerido(Rol::Miembro, "admin, jefe"));
        assert!(!totp_requerido(Rol::Admin, ""));
        assert!(!totp_requerido(Rol::Admin, " , "));
        assert!(!totp_requerido(Rol::Admin, "administrador"));
    }

    #[test]
    fn restringido_por_contrasena_o_totp_pendiente() {
        assert!(restringido(true, false, false));
        assert!(restringido(true, true, true));
        assert!(restringido(false, true, false));
        assert!(!restringido(false, true, true));
        assert!(!restringido(false, false, false));
    }

    #[test]
    fn rutas_permitidas_en_modo_restringido() {
        assert!(permitida_en_restringido("GET", "/api/yo"));
        assert!(permitida_en_restringido("POST", "/api/yo/contrasena"));
        assert!(permitida_en_restringido("POST", "/api/yo/totp"));
        assert!(permitida_en_restringido("DELETE", "/api/sesion"));
        assert!(permitida_en_restringido("DELETE", "/api/sesiones"));
        for (metodo, ruta) in [
            ("GET", "/api/hoy"),
            ("DELETE", "/api/yo/totp"),
            ("POST", "/api/yo"),
            ("GET", "/api/yo/"),
            ("GET", "/api/yo/avisos"),
            ("PUT", "/api/yo/contrasena"),
            ("GET", "/api/sesion"),
            ("GET", "/api/sesiones"),
            ("get", "/api/yo"),
        ] {
            assert!(!permitida_en_restringido(metodo, ruta), "{metodo} {ruta}");
        }
    }

    // --- reserva, comprobar e intentar ---

    /// Verificador falso: correcto solo para ("buena", "hash-real"); cuenta las llamadas.
    fn verificador(llamadas: &Cell<u32>) -> impl FnOnce(&str, &str) -> bool + '_ {
        move |c, h| {
            llamadas.set(llamadas.get() + 1);
            c == "buena" && h == "hash-real"
        }
    }

    fn intentar_con<'c>(
        reservado: bool,
        totp: bool,
        contrasena: &str,
        codigo: Option<&'c str>,
        llamadas: &Cell<u32>,
    ) -> Intento<'c> {
        intentar(
            reservado,
            "hash-real",
            totp,
            contrasena,
            codigo,
            verificador(llamadas),
        )
    }

    #[test]
    fn contrasena_admisible_hasta_256_caracteres() {
        assert!(contrasena_admisible(""));
        assert!(contrasena_admisible(&"ñ".repeat(256)));
        assert!(!contrasena_admisible(&"a".repeat(257)));
    }

    #[test]
    fn senuelo_verifica_contra_el_hash_senuelo() {
        let vistos = RefCell::new(Vec::new());
        verificar_senuelo("buena", |c, h| {
            vistos.borrow_mut().push((c.to_string(), h.to_string()));
            true
        });
        assert_eq!(
            *vistos.borrow(),
            vec![("buena".to_string(), HASH_SENUELO.to_string())]
        );
    }

    #[test]
    fn senuelo_no_llega_a_argon2_con_contrasena_enorme() {
        let llamadas = Cell::new(0);
        verificar_senuelo(&"a".repeat(257), verificador(&llamadas));
        assert_eq!(llamadas.get(), 0);
    }

    #[test]
    fn comprobar_sin_reserva_no_verifica() {
        let llamado = Cell::new(false);
        let r = comprobar(false, || {
            llamado.set(true);
            true
        });
        assert_eq!(r, Comprobacion::Bloqueada);
        assert!(!llamado.get());
    }

    #[test]
    fn comprobar_con_reserva() {
        assert_eq!(comprobar(true, || true), Comprobacion::Correcta);
        assert_eq!(comprobar(true, || false), Comprobacion::Incorrecta);
    }

    #[test]
    fn sin_reserva_es_bloqueada_y_no_verifica() {
        let llamadas = Cell::new(0);
        assert_eq!(
            intentar_con(false, false, "buena", None, &llamadas),
            Intento::Bloqueada
        );
        assert_eq!(llamadas.get(), 0);
    }

    #[test]
    fn contrasena_mala_es_fallo() {
        let llamadas = Cell::new(0);
        assert_eq!(
            intentar_con(true, true, "mala", Some("123456"), &llamadas),
            Intento::Fallo
        );
        assert_eq!(llamadas.get(), 1);
    }

    #[test]
    fn contrasena_enorme_es_fallo_sin_argon2() {
        let llamadas = Cell::new(0);
        let enorme = format!("buena{}", "a".repeat(300));
        assert_eq!(
            intentar_con(true, false, &enorme, None, &llamadas),
            Intento::Fallo
        );
        assert_eq!(llamadas.get(), 0);
    }

    #[test]
    fn sin_totp_la_contrasena_basta() {
        let llamadas = Cell::new(0);
        assert_eq!(
            intentar_con(true, false, "buena", Some("123456"), &llamadas),
            Intento::Exito
        );
        assert_eq!(llamadas.get(), 1);
    }

    #[test]
    fn totp_activo_sin_codigo_lo_pide() {
        for codigo in [None, Some(""), Some("   ")] {
            let llamadas = Cell::new(0);
            assert_eq!(
                intentar_con(true, true, "buena", codigo, &llamadas),
                Intento::FaltaCodigo,
                "{codigo:?}"
            );
        }
    }

    #[test]
    fn totp_activo_distingue_recuperacion_de_totp() {
        let llamadas = Cell::new(0);
        assert_eq!(
            intentar_con(true, true, "buena", Some(" 123456 "), &llamadas),
            Intento::Codigo(SegundoFactor::Totp("123456"))
        );
        assert_eq!(
            intentar_con(true, true, "buena", Some("abcde-fghij"), &llamadas),
            Intento::Codigo(SegundoFactor::Recuperacion("abcde-fghij"))
        );
    }

    #[test]
    fn el_senuelo_es_un_hash_valido_de_produccion() {
        assert!(HASH_SENUELO.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"));
        // No corresponde a textos obvios.
        assert!(!contrasena::verificar("", HASH_SENUELO));
        assert!(!contrasena::verificar(
            "contraseña de prueba 2026",
            HASH_SENUELO
        ));
    }
}
