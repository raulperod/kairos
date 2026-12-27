//! Pruebas de la edición de toda la serie, el corte, las pausas y la eliminación.

use super::a_cargo::{ACargo, ACargoPedido, ResponsableSerie};
use super::edicion::*;
use super::filas::{FilaPausa, FilaSerie, FilaSubtarea};
use crate::error::ErrorApi;
use crate::recurrencia::util_pruebas::{de_apoyo, fechas, festivos};
use crate::recurrencia::{
    DiasSemana, Festivos, Pausa, Posicion, Regla, Serie, SiNoHabil, saltadas,
};
use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::{Value, json};
use std::sync::Arc;

fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

/// [`super::edicion::planear_corte`] sin festivos.
fn planear_corte(
    fila: &FilaSerie,
    pausas: &[&FilaPausa],
    pedido: &PedidoCorte,
    ultima_registrada: Option<NaiveDate>,
) -> Result<SerieCortada, ErrorApi> {
    super::edicion::planear_corte(fila, pausas, &Arc::default(), pedido, ultima_registrada)
}

/// Campo (y mensaje) de un error de validación; falla si no lo es.
fn campo_de<T: std::fmt::Debug>(resultado: Result<T, ErrorApi>) -> (Option<String>, String) {
    match resultado {
        Err(ErrorApi::Validacion { campo, mensaje }) => (campo, mensaje),
        otro => panic!("se esperaba validación: {otro:?}"),
    }
}

fn campo(resultado: Result<impl std::fmt::Debug, ErrorApi>) -> String {
    campo_de(resultado).0.expect("se esperaba un campo")
}

/// Diaria cada 3 días desde el 1 de noviembre, a las 08:00 por 30 minutos, del 7.
fn fila() -> FilaSerie {
    FilaSerie {
        id: 5,
        titulo: "Regar".to_string(),
        descripcion: None,
        prioridad: "media".to_string(),
        hora: Some("08:00".to_string()),
        duracion_min: Some(30),
        regla_tipo: "diaria".to_string(),
        regla_intervalo: Some(3),
        regla_dias_semana: None,
        regla_dia_mes: None,
        regla_posicion: None,
        regla_mes: None,
        fecha_inicio: "2026-11-01".to_string(),
        fecha_fin: None,
        arrastrar: 0,
        creador_id: 7,
        equipo_id: Some(3),
        creado_en: "2026-11-01T15:00:00Z".to_string(),
        equipo_nombre: None,
        categoria_id: None,
        categoria_nombre: None,
        categoria_color: None,
        creador_nombre: String::new(),
        eliminada_en: None,
        serie_origen_id: None,
        para_equipo: 0,
        plazo_dias: 1,
        si_no_habil: "igual".to_string(),
        a_cargo: Some(ACargo::Personas(vec![ResponsableSerie {
            id: 7,
            nombre: String::new(),
            equipo_id: Some(3),
        }])),
        resueltas: Default::default(),
    }
}

fn pausa(id: i64, desde: &str, hasta: Option<&str>) -> FilaPausa {
    FilaPausa {
        id,
        serie_id: 5,
        desde: desde.to_string(),
        hasta: hasta.map(str::to_string),
    }
}

fn corte(cuerpo: Value) -> PedidoCorte {
    pedido_corte(&cuerpo).unwrap()
}

// --- Edición de toda la serie ---

#[test]
fn cuerpo_vacio_es_422() {
    assert!(matches!(
        edicion_serie(&json!({})),
        Err(ErrorApi::Validacion { campo: None, .. })
    ));
    assert_eq!(campo(edicion_serie(&json!({ "hora": "08:00" }))), "hora");
    let titulo = edicion_serie(&json!({ "titulo": "  Regar plantas " })).unwrap();
    assert_eq!(titulo.titulo.as_deref(), Some("Regar plantas"));
    assert_eq!(titulo.prioridad, None);
    assert_eq!(campo(edicion_serie(&json!({ "titulo": "  " }))), "titulo");
    assert_eq!(campo(edicion_serie(&json!({ "titulo": null }))), "titulo");
    assert_eq!(
        campo(edicion_serie(&json!({ "prioridad": "urgente" }))),
        "prioridad"
    );
    assert_eq!(
        campo(edicion_serie(&json!({ "prioridad": null }))),
        "prioridad"
    );
    let prioridad = edicion_serie(&json!({ "prioridad": "baja" })).unwrap();
    assert_eq!(prioridad.prioridad.as_deref(), Some("baja"));
}

#[test]
fn descripcion_null_la_borra_y_ausente_la_conserva() {
    let borra = edicion_serie(&json!({ "descripcion": null })).unwrap();
    assert_eq!(borra.descripcion, Some(None));
    let vacia = edicion_serie(&json!({ "descripcion": "   " })).unwrap();
    assert_eq!(vacia.descripcion, Some(None));
    let nueva = edicion_serie(&json!({ "descripcion": " Con agua " })).unwrap();
    assert_eq!(nueva.descripcion, Some(Some("Con agua".to_string())));
    let ausente = edicion_serie(&json!({ "titulo": "Regar" })).unwrap();
    assert_eq!(ausente.descripcion, None);
    assert_eq!(
        campo(edicion_serie(&json!({ "descripcion": 3 }))),
        "descripcion"
    );
}

#[test]
fn categoria_null_la_quita() {
    let quita = edicion_serie(&json!({ "categoria_id": null })).unwrap();
    assert_eq!(quita.categoria_id, Some(None));
    let pone = edicion_serie(&json!({ "categoria_id": 9 })).unwrap();
    assert_eq!(pone.categoria_id, Some(Some(9)));
    assert_eq!(
        edicion_serie(&json!({ "titulo": "x" }))
            .unwrap()
            .categoria_id,
        None
    );
    for mala in [json!(0), json!("9"), json!(-2)] {
        assert_eq!(
            campo(edicion_serie(&json!({ "categoria_id": mala.clone() }))),
            "categoria_id",
            "{mala}"
        );
    }
}

#[test]
fn subtareas_con_id_repetido_es_422() {
    let lista = edicion_serie(&json!({ "subtareas": [
        { "id": 4, "titulo": " Abrir " }, { "titulo": "Nueva" }, { "id": 2, "titulo": "Cerrar" },
    ] }))
    .unwrap();
    assert_eq!(
        lista.subtareas,
        Some(vec![
            SubtareaEditada {
                id: Some(4),
                titulo: "Abrir".to_string()
            },
            SubtareaEditada {
                id: None,
                titulo: "Nueva".to_string()
            },
            SubtareaEditada {
                id: Some(2),
                titulo: "Cerrar".to_string()
            },
        ])
    );
    let vacia = edicion_serie(&json!({ "subtareas": [] })).unwrap();
    assert_eq!(vacia.subtareas, Some(Vec::new()));
    let repetido = json!({ "subtareas": [
        { "id": 4, "titulo": "Abrir" }, { "id": 4, "titulo": "Otra" },
    ] });
    assert_eq!(
        campo_de(edicion_serie(&repetido)),
        (
            Some("subtareas".to_string()),
            "Una subtarea aparece dos veces".to_string()
        )
    );
    let veintiuna: Vec<Value> = (1..=21)
        .map(|i| json!({ "titulo": format!("P{i}") }))
        .collect();
    for mala in [
        json!(veintiuna),
        json!([{ "titulo": "  " }]),
        json!([{ "id": 0, "titulo": "x" }]),
        json!([{ "id": "4", "titulo": "x" }]),
        json!([{ "titulo": "x", "hecha": true }]),
        json!(["x"]),
        json!(null),
    ] {
        assert_eq!(
            campo(edicion_serie(&json!({ "subtareas": mala.clone() }))),
            "subtareas",
            "{mala}"
        );
    }
}

