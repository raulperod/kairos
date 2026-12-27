//! Pruebas de las vistas cuando una fecha toca en otro día que el de la regla.
//!
//! El 15 de mayo de 2027 es sábado: una mensual del 15 con `siguiente` toca el lunes 17. El 1 de
//! mayo (sábado) es festivo: la del 1 toca el lunes 3.

use super::a_cargo::ACargo;
use super::alcance::Alcance;
use super::calendario::armar_calendario;
use super::detalle::{CargaDetalle, Detalle, FilaHistorial, armar_detalle};
use super::estadisticas::{PersonaPeriodos, estadisticas};
use super::filas::{FilaOcurrencia, FilaPausa, FilaSerie};
use super::filtros::Filtros;
use super::pertenencia::{Periodo, recortar};
use super::pruebas_vista::{
    ZONA, ana, ausencia_de_laura, cargado, completada, con_ausencias, cubre_ana, de_laura, f, fila,
    laura, ocurrencia,
};
use super::vista::{Cargado, Item, SituacionItem, armar_hoy, item_de};
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::error::ErrorApi;
use crate::permisos::Actor;
use crate::recurrencia::{Festivo, Festivos};
use chrono::NaiveDate;
use std::collections::HashMap;
use std::sync::Arc;

const QUINCE: &str = "2027-05-15";
const LUNES: &str = "2027-05-17";

/// Solo el 1 de mayo de 2027.
fn festivos() -> Arc<Festivos> {
    Arc::new(Festivos::de(vec![Festivo {
        fecha: f("2027-05-01"),
        nombre: "Día del Trabajo".to_string(),
        agregado_el: f("2026-12-01"),
    }]))
}

/// `serie` como mensual del día `dia`, que pasa al día hábil siguiente.
fn mensual(dia: i64, serie: FilaSerie) -> FilaSerie {
    FilaSerie {
        regla_tipo: "mensual_dia".to_string(),
        regla_dia_mes: Some(dia),
        fecha_inicio: "2027-05-01".to_string(),
        si_no_habil: "siguiente".to_string(),
        ..serie
    }
}

fn del_equipo_4(serie: FilaSerie) -> FilaSerie {
    FilaSerie {
        para_equipo: 1,
        equipo_id: Some(4),
        equipo_nombre: Some("Soporte".to_string()),
        a_cargo: Some(ACargo::Equipo {
            id: 4,
            nombre: "Soporte".to_string(),
        }),
        ..serie
    }
}

fn pospuesta_a(fecha: &str) -> FilaOcurrencia {
    FilaOcurrencia {
        fecha_nueva: Some(fecha.to_string()),
        ..ocurrencia(1, QUINCE, "pospuesta")
    }
}

/// Hecha el 14, antes de moverse: tocaba en su original.
fn hecha_en_su_dia() -> FilaOcurrencia {
    completada(1, QUINCE, "2027-05-14T18:00:00Z")
}

fn hecha_el_lunes() -> FilaOcurrencia {
    FilaOcurrencia {
        fecha_tocaba: Some(LUNES.to_string()),
        ..completada(1, QUINCE, "2027-05-17T18:00:00Z")
    }
}

/// El calendario de [`desde`, `hasta`] visto por `actor` el lunes 17 de mayo.
fn calendario(cargado: &Cargado, actor: &Actor, desde: &str, hasta: &str) -> Vec<Item> {
    let c = armar_calendario(cargado, actor, f(desde), f(hasta), f(LUNES), ZONA);
    assert!(c.descartadas.is_empty(), "{:?}", c.descartadas);
    c.items
}

/// (original, efectiva, movida_por) de cada item.
fn movidas(items: &[Item]) -> Vec<(NaiveDate, NaiveDate, Option<&str>)> {
    items
        .iter()
        .map(|i| (i.fecha_original, i.fecha_efectiva, i.movida_por.as_deref()))
        .collect()
}

