use super::filas::{Ausencia, Tramo};
use super::reglas::*;
use crate::entrada::validacion;
use crate::error::Resultado;
use chrono::NaiveDate;

fn dia(d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(2027, 1, d).unwrap()
}

fn mas(fecha: NaiveDate, dias: i64) -> NaiveDate {
    fecha + chrono::Duration::days(dias)
}

fn ausencia(desde: u32, hasta: u32) -> Ausencia {
    Ausencia {
        id: 1,
        usuario_id: 3,
        desde: dia(desde),
        hasta: dia(hasta),
    }
}

fn tramo(serie_id: i64, suplente_id: i64, desde: u32, hasta: u32) -> Tramo {
    Tramo {
        ausencia_id: 1,
        serie_id,
        suplente_id,
        desde: dia(desde),
        hasta: dia(hasta),
    }
}

const ANTES: &str = "La ausencia no puede empezar antes de hoy";
const DURACION: &str = "La ausencia debe durar de 1 a 90 días";
const ENCIMADA: &str = "Ya hay una ausencia en esas fechas";
const INICIO: &str = "Una ausencia que ya empezó no puede cambiar su inicio";
const ACORTAR: &str = "Una ausencia que ya empezó solo se puede acortar";

// ---------- Periodo ----------

#[test]
fn periodo_de_un_dia_hoy_vale() {
    assert_eq!(validar_periodo(dia(5), dia(5), dia(5)), Ok(()));
}

#[test]
fn periodo_de_90_dias_vale() {
    assert_eq!(validar_periodo(dia(5), mas(dia(5), 89), dia(5)), Ok(()));
}

#[test]
fn periodo_de_91_dias_falla_en_hasta() {
    assert_eq!(
        validar_periodo(dia(5), mas(dia(5), 90), dia(5)),
        Err(validacion(DURACION, "hasta"))
    );
}

#[test]
fn periodo_que_empieza_ayer_falla_en_desde() {
    assert_eq!(
        validar_periodo(dia(4), dia(8), dia(5)),
        Err(validacion(ANTES, "desde"))
    );
}

#[test]
fn hasta_antes_de_desde_falla_en_hasta() {
    assert_eq!(
        validar_periodo(dia(8), dia(7), dia(5)),
        Err(validacion(DURACION, "hasta"))
    );
}

// ---------- Encimarse ----------

#[test]
fn encimada_por_un_dia_falla() {
    let otras = [(dia(5), dia(10))];
    let error = Err(validacion(ENCIMADA, "desde"));
    assert_eq!(sin_encimarse(dia(10), dia(12), &otras), error);
    assert_eq!(sin_encimarse(dia(2), dia(5), &otras), error);
}

#[test]
fn pegada_sin_cruzarse_vale() {
    let otras = [(dia(5), dia(9))];
    assert_eq!(sin_encimarse(dia(10), dia(12), &otras), Ok(()));
    assert_eq!(sin_encimarse(dia(2), dia(4), &otras), Ok(()));
}

// ---------- Edición ----------

#[test]
fn edicion_sin_empezar_se_valida_como_nueva() {
    let actual = ausencia(10, 12);
    assert_eq!(validar_edicion(&actual, dia(6), dia(20), dia(5)), Ok(()));
    assert_eq!(
        validar_edicion(&actual, dia(4), dia(12), dia(5)),
        Err(validacion(ANTES, "desde"))
    );
}

#[test]
fn edicion_empezada_no_cambia_inicio() {
    // Empezada hoy y antes de hoy.
    for hoy in [dia(5), dia(7)] {
        assert_eq!(
            validar_edicion(&ausencia(5, 15), dia(6), dia(15), hoy),
            Err(validacion(INICIO, "desde"))
        );
    }
}

#[test]
fn edicion_empezada_solo_acorta() {
    let actual = ausencia(5, 15);
    let error = Err(validacion(ACORTAR, "hasta"));
    assert_eq!(validar_edicion(&actual, dia(5), dia(16), dia(10)), error);
    assert_eq!(validar_edicion(&actual, dia(5), dia(8), dia(10)), error);
    assert_eq!(validar_edicion(&actual, dia(5), dia(12), dia(10)), Ok(()));
    assert_eq!(validar_edicion(&actual, dia(5), dia(15), dia(10)), Ok(()));
}

