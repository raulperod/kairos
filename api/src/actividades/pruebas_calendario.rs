//! Pruebas del armado del calendario.

use super::alcance::Alcance;
use super::calendario::*;
use super::filas::{FilaOcurrencia, FilaPausa, FilaSerie};
use super::pruebas_vista::{
    ZONA, a_cargo_de_una, ana, ausencia_de_laura, cargado, completada, con_ausencias, cubre_ana,
    de_laura, f, fila, hoy, ids, lunes, ocurrencia,
};
use super::vista::{Cargado, SituacionItem, armar_hoy};
use crate::permisos::{Actor, Rol};
use chrono::NaiveDate;
use serde_json::json;

/// Calendario de Ana entre `desde` y `hasta`.
fn calendario(
    series: &[FilaSerie],
    pausas: &[FilaPausa],
    ocurrencias: &[FilaOcurrencia],
    desde: &str,
    hasta: &str,
) -> Calendario {
    armar_calendario(
        &cargado(series, pausas, ocurrencias),
        &ana(),
        f(desde),
        f(hasta),
        hoy(),
        ZONA,
    )
}

/// (fecha efectiva, fecha original) de cada item.
fn fechas(calendario: &Calendario) -> Vec<(NaiveDate, NaiveDate)> {
    calendario
        .items
        .iter()
        .map(|i| (i.fecha_efectiva, i.fecha_original))
        .collect()
}

#[test]
fn calendario_incluye_la_pospuesta_en_su_fecha_nueva_y_no_en_la_original() {
    let ocurrencias = [FilaOcurrencia {
        fecha_nueva: Some("2026-11-18".to_string()),
        motivo: Some("Lluvia".to_string()),
        ..ocurrencia(5, "2026-11-16", "pospuesta")
    }];
    let c = calendario(&[lunes(5)], &[], &ocurrencias, "2026-11-15", "2026-11-24");
    assert_eq!(
        fechas(&c),
        vec![
            (f("2026-11-18"), f("2026-11-16")),
            (f("2026-11-23"), f("2026-11-23")),
        ]
    );
    assert!(c.items[0].pospuesta);
    assert_eq!(c.items[0].motivo.as_deref(), Some("Lluvia"));
    assert_eq!(c.items[0].situacion, SituacionItem::Pendiente);
    assert!(!c.items[1].pospuesta);
    assert_eq!(c.items[1].motivo, None);
}

#[test]
fn dos_ocurrencias_de_la_misma_serie_el_mismo_dia_salen_las_dos() {
    // Diaria: la del 9 pospuesta al 10.
    let ocurrencias = [FilaOcurrencia {
        fecha_nueva: Some("2026-11-10".to_string()),
        motivo: Some("Sin acceso".to_string()),
        ..ocurrencia(1, "2026-11-09", "pospuesta")
    }];
    let c = calendario(&[fila(1)], &[], &ocurrencias, "2026-11-09", "2026-11-10");
    assert_eq!(
        fechas(&c),
        vec![
            (f("2026-11-10"), f("2026-11-09")),
            (f("2026-11-10"), f("2026-11-10")),
        ]
    );
    let vista = armar_hoy(&cargado(&[fila(1)], &[], &ocurrencias), &ana(), hoy(), ZONA);
    let originales: Vec<_> = vista.del_dia.iter().map(|i| i.fecha_original).collect();
    assert_eq!(originales, vec![f("2026-11-09"), f("2026-11-10")]);
}

#[test]
fn en_pausa_que_cubre_hoy_no_hay_item_y_lo_completado_dentro_se_conserva() {
    let pausas = [FilaPausa {
        id: 1,
        serie_id: 1,
        desde: "2026-11-08".to_string(),
        hasta: None,
    }];
    let ocurrencias = [completada(1, "2026-11-09", "2026-11-09T18:00:00Z")];
    let vista = armar_hoy(
        &cargado(&[fila(1)], &pausas, &ocurrencias),
        &ana(),
        hoy(),
        ZONA,
    );
    assert!(vista.del_dia.is_empty());
    assert!(vista.atrasadas.is_empty());
    let c = calendario(
        &[fila(1)],
        &pausas,
        &ocurrencias,
        "2026-11-06",
        "2026-11-11",
    );
    assert_eq!(
        fechas(&c),
        vec![
            (f("2026-11-06"), f("2026-11-06")),
            (f("2026-11-07"), f("2026-11-07")),
            (f("2026-11-09"), f("2026-11-09")),
        ]
    );
    assert_eq!(c.items[2].situacion, SituacionItem::Completada);
}

/// (fecha original, situación) de cada item.
fn situaciones(calendario: &Calendario) -> Vec<(NaiveDate, SituacionItem)> {
    calendario
        .items
        .iter()
        .map(|i| (i.fecha_original, i.situacion))
        .collect()
}

