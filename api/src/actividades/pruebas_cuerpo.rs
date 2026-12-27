//! Pruebas de la validación de los cuerpos de series.

use super::a_cargo::*;
use super::cuerpo::*;
use crate::error::ErrorApi;
use crate::recurrencia::{CamposRegla, Festivo, Festivos, Regla, Serie, SiNoHabil};
use chrono::NaiveDate;
use serde_json::{Value, json};
use std::sync::Arc;

fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

/// Campo (y mensaje) de un error de validación; falla si no lo es.
fn campo_de<T: std::fmt::Debug>(resultado: Result<T, ErrorApi>) -> (String, String) {
    match resultado {
        Err(ErrorApi::Validacion {
            campo: Some(campo),
            mensaje,
        }) => (campo, mensaje),
        otro => panic!("se esperaba validación con campo: {otro:?}"),
    }
}

fn con(base: &Value, cambios: Value) -> Value {
    let mut cuerpo = base.clone();
    for (clave, valor) in cambios.as_object().expect("objeto") {
        if valor.is_null() && clave.starts_with('-') {
            cuerpo.as_object_mut().expect("objeto").remove(&clave[1..]);
        } else {
            cuerpo[clave] = valor.clone();
        }
    }
    cuerpo
}

fn diaria() -> Value {
    json!({ "regla_tipo": "diaria", "regla_intervalo": 1, "fecha_inicio": "2026-11-01" })
}

fn alta() -> Value {
    json!({
        "titulo": "  Revisar correo  ",
        "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 3,
        "fecha_inicio": "2026-11-02",
    })
}

const ACTOR: i64 = 7;

#[test]
fn fecha_estricta_acepta_solo_aaaa_mm_dd_existente() {
    assert_eq!(fecha_estricta("2026-11-10"), Some(f("2026-11-10")));
    assert_eq!(fecha_estricta("2024-02-29"), Some(f("2024-02-29")));
    for texto in [
        "2026-02-30",
        "2025-02-29",
        "2026-2-03",
        "2026-02-3",
        "26-11-10",
        "2026/11/10",
        "2026-11-10 ",
        " 2026-11-10",
        "+2026-11-10",
        "20261-11-10",
        "2026-13-01",
        "2026-00-10",
        "2026-11-00",
        "",
        "hoy",
    ] {
        assert_eq!(fecha_estricta(texto), None, "{texto:?}");
    }
}

#[test]
fn vista_previa_valida_construye_la_serie() {
    let serie = serie_de_vista_previa(&diaria()).unwrap();
    assert_eq!(serie.regla, Regla::Diaria { intervalo: 1 });
    assert_eq!(serie.fecha_inicio, f("2026-11-01"));
    assert_eq!(serie.fecha_fin, None);
    assert!(serie.pausas.is_empty());
}

#[test]
fn vista_previa_errores_de_regla_con_su_campo() {
    let casos = [
        (
            con(&diaria(), json!({ "regla_intervalo": 0 })),
            "regla_intervalo",
        ),
        (
            con(&diaria(), json!({ "regla_intervalo": "2" })),
            "regla_intervalo",
        ),
        (
            con(&diaria(), json!({ "regla_intervalo": 1.5 })),
            "regla_intervalo",
        ),
        (
            con(&diaria(), json!({ "-regla_intervalo": null })),
            "regla_intervalo",
        ),
        (
            json!({ "regla_tipo": "semanal", "regla_intervalo": 1, "fecha_inicio": "2026-11-01" }),
            "regla_dias_semana",
        ),
        (
            json!({ "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 0,
                    "fecha_inicio": "2026-11-01" }),
            "regla_dias_semana",
        ),
        (
            json!({ "regla_tipo": "anual", "regla_mes": 2, "regla_dia_mes": 30,
                    "fecha_inicio": "2026-11-01" }),
            "regla_dia_mes",
        ),
        (
            json!({ "regla_tipo": "anual", "regla_mes": 13, "regla_dia_mes": 1,
                    "fecha_inicio": "2026-11-01" }),
            "regla_mes",
        ),
        (
            json!({ "regla_tipo": "mensual_posicion", "regla_intervalo": 1, "regla_posicion": 5,
                    "regla_dias_semana": 16, "fecha_inicio": "2026-11-01" }),
            "regla_posicion",
        ),
        (
            con(&diaria(), json!({ "regla_tipo": "quincenal" })),
            "regla_tipo",
        ),
        (con(&diaria(), json!({ "regla_tipo": 3 })), "regla_tipo"),
        (con(&diaria(), json!({ "-regla_tipo": null })), "regla_tipo"),
        (
            con(&diaria(), json!({ "fecha_fin": "2026-10-31" })),
            "fecha_fin",
        ),
        (
            con(&diaria(), json!({ "fecha_fin": "2026-02-30" })),
            "fecha_fin",
        ),
        (con(&diaria(), json!({ "fecha_fin": 5 })), "fecha_fin"),
        (
            con(&diaria(), json!({ "-fecha_inicio": null })),
            "fecha_inicio",
        ),
        (
            con(&diaria(), json!({ "fecha_inicio": "2026-02-30" })),
            "fecha_inicio",
        ),
        (
            con(&diaria(), json!({ "fecha_inicio": "1/11/2026" })),
            "fecha_inicio",
        ),
        (con(&diaria(), json!({ "titulo": "x" })), "titulo"),
        (con(&diaria(), json!({ "arrastrar": true })), "arrastrar"),
    ];
    for (cuerpo, campo) in casos {
        assert_eq!(
            campo_de(serie_de_vista_previa(&cuerpo)).0,
            campo,
            "{cuerpo}"
        );
    }
    let (_, mensaje) = campo_de(serie_de_vista_previa(&con(
        &diaria(),
        json!({ "fecha_fin": "2026-10-31" }),
    )));
    assert_eq!(
        mensaje,
        "La fecha de fin no puede ser anterior a la de inicio."
    );
    let (_, mensaje) = campo_de(serie_de_vista_previa(&con(
        &diaria(),
        json!({ "fecha_inicio": "2026-02-30" }),
    )));
    assert_eq!(
        mensaje,
        "La fecha debe tener el formato AAAA-MM-DD y existir en el calendario"
    );
}

