//! Pruebas de qué acción vale desde qué estado (`decidir`) y de qué se escribe (`cambio`).
//!
//! La serie es semanal de los lunes desde el 5 de octubre; "hoy" es el martes 2026-11-10 y la
//! ocurrencia de casi todas las pruebas es la del lunes 2026-11-16.

use super::cuerpo_ocurrencia::{Accion, PedidoOcurrencia};
use super::decision::*;
use super::filas::{FilaOcurrencia, FilaSerie};
use super::pruebas_vista::{completada, f, hoy, lunes, ocurrencia};
use crate::error::{ErrorApi, Resultado};
use crate::recurrencia::{Pausa, Serie};
use chrono::Days;
use std::sync::Arc;

const FECHA: &str = "2026-11-16";

fn pedido(accion: Accion) -> PedidoOcurrencia {
    con_version(accion, 0)
}

fn con_version(accion: Accion, version: i64) -> PedidoOcurrencia {
    PedidoOcurrencia {
        accion,
        comentario: Campo::Poner("Listo".to_string()),
        version,
    }
}

fn semanal() -> Serie {
    lunes(5).serie(&[], &Arc::default()).unwrap()
}

fn posponer(fecha: &str) -> Accion {
    Accion::Posponer {
        fecha_nueva: f(fecha),
        motivo: "Sin acceso".to_string(),
    }
}

fn omitir() -> Accion {
    Accion::Omitir {
        motivo: "Feriado".to_string(),
    }
}

fn pendiente() -> FilaOcurrencia {
    ocurrencia(5, FECHA, "pendiente")
}

/// Pospuesta del 16 al 18 de noviembre.
fn pospuesta() -> FilaOcurrencia {
    FilaOcurrencia {
        fecha_nueva: Some("2026-11-18".to_string()),
        motivo: Some("Antes".to_string()),
        ..ocurrencia(5, FECHA, "pospuesta")
    }
}

fn hecha() -> FilaOcurrencia {
    completada(5, FECHA, "2026-11-16T18:00:00Z")
}

fn omitida() -> FilaOcurrencia {
    FilaOcurrencia {
        motivo: Some("Feriado".to_string()),
        ..ocurrencia(5, FECHA, "omitida")
    }
}

/// `decidir` sobre la ocurrencia del 16 con la versión correcta.
fn decide(accion: Accion, existente: Option<&FilaOcurrencia>) -> Resultado<()> {
    let version = existente.map_or(0, |o| o.version);
    decidir(
        &con_version(accion, version),
        &semanal(),
        f(FECHA),
        existente,
        hoy(),
    )
}

/// `cambio` de una ocurrencia que toca en su fecha original.
fn cambio_en_su_dia<'a>(
    pedido: &'a PedidoOcurrencia,
    existente: Option<&FilaOcurrencia>,
) -> Cambio<'a> {
    cambio(pedido, existente, f(FECHA))
}

fn validacion(mensaje: &str, campo: &str) -> ErrorApi {
    ErrorApi::Validacion {
        mensaje: mensaje.to_string(),
        campo: Some(campo.to_string()),
    }
}

/// Campo del error de validación; falla si no lo es.
fn campo_de(resultado: Resultado<()>) -> String {
    match resultado {
        Err(ErrorApi::Validacion {
            campo: Some(campo), ..
        }) => campo,
        otro => panic!("se esperaba validación con campo: {otro:?}"),
    }
}

// --- Comprobaciones de la fase 1: fecha (404) y versión (409) ---

