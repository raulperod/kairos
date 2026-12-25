//! Pruebas del contenido de los avisos: resumen del día, semanal del equipo y repetición.

use super::alcance::Alcance;
use super::avisos::*;
use super::estadisticas::PersonaPeriodos;
use super::estadisticas::{Estadisticas, estadisticas};
use super::filas::{FilaOcurrencia, FilaSerie};
use super::filtros::Filtros;
use super::pruebas_estadisticas::todas_las_personas;
use super::pruebas_vista::{
    ZONA, a_cargo_de_una, ana, ausencia_de_laura, cargado, completada, con_ausencias, cubre_ana,
    de_laura, f, fila, hoy, laura, lunes, ocurrencia,
};
use super::vista::{Hoy, SituacionItem, armar_hoy};
use crate::recurrencia::{DiasSemana, Posicion, Regla};
use chrono::{Days, NaiveDate, Weekday};

/// La vista Hoy (de Ana) con estas filas.
fn vista(series: &[FilaSerie], ocurrencias: &[FilaOcurrencia]) -> Hoy {
    armar_hoy(&cargado(series, &[], ocurrencias), &ana(), hoy(), ZONA)
}

fn con_titulo(serie: FilaSerie, titulo: &str) -> FilaSerie {
    FilaSerie {
        titulo: titulo.to_string(),
        ..serie
    }
}

fn con_hora(serie: FilaSerie, hora: &str) -> FilaSerie {
    FilaSerie {
        hora: Some(hora.to_string()),
        ..serie
    }
}

#[test]
fn resumen_vacio_es_none() {
    assert_eq!(resumen_dia(&vista(&[], &[])), None);
    // Lo de hoy, ya resuelto, tampoco dice nada.
    let ocurrencias = [
        completada(1, "2026-11-10", "2026-11-10T18:00:00Z"),
        ocurrencia(2, "2026-11-10", "omitida"),
    ];
    assert_eq!(resumen_dia(&vista(&[fila(1), fila(2)], &ocurrencias)), None);
}

#[test]
fn resumen_lista_atrasadas_y_hoy_sin_lo_resuelto() {
    let series = [
        con_titulo(lunes(1), "Revisar licencias"),
        fila(2),
        fila(3),
        fila(4),
        con_titulo(lunes(5), "Inventario de cómputo"),
    ];
    let ocurrencias = [
        completada(3, "2026-11-10", "2026-11-10T18:00:00Z"),
        ocurrencia(4, "2026-11-10", "omitida"),
        // De la 5 ya se resolvieron el 5 y el 12 de octubre: queda desde el 19.
        completada(5, "2026-10-05", "2026-10-05T18:00:00Z"),
        ocurrencia(5, "2026-10-12", "omitida"),
    ];
    let hoy_vista = vista(&series, &ocurrencias);
    let resumen = resumen_dia(&hoy_vista).expect("hay pendientes");
    assert_eq!(resumen.fecha, hoy());
    // Una línea por serie, con su fecha original más vieja sin resolver.
    assert_eq!(
        resumen.atrasadas,
        vec![
            LineaAtrasada {
                serie_id: 1,
                titulo: "Revisar licencias".to_string(),
                fecha: f("2026-10-05"),
                cubre_a: None,
            },
            LineaAtrasada {
                serie_id: 5,
                titulo: "Inventario de cómputo".to_string(),
                fecha: f("2026-10-19"),
                cubre_a: None,
            },
        ]
    );
    // La 3 (completada) y la 4 (omitida) no aparecen.
    assert_eq!(
        resumen.hoy,
        vec![LineaHoy {
            serie_id: 2,
            titulo: "Serie 2".to_string(),
            hora: None,
            atraso: None,
            vence: None,
            cubre_a: None,
        }]
    );
    // Solo con atrasadas también se envía.
    let solo_atrasadas = vista(&[lunes(1)], &[]);
    let resumen = resumen_dia(&solo_atrasadas).expect("hay atrasadas");
    assert!(resumen.hoy.is_empty());
    assert_eq!(resumen.atrasadas.len(), 1);
}