#[test]
fn calendario_sin_arrastre_todo_sin_resolver() {
    // `fila` es diaria y no arrastra: en "Hoy" no hay atrasadas, y en el calendario lo pasado
    // sin hacer sale sin resolver, nunca atrasada; lo de hoy en adelante, pendiente.
    let vista = armar_hoy(&cargado(&[fila(1)], &[], &[]), &ana(), hoy(), ZONA);
    assert!(vista.atrasadas.is_empty());
    let c = calendario(&[fila(1)], &[], &[], "2026-11-08", "2026-11-11");
    assert_eq!(
        situaciones(&c),
        vec![
            (f("2026-11-08"), SituacionItem::SinResolver),
            (f("2026-11-09"), SituacionItem::SinResolver),
            (f("2026-11-10"), SituacionItem::Pendiente),
            (f("2026-11-11"), SituacionItem::Pendiente),
        ]
    );
    let json = serde_json::to_value(&c).unwrap();
    assert_eq!(json["items"][0]["situacion"], json!("sin_resolver"));
}

#[test]
fn calendario_marca_atrasada_solo_la_racha() {
    // Lunes desde el 5 de octubre (arrastra) con el 19 completado: la racha es 26 de octubre,
    // 2 y 9 de noviembre, las mismas que cuenta "Hoy".
    let ocurrencias = [completada(1, "2026-10-19", "2026-10-19T18:00:00Z")];
    let c = calendario(&[lunes(1)], &[], &ocurrencias, "2026-10-01", "2026-11-16");
    assert_eq!(
        situaciones(&c),
        vec![
            (f("2026-10-05"), SituacionItem::SinResolver),
            (f("2026-10-12"), SituacionItem::SinResolver),
            (f("2026-10-19"), SituacionItem::Completada),
            (f("2026-10-26"), SituacionItem::Atrasada),
            (f("2026-11-02"), SituacionItem::Atrasada),
            (f("2026-11-09"), SituacionItem::Atrasada),
            (f("2026-11-16"), SituacionItem::Pendiente),
        ]
    );
    let vista = armar_hoy(
        &cargado(&[lunes(1)], &[], &ocurrencias),
        &ana(),
        hoy(),
        ZONA,
    );
    let atraso = vista.atrasadas[0].atraso.expect("atraso");
    assert_eq!((atraso.desde, atraso.fechas), (f("2026-10-26"), 3));
}

#[test]
fn completar_la_de_hoy_deja_lo_anterior_sin_resolver() {
    // Diaria que arrastra desde el 1 de noviembre: antes de completar la de hoy, lo anterior es
    // la racha (atrasada); al completarla, la racha se corta y todo lo anterior queda sin resolver.
    let serie = FilaSerie {
        arrastrar: 1,
        ..fila(1)
    };
    let series = [serie];
    let antes = calendario(&series, &[], &[], "2026-11-01", "2026-11-10");
    assert!(
        antes.items[..9]
            .iter()
            .all(|i| i.situacion == SituacionItem::Atrasada)
    );
    assert_eq!(antes.items[9].situacion, SituacionItem::Pendiente);
    let hecha = [completada(1, "2026-11-10", "2026-11-10T18:00:00Z")];
    let despues = calendario(&series, &[], &hecha, "2026-11-01", "2026-11-10");
    assert!(
        despues.items[..9]
            .iter()
            .all(|i| i.situacion == SituacionItem::SinResolver)
    );
    assert_eq!(despues.items[9].situacion, SituacionItem::Completada);
}

#[test]
fn pospuesta_vencida_sigue_atrasada() {
    // Lunes que arrastra: el 2 de noviembre se pospuso al 5 y no se hizo. "Hoy" la muestra
    // suelta, así que en el calendario sigue atrasada aunque corte la racha (que queda en el 9).
    let pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2026-11-05".to_string()),
        ..ocurrencia(1, "2026-11-02", "pospuesta")
    };
    let ocurrencias = [pospuesta.clone()];
    let c = calendario(&[lunes(1)], &[], &ocurrencias, "2026-10-26", "2026-11-09");
    assert_eq!(
        situaciones(&c),
        vec![
            (f("2026-10-26"), SituacionItem::SinResolver),
            (f("2026-11-02"), SituacionItem::Atrasada),
            (f("2026-11-09"), SituacionItem::Atrasada),
        ]
    );
    assert!(c.items[1].pospuesta);
    let vista = armar_hoy(
        &cargado(&[lunes(1)], &[], &ocurrencias),
        &ana(),
        hoy(),
        ZONA,
    );
    let originales: Vec<_> = vista.atrasadas.iter().map(|i| i.fecha_original).collect();
    assert_eq!(originales, vec![f("2026-11-02"), f("2026-11-09")]);
    // En una serie que no arrastra, "Hoy" no la muestra: sin resolver.
    let diaria = [FilaOcurrencia {
        fecha_nueva: Some("2026-11-05".to_string()),
        ..ocurrencia(2, "2026-11-02", "pospuesta")
    }];
    let c = calendario(&[fila(2)], &[], &diaria, "2026-11-05", "2026-11-05");
    let pospuesta = c.items.iter().find(|i| i.pospuesta).expect("pospuesta");
    assert_eq!(pospuesta.situacion, SituacionItem::SinResolver);
}