#[test]
fn cuerpo_que_no_es_objeto_es_validacion_sin_campo() {
    assert!(matches!(
        serie_de_vista_previa(&json!([1])),
        Err(ErrorApi::Validacion { campo: None, .. })
    ));
}

#[test]
fn campos_que_el_tipo_no_usa_se_ignoran() {
    let cuerpo = con(
        &diaria(),
        json!({ "regla_mes": 13, "regla_posicion": 9, "regla_dias_semana": 0, "regla_dia_mes": 40 }),
    );
    let serie = serie_de_vista_previa(&cuerpo).unwrap();
    assert_eq!(
        serie.regla.a_campos(),
        CamposRegla {
            tipo: "diaria".to_string(),
            intervalo: Some(1),
            dias_semana: None,
            dia_mes: None,
            posicion: None,
            mes: None,
        }
    );
    // `unica` ignora `fecha_fin`, aunque sea anterior al inicio.
    let unica =
        json!({ "regla_tipo": "unica", "fecha_inicio": "2026-11-20", "fecha_fin": "2026-11-01" });
    let serie = serie_de_vista_previa(&unica).unwrap();
    assert_eq!(serie.regla, Regla::Unica);
    assert_eq!(serie.fecha_fin, None);
}

#[test]
fn campos_null_equivalen_a_ausentes() {
    let cuerpo = con(&diaria(), json!({ "fecha_fin": null, "regla_mes": null }));
    assert_eq!(serie_de_vista_previa(&cuerpo).unwrap().fecha_fin, None);
}

#[test]
fn vista_previa_ultimo_viernes() {
    let cuerpo = json!({
        "regla_tipo": "mensual_posicion", "regla_intervalo": 1, "regla_posicion": -1,
        "regla_dias_semana": 16, "fecha_inicio": "2026-10-01",
    });
    let serie = serie_de_vista_previa(&cuerpo).unwrap();
    assert_eq!(
        vista_previa(&serie, f("2026-11-10")).fechas,
        [
            "2026-11-27",
            "2026-12-25",
            "2027-01-29",
            "2027-02-26",
            "2027-03-26"
        ]
        .map(f)
    );
}

#[test]
fn vista_previa_parte_de_un_inicio_futuro_y_unica_pasada_es_vacia() {
    let serie =
        serie_de_vista_previa(&con(&diaria(), json!({ "fecha_inicio": "2026-12-30" }))).unwrap();
    assert_eq!(
        vista_previa(&serie, f("2026-11-10")).fechas,
        [
            "2026-12-30",
            "2026-12-31",
            "2027-01-01",
            "2027-01-02",
            "2027-01-03"
        ]
        .map(f)
    );
    let fin = serie_de_vista_previa(&con(&diaria(), json!({ "fecha_fin": "2026-11-11" }))).unwrap();
    assert_eq!(
        vista_previa(&fin, f("2026-11-10")).fechas,
        ["2026-11-10", "2026-11-11"].map(f)
    );
    let unica =
        serie_de_vista_previa(&json!({ "regla_tipo": "unica", "fecha_inicio": "2026-11-09" }))
            .unwrap();
    assert!(vista_previa(&unica, f("2026-11-10")).fechas.is_empty());
}

#[test]
fn alta_valida_recorta_y_aplica_valores_por_defecto() {
    let nueva = nueva_serie(&alta(), ACTOR).unwrap();
    assert_eq!(nueva.titulo, "Revisar correo");
    assert_eq!(nueva.descripcion, None);
    assert_eq!(nueva.hora, None);
    assert_eq!(nueva.duracion_min, None);
    assert!(nueva.serie.arrastrar, "semanal arrastra por defecto");
    let sin_arrastre = nueva_serie(&con(&diaria(), json!({ "titulo": "Agua" })), ACTOR).unwrap();
    assert!(
        !sin_arrastre.serie.arrastrar,
        "diaria no arrastra por defecto"
    );
    let explicita = nueva_serie(
        &con(&diaria(), json!({ "titulo": "Agua", "arrastrar": true })),
        ACTOR,
    )
    .unwrap();
    assert!(explicita.serie.arrastrar);
    let completa = nueva_serie(
        &con(
            &alta(),
            json!({ "descripcion": "  Bandeja  ", "hora": "07:05", "duracion_min": 1440,
                    "arrastrar": false, "responsable_id": ACTOR }),
        ),
        ACTOR,
    )
    .unwrap();
    assert_eq!(completa.descripcion.as_deref(), Some("Bandeja"));
    assert_eq!(completa.hora.as_deref(), Some("07:05"));
    assert_eq!(completa.duracion_min, Some(1440));
    assert!(!completa.serie.arrastrar);
    let vacia = nueva_serie(&con(&alta(), json!({ "descripcion": "   " })), ACTOR).unwrap();
    assert_eq!(vacia.descripcion, None);
}