#[test]
fn resumen_serie_de_hoy_con_atraso_no_se_duplica_y_su_linea_de_hoy_lo_lleva() {
    // Diaria con arrastre desde el 1 de nov.: sin resolver el 8 y el 9 (el 7 está hecho).
    let series = [FilaSerie {
        arrastrar: 1,
        ..fila(1)
    }];
    let ocurrencias = [completada(1, "2026-11-07", "2026-11-07T18:00:00Z")];
    let resumen = resumen_dia(&vista(&series, &ocurrencias)).expect("hay pendientes");
    assert!(resumen.atrasadas.is_empty());
    assert_eq!(
        resumen.hoy,
        vec![LineaHoy {
            serie_id: 1,
            titulo: "Serie 1".to_string(),
            hora: None,
            atraso: Some((f("2026-11-08"), 2)),
            vence: None,
            cubre_a: None,
        }]
    );
}

#[test]
fn resumen_hoy_con_hora_antes_y_sin_hora_despues() {
    let series = [
        fila(1),
        con_hora(fila(2), "10:30"),
        con_hora(fila(3), "08:00"),
        con_hora(fila(4), "07:00"),
    ];
    let ocurrencias = [completada(4, "2026-11-10", "2026-11-10T18:00:00Z")];
    let hoy_vista = vista(&series, &ocurrencias);
    let resumen = resumen_dia(&hoy_vista).expect("hay pendientes");
    let lineas: Vec<_> = resumen
        .hoy
        .iter()
        .map(|l| (l.serie_id, l.hora.as_deref()))
        .collect();
    assert_eq!(
        lineas,
        vec![(3, Some("08:00")), (2, Some("10:30")), (1, None)]
    );
    // El mismo orden que `del_dia`, sin lo resuelto.
    let del_dia: Vec<_> = hoy_vista
        .del_dia
        .iter()
        .filter(|i| i.situacion == SituacionItem::Pendiente)
        .map(|i| i.serie_id)
        .collect();
    assert_eq!(
        resumen.hoy.iter().map(|l| l.serie_id).collect::<Vec<_>>(),
        del_dia
    );
}

// ---- Semanal ----

/// Semana revisada: del lunes 2 al domingo 8 de noviembre.
fn semana() -> Filtros {
    periodo("2026-11-02", "2026-11-08")
}

fn periodo(desde: &str, hasta: &str) -> Filtros {
    Filtros {
        desde: f(desde),
        hasta: f(hasta),
        texto: None,
        categoria: None,
        estado: None,
    }
}

fn calcular(
    series: &[FilaSerie],
    ocurrencias: &[FilaOcurrencia],
    filtros: &Filtros,
) -> Estadisticas {
    let c = cargado(series, &[], ocurrencias);
    estadisticas(&c, &c, &todas_las_personas(c.series), filtros, hoy(), ZONA)
}

/// Semanal del equipo 4 ("Sistemas") sobre la semana del 2 al 8, con la previa vacía.
fn semanal(series: &[FilaSerie], ocurrencias: &[FilaOcurrencia]) -> SemanalEquipo {
    let c = cargado(series, &[], ocurrencias);
    let de_la_semana = estadisticas(
        &c,
        &c,
        &todas_las_personas(c.series),
        &semana(),
        hoy(),
        ZONA,
    );
    let anterior = calcular(&[], &[], &periodo("2026-10-26", "2026-11-01"));
    semanal_equipo(4, "Sistemas", &de_la_semana, &anterior, &c, hoy(), ZONA)
}

/// Diaria de `nombre` (responsable `responsable_id`).
fn de(id: i64, responsable_id: i64, nombre: &str) -> FilaSerie {
    FilaSerie {
        a_cargo: a_cargo_de_una(responsable_id, nombre, Some(4)),
        ..fila(id)
    }
}

/// Filas de los días desde `desde`, una letra por día: `a` a tiempo, `t` tarde, `o` omitida,
/// `-` sin resolver (sin fila).
fn dias(serie_id: i64, desde: &str, letras: &str) -> Vec<FilaOcurrencia> {
    let inicio = f(desde);
    letras
        .chars()
        .zip(0u64..)
        .filter_map(|(letra, i)| {
            let dia = inicio + Days::new(i);
            let siguiente = dia + Days::new(1);
            match letra {
                'a' => Some(completada(
                    serie_id,
                    &dia.to_string(),
                    &format!("{dia}T18:00:00Z"),
                )),
                't' => Some(completada(
                    serie_id,
                    &dia.to_string(),
                    &format!("{siguiente}T18:00:00Z"),
                )),
                'o' => Some(ocurrencia(serie_id, &dia.to_string(), "omitida")),
                _ => None,
            }
        })
        .collect()
}

