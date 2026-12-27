//! Las actividades de una ausencia: qué series lleva sola la persona y cuántas fechas tienen en
//! el periodo, quién las cubre de hoy en adelante y el resumen de cubiertas y pausadas.

use super::cobertura::titular_de;
use super::filas::{Ausencia, Tramo};
use crate::actividades::filas::{FilaPausa, FilaSerie};
use crate::recurrencia::{Festivos, Regla, Serie, generadas};
use chrono::NaiveDate;
use std::sync::Arc;

/// Una serie de la persona con fechas en el periodo de la ausencia.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActividadAusente {
    pub serie_id: i64,
    /// Fechas que la regla genera en el periodo (sin las de sus pausas propias).
    pub fechas: usize,
    /// Quien la cubre de hoy en adelante (desde `max(desde, hoy)`); `None` si queda pausada o la
    /// ausencia ya terminó.
    pub suplente_id: Option<i64>,
    /// La suplente de hoy en adelante tiene una ausencia aprobada que se cruza con su tramo: en
    /// esos días no cubre.
    pub suplencia_no_aplica: bool,
    /// Tiene algún tramo en la ausencia, de cualquier día.
    pub con_tramo: bool,
}

/// Las actividades de una ausencia.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Actividades {
    /// Por id de serie.
    pub con_fechas: Vec<ActividadAusente>,
    /// Las que lleva sola, vigentes en el periodo, pero sin fechas en él.
    pub sin_fechas: usize,
}

impl Actividades {
    /// `(cubiertas, pausadas)`: con fechas en el periodo, las que tienen algún tramo y las demás.
    pub fn resumen(&self) -> (usize, usize) {
        let cubiertas = self.con_fechas.iter().filter(|a| a.con_tramo).count();
        (cubiertas, self.con_fechas.len() - cubiertas)
    }

    /// `(cubiertas, pausadas)` si de hoy en adelante cubren `series` (las de las suplencias
    /// pedidas): para la bitácora al guardar.
    pub fn resumen_con(&self, series: &[i64]) -> (usize, usize) {
        let cubiertas = self
            .con_fechas
            .iter()
            .filter(|a| series.contains(&a.serie_id))
            .count();
        (cubiertas, self.con_fechas.len() - cubiertas)
    }
}

/// Las actividades de la ausencia, de entre `series` (con su `a_cargo`) y sus `pausas` reales.
/// Solo cuentan las que lleva sola la persona (`cobertura::titular_de`). `tramos` son los de la
/// ausencia y `aprobadas`, las ausencias aprobadas de las suplentes. Una serie que no se puede
/// convertir se omite.
///
/// Devuelve también las afectadas: los ids de todas las que lleva sola y están vigentes en el
/// periodo, con fechas en él o sin ellas (ambas se pueden cubrir).
pub fn actividades(
    ausencia: &Ausencia,
    series: &[FilaSerie],
    pausas: &[FilaPausa],
    festivos: &Arc<Festivos>,
    tramos: &[Tramo],
    aprobadas: &[Ausencia],
    hoy: NaiveDate,
) -> (Actividades, Vec<i64>) {
    let inicio = ausencia.desde.max(hoy);
    let mut con_fechas = Vec::new();
    let mut afectadas = Vec::new();
    let mut sin_fechas = 0;
    let mut ordenadas: Vec<&FilaSerie> = series.iter().collect();
    ordenadas.sort_by_key(|s| s.id);
    ordenadas.dedup_by_key(|s| s.id);
    for serie in ordenadas {
        if titular_de(serie) != Some(ausencia.usuario_id) {
            continue;
        }
        let propias: Vec<&FilaPausa> = pausas.iter().filter(|p| p.serie_id == serie.id).collect();
        let Ok(motor) = serie.serie(&propias, festivos) else {
            continue;
        };
        let vigente = motor.fecha_inicio <= ausencia.hasta
            && (motor.fecha_fin.is_none_or(|fin| fin >= ausencia.desde)
                || toca_despues_del_fin(&motor, ausencia))
            && !(motor.regla == Regla::Unica && motor.fecha_inicio < ausencia.desde);
        if !vigente {
            continue;
        }
        afectadas.push(serie.id);
        let cuantas = generadas(&motor, ausencia.desde, ausencia.hasta).len();
        if cuantas == 0 {
            sin_fechas += 1;
            continue;
        }
        let de_la_serie = tramos
            .iter()
            .filter(|t| t.ausencia_id == ausencia.id && t.serie_id == serie.id);
        // El primer tramo que llega a `inicio`, aunque empiece después: un corte de la serie
        // deja a la nueva con su tramo desde el día del corte.
        let vigente = de_la_serie
            .clone()
            .filter(|t| inicio <= t.hasta && inicio <= ausencia.hasta)
            .min_by_key(|t| t.desde);
        let suplencia_no_aplica = vigente.is_some_and(|t| {
            let desde = t.desde.max(inicio);
            aprobadas
                .iter()
                .any(|a| a.usuario_id == t.suplente_id && a.desde <= t.hasta && desde <= a.hasta)
        });
        con_fechas.push(ActividadAusente {
            serie_id: serie.id,
            fechas: cuantas,
            suplente_id: vigente.map(|t| t.suplente_id),
            suplencia_no_aplica,
            con_tramo: de_la_serie.clone().next().is_some(),
        });
    }
    (
        Actividades {
            con_fechas,
            sin_fechas,
        },
        afectadas,
    )
}