#[test]
fn decidir_exige_fecha_generada_o_con_fila() {
    let completar = pedido(Accion::Completar);
    let semanal = semanal();
    let decide_en = |serie: &Serie, fecha: &str| decidir(&completar, serie, f(fecha), None, hoy());
    assert_eq!(
        decide_en(&semanal, "2026-11-10"),
        Err(ErrorApi::NoEncontrado)
    );
    // Antes del inicio tampoco.
    assert_eq!(
        decide_en(&semanal, "2026-09-28"),
        Err(ErrorApi::NoEncontrado)
    );
    assert_eq!(decide_en(&semanal, "2026-11-09"), Ok(()));
    // Por adelantado sí.
    assert_eq!(decide_en(&semanal, "2026-12-28"), Ok(()));
    let fila = ocurrencia(5, "2026-11-10", "pendiente");
    assert_eq!(
        decidir(
            &con_version(Accion::Completar, 1),
            &semanal,
            f("2026-11-10"),
            Some(&fila),
            hoy()
        ),
        Ok(())
    );
    // En pausa: no se genera.
    let en_pausa = Serie {
        pausas: vec![Pausa {
            desde: f("2026-11-09"),
            hasta: None,
        }],
        ..semanal.clone()
    };
    assert_eq!(
        decide_en(&en_pausa, "2026-11-09"),
        Err(ErrorApi::NoEncontrado)
    );
    // La fecha manda también en las acciones nuevas.
    for accion in [posponer("2026-11-12"), omitir(), Accion::Comentar] {
        assert_eq!(
            decidir(
                &pedido(accion.clone()),
                &semanal,
                f("2026-11-10"),
                None,
                hoy()
            ),
            Err(ErrorApi::NoEncontrado),
            "{accion:?}"
        );
    }
}

#[test]
fn la_version_se_compara_antes_que_el_estado() {
    // Otro dispositivo ya reabrió (fila pendiente v2) y este manda reabrir con la v1 que
    // tenía: 409, no 422.
    let pendiente = Some(FilaOcurrencia {
        version: 2,
        ..ocurrencia(5, "2026-11-09", "pendiente")
    });
    for accion in [Accion::Reabrir, Accion::Completar] {
        assert_eq!(
            decidir(
                &con_version(accion.clone(), 1),
                &semanal(),
                f("2026-11-09"),
                pendiente.as_ref(),
                hoy()
            ),
            Err(ErrorApi::Conflicto),
            "{accion:?}"
        );
    }
    // Con fila y versión 0 (el cliente no sabía de la fila): 409.
    let hecha = completada(5, "2026-11-09", "2026-11-09T18:00:00Z");
    assert_eq!(
        decidir(
            &con_version(Accion::Completar, 0),
            &semanal(),
            f("2026-11-09"),
            Some(&hecha),
            hoy()
        ),
        Err(ErrorApi::Conflicto)
    );
    // Sin fila y con versión > 0 (otro la borró o nunca existió): 409, al completar y al
    // reabrir.
    for accion in [Accion::Reabrir, Accion::Completar] {
        assert_eq!(
            decidir(
                &con_version(accion.clone(), 3),
                &semanal(),
                f("2026-11-09"),
                None,
                hoy()
            ),
            Err(ErrorApi::Conflicto),
            "{accion:?}"
        );
    }
    // Sin fila y con una fecha que no se genera: sigue siendo 404 (la fecha manda).
    assert_eq!(
        decidir(
            &con_version(Accion::Reabrir, 3),
            &semanal(),
            f("2026-11-10"),
            None,
            hoy()
        ),
        Err(ErrorApi::NoEncontrado)
    );
}

#[test]
fn version_distinta_es_conflicto_antes_que_el_estado() {
    // Cada una sería 422 por el estado (o por la fecha) con la versión correcta.
    let casos = [
        (Accion::Completar, omitida()),
        (posponer("2026-11-20"), hecha()),
        (omitir(), hecha()),
        (posponer("2026-11-09"), pendiente()),
    ];
    for (accion, fila) in casos {
        assert_eq!(
            decidir(
                &con_version(accion.clone(), fila.version + 1),
                &semanal(),
                f(FECHA),
                Some(&fila),
                hoy()
            ),
            Err(ErrorApi::Conflicto),
            "{accion:?} sobre {}",
            fila.estado
        );
    }
}

#[test]
fn estado_o_fecha_nueva_guardados_corruptos_son_interno() {
    let rara = ocurrencia(5, FECHA, "hecha");
    assert!(matches!(
        decide(Accion::Completar, Some(&rara)),
        Err(ErrorApi::Interno(_))
    ));
    let fecha_mala = FilaOcurrencia {
        fecha_nueva: Some("18/11/2026".to_string()),
        ..pospuesta()
    };
    assert!(matches!(
        decide(posponer("2026-11-20"), Some(&fecha_mala)),
        Err(ErrorApi::Interno(_))
    ));
}

// --- completar ---