#[test]
fn item_movido_dice_por_que() {
    let festivos = festivos();
    let con = |dia, filas: &[FilaOcurrencia]| {
        let series = [mensual(dia, fila(1))];
        let c = Cargado {
            festivos: &festivos,
            ..cargado(&series, &[], filas)
        };
        let items = calendario(&c, &ana(), "2027-05-01", "2027-05-31");
        assert_eq!(items.len(), 1);
        // El PUT responde lo mismo que el calendario.
        let suelto = item_de(&c, &ana(), 1, items[0].fecha_original, f(LUNES), ZONA).unwrap();
        assert_eq!(suelto, items[0]);
        (suelto.fecha_efectiva, suelto.movida_por)
    };
    assert_eq!(con(15, &[]), (f(LUNES), Some("sábado".to_string())));
    assert_eq!(
        con(1, &[]),
        (f("2027-05-03"), Some("Día del Trabajo".to_string()))
    );
    assert_eq!(con(14, &[]), (f("2027-05-14"), None));
    // Pospuesta a mano, aunque luego se complete: no la movió el calendario.
    assert_eq!(
        con(15, &[pospuesta_a("2027-05-20")]),
        (f("2027-05-20"), None)
    );
    let hecha_pospuesta = FilaOcurrencia {
        fecha_nueva: Some("2027-05-20".to_string()),
        ..hecha_el_lunes()
    };
    assert_eq!(con(15, &[hecha_pospuesta]), (f("2027-05-20"), None));
    // Una resuelta se queda donde tocaba; sin el dato, en su original.
    assert_eq!(
        con(15, &[hecha_el_lunes()]),
        (f(LUNES), Some("sábado".to_string()))
    );
    assert_eq!(con(15, &[hecha_en_su_dia()]), (f(QUINCE), None));
}

#[test]
fn una_fila_que_la_serie_ya_no_genera_se_calcula_en_el_dia_que_toca() {
    // El lunes está en pausa; la fila (con una nota) sigue teniendo su `Item`.
    let series = [mensual(15, fila(1))];
    let pausas = [FilaPausa {
        id: 1,
        serie_id: 1,
        desde: LUNES.to_string(),
        hasta: Some(LUNES.to_string()),
    }];
    let filas = [ocurrencia(1, QUINCE, "pendiente")];
    let c = cargado(&series, &pausas, &filas);
    let item = item_de(&c, &ana(), 1, f(QUINCE), f("2027-05-10"), ZONA).unwrap();
    assert_eq!(
        movidas(&[item]),
        vec![(f(QUINCE), f(LUNES), Some("sábado"))]
    );
}

#[test]
fn si_no_habil_o_fecha_tocaba_ilegibles_son_internos() {
    let mala = FilaSerie {
        si_no_habil: "nunca".to_string(),
        ..fila(1)
    };
    assert!(matches!(
        mala.serie(&[], &Arc::default()),
        Err(ErrorApi::Interno(_))
    ));
    let sin_fecha = FilaOcurrencia {
        fecha_tocaba: Some("lunes".to_string()),
        ..hecha_el_lunes()
    };
    assert!(matches!(
        sin_fecha.registro(ZONA),
        Err(ErrorApi::Interno(_))
    ));
}

/// Lo de Laura (serie 1, del 15) para `alcance`, con estas ausencias y tramos.
fn de_laura_con<'a>(
    series: &'a [FilaSerie],
    filas: &'a [FilaOcurrencia],
    ausencias: &'a [Ausencia],
    tramos: &'a [Tramo],
    alcance: Alcance,
) -> Cargado<'a> {
    con_ausencias(series, filas, ausencias, tramos, alcance)
}

#[test]
fn cobertura_por_la_que_toca() {
    let series = [mensual(15, de_laura(1))];
    let ausencias = [ausencia_de_laura(LUNES, "2027-05-21")];
    let tramos = [cubre_ana(1, LUNES, "2027-05-21")];
    // Sin fila, con una nota, hecha el lunes y pospuesta: siempre es de la suplente.
    for filas in [
        vec![],
        vec![ocurrencia(1, QUINCE, "pendiente")],
        vec![hecha_el_lunes()],
        vec![pospuesta_a("2027-05-28")],
    ] {
        let de = |alcance| de_laura_con(&series, &filas, &ausencias, &tramos, alcance);
        let suyas = calendario(&de(Alcance::Persona(7)), &ana(), "2027-05-01", "2027-05-31");
        assert_eq!(suyas.len(), 1, "{filas:?}");
        assert_eq!(suyas[0].cubre_a.as_deref(), Some("Laura"));
        assert!(suyas[0].cubierta_por_mi);
        assert!(suyas[0].puede_resolver);
        let de_titular = calendario(
            &de(Alcance::Persona(8)),
            &laura(),
            "2027-05-01",
            "2027-05-31",
        );
        assert!(de_titular.is_empty(), "{filas:?}");
        // Al resolver.
        let todo = Cargado {
            alcance: None,
            ..de(Alcance::Persona(7))
        };
        for (actor, puede) in [(ana(), true), (laura(), false)] {
            let item = item_de(&todo, &actor, 1, f(QUINCE), f(LUNES), ZONA).unwrap();
            assert_eq!(item.puede_resolver, puede, "{filas:?} {actor:?}");
            assert_eq!(item.cubierta_por_nombre.as_deref(), Some("Ana"));
        }
    }
    // Sin suplente, en esos días no sale a nadie.
    for alcance in [Alcance::Persona(7), Alcance::Persona(8), Alcance::Equipo(4)] {
        let c = de_laura_con(&series, &[], &ausencias, &[], alcance);
        assert!(calendario(&c, &laura(), "2027-05-01", "2027-05-31").is_empty());
    }
}

