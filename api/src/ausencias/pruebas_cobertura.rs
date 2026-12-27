//! La cobertura al vuelo: qué queda pausado y qué cubre una suplente.

use super::cobertura::{Cobertura, cubre_alguna};
use super::filas::{Ausencia, Tramo};
use crate::actividades::a_cargo::{ACargo, ResponsableSerie};
use crate::actividades::filas::{FilaOcurrencia, FilaPausa, FilaSerie};
use crate::actividades::pruebas_vista::{a_cargo_de_una, f, fila, ocurrencia};
use std::sync::Arc;

const ANA: i64 = 7;
const IVAN: i64 = 8;

/// De diciembre de 2026.
fn dic(dia: u32) -> chrono::NaiveDate {
    f(&format!("2026-12-{dia:02}"))
}

fn ausencia(id: i64, usuario_id: i64, desde: u32, hasta: u32) -> Ausencia {
    Ausencia {
        id,
        usuario_id,
        desde: dic(desde),
        hasta: dic(hasta),
    }
}

/// Iván cubre la serie 1 en esos días de la ausencia 1.
fn cubre_ivan(desde: u32, hasta: u32) -> Tramo {
    Tramo {
        ausencia_id: 1,
        serie_id: 1,
        suplente_id: IVAN,
        desde: dic(desde),
        hasta: dic(hasta),
    }
}

fn pausa(desde: u32, hasta: u32) -> FilaPausa {
    FilaPausa {
        id: 0,
        serie_id: 1,
        desde: format!("2026-12-{desde:02}"),
        hasta: Some(format!("2026-12-{hasta:02}")),
    }
}

/// La serie 1 no tiene titular, ni pausas, ni suplente en todo diciembre.
fn no_afectada(cobertura: &Cobertura) -> bool {
    cobertura.titular(1).is_none()
        && cobertura.pausas_virtuales(1).is_empty()
        && (1..=31).all(|d| cobertura.suplente(1, dic(d)).is_none())
}

fn de_ana_e_ivan() -> FilaSerie {
    let persona = |id, nombre: &str| ResponsableSerie {
        id,
        nombre: nombre.to_string(),
        equipo_id: Some(4),
    };
    FilaSerie {
        a_cargo: Some(ACargo::Personas(vec![
            persona(ANA, "Ana"),
            persona(IVAN, "Iván"),
        ])),
        ..fila(1)
    }
}

#[test]
fn sin_ausencias_no_cambia_nada() {
    let cobertura = Cobertura::calcular(&[fila(1)], &[], &[cubre_ivan(5, 16)]);
    assert!(no_afectada(&cobertura));
    assert_eq!(cobertura.ausente_hasta(ANA, dic(10)), None);
}

#[test]
fn ausencia_sin_tramos_es_pausa_entera() {
    let cobertura = Cobertura::calcular(&[fila(1)], &[ausencia(1, ANA, 5, 16)], &[]);
    assert_eq!(cobertura.titular(1), Some(ANA));
    assert_eq!(cobertura.pausas_virtuales(1), vec![pausa(5, 16)]);
    assert_eq!(cobertura.suplente(1, dic(10)), None);
    // De una serie que no se le pasó no sabe nada.
    assert!(cobertura.pausas_virtuales(2).is_empty());
    assert_eq!(cobertura.titular(2), None);
}

#[test]
fn tramo_parcial_deja_pausa_en_lo_demas() {
    let cobertura = Cobertura::calcular(
        &[fila(1)],
        &[ausencia(1, ANA, 5, 16)],
        &[cubre_ivan(10, 16)],
    );
    assert_eq!(cobertura.pausas_virtuales(1), vec![pausa(5, 9)]);
    for d in 10..=16 {
        assert_eq!(cobertura.suplente(1, dic(d)), Some(IVAN), "día {d}");
    }
    for d in [4, 5, 9, 17] {
        assert_eq!(cobertura.suplente(1, dic(d)), None, "día {d}");
    }
}

