//! Qué `endpoint` de Web Push se acepta: solo los servicios de push conocidos. Nunca se hace un
//! POST a una dirección que elige un cliente.

use std::net::Ipv4Addr;
use url::{Host, Url};

/// Hosts de los servicios de push permitidos; también valen sus subdominios.
pub const HOSTS_PERMITIDOS: [&str; 5] = [
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    "notify.windows.com",
    "web.push.apple.com",
    "push.apple.com",
];

/// Largo máximo de un `endpoint`, en bytes.
pub const LARGO_MAXIMO: usize = 2048;

/// `true` si `endpoint` es `https:` a uno de [`HOSTS_PERMITIDOS`] (o un subdominio suyo), sin
/// usuario ni contraseña, sin puerto explícito (los servicios reales usan el 443 implícito; un
/// `:443` escrito es el mismo y la URL lo quita) y de [`LARGO_MAXIMO`] bytes como mucho. Con
/// `modo_dev` también vale `http://127.0.0.1:<puerto>` (no 0), para las pruebas.
pub fn endpoint_permitido(endpoint: &str, modo_dev: bool) -> bool {
    // Antes de analizar: el analizador WHATWG quita espacios, tabuladores y saltos de línea y
    // toma `\` como `/`; aquí no se corrige nada, se rechaza.
    if endpoint.len() > LARGO_MAXIMO
        || !endpoint.bytes().all(|b| b.is_ascii_graphic() && b != b'\\')
    {
        return false;
    }
    let Ok(url) = Url::parse(endpoint) else {
        return false;
    };
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    match (url.scheme(), url.host()) {
        ("https", Some(Host::Domain(host))) => url.port().is_none() && host_permitido(host),
        ("http", Some(Host::Ipv4(ip))) => {
            modo_dev && ip == Ipv4Addr::LOCALHOST && url.port().is_some_and(|p| p != 0)
        }
        _ => false,
    }
}

/// El `endpoint` como se guarda y se compara: el texto de la URL ya analizada (esquema y host
/// en minúsculas, sin el puerto por defecto). Así el mismo equipo escrito de otra forma no crea
/// otra fila. Sin el fragmento (`#...`), que nunca se envía. `None` si no es una URL.
pub fn normalizar(endpoint: &str) -> Option<String> {
    let mut url = Url::parse(endpoint).ok()?;
    url.set_fragment(None);
    Some(url.into())
}

/// El servicio de `endpoint` (su host, con el puerto si lo trae), para no seguir esperando a uno
/// que no responde. Una dirección ilegible es su propio servicio.
pub fn servicio(endpoint: &str) -> String {
    Url::parse(endpoint)
        .ok()
        .and_then(|url| {
            let host = url.host_str()?;
            Some(match url.port() {
                Some(puerto) => format!("{host}:{puerto}"),
                None => host.to_string(),
            })
        })
        .unwrap_or_else(|| endpoint.to_string())
}

/// `host` (ya en minúsculas) es uno de la lista o termina en `.` + uno de la lista, sin punto
/// final ni etiquetas vacías.
fn host_permitido(host: &str) -> bool {
    if host.split('.').any(str::is_empty) {
        return false;
    }
    HOSTS_PERMITIDOS.iter().any(|dominio| {
        host == *dominio
            || host
                .strip_suffix(dominio)
                .is_some_and(|resto| resto.ends_with('.'))
    })
}

#[cfg(test)]
mod pruebas {
    use super::*;

    #[test]
    fn los_hosts_de_la_lista_y_sus_subdominios_si() {
        for endpoint in [
            "https://fcm.googleapis.com/fcm/send/abc:APA91b",
            "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
            "https://wns2-bl2p.notify.windows.com/w/?token=AwYAAAB",
            "https://notify.windows.com/w/x",
            "https://web.push.apple.com/QGuQyavXutnMH",
            "https://api.push.apple.com/3/device/x",
            "https://push.apple.com/x",
            "https://FCM.GoogleAPIs.com/fcm/send/abc",
            "https://fcm.googleapis.com:443/fcm/send/abc",
        ] {
            assert!(endpoint_permitido(endpoint, false), "{endpoint}");
            assert!(endpoint_permitido(endpoint, true), "{endpoint}");
        }
    }

