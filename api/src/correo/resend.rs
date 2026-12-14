//! Cliente de Resend: envía un `Correo` con un `POST` JSON y clasifica sus fallos.

/// Por qué no se pudo enviar un correo; el texto describe el fallo para la bitácora.
#[derive(Debug, PartialEq)]
pub enum FalloEnvio {
    /// Se agotó la cuota diaria o mensual de Resend: no tiene caso seguir enviando hoy.
    Cuota(String),
    /// Fallo pasajero (límite de ritmo, error del servidor o de red): se reintenta después.
    Reintentable(String),
    /// La petición no es válida o no está autorizada: reintentarla daría lo mismo.
    Permanente(String),
    /// Resend no respondió en [`LIMITE_ENVIO_MS`]: se reintenta en otra pasada, pero esta se
    /// detiene (con Resend colgado, cada envío costaría otro límite completo).
    Vencido(String),
}

/// Caracteres del cuerpo que se conservan en el texto de un fallo que no es JSON.
const MAX_CUERPO: usize = 200;

/// Puro: 429 con `daily_quota_exceeded` o `monthly_quota_exceeded` → Cuota; 429
/// `rate_limit_exceeded`, 5xx o sin respuesta → Reintentable; 400/401/403/422 → Permanente.
///
/// `estado` es `None` cuando no hubo respuesta; entonces `cuerpo` describe el error de red.
/// Un 429 sin nombre de error reconocible se reintenta. Un 409 `concurrent_idempotent_requests`
/// (otra petición con la misma clave sigue en curso) se reintenta; cualquier otro 409 y
/// cualquier otro estado (otros 4xx, 3xx) es Permanente para no reintentar sin fin.
pub fn clasificar(estado: Option<u16>, cuerpo: &str) -> FalloEnvio {
    let Some(estado) = estado else {
        return FalloEnvio::Reintentable(format!("sin respuesta: {cuerpo}"));
    };
    let (nombre, texto) = match leer_error(cuerpo) {
        Some((nombre, mensaje)) => (
            Some(nombre.clone()),
            format!("{estado} {nombre}: {mensaje}"),
        ),
        None => (None, format!("{estado}: {}", recortar(cuerpo))),
    };
    match (estado, nombre.as_deref()) {
        (429, Some("daily_quota_exceeded" | "monthly_quota_exceeded")) => FalloEnvio::Cuota(texto),
        (429, _) | (409, Some("concurrent_idempotent_requests")) | (500..=599, _) => {
            FalloEnvio::Reintentable(texto)
        }
        _ => FalloEnvio::Permanente(texto),
    }
}

/// `name` y `message` del JSON de error de Resend, si el cuerpo lo es.
fn leer_error(cuerpo: &str) -> Option<(String, String)> {
    let valor: serde_json::Value = serde_json::from_str(cuerpo).ok()?;
    let nombre = valor.get("name")?.as_str()?.to_string();
    let mensaje = valor
        .get("message")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    Some((nombre, recortar(mensaje)))
}

/// Los primeros `MAX_CUERPO` caracteres (sin partir un carácter).
fn recortar(texto: &str) -> String {
    texto.chars().take(MAX_CUERPO).collect()
}

/// Datos de la cuenta de Resend (la clave sale del secreto `RESEND_API_KEY`).
pub struct ConfigCorreo {
    /// Dirección del `POST` (la de Resend, o la del simulador en las pruebas).
    pub url: String,
    pub clave: String,
    /// Remitente (`from`), p. ej. `Kairos <avisos@dominio>`.
    pub remitente: String,
}

/// Envía `correo` a `para` con un `POST {url}` JSON. `idempotencia` es la cabecera
/// `Idempotency-Key` completa (`kairos-{usuario}-{tipo}-{clave}`): Resend no repite un envío
/// con la misma clave. Si en [`LIMITE_ENVIO_MS`] no hay respuesta, la petición se aborta y
/// el fallo es `Vencido`.
#[cfg(target_arch = "wasm32")]
pub async fn enviar(
    cfg: &ConfigCorreo,
    para: &str,
    correo: &super::Correo,
    idempotencia: &str,
) -> Result<(), FalloEnvio> {
    use worker::wasm_bindgen::JsValue;
    use worker::{AbortController, Fetch, Headers, Method, Request, RequestInit};

    // Un fallo al armar la petición no cambia al reintentar: es Permanente.
    let armar = |e: worker::Error| FalloEnvio::Permanente(format!("petición: {e}"));
    let cabeceras = Headers::new();
    cabeceras
        .set("Authorization", &format!("Bearer {}", cfg.clave))
        .map_err(armar)?;
    cabeceras
        .set("Content-Type", "application/json")
        .map_err(armar)?;
    cabeceras
        .set("Idempotency-Key", idempotencia)
        .map_err(armar)?;
    let cuerpo = serde_json::json!({
        "from": cfg.remitente,
        "to": [para],
        "subject": correo.asunto,
        "html": correo.html,
        "text": correo.texto,
    });
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(cabeceras)
        .with_body(Some(JsValue::from_str(&cuerpo.to_string())));
    let peticion = Request::new_with_init(&cfg.url, &init).map_err(armar)?;
    let controlador = AbortController::default();
    let senal = controlador.signal();
    let envio = async {
        let mut respuesta = Fetch::Request(peticion)
            .send_with_signal(&senal)
            .await
            .map_err(|e| clasificar(None, &format!("red: {e}")))?;
        let estado = respuesta.status_code();
        if (200..300).contains(&estado) {
            return Ok(());
        }
        // Sin cuerpo legible se clasifica solo por el estado.
        let texto = respuesta.text().await.unwrap_or_default();
        Err(clasificar(Some(estado), &texto))
    };
    match con_limite(envio, LIMITE_ENVIO_MS).await {
        Some(resultado) => resultado,
        None => {
            controlador.abort();
            Err(FalloEnvio::Vencido(format!(
                "sin respuesta en {LIMITE_ENVIO_MS} ms"
            )))
        }
    }
}

