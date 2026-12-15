//! Pruebas de la conversión de filas, del `Item`, de su orden y del armado de "Hoy".
//!
//! Sus fixtures (`f`, `hoy`, `fila`, `lunes`, `ocurrencia`, `completada`, `cargado`, `ana`)
//! también los usan las pruebas de `decision` y de `calendario`.

use super::a_cargo::{ACargo, ACargoPedido, ResponsableSerie, a_cargo_de};
use super::calendario::armar_calendario;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea};
use super::vista::*;
use crate::error::ErrorApi;
use crate::permisos::{ACargoPermiso, Actor, DatosSerie, Persona, Rol};
use crate::recurrencia::{DiasSemana, Estado, Pausa, Posicion, Regla};
use chrono::{NaiveDate, Weekday};
use serde_json::json;

pub(super) const ZONA: &str = "America/Hermosillo";

/// La responsable 7 (miembro del equipo 4).
pub(super) fn ana() -> Actor {
    Actor {
        id: 7,
        rol: Rol::Miembro,
        equipo_id: Some(4),
    }
}

/// Lo cargado con estas filas, sin subtareas ni marcas de hechas.
pub(super) fn cargado<'a>(
    series: &'a [FilaSerie],
    pausas: &'a [FilaPausa],
    ocurrencias: &'a [FilaOcurrencia],
) -> Cargado<'a> {
    Cargado {
        series,
        pausas,
        ocurrencias,
        subtareas: &[],
        hechas: &[],
        ventana: &[],
    }
}

pub(super) fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").expect("fecha de prueba inválida")
}

pub(super) fn hoy() -> NaiveDate {
    f("2026-11-10")
}

/// Serie diaria del responsable 7 (Ana, que la creó) desde el 1 de noviembre, sin arrastre.
pub(super) fn fila(id: i64) -> FilaSerie {
    FilaSerie {
        id,
        titulo: format!("Serie {id}"),
        descripcion: None,
        prioridad: "media".to_string(),
        hora: None,
        duracion_min: None,
        regla_tipo: "diaria".to_string(),
        regla_intervalo: Some(1),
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
        creador_nombre: "Ana".to_string(),
        eliminada_en: None,
        serie_origen_id: None,
        para_equipo: 0,
        plazo_dias: 1,
        a_cargo: a_cargo_de_una(7, "Ana", Some(4)),
    }
}

/// A cargo de una sola persona, con su equipo ACTUAL.
pub(super) fn a_cargo_de_una(id: i64, nombre: &str, equipo_id: Option<i64>) -> Option<ACargo> {
    Some(ACargo::Personas(vec![ResponsableSerie {
        id,
        nombre: nombre.to_string(),
        equipo_id,
    }]))
}

/// Serie semanal de los lunes (arrastra) desde el 5 de octubre.
pub(super) fn lunes(id: i64) -> FilaSerie {
    FilaSerie {
        regla_tipo: "semanal".to_string(),
        regla_dias_semana: Some(1),
        fecha_inicio: "2026-10-05".to_string(),
        arrastrar: 1,
        ..fila(id)
    }
}

pub(super) fn ocurrencia(serie_id: i64, fecha: &str, estado: &str) -> FilaOcurrencia {
    FilaOcurrencia {
        id: 1,
        serie_id,
        fecha_original: fecha.to_string(),
        estado: estado.to_string(),
        fecha_nueva: None,
        motivo: None,
        comentario: None,
        completada_en: None,
        version: 1,
        completada_por_nombre: None,
        completada_por: None,
    }
}

trait ConEstado {
    fn con_estado(self, estado: &str) -> Self;
}

impl ConEstado for FilaOcurrencia {
    fn con_estado(self, estado: &str) -> Self {
        FilaOcurrencia {
            estado: estado.to_string(),
            ..self
        }
    }
}

pub(super) fn completada(serie_id: i64, fecha: &str, en: &str) -> FilaOcurrencia {
    FilaOcurrencia {
        completada_en: Some(en.to_string()),
        comentario: Some("Hecho".to_string()),
        version: 2,
        ..ocurrencia(serie_id, fecha, "completada")
    }
}

fn es_interno<T: std::fmt::Debug>(resultado: Result<T, ErrorApi>) -> bool {
    matches!(resultado, Err(ErrorApi::Interno(_)))
}