#[test]
fn las_pausas_salen_en_orden_y_se_unen_los_dias_seguidos() {
    // Dos ausencias pegadas (5..8 y 9..12) y otra suelta, en desorden; el tramo parte la suelta.
    let cobertura = Cobertura::calcular(
        &[fila(1)],
        &[
            ausencia(3, ANA, 20, 26),
            ausencia(2, ANA, 9, 12),
            ausencia(1, ANA, 5, 8),
        ],
        &[Tramo {
            ausencia_id: 3,
            ..cubre_ivan(22, 23)
        }],
    );
    assert_eq!(
        cobertura.pausas_virtuales(1),
        vec![pausa(5, 12), pausa(20, 21), pausa(24, 26)]
    );
}

#[test]
fn un_tramo_fuera_de_la_ausencia_no_cubre() {
    let cobertura =
        Cobertura::calcular(&[fila(1)], &[ausencia(1, ANA, 5, 16)], &[cubre_ivan(1, 31)]);
    assert_eq!(cobertura.suplente(1, dic(4)), None);
    assert_eq!(cobertura.suplente(1, dic(17)), None);
    assert_eq!(cobertura.suplente(1, dic(5)), Some(IVAN));
    assert!(cobertura.pausas_virtuales(1).is_empty());
}

#[test]
fn tramo_de_otra_titular_no_aplica() {
    // La serie era de Ana y ahora es de Iván; las dos ausencias son de las mismas fechas.
    let de_ivan = FilaSerie {
        a_cargo: a_cargo_de_una(IVAN, "Iván", Some(4)),
        ..fila(1)
    };
    let de_ana = Tramo {
        suplente_id: 9,
        ..cubre_ivan(5, 16)
    };
    let cobertura = Cobertura::calcular(
        &[de_ivan],
        &[ausencia(1, ANA, 5, 16), ausencia(2, IVAN, 5, 16)],
        &[de_ana],
    );
    assert_eq!(cobertura.titular(1), Some(IVAN));
    assert_eq!(cobertura.pausas_virtuales(1), vec![pausa(5, 16)]);
    assert!((5..=16).all(|d| cobertura.suplente(1, dic(d)).is_none()));
}

#[test]
fn serie_compartida_no_se_afecta() {
    let cobertura = Cobertura::calcular(
        &[de_ana_e_ivan()],
        &[ausencia(1, ANA, 5, 16)],
        &[cubre_ivan(5, 16)],
    );
    assert!(no_afectada(&cobertura));
}

#[test]
fn serie_de_equipo_no_se_afecta() {
    let de_equipo = FilaSerie {
        para_equipo: 1,
        a_cargo: Some(ACargo::Equipo {
            id: 3,
            nombre: "Soporte".to_string(),
        }),
        ..fila(1)
    };
    let cobertura = Cobertura::calcular(&[de_equipo], &[ausencia(1, ANA, 5, 16)], &[]);
    assert!(no_afectada(&cobertura));
}

#[test]
fn serie_sin_a_cargo_cargado_no_se_afecta() {
    let sin_cargar = FilaSerie {
        a_cargo: None,
        ..fila(1)
    };
    let cobertura = Cobertura::calcular(&[sin_cargar], &[ausencia(1, ANA, 5, 16)], &[]);
    assert!(no_afectada(&cobertura));
}

#[test]
fn suplente_ausente_esos_dias_se_vuelve_pausa() {
    let cobertura = Cobertura::calcular(
        &[fila(1)],
        &[ausencia(1, ANA, 5, 16), ausencia(2, IVAN, 8, 10)],
        &[cubre_ivan(5, 16)],
    );
    assert_eq!(cobertura.pausas_virtuales(1), vec![pausa(8, 10)]);
    assert_eq!(cobertura.suplente(1, dic(7)), Some(IVAN));
    assert_eq!(cobertura.suplente(1, dic(8)), None);
    assert_eq!(cobertura.suplente(1, dic(10)), None);
    assert_eq!(cobertura.suplente(1, dic(11)), Some(IVAN));
}

