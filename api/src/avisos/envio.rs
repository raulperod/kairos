//! Qué hace una pasada del revisor ante un envío fallido (puro: sin D1 ni red).

use crate::avisos::estado::{Problema, Seccion};
use crate::correo::resend::FalloEnvio;
use serde::ser::{Serialize, SerializeStruct, Serializer};

/// Resultado de una pasada: cuántos correos salieron o fallaron y por qué se detuvo, y cuántas
/// notificaciones push (contadas por equipo).
///
/// En JSON, los campos `push_*` solo aparecen si alguno no es cero: sin notificaciones, el JSON
/// es el de la fase 4. `errores_bd` y `problema` aparecen solo si no están en cero o vacíos.
#[derive(Debug, Default)]
pub struct Informe {
    pub enviados: u32,
    /// Fallos pasajeros: el reclamo se soltó y se reintenta en la siguiente pasada. También
    /// los que no se pudieron soltar (se reintentan cuando vence el apartado).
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
    /// Errores de la base de datos en esta pasada.
    pub errores_bd: u32,
    /// El problema más grave de la pasada.
    pub problema: Option<Problema>,
}

/// Con este número de errores de la base en una pasada, la pasada se detiene.
const ERRORES_BD_PARA_DETENER: u32 = 3;

impl Serialize for Informe {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let con_push = self.push_enviados > 0 || self.push_fallidos > 0 || self.push_borradas > 0;
        let total = 5
            + if con_push { 3 } else { 0 }
            + usize::from(self.errores_bd > 0)
            + usize::from(self.problema.is_some());
        let mut campos = s.serialize_struct("Informe", total)?;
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
        if self.errores_bd > 0 {
            campos.serialize_field("errores_bd", &self.errores_bd)?;
        }
        if let Some(problema) = &self.problema {
            campos.serialize_field("problema", &problema.codigo())?;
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
    /// Guarda `problema` si es más grave que el ya anotado.
    pub fn anotar_problema(&mut self, problema: Problema) {
        if self
            .problema
            .is_none_or(|anotado| problema.gravedad() > anotado.gravedad())
        {
            self.problema = Some(problema);
        }
    }

    /// Cuenta un error de la base de datos y dice si la pasada se detiene (al tercero).
    pub fn anotar_error_bd(&mut self, seccion: Seccion) -> bool {
        self.errores_bd += 1;
        self.anotar_problema(Problema::BaseDeDatos(seccion));
        let detener = self.fusible_bd();
        if detener {
            self.anotar_problema(Problema::PasadaDetenida);
        }
        detener
    }

    /// Los errores de la base ya detienen la pasada entera, correos y notificaciones. El tope,
    /// la cuota y la pausa de Resend no: esos son solo del correo.
    pub fn fusible_bd(&self) -> bool {
        self.errores_bd >= ERRORES_BD_PARA_DETENER
    }

    /// Cuenta un envío fallido y dice si la pasada se detiene. `sin_soltar`: había que soltar
    /// el reclamo y D1 no lo permitió ni al reintentar; cuenta (una sola vez) en `fallidos`,
    /// pero no detiene la pasada: el apartado vence solo, y ese error de la base ya lo cuenta
    /// [`anotar_error_bd`](Self::anotar_error_bd) para el fusible.
    pub fn anotar_fallo(&mut self, fallo: &FalloEnvio, sin_soltar: bool) -> bool {
        match fallo {
            FalloEnvio::Cuota(_) => {
                self.por_cuota = true;
                self.anotar_problema(Problema::CuotaResend);
                if sin_soltar {
                    self.fallidos += 1;
                }
                true
            }
            FalloEnvio::Reintentable(_) => {
                self.fallidos += 1;
                false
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
    use crate::avisos::estado::{Problema, Seccion};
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
    fn reintentable_sin_soltar_cuenta_una_vez_y_sigue() {
        let mut informe = Informe::default();
        let detener = informe.anotar_fallo(&reintentable(), true);
        assert!(!detener);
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

    #[test]
    fn gana_el_mas_grave() {
        let mut informe = Informe::default();
        informe.anotar_problema(Problema::TopeDiario);
        informe.anotar_problema(Problema::ClavesVapid);
        informe.anotar_problema(Problema::CuotaResend);
        assert_eq!(informe.problema, Some(Problema::ClavesVapid));
    }

    #[test]
    fn tercer_error_detiene() {
        let mut informe = Informe::default();
        assert!(!informe.anotar_error_bd(Seccion::Previos));
        assert_eq!(
            informe.problema,
            Some(Problema::BaseDeDatos(Seccion::Previos))
        );
        assert!(!informe.anotar_error_bd(Seccion::Resumenes));
        assert!(informe.anotar_error_bd(Seccion::Semanales));
        assert_eq!(informe.errores_bd, 3);
        assert_eq!(informe.problema, Some(Problema::PasadaDetenida));
    }

    #[test]
    fn la_cuota_queda_anotada_como_problema() {
        let mut informe = Informe::default();
        informe.anotar_fallo(&cuota(), false);
        assert_eq!(informe.problema, Some(Problema::CuotaResend));
    }

    #[test]
    fn solo_los_errores_de_la_base_saltan_el_fusible() {
        let mut informe = Informe::default();
        informe.anotar_fallo(&cuota(), false);
        informe.anotar_error_bd(Seccion::Previos);
        informe.anotar_error_bd(Seccion::Previos);
        assert!(!informe.fusible_bd());
        informe.anotar_error_bd(Seccion::Previos);
        assert!(informe.fusible_bd());
    }

    #[test]
    fn informe_sin_campos_nuevos() {
        let sin = serde_json::to_value(Informe::default()).expect("serializa");
        assert_eq!(
            sin,
            serde_json::json!({
                "enviados": 0, "fallidos": 0, "permanentes": 0, "por_tope": false, "por_cuota": false,
            })
        );
        let mut informe = Informe::default();
        informe.anotar_error_bd(Seccion::Resumenes);
        let con = serde_json::to_value(&informe).expect("serializa");
        assert_eq!(con["errores_bd"], 1);
        assert_eq!(con["problema"], "base_de_datos:resumenes");
    }
}
