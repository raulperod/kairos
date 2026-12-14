//! Qué hace una pasada del revisor ante un envío fallido (puro: sin D1 ni red).

use crate::correo::resend::FalloEnvio;
use serde::ser::{Serialize, SerializeStruct, Serializer};

/// Resultado de una pasada: cuántos correos salieron o fallaron y por qué se detuvo, y cuántas
/// notificaciones push (contadas por equipo).
///
/// En JSON, los campos `push_*` solo aparecen si alguno no es cero: sin notificaciones, el JSON
/// es el de la fase 4.
#[derive(Debug, Default)]
pub struct Informe {
    pub enviados: u32,
    /// Fallos pasajeros: el reclamo se soltó y se reintenta en la siguiente pasada. También
    /// los que no se pudieron soltar (quedan reclamados y hay que soltarlos a mano).
    pub fallidos: u32,
    /// Fallos que no se reintentan: el reclamo se conserva.
    pub permanentes: u32,
    /// La pasada se detuvo por `AVISOS_TOPE_DIARIO`.
    pub por_tope: bool,
    /// La pasada se detuvo porque Resend agotó su cuota.
    pub por_cuota: bool,
    /// Equipos a los que llegó una notificación.
    pub push_enviados: u32,
    /// Equipos en los que falló una notificación (pasajero o permanente).
    pub push_fallidos: u32,
    /// Suscripciones borradas porque el servicio de push respondió 404 o 410.
    pub push_borradas: u32,
}

impl Serialize for Informe {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let con_push = self.push_enviados > 0 || self.push_fallidos > 0 || self.push_borradas > 0;
        let mut campos = s.serialize_struct("Informe", if con_push { 8 } else { 5 })?;
        campos.serialize_field("enviados", &self.enviados)?;
        campos.serialize_field("fallidos", &self.fallidos)?;
        campos.serialize_field("permanentes", &self.permanentes)?;
        campos.serialize_field("por_tope", &self.por_tope)?;
        campos.serialize_field("por_cuota", &self.por_cuota)?;
        if con_push {
            campos.serialize_field("push_enviados", &self.push_enviados)?;
            campos.serialize_field("push_fallidos", &self.push_fallidos)?;
            campos.serialize_field("push_borradas", &self.push_borradas)?;
        }
        campos.end()
    }
}

/// Si el reclamo de un envío fallido se suelta para reintentarlo en otra pasada: siempre,
/// salvo en un fallo permanente (reintentarlo daría lo mismo).
pub fn se_suelta(fallo: &FalloEnvio) -> bool {
    !matches!(fallo, FalloEnvio::Permanente(_))
}

impl Informe {
    /// Cuenta un envío fallido y dice si la pasada se detiene. `sin_soltar`: había que soltar
    /// el reclamo y D1 no lo permitió ni al reintentar; el aviso queda reclamado, cuenta (una
    /// sola vez) en `fallidos` y la pasada se detiene.
    pub fn anotar_fallo(&mut self, fallo: &FalloEnvio, sin_soltar: bool) -> bool {
        match fallo {
            FalloEnvio::Cuota(_) => {
                self.por_cuota = true;
                if sin_soltar {
                    self.fallidos += 1;
                }
                true
            }
            FalloEnvio::Reintentable(_) => {
                self.fallidos += 1;
                sin_soltar
            }
            FalloEnvio::Vencido(_) => {
                self.fallidos += 1;
                true
            }
            FalloEnvio::Permanente(_) => {
                self.permanentes += 1;
                false
            }
        }
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::correo::resend::FalloEnvio;

    fn reintentable() -> FalloEnvio {
        FalloEnvio::Reintentable("502: Bad Gateway".to_string())
    }

    fn cuota() -> FalloEnvio {
        FalloEnvio::Cuota("429 daily_quota_exceeded: detalle".to_string())
    }

    fn permanente() -> FalloEnvio {
        FalloEnvio::Permanente("422 validation_error: detalle".to_string())
    }

    #[test]
    fn se_suelta_todo_menos_el_permanente() {
        assert!(se_suelta(&reintentable()));
        assert!(se_suelta(&cuota()));
        assert!(se_suelta(&FalloEnvio::Vencido("sin respuesta".to_string())));
        assert!(!se_suelta(&permanente()));
    }

    #[test]
    fn reintentable_soltado_cuenta_en_fallidos_y_sigue() {
        let mut informe = Informe::default();
        let detener = informe.anotar_fallo(&reintentable(), false);
        assert!(!detener);
        assert_eq!(informe.fallidos, 1);
        assert_eq!((informe.permanentes, informe.por_cuota), (0, false));
    }

    #[test]
    fn reintentable_sin_soltar_cuenta_una_vez_y_detiene() {
        let mut informe = Informe::default();
        let detener = informe.anotar_fallo(&reintentable(), true);
        assert!(detener);
        assert_eq!(informe.fallidos, 1);
    }

    #[test]
    fn cuota_detiene_y_solo_sin_soltar_cuenta_en_fallidos() {
        let mut soltada = Informe::default();
        assert!(soltada.anotar_fallo(&cuota(), false));
        assert!(soltada.por_cuota);
        assert_eq!(soltada.fallidos, 0);
        let mut atascada = Informe::default();
        assert!(atascada.anotar_fallo(&cuota(), true));
        assert!(atascada.por_cuota);
        assert_eq!(atascada.fallidos, 1);
    }

    #[test]
    fn permanente_cuenta_aparte_y_sigue() {
        let mut informe = Informe::default();
        assert!(!informe.anotar_fallo(&permanente(), false));
        assert_eq!((informe.permanentes, informe.fallidos), (1, 0));
        assert!(!informe.por_cuota);
    }

    #[test]
    fn vencido_cuenta_en_fallidos_y_corta_la_pasada() {
        let vencido = FalloEnvio::Vencido("sin respuesta en 10000 ms".to_string());
        assert!(se_suelta(&vencido));
        for sin_soltar in [false, true] {
            let mut informe = Informe::default();
            assert!(informe.anotar_fallo(&vencido, sin_soltar), "{sin_soltar}");
            assert_eq!(informe.fallidos, 1, "{sin_soltar}");
            assert_eq!((informe.permanentes, informe.por_cuota), (0, false));
        }
    }

    #[test]
    fn sin_notificaciones_el_json_es_el_de_la_fase_4() {
        let json = serde_json::to_value(Informe::default()).expect("serializa");
        assert_eq!(
            json,
            serde_json::json!({
                "enviados": 0, "fallidos": 0, "permanentes": 0, "por_tope": false, "por_cuota": false,
            })
        );
    }

    #[test]
    fn con_notificaciones_el_json_las_agrega() {
        let informe = Informe {
            push_enviados: 2,
            push_borradas: 1,
            ..Informe::default()
        };
        let json = serde_json::to_value(&informe).expect("serializa");
        assert_eq!(json["push_enviados"], 2);
        assert_eq!(json["push_fallidos"], 0);
        assert_eq!(json["push_borradas"], 1);
        assert_eq!(json["enviados"], 0);
    }

    #[test]
    fn el_informe_se_va_sumando() {
        let mut informe = Informe::default();
        informe.anotar_fallo(&reintentable(), false);
        informe.anotar_fallo(&reintentable(), true);
        informe.anotar_fallo(&permanente(), false);
        assert_eq!((informe.fallidos, informe.permanentes), (2, 1));
    }
}
