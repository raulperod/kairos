//! Error único de la API y su representación JSON: `{ "error": { "codigo", "mensaje", "campo"? } }`.

use crate::correo::plantillas::dia_largo;
use crate::recurrencia::{ErrorPlazo, ErrorRegla};
use chrono::{Datelike, NaiveDate};
use serde_json::{Value, json};

/// Mensaje del 422 en `plazo_dias` cuando no es un entero de 1 a 31.
pub const MENSAJE_PLAZO: &str = "El plazo es de 1 a 31 días";

/// Mensaje del 502 cuando el servicio de correo no pudo enviar.
const MENSAJE_SERVICIO_CORREO: &str =
    "No se pudo enviar: el servicio de correo no respondió. Inténtalo en unos minutos.";

/// Mensaje del 502 cuando ningún equipo recibió la notificación de prueba (maqueta, C8).
const MENSAJE_SERVICIO_PUSH: &str =
    "No se pudo enviar: el servicio de notificaciones no respondió. Inténtalo en unos minutos.";

/// Mensaje fijo para errores internos: nunca se muestran detalles al usuario.
pub const MENSAJE_INTERNO: &str = "Ocurrió un error inesperado";

/// Mensaje del 500 cuando no se pudo leer la base para el respaldo.
pub const MENSAJE_LECTURA_RESPALDO: &str =
    "No se pudo leer la base completa; no se entregó ningún archivo.";