#[test]
fn la_ausencia_del_dia_original_no_cuenta_si_toca_otro_dia() {
    let series = [mensual(15, de_laura(1))];
    let ausencias = [ausencia_de_laura("2027-05-13", "2027-05-16")];
    let tramos = [cubre_ana(1, "2027-05-13", "2027-05-16")];
    let de = |alcance| de_laura_con(&series, &[], &ausencias, &tramos, alcance);
    assert!(calendario(&de(Alcance::Persona(7)), &ana(), "2027-05-01", "2027-05-31").is_empty());
    let suyas = calendario(
        &de(Alcance::Persona(8)),
        &laura(),
        "2027-05-01",
        "2027-05-31",
    );
    assert_eq!(movidas(&suyas), vec![(f(QUINCE), f(LUNES), Some("sábado"))]);
    assert_eq!(suyas[0].cubre_a, None);
    assert!(suyas[0].puede_resolver);
}

#[test]
fn lo_resuelto_por_la_titular_no_revive_a_la_suplente() {
    // Laura la hizo cuando tocaba el 15; ahora tocaría el 17, que cubre Ana.
    let series = [FilaSerie {
        arrastrar: 1,
        ..mensual(15, de_laura(1))
    }];
    let filas = [hecha_en_su_dia()];
    let ausencias = [ausencia_de_laura(LUNES, "2027-05-21")];
    let tramos = [cubre_ana(1, LUNES, "2027-05-21")];
    let de = |alcance| de_laura_con(&series, &filas, &ausencias, &tramos, alcance);
    let mayo = |alcance, actor: &Actor| calendario(&de(alcance), actor, "2027-05-01", "2027-05-31");
    assert!(mayo(Alcance::Persona(7), &ana()).is_empty());
    let hoy = armar_hoy(&de(Alcance::Persona(7)), &ana(), f(LUNES), ZONA);
    assert!(hoy.del_dia.is_empty() && hoy.atrasadas.is_empty());
    for alcance in [Alcance::Persona(8), Alcance::Equipo(4)] {
        let items = mayo(alcance, &laura());
        assert_eq!(movidas(&items), vec![(f(QUINCE), f(QUINCE), None)]);
        assert_eq!(items[0].situacion, SituacionItem::Completada);
    }
}

/// El detalle de la serie 1 de Laura en el 15 de mayo, con `filas` como historial.
fn detalle(
    filas: &[FilaOcurrencia],
    ausencias: &[Ausencia],
    tramos: &[Tramo],
    actor: &Actor,
) -> Detalle {
    let serie = mensual(15, de_laura(1));
    let historial: Vec<FilaHistorial> = filas
        .iter()
        .map(|o| FilaHistorial {
            serie_id: o.serie_id,
            fecha_original: o.fecha_original.clone(),
            estado: o.estado.clone(),
            fecha_nueva: o.fecha_nueva.clone(),
            fecha_tocaba: o.fecha_tocaba.clone(),
            motivo: o.motivo.clone(),
            comentario: o.comentario.clone(),
            completada_en: o.completada_en.clone(),
            completada_por_nombre: None,
        })
        .collect();
    let festivos = festivos();
    let carga = CargaDetalle {
        serie: &serie,
        pausas: &[],
        subtareas: &[],
        ocurrencias: filas,
        hechas: &[],
        historial: &historial,
        antecesoras: &[],
        pausas_antecesoras: &[],
        personas_del_equipo: None,
        ausencias,
        tramos,
        suplentes: &[(7, "Ana".to_string())],
        festivos: &festivos,
    };
    armar_detalle(&carga, actor, Some(f(QUINCE)), f(LUNES), ZONA).unwrap()
}