#[test]
fn fila_a_serie_para_los_seis_tipos() {
    let casos = [
        (
            FilaSerie {
                regla_tipo: "unica".to_string(),
                regla_intervalo: None,
                ..fila(1)
            },
            Regla::Unica,
        ),
        (
            FilaSerie {
                regla_intervalo: Some(3),
                ..fila(1)
            },
            Regla::Diaria { intervalo: 3 },
        ),
        (
            FilaSerie {
                regla_tipo: "semanal".to_string(),
                regla_intervalo: Some(2),
                regla_dias_semana: Some(17),
                ..fila(1)
            },
            Regla::Semanal {
                intervalo: 2,
                dias: DiasSemana::de(&[Weekday::Mon, Weekday::Fri]),
            },
        ),
        (
            FilaSerie {
                regla_tipo: "mensual_dia".to_string(),
                regla_dia_mes: Some(31),
                ..fila(1)
            },
            Regla::MensualDia {
                intervalo: 1,
                dia: 31,
            },
        ),
        (
            FilaSerie {
                regla_tipo: "mensual_posicion".to_string(),
                regla_posicion: Some(-1),
                regla_dias_semana: Some(16),
                ..fila(1)
            },
            Regla::MensualPosicion {
                intervalo: 1,
                posicion: Posicion::Ultimo,
                dias: DiasSemana::de(&[Weekday::Fri]),
            },
        ),
        (
            FilaSerie {
                regla_tipo: "anual".to_string(),
                regla_intervalo: None,
                regla_mes: Some(2),
                regla_dia_mes: Some(29),
                ..fila(1)
            },
            Regla::Anual { mes: 2, dia: 29 },
        ),
    ];
    for (fila, regla) in casos {
        let serie = fila.serie(&[]).unwrap();
        assert_eq!(serie.regla, regla);
        assert_eq!(serie.fecha_inicio, f("2026-11-01"));
        assert!(!serie.arrastrar);
    }
}

#[test]
fn fila_con_fin_arrastre_y_pausas() {
    let fila = FilaSerie {
        fecha_fin: Some("2026-11-30".to_string()),
        arrastrar: 1,
        ..fila(1)
    };
    let pausas = [
        FilaPausa {
            id: 1,
            serie_id: 1,
            desde: "2026-11-05".to_string(),
            hasta: Some("2026-11-06".to_string()),
        },
        FilaPausa {
            id: 2,
            serie_id: 1,
            desde: "2026-11-20".to_string(),
            hasta: None,
        },
    ];
    let serie = fila.serie(&pausas.iter().collect::<Vec<_>>()).unwrap();
    assert_eq!(serie.fecha_fin, Some(f("2026-11-30")));
    assert!(serie.arrastrar);
    assert_eq!(
        serie.pausas,
        vec![
            Pausa {
                desde: f("2026-11-05"),
                hasta: Some(f("2026-11-06"))
            },
            Pausa {
                desde: f("2026-11-20"),
                hasta: None
            },
        ]
    );
}

#[test]
fn fila_corrupta_es_interno() {
    let corruptas = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        FilaSerie {
            regla_intervalo: None,
            ..fila(1)
        },
        FilaSerie {
            fecha_inicio: "2026-13-01".to_string(),
            ..fila(1)
        },
        FilaSerie {
            fecha_fin: Some("ayer".to_string()),
            ..fila(1)
        },
        FilaSerie {
            fecha_fin: Some("2026-10-01".to_string()),
            ..fila(1)
        },
        FilaSerie {
            arrastrar: 2,
            ..fila(1)
        },
    ];
    for fila in corruptas {
        assert!(es_interno(fila.serie(&[])), "{fila:?}");
    }
    let pausa_mala = FilaPausa {
        id: 1,
        serie_id: 1,
        desde: "2026-11-5".to_string(),
        hasta: None,
    };
    assert!(es_interno(fila(1).serie(&[&pausa_mala])));
    assert!(es_interno(Pausa::try_from(&pausa_mala)));
    let invertida = FilaPausa {
        id: 1,
        serie_id: 1,
        desde: "2026-11-06".to_string(),
        hasta: Some("2026-11-05".to_string()),
    };
    assert!(es_interno(fila(1).serie(&[&invertida])));
}

#[test]
fn fila_de_ocurrencia_a_registro_en_la_zona() {
    let r = completada(1, "2026-11-10", "2026-11-11T02:00:00Z")
        .registro(ZONA)
        .unwrap();
    assert_eq!(r.fecha_original, f("2026-11-10"));
    assert_eq!(r.estado, Estado::Completada);
    assert_eq!(
        r.completada_el,
        Some(f("2026-11-10")),
        "fecha local, no UTC"
    );
    let pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2026-11-12".to_string()),
        ..ocurrencia(1, "2026-11-09", "pospuesta")
    };
    assert_eq!(
        pospuesta.registro(ZONA).unwrap().fecha_nueva,
        Some(f("2026-11-12"))
    );
    for mala in [
        ocurrencia(1, "2026-11-10", "hecha"),
        ocurrencia(1, "10/11/2026", "pendiente"),
        FilaOcurrencia {
            fecha_nueva: Some("x".to_string()),
            ..ocurrencia(1, "2026-11-10", "pospuesta")
        },
        completada(1, "2026-11-10", "2026-11-11 02:00"),
    ] {
        assert!(es_interno(mala.registro(ZONA)), "{mala:?}");
    }
}