#[test]
fn completar_vale_sin_fila_pendiente_pospuesta_y_completada() {
    for fila in [None, Some(pendiente()), Some(pospuesta()), Some(hecha())] {
        assert_eq!(decide(Accion::Completar, fila.as_ref()), Ok(()), "{fila:?}");
    }
}

#[test]
fn completar_pone_completada_y_si_ya_lo_estaba_solo_el_comentario() {
    let completar = pedido(Accion::Completar);
    let esperado = Cambio {
        estado: Some("completada"),
        comentario: Campo::Poner("Listo"),
        fecha_nueva: Campo::Conservar,
        fecha_tocaba: Campo::Poner(f(FECHA)),
        motivo: Campo::Conservar,
        completada: Campo::Poner(()),
        permite_insertar: true,
        accion_auditoria: "ocurrencia.completar",
    };
    assert_eq!(cambio_en_su_dia(&completar, None), esperado);
    assert_eq!(cambio_en_su_dia(&completar, Some(&pendiente())), esperado);
    // Una pospuesta conserva su fecha nueva y su motivo.
    assert_eq!(cambio_en_su_dia(&completar, Some(&pospuesta())), esperado);
    // Sin comentario (ausente o `null`), conserva el de la fila: una nota dejada antes con
    // `comentar` no se pierde al marcar. Al insertar, `Conservar` deja `NULL`.
    let sin_comentario = PedidoOcurrencia {
        comentario: Campo::Conservar,
        ..pedido(Accion::Completar)
    };
    for fila in [None, Some(pendiente()), Some(pospuesta()), Some(hecha())] {
        assert_eq!(
            cambio_en_su_dia(&sin_comentario, fila.as_ref()).comentario,
            Campo::Conservar,
            "{fila:?}"
        );
    }
    // Vacío, presente: lo borra (la forma explícita de quitarlo).
    let vacio = PedidoOcurrencia {
        comentario: Campo::Borrar,
        ..pedido(Accion::Completar)
    };
    for fila in [None, Some(pendiente()), Some(hecha())] {
        assert_eq!(
            cambio_en_su_dia(&vacio, fila.as_ref()).comentario,
            Campo::Borrar,
            "{fila:?}"
        );
    }
}

#[test]
fn completar_lo_ya_completado_es_comentar() {
    // La interfaz guarda el comentario reenviando `completar`: se audita como comentario y
    // la escritura conserva cuándo y quién la completó (`datos::ocurrencias::escribir`).
    assert_eq!(
        cambio_en_su_dia(&pedido(Accion::Completar), Some(&hecha())),
        Cambio {
            estado: Some("completada"),
            comentario: Campo::Poner("Listo"),
            fecha_nueva: Campo::Conservar,
            fecha_tocaba: Campo::Conservar,
            motivo: Campo::Conservar,
            completada: Campo::Poner(()),
            permite_insertar: true,
            accion_auditoria: "ocurrencia.comentar",
        }
    );
}

#[test]
fn completar_una_omitida_es_422_en_accion() {
    assert_eq!(
        decide(Accion::Completar, Some(&omitida())),
        Err(validacion(
            "Reabre la actividad antes de completarla",
            "accion"
        ))
    );
}

// --- reabrir ---

#[test]
fn reabrir_vale_desde_completada_omitida_y_pospuesta() {
    for fila in [hecha(), omitida(), pospuesta()] {
        assert_eq!(
            decide(Accion::Reabrir, Some(&fila)),
            Ok(()),
            "{}",
            fila.estado
        );
    }
}

#[test]
fn reabrir_completada_u_omitida_vuelve_a_pendiente_borra_lo_suyo_y_conserva_el_comentario() {
    let reabrir = pedido(Accion::Reabrir);
    let base = Cambio {
        estado: Some("pendiente"),
        comentario: Campo::Conservar,
        fecha_nueva: Campo::Conservar,
        fecha_tocaba: Campo::Borrar,
        motivo: Campo::Conservar,
        completada: Campo::Borrar,
        permite_insertar: false,
        accion_auditoria: "ocurrencia.reabrir",
    };
    assert_eq!(cambio_en_su_dia(&reabrir, Some(&hecha())), base);
    // Al venir de omitida también borra el motivo.
    assert_eq!(
        cambio_en_su_dia(&reabrir, Some(&omitida())),
        Cambio {
            motivo: Campo::Borrar,
            ..base
        }
    );
}