#[test]
fn campos_dice_los_que_vinieron_en_orden_fijo() {
    let dos = edicion_serie(&json!({ "prioridad": "alta", "titulo": "Regar" })).unwrap();
    assert_eq!(dos.campos(), vec!["titulo", "prioridad"]);
    let todos = edicion_serie(&json!({
        "subtareas": [], "categoria_id": null, "descripcion": null, "prioridad": "baja", "titulo": "R",
    }))
    .unwrap();
    assert_eq!(
        todos.campos(),
        vec![
            "titulo",
            "descripcion",
            "prioridad",
            "categoria_id",
            "subtareas"
        ]
    );
}

#[test]
fn edicion_con_plazo_dias() {
    let edicion = edicion_serie(&json!({ "plazo_dias": 3 })).unwrap();
    assert_eq!(edicion.plazo_dias, Some(3));
    assert_eq!(edicion.campos(), vec!["plazo_dias"]);
    assert_eq!(
        edicion_serie(&json!({ "titulo": "Regar" }))
            .unwrap()
            .plazo_dias,
        None
    );
    // `null` no quita el plazo: es 422, como cualquier valor que no sea un entero de 1 a 31.
    for malo in [json!(null), json!(0), json!(32), json!("3"), json!(2.5)] {
        assert_eq!(
            campo_de(edicion_serie(&json!({ "plazo_dias": malo }))),
            (
                Some("plazo_dias".to_string()),
                "El plazo es de 1 a 31 días".to_string()
            ),
            "{malo}"
        );
    }
}

#[test]
fn el_plazo_editado_se_valida_contra_la_regla_guardada() {
    // Cada 3 días desde el domingo 1: el máximo es 3 y la siguiente, el miércoles 4.
    assert!(plazo_editado(&fila(), &[], 3).is_ok());
    assert_eq!(
        campo_de(plazo_editado(&fila(), &[], 4)),
        (
            Some("plazo_dias".to_string()),
            "Hasta 3 días: la siguiente es el miércoles 4".to_string()
        )
    );
}

#[test]
fn el_corte_conserva_el_plazo_guardado_o_usa_el_del_cuerpo() {
    let con_plazo = FilaSerie {
        plazo_dias: 3,
        ..fila()
    };
    // Sin `plazo_dias`, el guardado: en sitio y partiendo.
    for desde in ["2026-11-01", "2026-11-13"] {
        let pedido = corte(json!({ "desde": desde, "hora": "09:00" }));
        let cortada = planear_corte(&con_plazo, &[], &pedido, None).unwrap();
        assert_eq!(cortada.serie.plazo_dias, 3, "{desde}");
    }
    // Solo el plazo ya es un cambio.
    let pedido = corte(json!({ "desde": "2026-11-13", "plazo_dias": 2 }));
    assert_eq!(pedido.plazo_dias, Some(2));
    let cortada = planear_corte(&con_plazo, &[], &pedido, None).unwrap();
    assert_eq!(cortada.serie.plazo_dias, 2);
    assert_eq!(
        campo(pedido_corte(
            &json!({ "desde": "2026-11-13", "plazo_dias": 0 })
        )),
        "plazo_dias"
    );
}

#[test]
fn el_corte_revalida_el_plazo_guardado_contra_la_regla_nueva() {
    let con_plazo = FilaSerie {
        plazo_dias: 3,
        ..fila()
    };
    let diaria = corte(json!({
        "desde": "2026-11-13", "regla_tipo": "diaria", "regla_intervalo": 1,
    }));
    assert_eq!(
        campo_de(planear_corte(&con_plazo, &[], &diaria, None)),
        (
            Some("plazo_dias".to_string()),
            "Hasta 1 día: la siguiente es el sábado 14".to_string()
        )
    );
    // Con el plazo que cabe en la regla nueva, sí.
    let con_uno = corte(json!({
        "desde": "2026-11-13", "regla_tipo": "diaria", "regla_intervalo": 1, "plazo_dias": 1,
    }));
    let cortada = planear_corte(&con_plazo, &[], &con_uno, None).unwrap();
    assert_eq!(cortada.serie.plazo_dias, 1);
}

fn subtarea(id: i64, serie_id: i64, titulo: &str, orden: i64) -> FilaSubtarea {
    FilaSubtarea {
        id,
        serie_id,
        titulo: titulo.to_string(),
        orden,
    }
}

#[test]
fn subtarea_con_id_ajeno_a_la_serie_es_422() {
    let existentes = [subtarea(2, 5, "Abrir", 1), subtarea(4, 5, "Cerrar", 2)];
    let editadas = |ids: &[Option<i64>]| -> Vec<SubtareaEditada> {
        ids.iter()
            .map(|id| SubtareaEditada {
                id: *id,
                titulo: "T".to_string(),
            })
            .collect()
    };
    assert!(subtareas_de_la_serie(&editadas(&[Some(4), None, Some(2)]), &existentes).is_ok());
    assert!(subtareas_de_la_serie(&editadas(&[]), &existentes).is_ok());
    assert_eq!(
        campo(subtareas_de_la_serie(
            &editadas(&[Some(2), Some(9)]),
            &existentes
        )),
        "subtareas"
    );
}

#[test]
fn serie_con_subtareas_es_la_del_detalle_con_sus_subtareas_en_orden() {
    let valor = serie_con_subtareas(
        &fila(),
        &[subtarea(4, 5, "Cerrar", 2), subtarea(2, 5, "Abrir", 1)],
    )
    .unwrap();
    let Value::Object(mapa) = &valor else {
        panic!("se esperaba un objeto: {valor}");
    };
    let Value::Object(detalle) = fila().json_detalle().unwrap() else {
        panic!("json_detalle no es un objeto");
    };
    for (clave, esperado) in &detalle {
        assert_eq!(mapa.get(clave), Some(esperado), "{clave}");
    }
    assert_eq!(mapa.len(), detalle.len() + 1);
    assert_eq!(
        mapa.get("subtareas"),
        Some(&json!([
            { "id": 2, "titulo": "Abrir", "orden": 1 },
            { "id": 4, "titulo": "Cerrar", "orden": 2 },
        ]))
    );
}

// --- Corte "esta y las siguientes" ---

#[test]
fn desde_igual_al_inicio_es_en_sitio() {
    let pedido = corte(json!({ "desde": "2026-11-01", "hora": "09:00" }));
    let cortada = planear_corte(&fila(), &[], &pedido, None).unwrap();
    assert!(cortada.en_sitio);
    assert_eq!(cortada.fin_anterior, None);
    assert_eq!(cortada.serie.fecha_inicio, f("2026-11-01"));
    assert_eq!(cortada.hora.as_deref(), Some("09:00"));
}

#[test]
fn desde_posterior_parte_y_termina_la_anterior_el_dia_previo() {
    let pedido = corte(json!({ "desde": "2026-11-12", "responsable_id": 8 }));
    let cortada = planear_corte(&fila(), &[], &pedido, Some(f("2026-11-10"))).unwrap();
    assert!(!cortada.en_sitio);
    assert_eq!(cortada.fin_anterior, Some(f("2026-11-11")));
    assert_eq!(cortada.serie.fecha_inicio, f("2026-11-12"));
    assert_eq!(cortada.a_cargo, ACargoPedido::Personas(vec![8]));
    // Hasta el fin de la serie, inclusive.
    let con_fin = FilaSerie {
        fecha_fin: Some("2026-11-20".to_string()),
        ..fila()
    };
    let ultimo = planear_corte(
        &con_fin,
        &[],
        &corte(json!({ "desde": "2026-11-20", "arrastrar": true })),
        None,
    )
    .unwrap();
    assert_eq!(ultimo.fin_anterior, Some(f("2026-11-19")));
    assert_eq!(ultimo.serie.fecha_fin, Some(f("2026-11-20")));
    let despues = planear_corte(
        &con_fin,
        &[],
        &corte(json!({ "desde": "2026-11-21", "arrastrar": true })),
        None,
    );
    assert_eq!(campo(despues), "desde");
}

