//! Serie de recurrencia: una regla con su vigencia, pausas y política de arrastre.

use super::regla::{ErrorRegla, Regla};
use chrono::NaiveDate;

/// Periodo en que la serie no genera fechas; `hasta` en `None` es pausa indefinida.
#[derive(Debug, Clone, PartialEq)]
pub struct Pausa {
    pub desde: NaiveDate,
    pub hasta: Option<NaiveDate>,
}

/// Regla de recurrencia con fechas de vigencia, pausas y arrastre de pendientes.
#[derive(Debug, Clone, PartialEq)]
pub struct Serie {
    pub regla: Regla,
    pub fecha_inicio: NaiveDate,
    pub fecha_fin: Option<NaiveDate>,
    pub pausas: Vec<Pausa>,
    pub arrastrar: bool,
}

impl Serie {
    /// Crea la serie; `RangoInvalido` si el fin es anterior al inicio o una pausa termina antes de empezar.
    pub fn nueva(
        regla: Regla,
        fecha_inicio: NaiveDate,
        fecha_fin: Option<NaiveDate>,
        pausas: Vec<Pausa>,
        arrastrar: bool,
    ) -> Result<Serie, ErrorRegla> {
        if fecha_fin.is_some_and(|fin| fin < fecha_inicio) {
            return Err(ErrorRegla::RangoInvalido);
        }
        if pausas.iter().any(|p| p.hasta.is_some_and(|h| h < p.desde)) {
            return Err(ErrorRegla::RangoInvalido);
        }
        Ok(Serie {
            regla,
            fecha_inicio,
            fecha_fin,
            pausas,
            arrastrar,
        })
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::util_pruebas::f;

    #[test]
    fn pausa_invertida_es_invalida() {
        let pausa = Pausa {
            desde: f("2026-11-10"),
            hasta: Some(f("2026-11-09")),
        };
        assert_eq!(
            Serie::nueva(Regla::Unica, f("2026-11-01"), None, vec![pausa], true).err(),
            Some(ErrorRegla::RangoInvalido)
        );
    }

    #[test]
    fn serie_valida_se_crea() {
        let pausa = Pausa {
            desde: f("2026-11-10"),
            hasta: None,
        };
        assert!(
            Serie::nueva(
                Regla::Unica,
                f("2026-11-10"),
                Some(f("2026-11-10")),
                vec![pausa],
                true
            )
            .is_ok()
        );
    }
}