#[test]
fn reabrir_omitida_que_estaba_pospuesta_vuelve_a_pospuesta_con_su_motivo() {
    // Una pospuesta siempre tiene motivo (especificación, §5): se conserva el que tenga.
    let omitida_pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2026-11-18".to_string()),
        ..omitida()
    };
    assert_eq!(
        cambio_en_su_dia(&pedido(Accion::Reabrir), Some(&omitida_pospuesta)),
        Cambio {
            estado: Some("pospuesta"),
            comentario: Campo::Conservar,
            fecha_nueva: Campo::Conservar,
            fecha_tocaba: Campo::Borrar,
            motivo: Campo::Conservar,
            completada: Campo::Borrar,
            permite_insertar: false,
            accion_auditoria: "ocurrencia.reabrir",
        }
    );
}

#[test]
fn reabrir_completada_que_estaba_pospuesta_vuelve_a_pospuesta() {
    let hecha_pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2026-11-18".to_string()),
        motivo: Some("Antes".to_string()),
        ..hecha()
    };
    assert_eq!(decide(Accion::Reabrir, Some(&hecha_pospuesta)), Ok(()));
    assert_eq!(
        cambio_en_su_dia(&pedido(Accion::Reabrir), Some(&hecha_pospuesta)),
        Cambio {
            estado: Some("pospuesta"),
            comentario: Campo::Conservar,
            fecha_nueva: Campo::Conservar,
            fecha_tocaba: Campo::Borrar,
            motivo: Campo::Conservar,
            completada: Campo::Borrar,
            permite_insertar: false,
            accion_auditoria: "ocurrencia.reabrir",
        }
    );
}

#[test]
fn reabrir_pospuesta_borra_fecha_nueva_y_motivo_y_conserva_el_comentario() {
    assert_eq!(
        cambio_en_su_dia(&pedido(Accion::Reabrir), Some(&pospuesta())),
        Cambio {
            estado: Some("pendiente"),
            comentario: Campo::Conservar,
            fecha_nueva: Campo::Borrar,
            fecha_tocaba: Campo::Borrar,
            motivo: Campo::Borrar,
            completada: Campo::Borrar,
            permite_insertar: false,
            accion_auditoria: "ocurrencia.reabrir",
        }
    );
}

#[test]
fn reabrir_sin_fila_o_pendiente_es_422_en_accion() {
    let error = validacion("La actividad no tiene nada que reabrir", "accion");
    assert_eq!(decide(Accion::Reabrir, None), Err(error.clone()));
    assert_eq!(decide(Accion::Reabrir, Some(&pendiente())), Err(error));
}

// --- posponer ---

#[test]
fn posponer_vale_sin_fila_pendiente_y_pospuesta() {
    for fila in [None, Some(pendiente()), Some(pospuesta())] {
        assert_eq!(
            decide(posponer("2026-11-20"), fila.as_ref()),
            Ok(()),
            "{fila:?}"
        );
    }
}

#[test]
fn posponer_pone_pospuesta_fecha_nueva_y_motivo_e_inserta() {
    let pedido = pedido(posponer("2026-11-20"));
    let esperado = Cambio {
        estado: Some("pospuesta"),
        comentario: Campo::Conservar,
        fecha_nueva: Campo::Poner(f("2026-11-20")),
        fecha_tocaba: Campo::Conservar,
        motivo: Campo::Poner("Sin acceso"),
        completada: Campo::Conservar,
        permite_insertar: true,
        accion_auditoria: "ocurrencia.posponer",
    };
    assert_eq!(cambio_en_su_dia(&pedido, None), esperado);
    assert_eq!(cambio_en_su_dia(&pedido, Some(&pendiente())), esperado);
}

#[test]
fn posponer_completada_u_omitida_es_422_en_accion() {
    for fila in [hecha(), omitida()] {
        assert_eq!(
            decide(posponer("2026-11-20"), Some(&fila)),
            Err(validacion(
                "Reabre la actividad antes de posponerla",
                "accion"
            )),
            "{}",
            fila.estado
        );
    }
}

#[test]
fn posponer_a_ayer_es_422_en_fecha_nueva() {
    assert_eq!(
        decide(posponer("2026-11-09"), None),
        Err(validacion(
            "La nueva fecha no puede ser anterior a hoy",
            "fecha_nueva"
        ))
    );
    // Hoy sí.
    assert_eq!(decide(posponer("2026-11-10"), None), Ok(()));
}