/// Error que cualquier operación de la API puede devolver.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ErrorApi {
    NoAutenticado,
    /// 401 del inicio de sesión: el mismo para correo inexistente y contraseña o código incorrectos.
    CredencialesIncorrectas,
    SinPermiso,
    /// 403 del modo interno MCP con el motivo para la IA (p. ej. solo lo personal).
    SinPermisoMcp(&'static str),
    NoEncontrado,
    /// 404 del modo interno MCP con el motivo para la IA (p. ej. un equipo que no existe).
    NoEncontradoMcp(&'static str),
    Conflicto,
    /// 409 del alta de una cuenta con un correo que ya existe.
    CorreoRepetido,
    Bloqueado,
    Validacion {
        mensaje: String,
        campo: Option<String>,
    },
    /// 429 del correo de prueba: ya se envió uno hace menos de 10 minutos. Las dos horas son
    /// locales (`HH:MM`) y van en el cuerpo para que la pantalla las muestre.
    Demasiadas {
        enviado_a_las: String,
        otra_desde: String,
    },
    /// 429 del modo interno MCP: la app o el usuario llegaron a su límite de uso. La respuesta
    /// lleva `Retry-After` con estos segundos.
    LimiteMcp {
        reintentar_en_seg: u64,
    },
    /// 429: ya no quedan correos de prueba hoy; habrá desde esa hora local.
    PruebasAgotadas {
        otra_desde: String,
    },
    /// 409: otra petición está enviando el correo de prueba de esta persona.
    PruebaEnCurso,
    /// 502: el servicio de correo (Resend) no pudo enviar.
    ServicioCorreo,
    /// 409: otra petición está enviando la notificación de prueba de esta persona.
    PruebaPushEnCurso,
    /// 502: ningún servicio de push aceptó la notificación de prueba.
    ServicioPush,
    /// El texto es el detalle interno: va a la bitácora, no al cliente.
    Interno(String),
    /// 500 del respaldo: falló la lectura de la base (p. ej. por tamaño). Como en `Interno`, el
    /// texto es el detalle de D1 y solo va a los registros; el cliente recibe un mensaje fijo.
    LecturaRespaldo(String),
}

/// Resultado de una operación de la API.
pub type Resultado<T> = Result<T, ErrorApi>;

impl ErrorApi {
    /// Código de estado HTTP.
    pub fn estado(&self) -> u16 {
        match self {
            ErrorApi::NoAutenticado | ErrorApi::CredencialesIncorrectas => 401,
            ErrorApi::SinPermiso | ErrorApi::SinPermisoMcp(_) => 403,
            ErrorApi::NoEncontrado | ErrorApi::NoEncontradoMcp(_) => 404,
            ErrorApi::Conflicto
            | ErrorApi::CorreoRepetido
            | ErrorApi::PruebaEnCurso
            | ErrorApi::PruebaPushEnCurso => 409,
            ErrorApi::Validacion { .. } => 422,
            ErrorApi::Bloqueado => 423,
            ErrorApi::Demasiadas { .. }
            | ErrorApi::LimiteMcp { .. }
            | ErrorApi::PruebasAgotadas { .. } => 429,
            ErrorApi::Interno(_) | ErrorApi::LecturaRespaldo(_) => 500,
            ErrorApi::ServicioCorreo | ErrorApi::ServicioPush => 502,
        }
    }

    /// Código estable que lee el cliente.
    pub fn codigo(&self) -> &'static str {
        match self {
            ErrorApi::NoAutenticado | ErrorApi::CredencialesIncorrectas => "no_autenticado",
            ErrorApi::SinPermiso | ErrorApi::SinPermisoMcp(_) => "sin_permiso",
            ErrorApi::NoEncontrado | ErrorApi::NoEncontradoMcp(_) => "no_encontrado",
            ErrorApi::Conflicto
            | ErrorApi::CorreoRepetido
            | ErrorApi::PruebaEnCurso
            | ErrorApi::PruebaPushEnCurso => "conflicto",
            ErrorApi::Validacion { .. } => "validacion",
            ErrorApi::Bloqueado => "bloqueado",
            ErrorApi::Demasiadas { .. } | ErrorApi::PruebasAgotadas { .. } => "demasiadas",
            ErrorApi::LimiteMcp { .. } => "limite",
            ErrorApi::ServicioCorreo => "servicio_correo",
            ErrorApi::ServicioPush => "servicio_push",
            ErrorApi::Interno(_) | ErrorApi::LecturaRespaldo(_) => "interno",
        }
    }

    /// Mensaje en español para el usuario, sin detalles internos.
    fn mensaje(&self) -> String {
        match self {
            ErrorApi::NoAutenticado => "Inicia sesión para continuar".to_string(),
            ErrorApi::CredencialesIncorrectas => "Correo o contraseña incorrectos".to_string(),
            ErrorApi::SinPermiso => "No tienes permiso para hacer esto".to_string(),
            ErrorApi::SinPermisoMcp(mensaje) => (*mensaje).to_string(),
            ErrorApi::NoEncontrado => "No se encontró lo que buscas".to_string(),
            ErrorApi::NoEncontradoMcp(mensaje) => (*mensaje).to_string(),
            ErrorApi::Conflicto => {
                "Alguien más modificó esto; recarga e inténtalo de nuevo".to_string()
            }
            ErrorApi::CorreoRepetido => "Ya existe una cuenta con ese correo".to_string(),
            ErrorApi::Bloqueado => "La cuenta está bloqueada temporalmente".to_string(),
            ErrorApi::Validacion { mensaje, .. } => mensaje.clone(),
            ErrorApi::Demasiadas {
                enviado_a_las,
                otra_desde,
            } => format!(
                "Ya te enviamos uno a las {enviado_a_las}. Puedes pedir otro desde las {otra_desde}."
            ),
            ErrorApi::PruebasAgotadas { otra_desde } => format!(
                "Ya no quedan correos de prueba por hoy. Puedes pedir otro desde las {otra_desde}."
            ),
            ErrorApi::LimiteMcp { reintentar_en_seg } => format!(
                "Llegaste al límite de uso; intenta de nuevo en {reintentar_en_seg} segundos"
            ),
            ErrorApi::PruebaEnCurso => "Otra solicitud está enviando tu correo de prueba. Espera un momento y revisa tu bandeja.".to_string(),
            ErrorApi::PruebaPushEnCurso => {
                "Otra solicitud está enviando tu notificación de prueba. Espera un momento."
                    .to_string()
            }
            ErrorApi::ServicioCorreo => MENSAJE_SERVICIO_CORREO.to_string(),
            ErrorApi::ServicioPush => MENSAJE_SERVICIO_PUSH.to_string(),
            ErrorApi::Interno(_) => MENSAJE_INTERNO.to_string(),
            ErrorApi::LecturaRespaldo(_) => MENSAJE_LECTURA_RESPALDO.to_string(),
        }
    }

    /// El detalle que solo va a los registros del Worker (`Interno` y `LecturaRespaldo`).
    pub fn detalle_interno(&self) -> Option<&str> {
        match self {
            ErrorApi::Interno(detalle) | ErrorApi::LecturaRespaldo(detalle) => Some(detalle),
            _ => None,
        }
    }

    /// Segundos del encabezado `Retry-After`, si el error lo lleva.
    pub fn reintentar_en(&self) -> Option<u64> {
        match self {
            ErrorApi::LimiteMcp { reintentar_en_seg } => Some(*reintentar_en_seg),
            _ => None,
        }
    }

    /// Cuerpo JSON de la respuesta.
    pub fn cuerpo(&self) -> Value {
        let mut error = json!({ "codigo": self.codigo(), "mensaje": self.mensaje() });
        if let ErrorApi::Validacion {
            campo: Some(campo), ..
        } = self
        {
            error["campo"] = json!(campo);
        }
        if let ErrorApi::Demasiadas {
            enviado_a_las,
            otra_desde,
        } = self
        {
            error["enviado_a_las"] = json!(enviado_a_las);
            error["otra_desde"] = json!(otra_desde);
        }
        json!({ "error": error })
    }
}