#[test]
fn json_de_la_serie_y_datos_para_permisos() {
    let fila = FilaSerie {
        hora: Some("08:30".to_string()),
        duracion_min: Some(15),
        arrastrar: 1,
        ..fila(9)
    };
    assert_eq!(
        fila.json().unwrap(),
        json!({
            "id": 9, "titulo": "Serie 9", "descripcion": null, "hora": "08:30", "duracion_min": 15,
            "prioridad": "media", "regla_tipo": "diaria", "regla_intervalo": 1,
            "regla_dias_semana": null, "regla_dia_mes": null, "regla_posicion": null,
            "regla_mes": null, "fecha_inicio": "2026-11-01", "fecha_fin": null, "arrastrar": true, "plazo_dias": 1,
            "creador_id": 7, "equipo_id": 3,
            "a_cargo": { "tipo": "personas", "personas": [{ "id": 7, "nombre": "Ana" }] },
            "creado_en": "2026-11-01T15:00:00Z",
        })
    );
    assert_eq!(
        fila.datos_permiso().unwrap(),
        DatosSerie {
            creador_id: 7,
            a_cargo: ACargoPermiso::Personas(vec![Persona {
                id: 7,
                equipo_id: Some(4)
            }]),
        }
    );
    assert_eq!(a_cargo_de(&fila).unwrap(), ACargoPedido::Personas(vec![7]));
    // Sin `a_cargo` cargado no se supone el `responsable_id`.
    let sin_cargar = FilaSerie {
        a_cargo: None,
        ..fila.clone()
    };
    assert!(es_interno(sin_cargar.datos_permiso()));
    assert!(es_interno(a_cargo_de(&sin_cargar)));
    // Con `a_cargo` cargado, manda él.
    let de_equipo = FilaSerie {
        a_cargo: Some(ACargo::Equipo {
            id: 3,
            nombre: "Soporte".to_string(),
        }),
        ..fila
    };
    assert_eq!(
        de_equipo.datos_permiso().unwrap(),
        DatosSerie {
            creador_id: 7,
            a_cargo: ACargoPermiso::Equipo(3),
        }
    );
    assert_eq!(a_cargo_de(&de_equipo).unwrap(), ACargoPedido::Equipo(3));
}

fn item(serie_id: i64, hora: Option<&str>, prioridad: &str, titulo: &str, efectiva: &str) -> Item {
    Item {
        serie_id,
        titulo: titulo.to_string(),
        hora: hora.map(str::to_string),
        duracion_min: None,
        prioridad: prioridad.to_string(),
        fecha_original: f(efectiva),
        fecha_efectiva: f(efectiva),
        vence: f(efectiva),
        plazo_dias: 1,
        situacion: SituacionItem::Pendiente,
        a_tiempo: None,
        pospuesta: false,
        comentario: None,
        completada_hora: None,
        completada_por: None,
        version: 0,
        a_cargo: a_cargo_de_una(7, "Ana", Some(4)).unwrap(),
        asignada: false,
        creador_nombre: None,
        categoria: None,
        subtareas: Vec::new(),
        motivo: None,
        atraso: None,
        puede_resolver: true,
        puede_editar: true,
    }
}

pub(super) fn ids(items: &[Item]) -> Vec<i64> {
    items.iter().map(|i| i.serie_id).collect()
}

#[test]
fn orden_del_dia_hora_prioridad_titulo_e_id() {
    let mut items = vec![
        item(1, None, "alta", "A", "2026-11-10"),
        item(2, Some("09:00"), "baja", "A", "2026-11-10"),
        item(3, Some("09:00"), "alta", "Z", "2026-11-10"),
        item(4, Some("08:00"), "baja", "A", "2026-11-10"),
        item(5, Some("09:00"), "media", "b", "2026-11-10"),
        item(6, Some("09:00"), "media", "B", "2026-11-10"),
        item(7, Some("09:00"), "media", "a", "2026-11-10"),
        item(8, None, "baja", "A", "2026-11-10"),
        item(9, None, "alta", "A", "2026-11-10"),
    ];
    ordenar_del_dia(&mut items);
    // 08:00; 09:00 alta; 09:00 media por título (sin distinguir mayúsculas) e id; 09:00 baja;
    // sin hora: alta (1, 9 por id), baja.
    assert_eq!(ids(&items), vec![4, 3, 7, 5, 6, 2, 1, 9, 8]);
}

