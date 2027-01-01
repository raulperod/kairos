//! Envío de una notificación al servicio de push del navegador (`POST {endpoint}`).
//!
//! Ni los errores ni lo que se registra llevan el `endpoint`, las claves ni el contenido.

use crate::correo::resend::FalloEnvio;
use chrono::NaiveDateTime;

/// `TTL` del resumen del día: 4 horas.
pub const TTL_RESUMEN_S: u32 = 4 * 60 * 60;
/// `TTL` del semanal: 4 horas.
pub const TTL_SEMANAL_S: u32 = 4 * 60 * 60;
/// `TTL` de una asignación: 24 horas.
pub const TTL_ASIGNACION_S: u32 = 24 * 60 * 60;
/// `TTL` de la notificación de prueba: 10 minutos.
pub const TTL_PRUEBA_S: u32 = 10 * 60;
/// `TTL` mínimo: el del previo cuando la actividad ya está encima.
pub const TTL_MINIMO_S: u32 = 60;

/// `TTL` del previo: los segundos que faltan para `momento` (la hora de la actividad), con un
/// mínimo de [`TTL_MINIMO_S`]. Después ya no sirve de nada que llegue.
pub fn ttl_previo(momento: NaiveDateTime, ahora: NaiveDateTime) -> u32 {
    let faltan = (momento - ahora).num_seconds();
    u32::try_from(faltan).map_or(TTL_MINIMO_S, |s| s.max(TTL_MINIMO_S))
}

/// Datos VAPID del servidor (los secretos salen de `VAPID_PRIVADA` y `VAPID_PUBLICA`).
pub struct ConfigPush {
    /// Asunto VAPID (`sub`): la `URL_PUBLICA`.
    pub sub: String,
    /// Clave privada P-256 en base64url (32 bytes).
    pub privada: String,
    /// Clave pública sin comprimir en base64url (65 bytes).
    pub publica: String,
}

/// Qué pasó con el envío a un equipo.
#[derive(Debug, PartialEq)]
pub enum ResultadoPush {
    Entregado,
    /// 404 o 410: la suscripción ya no existe y se borra.
    Muerta,
    Fallo(FalloEnvio),
}

/// Puro: 200/201/202 → Entregado; 404/410 → Muerta; 429, 5xx o sin respuesta → Reintentable;
/// una redirección (3xx, que `enviar` no sigue) o cualquier otro estado (400, 403, 413, ...) →
/// Permanente.
///
/// `estado` es `None` cuando no hubo respuesta. El texto del fallo es solo el estado.
pub fn clasificar(estado: Option<u16>) -> ResultadoPush {
    match estado {
        Some(200..=202) => ResultadoPush::Entregado,
        Some(404 | 410) => ResultadoPush::Muerta,
        Some(fallo @ (429 | 500..=599)) => {
            ResultadoPush::Fallo(FalloEnvio::Reintentable(fallo.to_string()))
        }
        Some(redireccion @ 300..=399) => ResultadoPush::Fallo(FalloEnvio::Permanente(format!(
            "{redireccion}: redirección no seguida"
        ))),
        Some(otro) => ResultadoPush::Fallo(FalloEnvio::Permanente(otro.to_string())),
        None => ResultadoPush::Fallo(FalloEnvio::Reintentable(SIN_RESPUESTA.to_string())),
    }
}

/// Texto del fallo cuando la petición no obtuvo respuesta (la red falló).
const SIN_RESPUESTA: &str = "sin respuesta";

/// Límite de cada envío push, en milisegundos: menor que el del correo, para que un servicio
/// colgado no retrase la pasada.
pub const LIMITE_PUSH_MS: u64 = 5_000;

/// Puro: `true` si el servicio de push no respondió (`Vencido`, o la red falló). Entonces la
/// pasada deja de intentarle a ese servicio (el fusible): lo demás no espera. Un aviso que
/// ningún equipo recibió sale en la siguiente; si otro equipo de la persona sí lo recibió, al de ese
/// servicio ya no le llega. Si el servicio respondió, aunque sea con error, no salta.
pub fn activa_el_fusible(resultado: &ResultadoPush) -> bool {
    match resultado {
        ResultadoPush::Fallo(FalloEnvio::Vencido(_)) => true,
        ResultadoPush::Fallo(FalloEnvio::Reintentable(texto)) => texto == SIN_RESPUESTA,
        _ => false,
    }
}