#[test]
fn titulo_obligatorio_sin_control_y_de_200_como_mucho() {
    let casos = [
        (json!("   "), "El título es obligatorio"),
        (json!(5), "Este dato es obligatorio"),
        (
            json!("Uno\ndos"),
            "El título no puede tener saltos de línea ni caracteres de control",
        ),
        (
            json!("a".repeat(201)),
            "El título no puede tener más de 200 caracteres",
        ),
    ];
    for (titulo, mensaje) in casos {
        let error = campo_de(nueva_serie(
            &con(&alta(), json!({ "titulo": titulo })),
            ACTOR,
        ));
        assert_eq!(error, ("titulo".to_string(), mensaje.to_string()));
    }
    let falta = campo_de(nueva_serie(
        &con(&alta(), json!({ "-titulo": null })),
        ACTOR,
    ));
    assert_eq!(falta.0, "titulo");
    // 200 caracteres (con acentos, que ocupan dos bytes) sí.
    let largo = "á".repeat(200);
    assert_eq!(
        nueva_serie(&con(&alta(), json!({ "titulo": largo })), ACTOR)
            .unwrap()
            .titulo
            .chars()
            .count(),
        200
    );
}

#[test]
fn descripcion_de_2000_como_mucho() {
    let ok = nueva_serie(
        &con(&alta(), json!({ "descripcion": "d".repeat(2000) })),
        ACTOR,
    );
    assert!(ok.is_ok());
    let error = campo_de(nueva_serie(
        &con(&alta(), json!({ "descripcion": "d".repeat(2001) })),
        ACTOR,
    ));
    assert_eq!(
        error,
        (
            "descripcion".to_string(),
            "La descripción no puede tener más de 2000 caracteres".to_string()
        )
    );
    assert_eq!(
        campo_de(nueva_serie(
            &con(&alta(), json!({ "descripcion": 3 })),
            ACTOR
        ))
        .0,
        "descripcion"
    );
}

#[test]
fn hora_estricta_hh_mm() {
    for hora in ["00:00", "07:05", "23:59", "12:30"] {
        let nueva = nueva_serie(&con(&alta(), json!({ "hora": hora })), ACTOR).unwrap();
        assert_eq!(nueva.hora.as_deref(), Some(hora));
    }
    for hora in [
        json!("24:00"),
        json!("7:5"),
        json!("07:60"),
        json!("7:05"),
        json!("07:5"),
        json!("0705"),
        json!("07:05 "),
        json!("aa:bb"),
        json!("-1:00"),
        json!("07:05:00"),
        json!(""),
        json!(705),
    ] {
        let (campo, _) = campo_de(nueva_serie(&con(&alta(), json!({ "hora": hora })), ACTOR));
        assert_eq!(campo, "hora", "{hora}");
    }
}

#[test]
fn duracion_entre_1_y_1440_y_con_hora() {
    let con_hora = con(&alta(), json!({ "hora": "08:00" }));
    for mala in [json!(0), json!(-5), json!(1441), json!("30"), json!(1.5)] {
        let (campo, mensaje) = campo_de(nueva_serie(
            &con(&con_hora, json!({ "duracion_min": mala })),
            ACTOR,
        ));
        assert_eq!(campo, "duracion_min", "{mala}");
        assert_eq!(
            mensaje,
            "La duración debe ser un número entero de minutos entre 1 y 1440"
        );
    }
    let ok = nueva_serie(&con(&con_hora, json!({ "duracion_min": 1 })), ACTOR).unwrap();
    assert_eq!(ok.duracion_min, Some(1));
    let sin_hora = campo_de(nueva_serie(
        &con(&alta(), json!({ "duracion_min": 30 })),
        ACTOR,
    ));
    assert_eq!(
        sin_hora,
        (
            "duracion_min".to_string(),
            "Para indicar la duración, indica también la hora".to_string()
        )
    );
}

#[test]
fn arrastrar_debe_ser_booleano() {
    let (campo, _) = campo_de(nueva_serie(
        &con(&alta(), json!({ "arrastrar": "si" })),
        ACTOR,
    ));
    assert_eq!(campo, "arrastrar");
}

#[test]
fn campos_ajenos_al_alta_no_se_admiten() {
    for campo in ["creador_id", "equipo_id", "id", "otro"] {
        let (error, mensaje) = campo_de(nueva_serie(&con(&alta(), json!({ campo: 1 })), ACTOR));
        assert_eq!(error, campo);
        assert_eq!(mensaje, "Este dato no se admite");
    }
}

#[test]
fn prioridad_invalida_es_422() {
    for mala in [
        json!("urgente"),
        json!("Alta"),
        json!(""),
        json!(1),
        json!(null),
    ] {
        let cuerpo = con(&alta(), json!({ "prioridad": mala.clone() }));
        if mala.is_null() {
            // `null` equivale a que no venga.
            assert_eq!(nueva_serie(&cuerpo, ACTOR).unwrap().prioridad, "media");
            continue;
        }
        assert_eq!(
            campo_de(nueva_serie(&cuerpo, ACTOR)),
            (
                "prioridad".to_string(),
                "La prioridad debe ser alta, media o baja".to_string()
            ),
            "{mala}"
        );
    }
    for buena in ["alta", "media", "baja"] {
        let nueva = nueva_serie(&con(&alta(), json!({ "prioridad": buena })), ACTOR).unwrap();
        assert_eq!(nueva.prioridad, buena);
    }
}

#[test]
fn sin_prioridad_es_media() {
    let nueva = nueva_serie(&alta(), ACTOR).unwrap();
    assert_eq!(nueva.prioridad, "media");
    assert_eq!(nueva.categoria_id, None);
    assert_eq!(nueva.a_cargo, ACargoPedido::Personas(vec![ACTOR]));
    assert!(nueva.subtareas.is_empty());
}