#[test]
fn armar_hoy_pone_el_atraso_en_su_fila() {
    // Una semanal con racha (lunes desde el 5 de oct.) y una diaria que toca hoy con su propia
    // racha (sin resolver el 8 y el 9); cada una lleva el suyo y nada se mezcla.
    let series = [
        lunes(1),
        FilaSerie {
            arrastrar: 1,
            ..fila(2)
        },
    ];
    let ocurrencias = [completada(2, "2026-11-07", "2026-11-07T18:00:00Z")];
    let vista = armar_hoy(&cargado(&series, &[], &ocurrencias), &ana(), hoy(), ZONA);
    assert_eq!(ids(&vista.atrasadas), vec![1]);
    assert_eq!(
        vista.atrasadas[0].atraso,
        Some(AtrasoItem {
            desde: f("2026-10-05"),
            fechas: 6,
        })
    );
    assert_eq!(ids(&vista.del_dia), vec![2]);
    assert_eq!(
        vista.del_dia[0].atraso,
        Some(AtrasoItem {
            desde: f("2026-11-08"),
            fechas: 2,
        })
    );
    let json = serde_json::to_value(&vista).unwrap();
    assert_eq!(
        json["atrasadas"][0]["atraso"],
        json!({"desde": "2026-10-05", "fechas": 6})
    );
}

#[test]
fn item_sin_atraso_sale_con_null() {
    let json = serde_json::to_value(item(1, None, "alta", "A", "2026-11-09")).unwrap();
    assert!(json["atraso"].is_null());
}

#[test]
fn ordenar_atrasadas_usa_el_desde_del_atraso() {
    let mut con_atraso = item(1, None, "alta", "A", "2026-11-09");
    con_atraso.atraso = Some(AtrasoItem {
        desde: f("2026-10-05"),
        fechas: 6,
    });
    let sin_atraso = item(2, None, "alta", "A", "2026-10-20");
    let mut items = vec![sin_atraso, con_atraso];
    ordenar_atrasadas(&mut items);
    assert_eq!(ids(&items), vec![1, 2]);
}

#[test]
fn orden_de_atrasadas_fecha_hora_e_id() {
    let mut items = vec![
        item(1, None, "alta", "A", "2026-11-09"),
        item(2, Some("10:00"), "alta", "A", "2026-11-09"),
        item(3, Some("07:00"), "baja", "A", "2026-11-09"),
        item(4, None, "alta", "A", "2026-11-02"),
        item(5, Some("07:00"), "alta", "A", "2026-11-09"),
        item(6, Some("23:00"), "alta", "A", "2026-11-01"),
    ];
    ordenar_atrasadas(&mut items);
    assert_eq!(ids(&items), vec![6, 4, 3, 5, 2, 1]);
}

/// `item_de` de la serie 5 (`lunes`) con estas filas de ocurrencia, visto por Ana.
fn item_lunes(filas: &[FilaOcurrencia], fecha: &str) -> Result<Item, ErrorApi> {
    let series = [lunes(5)];
    item_de(
        &cargado(&series, &[], filas),
        &ana(),
        5,
        f(fecha),
        hoy(),
        ZONA,
    )
}