#[test]
fn cada_serie_calcula_su_racha_por_separado() {
    // Dos lunes que arrastran: la 1 completó el 2 de noviembre, la 2 no completó nada.
    let ocurrencias = [completada(1, "2026-11-02", "2026-11-02T18:00:00Z")];
    let c = calendario(
        &[lunes(1), lunes(2)],
        &[],
        &ocurrencias,
        "2026-10-26",
        "2026-10-26",
    );
    let por_serie: Vec<_> = c.items.iter().map(|i| (i.serie_id, i.situacion)).collect();
    assert_eq!(
        por_serie,
        vec![
            (1, SituacionItem::SinResolver),
            (2, SituacionItem::Atrasada),
        ]
    );
}

#[test]
fn calendario_ordena_por_fecha_y_luego_hora_prioridad_titulo() {
    let serie = |id, hora: Option<&str>, prioridad: &str, titulo: &str, responsable: &str| {
        FilaSerie {
            hora: hora.map(str::to_string),
            prioridad: prioridad.to_string(),
            titulo: titulo.to_string(),
            // El nombre del responsable no ordena.
            a_cargo: a_cargo_de_una(7, responsable, Some(4)),
            ..fila(id)
        }
    };
    let series = [
        serie(1, Some("09:00"), "media", "Zeta", "Aarón"),
        serie(2, Some("08:00"), "baja", "Yema", "Zoe"),
        serie(3, None, "alta", "Alfa", "Aarón"),
        serie(4, Some("09:00"), "alta", "Xilo", "Zoe"),
        serie(5, Some("09:00"), "media", "beta", "Zoe"),
    ];
    let c = calendario(&series, &[], &[], "2026-11-10", "2026-11-11");
    assert_eq!(ids(&c.items), vec![2, 4, 5, 1, 3, 2, 4, 5, 1, 3]);
    assert!(c.items[..5].iter().all(|i| i.fecha_efectiva == hoy()));
    assert!(
        c.items[5..]
            .iter()
            .all(|i| i.fecha_efectiva == f("2026-11-11"))
    );
}

#[test]
fn serie_corrupta_se_descarta_sin_tumbar_el_calendario() {
    let series = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        fila(2),
        fila(3),
    ];
    let ocurrencias = [ocurrencia(3, "2026-11-10", "hecha")];
    let c = calendario(&series, &[], &ocurrencias, "2026-11-10", "2026-11-10");
    assert_eq!(ids(&c.items), vec![2]);
    let descartadas: Vec<_> = c.descartadas.iter().map(|(id, _)| *id).collect();
    assert_eq!(descartadas, vec![1, 3]);
    let json = serde_json::to_value(&c).unwrap();
    assert_eq!(json["desde"], json!("2026-11-10"));
    assert_eq!(json["hasta"], json!("2026-11-10"));
    assert_eq!(json["hoy"], json!("2026-11-10"));
    assert_eq!(json["items"].as_array().map(Vec::len), Some(1));
    assert!(json.get("descartadas").is_none());
}

#[test]
fn la_racha_usa_las_filas_de_la_ventana_aunque_el_rango_no_las_traiga() {
    // El calendario de un solo día (12 de octubre) carga solo sus filas; el 19 completado llega
    // aparte, en `ventana`, y corta la racha: el 12 sale sin resolver, igual que con todo cargado.
    let series = [lunes(1)];
    let ventana = [completada(1, "2026-10-19", "2026-10-19T18:00:00Z")];
    let solo_el_dia = Cargado {
        ventana: &ventana,
        ..cargado(&series, &[], &[])
    };
    let c = armar_calendario(
        &solo_el_dia,
        &ana(),
        f("2026-10-12"),
        f("2026-10-12"),
        hoy(),
        ZONA,
    );
    assert_eq!(
        situaciones(&c),
        vec![(f("2026-10-12"), SituacionItem::SinResolver)]
    );
    // Una fila que está en las dos listas cuenta una vez: la del rango manda.
    let pendiente = [ocurrencia(1, "2026-10-19", "pendiente")];
    let con_las_dos = Cargado {
        ventana: &ventana,
        ..cargado(&series, &[], &pendiente)
    };
    let c = armar_calendario(
        &con_las_dos,
        &ana(),
        f("2026-10-12"),
        f("2026-10-19"),
        hoy(),
        ZONA,
    );
    assert_eq!(c.items[0].situacion, SituacionItem::Atrasada);
}