#[test]
fn responsable_ajeno_ya_no_es_sin_permiso() {
    let nueva = nueva_serie(&con(&alta(), json!({ "responsable_id": ACTOR + 1 })), ACTOR).unwrap();
    assert_eq!(nueva.a_cargo, ACargoPedido::Personas(vec![ACTOR + 1]));
    for malo in [json!("7"), json!(0), json!(-3), json!(1.5)] {
        assert_eq!(
            campo_de(nueva_serie(
                &con(&alta(), json!({ "responsable_id": malo.clone() })),
                ACTOR
            ))
            .0,
            "responsable_id",
            "{malo}"
        );
    }
    let categoria = nueva_serie(&con(&alta(), json!({ "categoria_id": 4 })), ACTOR).unwrap();
    assert_eq!(categoria.categoria_id, Some(4));
    let sin = nueva_serie(&con(&alta(), json!({ "categoria_id": null })), ACTOR).unwrap();
    assert_eq!(sin.categoria_id, None);
    for mala in [json!(0), json!("4"), json!(-1)] {
        assert_eq!(
            campo_de(nueva_serie(
                &con(&alta(), json!({ "categoria_id": mala.clone() })),
                ACTOR
            ))
            .0,
            "categoria_id",
            "{mala}"
        );
    }
}

#[test]
fn subtareas_21_es_422() {
    let veinte: Vec<String> = (1..=20).map(|i| format!("Paso {i}")).collect();
    let nueva = nueva_serie(&con(&alta(), json!({ "subtareas": veinte })), ACTOR).unwrap();
    assert_eq!(nueva.subtareas.len(), 20);
    assert_eq!(nueva.subtareas[0], "Paso 1");
    assert_eq!(nueva.subtareas[19], "Paso 20");
    let veintiuna: Vec<String> = (1..=21).map(|i| format!("Paso {i}")).collect();
    assert_eq!(
        campo_de(nueva_serie(
            &con(&alta(), json!({ "subtareas": veintiuna })),
            ACTOR
        )),
        (
            "subtareas".to_string(),
            "No puede haber más de 20 subtareas".to_string()
        )
    );
}

#[test]
fn subtarea_vacia_es_422_en_subtareas() {
    let recortada = nueva_serie(
        &con(&alta(), json!({ "subtareas": ["  Abrir  ", "Cerrar"] })),
        ACTOR,
    )
    .unwrap();
    assert_eq!(recortada.subtareas, ["Abrir", "Cerrar"]);
    for malas in [
        json!(["   "]),
        json!(["Bien", ""]),
        json!(["a\nb"]),
        json!(["s".repeat(201)]),
        json!([3]),
        json!("Abrir"),
    ] {
        assert_eq!(
            campo_de(nueva_serie(
                &con(&alta(), json!({ "subtareas": malas.clone() })),
                ACTOR
            ))
            .0,
            "subtareas",
            "{malas}"
        );
    }
    let larga = nueva_serie(
        &con(&alta(), json!({ "subtareas": ["á".repeat(200)] })),
        ACTOR,
    );
    assert!(larga.is_ok());
}

#[test]
fn errores_de_regla_tambien_al_crear() {
    let (campo, _) = campo_de(nueva_serie(
        &con(&alta(), json!({ "regla_dias_semana": 0 })),
        ACTOR,
    ));
    assert_eq!(campo, "regla_dias_semana");
    let (campo, _) = campo_de(nueva_serie(
        &con(&alta(), json!({ "fecha_inicio": "2026-02-30" })),
        ACTOR,
    ));
    assert_eq!(campo, "fecha_inicio");
}

#[test]
fn descripcion_admite_saltos_y_tabuladores_pero_no_otros_controles() {
    // El comentario de una ocurrencia se prueba en `pruebas_cuerpo_ocurrencia`.
    let varias_lineas = "Paso 1:\r\n\tabrir la bandeja\nPaso 2";
    let serie = nueva_serie(
        &con(&alta(), json!({ "descripcion": varias_lineas })),
        ACTOR,
    )
    .unwrap();
    assert_eq!(serie.descripcion.as_deref(), Some(varias_lineas));
    for malo in ["a\u{0}b", "a\u{1b}[31m", "a\u{7}b", "a\u{85}b", "a\u{7f}b"] {
        assert_eq!(
            campo_de(nueva_serie(
                &con(&alta(), json!({ "descripcion": malo })),
                ACTOR
            )),
            (
                "descripcion".to_string(),
                "La descripción no puede tener caracteres de control".to_string()
            ),
            "{malo:?}"
        );
    }
    // El título sigue rechazando también los saltos y el tabulador.
    for malo in ["a\nb", "a\tb", "a\rb"] {
        assert_eq!(
            campo_de(nueva_serie(&con(&alta(), json!({ "titulo": malo })), ACTOR)).0,
            "titulo",
            "{malo:?}"
        );
    }
}

#[test]
fn la_categoria_debe_ser_del_equipo_actual_del_responsable() {
    assert!(categoria_del_equipo(Some(4), Some(4)).is_ok());
    let mensaje = "La categoría no es válida".to_string();
    // De otro equipo, inexistente o con un responsable sin equipo.
    for (de_la_categoria, del_responsable) in [(Some(4), Some(5)), (None, Some(4)), (Some(4), None)]
    {
        assert_eq!(
            campo_de(categoria_del_equipo(de_la_categoria, del_responsable)),
            ("categoria_id".to_string(), mensaje.clone()),
            "{de_la_categoria:?} {del_responsable:?}"
        );
    }
}

// --- A cargo: una o varias personas, o el equipo entero ---

fn campos(valor: Value) -> serde_json::Map<String, Value> {
    valor.as_object().expect("objeto").clone()
}

#[test]
fn a_cargo_y_responsable_id_a_la_vez_es_422() {
    let ambos = json!({ "a_cargo": { "personas": [3] }, "responsable_id": 3 });
    assert_eq!(
        campo_de(a_cargo_del_cuerpo(&campos(ambos.clone()))).0,
        "a_cargo"
    );
    assert_eq!(
        campo_de(nueva_serie(&con(&alta(), ambos), ACTOR)).0,
        "a_cargo"
    );
    // `null` es que no vino.
    let con_nulo = json!({ "a_cargo": { "personas": [3] }, "responsable_id": null });
    assert_eq!(
        a_cargo_del_cuerpo(&campos(con_nulo)).unwrap(),
        Some(ACargoPedido::Personas(vec![3]))
    );
}

