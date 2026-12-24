//! Pruebas de las estadísticas de cumplimiento y de las rachas.

use super::a_cargo::{ACargo, ResponsableSerie};
use super::alcance::Alcance;
use super::estadisticas::*;
use super::filas::{FilaOcurrencia, FilaPertenencia, FilaResponsable, FilaSerie};
use super::filtros::{FiltroCategoria, FiltroEstado, Filtros};
use super::pertenencia::Periodo;
use super::pruebas_vista::{
    ZONA, a_cargo_de_una, ausencia_de_laura, cargado, completada, con_ausencias, cubre_ana,
    de_laura, f, fila, hoy, lunes, ocurrencia,
};
use super::seguimiento::{FilaSeguimiento, filas_de, marcar_cubiertas_por};
use chrono::{Days, NaiveDate};
use std::collections::HashMap;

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

/// Cada responsable de las series a cargo de personas, sin periodos en ningún equipo: como si
/// todas estuvieran en el alcance.
pub(super) fn todas_las_personas(series: &[FilaSerie]) -> Vec<PersonaPeriodos> {
    let mut lista: Vec<PersonaPeriodos> = Vec::new();
    for serie in series {
        if let Some(ACargo::Personas(personas)) = &serie.a_cargo {
            for p in personas {
                if !lista.iter().any(|ya| ya.id == p.id) {
                    lista.push(PersonaPeriodos {
                        id: p.id,
                        nombre: p.nombre.clone(),
                        periodos_por_equipo: HashMap::new(),
                    });
                }
            }
        }
    }
    lista
}

/// Estadísticas con lo mismo cargado para el periodo y para las rachas, con todos los
/// responsables en el alcance.
fn calcular(
    series: &[FilaSerie],
    ocurrencias: &[FilaOcurrencia],
    filtros: &Filtros,
) -> Estadisticas {
    let c = cargado(series, &[], ocurrencias);
    estadisticas(&c, &c, &todas_las_personas(series), filtros, hoy(), ZONA)
}

/// Completada el mismo día (18:00 UTC son las 11:00 en Hermosillo).
fn a_tiempo(serie_id: i64, dia: NaiveDate) -> FilaOcurrencia {
    completada(serie_id, &dia.to_string(), &format!("{dia}T18:00:00Z"))
}

/// Completadas a tiempo de `desde` a `hasta` (ambos incluidos).
fn seguidas(serie_id: i64, desde: NaiveDate, hasta: NaiveDate) -> Vec<FilaOcurrencia> {
    desde
        .iter_days()
        .take_while(|d| *d <= hasta)
        .map(|d| a_tiempo(serie_id, d))
        .collect()
}

fn antes_de_hoy(dias: u64) -> NaiveDate {
    hoy() - Days::new(dias)
}

fn tramos(lista: &[Tramo]) -> Vec<(NaiveDate, NaiveDate, u32)> {
    lista
        .iter()
        .map(|t| (t.desde, t.hasta, t.resumen.esperadas))
        .collect()
}

#[test]
fn periodo_vacio_da_porcentaje_none() {
    let e = calcular(&[], &[], &periodo("2026-11-01", "2026-11-10"));
    assert_eq!(e.total, Resumen::default());
    assert_eq!(e.total.porcentaje, None);
    assert_eq!(
        (e.desde, e.hasta, e.hoy),
        (f("2026-11-01"), f("2026-11-10"), hoy())
    );
    assert!(e.por_persona.is_empty() && e.por_categoria.is_empty() && e.rachas.is_empty());
    // Las semanas siguen presentes, vacías (el 1 de noviembre es domingo).
    assert_eq!(e.por_semana.len(), 3);
    assert!(e.por_semana.iter().all(|t| t.resumen == Resumen::default()));
    // Todo omitido: el divisor es 0.
    let omitidas = [
        ocurrencia(1, "2026-11-09", "omitida"),
        ocurrencia(1, "2026-11-10", "omitida"),
    ];
    let e = calcular(&[fila(1)], &omitidas, &periodo("2026-11-09", "2026-11-10"));
    assert_eq!((e.total.esperadas, e.total.omitidas), (2, 2));
    assert_eq!(e.total.porcentaje, None);
}

#[test]
fn lo_futuro_no_cuenta_como_esperado() {
    // 08 y 09 atrasadas, 10 (hoy) pendiente; 11 y 12 futuras, la del 12 ya completada.
    let ocurrencias = [completada(1, "2026-11-12", "2026-11-10T18:00:00Z")];
    let e = calcular(
        &[fila(1)],
        &ocurrencias,
        &periodo("2026-11-08", "2026-11-12"),
    );
    assert_eq!(
        e.total,
        Resumen {
            esperadas: 3,
            completadas: 0,
            a_tiempo: 0,
            tarde: 0,
            omitidas: 0,
            sin_resolver: 3,
            porcentaje: Some(0.0),
        }
    );
}