impl From<ErrorRegla> for ErrorApi {
    fn from(error: ErrorRegla) -> Self {
        ErrorApi::Validacion {
            mensaje: error.mensaje().to_string(),
            campo: Some(error.campo().to_string()),
        }
    }
}

impl From<ErrorPlazo> for ErrorApi {
    /// 422 en `plazo_dias`: fuera de rango, o el máximo de la regla con la fecha que chocaría
    /// ("Hasta 7 días: la siguiente es el lunes 21").
    fn from(error: ErrorPlazo) -> Self {
        let mensaje = match error {
            ErrorPlazo::FueraDeRango => MENSAJE_PLAZO.to_string(),
            ErrorPlazo::MayorQueElHueco { maximo, siguiente } => {
                let dias = if maximo == 1 { "día" } else { "días" };
                match siguiente {
                    Some(fecha) => format!(
                        "Hasta {maximo} {dias}: la siguiente es el {}",
                        dia_y_numero(fecha)
                    ),
                    None => format!("Hasta {maximo} {dias}"),
                }
            }
        };
        ErrorApi::Validacion {
            mensaje,
            campo: Some("plazo_dias".to_string()),
        }
    }
}

/// "lunes 21".
fn dia_y_numero(fecha: NaiveDate) -> String {
    format!("{} {}", dia_largo(fecha), fecha.day())
}

#[cfg(test)]
mod pruebas {
    use super::*;

    fn validacion() -> ErrorApi {
        ErrorApi::Validacion {
            mensaje: "El título es obligatorio.".to_string(),
            campo: Some("titulo".to_string()),
        }
    }

    #[test]
    fn cada_variante_da_su_estado_y_codigo() {
        let casos = [
            (ErrorApi::NoAutenticado, 401, "no_autenticado"),
            (ErrorApi::CredencialesIncorrectas, 401, "no_autenticado"),
            (ErrorApi::SinPermiso, 403, "sin_permiso"),
            (ErrorApi::SinPermisoMcp("x"), 403, "sin_permiso"),
            (ErrorApi::NoEncontrado, 404, "no_encontrado"),
            (ErrorApi::NoEncontradoMcp("x"), 404, "no_encontrado"),
            (validacion(), 422, "validacion"),
            (ErrorApi::Conflicto, 409, "conflicto"),
            (ErrorApi::CorreoRepetido, 409, "conflicto"),
            (ErrorApi::Bloqueado, 423, "bloqueado"),
            (demasiadas(), 429, "demasiadas"),
            (ErrorApi::Interno("x".to_string()), 500, "interno"),
            (ErrorApi::LecturaRespaldo("x".to_string()), 500, "interno"),
            (
                ErrorApi::PruebasAgotadas {
                    otra_desde: "17:00".to_string(),
                },
                429,
                "demasiadas",
            ),
            (ErrorApi::PruebaEnCurso, 409, "conflicto"),
            (ErrorApi::ServicioCorreo, 502, "servicio_correo"),
            (ErrorApi::PruebaPushEnCurso, 409, "conflicto"),
            (ErrorApi::ServicioPush, 502, "servicio_push"),
            (
                ErrorApi::LimiteMcp {
                    reintentar_en_seg: 5,
                },
                429,
                "limite",
            ),
        ];
        for (error, estado, codigo) in casos {
            assert_eq!(error.estado(), estado, "{error:?}");
            assert_eq!(error.codigo(), codigo, "{error:?}");
        }
    }