#[test]
fn personas_vacio_es_422() {
    let vacio = json!({ "a_cargo": { "personas": [] } });
    assert_eq!(
        campo_de(a_cargo_del_cuerpo(&campos(vacio))),
        (
            "a_cargo".to_string(),
            "Elige al menos un responsable".to_string()
        )
    );
}

#[test]
fn repetidos_se_quitan_y_se_ordena() {
    let lista = json!({ "a_cargo": { "personas": [9, 3, 9, 5, 3] } });
    assert_eq!(
        a_cargo_del_cuerpo(&campos(lista)).unwrap(),
        Some(ACargoPedido::Personas(vec![3, 5, 9]))
    );
    let nueva = nueva_serie(
        &con(&alta(), json!({ "a_cargo": { "personas": [8, ACTOR] } })),
        ACTOR,
    )
    .unwrap();
    assert_eq!(nueva.a_cargo, ACargoPedido::Personas(vec![ACTOR, 8]));
}

#[test]
fn responsable_id_viejo_es_una_persona() {
    let viejo = json!({ "responsable_id": 8 });
    assert_eq!(
        a_cargo_del_cuerpo(&campos(viejo)).unwrap(),
        Some(ACargoPedido::Personas(vec![8]))
    );
    // Sin ninguno de los dos no viene nada; al crear, vale el actor.
    assert_eq!(a_cargo_del_cuerpo(&campos(json!({}))).unwrap(), None);
    assert_eq!(
        a_cargo_del_cuerpo(&campos(json!({ "a_cargo": null }))).unwrap(),
        None
    );
}

#[test]
fn a_cargo_del_equipo() {
    let equipo = json!({ "a_cargo": { "equipo": 4 } });
    assert_eq!(
        a_cargo_del_cuerpo(&campos(equipo)).unwrap(),
        Some(ACargoPedido::Equipo(4))
    );
    let nueva = nueva_serie(&con(&alta(), json!({ "a_cargo": { "equipo": 4 } })), ACTOR).unwrap();
    assert_eq!(nueva.a_cargo, ACargoPedido::Equipo(4));
}

#[test]
fn a_cargo_mal_formado_es_422_en_a_cargo() {
    for malo in [
        json!(3),
        json!("personas"),
        json!([3]),
        json!({}),
        json!({ "personas": [3], "equipo": 4 }),
        json!({ "persona": [3] }),
        json!({ "personas": 3 }),
        json!({ "personas": [0] }),
        json!({ "personas": [-2] }),
        json!({ "personas": ["3"] }),
        json!({ "personas": [1.5] }),
        json!({ "personas": [null] }),
        json!({ "equipo": 0 }),
        json!({ "equipo": "4" }),
        json!({ "equipo": null }),
    ] {
        assert_eq!(
            campo_de(a_cargo_del_cuerpo(&campos(
                json!({ "a_cargo": malo.clone() })
            )))
            .0,
            "a_cargo",
            "{malo}"
        );
    }
}

/// Alta semanal de los lunes desde el lunes 9 de noviembre de 2026.
fn alta_lunes(plazo: Value) -> Value {
    json!({
        "titulo": "Con plazo", "regla_tipo": "semanal", "regla_intervalo": 1,
        "regla_dias_semana": 1, "fecha_inicio": "2026-11-09", "plazo_dias": plazo,
    })
}

#[test]
fn alta_con_plazo_dias() {
    let nueva = nueva_serie(&alta_lunes(json!(3)), ACTOR).unwrap();
    assert_eq!(nueva.serie.plazo_dias, 3);
    // Sin el campo (o `null`), 1.
    let sin = nueva_serie(
        &con(&alta_lunes(json!(1)), json!({ "-plazo_dias": null })),
        ACTOR,
    );
    assert_eq!(sin.unwrap().serie.plazo_dias, 1);
    let nulo = nueva_serie(&alta_lunes(Value::Null), ACTOR).unwrap();
    assert_eq!(nulo.serie.plazo_dias, 1);
    // El máximo de los lunes es 7.
    assert_eq!(
        nueva_serie(&alta_lunes(json!(7)), ACTOR)
            .unwrap()
            .serie
            .plazo_dias,
        7
    );
}

#[test]
fn plazo_mayor_que_el_hueco_dice_el_maximo_y_la_siguiente() {
    assert_eq!(
        campo_de(nueva_serie(&alta_lunes(json!(8)), ACTOR)),
        (
            "plazo_dias".to_string(),
            "Hasta 7 días: la siguiente es el lunes 16".to_string()
        )
    );
    // Diaria: el máximo es 1 (en singular).
    let diaria = json!({
        "titulo": "Diaria", "regla_tipo": "diaria", "regla_intervalo": 1,
        "fecha_inicio": "2026-11-10", "plazo_dias": 2,
    });
    assert_eq!(
        campo_de(nueva_serie(&diaria, ACTOR)).1,
        "Hasta 1 día: la siguiente es el miércoles 11"
    );
}

#[test]
fn plazo_fuera_de_rango_o_no_entero_es_422() {
    for malo in [
        json!(0),
        json!(32),
        json!(-1),
        json!("3"),
        json!(2.5),
        json!(3.0),
        json!(true),
        json!(4_294_967_297_i64),
    ] {
        assert_eq!(
            campo_de(nueva_serie(&alta_lunes(malo.clone()), ACTOR)),
            (
                "plazo_dias".to_string(),
                "El plazo es de 1 a 31 días".to_string()
            ),
            "{malo}"
        );
    }
    // Única: hasta 31.
    let unica = |plazo: i64| {
        json!({
            "titulo": "Única", "regla_tipo": "unica", "fecha_inicio": "2026-11-10",
            "plazo_dias": plazo,
        })
    };
    assert_eq!(nueva_serie(&unica(31), ACTOR).unwrap().serie.plazo_dias, 31);
    assert_eq!(
        campo_de(nueva_serie(&unica(32), ACTOR)).1,
        "El plazo es de 1 a 31 días"
    );
}