#[test]
fn omitidas_salen_del_divisor() {
    let ocurrencias = [
        completada(1, "2026-11-05", "2026-11-05T18:00:00Z"),
        ocurrencia(1, "2026-11-06", "omitida"),
        // La del 7 se completó el 8 (hora local): tarde.
        completada(1, "2026-11-07", "2026-11-08T18:00:00Z"),
        ocurrencia(1, "2026-11-08", "omitida"),
    ];
    let e = calcular(
        &[fila(1)],
        &ocurrencias,
        &periodo("2026-11-05", "2026-11-09"),
    );
    assert_eq!(
        e.total,
        Resumen {
            esperadas: 5,
            completadas: 2,
            a_tiempo: 1,
            tarde: 1,
            omitidas: 2,
            sin_resolver: 1,
            porcentaje: Some(2.0 / 3.0),
        }
    );
}

#[test]
fn semanas_de_lunes_a_domingo_recortadas_al_rango() {
    let e = calcular(&[fila(1)], &[], &periodo("2026-11-04", "2026-11-20"));
    assert_eq!(
        tramos(&e.por_semana),
        vec![
            (f("2026-11-04"), f("2026-11-08"), 5),
            (f("2026-11-09"), f("2026-11-15"), 2),
            (f("2026-11-16"), f("2026-11-20"), 0),
        ]
    );
    assert_eq!(e.por_semana[2].resumen, Resumen::default());
    assert_eq!(e.total.esperadas, 7);
}

#[test]
fn meses_recortados() {
    // La serie empieza el 1 de noviembre: octubre sale, vacío.
    let e = calcular(&[fila(1)], &[], &periodo("2026-10-15", "2026-12-05"));
    assert_eq!(
        tramos(&e.por_mes),
        vec![
            (f("2026-10-15"), f("2026-10-31"), 0),
            (f("2026-11-01"), f("2026-11-30"), 10),
            (f("2026-12-01"), f("2026-12-05"), 0),
        ]
    );
    assert_eq!(e.por_mes[0].resumen.porcentaje, None);
}

#[test]
fn por_persona_ordenado_por_nombre() {
    let de = |id, responsable_id, nombre: &str| FilaSerie {
        a_cargo: a_cargo_de_una(responsable_id, nombre, Some(4)),
        ..fila(id)
    };
    let series = [
        de(1, 7, "Ana"),
        de(2, 5, "Zoe"),
        de(3, 9, "Beto"),
        de(4, 7, "Ana"),
    ];
    let ocurrencias = [completada(2, "2026-11-10", "2026-11-10T18:00:00Z")];
    let e = calcular(&series, &ocurrencias, &periodo("2026-11-10", "2026-11-10"));
    let vistas: Vec<_> = e
        .por_persona
        .iter()
        .map(|g| {
            (
                g.id,
                g.nombre.as_str(),
                g.color.clone(),
                g.resumen.esperadas,
            )
        })
        .collect();
    assert_eq!(
        vistas,
        vec![
            (Some(7), "Ana", None, 2),
            (Some(9), "Beto", None, 1),
            (Some(5), "Zoe", None, 1),
        ]
    );
    assert_eq!(e.por_persona[2].resumen.porcentaje, Some(1.0));
    assert_eq!(e.por_persona[0].resumen.porcentaje, Some(0.0));
}

/// Serie con la categoría `id`.
fn con_categoria(serie: i64, id: i64, nombre: &str, color: &str) -> FilaSerie {
    FilaSerie {
        categoria_id: Some(id),
        categoria_nombre: Some(nombre.to_string()),
        categoria_color: Some(color.to_string()),
        ..fila(serie)
    }
}

#[test]
fn sin_categoria_va_al_final() {
    let series = [
        con_categoria(1, 2, "Ventas", "#336699"),
        fila(2),
        con_categoria(3, 5, "Compras", "#aa0000"),
        con_categoria(4, 2, "Ventas", "#336699"),
    ];
    let e = calcular(&series, &[], &periodo("2026-11-10", "2026-11-10"));
    let vistas: Vec<_> = e
        .por_categoria
        .iter()
        .map(|g| {
            (
                g.id,
                g.nombre.as_str(),
                g.color.as_deref(),
                g.resumen.esperadas,
            )
        })
        .collect();
    assert_eq!(
        vistas,
        vec![
            (Some(5), "Compras", Some("#aa0000"), 1),
            (Some(2), "Ventas", Some("#336699"), 2),
            (None, "Sin categoría", None, 1),
        ]
    );
}