#[test]
fn edicion_empezada_acorta_a_ayer_vale() {
    assert_eq!(
        validar_edicion(&ausencia(5, 15), dia(5), dia(9), dia(10)),
        Ok(())
    );
}

#[test]
fn edicion_empezada_hoy_no_queda_con_hasta_antes_de_desde() {
    assert_eq!(
        validar_edicion(&ausencia(5, 15), dia(5), dia(4), dia(5)),
        Err(validacion(DURACION, "hasta"))
    );
}

// ---------- Cancelación ----------

#[test]
fn cancelar_futura_es_cancelar() {
    assert_eq!(cancelar(&ausencia(10, 12), dia(5)), Cancelacion::Cancelar);
}

#[test]
fn cancelar_empezada_ayer_acorta_a_ayer() {
    assert_eq!(
        cancelar(&ausencia(4, 12), dia(5)),
        Cancelacion::AcortarA(dia(4))
    );
}

#[test]
fn cancelar_empezada_hoy_queda_cancelada() {
    assert_eq!(cancelar(&ausencia(5, 5), dia(5)), Cancelacion::Cancelar);
}

// ---------- Tramos ----------

#[test]
fn rearmar_sin_empezar_abarca_todo() {
    let actuales = [tramo(11, 4, 10, 15), tramo(12, 4, 10, 15)];
    // Se quita la 12, la 11 cambia de suplente y entra la 9; la ausencia se alargó.
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 6), (9, 4)], &ausencia(10, 20), dia(5)),
        vec![tramo(9, 4, 10, 20), tramo(11, 6, 10, 20)]
    );
}

#[test]
fn rearmar_en_curso_cierra_en_ayer_y_abre_hoy() {
    assert_eq!(
        rearmar_tramos(
            &[tramo(11, 4, 5, 15)],
            &[(11, 6), (12, 4)],
            &ausencia(5, 15),
            dia(10)
        ),
        vec![
            tramo(11, 4, 5, 9),
            tramo(11, 6, 10, 15),
            tramo(12, 4, 10, 15)
        ]
    );
}

#[test]
fn rearmar_en_curso_misma_suplente_no_parte() {
    let actuales = [tramo(11, 7, 5, 6), tramo(11, 4, 7, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4)], &ausencia(5, 15), dia(10)),
        actuales.to_vec()
    );
}

#[test]
fn rearmar_en_curso_quitar_cierra_en_ayer() {
    let actuales = [tramo(11, 7, 5, 6), tramo(11, 4, 7, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[], &ausencia(5, 15), dia(10)),
        vec![tramo(11, 7, 5, 6), tramo(11, 4, 7, 9)]
    );
}

#[test]
fn rearmar_tramo_que_empezaba_hoy_se_reemplaza() {
    let actuales = [tramo(11, 4, 5, 9), tramo(11, 6, 10, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 7)], &ausencia(5, 15), dia(10)),
        vec![tramo(11, 4, 5, 9), tramo(11, 7, 10, 15)]
    );
    assert_eq!(
        rearmar_tramos(&actuales, &[], &ausencia(5, 15), dia(10)),
        vec![tramo(11, 4, 5, 9)]
    );
}

#[test]
fn rearmar_en_curso_tramo_que_empieza_despues_se_conserva() {
    // Un tramo que empieza después de hoy lo dejó un corte de la serie (la serie nueva empieza
    // ese día): con la misma suplente sigue igual.
    assert_eq!(
        rearmar_tramos(
            &[tramo(11, 4, 12, 15)],
            &[(11, 4)],
            &ausencia(5, 15),
            dia(10)
        ),
        vec![tramo(11, 4, 12, 15)]
    );
    // Con otra suplente, la nueva cubre desde hoy.
    assert_eq!(
        rearmar_tramos(
            &[tramo(11, 4, 12, 15)],
            &[(11, 6)],
            &ausencia(5, 15),
            dia(10)
        ),
        vec![tramo(11, 6, 10, 15)]
    );
}