#[test]
fn la_vista_previa_no_admite_plazo_dias() {
    let cuerpo = con(&diaria(), json!({ "plazo_dias": 1 }));
    assert_eq!(campo_de(serie_de_vista_previa(&cuerpo)).0, "plazo_dias");
}

#[test]
fn como_mucho_veinte_personas() {
    let veinte: Vec<i64> = (1..=20).collect();
    let pedido = json!({ "a_cargo": { "personas": veinte } });
    assert_eq!(
        a_cargo_del_cuerpo(&campos(pedido)).unwrap(),
        Some(ACargoPedido::Personas((1..=20).collect()))
    );
    // Los repetidos no cuentan.
    let con_repetidos: Vec<i64> = (1..=20).chain(1..=5).collect();
    let pedido = json!({ "a_cargo": { "personas": con_repetidos } });
    assert!(a_cargo_del_cuerpo(&campos(pedido)).is_ok());
    let veintiuno: Vec<i64> = (1..=21).collect();
    let pedido = json!({ "a_cargo": { "personas": veintiuno } });
    assert_eq!(
        campo_de(a_cargo_del_cuerpo(&campos(pedido))),
        (
            "a_cargo".to_string(),
            "No puede haber más de 20 responsables".to_string()
        )
    );
}

fn subtareas_con_ids(ids: &[i64]) -> Vec<super::filas::FilaSubtarea> {
    ids.iter()
        .enumerate()
        .map(|(i, &id)| super::filas::FilaSubtarea {
            id,
            serie_id: 1,
            titulo: format!("s{id}"),
            orden: i as i64,
        })
        .collect()
}

#[test]
fn agregar_subtareas_recorta_y_valida() {
    assert_eq!(
        pedido_agregar_subtareas(&json!({ "titulos": ["a", " b "] })).unwrap(),
        vec!["a".to_string(), "b".to_string()]
    );
    let veinte: Vec<String> = (0..20).map(|i| format!("t{i}")).collect();
    assert_eq!(
        pedido_agregar_subtareas(&json!({ "titulos": veinte }))
            .unwrap()
            .len(),
        20
    );
    let veintiuno: Vec<String> = (0..21).map(|i| format!("t{i}")).collect();
    let largo = "x".repeat(201);
    for cuerpo in [
        json!({ "titulos": [] }),
        json!({ "titulos": veintiuno }),
        json!({ "titulos": [largo] }),
        json!({ "titulos": ["a\nb"] }),
        json!({ "titulos": ["  "] }),
        json!({ "titulos": [1] }),
        json!({ "titulos": "a" }),
        json!({}),
    ] {
        let (campo, _) = campo_de(pedido_agregar_subtareas(&cuerpo));
        assert_eq!(campo, "titulos", "{cuerpo}");
    }
    let (_, mensaje) = campo_de(pedido_agregar_subtareas(&json!({ "titulos": [1] })));
    assert_eq!(mensaje, MENSAJE_SUBTAREAS);
    // Un campo extra falla cerrado, con el error de `solo_campos` sobre ese campo.
    let (campo, _) = campo_de(pedido_agregar_subtareas(
        &json!({ "titulos": ["a"], "x": 1 }),
    ));
    assert_eq!(campo, "x");
}

#[test]
fn cuantas_caben_respeta_el_maximo() {
    assert_eq!(cuantas_caben(19, 3).unwrap(), 1);
    assert_eq!(cuantas_caben(0, 20).unwrap(), 20);
    assert_eq!(cuantas_caben(5, 2).unwrap(), 2);
    assert_eq!(cuantas_caben(19, 1).unwrap(), 1);
    let (campo, mensaje) = campo_de(cuantas_caben(20, 1));
    assert_eq!(campo, "titulos");
    assert_eq!(mensaje, "No puede haber más de 20 subtareas");
}

#[test]
fn titulo_de_subtarea_en_su_campo() {
    assert_eq!(
        pedido_titulo_subtarea(&json!({ "titulo": " nuevo " })).unwrap(),
        "nuevo"
    );
    for cuerpo in [
        json!({ "titulo": "" }),
        json!({ "titulo": "a\nb" }),
        json!({ "titulo": 3 }),
        json!({ "titulo": "x".repeat(201) }),
        json!({}),
    ] {
        let (campo, mensaje) = campo_de(pedido_titulo_subtarea(&cuerpo));
        assert_eq!(campo, "titulo", "{cuerpo}");
        assert_eq!(mensaje, MENSAJE_SUBTAREAS);
    }
    let (campo, _) = campo_de(pedido_titulo_subtarea(&json!({ "titulo": "a", "x": 1 })));
    assert_eq!(campo, "x");
}

#[test]
fn orden_es_el_conjunto_exacto_de_ids() {
    let existentes = subtareas_con_ids(&[3, 5, 8]);
    assert_eq!(
        pedido_orden(&json!({ "ids": [8, 3, 5] }), &existentes).unwrap(),
        vec![8, 3, 5]
    );
    for cuerpo in [
        json!({ "ids": [3, 5] }),
        json!({ "ids": [3, 5, 8, 9] }),
        json!({ "ids": [3, 3, 5] }),
        json!({ "ids": [3, 5, 9] }),
        json!({ "ids": [] }),
        json!({ "ids": "3" }),
        json!({ "ids": [3, 5, "8"] }),
        json!({}),
    ] {
        let (campo, mensaje) = campo_de(pedido_orden(&cuerpo, &existentes));
        assert_eq!(campo, "ids", "{cuerpo}");
        assert_eq!(
            mensaje,
            "La lista debe tener todas las subtareas de esta actividad, una vez cada una"
        );
    }
}