#[test]
fn filtro_de_categoria_aplica_y_texto_no() {
    let series = [con_categoria(1, 2, "Ventas", "#336699"), fila(2)];
    let ocurrencias = [completada(1, "2026-11-10", "2026-11-10T18:00:00Z")];
    // El texto y el estado no coinciden con nada, pero aquí se ignoran.
    let filtros = Filtros {
        texto: Some("nada que coincida".to_string()),
        estado: Some(FiltroEstado::Omitida),
        categoria: Some(FiltroCategoria::Una(2)),
        ..periodo("2026-11-09", "2026-11-10")
    };
    let e = calcular(&series, &ocurrencias, &filtros);
    assert_eq!((e.total.esperadas, e.total.completadas), (2, 1));
    assert_eq!(e.por_categoria.len(), 1);
    assert_eq!(e.por_categoria[0].id, Some(2));
    let ninguna = Filtros {
        categoria: Some(FiltroCategoria::Ninguna),
        ..filtros
    };
    let e = calcular(&series, &ocurrencias, &ninguna);
    assert_eq!((e.total.esperadas, e.total.completadas), (2, 0));
    assert_eq!(e.por_categoria[0].id, None);
}

#[test]
fn serie_eliminada_cuenta_solo_lo_resuelto() {
    // Igual que las filas de seguimiento: de una eliminada no salen sus atrasadas ni pendientes.
    let series = [FilaSerie {
        eliminada_en: Some("2026-11-09T18:00:00Z".to_string()),
        ..fila(1)
    }];
    let ocurrencias = [
        completada(1, "2026-11-05", "2026-11-05T18:00:00Z"),
        ocurrencia(1, "2026-11-06", "omitida"),
    ];
    let e = calcular(&series, &ocurrencias, &periodo("2026-11-05", "2026-11-10"));
    assert_eq!(
        (
            e.total.esperadas,
            e.total.completadas,
            e.total.omitidas,
            e.total.sin_resolver
        ),
        (2, 1, 1, 0)
    );
}

#[test]
fn rachas_solo_diarias_las_10_mayores() {
    // Desde el 1 de octubre; la serie `id` completó a tiempo los `id` días antes de hoy.
    let desde_octubre = |id| FilaSerie {
        fecha_inicio: "2026-10-01".to_string(),
        ..fila(id)
    };
    let mut series: Vec<FilaSerie> = (1..=12).map(desde_octubre).collect();
    let mut ocurrencias: Vec<FilaOcurrencia> = (1..=12)
        .flat_map(|id| seguidas(id, antes_de_hoy(id as u64), antes_de_hoy(1)))
        .collect();
    // Empata con la 5 y gana por título.
    series.push(FilaSerie {
        titulo: "Aaa".to_string(),
        ..desde_octubre(13)
    });
    ocurrencias.extend(seguidas(13, antes_de_hoy(5), antes_de_hoy(1)));
    // Semanal con racha: no cuenta.
    series.push(lunes(20));
    ocurrencias.extend(
        ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"]
            .iter()
            .map(|d| a_tiempo(20, f(d))),
    );
    // Eliminada con racha de 30: no cuenta.
    series.push(FilaSerie {
        eliminada_en: Some("2026-11-09T18:00:00Z".to_string()),
        ..desde_octubre(21)
    });
    ocurrencias.extend(seguidas(21, antes_de_hoy(30), antes_de_hoy(1)));
    // El periodo no tiene nada: las rachas salen de `para_rachas`.
    let vacio = cargado(&[], &[], &[]);
    let para_rachas = cargado(&series, &[], &ocurrencias);
    let e = estadisticas(
        &vacio,
        &para_rachas,
        &todas_las_personas(&series),
        &periodo("2026-11-10", "2026-11-10"),
        hoy(),
        ZONA,
    );
    let vistas: Vec<_> = e
        .rachas
        .iter()
        .map(|r| (r.serie_id, r.dias, r.tope))
        .collect();
    assert_eq!(
        vistas,
        vec![
            (12, 12, false),
            (11, 11, false),
            (10, 10, false),
            (9, 9, false),
            (8, 8, false),
            (7, 7, false),
            (6, 6, false),
            (13, 5, false),
            (5, 5, false),
            (4, 4, false),
        ]
    );
    assert_eq!(e.rachas[7].titulo, "Aaa");
    assert_eq!(e.rachas[0].titulo, "Serie 12");
    assert_eq!(e.rachas[0].responsable_nombre, "Ana");
    // Sin completar nada no hay racha (dias = 0).
    let pocas = calcular(
        &[desde_octubre(1), desde_octubre(2)],
        &seguidas(1, antes_de_hoy(3), antes_de_hoy(1)),
        &periodo("2026-11-10", "2026-11-10"),
    );
    let ids: Vec<_> = pocas.rachas.iter().map(|r| (r.serie_id, r.dias)).collect();
    assert_eq!(ids, vec![(1, 3)]);
}