    #[test]
    fn no_encontrado_mcp_lleva_su_mensaje() {
        assert_eq!(
            ErrorApi::NoEncontradoMcp("Ese equipo no existe").cuerpo(),
            json!({ "error": { "codigo": "no_encontrado", "mensaje": "Ese equipo no existe" }})
        );
    }

    fn demasiadas() -> ErrorApi {
        ErrorApi::Demasiadas {
            enviado_a_las: "10:42".to_string(),
            otra_desde: "10:52".to_string(),
        }
    }

    #[test]
    fn demasiadas_lleva_las_dos_horas_en_el_cuerpo() {
        assert_eq!(
            demasiadas().cuerpo(),
            json!({ "error": {
                "codigo": "demasiadas",
                "mensaje": "Ya te enviamos uno a las 10:42. Puedes pedir otro desde las 10:52.",
                "enviado_a_las": "10:42",
                "otra_desde": "10:52"
            }})
        );
    }

    #[test]
    fn servicio_correo_es_502_con_su_mensaje() {
        assert_eq!(
            ErrorApi::ServicioCorreo.cuerpo(),
            json!({ "error": {
                "codigo": "servicio_correo",
                "mensaje": "No se pudo enviar: el servicio de correo no respondió. Inténtalo en unos minutos."
            }})
        );
    }

    #[test]
    fn servicio_push_es_502_con_el_texto_de_la_maqueta() {
        assert_eq!(
            ErrorApi::ServicioPush.cuerpo(),
            json!({ "error": {
                "codigo": "servicio_push",
                "mensaje": "No se pudo enviar: el servicio de notificaciones no respondió. Inténtalo en unos minutos."
            }})
        );
    }

    #[test]
    fn prueba_push_en_curso_habla_de_la_notificacion() {
        let cuerpo = ErrorApi::PruebaPushEnCurso.cuerpo().to_string();
        assert!(cuerpo.contains("notificación de prueba"), "{cuerpo}");
        assert!(!cuerpo.contains("correo"), "{cuerpo}");
    }

    #[test]
    fn limite_mcp_dice_cuanto_esperar() {
        let error = ErrorApi::LimiteMcp {
            reintentar_en_seg: 3600,
        };
        assert_eq!(
            error.cuerpo(),
            json!({ "error": {
                "codigo": "limite",
                "mensaje": "Llegaste al límite de uso; intenta de nuevo en 3600 segundos"
            }})
        );
        assert_eq!(error.reintentar_en(), Some(3600));
        assert_eq!(ErrorApi::Conflicto.reintentar_en(), None);
    }

    #[test]
    fn bloqueado_es_423() {
        assert_eq!(ErrorApi::Bloqueado.estado(), 423);
        assert_eq!(ErrorApi::Bloqueado.codigo(), "bloqueado");
    }

    #[test]
    fn validacion_incluye_campo() {
        assert_eq!(
            validacion().cuerpo(),
            json!({ "error": {
                "codigo": "validacion",
                "mensaje": "El título es obligatorio.",
                "campo": "titulo"
            }})
        );
    }

    #[test]
    fn validacion_sin_campo_lo_omite() {
        let error = ErrorApi::Validacion {
            mensaje: "Datos inválidos.".to_string(),
            campo: None,
        };
        assert_eq!(
            error.cuerpo(),
            json!({ "error": { "codigo": "validacion", "mensaje": "Datos inválidos." } })
        );
    }