#[test]
fn rearmar_en_curso_conserva_lo_que_movio_un_corte() {
    // La serie 11 se partió el 12: su tramo se cerró el 11 y la 13 (la nueva) sigue desde el 12.
    let actuales = [tramo(11, 4, 5, 11), tramo(13, 4, 12, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4), (13, 4)], &ausencia(5, 15), dia(10)),
        actuales.to_vec()
    );
    // Quitar la nueva no toca a la original.
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4)], &ausencia(5, 15), dia(10)),
        vec![tramo(11, 4, 5, 11)]
    );
}

#[test]
fn rearmar_sin_empezar_sin_cambios_no_cambia_nada() {
    // La serie 11 se partió el 13, antes de que empiece la ausencia.
    let actuales = [tramo(11, 4, 10, 12), tramo(13, 4, 13, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4), (13, 4)], &ausencia(10, 15), dia(5)),
        actuales.to_vec()
    );
}

#[test]
fn ajustar_al_periodo_sigue_los_extremos_de_la_ausencia() {
    let anterior = ausencia(10, 15);
    // La 11 cubre todo; la 12 se cerró el 12 por un corte; la 13 (la nueva) empieza el 13.
    let actuales = [
        tramo(11, 4, 10, 15),
        tramo(12, 4, 10, 12),
        tramo(13, 4, 13, 15),
    ];
    assert_eq!(
        ajustar_al_periodo(&actuales, &anterior, &ausencia(8, 20)),
        vec![
            tramo(11, 4, 8, 20),
            tramo(12, 4, 8, 12),
            tramo(13, 4, 13, 20)
        ]
    );
    // Más tarde y más corta: lo que queda fuera se va.
    assert_eq!(
        ajustar_al_periodo(&actuales, &anterior, &ausencia(13, 14)),
        vec![tramo(11, 4, 13, 14), tramo(13, 4, 13, 14)]
    );
    // Una empezada que se acorta: como `recortar_tramos`.
    let empezada = [
        tramo(11, 4, 5, 9),
        tramo(11, 6, 10, 15),
        tramo(12, 4, 11, 15),
    ];
    assert_eq!(
        ajustar_al_periodo(&empezada, &ausencia(5, 15), &ausencia(5, 10)),
        recortar_tramos(&empezada, dia(10))
    );
}

// ---------- Aprobación tardía ----------

#[test]
fn aprobar_una_solicitud_que_ya_empezo_la_mueve_a_hoy() {
    // Pidió del 3 al 12 y se aprueba el 5: lo pasado no cambia, empieza hoy.
    assert_eq!(al_aprobar(&ausencia(3, 12), dia(5)), ausencia(5, 12));
    // Una que todavía no empieza, o que empieza hoy, queda igual.
    assert_eq!(al_aprobar(&ausencia(7, 12), dia(5)), ausencia(7, 12));
    assert_eq!(al_aprobar(&ausencia(5, 12), dia(5)), ausencia(5, 12));
    // Y se valida como una que empieza hoy: solo se acorta.
    let movida = al_aprobar(&ausencia(3, 12), dia(5));
    assert_eq!(validar_edicion(&movida, dia(5), dia(10), dia(5)), Ok(()));
    assert_eq!(
        validar_edicion(&movida, dia(3), dia(12), dia(5)),
        Err(validacion(INICIO, "desde"))
    );
}

#[test]
fn rearmar_acortada_a_ayer_no_deja_tramos_invertidos() {
    let actuales = [tramo(11, 4, 5, 15), tramo(12, 4, 10, 15)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4), (12, 6)], &ausencia(5, 9), dia(10)),
        vec![tramo(11, 4, 5, 9)]
    );
}