/// Tiempo máximo de un envío (petición y lectura de la respuesta).
pub const LIMITE_ENVIO_MS: u64 = 10_000;

/// Espera `trabajo` como máximo `limite_ms`; `None` si se venció antes.
#[cfg(target_arch = "wasm32")]
pub(crate) async fn con_limite<T>(
    trabajo: impl std::future::Future<Output = T>,
    limite_ms: u64,
) -> Option<T> {
    use std::future::{Future, poll_fn};
    use std::pin::pin;
    use std::task::Poll;

    let mut trabajo = pin!(trabajo);
    let mut espera = pin!(worker::Delay::from(std::time::Duration::from_millis(
        limite_ms
    )));
    poll_fn(|cx| {
        if let Poll::Ready(valor) = trabajo.as_mut().poll(cx) {
            return Poll::Ready(Some(valor));
        }
        if espera.as_mut().poll(cx).is_ready() {
            return Poll::Ready(None);
        }
        Poll::Pending
    })
    .await
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn error_resend(estado: u16, nombre: &str) -> String {
        format!(r#"{{"statusCode":{estado},"name":"{nombre}","message":"detalle de Resend"}}"#)
    }

    #[test]
    fn cuota_diaria_agotada() {
        let fallo = clasificar(Some(429), &error_resend(429, "daily_quota_exceeded"));
        assert_eq!(
            fallo,
            FalloEnvio::Cuota("429 daily_quota_exceeded: detalle de Resend".to_string())
        );
    }

    #[test]
    fn cuota_mensual_agotada() {
        let fallo = clasificar(Some(429), &error_resend(429, "monthly_quota_exceeded"));
        assert!(matches!(fallo, FalloEnvio::Cuota(_)), "{fallo:?}");
    }

    #[test]
    fn limite_de_ritmo_se_reintenta() {
        let fallo = clasificar(Some(429), &error_resend(429, "rate_limit_exceeded"));
        assert_eq!(
            fallo,
            FalloEnvio::Reintentable("429 rate_limit_exceeded: detalle de Resend".to_string())
        );
    }

    #[test]
    fn errores_del_servidor_se_reintentan() {
        for estado in [500, 502, 503] {
            let fallo = clasificar(Some(estado), &error_resend(estado, "internal_server_error"));
            assert!(
                matches!(fallo, FalloEnvio::Reintentable(_)),
                "{estado}: {fallo:?}"
            );
        }
    }

    #[test]
    fn sin_respuesta_se_reintenta() {
        let fallo = clasificar(None, "red: conexión rechazada");
        assert_eq!(
            fallo,
            FalloEnvio::Reintentable("sin respuesta: red: conexión rechazada".to_string())
        );
    }

    #[test]
    fn peticion_invalida_o_no_autorizada_es_permanente() {
        for (estado, nombre) in [
            (400, "validation_error"),
            (401, "missing_api_key"),
            (403, "invalid_api_key"),
            (422, "invalid_from_address"),
        ] {
            let fallo = clasificar(Some(estado), &error_resend(estado, nombre));
            assert_eq!(
                fallo,
                FalloEnvio::Permanente(format!("{estado} {nombre}: detalle de Resend")),
            );
        }
    }

    #[test]
    fn cuerpo_que_no_es_json() {
        // Sin el nombre del error, un 429 no puede ser cuota: se reintenta.
        let fallo = clasificar(Some(429), "<html>Too Many Requests</html>");
        assert_eq!(
            fallo,
            FalloEnvio::Reintentable("429: <html>Too Many Requests</html>".to_string())
        );
        let fallo = clasificar(Some(502), "Bad Gateway");
        assert_eq!(
            fallo,
            FalloEnvio::Reintentable("502: Bad Gateway".to_string())
        );
        let fallo = clasificar(Some(401), "");
        assert_eq!(fallo, FalloEnvio::Permanente("401: ".to_string()));
    }

    #[test]
    fn el_cuerpo_largo_se_recorta() {
        let largo = "x".repeat(1000);
        match clasificar(Some(503), &largo) {
            FalloEnvio::Reintentable(texto) => {
                assert_eq!(texto, format!("503: {}", "x".repeat(MAX_CUERPO)));
            }
            otro => panic!("se esperaba Reintentable, llegó {otro:?}"),
        }
    }

    #[test]
    fn idempotente_concurrente_se_reintenta() {
        // Otra petición con la misma clave sigue en curso.
        let fallo = clasificar(
            Some(409),
            &error_resend(409, "concurrent_idempotent_requests"),
        );
        assert_eq!(
            fallo,
            FalloEnvio::Reintentable(
                "409 concurrent_idempotent_requests: detalle de Resend".to_string()
            )
        );
    }

    #[test]
    fn idempotente_con_otro_cuerpo_es_permanente() {
        let fallo = clasificar(Some(409), &error_resend(409, "invalid_idempotent_request"));
        assert_eq!(
            fallo,
            FalloEnvio::Permanente("409 invalid_idempotent_request: detalle de Resend".to_string())
        );
    }

    #[test]
    fn otro_409_es_permanente() {
        let fallo = clasificar(Some(409), &error_resend(409, "conflict"));
        assert!(matches!(fallo, FalloEnvio::Permanente(_)), "{fallo:?}");
        let fallo = clasificar(Some(409), "no es json");
        assert!(matches!(fallo, FalloEnvio::Permanente(_)), "{fallo:?}");
    }
}