#[test]
fn rachas_no_cuentan_las_de_cada_n_dias() {
    // "Cada 2 días" desde el 1 de octubre: toca el 2, 4, 6 y 8 de noviembre y las cumplió.
    let cada_dos = FilaSerie {
        regla_intervalo: Some(2),
        fecha_inicio: "2026-10-01".to_string(),
        ..fila(1)
    };
    let diaria = FilaSerie {
        fecha_inicio: "2026-10-01".to_string(),
        ..fila(2)
    };
    let mut ocurrencias: Vec<FilaOcurrencia> =
        ["2026-11-02", "2026-11-04", "2026-11-06", "2026-11-08"]
            .iter()
            .map(|d| a_tiempo(1, f(d)))
            .collect();
    ocurrencias.extend(seguidas(2, antes_de_hoy(3), antes_de_hoy(1)));
    let e = calcular(
        &[cada_dos, diaria],
        &ocurrencias,
        &periodo("2026-11-10", "2026-11-10"),
    );
    let vistas: Vec<_> = e.rachas.iter().map(|r| (r.serie_id, r.dias)).collect();
    assert_eq!(vistas, vec![(2, 3)]);
}

#[test]
fn racha_de_mas_de_un_ano_marca_tope() {
    let series = [
        FilaSerie {
            fecha_inicio: "2025-01-01".to_string(),
            ..fila(1)
        },
        FilaSerie {
            fecha_inicio: "2026-10-01".to_string(),
            ..fila(2)
        },
    ];
    // La 1, todos los días desde hace 400 (incluido hoy); la 2, desde su inicio hasta ayer.
    let mut ocurrencias = seguidas(1, antes_de_hoy(400), hoy());
    ocurrencias.extend(seguidas(2, f("2026-10-01"), antes_de_hoy(1)));
    let e = calcular(&series, &ocurrencias, &periodo("2026-11-10", "2026-11-10"));
    let vistas: Vec<_> = e
        .rachas
        .iter()
        .map(|r| (r.serie_id, r.dias, r.tope))
        .collect();
    assert_eq!(vistas, vec![(1, 366, true), (2, 40, false)]);
    assert_eq!(DIAS_RACHA_MAXIMOS, 366);
    assert_eq!(RACHAS_MAXIMAS, 10);
}

#[test]
fn estadisticas_anotan_las_series_descartadas_fuera_del_json() {
    let quincenal = |id| FilaSerie {
        regla_tipo: "quincenal".to_string(),
        ..fila(id)
    };
    // La 1 falla en el periodo y en las rachas (se anota una vez); la 4 solo en las rachas.
    let del_periodo = [quincenal(1), fila(2)];
    let de_rachas = [quincenal(1), fila(2), quincenal(4)];
    let periodo_cargado = cargado(&del_periodo, &[], &[]);
    let rachas_cargado = cargado(&de_rachas, &[], &[]);
    let e = estadisticas(
        &periodo_cargado,
        &rachas_cargado,
        &todas_las_personas(&de_rachas),
        &periodo("2026-11-09", "2026-11-10"),
        hoy(),
        ZONA,
    );
    assert_eq!(e.total.esperadas, 2);
    assert_eq!(
        e.descartadas.iter().map(|(id, _)| *id).collect::<Vec<_>>(),
        vec![1, 4]
    );
    assert!(e.descartadas.iter().all(|(_, motivo)| !motivo.is_empty()));
    let json = serde_json::to_value(&e).unwrap();
    assert!(json.get("descartadas").is_none());
}

// --- Varios responsables y tareas del equipo ---

/// `id` y `nombre` con sus periodos `(equipo, desde, hasta)`.
fn persona(id: i64, nombre: &str, periodos: &[(i64, &str, Option<&str>)]) -> PersonaPeriodos {
    let mut periodos_por_equipo: HashMap<i64, Vec<Periodo>> = HashMap::new();
    for (equipo, desde, hasta) in periodos {
        periodos_por_equipo
            .entry(*equipo)
            .or_default()
            .push(Periodo::de_texto(desde, *hasta).expect("periodo de prueba"));
    }
    PersonaPeriodos {
        id,
        nombre: nombre.to_string(),
        periodos_por_equipo,
    }
}

fn responsable(id: i64, nombre: &str) -> ResponsableSerie {
    ResponsableSerie {
        id,
        nombre: nombre.to_string(),
        equipo_id: Some(4),
    }
}

/// Diaria a cargo de varias personas.
fn compartida(id: i64, personas: &[(i64, &str)]) -> FilaSerie {
    FilaSerie {
        a_cargo: Some(ACargo::Personas(
            personas.iter().map(|(i, n)| responsable(*i, n)).collect(),
        )),
        ..fila(id)
    }
}