    #[test]
    fn rechaza_lo_que_no_es_un_servicio_de_push() {
        for endpoint in [
            "",
            "fcm.googleapis.com/fcm/send/abc",
            "http://fcm.googleapis.com/fcm/send/abc",
            "ftp://fcm.googleapis.com/x",
            "https://169.254.169.254/latest/meta-data",
            "https://[::1]/x",
            "https://8.8.8.8/x",
            "https://evil.com/fcm.googleapis.com",
            "https://evil.com#fcm.googleapis.com",
            "https://evil.com?fcm.googleapis.com",
            "https://fcm.googleapis.com.evil.com/x",
            "https://evilfcm.googleapis.com/x",
            "https://googleapis.com/x",
            "https://apple.com/x",
            "https://fcm.googleapis.com./fcm/send/abc",
            "https://a..fcm.googleapis.com/x",
            "https://.fcm.googleapis.com/x",
            "https://fcm.googleapis.com:0/x",
            "https://x@fcm.googleapis.com/x",
            "https://x:clave@fcm.googleapis.com/x",
            "https://:clave@fcm.googleapis.com/x",
            "https://evil.com\\@fcm.googleapis.com/x",
            "https://fcm.google\napis.com/x",
            " https://fcm.googleapis.com/x",
            "https://fcm.googleapis.com/x y",
            "no es una url",
        ] {
            assert!(!endpoint_permitido(endpoint, false), "{endpoint:?}");
            assert!(!endpoint_permitido(endpoint, true), "{endpoint:?}");
        }
    }

    #[test]
    fn mas_de_2048_bytes_no() {
        let base = "https://fcm.googleapis.com/fcm/send/";
        let justo = format!("{base}{}", "a".repeat(LARGO_MAXIMO - base.len()));
        assert_eq!(justo.len(), LARGO_MAXIMO);
        assert!(endpoint_permitido(&justo, false));
        let largo = format!("{justo}a");
        assert!(!endpoint_permitido(&largo, false));
    }

    #[test]
    fn rechaza_un_puerto_explicito() {
        // Los servicios reales usan el 443 implícito (un `:443` escrito es el mismo y se quita
        // al normalizar).
        for endpoint in [
            "https://fcm.googleapis.com:8443/fcm/send/abc",
            "https://web.push.apple.com:444/x",
            "https://updates.push.services.mozilla.com:80/wpush/v2/x",
            "https://fcm.googleapis.com:65535/x",
        ] {
            assert!(!endpoint_permitido(endpoint, false), "{endpoint}");
            assert!(!endpoint_permitido(endpoint, true), "{endpoint}");
        }
    }

    #[test]
    fn normalizar_da_el_mismo_texto_con_el_host_en_mayusculas() {
        let esperado = Some("https://fcm.googleapis.com/fcm/send/AbC".to_string());
        for endpoint in [
            "https://fcm.googleapis.com/fcm/send/AbC",
            "https://FCM.GoogleAPIs.com/fcm/send/AbC",
            "HTTPS://fcm.googleapis.com:443/fcm/send/AbC",
        ] {
            assert_eq!(normalizar(endpoint), esperado, "{endpoint}");
        }
        // La ruta conserva sus mayúsculas: es parte del identificador del equipo.
        assert_ne!(
            normalizar("https://fcm.googleapis.com/fcm/send/abc"),
            esperado
        );
        assert_eq!(normalizar("no es una url"), None);
    }

    #[test]
    fn el_fragmento_no_da_otro_equipo() {
        assert_eq!(
            normalizar("https://fcm.googleapis.com/fcm/send/abc#2"),
            normalizar("https://fcm.googleapis.com/fcm/send/abc")
        );
    }

    #[test]
    fn el_servicio_es_el_host_con_su_puerto() {
        assert_eq!(
            servicio("https://fcm.googleapis.com/fcm/send/abc"),
            "fcm.googleapis.com"
        );
        assert_eq!(servicio("http://127.0.0.1:8795/a"), "127.0.0.1:8795");
        assert_ne!(
            servicio("https://a.notify.windows.com/w"),
            servicio("https://b.notify.windows.com/w")
        );
    }

    #[test]
    fn el_127_0_0_1_solo_en_modo_dev_por_http_y_con_puerto() {
        let local = "http://127.0.0.1:8796/push/1";
        assert!(endpoint_permitido(local, true));
        assert!(!endpoint_permitido(local, false));
        for endpoint in [
            "http://127.0.0.1/push/1",
            "http://127.0.0.1:0/push/1",
            "https://127.0.0.1:8796/push/1",
            "http://localhost:8796/push/1",
            "http://127.0.0.2:8796/push/1",
            "http://x@127.0.0.1:8796/push/1",
            "http://fcm.googleapis.com/fcm/send/abc",
        ] {
            assert!(!endpoint_permitido(endpoint, true), "{endpoint}");
            assert!(!endpoint_permitido(endpoint, false), "{endpoint}");
        }
    }
}