/// Única del 4 de noviembre, omitida: su responsable no tiene porcentaje.
fn sin_datos(id: i64, responsable_id: i64, nombre: &str) -> (FilaSerie, FilaOcurrencia) {
    (
        FilaSerie {
            regla_tipo: "unica".to_string(),
            regla_intervalo: None,
            fecha_inicio: "2026-11-04".to_string(),
            ..de(id, responsable_id, nombre)
        },
        ocurrencia(id, "2026-11-04", "omitida"),
    )
}

#[test]
fn semanal_personas_de_peor_a_mejor_y_sin_datos_al_final() {
    let (zoe, omitida_zoe) = sin_datos(5, 8, "Zoe");
    let (dani, omitida_dani) = sin_datos(6, 10, "Dani");
    let series = [
        de(1, 7, "Ana"),
        de(2, 9, "Beto"),
        de(3, 5, "Carla"),
        de(4, 6, "Álvaro"),
        zoe,
        dani,
    ];
    let mut ocurrencias = dias(1, "2026-11-02", "aaa----");
    ocurrencias.extend(dias(2, "2026-11-02", "aaaaaaa"));
    ocurrencias.push(omitida_zoe);
    ocurrencias.push(omitida_dani);
    let s = semanal(&series, &ocurrencias);
    let personas: Vec<_> = s
        .personas
        .iter()
        .map(|p| (p.nombre.as_str(), p.porcentaje))
        .collect();
    // Empate de Álvaro y Carla en 0 %: por nombre normalizado ("alvaro" antes que "carla").
    assert_eq!(
        personas,
        vec![
            ("Álvaro", Some(0.0)),
            ("Carla", Some(0.0)),
            ("Ana", Some(3.0 / 7.0)),
            ("Beto", Some(1.0)),
            ("Dani", None),
            ("Zoe", None),
        ]
    );
}

#[test]
fn semanal_compara_con_la_semana_anterior() {
    // Desde el 1 de octubre: tiene días en las dos semanas.
    let series = [FilaSerie {
        fecha_inicio: "2026-10-01".to_string(),
        ..fila(1)
    }];
    let mut ocurrencias = dias(1, "2026-10-26", "aaaaa--");
    ocurrencias.extend(dias(1, "2026-11-02", "aaa-o--"));
    let c = cargado(&series, &[], &ocurrencias);
    let de_la_semana = estadisticas(
        &c,
        &c,
        &todas_las_personas(c.series),
        &semana(),
        hoy(),
        ZONA,
    );
    let anterior = calcular(&series, &ocurrencias, &periodo("2026-10-26", "2026-11-01"));
    let s = semanal_equipo(4, "Sistemas", &de_la_semana, &anterior, &c, hoy(), ZONA);
    assert_eq!((s.equipo_id, s.equipo_nombre.as_str()), (4, "Sistemas"));
    assert_eq!((s.desde, s.hasta), (f("2026-11-02"), f("2026-11-08")));
    assert_eq!(s.porcentaje, Some(3.0 / 6.0));
    assert_eq!(s.porcentaje_anterior, Some(5.0 / 7.0));
    assert_eq!(s.porcentaje, de_la_semana.total.porcentaje);
    assert_eq!(s.porcentaje_anterior, anterior.total.porcentaje);
}

