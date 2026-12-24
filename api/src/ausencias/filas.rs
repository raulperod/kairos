//! Filas de `ausencias` y `suplencias` tal como llegan de D1, y su conversión a lo que usa el
//! cálculo. Un dato que no se puede convertir es `Interno`.

use crate::actividades::cuerpo::fecha_estricta;
use crate::error::{ErrorApi, Resultado};
use chrono::NaiveDate;
use serde::Deserialize;

/// Fila de `ausencias`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaAusencia {
    pub id: i64,
    pub usuario_id: i64,
    pub desde: String,
    pub hasta: String,
    pub estado: String,
    pub nota: Option<String>,
    pub motivo_rechazo: Option<String>,
    pub creada_por: i64,
    pub creada_en: String,
    pub decidida_por: Option<i64>,
    pub decidida_en: Option<String>,
    pub version: i64,
    pub actualizada_en: String,
}

/// Fila de `suplencias`: quién cubre una serie en un tramo de una ausencia.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct FilaSuplencia {
    pub id: i64,
    pub ausencia_id: i64,
    pub serie_id: i64,
    pub suplente_id: i64,
    pub desde: String,
    pub hasta: String,
}

/// Valor de `ausencias.estado`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EstadoAusencia {
    Solicitada,
    Aprobada,
    Rechazada,
    Cancelada,
}

impl EstadoAusencia {
    pub fn desde_texto(texto: &str) -> Option<Self> {
        match texto {
            "solicitada" => Some(Self::Solicitada),
            "aprobada" => Some(Self::Aprobada),
            "rechazada" => Some(Self::Rechazada),
            "cancelada" => Some(Self::Cancelada),
            _ => None,
        }
    }

    pub fn como_texto(self) -> &'static str {
        match self {
            Self::Solicitada => "solicitada",
            Self::Aprobada => "aprobada",
            Self::Rechazada => "rechazada",
            Self::Cancelada => "cancelada",
        }
    }
}

/// Una ausencia aprobada, lista para el cálculo; ambos extremos incluidos.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ausencia {
    pub id: i64,
    pub usuario_id: i64,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
}

/// El tramo de una serie que cubre una suplente; ambos extremos incluidos.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tramo {
    pub ausencia_id: i64,
    pub serie_id: i64,
    pub suplente_id: i64,
    pub desde: NaiveDate,
    pub hasta: NaiveDate,
}

impl TryFrom<&FilaAusencia> for Ausencia {
    type Error = ErrorApi;

    fn try_from(fila: &FilaAusencia) -> Resultado<Ausencia> {
        let corrupta = || ErrorApi::Interno(format!("ausencia {}: fecha ilegible", fila.id));
        Ok(Ausencia {
            id: fila.id,
            usuario_id: fila.usuario_id,
            desde: fecha_estricta(&fila.desde).ok_or_else(corrupta)?,
            hasta: fecha_estricta(&fila.hasta).ok_or_else(corrupta)?,
        })
    }
}

impl TryFrom<&FilaSuplencia> for Tramo {
    type Error = ErrorApi;

    fn try_from(fila: &FilaSuplencia) -> Resultado<Tramo> {
        let corrupta = || ErrorApi::Interno(format!("suplencia {}: fecha ilegible", fila.id));
        Ok(Tramo {
            ausencia_id: fila.ausencia_id,
            serie_id: fila.serie_id,
            suplente_id: fila.suplente_id,
            desde: fecha_estricta(&fila.desde).ok_or_else(corrupta)?,
            hasta: fecha_estricta(&fila.hasta).ok_or_else(corrupta)?,
        })
    }
}