#[test]
fn item_de_cada_situacion() {
    // Sin fila: pendiente hoy o atrasada antes; versión 0 y sin comentario.
    let pendiente = item_lunes(&[], "2026-11-16").unwrap();
    assert_eq!(
        serde_json::to_value(&pendiente).unwrap(),
        json!({
            "serie_id": 5, "titulo": "Serie 5", "hora": null, "duracion_min": null,
            "prioridad": "media", "fecha_original": "2026-11-16", "fecha_efectiva": "2026-11-16",
            "vence": "2026-11-16", "plazo_dias": 1, "situacion": "pendiente", "a_tiempo": null, "pospuesta": false, "comentario": null,
            "completada_hora": null, "completada_por": null, "version": 0,
            "a_cargo": { "tipo": "personas", "personas": [{ "id": 7, "nombre": "Ana" }] }, "asignada": false,
            "creador_nombre": null, "categoria": null, "subtareas": [], "motivo": null, "atraso": null,
            "puede_resolver": true, "puede_editar": true,
        })
    );
    let atrasada = item_lunes(&[], "2026-11-09").unwrap();
    assert_eq!(atrasada.situacion, SituacionItem::Atrasada);
    assert_eq!(atrasada.a_tiempo, None);
    assert_eq!(atrasada.completada_hora, None);
    // Completada tarde (el 10, en hora local) y a tiempo.
    let tarde = item_lunes(
        &[completada(5, "2026-11-09", "2026-11-11T02:00:00Z")],
        "2026-11-09",
    )
    .unwrap();
    assert_eq!(tarde.situacion, SituacionItem::Completada);
    assert_eq!(tarde.a_tiempo, Some(false));
    assert_eq!(tarde.comentario.as_deref(), Some("Hecho"));
    assert_eq!(tarde.version, 2);
    // Hora local (Hermosillo) de `completada_en`: 02:00Z del 11 → 19:00 del 10.
    assert_eq!(tarde.completada_hora.as_deref(), Some("19:00"));
    let a_tiempo = item_lunes(
        &[completada(5, "2026-11-09", "2026-11-10T06:59:59Z")],
        "2026-11-09",
    )
    .unwrap();
    assert_eq!(a_tiempo.a_tiempo, Some(true));
    // Omitida: `a_tiempo` nulo; el motivo es el de su fila.
    let omitida = item_lunes(
        &[FilaOcurrencia {
            motivo: Some("Feriado".to_string()),
            ..ocurrencia(5, "2026-11-02", "omitida")
        }],
        "2026-11-02",
    )
    .unwrap();
    assert_eq!(omitida.situacion, SituacionItem::Omitida);
    assert_eq!(omitida.a_tiempo, None);
    assert_eq!(omitida.completada_hora, None);
    assert_eq!(omitida.version, 1);
    assert_eq!(omitida.motivo.as_deref(), Some("Feriado"));
}

