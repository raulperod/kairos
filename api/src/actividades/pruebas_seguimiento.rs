//! Pruebas de las filas de seguimiento y de la búsqueda.

use super::estadisticas::estadisticas;
use super::filas::{FilaOcurrencia, FilaSerie};
use super::filtros::{FiltroCategoria, FiltroEstado, Filtros};
use super::pruebas_estadisticas::todas_las_personas;
use super::pruebas_vista::{ZONA, cargado, completada, f, fila, hoy, ocurrencia};
use super::seguimiento::*;
use super::vista::{QuienCompleto, SituacionItem};
use crate::error::ErrorApi;
use chrono::NaiveDate;
use serde_json::json;

/// Sin filtros, entre `desde` y `hasta`.
fn periodo(desde: &str, hasta: &str) -> Filtros {
    Filtros {
        desde: f(desde),
        hasta: f(hasta),
        texto: None,
        categoria: None,
        estado: None,
    }
}

fn con_texto(filtros: Filtros, texto: &str) -> Filtros {
    Filtros {
        texto: Some(texto.to_string()),
        ..filtros
    }
}

fn con_estado(filtros: Filtros, estado: FiltroEstado) -> Filtros {
    Filtros {
        estado: Some(estado),
        ..filtros
    }
}

fn filas(
    series: &[FilaSerie],
    ocurrencias: &[FilaOcurrencia],
    filtros: &Filtros,
) -> Vec<FilaSeguimiento> {
    filas_de(&cargado(series, &[], ocurrencias), filtros, hoy(), ZONA)
}

/// (serie, fecha efectiva, fecha original) de cada fila.
fn claves(filas: &[FilaSeguimiento]) -> Vec<(i64, NaiveDate, NaiveDate)> {
    filas
        .iter()
        .map(|r| (r.serie_id, r.fecha_efectiva, r.fecha_original))
        .collect()
}

fn ids(filas: &[FilaSeguimiento]) -> Vec<i64> {
    filas.iter().map(|r| r.serie_id).collect()
}

fn originales(filas: &[FilaSeguimiento]) -> Vec<NaiveDate> {
    filas.iter().map(|r| r.fecha_original).collect()
}

/// Del 5 al 7: completada a tiempo el 5, omitida el 6 y la del 7 pospuesta al 12.
fn variadas() -> Vec<FilaOcurrencia> {
    vec![
        completada(1, "2026-11-05", "2026-11-05T18:00:00Z"),
        FilaOcurrencia {
            motivo: Some("Feriado Nacional".to_string()),
            ..ocurrencia(1, "2026-11-06", "omitida")
        },
        FilaOcurrencia {
            fecha_nueva: Some("2026-11-12".to_string()),
            motivo: Some("Sin acceso".to_string()),
            ..ocurrencia(1, "2026-11-07", "pospuesta")
        },
    ]
}

#[test]
fn lista_todas_las_situaciones_del_periodo() {
    let ocurrencias = variadas();
    let r = filas(
        &[fila(1)],
        &ocurrencias,
        &periodo("2026-11-05", "2026-11-12"),
    );
    let vistas: Vec<_> = r
        .iter()
        .map(|x| (x.fecha_efectiva, x.fecha_original, x.situacion, x.pospuesta))
        .collect();
    use SituacionItem::*;
    assert_eq!(
        vistas,
        vec![
            (f("2026-11-05"), f("2026-11-05"), Completada, false),
            (f("2026-11-06"), f("2026-11-06"), Omitida, false),
            // `fila` no arrastra: lo pasado sin hacer sale sin resolver.
            (f("2026-11-08"), f("2026-11-08"), SinResolver, false),
            (f("2026-11-09"), f("2026-11-09"), SinResolver, false),
            (f("2026-11-10"), f("2026-11-10"), Pendiente, false),
            (f("2026-11-11"), f("2026-11-11"), Pendiente, false),
            (f("2026-11-12"), f("2026-11-07"), Pendiente, true),
            (f("2026-11-12"), f("2026-11-12"), Pendiente, false),
        ]
    );
    assert_eq!(r[0].a_tiempo, Some(true));
    assert_eq!(r[1].a_tiempo, None);
    assert_eq!(r[1].motivo.as_deref(), Some("Feriado Nacional"));
    assert_eq!(r[6].motivo.as_deref(), Some("Sin acceso"));
    assert!(r.iter().all(|x| !x.serie_eliminada));
    // Los estados por situación.
    let por = |estado| {
        originales(&filas(
            &[fila(1)],
            &ocurrencias,
            &con_estado(periodo("2026-11-05", "2026-11-12"), estado),
        ))
    };
    assert_eq!(
        por(FiltroEstado::Pendiente),
        vec![
            f("2026-11-10"),
            f("2026-11-11"),
            f("2026-11-07"),
            f("2026-11-12")
        ]
    );
    assert!(por(FiltroEstado::Atrasada).is_empty());
    assert_eq!(
        por(FiltroEstado::SinResolver),
        vec![f("2026-11-08"), f("2026-11-09")]
    );
    assert_eq!(por(FiltroEstado::Omitida), vec![f("2026-11-06")]);
}