/// Diaria del equipo entero 4 ("Soporte").
fn del_equipo(id: i64) -> FilaSerie {
    FilaSerie {
        para_equipo: 1,
        equipo_id: Some(4),
        equipo_nombre: Some("Soporte".to_string()),
        a_cargo: Some(ACargo::Equipo {
            id: 4,
            nombre: "Soporte".to_string(),
        }),
        ..fila(id)
    }
}

fn con_personas(
    series: &[FilaSerie],
    ocurrencias: &[FilaOcurrencia],
    personas: &[PersonaPeriodos],
    filtros: &Filtros,
) -> Estadisticas {
    let c = cargado(series, &[], ocurrencias);
    estadisticas(&c, &c, personas, filtros, hoy(), ZONA)
}

/// `(id, nombre, esperadas, completadas)` de cada persona, en orden.
fn por_persona(e: &Estadisticas) -> Vec<(Option<i64>, String, u32, u32)> {
    e.por_persona
        .iter()
        .map(|g| {
            (
                g.id,
                g.nombre.clone(),
                g.resumen.esperadas,
                g.resumen.completadas,
            )
        })
        .collect()
}

fn pertenencia(
    usuario_id: i64,
    nombre: &str,
    equipo_id: i64,
    (desde, hasta): (&str, Option<&str>),
    activo: i64,
    equipo_actual: Option<i64>,
) -> FilaPertenencia {
    FilaPertenencia {
        usuario_id,
        nombre: nombre.to_string(),
        equipo_id,
        desde: desde.to_string(),
        hasta: hasta.map(str::to_string),
        activo,
        equipo_actual,
    }
}

fn fila_responsable(serie_id: i64, id: i64, nombre: &str) -> FilaResponsable {
    FilaResponsable {
        serie_id,
        id,
        nombre: nombre.to_string(),
        equipo_id: Some(4),
    }
}

#[test]
fn compartida_suma_a_cada_responsable_y_una_vez_al_total() {
    // Ana, Beto y Zoe; Zoe no está en el alcance. Del 9 y el 10, el 9 se cumplió.
    let series = [compartida(1, &[(7, "Ana"), (9, "Beto"), (5, "Zoe")])];
    let ocurrencias = [completada(1, "2026-11-09", "2026-11-09T18:00:00Z")];
    let personas = [persona(7, "Ana", &[]), persona(9, "Beto", &[])];
    let e = con_personas(
        &series,
        &ocurrencias,
        &personas,
        &periodo("2026-11-09", "2026-11-10"),
    );
    assert_eq!((e.total.esperadas, e.total.completadas), (2, 1));
    assert_eq!(
        por_persona(&e),
        vec![
            (Some(7), "Ana".to_string(), 2, 1),
            (Some(9), "Beto".to_string(), 2, 1),
        ]
    );
    // La categoría y los tramos cuentan la serie una vez.
    assert_eq!(e.por_categoria.len(), 1);
    assert_eq!(e.por_categoria[0].resumen.esperadas, 2);
    let semanas: u32 = e.por_semana.iter().map(|t| t.resumen.esperadas).sum();
    assert_eq!(semanas, 2);
}

#[test]
fn de_equipo_suma_solo_fechas_de_pertenencia() {
    // Del 5 al 10 (seis fechas); el 6 y el 9 se cumplieron.
    let series = [del_equipo(1)];
    let ocurrencias = [
        completada(1, "2026-11-06", "2026-11-06T18:00:00Z"),
        completada(1, "2026-11-09", "2026-11-09T18:00:00Z"),
    ];
    let personas = [
        // Desde antes del periodo: las seis.
        persona(7, "Ana", &[(4, "2026-10-01", None)]),
        // Llegó el 8: el 8, el 9 y el 10.
        persona(9, "Beto", &[(4, "2026-11-08", None)]),
        // Estuvo del 1 al 3 en el 4 y luego en otro equipo: nada en el periodo, no se suma.
        persona(
            5,
            "Zoe",
            &[
                (4, "2026-11-01", Some("2026-11-03")),
                (6, "2026-11-04", None),
            ],
        ),
        // Dos tramos: el 5 y el 6, y desde el 10.
        persona(
            3,
            "Dani",
            &[
                (4, "2026-11-05", Some("2026-11-06")),
                (4, "2026-11-10", None),
            ],
        ),
    ];
    let e = con_personas(
        &series,
        &ocurrencias,
        &personas,
        &periodo("2026-11-05", "2026-11-10"),
    );
    assert_eq!((e.total.esperadas, e.total.completadas), (6, 2));
    assert_eq!(
        por_persona(&e),
        vec![
            (Some(7), "Ana".to_string(), 6, 2),
            (Some(9), "Beto".to_string(), 3, 1),
            (Some(3), "Dani".to_string(), 3, 1),
        ]
    );
}