/// Series de la prueba de atención (semana del 2 al 8).
fn para_atencion() -> (Vec<FilaSerie>, Vec<FilaOcurrencia>) {
    let series = vec![
        de(1, 7, "Ana"),
        de(2, 9, "Beto"),
        de(3, 7, "Ana"),
        de(4, 9, "Beto"),
        de(5, 7, "Ana"),
        de(6, 9, "Beto"),
        de(7, 7, "Ana"),
        con_titulo(de(8, 9, "Beto"), "Bitácora"),
        de(9, 7, "Ana"),
        de(10, 9, "Beto"),
        con_titulo(de(11, 7, "Ana"), "Archivo"),
        con_titulo(de(12, 9, "Beto"), "Correo"),
        con_titulo(de(13, 7, "Ana"), "Depósito"),
    ];
    let semana_de = [
        (1, "aoo-aaa"), // 2 omitidas y 1 sin resolver: solo la sin resolver.
        (2, "-------"),
        (3, "aaaaaa-"),
        (4, "aoooaaa"),
        (5, "aaoaaaa"),
        (6, "ooaaaaa"),
        (7, "ttaaaaa"),
        (8, "taaaaaa"),
        (9, "ttttaaa"),
        (10, "aaaaaaa"), // Todo a tiempo: no aparece.
        (11, "taaaaaa"),
        (12, "taaaaaa"),
        (13, "taaaaaa"),
    ];
    let ocurrencias = semana_de
        .iter()
        .flat_map(|(id, letras)| dias(*id, "2026-11-02", letras))
        .collect();
    (series, ocurrencias)
}

#[test]
fn atencion_por_serie_con_prioridad_y_tope_de_10() {
    let (series, ocurrencias) = para_atencion();
    let s = semanal(&series, &ocurrencias);
    let lineas: Vec<_> = s.atencion.iter().map(|l| (l.serie_id, l.motivo)).collect();
    assert_eq!(ATENCION_MAXIMA, 10);
    assert_eq!(
        lineas,
        vec![
            (2, MotivoAtencion::SinResolverDesde(f("2026-11-02"))),
            (1, MotivoAtencion::SinResolverDesde(f("2026-11-05"))),
            (3, MotivoAtencion::SinResolverDesde(f("2026-11-08"))),
            (4, MotivoAtencion::Omitida(3)),
            (6, MotivoAtencion::Omitida(2)),
            (5, MotivoAtencion::Omitida(1)),
            (9, MotivoAtencion::Tarde(4)),
            (7, MotivoAtencion::Tarde(2)),
            // Empate en 1 tarde: por título; "Correo" y "Depósito" quedan fuera del tope.
            (11, MotivoAtencion::Tarde(1)),
            (8, MotivoAtencion::Tarde(1)),
        ]
    );
    assert_eq!(
        (
            s.atencion[1].titulo.as_str(),
            s.atencion[1].responsable.as_str()
        ),
        ("Serie 1", "Ana")
    );
    assert_eq!(s.atencion[0].responsable, "Beto");
    assert_eq!(s.atencion[9].titulo, "Bitácora");
}

#[test]
fn atencion_desempata_por_titulo_normalizado() {
    // Los ids van al revés del título y "Álamo"/"alfa" quedarían detrás sin normalizar
    // ('Á' y 'a' van después de 'Z' y 'B' en bytes).
    let series = [
        con_titulo(de(1, 7, "Ana"), "Zeta"),
        con_titulo(de(2, 9, "Beto"), "Álamo"),
        con_titulo(de(3, 7, "Ana"), "Bravo"),
        con_titulo(de(4, 9, "Beto"), "alfa"),
    ];
    let mut ocurrencias = dias(1, "2026-11-02", "-------");
    ocurrencias.extend(dias(2, "2026-11-02", "-------"));
    ocurrencias.extend(dias(3, "2026-11-02", "aoaaaaa"));
    ocurrencias.extend(dias(4, "2026-11-02", "aaaaaao"));
    let s = semanal(&series, &ocurrencias);
    let lineas: Vec<_> = s
        .atencion
        .iter()
        .map(|l| (l.titulo.as_str(), l.motivo))
        .collect();
    assert_eq!(
        lineas,
        vec![
            ("Álamo", MotivoAtencion::SinResolverDesde(f("2026-11-02"))),
            ("Zeta", MotivoAtencion::SinResolverDesde(f("2026-11-02"))),
            ("alfa", MotivoAtencion::Omitida(1)),
            ("Bravo", MotivoAtencion::Omitida(1)),
        ]
    );
}