#[test]
fn posponer_a_la_misma_fecha_efectiva_es_422() {
    let error = validacion(
        "La nueva fecha debe ser distinta de la fecha actual de la actividad",
        "fecha_nueva",
    );
    // Sin fila (o pendiente), la efectiva es la original.
    assert_eq!(decide(posponer(FECHA), None), Err(error.clone()));
    assert_eq!(
        decide(posponer(FECHA), Some(&pendiente())),
        Err(error.clone())
    );
    // Pospuesta al 18: la efectiva es el 18.
    assert_eq!(
        decide(posponer("2026-11-18"), Some(&pospuesta())),
        Err(error)
    );
}

#[test]
fn posponer_una_pospuesta_a_su_fecha_original_es_422_y_pide_deshacer() {
    // Volver a la fecha original es "reabrir" (deshacer el posponer), no otro posponer.
    let error = validacion(
        "Para volver a su fecha original, deshaz el posponer",
        "fecha_nueva",
    );
    assert_eq!(decide(posponer(FECHA), Some(&pospuesta())), Err(error));
    // Una pendiente no tiene fecha original distinta: ahí sigue el mensaje de la misma fecha.
    assert_eq!(
        decide(posponer(FECHA), Some(&pendiente())),
        Err(validacion(
            "La nueva fecha debe ser distinta de la fecha actual de la actividad",
            "fecha_nueva",
        ))
    );
}

#[test]
fn posponer_a_hoy_mas_367_es_422_y_mas_366_pasa() {
    let mas = |dias: u64| hoy().checked_add_days(Days::new(dias)).unwrap().to_string();
    assert_eq!(mas(DIAS_MAXIMOS_POSPONER), "2027-11-11");
    assert_eq!(decide(posponer(&mas(366)), None), Ok(()));
    assert_eq!(
        decide(posponer(&mas(367)), None),
        Err(validacion(
            "La nueva fecha no puede ser más de 366 días después de hoy",
            "fecha_nueva"
        ))
    );
}

#[test]
fn posponer_otra_vez_conserva_la_fecha_original() {
    // Ya pospuesta del 16 al 18; ahora al 20. La fila sigue siendo la del 16 (la ruta escribe
    // en `fecha_original`) y solo cambia `fecha_nueva`.
    let fila = pospuesta();
    assert_eq!(decide(posponer("2026-11-20"), Some(&fila)), Ok(()));
    let pedido = con_version(posponer("2026-11-20"), fila.version);
    let escrito = cambio_en_su_dia(&pedido, Some(&fila));
    assert_eq!(escrito.estado, Some("pospuesta"));
    assert_eq!(escrito.fecha_nueva, Campo::Poner(f("2026-11-20")));
    assert_eq!(escrito.motivo, Campo::Poner("Sin acceso"));
    // Ya escrita (al 20), la misma `fecha_original` sigue siendo la referencia: la efectiva
    // es el 20; al 18 vale y volver al 16 original es deshacer el posponer (422).
    let otra_vez = FilaOcurrencia {
        fecha_nueva: Some("2026-11-20".to_string()),
        motivo: Some("Sin acceso".to_string()),
        version: fila.version + 1,
        ..fila
    };
    assert_eq!(
        campo_de(decide(posponer("2026-11-20"), Some(&otra_vez))),
        "fecha_nueva"
    );
    assert_eq!(decide(posponer("2026-11-18"), Some(&otra_vez)), Ok(()));
    assert_eq!(
        campo_de(decide(posponer(FECHA), Some(&otra_vez))),
        "fecha_nueva"
    );
}

// --- omitir ---

#[test]
fn omitir_vale_sin_fila_pendiente_y_pospuesta() {
    for fila in [None, Some(pendiente()), Some(pospuesta())] {
        assert_eq!(decide(omitir(), fila.as_ref()), Ok(()), "{fila:?}");
    }
}

