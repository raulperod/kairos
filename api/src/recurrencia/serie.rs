//! Serie de recurrencia: una regla con su vigencia, pausas y política de arrastre.

use super::generar::proximas;
use super::habiles::{Festivos, SiNoHabil};
use super::regla::{ErrorRegla, PLAZO_MAXIMO, Regla, plazo_maximo};
use chrono::{Days, NaiveDate};
use std::collections::BTreeMap;
use std::sync::Arc;

/// Las fechas ya resueltas de una serie: original → el día en que tocaba al resolverla.
///
/// Una resuelta no se recalcula: toca en ese día aunque la lista de festivos cambie, y ahí ocupa el
/// lugar de las que lleguen de otro.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Resueltas {
    dias: BTreeMap<NaiveDate, NaiveDate>,
    /// Si alguna tocaba en otro día que el de la regla.
    movidas: bool,
}

impl Resueltas {
    pub fn de(dias: impl IntoIterator<Item = (NaiveDate, NaiveDate)>) -> Resueltas {
        let dias: BTreeMap<NaiveDate, NaiveDate> = dias.into_iter().collect();
        let movidas = dias.iter().any(|(original, dia)| original != dia);
        Resueltas { dias, movidas }
    }

    /// El día en que tocaba esa original, si ya está resuelta.
    pub(super) fn dia(&self, original: NaiveDate) -> Option<NaiveDate> {
        self.dias.get(&original).copied()
    }

    /// Si alguna tocaba en otro día que el de la regla.
    pub(super) fn hay_movidas(&self) -> bool {
        self.movidas
    }

    /// Si alguna original de [desde, hasta] tocaba en otro día.
    pub(super) fn movida_entre(&self, desde: NaiveDate, hasta: NaiveDate) -> bool {
        self.movidas
            && desde <= hasta
            && self
                .dias
                .range(desde..=hasta)
                .any(|(original, dia)| original != dia)
    }
}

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
    /// Días para terminar cada ocurrencia, contando el de su fecha efectiva (1 a 31).
    pub plazo_dias: u32,
    /// Qué pasa con una fecha que cae en día no hábil.
    pub si_no_habil: SiNoHabil,
    /// La lista de festivos, compartida entre las series de una misma carga.
    pub festivos: Arc<Festivos>,
    /// Las que ya se resolvieron, que no se mueven. Una serie nueva no tiene ninguna.
    pub resueltas: Arc<Resueltas>,
}

/// Motivo por el que un plazo no es válido para la serie.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorPlazo {
    /// Fuera de 1 a 31 días.
    FueraDeRango,
    /// Alcanza la siguiente fecha de la regla; `siguiente` es la segunda fecha que genera desde
    /// el inicio (la que chocaría con el plazo de la primera), `None` si no hay.
    MayorQueElHueco {
        maximo: u32,
        siguiente: Option<NaiveDate>,
    },
}

impl Serie {
    /// Crea la serie, sin festivos y con `Igual`; `RangoInvalido` si el fin es anterior al inicio
    /// o una pausa termina antes de empezar.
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
            plazo_dias: 1,
            si_no_habil: SiNoHabil::Igual,
            festivos: Arc::default(),
            resueltas: Arc::default(),
        })
    }

    /// La misma serie con `plazo_dias` días para terminar cada ocurrencia. `FueraDeRango` si no
    /// está entre 1 y 31; `MayorQueElHueco` si alcanza la siguiente fecha de la regla.
    pub fn con_plazo(self, plazo_dias: u32) -> Result<Serie, ErrorPlazo> {
        if !(1..=PLAZO_MAXIMO).contains(&plazo_dias) {
            return Err(ErrorPlazo::FueraDeRango);
        }
        let maximo = plazo_maximo(&self.regla);
        if plazo_dias > maximo {
            // La segunda fecha desde el inicio: la que chocaría con el plazo de la primera.
            let siguiente = proximas(&self, self.fecha_inicio, 2)
                .get(1)
                .map(|g| g.original);
            return Err(ErrorPlazo::MayorQueElHueco { maximo, siguiente });
        }
        Ok(Serie { plazo_dias, ..self })
    }

    /// La misma serie con lo que hace en día no hábil y la lista de festivos.
    pub fn con_habiles(self, si_no_habil: SiNoHabil, festivos: Arc<Festivos>) -> Serie {
        Serie {
            si_no_habil,
            festivos,
            ..self
        }
    }

    /// La misma serie con las fechas que ya se resolvieron.
    pub fn con_resueltas(self, resueltas: Arc<Resueltas>) -> Serie {
        Serie { resueltas, ..self }
    }

    /// Último día para terminar una ocurrencia con esa fecha efectiva (días naturales).
    pub fn vence(&self, fecha_efectiva: NaiveDate) -> NaiveDate {
        let extra = u64::from(self.plazo_dias.saturating_sub(1));
        fecha_efectiva
            .checked_add_days(Days::new(extra))
            .unwrap_or(NaiveDate::MAX)
    }
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::recurrencia::regla::DiasSemana;
    use crate::recurrencia::util_pruebas::f;
    use chrono::Weekday;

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
    fn con_plazo_valida() {
        let unica = Serie::nueva(Regla::Unica, f("2026-11-09"), None, vec![], true).unwrap();
        for plazo in [0, 32] {
            assert_eq!(
                unica.clone().con_plazo(plazo).err(),
                Some(ErrorPlazo::FueraDeRango)
            );
        }
        let lunes = Serie::nueva(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            f("2026-11-09"),
            None,
            vec![],
            true,
        )
        .unwrap();
        assert_eq!(
            lunes.clone().con_plazo(8).err(),
            Some(ErrorPlazo::MayorQueElHueco {
                maximo: 7,
                siguiente: Some(f("2026-11-16")),
            })
        );
        assert_eq!(lunes.con_plazo(7).map(|s| s.plazo_dias), Ok(7));
    }

    #[test]
    fn siguiente_es_la_que_choca_aunque_el_inicio_no_se_genere() {
        // Lunes desde el martes 10: la primera es el lunes 16 y la que choca, el 23.
        let desde_martes = Serie::nueva(
            Regla::Semanal {
                intervalo: 1,
                dias: DiasSemana::de(&[Weekday::Mon]),
            },
            f("2026-11-10"),
            None,
            vec![],
            true,
        )
        .unwrap();
        assert_eq!(
            desde_martes.con_plazo(8).err(),
            Some(ErrorPlazo::MayorQueElHueco {
                maximo: 7,
                siguiente: Some(f("2026-11-23")),
            })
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

    #[test]
    fn siguiente_es_la_fecha_de_la_regla_aunque_se_mueva() {
        // El 15 de mayo de 2027 es sábado y pasa al 17.
        let regla = Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        };
        let s = Serie::nueva(regla, f("2027-04-01"), None, vec![], true)
            .unwrap()
            .con_habiles(SiNoHabil::Siguiente, Arc::default());
        assert_eq!(
            s.con_plazo(29).err(),
            Some(ErrorPlazo::MayorQueElHueco {
                maximo: 28,
                siguiente: Some(f("2027-05-15")),
            })
        );
    }
}