#[test]
fn lo_futuro_sale_pendiente() {
    let r = filas(&[fila(1)], &[], &periodo("2026-11-20", "2026-11-22"));
    assert_eq!(
        originales(&r),
        vec![f("2026-11-20"), f("2026-11-21"), f("2026-11-22")]
    );
    assert!(r.iter().all(|x| x.situacion == SituacionItem::Pendiente));
    assert!(
        r.iter()
            .all(|x| x.a_tiempo.is_none() && x.completada_el.is_none())
    );
}

#[test]
fn texto_sin_acentos_encuentra_titulo_con_acentos() {
    let series = [
        FilaSerie {
            titulo: "Revisión de Ñandú".to_string(),
            ..fila(1)
        },
        FilaSerie {
            titulo: "Regar".to_string(),
            descripcion: Some("Plantas del JARDÍN".to_string()),
            ..fila(2)
        },
    ];
    let dia = || periodo("2026-11-10", "2026-11-10");
    assert_eq!(
        ids(&filas(&series, &[], &con_texto(dia(), "revision de nandu"))),
        vec![1]
    );
    assert_eq!(
        ids(&filas(&series, &[], &con_texto(dia(), "nandu"))),
        vec![1]
    );
    // También en la descripción, aunque la descripción no va en la fila.
    assert_eq!(
        ids(&filas(&series, &[], &con_texto(dia(), "jardin"))),
        vec![2]
    );
    assert!(filas(&series, &[], &con_texto(dia(), "poda")).is_empty());
}

#[test]
fn texto_busca_en_comentario_y_motivo() {
    let ocurrencias = [
        FilaOcurrencia {
            comentario: Some("Se cambió la válvula".to_string()),
            ..completada(1, "2026-11-05", "2026-11-05T18:00:00Z")
        },
        FilaOcurrencia {
            motivo: Some("Feriado Nacional".to_string()),
            ..ocurrencia(1, "2026-11-06", "omitida")
        },
    ];
    let p = || periodo("2026-11-05", "2026-11-07");
    assert_eq!(
        originales(&filas(&[fila(1)], &ocurrencias, &con_texto(p(), "valvula"))),
        vec![f("2026-11-05")]
    );
    assert_eq!(
        originales(&filas(
            &[fila(1)],
            &ocurrencias,
            &con_texto(p(), "feriado nacional")
        )),
        vec![f("2026-11-06")]
    );
    // "serie 1" está en el título: las tres fechas.
    assert_eq!(
        filas(&[fila(1)], &ocurrencias, &con_texto(p(), "serie 1")).len(),
        3
    );
}

#[test]
fn texto_con_porcentaje_no_encuentra_todo() {
    let series = [
        FilaSerie {
            titulo: "Descuento 50%".to_string(),
            ..fila(1)
        },
        FilaSerie {
            titulo: "Regar".to_string(),
            ..fila(2)
        },
    ];
    let dia = || periodo("2026-11-10", "2026-11-10");
    assert_eq!(ids(&filas(&series, &[], &con_texto(dia(), "%"))), vec![1]);
    assert!(filas(&series, &[], &con_texto(dia(), "_")).is_empty());
}

#[test]
fn filtra_por_categoria_y_por_sin_categoria() {
    let series = [
        FilaSerie {
            categoria_id: Some(2),
            categoria_nombre: Some("Ventas".to_string()),
            categoria_color: Some("#336699".to_string()),
            ..fila(1)
        },
        fila(2),
    ];
    let con = |categoria| {
        let filtros = Filtros {
            categoria: Some(categoria),
            ..periodo("2026-11-10", "2026-11-10")
        };
        filas(&series, &[], &filtros)
    };
    let ventas = con(FiltroCategoria::Una(2));
    assert_eq!(ids(&ventas), vec![1]);
    assert_eq!(
        ventas[0].categoria.as_ref().map(|c| c.nombre.as_str()),
        Some("Ventas")
    );
    assert_eq!(ids(&con(FiltroCategoria::Ninguna)), vec![2]);
    assert!(con(FiltroCategoria::Una(9)).is_empty());
}