/// Envía `n` cifrada a la suscripción `s` con un `POST {endpoint}`. `ttl_s` es el `TTL` y
/// `urgente` da `Urgency: high` (si no, `normal`). Si en [`LIMITE_PUSH_MS`] no hay respuesta,
/// se aborta y el fallo es `Vencido`. Un error al cifrar o firmar es `Permanente` y no se envía nada. Las
/// redirecciones no se siguen (llevarían el `Authorization` a otro destino): un 3xx es
/// `Permanente`.
#[cfg(target_arch = "wasm32")]
pub async fn enviar(
    cfg: &ConfigPush,
    s: &crate::datos::notificaciones::Suscripcion,
    n: &crate::push::mensajes::Notificacion,
    ttl_s: u32,
    urgente: bool,
    ahora_s: i64,
) -> ResultadoPush {
    use crate::correo::resend::con_limite;
    use crate::push::{cifrado, vapid};
    use worker::js_sys::Uint8Array;
    use worker::{AbortController, Fetch, Headers, Method, Request, RequestInit, RequestRedirect};

    let permanente = |que: &str| ResultadoPush::Fallo(FalloEnvio::Permanente(que.to_string()));

    // Los errores de cifrado y firma pueden venir de claves guardadas en la fila: no se citan.
    let Ok(claves) = cifrado::leer_claves(&s.p256dh, &s.auth) else {
        return permanente("claves de la suscripción");
    };
    let Ok(texto) = serde_json::to_vec(n) else {
        return permanente("contenido");
    };
    let Ok(cuerpo) = cifrado::cifrar_aleatorio(&texto, &claves) else {
        return permanente("cifrado");
    };
    let Ok(autorizacion) =
        vapid::autorizacion(&s.endpoint, &cfg.sub, &cfg.privada, &cfg.publica, ahora_s)
    else {
        return permanente("firma VAPID");
    };

    let cabeceras = Headers::new();
    let armada = cabeceras
        .set("Authorization", &autorizacion)
        .and_then(|()| cabeceras.set("Content-Encoding", "aes128gcm"))
        .and_then(|()| cabeceras.set("Content-Type", "application/octet-stream"))
        .and_then(|()| cabeceras.set("TTL", &ttl_s.to_string()))
        .and_then(|()| cabeceras.set("Urgency", if urgente { "high" } else { "normal" }));
    if armada.is_err() {
        return permanente("cabeceras");
    }
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(cabeceras)
        .with_redirect(RequestRedirect::Manual)
        .with_body(Some(Uint8Array::from(cuerpo.as_slice()).into()));
    let Ok(peticion) = Request::new_with_init(&s.endpoint, &init) else {
        return permanente("petición");
    };

    let controlador = AbortController::default();
    let senal = controlador.signal();
    let envio = async {
        match Fetch::Request(peticion).send_with_signal(&senal).await {
            Ok(respuesta) => clasificar(Some(respuesta.status_code())),
            Err(_) => clasificar(None),
        }
    };
    match con_limite(envio, LIMITE_PUSH_MS).await {
        Some(resultado) => resultado,
        None => {
            controlador.abort();
            ResultadoPush::Fallo(FalloEnvio::Vencido(format!(
                "sin respuesta en {LIMITE_PUSH_MS} ms"
            )))
        }
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::correo::resend::FalloEnvio;

    #[test]
    fn entregado_con_2xx() {
        for estado in [200, 201, 202] {
            assert_eq!(
                clasificar(Some(estado)),
                ResultadoPush::Entregado,
                "{estado}"
            );
        }
    }

    #[test]
    fn muerta_con_404_o_410() {
        for estado in [404, 410] {
            assert_eq!(clasificar(Some(estado)), ResultadoPush::Muerta, "{estado}");
        }
    }

    #[test]
    fn permanente_con_400_403_413() {
        for estado in [400, 403, 413] {
            assert!(
                matches!(
                    clasificar(Some(estado)),
                    ResultadoPush::Fallo(FalloEnvio::Permanente(_))
                ),
                "{estado}"
            );
        }
    }

    #[test]
    fn reintentable_con_429_5xx_o_sin_respuesta() {
        for estado in [Some(429), Some(500), Some(503), None] {
            assert!(
                matches!(
                    clasificar(estado),
                    ResultadoPush::Fallo(FalloEnvio::Reintentable(_))
                ),
                "{estado:?}"
            );
        }
    }

    #[test]
    fn una_redireccion_es_permanente_y_no_se_sigue() {
        for estado in [301, 302, 303, 307, 308] {
            assert_eq!(
                clasificar(Some(estado)),
                ResultadoPush::Fallo(FalloEnvio::Permanente(format!(
                    "{estado}: redirección no seguida"
                ))),
                "{estado}"
            );
        }
    }

    fn momento(h: u32, mi: u32, s: u32) -> chrono::NaiveDateTime {
        chrono::NaiveDate::from_ymd_opt(2026, 11, 17)
            .and_then(|f| f.and_hms_opt(h, mi, s))
            .expect("fecha válida")
    }

    #[test]
    fn ttl_del_previo_hasta_la_actividad_con_minimo_de_60_s() {
        assert_eq!(ttl_previo(momento(8, 0, 0), momento(7, 45, 0)), 900);
        assert_eq!(ttl_previo(momento(8, 0, 0), momento(7, 59, 30)), 60);
        assert_eq!(ttl_previo(momento(8, 0, 0), momento(7, 58, 59)), 61);
        // Ya pasó (no debería ocurrir): el mínimo.
        assert_eq!(ttl_previo(momento(8, 0, 0), momento(8, 5, 0)), 60);
    }

    #[test]
    fn ttl_por_tipo() {
        assert_eq!(TTL_RESUMEN_S, 4 * 60 * 60);
        assert_eq!(TTL_SEMANAL_S, 4 * 60 * 60);
        assert_eq!(TTL_ASIGNACION_S, 24 * 60 * 60);
        assert_eq!(TTL_MINIMO_S, 60);
        assert_eq!(TTL_PRUEBA_S, 10 * 60);
    }

    #[test]
    fn otros_estados_son_permanentes() {
        for estado in [301, 401, 405] {
            assert!(
                matches!(
                    clasificar(Some(estado)),
                    ResultadoPush::Fallo(FalloEnvio::Permanente(_))
                ),
                "{estado}"
            );
        }
    }

    #[test]
    fn el_limite_del_push_es_de_5_s() {
        assert_eq!(LIMITE_PUSH_MS, 5_000);
        const { assert!(LIMITE_PUSH_MS < crate::correo::resend::LIMITE_ENVIO_MS) };
    }

    #[test]
    fn el_fusible_salta_solo_sin_respuesta_del_servicio() {
        // Vencido (no respondió a tiempo) o sin respuesta (la red falló): el servicio no está.
        assert!(activa_el_fusible(&ResultadoPush::Fallo(
            FalloEnvio::Vencido("sin respuesta en 5000 ms".to_string())
        )));
        assert!(activa_el_fusible(&clasificar(None)));
        // El servicio respondió, aunque sea con error: los demás envíos siguen.
        for estado in [200, 201, 404, 410, 400, 413, 429, 500, 503, 302] {
            assert!(!activa_el_fusible(&clasificar(Some(estado))), "{estado}");
        }
        assert!(!activa_el_fusible(&ResultadoPush::Fallo(
            FalloEnvio::Permanente("cifrado".to_string())
        )));
    }

    #[test]
    fn el_texto_del_fallo_no_lleva_datos() {
        // Solo el estado: nunca el endpoint, las claves ni el cuerpo.
        assert_eq!(
            clasificar(Some(413)),
            ResultadoPush::Fallo(FalloEnvio::Permanente("413".to_string()))
        );
        assert_eq!(
            clasificar(None),
            ResultadoPush::Fallo(FalloEnvio::Reintentable("sin respuesta".to_string()))
        );
    }
}