/// Un cuerpo de vista previa de cada tipo de regla, con el valor por omisión de `si_no_habil`.
fn de_cada_tipo() -> [(Value, SiNoHabil); 6] {
    let de = |regla: Value| {
        con(
            &regla,
            json!({ "regla_intervalo": 1, "fecha_inicio": "2027-01-01" }),
        )
    };
    [
        (de(json!({ "regla_tipo": "unica" })), SiNoHabil::Igual),
        (de(json!({ "regla_tipo": "diaria" })), SiNoHabil::Saltar),
        (
            de(json!({ "regla_tipo": "semanal", "regla_dias_semana": 8 })),
            SiNoHabil::Saltar,
        ),
        (
            de(json!({ "regla_tipo": "mensual_dia", "regla_dia_mes": 15 })),
            SiNoHabil::Siguiente,
        ),
        (
            de(json!({
                "regla_tipo": "mensual_posicion", "regla_posicion": 1, "regla_dias_semana": 1,
            })),
            SiNoHabil::Siguiente,
        ),
        (
            de(json!({ "regla_tipo": "anual", "regla_mes": 5, "regla_dia_mes": 15 })),
            SiNoHabil::Siguiente,
        ),
    ]
}

#[test]
fn si_no_habil_por_omision() {
    for (cuerpo, esperado) in de_cada_tipo() {
        let previa = serie_de_vista_previa(&cuerpo).unwrap();
        assert_eq!(previa.si_no_habil, esperado, "{cuerpo}");
        let con_nulo = con(&cuerpo, json!({ "si_no_habil": null }));
        let previa = serie_de_vista_previa(&con_nulo).unwrap();
        assert_eq!(previa.si_no_habil, esperado, "{con_nulo}");
        let alta = con(&cuerpo, json!({ "titulo": "Con su valor por omisión" }));
        let nueva = nueva_serie(&alta, ACTOR).unwrap();
        assert_eq!(nueva.serie.si_no_habil, esperado, "{alta}");
    }
}

#[test]
fn si_no_habil_elegido_se_respeta() {
    for (texto, esperado) in [
        ("igual", SiNoHabil::Igual),
        ("saltar", SiNoHabil::Saltar),
        ("siguiente", SiNoHabil::Siguiente),
        ("anterior", SiNoHabil::Anterior),
    ] {
        let cuerpo = con(&diaria(), json!({ "si_no_habil": texto }));
        assert_eq!(
            serie_de_vista_previa(&cuerpo).unwrap().si_no_habil,
            esperado
        );
        let cuerpo = con(&alta(), json!({ "si_no_habil": texto }));
        assert_eq!(
            nueva_serie(&cuerpo, ACTOR).unwrap().serie.si_no_habil,
            esperado
        );
    }
}

#[test]
fn si_no_habil_desconocido_es_422() {
    let mensaje = "Elige qué pasa en un día no hábil: igual, saltar, siguiente o anterior";
    let esperado = ("si_no_habil".to_string(), mensaje.to_string());
    for valor in [
        json!("nunca"),
        json!("Saltar"),
        json!(""),
        json!(1),
        json!(true),
    ] {
        let previa = con(&diaria(), json!({ "si_no_habil": valor }));
        assert_eq!(
            campo_de(serie_de_vista_previa(&previa)),
            esperado,
            "{previa}"
        );
        let cuerpo = con(&alta(), json!({ "si_no_habil": valor }));
        assert_eq!(campo_de(nueva_serie(&cuerpo, ACTOR)), esperado, "{cuerpo}");
    }
}

#[test]
fn unica_no_admite_otro() {
    let unica = json!({ "regla_tipo": "unica", "fecha_inicio": "2027-01-01" });
    let esperado = (
        "si_no_habil".to_string(),
        "Una actividad de una sola vez no cambia de día por un festivo".to_string(),
    );
    for texto in ["saltar", "siguiente", "anterior"] {
        let previa = con(&unica, json!({ "si_no_habil": texto }));
        assert_eq!(
            campo_de(serie_de_vista_previa(&previa)),
            esperado,
            "{previa}"
        );
        let cuerpo = con(&previa, json!({ "titulo": "Una vez" }));
        assert_eq!(campo_de(nueva_serie(&cuerpo, ACTOR)), esperado, "{cuerpo}");
    }
    let igual = con(&unica, json!({ "si_no_habil": "igual" }));
    assert_eq!(
        serie_de_vista_previa(&igual).unwrap().si_no_habil,
        SiNoHabil::Igual
    );
}

/// La regla se mide sin saltar ni mover: el fin de semana no cambia el plazo que cabe.
#[test]
fn si_no_habil_no_cambia_la_fecha_del_error_de_plazo() {
    // El segundo 30 desde el inicio es el sábado 2027-01-30.
    let cuerpo = con(
        &alta(),
        json!({
            "regla_tipo": "mensual_dia", "regla_dia_mes": 30, "fecha_inicio": "2026-12-01",
            "plazo_dias": 31,
        }),
    );
    let omitida = nueva_serie(&con(&cuerpo, json!({ "si_no_habil": "saltar" })), ACTOR);
    let igual = nueva_serie(&con(&cuerpo, json!({ "si_no_habil": "igual" })), ACTOR);
    assert_eq!(campo_de(omitida), campo_de(igual));
}

/// La serie de `cuerpo` con estos festivos, como la arma la ruta de la vista previa.
fn con_festivos(cuerpo: Value, festivos: &[(&str, &str)]) -> Serie {
    let lista = festivos
        .iter()
        .map(|(fecha, nombre)| Festivo {
            fecha: f(fecha),
            nombre: nombre.to_string(),
            agregado_el: f("2026-01-01"),
        })
        .collect();
    let serie = serie_de_vista_previa(&cuerpo).unwrap();
    let si = serie.si_no_habil;
    serie.con_habiles(si, Arc::new(Festivos::de(lista)))
}