/// Si alguna fecha de una serie ya terminada pasó a un día de la ausencia (sin mirar sus pausas).
fn toca_despues_del_fin(serie: &Serie, ausencia: &Ausencia) -> bool {
    let sin_pausas = Serie {
        pausas: Vec::new(),
        ..serie.clone()
    };
    !generadas(&sin_pausas, ausencia.desde, ausencia.hasta).is_empty()
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::actividades::pruebas_vista::{a_cargo_de_una, f, fila};

    const ANA: i64 = 7;
    const IVAN: i64 = 8;

    fn ausencia(desde: &str, hasta: &str) -> Ausencia {
        Ausencia {
            id: 1,
            usuario_id: ANA,
            desde: f(desde),
            hasta: f(hasta),
        }
    }

    fn tramo(serie_id: i64, suplente_id: i64, desde: &str, hasta: &str) -> Tramo {
        Tramo {
            ausencia_id: 1,
            serie_id,
            suplente_id,
            desde: f(desde),
            hasta: f(hasta),
        }
    }

    /// Diaria de Ana desde el 1 de noviembre (la `fila` de las pruebas de la vista).
    fn de_ana(id: i64) -> FilaSerie {
        fila(id)
    }

    #[test]
    fn cuenta_fechas_y_suplente_de_hoy_en_adelante() {
        let semanal = FilaSerie {
            regla_tipo: "semanal".to_string(),
            // Solo lunes.
            regla_dias_semana: Some(1),
            ..de_ana(2)
        };
        let de_ivan = FilaSerie {
            a_cargo: a_cargo_de_una(IVAN, "Iván", Some(4)),
            ..de_ana(3)
        };
        let tramos = [
            tramo(1, IVAN, "2026-12-07", "2026-12-08"),
            tramo(1, 9, "2026-12-09", "2026-12-11"),
        ];
        let (lista, afectadas) = actividades(
            &ausencia("2026-12-07", "2026-12-11"),
            &[semanal, de_ana(1), de_ivan],
            &[],
            &Arc::default(),
            &tramos,
            &[],
            f("2026-12-09"),
        );
        assert_eq!(afectadas, vec![1, 2]);
        assert_eq!(lista.sin_fechas, 0);
        assert_eq!(
            lista.con_fechas,
            vec![
                ActividadAusente {
                    serie_id: 1,
                    fechas: 5,
                    suplente_id: Some(9),
                    suplencia_no_aplica: false,
                    con_tramo: true,
                },
                ActividadAusente {
                    serie_id: 2,
                    fechas: 1,
                    suplente_id: None,
                    suplencia_no_aplica: false,
                    con_tramo: false,
                },
            ]
        );
        assert_eq!(lista.resumen(), (1, 1));
        assert_eq!(lista.resumen_con(&[2]), (1, 1));
        assert_eq!(lista.resumen_con(&[1, 2]), (2, 0));
    }

    #[test]
    fn el_tramo_que_empieza_despues_de_hoy_es_el_de_hoy_en_adelante() {
        // Un corte dejó a la serie 1 (la nueva) con su tramo desde el 10; hoy es el 8.
        let tramos = [tramo(1, IVAN, "2026-12-10", "2026-12-11")];
        let caso = |hoy: &str, desde: &str| {
            actividades(
                &ausencia(desde, "2026-12-11"),
                &[de_ana(1)],
                &[],
                &Arc::default(),
                &tramos,
                &[],
                f(hoy),
            )
            .0
            .con_fechas[0]
                .suplente_id
        };
        // En curso y sin empezar.
        assert_eq!(caso("2026-12-08", "2026-12-07"), Some(IVAN));
        assert_eq!(caso("2026-12-01", "2026-12-07"), Some(IVAN));
    }

    #[test]
    fn sin_fechas_compartidas_y_terminadas() {
        // Pausada todo el periodo: sin fechas, pero se puede cubrir.
        let pausa = FilaPausa {
            id: 5,
            serie_id: 1,
            desde: "2026-12-01".to_string(),
            hasta: None,
        };
        let terminada = FilaSerie {
            fecha_fin: Some("2026-11-30".to_string()),
            ..de_ana(2)
        };
        let unica_vieja = FilaSerie {
            regla_tipo: "unica".to_string(),
            regla_intervalo: None,
            ..de_ana(3)
        };
        let eliminada = FilaSerie {
            eliminada_en: Some("2026-11-20T00:00:00Z".to_string()),
            ..de_ana(4)
        };
        let de_equipo = FilaSerie {
            para_equipo: 1,
            ..de_ana(5)
        };
        let (lista, afectadas) = actividades(
            &ausencia("2026-12-07", "2026-12-11"),
            &[de_ana(1), terminada, unica_vieja, eliminada, de_equipo],
            &[pausa],
            &Arc::default(),
            &[],
            &[],
            f("2026-12-01"),
        );
        assert_eq!(afectadas, vec![1]);
        assert_eq!(lista.sin_fechas, 1);
        assert!(lista.con_fechas.is_empty());
        assert_eq!(lista.resumen(), (0, 0));
    }

    #[test]
    fn la_ultima_puede_tocar_despues_del_fin() {
        // Termina el sábado 15 de mayo de 2027, pero esa fecha toca el lunes 17.
        let serie = |fin: &str| FilaSerie {
            regla_tipo: "mensual_dia".to_string(),
            regla_dia_mes: Some(15),
            fecha_inicio: "2027-01-01".to_string(),
            fecha_fin: Some(fin.to_string()),
            si_no_habil: "siguiente".to_string(),
            ..de_ana(1)
        };
        let caso = |fin: &str, pausas: &[FilaPausa]| {
            actividades(
                &ausencia("2027-05-17", "2027-05-21"),
                &[serie(fin)],
                pausas,
                &Arc::default(),
                &[],
                &[],
                f("2027-05-10"),
            )
        };
        let (lista, afectadas) = caso("2027-05-15", &[]);
        assert_eq!(afectadas, vec![1]);
        assert_eq!(lista.con_fechas.len(), 1);
        assert_eq!(lista.con_fechas[0].fechas, 1);
        // Una que terminó antes de esa fecha no cuenta.
        let (lista, afectadas) = caso("2027-05-14", &[]);
        assert!(afectadas.is_empty());
        assert_eq!((lista.con_fechas.len(), lista.sin_fechas), (0, 0));
        // Con ese lunes en pausa sigue vigente, sin fechas.
        let pausa = FilaPausa {
            id: 5,
            serie_id: 1,
            desde: "2027-05-17".to_string(),
            hasta: Some("2027-05-17".to_string()),
        };
        let (lista, afectadas) = caso("2027-05-15", &[pausa]);
        assert_eq!(afectadas, vec![1]);
        assert_eq!(lista.sin_fechas, 1);
    }

    #[test]
    fn suplente_ausente_no_aplica() {
        let tramos = [tramo(1, IVAN, "2026-12-07", "2026-12-11")];
        let de_ivan = |desde: &str, hasta: &str| Ausencia {
            id: 2,
            usuario_id: IVAN,
            desde: f(desde),
            hasta: f(hasta),
        };
        let caso = |aprobadas: &[Ausencia], hoy: &str| {
            actividades(
                &ausencia("2026-12-07", "2026-12-11"),
                &[de_ana(1)],
                &[],
                &Arc::default(),
                &tramos,
                aprobadas,
                f(hoy),
            )
            .0
            .con_fechas[0]
                .suplencia_no_aplica
        };
        assert!(caso(&[de_ivan("2026-12-11", "2026-12-15")], "2026-12-01"));
        assert!(!caso(&[de_ivan("2026-12-12", "2026-12-15")], "2026-12-01"));
        // Ya pasó: de hoy en adelante no se cruza.
        assert!(!caso(&[de_ivan("2026-12-07", "2026-12-08")], "2026-12-09"));
        // La ausencia ya terminó: sin suplente de hoy en adelante.
        let terminada = actividades(
            &ausencia("2026-12-07", "2026-12-11"),
            &[de_ana(1)],
            &[],
            &Arc::default(),
            &tramos,
            &[],
            f("2026-12-12"),
        )
        .0;
        assert_eq!(terminada.con_fechas[0].suplente_id, None);
        assert!(terminada.con_fechas[0].con_tramo);
    }
}