#[test]
fn vista_de_equipo_no_muestra_a_quien_se_fue() {
    let pertenencias = [
        pertenencia(7, "Ana", 4, ("2026-01-01", None), 1, Some(4)),
        // Se fue al 6 el 5 de noviembre.
        pertenencia(9, "Beto", 4, ("2026-01-01", Some("2026-11-04")), 1, Some(6)),
        // Desactivada.
        pertenencia(5, "Zoe", 4, ("2026-01-01", None), 0, Some(4)),
        // Volvió: dos tramos en el 4, y uno ilegible que se descarta.
        pertenencia(3, "Dani", 4, ("2026-01-01", Some("2026-03-31")), 1, Some(4)),
        pertenencia(3, "Dani", 4, ("2026-11-01", None), 1, Some(4)),
        pertenencia(3, "Dani", 4, ("no-es-fecha", None), 1, Some(4)),
    ];
    let personas = personas_del_alcance(Alcance::Equipo(4), &pertenencias, &[]);
    assert_eq!(
        personas,
        vec![
            persona(
                3,
                "Dani",
                &[
                    (4, "2026-01-01", Some("2026-03-31")),
                    (4, "2026-11-01", None)
                ]
            ),
            persona(7, "Ana", &[(4, "2026-01-01", None)]),
        ]
    );
    // Compartida de Ana y Beto: cuenta en el total, pero Beto no sale.
    let series = [compartida(1, &[(7, "Ana"), (9, "Beto")])];
    let e = con_personas(
        &series,
        &[],
        &personas,
        &periodo("2026-11-09", "2026-11-10"),
    );
    assert_eq!(e.total.esperadas, 2);
    assert_eq!(por_persona(&e), vec![(Some(7), "Ana".to_string(), 2, 0)]);
}

#[test]
fn vista_de_persona_solo_la_persona() {
    // La carga de Ana trae solo sus pertenencias (estuvo en el 6 y ahora en el 4).
    let pertenencias = [
        pertenencia(7, "Ana", 6, ("2026-01-01", Some("2026-06-30")), 1, Some(4)),
        pertenencia(7, "Ana", 4, ("2026-07-01", None), 1, Some(4)),
    ];
    let responsables = [
        fila_responsable(1, 7, "Ana"),
        fila_responsable(1, 9, "Beto"),
    ];
    let personas = personas_del_alcance(Alcance::Persona(7), &pertenencias, &responsables);
    assert_eq!(
        personas,
        vec![persona(
            7,
            "Ana",
            &[
                (6, "2026-01-01", Some("2026-06-30")),
                (4, "2026-07-01", None)
            ]
        )]
    );
    // Sin pertenencias (una cuenta sin equipo), el nombre sale de sus responsabilidades.
    let sin_equipo = personas_del_alcance(Alcance::Persona(9), &[], &responsables);
    assert_eq!(sin_equipo, vec![persona(9, "Beto", &[])]);
    // Compartida con Beto y una del equipo (ya recortada por la carga): "por persona" es solo
    // Ana, con las dos.
    let series = [compartida(1, &[(7, "Ana"), (9, "Beto")]), del_equipo(2)];
    let e = con_personas(
        &series,
        &[],
        &personas,
        &periodo("2026-11-09", "2026-11-10"),
    );
    assert_eq!(e.total.esperadas, 4);
    assert_eq!(por_persona(&e), vec![(Some(7), "Ana".to_string(), 4, 0)]);
}

// --- Ausencias y suplentes ---

/// Laura (8) y Ana (7), sin periodos en ningún equipo.
fn laura_y_ana() -> Vec<PersonaPeriodos> {
    vec![persona(8, "Laura", &[]), persona(7, "Ana", &[])]
}

/// Estadísticas del 1 al 9 de noviembre con la ausencia de Laura del 5 al 8, en la que Ana cubre
/// la serie `cubierta`.
fn con_cobertura(
    series: &[FilaSerie],
    ocurrencias: &[FilaOcurrencia],
    cubierta: i64,
    alcance: Alcance,
    personas: &[PersonaPeriodos],
) -> Estadisticas {
    let ausencias = [ausencia_de_laura("2026-11-05", "2026-11-08")];
    let tramos = [cubre_ana(cubierta, "2026-11-05", "2026-11-08")];
    let c = con_ausencias(series, ocurrencias, &ausencias, &tramos, alcance);
    estadisticas(
        &c,
        &c,
        personas,
        &periodo("2026-11-01", "2026-11-09"),
        hoy(),
        ZONA,
    )
}

fn de(e: &Estadisticas, id: i64) -> &GrupoPersona {
    e.por_persona
        .iter()
        .find(|g| g.id == Some(id))
        .unwrap_or_else(|| panic!("falta la persona {id}"))
}