#[test]
fn desde_antes_del_inicio_es_422() {
    let pedido = corte(json!({ "desde": "2026-10-31", "hora": "09:00" }));
    assert_eq!(campo(planear_corte(&fila(), &[], &pedido, None)), "desde");
    for malo in [
        json!({ "hora": "09:00" }),
        json!({ "desde": "2026-02-30", "hora": "09:00" }),
    ] {
        assert_eq!(campo(pedido_corte(&malo)), "desde", "{malo}");
    }
}

#[test]
fn con_fecha_resuelta_en_o_despues_de_desde_es_422_y_dice_la_primera_fecha_posible() {
    let pedido = corte(json!({ "desde": "2026-11-12", "hora": "09:00" }));
    for (ultima, primera) in [("2026-11-12", "2026-11-13"), ("2026-11-15", "2026-11-16")] {
        assert_eq!(
            campo_de(planear_corte(&fila(), &[], &pedido, Some(f(ultima)))),
            (
                Some("desde".to_string()),
                format!(
                    "Ya hay fechas resueltas desde ese día. La primera fecha posible es el {primera}"
                )
            )
        );
    }
    assert!(planear_corte(&fila(), &[], &pedido, Some(f("2026-11-11"))).is_ok());
}

#[test]
fn hereda_lo_que_no_viene() {
    let con_fin = FilaSerie {
        fecha_fin: Some("2026-12-31".to_string()),
        ..fila()
    };
    let cortada = planear_corte(
        &con_fin,
        &[],
        &corte(json!({ "desde": "2026-11-12", "arrastrar": true })),
        None,
    )
    .unwrap();
    assert_eq!(cortada.serie.regla, Regla::Diaria { intervalo: 3 });
    assert_eq!(cortada.serie.fecha_fin, Some(f("2026-12-31")));
    assert!(cortada.serie.arrastrar);
    assert_eq!(cortada.hora.as_deref(), Some("08:00"));
    assert_eq!(cortada.duracion_min, Some(30));
    assert_eq!(cortada.a_cargo, ACargoPedido::Personas(vec![7]));
    // Lo que viene en `null` se quita.
    let sin_hora = planear_corte(
        &con_fin,
        &[],
        &corte(
            json!({ "desde": "2026-11-12", "hora": null, "duracion_min": null,
                       "fecha_fin": null }),
        ),
        None,
    )
    .unwrap();
    assert_eq!(sin_hora.hora, None);
    assert_eq!(sin_hora.duracion_min, None);
    assert_eq!(sin_hora.serie.fecha_fin, None);
    assert!(!sin_hora.serie.arrastrar);
    // Quitar la hora sin quitar la duración heredada es 422.
    let duracion_sola = planear_corte(
        &con_fin,
        &[],
        &corte(json!({ "desde": "2026-11-12", "hora": null })),
        None,
    );
    assert_eq!(campo(duracion_sola), "duracion_min");
    // Un fin anterior a `desde` es 422 en `fecha_fin`.
    let fin_previo = planear_corte(
        &con_fin,
        &[],
        &corte(json!({ "desde": "2026-11-12", "fecha_fin": "2026-11-11" })),
        None,
    );
    assert_eq!(campo(fin_previo), "fecha_fin");
}

#[test]
fn regla_incompleta_es_422_en_su_campo() {
    let casos = [
        (json!({ "regla_intervalo": 2 }), "regla_tipo"),
        (
            json!({ "regla_tipo": "semanal", "regla_intervalo": 1 }),
            "regla_dias_semana",
        ),
        (json!({ "regla_tipo": "diaria" }), "regla_intervalo"),
        (
            json!({ "regla_tipo": "anual", "regla_mes": 2 }),
            "regla_dia_mes",
        ),
        (json!({ "regla_tipo": "quincenal" }), "regla_tipo"),
        (
            json!({ "regla_tipo": "diaria", "regla_intervalo": "2" }),
            "regla_intervalo",
        ),
    ];
    for (regla, esperado) in casos {
        let mut cuerpo = regla.clone();
        cuerpo["desde"] = json!("2026-11-12");
        assert_eq!(campo(pedido_corte(&cuerpo)), esperado, "{regla}");
    }
    let semanal = corte(json!({
        "desde": "2026-11-12", "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 1,
    }));
    assert!(matches!(semanal.regla, Some(Regla::Semanal { .. })));
    assert_eq!(
        campo(pedido_corte(
            &json!({ "desde": "2026-11-12", "titulo": "x" })
        )),
        "titulo"
    );
}

#[test]
fn sin_cambios_es_422() {
    for cuerpo in [
        json!({ "desde": "2026-11-12" }),
        json!({ "desde": "2026-11-12", "regla_intervalo": null }),
    ] {
        assert_eq!(campo(pedido_corte(&cuerpo)), "desde", "{cuerpo}");
    }
    let (_, mensaje) = campo_de(pedido_corte(&json!({ "desde": "2026-11-12" })));
    assert_eq!(mensaje, "Indica al menos un cambio además de la fecha");
}

#[test]
fn corte_con_solo_el_mismo_responsable_es_sin_cambios() {
    // `fila()` es de la persona 7: pedirla a ella misma no cambia nada.
    let mismo = corte(json!({ "desde": "2026-11-13", "responsable_id": 7 }));
    assert_eq!(
        campo_de(planear_corte(&fila(), &[], &mismo, None)),
        (
            Some("desde".to_string()),
            "Indica al menos un cambio además de la fecha".to_string()
        )
    );
    // Con otro cambio, o con otro responsable, sí se planea.
    let con_hora = corte(json!({ "desde": "2026-11-13", "responsable_id": 7, "hora": "09:00" }));
    assert!(planear_corte(&fila(), &[], &con_hora, None).is_ok());
    let otro = corte(json!({ "desde": "2026-11-13", "responsable_id": 8 }));
    assert!(planear_corte(&fila(), &[], &otro, None).is_ok());
}

#[test]
fn la_pausa_abierta_pasa_a_la_nueva_recortada() {
    let abierta = pausa(1, "2026-11-05", None);
    let cruza = pausa(2, "2026-11-03", Some("2026-11-12"));
    let futura = pausa(3, "2026-11-20", Some("2026-11-25"));
    let cortada = planear_corte(
        &fila(),
        &[&cruza, &futura, &abierta],
        &corte(json!({ "desde": "2026-11-12", "hora": "09:00" })),
        None,
    )
    .unwrap();
    assert_eq!(
        cortada.serie.pausas,
        vec![
            Pausa {
                desde: f("2026-11-12"),
                hasta: Some(f("2026-11-12"))
            },
            Pausa {
                desde: f("2026-11-20"),
                hasta: Some(f("2026-11-25"))
            },
            Pausa {
                desde: f("2026-11-12"),
                hasta: None
            },
        ]
    );
}

#[test]
fn la_pausa_ya_cerrada_antes_de_desde_no_pasa() {
    let cerrada = pausa(1, "2026-11-03", Some("2026-11-11"));
    let cortada = planear_corte(
        &fila(),
        &[&cerrada],
        &corte(json!({ "desde": "2026-11-12", "hora": "09:00" })),
        None,
    )
    .unwrap();
    assert!(cortada.serie.pausas.is_empty());
}