    #[test]
    fn variantes_sin_texto_usan_mensaje_por_defecto() {
        let casos = [
            (ErrorApi::NoAutenticado, "Inicia sesión para continuar"),
            (
                ErrorApi::CredencialesIncorrectas,
                "Correo o contraseña incorrectos",
            ),
            (ErrorApi::SinPermiso, "No tienes permiso para hacer esto"),
            (ErrorApi::NoEncontrado, "No se encontró lo que buscas"),
            (
                ErrorApi::Conflicto,
                "Alguien más modificó esto; recarga e inténtalo de nuevo",
            ),
            (
                ErrorApi::CorreoRepetido,
                "Ya existe una cuenta con ese correo",
            ),
            (
                ErrorApi::Bloqueado,
                "La cuenta está bloqueada temporalmente",
            ),
        ];
        for (error, mensaje) in casos {
            assert_eq!(
                error.cuerpo(),
                json!({ "error": { "codigo": error.codigo(), "mensaje": mensaje } })
            );
        }
    }

    #[test]
    fn interno_no_filtra_el_detalle() {
        let cuerpo = ErrorApi::Interno("tabla x".to_string()).cuerpo();
        assert!(!cuerpo.to_string().contains("tabla x"));
        assert_eq!(
            cuerpo,
            json!({ "error": { "codigo": "interno", "mensaje": "Ocurrió un error inesperado" } })
        );
    }

    #[test]
    fn lectura_del_respaldo_da_mensaje_claro_sin_el_detalle() {
        let error = ErrorApi::LecturaRespaldo("D1: string or blob too big".to_string());
        let cuerpo = error.cuerpo();
        assert!(!cuerpo.to_string().contains("too big"));
        assert_eq!(
            cuerpo,
            json!({ "error": {
                "codigo": "interno",
                "mensaje": "No se pudo leer la base completa; no se entregó ningún archivo.",
            } })
        );
        assert_eq!(error.estado(), 500);
        assert_eq!(error.detalle_interno(), Some("D1: string or blob too big"));
        assert_eq!(
            ErrorApi::Interno("tabla x".to_string()).detalle_interno(),
            Some("tabla x")
        );
        assert_eq!(ErrorApi::NoEncontrado.detalle_interno(), None);
    }

    #[test]
    fn error_de_regla_es_validacion_con_su_campo() {
        let error: ErrorApi = ErrorRegla::IntervaloInvalido.into();
        assert_eq!(
            error,
            ErrorApi::Validacion {
                mensaje: "El intervalo debe estar entre 1 y 1000.".to_string(),
                campo: Some("regla_intervalo".to_string()),
            }
        );
    }

    #[test]
    fn error_de_plazo_es_validacion_en_plazo_dias() {
        let mensaje = |error: ErrorPlazo| match ErrorApi::from(error) {
            ErrorApi::Validacion {
                mensaje,
                campo: Some(campo),
            } if campo == "plazo_dias" => mensaje,
            otro => panic!("se esperaba validación en plazo_dias: {otro:?}"),
        };
        let fecha = |texto: &str| chrono::NaiveDate::parse_from_str(texto, "%Y-%m-%d").unwrap();
        assert_eq!(
            mensaje(ErrorPlazo::FueraDeRango),
            "El plazo es de 1 a 31 días"
        );
        assert_eq!(
            mensaje(ErrorPlazo::MayorQueElHueco {
                maximo: 7,
                siguiente: Some(fecha("2026-12-21")),
            }),
            "Hasta 7 días: la siguiente es el lunes 21"
        );
        assert_eq!(
            mensaje(ErrorPlazo::MayorQueElHueco {
                maximo: 1,
                siguiente: Some(fecha("2026-12-16")),
            }),
            "Hasta 1 día: la siguiente es el miércoles 16"
        );
        assert_eq!(
            mensaje(ErrorPlazo::MayorQueElHueco {
                maximo: 3,
                siguiente: None,
            }),
            "Hasta 3 días"
        );
    }

    #[test]
    fn signo_de_interrogacion_convierte_error_de_regla() {
        fn validar() -> Resultado<()> {
            Err(ErrorRegla::DiasVacios)?;
            Ok(())
        }
        assert_eq!(validar().unwrap_err().codigo(), "validacion");
    }
}