#[test]
fn omitir_pone_omitida_y_motivo_e_inserta() {
    assert_eq!(
        cambio_en_su_dia(&pedido(omitir()), None),
        Cambio {
            estado: Some("omitida"),
            comentario: Campo::Conservar,
            fecha_nueva: Campo::Conservar,
            fecha_tocaba: Campo::Poner(f(FECHA)),
            motivo: Campo::Poner("Feriado"),
            completada: Campo::Conservar,
            permite_insertar: true,
            accion_auditoria: "ocurrencia.omitir",
        }
    );
}

#[test]
fn omitir_una_pospuesta_conserva_fecha_nueva() {
    let fila = pospuesta();
    let pedido = con_version(omitir(), fila.version);
    let escrito = cambio_en_su_dia(&pedido, Some(&fila));
    assert_eq!(escrito.estado, Some("omitida"));
    assert_eq!(escrito.fecha_nueva, Campo::Conservar);
    assert_eq!(escrito.motivo, Campo::Poner("Feriado"));
}

#[test]
fn omitir_completada_es_422_en_accion() {
    assert_eq!(
        decide(omitir(), Some(&hecha())),
        Err(validacion(
            "Reabre la actividad antes de omitirla",
            "accion"
        ))
    );
    // Omitir lo ya omitido tampoco vale.
    assert_eq!(campo_de(decide(omitir(), Some(&omitida()))), "accion");
}

// --- comentar ---

#[test]
fn comentar_vale_desde_cualquier_estado() {
    for fila in [
        None,
        Some(pendiente()),
        Some(pospuesta()),
        Some(hecha()),
        Some(omitida()),
    ] {
        assert_eq!(decide(Accion::Comentar, fila.as_ref()), Ok(()), "{fila:?}");
    }
}

#[test]
fn comentar_conserva_el_estado_y_pone_el_comentario() {
    let esperado = Cambio {
        estado: None,
        comentario: Campo::Poner("Listo"),
        fecha_nueva: Campo::Conservar,
        fecha_tocaba: Campo::Conservar,
        motivo: Campo::Conservar,
        completada: Campo::Conservar,
        permite_insertar: true,
        accion_auditoria: "ocurrencia.comentar",
    };
    for fila in [pendiente(), pospuesta(), hecha(), omitida()] {
        assert_eq!(
            cambio_en_su_dia(&pedido(Accion::Comentar), Some(&fila)),
            esperado,
            "{}",
            fila.estado
        );
    }
}

#[test]
fn comentar_sin_fila_inserta_pendiente() {
    // `estado: None` al insertar es `pendiente`.
    let comentar = pedido(Accion::Comentar);
    let escrito = cambio_en_su_dia(&comentar, None);
    assert_eq!(escrito.estado, None);
    assert!(escrito.permite_insertar);
    assert_eq!(escrito.comentario, Campo::Poner("Listo"));
}

#[test]
fn comentar_vacio_borra_el_comentario() {
    let vacio = PedidoOcurrencia {
        comentario: Campo::Borrar,
        ..pedido(Accion::Comentar)
    };
    assert_eq!(
        cambio_en_su_dia(&vacio, Some(&hecha())).comentario,
        Campo::Borrar
    );
    // Comentar sin comentario también lo borra (como hasta ahora).
    let ausente = PedidoOcurrencia {
        comentario: Campo::Conservar,
        ..pedido(Accion::Comentar)
    };
    assert_eq!(
        cambio_en_su_dia(&ausente, Some(&hecha())).comentario,
        Campo::Borrar
    );
}

// --- Campo: lo que se escribe en SQL ---

#[test]
fn campo_valor_es_el_de_poner_y_null_en_los_demas() {
    assert_eq!(Campo::Poner("x").valor(), Some("x"));
    assert_eq!(Campo::<&str>::Borrar.valor(), None);
    assert_eq!(Campo::<&str>::Conservar.valor(), None);
}

#[test]
fn campo_conserva_solo_con_conservar() {
    assert!(Campo::<()>::Conservar.conserva());
    assert!(!Campo::Poner(()).conserva());
    assert!(!Campo::<()>::Borrar.conserva());
}

// --- Marcar una subtarea ---