#[test]
fn vista_previa_dice_lo_que_se_mueve_y_lo_que_se_salta() {
    let jueves = json!({
        "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 8,
        "fecha_inicio": "2027-09-09",
    });
    let serie = con_festivos(jueves, &[("2027-09-16", "Día de la Independencia")]);
    let previa = serde_json::to_value(vista_previa(&serie, f("2026-11-10"))).unwrap();
    let en_su_dia = |d: &str| json!({ "fecha": d, "original": d, "movida_por": null });
    assert_eq!(
        previa,
        json!({
            "fechas": ["2027-09-09", "2027-09-23", "2027-09-30", "2027-10-07", "2027-10-14"],
            "plazo_maximo": 7,
            "detalle": [
                en_su_dia("2027-09-09"), en_su_dia("2027-09-23"), en_su_dia("2027-09-30"),
                en_su_dia("2027-10-07"), en_su_dia("2027-10-14"),
            ],
            "saltadas": [{ "fecha": "2027-09-16", "motivo": "Día de la Independencia" }],
        })
    );

    let dia_15 = json!({
        "regla_tipo": "mensual_dia", "regla_intervalo": 1, "regla_dia_mes": 15,
        "fecha_inicio": "2027-05-01",
    });
    let previa = vista_previa(&con_festivos(dia_15, &[]), f("2026-11-10"));
    assert_eq!(previa.fechas[0], f("2027-05-17"));
    assert_eq!(
        previa.detalle[0],
        FechaMovible {
            fecha: f("2027-05-17"),
            original: f("2027-05-15"),
            movida_por: Some("sábado".to_string()),
        }
    );
    assert!(previa.saltadas.is_empty());
}

/// Una fecha que no sale porque otra cayó en su día lleva el mismo motivo que una saltada.
#[test]
fn vista_previa_cuenta_como_saltada_la_que_choca() {
    // Lunes y viernes: el viernes festivo pasa al lunes, que ya tiene su propia fecha.
    let cuerpo = json!({
        "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 17,
        "fecha_inicio": "2027-09-13", "si_no_habil": "siguiente",
    });
    let serie = con_festivos(cuerpo, &[("2027-09-17", "Puente")]);
    let previa = vista_previa(&serie, f("2026-11-10"));
    assert_eq!(previa.fechas[1], f("2027-09-20"));
    assert_eq!(
        previa.saltadas,
        vec![FechaSaltada {
            fecha: f("2027-09-17"),
            motivo: "Puente".to_string(),
        }]
    );
}

/// Las saltadas van desde `max(hoy, fecha_inicio)` hasta la última fecha, y son 5 como mucho.
#[test]
fn vista_previa_acota_las_saltadas() {
    let serie = con_festivos(
        json!({ "regla_tipo": "diaria", "regla_intervalo": 1, "fecha_inicio": "2027-03-01" }),
        &[
            ("2027-03-01", "Antes de hoy"),
            ("2027-03-02", "Dos"),
            ("2027-03-03", "Tres"),
            ("2027-03-04", "Cuatro"),
            ("2027-03-05", "Cinco"),
            ("2027-03-06", "Seis"),
            ("2027-03-07", "Siete"),
            ("2027-03-20", "Después de la última"),
        ],
    );
    let saltadas: Vec<NaiveDate> = vista_previa(&serie, f("2027-03-02"))
        .saltadas
        .iter()
        .map(|s| s.fecha)
        .collect();
    assert_eq!(
        saltadas,
        ["02", "03", "04", "05", "06"].map(|d| f(&format!("2027-03-{d}")))
    );
    let despues = vista_previa(&serie, f("2027-03-08"));
    assert!(despues.saltadas.is_empty(), "{:?}", despues.saltadas);
}

/// Jueves desde el 2027-09-09 hasta `fin`, con ese festivo.
fn jueves_hasta(fin: &str, festivo: &str) -> Serie {
    con_festivos(
        json!({
            "regla_tipo": "semanal", "regla_intervalo": 1, "regla_dias_semana": 8,
            "fecha_inicio": "2027-09-09", "fecha_fin": fin,
        }),
        &[(festivo, "Festivo")],
    )
}

fn saltada_por_festivo(fecha: &str) -> FechaSaltada {
    FechaSaltada {
        fecha: f(fecha),
        motivo: "Festivo".to_string(),
    }
}

/// Si la serie termina antes de llenar las fechas, las saltadas llegan hasta `fecha_fin`.
#[test]
fn vista_previa_explica_por_que_no_queda_ninguna_fecha() {
    let previa = vista_previa(&jueves_hasta("2027-09-16", "2027-09-16"), f("2027-09-10"));
    assert!(previa.fechas.is_empty(), "{:?}", previa.fechas);
    assert_eq!(previa.saltadas, vec![saltada_por_festivo("2027-09-16")]);
}

#[test]
fn vista_previa_dice_la_saltada_entre_la_ultima_fecha_y_el_fin() {
    let previa = vista_previa(&jueves_hasta("2027-09-16", "2027-09-16"), f("2026-11-10"));
    assert_eq!(previa.fechas, vec![f("2027-09-09")]);
    assert_eq!(previa.saltadas, vec![saltada_por_festivo("2027-09-16")]);
}

/// Con las fechas completas, no se mira más allá de la última.
#[test]
fn vista_previa_llena_no_dice_saltadas_posteriores() {
    let previa = vista_previa(&jueves_hasta("2027-10-28", "2027-10-14"), f("2026-11-10"));
    assert_eq!(previa.fechas.last(), Some(&f("2027-10-07")));
    assert!(previa.saltadas.is_empty(), "{:?}", previa.saltadas);
}