#[test]
fn filtra_a_tiempo_y_tarde() {
    let ocurrencias = [
        completada(1, "2026-11-05", "2026-11-05T18:00:00Z"),
        // Completada el 8 (hora local) la del 6: tarde.
        completada(1, "2026-11-06", "2026-11-08T18:00:00Z"),
    ];
    let por = |estado| {
        originales(&filas(
            &[fila(1)],
            &ocurrencias,
            &con_estado(periodo("2026-11-05", "2026-11-07"), estado),
        ))
    };
    assert_eq!(por(FiltroEstado::ATiempo), vec![f("2026-11-05")]);
    assert_eq!(por(FiltroEstado::Tarde), vec![f("2026-11-06")]);
    assert_eq!(
        por(FiltroEstado::Completada),
        vec![f("2026-11-05"), f("2026-11-06")]
    );
    assert_eq!(por(FiltroEstado::SinResolver), vec![f("2026-11-07")]);
}

#[test]
fn pospuesta_se_filtra_aunque_ya_este_completada() {
    let ocurrencias = [
        FilaOcurrencia {
            fecha_nueva: Some("2026-11-08".to_string()),
            motivo: Some("Lluvia".to_string()),
            ..completada(1, "2026-11-07", "2026-11-08T18:00:00Z")
        },
        completada(1, "2026-11-05", "2026-11-05T18:00:00Z"),
    ];
    let r = filas(
        &[fila(1)],
        &ocurrencias,
        &con_estado(periodo("2026-11-05", "2026-11-09"), FiltroEstado::Pospuesta),
    );
    assert_eq!(claves(&r), vec![(1, f("2026-11-08"), f("2026-11-07"))]);
    assert_eq!(r[0].situacion, SituacionItem::Completada);
    assert_eq!(r[0].a_tiempo, Some(true));
    assert!(r[0].pospuesta);
}

#[test]
fn serie_eliminada_muestra_completadas_y_no_pendientes() {
    let series = [FilaSerie {
        eliminada_en: Some("2026-11-09T18:00:00Z".to_string()),
        ..fila(1)
    }];
    let r = filas(&series, &variadas(), &periodo("2026-11-05", "2026-11-12"));
    assert_eq!(originales(&r), vec![f("2026-11-05"), f("2026-11-06")]);
    assert!(r.iter().all(|x| x.serie_eliminada));
}

#[test]
fn buscar_ordena_reciente_primero_y_corta_en_500() {
    // Tres diarias del 1 de noviembre al 16 de abril (167 días): 501 filas.
    let series = [fila(3), fila(1), fila(2)];
    let filtros = periodo("2026-11-01", "2027-04-16");
    let b = buscar(&cargado(&series, &[], &[]), &filtros, hoy(), ZONA);
    assert_eq!(b.total, 501);
    assert!(b.truncada);
    assert_eq!(b.filas.len(), FILAS_MAXIMAS_BUSQUEDA);
    assert_eq!(
        (b.desde, b.hasta, b.hoy),
        (f("2026-11-01"), f("2027-04-16"), hoy())
    );
    // Lo más reciente primero y, dentro del día, el orden del día.
    assert_eq!(
        claves(&b.filas[..4]),
        vec![
            (1, f("2027-04-16"), f("2027-04-16")),
            (2, f("2027-04-16"), f("2027-04-16")),
            (3, f("2027-04-16"), f("2027-04-16")),
            (1, f("2027-04-15"), f("2027-04-15")),
        ]
    );
    // Se corta la más antigua: la de la serie 3 del 1 de noviembre.
    assert_eq!(
        claves(&b.filas[497..]),
        vec![
            (3, f("2026-11-02"), f("2026-11-02")),
            (1, f("2026-11-01"), f("2026-11-01")),
            (2, f("2026-11-01"), f("2026-11-01")),
        ]
    );
    // Sin pasar del tope no se trunca.
    let corta = buscar(
        &cargado(&series, &[], &[]),
        &periodo("2026-11-10", "2026-11-11"),
        hoy(),
        ZONA,
    );
    assert_eq!(
        (corta.total, corta.truncada, corta.filas.len()),
        (6, false, 6)
    );
    assert_eq!(ids(&corta.filas), vec![1, 2, 3, 1, 2, 3]);
    assert_eq!(corta.filas[0].fecha_efectiva, f("2026-11-11"));
}