#[test]
fn subtarea_exige_fecha_generada_o_con_fila_y_la_version() {
    let marcar = |version: i64, fecha: &str, fila: Option<&FilaOcurrencia>| {
        decidir_subtarea(version, &semanal(), f(fecha), fila)
    };
    // El martes 10 no se genera y no tiene fila.
    assert_eq!(marcar(0, "2026-11-10", None), Err(ErrorApi::NoEncontrado));
    assert_eq!(marcar(0, FECHA, None), Ok(()));
    assert_eq!(marcar(1, FECHA, None), Err(ErrorApi::Conflicto));
    // Con fila vale cualquier estado, con su versión.
    for fila in [pendiente(), pospuesta(), hecha(), omitida()] {
        assert_eq!(marcar(fila.version, FECHA, Some(&fila)), Ok(()));
        assert_eq!(
            marcar(fila.version + 1, FECHA, Some(&fila)),
            Err(ErrorApi::Conflicto)
        );
    }
    // Una fila de una fecha que la regla no genera también vale.
    let fuera = ocurrencia(5, "2026-11-10", "pendiente");
    assert_eq!(marcar(fuera.version, "2026-11-10", Some(&fuera)), Ok(()));
}

// --- La fecha que tocaba ---

/// Del 15 de cada mes, con `siguiente`: la del sábado 15 de mayo de 2027 toca el lunes 17.
fn del_15() -> Serie {
    FilaSerie {
        regla_tipo: "mensual_dia".to_string(),
        regla_dia_mes: Some(15),
        fecha_inicio: "2027-01-01".to_string(),
        si_no_habil: "siguiente".to_string(),
        ..lunes(5)
    }
    .serie(&[], &Arc::default())
    .unwrap()
}

#[test]
fn completar_y_omitir_guardan_la_fecha_que_tocaba() {
    for accion in [Accion::Completar, omitir()] {
        for fila in [None, Some(pendiente()), Some(pospuesta())] {
            assert_eq!(
                cambio(&pedido(accion.clone()), fila.as_ref(), f("2026-11-17")).fecha_tocaba,
                Campo::Poner(f("2026-11-17")),
                "{accion:?} {fila:?}"
            );
        }
    }
}

#[test]
fn completar_lo_ya_completado_conserva_la_fecha_que_tocaba() {
    assert_eq!(
        cambio(&pedido(Accion::Completar), Some(&hecha()), f("2026-11-17")).fecha_tocaba,
        Campo::Conservar
    );
}

#[test]
fn reabrir_borra_la_fecha_que_tocaba() {
    for fila in [hecha(), omitida(), pospuesta()] {
        assert_eq!(
            cambio(&pedido(Accion::Reabrir), Some(&fila), f("2026-11-17")).fecha_tocaba,
            Campo::Borrar,
            "{}",
            fila.estado
        );
    }
}

#[test]
fn posponer_y_comentar_conservan_la_fecha_que_tocaba() {
    for accion in [posponer("2026-11-20"), Accion::Comentar] {
        for fila in [None, Some(pendiente()), Some(pospuesta())] {
            assert_eq!(
                cambio(&pedido(accion.clone()), fila.as_ref(), f("2026-11-17")).fecha_tocaba,
                Campo::Conservar,
                "{accion:?} {fila:?}"
            );
        }
    }
}

#[test]
fn posponer_una_movida_se_compara_con_la_que_toca() {
    let decide = |a: &str, fila: Option<&FilaOcurrencia>| {
        decidir(
            &con_version(posponer(a), fila.map_or(0, |o| o.version)),
            &del_15(),
            f("2027-05-15"),
            fila,
            f("2027-05-10"),
        )
    };
    let misma = validacion(
        "La nueva fecha debe ser distinta de la fecha actual de la actividad",
        "fecha_nueva",
    );
    assert_eq!(decide("2027-05-17", None), Err(misma.clone()));
    let con_nota = ocurrencia(5, "2027-05-15", "pendiente");
    assert_eq!(decide("2027-05-17", Some(&con_nota)), Err(misma));
    // Hacerla el sábado es una decisión de la persona: gana.
    assert_eq!(decide("2027-05-15", None), Ok(()));
    let pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2027-05-20".to_string()),
        ..ocurrencia(5, "2027-05-15", "pospuesta")
    };
    assert_eq!(decide("2027-05-15", Some(&pospuesta)), Ok(()));
    // Volver al día en que toca es deshacer el posponer.
    assert_eq!(
        decide("2027-05-17", Some(&pospuesta)),
        Err(validacion(
            "Para volver a su fecha original, deshaz el posponer",
            "fecha_nueva",
        ))
    );
}