/// (fecha original, cubre_a) de los items de la serie `serie_id`.
fn marcas(calendario: &Calendario, serie_id: i64) -> Vec<(NaiveDate, Option<&str>)> {
    calendario
        .items
        .iter()
        .filter(|i| i.serie_id == serie_id)
        .map(|i| (i.fecha_original, i.cubre_a.as_deref()))
        .collect()
}

#[test]
fn calendario_de_la_suplente_incluye_cubiertas() {
    let series = [fila(2), de_laura(20)];
    let ausencias = [ausencia_de_laura("2026-11-09", "2026-11-12")];
    let tramos = [cubre_ana(20, "2026-11-09", "2026-11-12")];
    let c = armar_calendario(
        &con_ausencias(&series, &[], &ausencias, &tramos, Alcance::Persona(7)),
        &ana(),
        f("2026-11-08"),
        f("2026-11-13"),
        hoy(),
        ZONA,
    );
    assert!(c.descartadas.is_empty(), "{:?}", c.descartadas);
    let laura = Some("Laura");
    assert_eq!(
        marcas(&c, 20),
        vec![
            (f("2026-11-09"), laura),
            (f("2026-11-10"), laura),
            (f("2026-11-11"), laura),
            (f("2026-11-12"), laura),
        ]
    );
    assert_eq!(marcas(&c, 2).len(), 6);
    assert!(marcas(&c, 2).iter().all(|(_, cubre_a)| cubre_a.is_none()));
    let cubiertas: Vec<_> = c.items.iter().filter(|i| i.serie_id == 20).collect();
    assert!(
        cubiertas
            .iter()
            .all(|i| i.puede_resolver && i.cubierta_por == Some(7))
    );
    assert_eq!(cubiertas[0].situacion, SituacionItem::SinResolver);
    assert_eq!(cubiertas[1].situacion, SituacionItem::Pendiente);
}

#[test]
fn calendario_del_equipo_marca_cubre_a() {
    // La 20 la cubre Ana; la 21 queda en pausa.
    let series = [de_laura(20), de_laura(21)];
    let ausencias = [ausencia_de_laura("2026-11-09", "2026-11-12")];
    let tramos = [cubre_ana(20, "2026-11-09", "2026-11-12")];
    let jefa = Actor {
        id: 5,
        rol: Rol::Jefe,
        equipo_id: Some(4),
    };
    let c = armar_calendario(
        &con_ausencias(&series, &[], &ausencias, &tramos, Alcance::Equipo(4)),
        &jefa,
        f("2026-11-08"),
        f("2026-11-13"),
        hoy(),
        ZONA,
    );
    assert!(c.descartadas.is_empty(), "{:?}", c.descartadas);
    let laura = Some("Laura");
    assert_eq!(
        marcas(&c, 20),
        vec![
            (f("2026-11-08"), None),
            (f("2026-11-09"), laura),
            (f("2026-11-10"), laura),
            (f("2026-11-11"), laura),
            (f("2026-11-12"), laura),
            (f("2026-11-13"), None),
        ]
    );
    assert_eq!(
        marcas(&c, 21),
        vec![(f("2026-11-08"), None), (f("2026-11-13"), None)]
    );
    assert!(c.items.iter().all(|i| !i.puede_resolver));
    // El 8: la 20 y la 21; luego la 20 del 9, cubierta.
    let json = serde_json::to_value(&c).unwrap();
    assert!(json["items"][1]["cubre_a"].is_null());
    assert_eq!(json["items"][2]["cubre_a"], json!("Laura"));
    // La jefa también ve quién la cubre: "Ana cubre a Laura".
    assert!(json["items"][1]["cubierta_por_nombre"].is_null());
    assert_eq!(json["items"][2]["cubierta_por_nombre"], json!("Ana"));
}

#[test]
fn calendario_trae_los_festivos_del_rango() {
    let lista = crate::recurrencia::util_pruebas::festivos(&[
        "2026-11-14",
        "2026-11-16",
        "2026-11-24",
        "2026-11-25",
    ]);
    let cargado = Cargado {
        festivos: &lista,
        ..cargado(&[], &[], &[])
    };
    let c = armar_calendario(
        &cargado,
        &ana(),
        f("2026-11-15"),
        f("2026-11-24"),
        hoy(),
        ZONA,
    );
    let json = serde_json::to_value(&c).unwrap();
    assert_eq!(
        json["festivos"],
        json!([
            { "fecha": "2026-11-16", "nombre": "Festivo 2026-11-16" },
            { "fecha": "2026-11-24", "nombre": "Festivo 2026-11-24" },
        ])
    );
}