#[test]
fn titular_sin_fechas_pausadas_ni_cubiertas() {
    // La 20 la cubre Ana; la 21 queda en pausa. Laura cumplió todo lo de fuera de la ausencia.
    let series = [de_laura(20), de_laura(21)];
    let mut ocurrencias = Vec::new();
    for serie in [20, 21] {
        ocurrencias.extend(seguidas(serie, f("2026-11-01"), f("2026-11-04")));
        ocurrencias.push(a_tiempo(serie, f("2026-11-09")));
    }
    let e = con_cobertura(
        &series,
        &ocurrencias,
        20,
        Alcance::Equipo(4),
        &laura_y_ana(),
    );
    assert!(e.descartadas.is_empty(), "{:?}", e.descartadas);
    let laura = de(&e, 8);
    // Cinco fechas de cada serie: ni las cubiertas ni las pausadas.
    assert_eq!(laura.resumen.esperadas, 10);
    assert_eq!(laura.resumen.completadas, 10);
    assert_eq!(laura.resumen.sin_resolver, 0);
    assert_eq!(laura.resumen.porcentaje, Some(1.0));
    assert_eq!(laura.como_suplente, None);
    // Su racha no se corta por lo cubierto (sin resolver por Ana) ni por lo pausado.
    let rachas: Vec<(i64, u32)> = e.rachas.iter().map(|r| (r.serie_id, r.dias)).collect();
    assert_eq!(rachas, vec![(20, 5), (21, 5)]);
}

#[test]
fn suplente_cuenta_en_como_suplente() {
    // Ana tiene su propia diaria (2) y cubre la 20 del 5 al 8: cumplió el 5 y el 6, a tiempo.
    let series = [fila(2), de_laura(20)];
    let ocurrencias = [
        a_tiempo(20, f("2026-11-05")),
        a_tiempo(20, f("2026-11-06")),
        a_tiempo(2, f("2026-11-01")),
    ];
    let ana = [persona(7, "Ana", &[])];
    let e = con_cobertura(&series, &ocurrencias, 20, Alcance::Persona(7), &ana);
    assert!(e.descartadas.is_empty(), "{:?}", e.descartadas);
    assert_eq!(e.por_persona.len(), 1);
    let ana = de(&e, 7);
    // Lo suyo, sin lo cubierto.
    assert_eq!((ana.resumen.esperadas, ana.resumen.completadas), (9, 1));
    let como_suplente = ana.como_suplente.as_ref().expect("cubrió fechas");
    assert_eq!(
        (
            como_suplente.esperadas,
            como_suplente.completadas,
            como_suplente.a_tiempo,
            como_suplente.sin_resolver,
        ),
        (4, 2, 2, 2)
    );
    assert_eq!(como_suplente.porcentaje, Some(0.5));
    // Su total: lo suyo y lo que cubrió, una vez.
    assert_eq!(e.total.esperadas, 13);
    let json = serde_json::to_value(&e).unwrap();
    assert_eq!(json["por_persona"][0]["como_suplente"]["esperadas"], 4);

    // En el equipo, Ana sale aunque no lleve ninguna serie: solo con lo que cubrió.
    let series = [de_laura(20)];
    let e = con_cobertura(
        &series,
        &ocurrencias,
        20,
        Alcance::Equipo(4),
        &laura_y_ana(),
    );
    let ana = de(&e, 7);
    assert_eq!(ana.resumen, Resumen::default());
    assert_eq!(ana.como_suplente.as_ref().map(|r| r.esperadas), Some(4));
    // Fuera del alcance (no está en la lista de personas), no sale.
    let e = con_cobertura(
        &series,
        &ocurrencias,
        20,
        Alcance::Equipo(4),
        &[persona(8, "Laura", &[])],
    );
    assert_eq!(por_persona(&e), vec![(Some(8), "Laura".to_string(), 5, 0)]);
}

#[test]
fn sin_suplencias_como_suplente_es_none() {
    let series = [compartida(1, &[(7, "Ana"), (9, "Beto")]), fila(2)];
    let ocurrencias = [completada(1, "2026-11-09", "2026-11-09T18:00:00Z")];
    let e = calcular(&series, &ocurrencias, &periodo("2026-11-09", "2026-11-10"));
    assert_eq!(e.por_persona.len(), 2);
    assert!(e.por_persona.iter().all(|g| g.como_suplente.is_none()));
    let json = serde_json::to_value(&e).unwrap();
    for persona in json["por_persona"].as_array().unwrap() {
        let mut claves: Vec<&str> = persona
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        claves.sort_unstable();
        assert_eq!(
            claves,
            ["color", "como_suplente", "id", "nombre", "resumen"]
        );
        assert!(persona["como_suplente"].is_null());
    }
    // Las categorías no la llevan.
    assert!(json["por_categoria"][0].get("como_suplente").is_none());
}