#[test]
fn semanal_cuadra_con_estadisticas() {
    let (series, ocurrencias) = para_atencion();
    let c = cargado(&series, &[], &ocurrencias);
    let de_la_semana = estadisticas(
        &c,
        &c,
        &todas_las_personas(c.series),
        &semana(),
        hoy(),
        ZONA,
    );
    let s = semanal(&series, &ocurrencias);
    // `LineaPersona` no lleva el id de la persona: se busca por nombre, así que la prueba
    // exige que los nombres de sus datos sean únicos.
    let mut nombres: Vec<_> = de_la_semana.por_persona.iter().map(|g| &g.nombre).collect();
    nombres.sort();
    nombres.dedup();
    assert_eq!(nombres.len(), de_la_semana.por_persona.len());
    assert_eq!(s.personas.len(), de_la_semana.por_persona.len());
    for grupo in &de_la_semana.por_persona {
        let persona = s
            .personas
            .iter()
            .find(|p| p.nombre == grupo.nombre)
            .expect("cada persona de las estadísticas está en el semanal");
        assert_eq!(persona.sin_resolver, grupo.resumen.sin_resolver);
        assert_eq!(persona.porcentaje, grupo.resumen.porcentaje);
    }
    // Ana: 1 de la serie 1 y 1 de la 3; Beto: las 7 de la serie 2.
    let sin_resolver: Vec<_> = s
        .personas
        .iter()
        .map(|p| (p.nombre.as_str(), p.sin_resolver))
        .collect();
    assert!(sin_resolver.contains(&("Ana", 2)));
    assert!(sin_resolver.contains(&("Beto", 7)));
}

#[test]
fn repeticion_en_palabras() {
    let lunes = DiasSemana::de(&[Weekday::Mon]);
    let casos = [
        (Regla::Unica, "Una vez"),
        (Regla::Diaria { intervalo: 1 }, "Diaria"),
        (Regla::Diaria { intervalo: 3 }, "Diaria"),
        (
            Regla::Semanal {
                intervalo: 2,
                dias: lunes,
            },
            "Semanal",
        ),
        (
            Regla::MensualDia {
                intervalo: 1,
                dia: 15,
            },
            "Mensual",
        ),
        (
            Regla::MensualPosicion {
                intervalo: 1,
                posicion: Posicion::Ultimo,
                dias: lunes,
            },
            "Mensual",
        ),
        (Regla::Anual { mes: 3, dia: 21 }, "Anual"),
    ];
    for (regla, palabra) in casos {
        assert_eq!(repeticion(&regla), palabra, "{regla:?}");
    }
}

#[test]
fn semanal_sin_nada_que_contar() {
    // Sin series en la semana: sin porcentaje y sin "Necesitan atención".
    let vacio = semanal(&[], &[]);
    assert_eq!(vacio.porcentaje, None);
    assert!(vacio.sin_nada_que_contar());
    // Con una serie de la semana ya hay algo que contar.
    let con_serie = semanal(&[de(1, 7, "Ana")], &dias(1, "2026-11-02", "aaaaaaa"));
    assert!(con_serie.porcentaje.is_some());
    assert!(!con_serie.sin_nada_que_contar());
    // Solo con "Necesitan atención" también cuenta.
    let solo_atencion = SemanalEquipo {
        atencion: vec![LineaAtencion {
            serie_id: 1,
            titulo: "Ronda".to_string(),
            responsable: "Ana".to_string(),
            motivo: MotivoAtencion::Omitida(1),
        }],
        ..vacio
    };
    assert!(!solo_atencion.sin_nada_que_contar());
    // Solo con ausencias, también.
    let solo_ausencias = SemanalEquipo {
        ausencias: vec![AusenciaSemana {
            nombre: "Laura".to_string(),
            desde: f("2026-11-05"),
            hasta: f("2026-11-16"),
        }],
        ..semanal(&[], &[])
    };
    assert!(!solo_ausencias.sin_nada_que_contar());
}

#[test]
fn ausencias_de_la_semana_solo_las_que_la_tocan() {
    let ausencias = [
        ("Laura".to_string(), f("2026-11-05"), f("2026-11-16")),
        ("Beto".to_string(), f("2026-10-20"), f("2026-11-02")),
        ("Ana".to_string(), f("2026-11-02"), f("2026-11-03")),
        // Termina antes del lunes o empieza después del domingo: fuera.
        ("Zoe".to_string(), f("2026-10-20"), f("2026-11-01")),
        ("Ciro".to_string(), f("2026-11-09"), f("2026-11-10")),
    ];
    let lista = ausencias_de_la_semana(&ausencias, f("2026-11-02"), f("2026-11-08"));
    let nombres: Vec<(&str, NaiveDate, NaiveDate)> = lista
        .iter()
        .map(|a| (a.nombre.as_str(), a.desde, a.hasta))
        .collect();
    assert_eq!(
        nombres,
        vec![
            ("Beto", f("2026-10-20"), f("2026-11-02")),
            ("Ana", f("2026-11-02"), f("2026-11-03")),
            ("Laura", f("2026-11-05"), f("2026-11-16")),
        ]
    );
}