/// Lo cargado de D1, listo para el cálculo: solo las ausencias `aprobada` y solo los tramos de
/// esas ausencias. Las consultas ya filtran así; esto lo asegura también aquí, para que un
/// tramo de una ausencia cancelada o rechazada nunca llegue a la cobertura.
pub fn para_el_calculo(
    ausencias: &[FilaAusencia],
    tramos: &[FilaSuplencia],
) -> Resultado<(Vec<Ausencia>, Vec<Tramo>)> {
    let aprobada = EstadoAusencia::Aprobada.como_texto();
    let ausencias = ausencias
        .iter()
        .filter(|fila| fila.estado == aprobada)
        .map(Ausencia::try_from)
        .collect::<Resultado<Vec<_>>>()?;
    let tramos = tramos
        .iter()
        .filter(|fila| ausencias.iter().any(|a| a.id == fila.ausencia_id))
        .map(Tramo::try_from)
        .collect::<Resultado<Vec<_>>>()?;
    Ok((ausencias, tramos))
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::error::ErrorApi;
    use chrono::NaiveDate;

    fn dia(a: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(a, m, d).unwrap()
    }

    fn ausencia() -> FilaAusencia {
        FilaAusencia {
            id: 7,
            usuario_id: 3,
            desde: "2026-12-28".to_string(),
            hasta: "2027-01-05".to_string(),
            estado: "aprobada".to_string(),
            nota: None,
            motivo_rechazo: None,
            creada_por: 3,
            creada_en: "2026-12-23T18:00:00Z".to_string(),
            decidida_por: Some(1),
            decidida_en: Some("2026-12-23T19:00:00Z".to_string()),
            version: 1,
            actualizada_en: "2026-12-23T19:00:00Z".to_string(),
        }
    }

    fn suplencia() -> FilaSuplencia {
        FilaSuplencia {
            id: 1,
            ausencia_id: 7,
            serie_id: 11,
            suplente_id: 4,
            desde: "2026-12-28".to_string(),
            hasta: "2026-12-31".to_string(),
        }
    }

    #[test]
    fn estado_ida_y_vuelta() {
        for (texto, estado) in [
            ("solicitada", EstadoAusencia::Solicitada),
            ("aprobada", EstadoAusencia::Aprobada),
            ("rechazada", EstadoAusencia::Rechazada),
            ("cancelada", EstadoAusencia::Cancelada),
        ] {
            assert_eq!(EstadoAusencia::desde_texto(texto), Some(estado));
            assert_eq!(estado.como_texto(), texto);
        }
    }

    #[test]
    fn estado_desconocido_es_none() {
        assert_eq!(EstadoAusencia::desde_texto("pendiente"), None);
        assert_eq!(EstadoAusencia::desde_texto("Aprobada"), None);
        assert_eq!(EstadoAusencia::desde_texto(""), None);
    }

    #[test]
    fn ausencia_desde_fila() {
        assert_eq!(
            Ausencia::try_from(&ausencia()),
            Ok(Ausencia {
                id: 7,
                usuario_id: 3,
                desde: dia(2026, 12, 28),
                hasta: dia(2027, 1, 5),
            })
        );
        assert_eq!(
            Tramo::try_from(&suplencia()),
            Ok(Tramo {
                ausencia_id: 7,
                serie_id: 11,
                suplente_id: 4,
                desde: dia(2026, 12, 28),
                hasta: dia(2026, 12, 31),
            })
        );
    }

    #[test]
    fn para_el_calculo_solo_aprobadas_y_sus_tramos() {
        let cancelada = FilaAusencia {
            id: 8,
            estado: "cancelada".to_string(),
            ..ausencia()
        };
        let solicitada = FilaAusencia {
            id: 9,
            estado: "solicitada".to_string(),
            ..ausencia()
        };
        let tramos = [
            suplencia(),
            FilaSuplencia {
                id: 2,
                ausencia_id: 8,
                ..suplencia()
            },
            FilaSuplencia {
                id: 3,
                ausencia_id: 9,
                ..suplencia()
            },
            // De una ausencia que no se cargó.
            FilaSuplencia {
                id: 4,
                ausencia_id: 99,
                ..suplencia()
            },
        ];
        let (ausencias, tramos) =
            para_el_calculo(&[ausencia(), cancelada, solicitada], &tramos).unwrap();
        assert_eq!(ausencias.iter().map(|a| a.id).collect::<Vec<_>>(), [7]);
        assert_eq!(
            tramos,
            [Tramo {
                ausencia_id: 7,
                serie_id: 11,
                suplente_id: 4,
                desde: dia(2026, 12, 28),
                hasta: dia(2026, 12, 31),
            }]
        );
    }

    #[test]
    fn para_el_calculo_vacio_y_fecha_ilegible() {
        assert_eq!(para_el_calculo(&[], &[suplencia()]), Ok((vec![], vec![])));
        let mala = FilaSuplencia {
            hasta: "31/12/2026".to_string(),
            ..suplencia()
        };
        assert!(matches!(
            para_el_calculo(&[ausencia()], &[mala]),
            Err(ErrorApi::Interno(_))
        ));
        // Una ausencia no aprobada con fecha ilegible no se convierte: no entra al cálculo.
        let rechazada = FilaAusencia {
            estado: "rechazada".to_string(),
            desde: "mala".to_string(),
            ..ausencia()
        };
        assert_eq!(para_el_calculo(&[rechazada], &[]), Ok((vec![], vec![])));
    }

    #[test]
    fn fecha_ilegible_es_interno() {
        for mala in ["", "2026-13-01", "2026-1-5", "28/12/2026"] {
            for fila in [
                FilaAusencia {
                    desde: mala.to_string(),
                    ..ausencia()
                },
                FilaAusencia {
                    hasta: mala.to_string(),
                    ..ausencia()
                },
            ] {
                let error = Ausencia::try_from(&fila);
                assert!(
                    matches!(error, Err(ErrorApi::Interno(_))),
                    "{mala}: {error:?}"
                );
            }
            for fila in [
                FilaSuplencia {
                    desde: mala.to_string(),
                    ..suplencia()
                },
                FilaSuplencia {
                    hasta: mala.to_string(),
                    ..suplencia()
                },
            ] {
                let error = Tramo::try_from(&fila);
                assert!(
                    matches!(error, Err(ErrorApi::Interno(_))),
                    "{mala}: {error:?}"
                );
            }
        }
    }
}