#[test]
fn totales_del_equipo_cuadran_con_cobertura() {
    // La 20 (cubierta del 5 al 8), la 21 (en pausa del 5 al 8) y la 2 de Ana.
    let series = [de_laura(20), de_laura(21), fila(2)];
    let e = con_cobertura(&series, &[], 20, Alcance::Equipo(4), &laura_y_ana());
    assert!(e.descartadas.is_empty(), "{:?}", e.descartadas);
    // 9 de la 20 (5 de Laura y 4 de Ana, cada una una vez), 5 de la 21 y 9 de la 2.
    assert_eq!(e.total.esperadas, 23);
    let categorias: u32 = e.por_categoria.iter().map(|g| g.resumen.esperadas).sum();
    assert_eq!(categorias, 23);
    let semanas: u32 = e.por_semana.iter().map(|t| t.resumen.esperadas).sum();
    assert_eq!(semanas, 23);
    let meses: u32 = e.por_mes.iter().map(|t| t.resumen.esperadas).sum();
    assert_eq!(meses, 23);
    assert_eq!(de(&e, 8).resumen.esperadas, 10);
    assert_eq!(de(&e, 7).resumen.esperadas, 9);
    assert_eq!(
        de(&e, 7).como_suplente.as_ref().map(|r| r.esperadas),
        Some(4)
    );
    // Lo de cada persona más lo cubierto da el total.
    let suma: u32 = e
        .por_persona
        .iter()
        .map(|g| g.resumen.esperadas + g.como_suplente.as_ref().map_or(0, |r| r.esperadas))
        .sum();
    assert_eq!(suma, e.total.esperadas);
}

#[test]
fn historial_marca_cubre_a() {
    let series = [de_laura(20), fila(2)];
    let ausencias = [ausencia_de_laura("2026-11-05", "2026-11-08")];
    let tramos = [cubre_ana(20, "2026-11-05", "2026-11-08")];
    let filtros = periodo("2026-11-04", "2026-11-09");
    let filas = |alcance| {
        let c = con_ausencias(&series, &[], &ausencias, &tramos, alcance);
        filas_de(&c, &filtros, hoy(), ZONA)
    };
    let de_la_20 = |lista: &[FilaSeguimiento]| -> Vec<(NaiveDate, Option<String>)> {
        lista
            .iter()
            .filter(|fila| fila.serie_id == 20)
            .map(|fila| (fila.fecha_original, fila.cubre_a.clone()))
            .collect()
    };
    let laura = Some("Laura".to_string());
    // El equipo ve cada fecha una vez; las cubiertas, con el nombre de la titular.
    let equipo = filas(Alcance::Equipo(4));
    assert_eq!(
        de_la_20(&equipo),
        vec![
            (f("2026-11-04"), None),
            (f("2026-11-05"), laura.clone()),
            (f("2026-11-06"), laura.clone()),
            (f("2026-11-07"), laura.clone()),
            (f("2026-11-08"), laura.clone()),
            (f("2026-11-09"), None),
        ]
    );
    assert_eq!(equipo.len(), 12);
    // Y quién la cubrió: "Ana cubre a Laura".
    let suplentes: Vec<_> = equipo
        .iter()
        .filter(|fila| fila.serie_id == 20)
        .map(|fila| fila.cubierta_por_nombre.as_deref())
        .collect();
    assert_eq!(
        suplentes,
        [
            None,
            Some("Ana"),
            Some("Ana"),
            Some("Ana"),
            Some("Ana"),
            None
        ]
    );
    // `cubierta_por_mi` lo pone la ruta con quien pide: solo la suplente (7), no la jefa (5).
    let mias = |actor_id| {
        let mut filas = equipo.clone();
        marcar_cubiertas_por(&mut filas, actor_id);
        filas
            .iter()
            .filter(|fila| fila.cubierta_por_mi)
            .map(|fila| fila.fecha_original)
            .collect::<Vec<_>>()
    };
    assert_eq!(
        mias(7),
        vec![
            f("2026-11-05"),
            f("2026-11-06"),
            f("2026-11-07"),
            f("2026-11-08")
        ]
    );
    assert!(mias(5).is_empty());
    // Ana ve lo que cubrió; Laura, lo suyo sin lo cubierto.
    let de_ana = filas(Alcance::Persona(7));
    assert_eq!(
        de_la_20(&de_ana),
        (5..=8)
            .map(|d| (f(&format!("2026-11-0{d}")), laura.clone()))
            .collect::<Vec<_>>()
    );
    let de_laura = filas(Alcance::Persona(8));
    assert_eq!(
        de_la_20(&de_laura),
        vec![(f("2026-11-04"), None), (f("2026-11-09"), None)]
    );
    // En JSON, `cubre_a` va en cada fila.
    let json = serde_json::to_value(&equipo).unwrap();
    assert!(json[0]["cubre_a"].is_null());
    assert!(
        json.as_array()
            .unwrap()
            .iter()
            .any(|fila| fila["cubre_a"] == "Laura")
    );
}