#[test]
fn las_ausencias_del_semanal_son_de_la_semana_que_empieza() {
    // El lunes 9 se revisa del 2 al 8; las ausencias son las del lunes 9 al domingo 15.
    assert_eq!(
        semana_de_las_ausencias(f("2026-11-08")),
        (f("2026-11-09"), f("2026-11-15"))
    );
    // Cruza de año.
    assert_eq!(
        semana_de_las_ausencias(f("2026-12-27")),
        (f("2026-12-28"), f("2027-01-03"))
    );
}

// ---- Ausencias y suplentes ----

#[test]
fn resumen_de_la_suplente_incluye_lo_cubierto_y_dice_a_quien_cubre() {
    // Ana (7) cubre la 20 de Laura del 9 al 12; hoy es 10: la del 9 está atrasada y la de hoy,
    // pendiente. Ana trae también su propia diaria (2).
    let series = [
        FilaSerie {
            arrastrar: 1,
            ..de_laura(20)
        },
        fila(2),
    ];
    let ausencias = [ausencia_de_laura("2026-11-09", "2026-11-12")];
    let tramos = [cubre_ana(20, "2026-11-09", "2026-11-12")];
    let de_ana = con_ausencias(&series, &[], &ausencias, &tramos, Alcance::Persona(7));
    let resumen = resumen_dia(&armar_hoy(&de_ana, &ana(), hoy(), ZONA)).expect("hay pendientes");
    let hoy_lineas: Vec<(i64, Option<&str>)> = resumen
        .hoy
        .iter()
        .map(|l| (l.serie_id, l.cubre_a.as_deref()))
        .collect();
    assert_eq!(hoy_lineas, vec![(2, None), (20, Some("Laura"))]);
    let atraso = resumen
        .hoy
        .iter()
        .find(|l| l.serie_id == 20)
        .unwrap()
        .atraso;
    assert_eq!(atraso, Some((f("2026-11-09"), 1)));
    // La vista de Laura dice que está ausente (con eso el revisor no le manda el resumen) y no
    // trae lo que cubre Ana.
    let de_laura_carga = con_ausencias(&series[..1], &[], &ausencias, &tramos, Alcance::Persona(8));
    let vista_laura = armar_hoy(&de_laura_carga, &laura(), hoy(), ZONA);
    assert_eq!(vista_laura.ausente_hasta, Some(f("2026-11-12")));
    let resumen_laura = resumen_dia(&vista_laura).expect("trae lo de antes de la ausencia");
    assert!(resumen_laura.hoy.is_empty());
    assert!(resumen_laura.atrasadas.iter().all(|l| l.cubre_a.is_none()));
}

#[test]
fn atencion_de_lo_cubierto_va_a_nombre_de_la_suplente() {
    // Semana del 2 al 8; Laura se ausenta del 5 al 8 y Ana cubre la 20. Laura dejó sin resolver
    // el 3 y Ana, el 6: dos líneas de la misma serie, cada una a su nombre.
    let series = [de_laura(20)];
    let mut ocurrencias = dias(20, "2026-11-02", "a-a");
    ocurrencias.extend(dias(20, "2026-11-05", "a-aa"));
    let ausencias = [ausencia_de_laura("2026-11-05", "2026-11-08")];
    let tramos = [cubre_ana(20, "2026-11-05", "2026-11-08")];
    let c = con_ausencias(
        &series,
        &ocurrencias,
        &ausencias,
        &tramos,
        Alcance::Equipo(4),
    );
    let personas = vec![persona(8, "Laura"), persona(7, "Ana")];
    let de_la_semana = estadisticas(&c, &c, &personas, &semana(), hoy(), ZONA);
    let anterior = calcular(&[], &[], &periodo("2026-10-26", "2026-11-01"));
    let s = semanal_equipo(4, "Sistemas", &de_la_semana, &anterior, &c, hoy(), ZONA);
    let lineas: Vec<(&str, MotivoAtencion)> = s
        .atencion
        .iter()
        .map(|l| (l.responsable.as_str(), l.motivo))
        .collect();
    assert_eq!(
        lineas,
        vec![
            ("Laura", MotivoAtencion::SinResolverDesde(f("2026-11-03"))),
            (
                "Ana cubre a Laura",
                MotivoAtencion::SinResolverDesde(f("2026-11-06"))
            ),
        ]
    );
}