#[test]
fn rearmar_pone_el_id_de_la_ausencia_a_los_nuevos() {
    let otra = Ausencia {
        id: 9,
        ..ausencia(5, 15)
    };
    let actual = Tramo {
        ausencia_id: 9,
        ..tramo(11, 4, 5, 15)
    };
    let tramos = rearmar_tramos(&[actual], &[(11, 6), (12, 4)], &otra, dia(10));
    assert_eq!(tramos.len(), 3);
    assert!(tramos.iter().all(|t| t.ausencia_id == 9));
}

#[test]
fn recortar_quita_los_de_despues() {
    let tramos = [
        tramo(11, 4, 5, 9),
        tramo(11, 6, 10, 15),
        tramo(12, 4, 11, 15),
    ];
    assert_eq!(
        recortar_tramos(&tramos, dia(10)),
        vec![tramo(11, 4, 5, 9), tramo(11, 6, 10, 10)]
    );
}

#[test]
fn rearmar_no_reabre_un_tramo_cerrado() {
    // Un corte de la serie cerró el tramo en la víspera (el 12): guardar sin cambiar la
    // suplente no lo alarga hasta el fin de la ausencia.
    let actuales = [tramo(11, 4, 5, 12)];
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4)], &ausencia(5, 15), dia(10)),
        vec![tramo(11, 4, 5, 12)]
    );
}

#[test]
fn rearmar_ausencia_que_empieza_hoy() {
    let actuales = [tramo(11, 4, 10, 15), tramo(12, 4, 10, 15)];
    // La misma suplente sigue igual; otra la reemplaza desde hoy, sin dejar nada antes.
    assert_eq!(
        rearmar_tramos(&actuales, &[(11, 4), (12, 6)], &ausencia(10, 15), dia(10)),
        vec![tramo(11, 4, 10, 15), tramo(12, 6, 10, 15)]
    );
    assert_eq!(
        rearmar_tramos(&actuales, &[], &ausencia(10, 15), dia(10)),
        vec![]
    );
}

// ---------- Suplencias ----------

#[test]
fn suplencias_desde_un_dia() {
    let tramos = [
        tramo(12, 7, 5, 9),
        tramo(12, 6, 10, 15),
        tramo(11, 4, 5, 15),
    ];
    assert_eq!(suplencias_desde(&tramos, dia(10)), vec![(11, 4), (12, 6)]);
    assert_eq!(suplencias_desde(&tramos, dia(5)), vec![(11, 4), (12, 7)]);
    assert_eq!(suplencias_desde(&tramos, dia(16)), vec![]);
}

#[test]
fn suplencias_desde_cuenta_el_tramo_que_empieza_despues() {
    // La 13 es la serie nueva de un corte del 12; la 11 se cerró el 11.
    let tramos = [tramo(11, 4, 5, 11), tramo(13, 4, 12, 15)];
    assert_eq!(suplencias_desde(&tramos, dia(10)), vec![(11, 4), (13, 4)]);
    assert_eq!(suplencias_desde(&tramos, dia(12)), vec![(13, 4)]);
}

fn candidata(id: i64, equipo: i64) -> Candidata {
    Candidata {
        id,
        equipo_id: Some(equipo),
        activa: true,
    }
}

const SUPLENTE: &str = "La suplente no es válida";
const SERIE: &str = "Esa actividad no se puede cubrir en esta ausencia";

fn validar(
    pedido: &[(i64, i64)],
    candidatas: &[Candidata],
    aprobadas: &[Ausencia],
) -> Resultado<()> {
    validar_suplencias(
        pedido,
        &[11, 12],
        (3, Some(2)),
        candidatas,
        aprobadas,
        dia(5),
        dia(15),
    )
}

#[test]
fn suplente_valida_del_mismo_equipo() {
    assert_eq!(
        validar(&[(11, 4), (12, 4)], &[candidata(4, 2)], &[]),
        Ok(())
    );
    assert_eq!(validar(&[], &[], &[]), Ok(()));
}