#[test]
fn ausente_hasta_solo_si_hoy_esta_dentro() {
    let cobertura = Cobertura::calcular(&[], &[ausencia(1, ANA, 5, 16)], &[]);
    assert_eq!(cobertura.ausente_hasta(ANA, dic(4)), None);
    assert_eq!(cobertura.ausente_hasta(ANA, dic(5)), Some(dic(16)));
    assert_eq!(cobertura.ausente_hasta(ANA, dic(16)), Some(dic(16)));
    assert_eq!(cobertura.ausente_hasta(ANA, dic(17)), None);
    assert_eq!(cobertura.ausente_hasta(IVAN, dic(10)), None);
}

#[test]
fn cobertura_serie_deja_de_ser_individual() {
    let ausencias = [ausencia(1, ANA, 5, 16)];
    let tramos = [cubre_ivan(10, 16)];
    let antes = Cobertura::calcular(&[fila(1)], &ausencias, &tramos);
    assert_eq!(antes.titular(1), Some(ANA));

    let con_otro_responsable = Cobertura::calcular(&[de_ana_e_ivan()], &ausencias, &tramos);
    assert!(no_afectada(&con_otro_responsable));

    let eliminada = FilaSerie {
        eliminada_en: Some("2026-12-08T18:00:00Z".to_string()),
        ..fila(1)
    };
    assert!(no_afectada(&Cobertura::calcular(
        &[eliminada],
        &ausencias,
        &tramos
    )));
}

#[test]
fn cobertura_titular_cambia_de_equipo() {
    // La serie sigue siendo del equipo 3; Ana ya está en el 9, o en ninguno.
    for equipo in [Some(9), None] {
        let mudada = FilaSerie {
            a_cargo: a_cargo_de_una(ANA, "Ana", equipo),
            ..fila(1)
        };
        let cobertura =
            Cobertura::calcular(&[mudada], &[ausencia(1, ANA, 5, 16)], &[cubre_ivan(10, 16)]);
        assert_eq!(cobertura.titular(1), Some(ANA));
        assert_eq!(cobertura.pausas_virtuales(1), vec![pausa(5, 9)]);
        assert_eq!(cobertura.suplente(1, dic(12)), Some(IVAN));
    }
}

#[test]
fn cubre_alguna_por_el_dia_en_que_toca() {
    // El 15 de mayo de 2027 es sábado: toca el lunes 17.
    let serie = FilaSerie {
        regla_tipo: "mensual_dia".to_string(),
        regla_dia_mes: Some(15),
        fecha_inicio: "2027-01-01".to_string(),
        si_no_habil: "siguiente".to_string(),
        ..fila(1)
    };
    let pospuesta = |serie_id| FilaOcurrencia {
        fecha_nueva: Some("2027-08-02".to_string()),
        ..ocurrencia(serie_id, "2027-05-15", "pospuesta")
    };
    let caso = |filas: &[FilaOcurrencia], desde: &str, hasta: &str| {
        let tramos = [Tramo {
            ausencia_id: 1,
            serie_id: 1,
            suplente_id: IVAN,
            desde: f(desde),
            hasta: f(hasta),
        }];
        cubre_alguna(&serie, filas, &tramos, &Arc::default())
    };
    assert!(caso(&[pospuesta(1)], "2027-05-17", "2027-05-21"));
    // El tramo del sábado no la cubre, aunque contenga su fecha original.
    assert!(!caso(&[pospuesta(1)], "2027-05-13", "2027-05-16"));
    assert!(!caso(&[pospuesta(2)], "2027-05-17", "2027-05-21"));
    assert!(!caso(&[], "2027-05-17", "2027-05-21"));
}