// ---- Plazo en días ----

/// Única que empieza en `inicio` y da `plazo` días para terminarla.
fn unica_con_plazo(id: i64, inicio: &str, plazo: i64) -> FilaSerie {
    FilaSerie {
        regla_tipo: "unica".to_string(),
        regla_intervalo: None,
        fecha_inicio: inicio.to_string(),
        plazo_dias: plazo,
        ..fila(id)
    }
}

#[test]
fn resumen_lista_la_de_plazo_con_su_vence() {
    // Única de hoy (10 nov) con 2 días: vence mañana; la de plazo 1 no lleva vence.
    let series = [
        unica_con_plazo(1, "2026-11-10", 2),
        unica_con_plazo(2, "2026-11-10", 1),
    ];
    let hoy_vista = vista(&series, &[]);
    let resumen = resumen_dia(&hoy_vista).expect("hay pendientes");
    let vence: Vec<_> = resumen.hoy.iter().map(|l| (l.serie_id, l.vence)).collect();
    assert_eq!(vence, vec![(1, Some(f("2026-11-11"))), (2, None)]);
}

#[test]
fn resumen_el_ultimo_dia_del_plazo_no_agrega_vence() {
    // Única del 9 con 2 días: hoy (10) es el último día y no hay dato extra.
    let hoy_vista = vista(&[unica_con_plazo(1, "2026-11-09", 2)], &[]);
    let resumen = resumen_dia(&hoy_vista).expect("hay pendientes");
    assert!(resumen.atrasadas.is_empty());
    assert_eq!(resumen.hoy.len(), 1);
    assert_eq!(resumen.hoy[0].vence, None);
}

#[test]
fn linea_atrasada_usa_vence_sin_racha() {
    // Única del 5 con 2 días que arrastra (sin racha): venció el 6, y esa es la fecha de la línea.
    let serie = FilaSerie {
        arrastrar: 1,
        ..unica_con_plazo(1, "2026-11-05", 2)
    };
    let hoy_vista = vista(&[serie], &[]);
    let resumen = resumen_dia(&hoy_vista).expect("hay atrasadas");
    assert_eq!(
        resumen.atrasadas,
        vec![LineaAtrasada {
            serie_id: 1,
            titulo: "Serie 1".to_string(),
            fecha: f("2026-11-06"),
            cubre_a: None,
        }]
    );
}

#[test]
fn atencion_no_cuenta_la_que_no_ha_vencido() {
    // Semana del 2 al 8, hoy 10 nov. La 1 (única del 8, 2 días) venció el 9: sin resolver
    // desde el 9, no desde el 8. La 2 (única del 8, 5 días) vence el 12: sigue en su plazo.
    let series = [de_unica(1, "2026-11-08", 2), de_unica(2, "2026-11-08", 5)];
    let s = semanal(&series, &[]);
    assert_eq!(
        s.atencion,
        vec![LineaAtencion {
            serie_id: 1,
            titulo: "Serie 1".to_string(),
            responsable: "Ana".to_string(),
            motivo: MotivoAtencion::SinResolverDesde(f("2026-11-09")),
        }]
    );
}

/// `unica_con_plazo` a cargo de Ana, del equipo 4.
fn de_unica(id: i64, inicio: &str, plazo: i64) -> FilaSerie {
    FilaSerie {
        a_cargo: a_cargo_de_una(7, "Ana", Some(4)),
        ..unica_con_plazo(id, inicio, plazo)
    }
}

/// Una persona sin periodos en ningún equipo.
fn persona(id: i64, nombre: &str) -> PersonaPeriodos {
    PersonaPeriodos {
        id,
        nombre: nombre.to_string(),
        periodos_por_equipo: Default::default(),
    }
}