#[test]
fn filas_de_ordena_por_fecha_y_luego_por_hora() {
    let series = [
        FilaSerie {
            hora: Some("09:00".to_string()),
            ..fila(1)
        },
        FilaSerie {
            hora: Some("08:00".to_string()),
            ..fila(2)
        },
    ];
    let r = filas(&series, &[], &periodo("2026-11-10", "2026-11-11"));
    assert_eq!(ids(&r), vec![2, 1, 2, 1]);
}

#[test]
fn serie_corrupta_se_descarta_sin_tumbar_la_busqueda() {
    let series = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        fila(2),
    ];
    let r = filas(&series, &[], &periodo("2026-11-10", "2026-11-10"));
    assert_eq!(ids(&r), vec![2]);
}

#[test]
fn buscar_anota_las_series_descartadas_fuera_del_json() {
    let series = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        fila(2),
        // Un `completada_en` mal guardado hace fallar la serie a media conversión.
        fila(3),
    ];
    let ocurrencias = [completada(3, "2026-11-10", "ayer a mediodía")];
    let b = buscar(
        &cargado(&series, &[], &ocurrencias),
        &periodo("2026-11-10", "2026-11-10"),
        hoy(),
        ZONA,
    );
    assert_eq!(ids(&b.filas), vec![2]);
    assert_eq!(
        b.descartadas.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 3]
    );
    assert!(b.descartadas.iter().all(|(_, motivo)| !motivo.is_empty()));
    let json = serde_json::to_value(&b).unwrap();
    assert!(json.get("descartadas").is_none());
}

#[test]
fn completada_trae_fecha_hora_y_quien() {
    let series = [FilaSerie {
        equipo_nombre: Some("Soporte".to_string()),
        ..fila(1)
    }];
    // 05:30 UTC del 6 son las 22:30 del 5 en Hermosillo.
    let ocurrencias = [FilaOcurrencia {
        completada_por: Some(9),
        completada_por_nombre: Some("Beto".to_string()),
        ..completada(1, "2026-11-05", "2026-11-06T05:30:00Z")
    }];
    let r = filas(&series, &ocurrencias, &periodo("2026-11-05", "2026-11-06"));
    assert_eq!(r.len(), 2);
    let hecha = &r[0];
    assert_eq!(hecha.completada_el, Some(f("2026-11-05")));
    assert_eq!(hecha.completada_hora.as_deref(), Some("22:30"));
    assert_eq!(
        hecha.completada_por,
        Some(QuienCompleto {
            id: 9,
            nombre: "Beto".to_string()
        })
    );
    assert_eq!(hecha.comentario.as_deref(), Some("Hecho"));
    assert_eq!(hecha.a_tiempo, Some(true));
    assert_eq!(hecha.equipo_nombre.as_deref(), Some("Soporte"));
    assert_eq!(hecha.a_cargo.texto(), "Ana");
    let otra = &r[1];
    assert_eq!(otra.situacion, SituacionItem::SinResolver);
    assert_eq!(
        (
            otra.completada_el,
            &otra.completada_hora,
            &otra.completada_por
        ),
        (None, &None, &None)
    );
    assert_eq!(otra.equipo_nombre.as_deref(), Some("Soporte"));
    // La fila no lleva descripción ni permisos.
    let json = serde_json::to_value(hecha).unwrap();
    assert_eq!(json["completada_el"], json!("2026-11-05"));
    assert_eq!(json["situacion"], json!("completada"));
    assert!(json.get("descripcion").is_none());
    assert!(json.get("puede_resolver").is_none());
}

/// Encabezado de ejemplo para el periodo de los filtros.
fn encabezado(filtros: &Filtros) -> EncabezadoReporte {
    EncabezadoReporte {
        de_quien: "Ana".to_string(),
        desde: filtros.desde,
        hasta: filtros.hasta,
        filtros: vec!["Estado: tarde".to_string()],
        generado: "13/11/2026 13:45".to_string(),
    }
}