#[test]
fn item_con_plazo_trae_vence_y_plazo_dias() {
    // Lunes con 3 días: la del 9 vence el 11 y sigue pendiente hoy (martes 10).
    let series = [FilaSerie {
        plazo_dias: 3,
        ..lunes(5)
    }];
    let item = item_de(
        &cargado(&series, &[], &[]),
        &ana(),
        5,
        f("2026-11-09"),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(
        (item.situacion, item.vence, item.plazo_dias),
        (SituacionItem::Pendiente, f("2026-11-11"), 3)
    );
    let json = serde_json::to_value(&item).unwrap();
    assert_eq!(
        (&json["vence"], &json["plazo_dias"]),
        (&json!("2026-11-11"), &json!(3))
    );
    // "Hoy" la trae en del_dia con su vencimiento.
    let vista = armar_hoy(&cargado(&series, &[], &[]), &ana(), hoy(), ZONA);
    assert_eq!(
        vista
            .del_dia
            .iter()
            .map(|i| (i.fecha_original, i.vence))
            .collect::<Vec<_>>(),
        vec![(f("2026-11-09"), f("2026-11-11"))]
    );
    // Completada el 10 (después de su fecha, antes de vence): a tiempo.
    let hecha = item_de(
        &cargado(
            &series,
            &[],
            &[completada(5, "2026-11-09", "2026-11-10T18:00:00Z")],
        ),
        &ana(),
        5,
        f("2026-11-09"),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(hecha.a_tiempo, Some(true));
}

#[test]
fn item_de_una_fila_huerfana_usa_el_plazo_guardado() {
    // Fila pendiente del martes 3, que los lunes no generan: se calcula como única con el plazo
    // de la serie.
    let series = [FilaSerie {
        plazo_dias: 3,
        ..lunes(5)
    }];
    let filas = [ocurrencia(5, "2026-11-03", "pendiente")];
    let item = item_de(
        &cargado(&series, &[], &filas),
        &ana(),
        5,
        f("2026-11-03"),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!((item.vence, item.plazo_dias), (f("2026-11-05"), 3));
}

#[test]
fn item_completado_dice_quien_la_marco_y_los_demas_no() {
    let por = |id: Option<i64>, nombre: Option<&str>, estado: &str| {
        FilaOcurrencia {
            completada_por: id,
            completada_por_nombre: nombre.map(str::to_string),
            ..completada(5, "2026-11-09", "2026-11-10T06:00:00Z")
        }
        .con_estado(estado)
    };
    let hecha = item_lunes(&[por(Some(8), Some("Beto"), "completada")], "2026-11-09").unwrap();
    assert_eq!(
        hecha.completada_por,
        Some(QuienCompleto {
            id: 8,
            nombre: "Beto".to_string()
        })
    );
    assert_eq!(
        serde_json::to_value(&hecha).unwrap()["completada_por"],
        json!({ "id": 8, "nombre": "Beto" })
    );
    // La cuenta ya no existe (sin nombre): `null`.
    let sin_cuenta = item_lunes(&[por(Some(8), None, "completada")], "2026-11-09").unwrap();
    assert_eq!(sin_cuenta.completada_por, None);
    // Reabierta u omitida: aunque la fila conserve el dato, no se dice.
    let omitida = item_lunes(&[por(Some(8), Some("Beto"), "omitida")], "2026-11-09").unwrap();
    assert_eq!(omitida.situacion, SituacionItem::Omitida);
    assert_eq!(omitida.completada_por, None);
}

#[test]
fn item_de_una_fila_pendiente_en_fecha_que_ya_no_se_genera() {
    // El martes 3 no lo genera la regla, pero tiene fila (reabierta): se calcula igual. Como la
    // regla no la genera, no está en la racha (ni en "Hoy"): sin resolver.
    let item = item_lunes(&[ocurrencia(5, "2026-11-03", "pendiente")], "2026-11-03").unwrap();
    assert_eq!(item.situacion, SituacionItem::SinResolver);
    assert_eq!(item.fecha_efectiva, f("2026-11-03"));
    assert_eq!(item.version, 1);
}

#[test]
fn item_de_fuera_de_la_racha_sale_sin_resolver() {
    // Lunes que arrastra con el 2 de noviembre completado: la racha es solo el 9.
    let filas = [completada(5, "2026-11-02", "2026-11-02T18:00:00Z")];
    let fuera = item_lunes(&filas, "2026-10-26").unwrap();
    assert_eq!(fuera.situacion, SituacionItem::SinResolver);
    assert_eq!(fuera.a_tiempo, None);
    assert_eq!(
        serde_json::to_value(&fuera).unwrap()["situacion"],
        json!("sin_resolver")
    );
    assert_eq!(
        item_lunes(&filas, "2026-11-09").unwrap().situacion,
        SituacionItem::Atrasada
    );
    // Lo de hoy en adelante sigue pendiente.
    assert_eq!(
        item_lunes(&filas, "2026-11-16").unwrap().situacion,
        SituacionItem::Pendiente
    );
}

#[test]
fn hoy_nunca_muestra_sin_resolver() {
    // Lunes con el 19 de octubre completado y una pospuesta vencida: "Hoy" solo trae atrasadas
    // (la racha y la pospuesta suelta), nunca sin resolver.
    let ocurrencias = [
        completada(1, "2026-10-19", "2026-10-19T18:00:00Z"),
        FilaOcurrencia {
            id: 2,
            fecha_nueva: Some("2026-10-14".to_string()),
            ..ocurrencia(1, "2026-10-12", "pospuesta")
        },
    ];
    let vista = armar_hoy(
        &cargado(&[lunes(1)], &[], &ocurrencias),
        &ana(),
        hoy(),
        ZONA,
    );
    let atrasadas: Vec<_> = vista
        .atrasadas
        .iter()
        .map(|i| (i.fecha_original, i.situacion))
        .collect();
    assert_eq!(
        atrasadas,
        vec![
            (f("2026-10-12"), SituacionItem::Atrasada),
            (f("2026-11-09"), SituacionItem::Atrasada),
        ]
    );
}

#[test]
fn item_de_con_fila_corrupta_o_serie_no_cargada_es_interno() {
    assert!(es_interno(item_lunes(
        &[ocurrencia(5, "2026-11-09", "rara")],
        "2026-11-09"
    )));
    let series = [lunes(5)];
    assert!(es_interno(item_de(
        &cargado(&series, &[], &[]),
        &ana(),
        99,
        f("2026-11-09"),
        hoy(),
        ZONA
    )));
}

#[test]
fn item_lleva_categoria_subtareas_en_orden_y_cuales_estan_hechas() {
    let series = [
        FilaSerie {
            categoria_id: Some(2),
            categoria_nombre: Some("Limpieza".to_string()),
            categoria_color: Some("#00aa88".to_string()),
            ..fila(5)
        },
        // Sin color: no hay categoría.
        FilaSerie {
            categoria_id: Some(2),
            categoria_nombre: Some("Limpieza".to_string()),
            ..fila(6)
        },
    ];
    let subtarea = |id, serie_id, titulo: &str, orden| FilaSubtarea {
        id,
        serie_id,
        titulo: titulo.to_string(),
        orden,
    };
    let subtareas = [
        subtarea(11, 5, "Barrer", 2),
        subtarea(10, 5, "Trapear", 1),
        subtarea(12, 5, "Secar", 3),
        subtarea(13, 6, "Otra serie", 1),
    ];
    let ocurrencias = [FilaOcurrencia {
        id: 40,
        ..ocurrencia(5, "2026-11-10", "pendiente")
    }];
    // La 11 está hecha en la ocurrencia 40; la 10, solo en otra ocurrencia (la 41).
    let hechas = [
        FilaHecha {
            ocurrencia_id: 40,
            subtarea_id: 11,
        },
        FilaHecha {
            ocurrencia_id: 41,
            subtarea_id: 10,
        },
    ];
    let cargado = Cargado {
        subtareas: &subtareas,
        hechas: &hechas,
        ..cargado(&series, &[], &ocurrencias)
    };
    let item = item_de(&cargado, &ana(), 5, f("2026-11-10"), hoy(), ZONA).unwrap();
    assert_eq!(
        serde_json::to_value(&item).unwrap()["categoria"],
        json!({ "id": 2, "nombre": "Limpieza", "color": "#00aa88" })
    );
    assert_eq!(
        serde_json::to_value(&item).unwrap()["subtareas"],
        json!([
            { "id": 10, "titulo": "Trapear", "hecha": false },
            { "id": 11, "titulo": "Barrer", "hecha": true },
            { "id": 12, "titulo": "Secar", "hecha": false },
        ])
    );
    // Sin fila de ocurrencia, ninguna está hecha.
    let manana = item_de(&cargado, &ana(), 5, f("2026-11-11"), hoy(), ZONA).unwrap();
    assert!(manana.subtareas.iter().all(|s| !s.hecha));
    assert_eq!(manana.subtareas.len(), 3);
    // Lo mismo en "Hoy"; la serie 6 no tiene categoría y lleva solo su subtarea.
    let vista = armar_hoy(&cargado, &ana(), hoy(), ZONA);
    assert_eq!(ids(&vista.del_dia), vec![5, 6]);
    assert_eq!(vista.del_dia[0].subtareas, item.subtareas);
    assert_eq!(vista.del_dia[1].categoria, None);
    assert_eq!(
        vista.del_dia[1].subtareas,
        vec![SubtareaItem {
            id: 13,
            titulo: "Otra serie".to_string(),
            hecha: false
        }]
    );
}

#[test]
fn item_asignada_lleva_creador_y_la_propia_no() {
    let series = [
        FilaSerie {
            creador_id: 8,
            creador_nombre: "Beto".to_string(),
            ..fila(1)
        },
        fila(2),
    ];
    let vista = armar_hoy(&cargado(&series, &[], &[]), &ana(), hoy(), ZONA);
    let asignada = &vista.del_dia[0];
    assert_eq!(asignada.serie_id, 1);
    assert!(asignada.asignada);
    assert_eq!(asignada.creador_nombre.as_deref(), Some("Beto"));
    assert_eq!(asignada.a_cargo, a_cargo_de_una(7, "Ana", Some(4)).unwrap());
    let propia = &vista.del_dia[1];
    assert!(!propia.asignada);
    assert_eq!(propia.creador_nombre, None);
}

#[test]
fn puede_resolver_es_falso_para_el_jefe_y_verdadero_para_el_responsable_y_el_admin() {
    // El jefe 8 (equipo 4) se la asignó a Ana (equipo 4).
    let series = [FilaSerie {
        creador_id: 8,
        creador_nombre: "Jefa".to_string(),
        ..fila(1)
    }];
    let cargado = cargado(&series, &[], &[]);
    let jefe = Actor {
        id: 8,
        rol: Rol::Jefe,
        equipo_id: Some(4),
    };
    let admin = Actor {
        id: 1,
        rol: Rol::Admin,
        equipo_id: None,
    };
    let permisos = |actor: &Actor| {
        let item = item_de(&cargado, actor, 1, hoy(), hoy(), ZONA).unwrap();
        (item.puede_resolver, item.puede_editar)
    };
    assert_eq!(permisos(&jefe), (false, true));
    assert_eq!(permisos(&ana()), (true, false));
    assert_eq!(permisos(&admin), (true, true));
    let vista = armar_hoy(&cargado, &jefe, hoy(), ZONA);
    assert!(!vista.del_dia[0].puede_resolver);
    assert!(vista.del_dia[0].puede_editar);
}

#[test]
fn serie_eliminada_no_muestra_pendientes_ni_atrasadas_pero_si_completadas() {
    // Lunes y martes, arrastra; eliminada hoy (termina hoy y conserva su historial).
    let series = [FilaSerie {
        regla_dias_semana: Some(3),
        fecha_inicio: "2026-11-02".to_string(),
        fecha_fin: Some("2026-11-10".to_string()),
        eliminada_en: Some("2026-11-10T18:00:00Z".to_string()),
        ..lunes(5)
    }];
    let ocurrencias = [
        completada(5, "2026-11-02", "2026-11-02T18:00:00Z"),
        ocurrencia(5, "2026-11-03", "omitida"),
        completada(5, "2026-11-10", "2026-11-10T18:00:00Z"),
    ];
    let cargado = cargado(&series, &[], &ocurrencias);
    let vista = armar_hoy(&cargado, &ana(), hoy(), ZONA);
    // El lunes 9 sin resolver no se arrastra; del día queda solo la completada.
    assert!(vista.atrasadas.is_empty());
    assert_eq!(vista.del_dia.len(), 1);
    assert_eq!(vista.del_dia[0].situacion, SituacionItem::Completada);
    assert!(!vista.del_dia[0].puede_resolver);
    assert!(!vista.del_dia[0].puede_editar);
    let calendario = armar_calendario(&cargado, &ana(), f("2026-11-01"), hoy(), hoy(), ZONA);
    let fechas: Vec<_> = calendario
        .items
        .iter()
        .map(|i| (i.fecha_efectiva, i.situacion))
        .collect();
    assert_eq!(
        fechas,
        vec![
            (f("2026-11-02"), SituacionItem::Completada),
            (f("2026-11-03"), SituacionItem::Omitida),
            (f("2026-11-10"), SituacionItem::Completada),
        ]
    );
    assert!(
        calendario
            .items
            .iter()
            .all(|i| !i.puede_resolver && !i.puede_editar)
    );
}

#[test]
fn ventana_de_arrastre() {
    assert_eq!(desde_ventana(hoy()), f("2026-08-12"));
}

#[test]
fn armar_hoy_reparte_atrasadas_y_del_dia_por_serie() {
    let series = [
        FilaSerie {
            hora: Some("09:00".to_string()),
            ..fila(1)
        },
        FilaSerie {
            regla_dias_semana: Some(3), // lunes y martes
            hora: Some("08:00".to_string()),
            ..lunes(2)
        },
    ];
    let ocurrencias = [
        completada(2, "2026-11-02", "2026-11-02T18:00:00Z"),
        completada(1, "2026-11-10", "2026-11-10T18:00:00Z"),
        // De una serie que no se cargó: se ignora.
        ocurrencia(99, "2026-11-10", "completada"),
    ];
    let pausas = [FilaPausa {
        id: 1,
        serie_id: 2,
        desde: "2026-10-12".to_string(),
        hasta: Some("2026-10-27".to_string()),
    }];
    let vista = armar_hoy(
        &cargado(&series, &pausas, &ocurrencias),
        &ana(),
        hoy(),
        ZONA,
    );
    assert_eq!(vista.fecha, hoy());
    assert!(vista.descartadas.is_empty());
    // La semanal toca hoy (martes): no queda en Atrasadas; su fila de hoy lleva la racha
    // (3 y 9 de nov. sin resolver; el 2 está completada y la corta). La diaria no arrastra.
    assert!(vista.atrasadas.is_empty());
    assert_eq!(
        vista.del_dia[0].atraso,
        Some(AtrasoItem {
            desde: f("2026-11-03"),
            fechas: 2,
        })
    );
    assert_eq!(vista.del_dia[1].atraso, None);
    assert_eq!(ids(&vista.del_dia), vec![2, 1]);
    assert_eq!(vista.del_dia[1].situacion, SituacionItem::Completada);
    assert_eq!(vista.del_dia[1].a_tiempo, Some(true));
    assert_eq!(vista.del_dia[1].completada_hora.as_deref(), Some("11:00"));
    assert_eq!(vista.del_dia[0].completada_hora, None);
    assert_eq!(vista.del_dia[0].situacion, SituacionItem::Pendiente);
    assert_eq!(
        serde_json::to_value(&vista).unwrap()["fecha"],
        json!("2026-11-10")
    );
    assert!(
        serde_json::to_value(&vista)
            .unwrap()
            .get("descartadas")
            .is_none()
    );
}

#[test]
fn armar_hoy_descarta_una_serie_corrupta_sin_tumbar_el_resto() {
    let series = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        fila(2),
        fila(3),
    ];
    // Una ocurrencia corrupta descarta su serie (la 3).
    let ocurrencias = [ocurrencia(3, "2026-11-10", "hecha")];
    let vista = armar_hoy(&cargado(&series, &[], &ocurrencias), &ana(), hoy(), ZONA);
    assert_eq!(ids(&vista.del_dia), vec![2]);
    let descartadas: Vec<_> = vista.descartadas.iter().map(|(id, _)| *id).collect();
    assert_eq!(descartadas, vec![1, 3]);
}

#[test]
fn armar_hoy_sin_series() {
    let vista = armar_hoy(&cargado(&[], &[], &[]), &ana(), hoy(), ZONA);
    assert_eq!(
        serde_json::to_value(&vista).unwrap(),
        json!({ "fecha": "2026-11-10", "atrasadas": [], "del_dia": [] })
    );
}