#[test]
fn intervalo_de_la_nueva_cuenta_desde_desde() {
    let cortada = planear_corte(
        &fila(),
        &[],
        &corte(json!({ "desde": "2026-11-12", "hora": "09:00" })),
        None,
    )
    .unwrap();
    assert_eq!(
        fechas(&cortada.serie, f("2026-11-12"), f("2026-11-19")),
        ["2026-11-12", "2026-11-15", "2026-11-18"].map(f)
    );
}

/// Única del 15 de noviembre (guarda `fecha_fin` NULL, como en el alta).
fn unica() -> FilaSerie {
    FilaSerie {
        regla_tipo: "unica".to_string(),
        regla_intervalo: None,
        fecha_inicio: "2026-11-15".to_string(),
        arrastrar: 1,
        ..fila()
    }
}

#[test]
fn cortar_una_unica_despues_de_su_fecha_es_422_en_desde() {
    for desde in ["2026-11-16", "2026-12-01"] {
        let pedido = corte(json!({ "desde": desde, "hora": "09:00" }));
        assert_eq!(
            campo_de(planear_corte(&unica(), &[], &pedido, None)),
            (
                Some("desde".to_string()),
                "Una actividad de una sola vez solo se puede cambiar desde su fecha".to_string()
            ),
            "{desde}"
        );
    }
    // También si el corte la volvería recurrente.
    let recurrente = corte(json!({
        "desde": "2026-11-20", "regla_tipo": "diaria", "regla_intervalo": 1,
    }));
    assert_eq!(
        campo(planear_corte(&unica(), &[], &recurrente, None)),
        "desde"
    );
}

#[test]
fn cortar_una_unica_en_sitio_puede_volverla_recurrente() {
    let pedido = corte(json!({
        "desde": "2026-11-15", "regla_tipo": "diaria", "regla_intervalo": 1, "hora": "07:00",
    }));
    let cortada = planear_corte(&unica(), &[], &pedido, None).unwrap();
    assert!(cortada.en_sitio);
    assert_eq!(cortada.fin_anterior, None);
    assert_eq!(cortada.serie.regla, Regla::Diaria { intervalo: 1 });
    assert_eq!(cortada.serie.fecha_inicio, f("2026-11-15"));
    assert_eq!(cortada.hora.as_deref(), Some("07:00"));
    assert_eq!(
        fechas(&cortada.serie, f("2026-11-15"), f("2026-11-17")),
        ["2026-11-15", "2026-11-16", "2026-11-17"].map(f)
    );
}

// --- Cortes con fechas movidas ---

/// `regla` desde el 1 de enero de 2027, del 7.
fn con_regla(regla: &Regla, si: SiNoHabil) -> FilaSerie {
    let campos = regla.a_campos();
    FilaSerie {
        regla_tipo: campos.tipo,
        regla_intervalo: campos.intervalo,
        regla_dias_semana: campos.dias_semana,
        regla_dia_mes: campos.dia_mes,
        regla_posicion: campos.posicion,
        regla_mes: campos.mes,
        fecha_inicio: "2027-01-01".to_string(),
        si_no_habil: si.como_texto().to_string(),
        ..fila()
    }
}

/// Mensual del 15: en 2027, el 15 de mayo es sábado y el 15 de marzo, lunes festivo.
fn del_15(si: SiNoHabil) -> FilaSerie {
    con_regla(
        &Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        },
        si,
    )
}

/// La anterior (`None` si el corte es en sitio) y la nueva de un corte con esos festivos.
fn partir(
    fila: &FilaSerie,
    lista: &Arc<Festivos>,
    cuerpo: Value,
) -> Result<(Option<Serie>, SerieCortada), ErrorApi> {
    let cortada = super::edicion::planear_corte(fila, &[], lista, &corte(cuerpo), None)?;
    let anterior = cortada.fin_anterior.map(|fin| Serie {
        fecha_fin: Some(fin),
        ..fila.serie(&[], lista).unwrap()
    });
    assert_eq!(anterior.is_none(), cortada.en_sitio);
    Ok((anterior, cortada))
}

/// Las que tocan en 2027.
fn del_anio(serie: &Serie) -> Vec<NaiveDate> {
    fechas(serie, f("2027-01-01"), f("2027-12-31"))
}

/// Las que tocan entre las dos series en [desde, hasta], ordenadas.
fn juntas(
    (anterior, cortada): &(Option<Serie>, SerieCortada),
    desde: &str,
    hasta: &str,
) -> Vec<NaiveDate> {
    let mut todas = fechas(&cortada.serie, f(desde), f(hasta));
    if let Some(anterior) = anterior {
        todas.extend(fechas(anterior, f(desde), f(hasta)));
    }
    todas.sort();
    todas
}

#[test]
fn corte_en_la_fecha_que_toca_se_la_lleva() {
    let partes = partir(
        &del_15(SiNoHabil::Siguiente),
        &de_apoyo(),
        json!({ "desde": "2027-05-17", "responsable_id": 8 }),
    )
    .unwrap();
    let (Some(anterior), cortada) = &partes else {
        panic!("se esperaba una partición");
    };
    assert_eq!(cortada.fin_anterior, Some(f("2027-04-15")));
    assert_eq!(cortada.limite, f("2027-04-16"));
    assert_eq!(cortada.serie.fecha_inicio, f("2027-05-15"));
    assert_eq!(cortada.serie.si_no_habil, SiNoHabil::Siguiente);
    let mayo = |serie: &Serie| fechas(serie, f("2027-05-01"), f("2027-05-31"));
    assert_eq!(mayo(&cortada.serie), [f("2027-05-17")]);
    assert_eq!(mayo(anterior), []);
}

#[test]
fn corte_con_otra_regla_no_deja_dos() {
    let partes = partir(
        &del_15(SiNoHabil::Siguiente),
        &de_apoyo(),
        json!({ "desde": "2027-05-17", "regla_tipo": "semanal", "regla_intervalo": 1,
                "regla_dias_semana": 1 }),
    )
    .unwrap();
    assert_eq!(partes.1.serie.fecha_inicio, f("2027-05-17"));
    assert_eq!(
        juntas(&partes, "2027-05-01", "2027-05-23"),
        [f("2027-05-17")]
    );
}

#[test]
fn corte_que_cruza_por_anterior() {
    let partes = partir(
        &del_15(SiNoHabil::Anterior),
        &de_apoyo(),
        json!({ "desde": "2027-03-15", "responsable_id": 8 }),
    )
    .unwrap();
    assert_eq!(partes.1.fin_anterior, Some(f("2027-03-15")));
    assert_eq!(partes.1.limite, f("2027-03-16"));
    assert_eq!(
        fechas(&partes.1.serie, f("2027-03-01"), f("2027-04-30")),
        [f("2027-04-15")]
    );
    assert_eq!(
        juntas(&partes, "2027-03-01", "2027-03-31"),
        [f("2027-03-12")]
    );
}

#[test]
fn el_choque_no_revive() {
    let lista = festivos(&["2027-05-14"]);
    let diaria = con_regla(&Regla::Diaria { intervalo: 1 }, SiNoHabil::Siguiente);
    for cambio in [
        json!({ "desde": "2027-05-17", "responsable_id": 8 }),
        json!({ "desde": "2027-05-17", "si_no_habil": "saltar" }),
    ] {
        let partes = partir(&diaria, &lista, cambio.clone()).unwrap();
        assert_eq!(
            juntas(&partes, "2027-05-13", "2027-05-18"),
            [
                "2027-05-13",
                "2027-05-15",
                "2027-05-16",
                "2027-05-17",
                "2027-05-18"
            ]
            .map(f),
            "{cambio}"
        );
    }
}