#[test]
fn suplente_no_valida() {
    let inactiva = Candidata {
        activa: false,
        ..candidata(4, 2)
    };
    let error = Err(validacion(SUPLENTE, "suplencias"));
    // De otro equipo, inactiva, inexistente o la propia ausente.
    assert_eq!(validar(&[(11, 4)], &[candidata(4, 9)], &[]), error);
    assert_eq!(validar(&[(11, 4)], &[inactiva], &[]), error);
    assert_eq!(validar(&[(11, 4)], &[], &[]), error);
    assert_eq!(validar(&[(11, 3)], &[candidata(3, 2)], &[]), error);
    // Con una ausencia aprobada que se cruza (por un día) con el periodo.
    let ausente = Ausencia {
        id: 2,
        usuario_id: 4,
        desde: dia(15),
        hasta: dia(20),
    };
    assert_eq!(validar(&[(11, 4)], &[candidata(4, 2)], &[ausente]), error);
    let despues = Ausencia {
        desde: dia(16),
        ..ausente
    };
    assert_eq!(validar(&[(11, 4)], &[candidata(4, 2)], &[despues]), Ok(()));
    // Una ausente sin equipo no puede tener suplente.
    let sin_equipo = Candidata {
        equipo_id: None,
        ..candidata(4, 2)
    };
    assert_eq!(
        validar_suplencias(
            &[(11, 4)],
            &[11],
            (3, None),
            &[sin_equipo],
            &[],
            dia(5),
            dia(15)
        ),
        error
    );
}

#[test]
fn serie_no_afectada_no_se_cubre() {
    assert_eq!(
        validar(&[(13, 4)], &[candidata(4, 2)], &[]),
        Err(validacion(SERIE, "suplencias"))
    );
}

// ---------- Suplencias que se pausan al cambiar las fechas ----------

/// Una ausencia aprobada de `usuario_id` del `desde` al `hasta` de enero.
fn de(usuario_id: i64, desde: u32, hasta: u32) -> Ausencia {
    Ausencia {
        id: 90 + usuario_id,
        usuario_id,
        ..ausencia(desde, hasta)
    }
}

#[test]
fn al_acortar_se_pausa_la_serie_que_ya_no_esta_afectada() {
    // Guardadas: la 11 y la 12 con Ana (4). Del 5 al 15 pasa al 5 al 8 y la 12 (una única del
    // 10) ya no está afectada: se pausa sola. La 11 sigue.
    let guardadas = [(11, 4), (12, 4)];
    let pausadas = pausadas_por_fechas(&guardadas, &guardadas, &[11], &[], dia(5), dia(8));
    assert_eq!(pausadas, vec![(12, 4)]);
}

#[test]
fn al_mover_se_pausa_la_suplente_ausente_en_el_periodo_nuevo() {
    // Ana (4) se ausenta del 20 al 25; Luis (5), no. La ausencia pasa al 18 al 22.
    let guardadas = [(11, 4), (12, 5)];
    let aprobadas = [de(4, 20, 25), de(5, 1, 3)];
    let pausadas = pausadas_por_fechas(
        &guardadas,
        &guardadas,
        &[11, 12],
        &aprobadas,
        dia(18),
        dia(22),
    );
    assert_eq!(pausadas, vec![(11, 4)]);
    // Sin cruce con el periodo nuevo, nada.
    assert!(
        pausadas_por_fechas(
            &guardadas,
            &guardadas,
            &[11, 12],
            &aprobadas,
            dia(5),
            dia(15)
        )
        .is_empty()
    );
}

#[test]
fn lo_que_se_eligio_ahora_no_se_pausa_solo() {
    // La 12 cambió de suplente (de Luis a Ana) y Ana está ausente; la 13 es nueva y no está
    // afectada. Las dos las eligió quien edita: se validan como siempre (422), no se pausan.
    let guardadas = [(11, 4), (12, 5)];
    let pedido = [(11, 4), (12, 4), (13, 4)];
    let aprobadas = [de(4, 20, 25)];
    let pausadas =
        pausadas_por_fechas(&pedido, &guardadas, &[11, 12], &aprobadas, dia(18), dia(22));
    // Solo la 11, que sigue como estaba guardada.
    assert_eq!(pausadas, vec![(11, 4)]);
}