/// 54 series diarias que cubren los 366 días del periodo (19 764 filas) y una más que
/// empieza `extra` días antes de `hasta` (`extra + 1` filas).
fn muchas(hasta: NaiveDate, extra: u64) -> Vec<FilaSerie> {
    let desde = hasta - chrono::Days::new(365);
    let mut series: Vec<FilaSerie> = (1..=54)
        .map(|id| FilaSerie {
            fecha_inicio: desde.to_string(),
            ..fila(id)
        })
        .collect();
    series.push(FilaSerie {
        fecha_inicio: (hasta - chrono::Days::new(extra)).to_string(),
        ..fila(55)
    });
    series
}

#[test]
fn armar_reporte_lleva_encabezado_estadisticas_y_filas_en_orden() {
    let ocurrencias = variadas();
    let series = [fila(1)];
    let c = cargado(&series, &[], &ocurrencias);
    let filtros = periodo("2026-11-05", "2026-11-12");
    let r = armar_reporte(
        &c,
        &c,
        &todas_las_personas(c.series),
        &filtros,
        encabezado(&filtros),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(r.encabezado.de_quien, "Ana");
    assert_eq!(r.encabezado.filtros, vec!["Estado: tarde"]);
    assert_eq!(r.filas, filas_de(&c, &filtros, hoy(), ZONA));
    assert_eq!(r.filas.len(), 8);
    assert_eq!(r.filas[0].fecha_efectiva, f("2026-11-05"));
    let completas = estadisticas(&c, &c, &todas_las_personas(c.series), &filtros, hoy(), ZONA);
    assert_eq!(r.estadisticas, completas);
    assert_eq!(r.estadisticas.total.omitidas, 1);
    // Los filtros de estado recortan las filas, no las estadísticas.
    let solo_omitidas = con_estado(filtros.clone(), FiltroEstado::Omitida);
    let r = armar_reporte(
        &c,
        &c,
        &todas_las_personas(c.series),
        &solo_omitidas,
        encabezado(&filtros),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(originales(&r.filas), vec![f("2026-11-06")]);
    assert_eq!(r.estadisticas, completas);
}

#[test]
fn reporte_de_20001_filas_es_422() {
    let hasta = f("2026-11-10");
    let filtros = periodo("2025-11-10", "2026-11-10");
    // 19 764 + 236 = 20 000: todavía cabe.
    let series = muchas(hasta, 235);
    let c = cargado(&series, &[], &[]);
    let r = armar_reporte(
        &c,
        &c,
        &todas_las_personas(c.series),
        &filtros,
        encabezado(&filtros),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(r.filas.len(), FILAS_MAXIMAS_REPORTE);
    // Una más: 20 001.
    let series = muchas(hasta, 236);
    let c = cargado(&series, &[], &[]);
    let error = armar_reporte(
        &c,
        &c,
        &todas_las_personas(c.series),
        &filtros,
        encabezado(&filtros),
        hoy(),
        ZONA,
    )
    .unwrap_err();
    assert_eq!(
        error,
        ErrorApi::Validacion {
            mensaje: "Acota el periodo o los filtros: el reporte pasa de 20 000 filas".to_string(),
            campo: Some("hasta".to_string()),
        }
    );
}

#[test]
fn reporte_anota_las_series_descartadas_fuera_del_json() {
    let series = [
        FilaSerie {
            regla_tipo: "quincenal".to_string(),
            ..fila(1)
        },
        fila(2),
        // Falla solo al armar las filas: las estadísticas no la notan.
        fila(3),
    ];
    let ocurrencias = [completada(3, "2026-11-10", "ayer a mediodía")];
    let c = cargado(&series, &[], &ocurrencias);
    let filtros = periodo("2026-11-10", "2026-11-10");
    let r = armar_reporte(
        &c,
        &c,
        &todas_las_personas(c.series),
        &filtros,
        encabezado(&filtros),
        hoy(),
        ZONA,
    )
    .unwrap();
    assert_eq!(ids(&r.filas), vec![2]);
    assert_eq!(
        r.descartadas.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 3]
    );
    let json = serde_json::to_value(&r).unwrap();
    assert!(json.get("descartadas").is_none());
    assert!(json["estadisticas"].get("descartadas").is_none());
}

#[test]
fn filtros_del_encabezado_en_orden_y_legibles() {
    let series = [FilaSerie {
        categoria_id: Some(7),
        categoria_nombre: Some("Limpieza".to_string()),
        ..fila(1)
    }];
    let c = cargado(&series, &[], &[]);
    let base = periodo("2026-11-01", "2026-11-30");
    assert!(filtros_del_encabezado(&base, None, &c, hoy(), ZONA).is_empty());
    // El texto sale como se escribió (recortado), no normalizado; vacío no cuenta.
    assert!(filtros_del_encabezado(&base, Some("   "), &c, hoy(), ZONA).is_empty());
    let todos = Filtros {
        texto: Some("revision".to_string()),
        categoria: Some(FiltroCategoria::Una(7)),
        estado: Some(FiltroEstado::ATiempo),
        ..base.clone()
    };
    assert_eq!(
        filtros_del_encabezado(&todos, Some("  Revisión "), &c, hoy(), ZONA),
        vec!["Texto: Revisión", "Categoría: Limpieza", "Estado: a tiempo"]
    );
    let sin_categoria = Filtros {
        categoria: Some(FiltroCategoria::Ninguna),
        estado: Some(FiltroEstado::Tarde),
        ..base.clone()
    };
    assert_eq!(
        filtros_del_encabezado(&sin_categoria, None, &c, hoy(), ZONA),
        vec!["Categoría: Sin categoría", "Estado: tarde"]
    );
    // Una categoría que no aparece en lo cargado se nombra por número.
    let otra = Filtros {
        categoria: Some(FiltroCategoria::Una(9)),
        ..base
    };
    assert_eq!(
        filtros_del_encabezado(&otra, None, &c, hoy(), ZONA),
        vec!["Categoría: n.º 9"]
    );
    let estados = [
        (FiltroEstado::Pendiente, "pendiente"),
        (FiltroEstado::Atrasada, "atrasada"),
        (FiltroEstado::SinResolver, "sin resolver"),
        (FiltroEstado::Completada, "completada"),
        (FiltroEstado::Pospuesta, "pospuesta"),
        (FiltroEstado::Omitida, "omitida"),
    ];
    for (estado, texto) in estados {
        let filtros = con_estado(periodo("2026-11-01", "2026-11-30"), estado);
        assert_eq!(
            filtros_del_encabezado(&filtros, None, &c, hoy(), ZONA),
            vec![format!("Estado: {texto}")]
        );
    }
}

#[test]
fn filtra_atrasada_y_sin_resolver_con_la_racha() {
    // Lunes que arrastra desde el 5 de octubre con el 19 completado: la racha es 26 de octubre,
    // 2 y 9 de noviembre; el 5 y el 12 de octubre quedan sin resolver.
    let series = [super::pruebas_vista::lunes(1)];
    let ocurrencias = [completada(1, "2026-10-19", "2026-10-19T18:00:00Z")];
    let por = |estado| {
        originales(&filas(
            &series,
            &ocurrencias,
            &con_estado(periodo("2026-10-01", "2026-11-16"), estado),
        ))
    };
    assert_eq!(
        por(FiltroEstado::Atrasada),
        vec![f("2026-10-26"), f("2026-11-02"), f("2026-11-09")]
    );
    assert_eq!(
        por(FiltroEstado::SinResolver),
        vec![f("2026-10-05"), f("2026-10-12")]
    );
    assert_eq!(por(FiltroEstado::Pendiente), vec![f("2026-11-16")]);
    let json = serde_json::to_value(filas(
        &series,
        &ocurrencias,
        &periodo("2026-10-05", "2026-10-05"),
    ))
    .unwrap();
    assert_eq!(json[0]["situacion"], json!("sin_resolver"));
}

// --- detalle_exportacion ---

fn encabezado_de_prueba() -> EncabezadoReporte {
    EncabezadoReporte {
        de_quien: "Equipo Soporte".to_string(),
        desde: f("2026-11-01"),
        hasta: f("2026-11-30"),
        filtros: vec!["Texto: revisión".to_string()],
        generado: "30/11/2026 13:45".to_string(),
    }
}

#[test]
fn detalle_exportacion_dice_formato_alcance_periodo_y_filas() {
    let detalle: serde_json::Value =
        serde_json::from_str(&detalle_exportacion("xlsx", &encabezado_de_prueba(), 42)).unwrap();
    assert_eq!(
        detalle,
        json!({
            "formato": "xlsx",
            "de_quien": "Equipo Soporte",
            "desde": "2026-11-01",
            "hasta": "2026-11-30",
            "filtros": ["Texto: revisión"],
            "filas": 42,
        })
    );
}