#[test]
fn detalle_e_historial_siguen_la_que_toca() {
    let ausencias = [ausencia_de_laura(LUNES, "2027-05-21")];
    let tramos = [cubre_ana(1, LUNES, "2027-05-21")];
    for (filas, efectiva, movida_por) in [
        (
            vec![ocurrencia(1, QUINCE, "pendiente")],
            LUNES,
            Some("sábado"),
        ),
        (vec![hecha_el_lunes()], LUNES, Some("sábado")),
        (vec![pospuesta_a("2027-05-28")], "2027-05-28", None),
    ] {
        let d = detalle(&filas, &ausencias, &tramos, &ana());
        let item = d.ocurrencia.expect("ocurrencia");
        assert_eq!(item.fecha_efectiva, f(efectiva));
        assert_eq!(item.movida_por.as_deref(), movida_por);
        assert!(item.puede_resolver && item.cubierta_por_mi);
        let entrada = &d.historial[0];
        assert_eq!(entrada.fecha_original, f(QUINCE));
        assert_eq!(entrada.fecha_efectiva, f(efectiva));
        assert_eq!(entrada.movida_por.as_deref(), movida_por);
        assert_eq!(entrada.cubre_a.as_deref(), Some("Laura"));
        assert_eq!(entrada.cubierta_por_nombre.as_deref(), Some("Ana"));
        assert!(entrada.cubierta_por_mi);
        assert_eq!(entrada.situacion, item.situacion);
        assert_eq!(entrada.a_tiempo, item.a_tiempo);
    }
    // Hecha en su día original: ni se movió ni la cubrió nadie.
    let d = detalle(&[hecha_en_su_dia()], &ausencias, &tramos, &laura());
    let entrada = &d.historial[0];
    assert_eq!(entrada.fecha_efectiva, f(QUINCE));
    assert_eq!(entrada.movida_por, None);
    assert_eq!(entrada.cubre_a, None);
    assert_eq!(d.ocurrencia.expect("ocurrencia").cubre_a, None);
}

/// El calendario de mayo de quien estuvo en el equipo 4 en `periodo`, con estas filas.
fn mayo_del_miembro(filas: &[FilaOcurrencia], desde: &str, hasta: Option<&str>) -> Vec<Item> {
    let mut series = vec![del_equipo_4(mensual(15, fila(1)))];
    let (mut pausas, mut hechas) = (vec![], vec![]);
    let mut ocurrencias = filas.to_vec();
    let mut ventana = filas.to_vec();
    let periodo = Periodo {
        desde: f(desde),
        hasta: hasta.map(f),
    };
    recortar(
        &mut series,
        &mut pausas,
        &mut ocurrencias,
        &mut hechas,
        &mut ventana,
        &HashMap::from([(4, vec![periodo])]),
        &festivos(),
    );
    calendario(
        &cargado(&series, &pausas, &ocurrencias),
        &ana(),
        "2027-05-01",
        "2027-05-31",
    )
}

#[test]
fn pertenencia_por_la_que_toca() {
    for filas in [
        vec![],
        vec![ocurrencia(1, QUINCE, "pendiente")],
        vec![hecha_el_lunes()],
        vec![pospuesta_a("2027-05-28")],
    ] {
        // Quien entra el 17 ve la del 15; quien salió el 16, no.
        let nueva = mayo_del_miembro(&filas, LUNES, None);
        assert_eq!(nueva.len(), 1, "{filas:?}");
        assert_eq!(nueva[0].fecha_original, f(QUINCE));
        assert!(mayo_del_miembro(&filas, "2027-01-01", Some("2027-05-16")).is_empty());
    }
    // Hecha en su día original: es de quien estaba el 15, y no revive a quien entra el 17.
    let filas = [hecha_en_su_dia()];
    assert!(mayo_del_miembro(&filas, LUNES, None).is_empty());
    let antigua = mayo_del_miembro(&filas, "2027-01-01", Some("2027-05-16"));
    assert_eq!(movidas(&antigua), vec![(f(QUINCE), f(QUINCE), None)]);
}

#[test]
fn estadisticas_por_persona_siguen_la_que_toca() {
    let series = [del_equipo_4(mensual(15, fila(1)))];
    let persona = |id, desde: &str, hasta: Option<&str>| PersonaPeriodos {
        id,
        nombre: format!("Persona {id}"),
        periodos_por_equipo: HashMap::from([(
            4,
            vec![Periodo {
                desde: f(desde),
                hasta: hasta.map(f),
            }],
        )]),
    };
    let personas = [
        persona(1, LUNES, None),
        persona(2, "2027-01-01", Some("2027-05-16")),
    ];
    let filtros = Filtros {
        desde: f("2027-05-01"),
        hasta: f("2027-05-31"),
        texto: None,
        categoria: None,
        estado: None,
    };
    let c = cargado(&series, &[], &[]);
    let e = estadisticas(&c, &c, &personas, &filtros, f("2027-05-31"), ZONA);
    let ids: Vec<_> = e.por_persona.iter().map(|p| p.id).collect();
    assert_eq!(ids, vec![Some(1)]);
    assert_eq!(e.por_persona[0].resumen.esperadas, 1);
}