#[test]
fn cambio_de_tipo_toma_su_valor() {
    let lunes = con_regla(
        &Regla::Semanal {
            intervalo: 1,
            dias: DiasSemana::de(&[Weekday::Mon]),
        },
        SiNoHabil::Saltar,
    );
    let queda = |fila: &FilaSerie, cambio: Value| {
        let mut cuerpo = cambio;
        cuerpo["desde"] = json!("2027-04-05");
        partir(fila, &de_apoyo(), cuerpo)
            .unwrap()
            .1
            .serie
            .si_no_habil
    };
    let mensual = json!({ "regla_tipo": "mensual_dia", "regla_intervalo": 1, "regla_dia_mes": 15 });
    assert_eq!(queda(&lunes, mensual.clone()), SiNoHabil::Siguiente);
    // Con otro valor que el del tipo, un cambio de solo los días lo conserva.
    let adelanta = FilaSerie {
        si_no_habil: "anterior".to_string(),
        ..lunes.clone()
    };
    let martes = json!({ "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 2 });
    assert_eq!(queda(&adelanta, martes), SiNoHabil::Anterior);
    // El que viene manda, solo o con otra regla.
    let mut elegido = mensual;
    elegido["si_no_habil"] = json!("igual");
    assert_eq!(queda(&lunes, elegido), SiNoHabil::Igual);
    assert_eq!(
        queda(&lunes, json!({ "si_no_habil": "siguiente" })),
        SiNoHabil::Siguiente
    );
}

#[test]
fn si_no_habil_del_corte_invalido_es_422() {
    for malo in [json!("nunca"), json!(1)] {
        assert_eq!(
            campo_de(pedido_corte(
                &json!({ "desde": "2027-04-05", "si_no_habil": malo })
            )),
            (
                Some("si_no_habil".to_string()),
                "Elige qué pasa en un día no hábil: igual, saltar, siguiente o anterior"
                    .to_string()
            ),
            "{malo}"
        );
    }
    let pedido = corte(json!({ "desde": "2026-11-15", "si_no_habil": "saltar" }));
    assert_eq!(
        campo_de(planear_corte(&unica(), &[], &pedido, None)),
        (
            Some("si_no_habil".to_string()),
            "Una actividad de una sola vez no cambia de día por un festivo".to_string()
        )
    );
}

#[test]
fn una_movida_ya_resuelta_impide_llevarsela_y_dice_desde_cuando_se_puede() {
    let planear = |si, desde: &str, ultima: &str| {
        let pedido = corte(json!({ "desde": desde, "hora": "09:00" }));
        super::edicion::planear_corte(&del_15(si), &[], &de_apoyo(), &pedido, Some(f(ultima)))
    };
    // El 15 de mayo toca el 17: desde el 16 o el 17 sería de la nueva; desde el 18, ya no.
    for desde in ["2027-05-16", "2027-05-17"] {
        let (campo, mensaje) = campo_de(planear(SiNoHabil::Siguiente, desde, "2027-05-15"));
        assert_eq!(campo.as_deref(), Some("desde"));
        assert_eq!(
            mensaje,
            "Ya hay fechas resueltas desde ese día. La primera fecha posible es el 2027-05-18"
        );
    }
    assert!(planear(SiNoHabil::Siguiente, "2027-05-18", "2027-05-15").is_ok());
    assert!(planear(SiNoHabil::Siguiente, "2027-05-17", "2027-04-15").is_ok());
    // El 15 de marzo tocó el 12: desde el 13 ya es de la anterior, aunque su original sea posterior.
    assert!(planear(SiNoHabil::Anterior, "2027-03-13", "2027-03-15").is_ok());
    let (_, mensaje) = campo_de(planear(SiNoHabil::Anterior, "2027-03-12", "2027-03-15"));
    assert!(mensaje.ends_with("es el 2027-03-13"), "{mensaje}");
}

#[test]
fn en_sitio_si_ninguna_toca_antes() {
    let fila = FilaSerie {
        fecha_inicio: "2027-05-01".to_string(),
        ..del_15(SiNoHabil::Siguiente)
    };
    let (anterior, cortada) = partir(
        &fila,
        &de_apoyo(),
        json!({ "desde": "2027-05-17", "responsable_id": 8 }),
    )
    .unwrap();
    assert!(anterior.is_none());
    assert_eq!(cortada.limite, f("2027-05-01"));
    assert_eq!(cortada.serie.fecha_inicio, f("2027-05-15"));
}

#[test]
fn corte_en_la_ultima_que_toca_despues_del_fin() {
    let con_fin = |fin: &str, si| FilaSerie {
        fecha_fin: Some(fin.to_string()),
        ..del_15(si)
    };
    let termina = con_fin("2027-05-15", SiNoHabil::Siguiente);
    let cuerpo = |desde: &str| json!({ "desde": desde, "responsable_id": 8 });
    let partes = partir(&termina, &de_apoyo(), cuerpo("2027-05-17")).unwrap();
    assert_eq!(partes.1.serie.fecha_fin, Some(f("2027-05-15")));
    assert_eq!(
        juntas(&partes, "2027-05-01", "2027-06-30"),
        [f("2027-05-17")]
    );
    assert_eq!(
        campo_de(partir(&termina, &de_apoyo(), cuerpo("2027-05-18"))).1,
        "La fecha no puede ser posterior al fin de la serie"
    );
    // La última ya tocó el 12: desde el 15 no queda nada que llevarse.
    let adelantada = con_fin("2027-03-20", SiNoHabil::Anterior);
    assert_eq!(
        campo_de(partir(&adelantada, &de_apoyo(), cuerpo("2027-03-15"))),
        (
            Some("desde".to_string()),
            "Desde ese día ya no queda ninguna fecha de la serie".to_string()
        )
    );
}

#[test]
fn las_pausas_de_la_nueva_empiezan_en_desde() {
    let abierta = pausa(1, "2027-05-10", Some("2027-05-20"));
    let cortada = super::edicion::planear_corte(
        &del_15(SiNoHabil::Siguiente),
        &[&abierta],
        &de_apoyo(),
        &corte(json!({ "desde": "2027-05-17", "responsable_id": 8 })),
        None,
    )
    .unwrap();
    assert_eq!(cortada.serie.fecha_inicio, f("2027-05-15"));
    assert_eq!(
        cortada.serie.pausas,
        [Pausa {
            desde: f("2027-05-17"),
            hasta: Some(f("2027-05-20")),
        }]
    );
}

/// Semanal de lunes, viernes y sábado con `anterior`: el lunes 15 de marzo es festivo, iba al viernes
/// 12 y chocó. Ninguna fecha cruza al cortar desde el sábado 13.
fn con_una_que_choca() -> FilaSerie {
    let dias = DiasSemana::de(&[Weekday::Mon, Weekday::Fri, Weekday::Sat]);
    con_regla(&Regla::Semanal { intervalo: 1, dias }, SiNoHabil::Anterior)
}

#[test]
fn la_que_choca_no_retiene_lo_que_toca_desde_el_corte() {
    // Con otra regla, el sábado 13 sale una sola vez.
    let saltar = json!({ "desde": "2027-03-13", "si_no_habil": "saltar" });
    let partes = partir(&con_una_que_choca(), &de_apoyo(), saltar).unwrap();
    assert_eq!(
        juntas(&partes, "2027-03-12", "2027-03-19"),
        ["2027-03-12", "2027-03-13", "2027-03-19"].map(f)
    );
    // Si solo cambia la persona, es de la nueva.
    let persona = json!({ "desde": "2027-03-13", "responsable_id": 8 });
    let (_, cortada) = partir(&con_una_que_choca(), &de_apoyo(), persona).unwrap();
    assert_eq!(cortada.fin_anterior, Some(f("2027-03-12")));
    assert_eq!(
        fechas(&cortada.serie, f("2027-03-13"), f("2027-03-13")),
        [f("2027-03-13")]
    );
}

#[test]
fn con_la_del_dia_del_corte_completada_es_422_aunque_otra_choque() {
    let planeada = super::edicion::planear_corte(
        &con_una_que_choca(),
        &[],
        &de_apoyo(),
        &corte(json!({ "desde": "2027-03-13", "responsable_id": 8 })),
        Some(f("2027-03-13")),
    );
    let (campo, mensaje) = campo_de(planeada);
    assert_eq!(campo.as_deref(), Some("desde"));
    assert!(
        mensaje.starts_with("Ya hay fechas resueltas desde ese día"),
        "{mensaje}"
    );
}

fn semanal_de(dias: &[Weekday], si: SiNoHabil) -> FilaSerie {
    let dias = DiasSemana::de(dias);
    con_regla(&Regla::Semanal { intervalo: 1, dias }, si)
}

#[test]
fn con_otra_regla_la_retenida_no_sale_doble() {
    // El lunes 15 de marzo tocó el viernes 12 y retiene al sábado 13 en la anterior.
    let adelanta = semanal_de(&[Weekday::Mon, Weekday::Sat], SiNoHabil::Anterior);
    let saltar = json!({ "desde": "2027-03-13", "si_no_habil": "saltar" });
    let partes = partir(&adelanta, &de_apoyo(), saltar.clone()).unwrap();
    assert_eq!(partes.1.fin_anterior, Some(f("2027-03-15")));
    assert_eq!(
        juntas(&partes, "2027-03-12", "2027-03-22"),
        ["2027-03-12", "2027-03-13", "2027-03-20", "2027-03-22"].map(f)
    );
    // Ya completado, el 13 es de la anterior y la nueva no lo vuelve a pedir.
    let cortada = super::edicion::planear_corte(
        &adelanta,
        &[],
        &de_apoyo(),
        &corte(saltar),
        Some(f("2027-03-13")),
    )
    .unwrap();
    assert_eq!(cortada.serie.fecha_inicio, f("2027-03-14"));
    assert_eq!(fechas(&cortada.serie, f("2027-03-13"), f("2027-03-13")), []);

    // El espejo: el viernes 14 de mayo pasa al lunes 17 y el sábado 15 lo retiene.
    let atrasa = semanal_de(&[Weekday::Fri, Weekday::Sat], SiNoHabil::Siguiente);
    let lunes = json!({ "desde": "2027-05-17", "regla_tipo": "semanal", "regla_intervalo": 1,
                        "regla_dias_semana": 1 });
    let partes = partir(&atrasa, &festivos(&["2027-05-14"]), lunes).unwrap();
    assert_eq!(partes.1.serie.fecha_inicio, f("2027-05-18"));
    assert_eq!(
        juntas(&partes, "2027-05-14", "2027-05-24"),
        ["2027-05-15", "2027-05-17", "2027-05-24"].map(f)
    );
}

#[test]
fn con_otra_regla_y_sin_retenidas_empieza_en_desde() {
    // La del 15 de marzo tocó el 12, pero no retiene a ninguna.
    let cuerpo = json!({ "desde": "2027-03-15", "si_no_habil": "saltar" });
    let (_, cortada) = partir(&del_15(SiNoHabil::Anterior), &de_apoyo(), cuerpo).unwrap();
    assert_eq!(cortada.fin_anterior, Some(f("2027-03-15")));
    assert_eq!(cortada.serie.fecha_inicio, f("2027-03-15"));
}

/// Con otra regla u otro `si_no_habil`, ningún día sale en las dos series.
#[test]
fn con_otra_regla_ningun_dia_sale_en_las_dos() {
    use Weekday::{Fri, Mon, Sat, Sun, Wed};
    let semanal = |dias: &[Weekday]| Regla::Semanal {
        intervalo: 1,
        dias: DiasSemana::de(dias),
    };
    let reglas = [
        Regla::Diaria { intervalo: 1 },
        semanal(&[Mon]),
        semanal(&[Mon, Sat]),
        semanal(&[Fri, Sat]),
        semanal(&[Mon, Wed, Fri, Sun]),
        Regla::MensualDia {
            intervalo: 1,
            dia: 15,
        },
        Regla::MensualPosicion {
            intervalo: 1,
            posicion: Posicion::Segundo,
            dias: DiasSemana::de(&[Mon, Sat]),
        },
    ];
    let listas = [
        // Sueltos, en viernes y en lunes, y un puente.
        festivos(&["2027-05-14", "2027-05-31"]),
        festivos(&["2027-05-13", "2027-05-14", "2027-05-17", "2027-05-18"]),
    ];
    // Las que pueden repetir más días: cada día y las que incluyen el sábado.
    let otras = [reglas[0].clone(), reglas[2].clone()];
    let valores = [
        SiNoHabil::Igual,
        SiNoHabil::Saltar,
        SiNoHabil::Siguiente,
        SiNoHabil::Anterior,
    ];
    let mut retuvieron = 0;
    for lista in &listas {
        for (regla, si) in reglas.iter().flat_map(|r| valores.map(|si| (r, si))) {
            let fila = con_regla(regla, si);
            for (otra, otro_si) in otras.iter().flat_map(|r| valores.map(|si| (r, si))) {
                if (otra, otro_si) == (regla, si) {
                    continue;
                }
                let campos = otra.a_campos();
                for desde in f("2027-04-25").iter_days().take(60) {
                    let cuerpo = json!({
                        "desde": desde.to_string(), "si_no_habil": otro_si.como_texto(),
                        "regla_tipo": &campos.tipo, "regla_intervalo": campos.intervalo,
                        "regla_dias_semana": campos.dias_semana, "regla_dia_mes": campos.dia_mes,
                        "regla_posicion": campos.posicion,
                    });
                    let (anterior, cortada) = partir(&fila, lista, cuerpo).unwrap();
                    // Nada toca a más de 31 días de su original: la anterior no pasa de ahí.
                    let (inicio, fin) = (desde, desde + chrono::Days::new(2 * 31));
                    let conserva = anterior
                        .map(|s| fechas(&s, inicio, fin))
                        .unwrap_or_default();
                    let nuevas = fechas(&cortada.serie, inicio, fin);
                    assert!(
                        conserva.iter().all(|dia| !nuevas.contains(dia)),
                        "{regla:?} {si:?} -> {otra:?} {otro_si:?} {desde}"
                    );
                    retuvieron += u32::from(!conserva.is_empty());
                }
            }
        }
    }
    assert!(retuvieron > 0);
}

#[test]
fn el_fin_pedido_antes_del_inicio_de_la_nueva_es_422_en_fecha_fin() {
    // La del 15 de marzo tocó el 12: la nueva empieza el 15 de abril.
    let planear = |fin: &str| {
        let cuerpo = json!({ "desde": "2027-03-15", "fecha_fin": fin });
        partir(&del_15(SiNoHabil::Anterior), &de_apoyo(), cuerpo)
    };
    // El mismo error que un fin anterior a `desde`.
    let previo = campo_de(planear("2027-03-14"));
    assert_eq!(previo.0.as_deref(), Some("fecha_fin"));
    assert_eq!(campo_de(planear("2027-03-31")), previo);
    assert!(planear("2027-04-15").is_ok());
}

/// Sin cambiar la regla, las dos series juntas dan las fechas que daba la original, cada una una
/// sola vez.
///
/// Se aceptan dos excepciones. La primera (una semanal que incluye el sábado o el domingo, que no se mueven):
/// si una fecha pasa por encima de ese día, el corte no puede separarlas y las dos se quedan en la
/// anterior, aunque una toque en `desde` o después. No se pierde ni se repite ninguna: solo cambia
/// de qué lado queda.
///
/// La segunda, con `anterior` y también con sábado o domingo: una fecha que se adelantaba a un día
/// que ya es de la anterior chocaba y no salía. Si ningún inicio de la nueva lo evita, sale de más
/// el día hábil siguiente.
#[test]
fn sin_cambiar_la_regla_no_se_pierde_ni_se_repite_ninguna() {
    use Weekday::{Fri, Mon, Sat, Sun, Thu, Tue, Wed};
    let semanal = |intervalo, dias: &[Weekday]| Regla::Semanal {
        intervalo,
        dias: DiasSemana::de(dias),
    };
    let mensual = |intervalo, dia| Regla::MensualDia { intervalo, dia };
    let posicion = |posicion, dias: &[Weekday]| Regla::MensualPosicion {
        intervalo: 1,
        posicion,
        dias: DiasSemana::de(dias),
    };
    let reglas = [
        Regla::Diaria { intervalo: 1 },
        semanal(1, &[Mon, Tue, Wed, Thu, Fri]),
        semanal(1, &[Mon, Wed, Fri]),
        semanal(1, &[Mon]),
        semanal(1, &[Fri, Sat]),
        semanal(1, &[Mon, Sat]),
        semanal(1, &[Mon, Fri, Sat]),
        semanal(1, &[Mon, Fri, Sun]),
        semanal(2, &[Mon]),
        semanal(2, &[Tue, Fri]),
        mensual(1, 1),
        mensual(1, 15),
        mensual(1, 31),
        mensual(2, 1),
        mensual(2, 15),
        posicion(Posicion::Primero, &[Mon]),
        posicion(Posicion::Ultimo, &[Mon, Fri]),
        Regla::Anual { mes: 5, dia: 15 },
        Regla::Anual { mes: 5, dia: 1 },
    ];
    let listas = [
        festivos(&["2027-04-30", "2027-05-14", "2027-05-31"]),
        festivos(&["2027-05-03", "2027-05-10", "2027-05-17", "2027-06-01"]),
        festivos(&["2027-05-13", "2027-05-14", "2027-05-17", "2027-05-18"]),
    ];
    let todos = [
        SiNoHabil::Igual,
        SiNoHabil::Saltar,
        SiNoHabil::Siguiente,
        SiNoHabil::Anterior,
    ];
    let (mut cruzaron, mut raros, mut revividas) = (0, 0, 0);
    for regla in &reglas {
        let campos = regla.a_campos();
        let con_fin_de_semana = campos
            .dias_semana
            .is_some_and(|bits| bits & 0b110_0000 != 0);
        for si in todos {
            for lista in &listas {
                let fila = con_regla(regla, si);
                let original = fila.serie(&[], lista).unwrap();
                let antes = del_anio(&original);
                for desde in f("2027-04-25").iter_days().take(42) {
                    // Con intervalo, un corte en un día que no es de la serie cuenta desde ahí
                    // (`intervalo_de_la_nueva_cuenta_desde_desde`): se corta en los que tocan.
                    if campos.intervalo.is_some_and(|n| n > 1) && !antes.contains(&desde) {
                        continue;
                    }
                    let caso = format!("{regla:?} {si:?} {desde}");
                    let cuerpo = json!({ "desde": desde.to_string(), "responsable_id": 8 });
                    let (anterior, cortada) = partir(&fila, lista, cuerpo).unwrap();
                    let conserva = anterior.as_ref().map(del_anio).unwrap_or_default();
                    let sigue = del_anio(&cortada.serie);
                    let mut union = [conserva.clone(), sigue.clone()].concat();
                    union.sort();
                    let de_mas = union.iter().find(|dia| !antes.contains(dia)).copied();
                    if let Some(de_mas) = de_mas {
                        assert!(si == SiNoHabil::Anterior && con_fin_de_semana, "{caso}");
                        // Es la que chocaba: una original de `desde` en adelante que no salía.
                        assert!(!saltadas(&original, desde, de_mas).is_empty(), "{caso}");
                        union.retain(|dia| *dia != de_mas);
                        revividas += 1;
                    }
                    assert_eq!(union, antes, "{caso}");
                    assert!(sigue.iter().all(|dia| *dia >= desde), "{caso}");
                    if conserva.iter().any(|dia| *dia >= desde) {
                        assert!(con_fin_de_semana, "{caso}");
                        raros += 1;
                    }
                    if si == SiNoHabil::Igual {
                        assert_eq!(cortada.fin_anterior, desde.pred_opt(), "{caso}");
                        assert_eq!(cortada.serie.fecha_inicio, desde, "{caso}");
                    }
                    cruzaron += u32::from(cortada.fin_anterior != desde.pred_opt());
                }
            }
        }
    }
    assert!(
        cruzaron > 0 && raros > 0 && revividas > 0,
        "{cruzaron} {raros} {revividas}"
    );
    assert_eq!(f("2027-05-15").weekday(), Sat);
}

// --- Pausas ---

#[test]
fn pausa_invertida_es_422() {
    let cuerpo = json!({ "desde": "2026-11-10", "hasta": "2026-11-09" });
    assert_eq!(campo(nueva_pausa(&cuerpo, &[])), "hasta");
    let un_dia = nueva_pausa(
        &json!({ "desde": "2026-11-10", "hasta": "2026-11-10" }),
        &[],
    )
    .unwrap();
    assert_eq!(
        un_dia,
        NuevaPausa {
            desde: f("2026-11-10"),
            hasta: Some(f("2026-11-10"))
        }
    );
    let abierta = nueva_pausa(&json!({ "desde": "2026-11-10", "hasta": null }), &[]).unwrap();
    assert_eq!(abierta.hasta, None);
    for (malo, esperado) in [
        (json!({ "hasta": "2026-11-10" }), "desde"),
        (json!({ "desde": "2026-02-30" }), "desde"),
        (json!({ "desde": "2026-11-10", "otro": 1 }), "otro"),
    ] {
        assert_eq!(campo(nueva_pausa(&malo, &[])), esperado, "{malo}");
    }
    assert_eq!(
        campo(nueva_pausa(
            &json!({ "desde": "2026-11-10", "hasta": "x" }),
            &[]
        )),
        "hasta"
    );
}

#[test]
fn pausa_traslapada_es_422() {
    let existentes = [Pausa {
        desde: f("2026-11-10"),
        hasta: Some(f("2026-11-15")),
    }];
    for (desde, hasta) in [
        ("2026-11-15", Some("2026-11-20")),
        ("2026-11-05", Some("2026-11-10")),
        ("2026-11-11", Some("2026-11-12")),
        ("2026-11-01", None),
    ] {
        let cuerpo = json!({ "desde": desde, "hasta": hasta });
        assert_eq!(
            campo_de(nueva_pausa(&cuerpo, &existentes)),
            (
                Some("desde".to_string()),
                "Se traslapa con otra pausa de la serie".to_string()
            ),
            "{cuerpo}"
        );
    }
    let antes = json!({ "desde": "2026-11-01", "hasta": "2026-11-09" });
    assert!(nueva_pausa(&antes, &existentes).is_ok());
    let despues = json!({ "desde": "2026-11-16" });
    assert!(nueva_pausa(&despues, &existentes).is_ok());
}

#[test]
fn pausa_abierta_traslapa_con_todo_lo_posterior() {
    let existentes = [Pausa {
        desde: f("2026-11-10"),
        hasta: None,
    }];
    for desde in ["2026-11-10", "2026-11-11", "2027-06-01"] {
        let cuerpo = json!({ "desde": desde, "hasta": "2027-12-31" });
        assert_eq!(campo(nueva_pausa(&cuerpo, &existentes)), "desde", "{desde}");
    }
    let antes = json!({ "desde": "2026-11-01", "hasta": "2026-11-09" });
    assert!(nueva_pausa(&antes, &existentes).is_ok());
}

#[test]
fn cierre_antes_del_inicio_es_422() {
    let abierta = Pausa {
        desde: f("2026-11-10"),
        hasta: None,
    };
    assert_eq!(
        campo(cierre_de_pausa(&json!({ "hasta": "2026-11-08" }), &abierta)),
        "hasta"
    );
    assert_eq!(
        cierre_de_pausa(&json!({ "hasta": "2026-11-09" }), &abierta).unwrap(),
        f("2026-11-09")
    );
    assert_eq!(
        cierre_de_pausa(&json!({ "hasta": "2026-11-20" }), &abierta).unwrap(),
        f("2026-11-20")
    );
    for malo in [
        json!({}),
        json!({ "hasta": null }),
        json!({ "hasta": "2026-13-01" }),
    ] {
        assert_eq!(campo(cierre_de_pausa(&malo, &abierta)), "hasta", "{malo}");
    }
}

#[test]
fn cerrar_el_dia_anterior_al_inicio_quita_la_pausa() {
    let abierta = Pausa {
        desde: f("2026-11-10"),
        hasta: None,
    };
    assert_eq!(
        cerrar_pausa(&json!({ "hasta": "2026-11-09" }), &abierta, &[]).unwrap(),
        CierrePausa::Quitar
    );
    assert_eq!(
        cerrar_pausa(&json!({ "hasta": "2026-11-10" }), &abierta, &[]).unwrap(),
        CierrePausa::Cerrar(f("2026-11-10"))
    );
    assert_eq!(
        campo(cerrar_pausa(
            &json!({ "hasta": "2026-11-08" }),
            &abierta,
            &[]
        )),
        "hasta"
    );
}

#[test]
fn cerrar_sin_traslapar_con_otra_pausa() {
    let cerrada = Pausa {
        desde: f("2026-11-01"),
        hasta: Some(f("2026-11-05")),
    };
    let siguiente = Pausa {
        desde: f("2026-11-20"),
        hasta: None,
    };
    // Alargar la cerrada hasta tocar la siguiente: 422 en `hasta`.
    for hasta in ["2026-11-20", "2026-12-31"] {
        assert_eq!(
            campo_de(cerrar_pausa(
                &json!({ "hasta": hasta }),
                &cerrada,
                std::slice::from_ref(&siguiente)
            )),
            (
                Some("hasta".to_string()),
                "Se traslapa con otra pausa de la serie".to_string()
            ),
            "{hasta}"
        );
    }
    assert_eq!(
        cerrar_pausa(&json!({ "hasta": "2026-11-19" }), &cerrada, &[siguiente]).unwrap(),
        CierrePausa::Cerrar(f("2026-11-19"))
    );
    // Quitarla nunca traslapa.
    let otra = Pausa {
        desde: f("2026-10-01"),
        hasta: None,
    };
    assert_eq!(
        cerrar_pausa(&json!({ "hasta": "2026-10-31" }), &cerrada, &[otra]).unwrap(),
        CierrePausa::Quitar
    );
}

// --- Eliminación ---

#[test]
fn definitivo_solo_vale_uno() {
    assert!(!definitivo(None).unwrap());
    assert!(definitivo(Some("1")).unwrap());
    for malo in ["0", "true", "", "2", "sí"] {
        assert_eq!(campo(definitivo(Some(malo))), "definitivo", "{malo}");
    }
}

#[test]
fn terminar_pone_hoy_sin_alargar_ni_quedar_antes_del_inicio() {
    let hoy = f("2026-11-10");
    // Sin fin, o con fin después de hoy: termina hoy.
    assert_eq!(fin_al_terminar(f("2026-11-01"), None, hoy), hoy);
    assert_eq!(
        fin_al_terminar(f("2026-11-01"), Some(f("2026-12-31")), hoy),
        hoy
    );
    // Ya había terminado: se conserva.
    assert_eq!(
        fin_al_terminar(f("2026-11-01"), Some(f("2026-11-05")), hoy),
        f("2026-11-05")
    );
    // Empieza después de hoy: el fin no puede quedar antes del inicio.
    assert_eq!(fin_al_terminar(f("2026-11-20"), None, hoy), f("2026-11-20"));
}

#[test]
fn sin_registros_se_borra() {
    assert_eq!(planear_eliminacion(false, false), Eliminacion::Borrar);
}

#[test]
fn con_registros_se_termina() {
    assert_eq!(planear_eliminacion(true, false), Eliminacion::Terminar);
}

#[test]
fn definitivo_con_registros_se_borra() {
    assert_eq!(planear_eliminacion(true, true), Eliminacion::Borrar);
    assert_eq!(planear_eliminacion(false, true), Eliminacion::Borrar);
}

// --- A cargo de varias personas ---

/// `fila()` a cargo de 7 (Ana) y 8 (Iván).
fn de_dos() -> FilaSerie {
    FilaSerie {
        a_cargo: Some(ACargo::Personas(vec![
            ResponsableSerie {
                id: 8,
                nombre: "Iván".to_string(),
                equipo_id: Some(3),
            },
            ResponsableSerie {
                id: 7,
                nombre: "Ana".to_string(),
                equipo_id: Some(3),
            },
        ])),
        ..fila()
    }
}

#[test]
fn misma_lista_en_otro_orden_es_sin_cambios() {
    let sin_cambios = (
        Some("desde".to_string()),
        "Indica al menos un cambio además de la fecha".to_string(),
    );
    for lista in [json!([8, 7]), json!([7, 8]), json!([8, 7, 8])] {
        let pedido = corte(json!({ "desde": "2026-11-13", "a_cargo": { "personas": lista } }));
        assert_eq!(
            campo_de(planear_corte(&de_dos(), &[], &pedido, None)),
            sin_cambios
        );
    }
    // Otra lista, o el equipo, sí es un cambio.
    let otra = corte(json!({ "desde": "2026-11-13", "a_cargo": { "personas": [7, 8, 9] } }));
    let cortada = planear_corte(&de_dos(), &[], &otra, None).unwrap();
    assert_eq!(cortada.a_cargo, ACargoPedido::Personas(vec![7, 8, 9]));
    let equipo = corte(json!({ "desde": "2026-11-13", "a_cargo": { "equipo": 3 } }));
    let cortada = planear_corte(&de_dos(), &[], &equipo, None).unwrap();
    assert_eq!(cortada.a_cargo, ACargoPedido::Equipo(3));
    // Sin `a_cargo`, se hereda la lista ordenada.
    let con_hora = corte(json!({ "desde": "2026-11-13", "hora": "09:00" }));
    let cortada = planear_corte(&de_dos(), &[], &con_hora, None).unwrap();
    assert_eq!(cortada.a_cargo, ACargoPedido::Personas(vec![7, 8]));
}

#[test]
fn corte_con_a_cargo_y_responsable_id_es_422() {
    let ambos =
        json!({ "desde": "2026-11-13", "a_cargo": { "personas": [8] }, "responsable_id": 8 });
    assert_eq!(campo(pedido_corte(&ambos)), "a_cargo");
    // `a_cargo` solo ya es un cambio.
    let solo = json!({ "desde": "2026-11-13", "a_cargo": { "equipo": 3 } });
    assert_eq!(
        pedido_corte(&solo).unwrap().a_cargo,
        Some(ACargoPedido::Equipo(3))
    );
}
