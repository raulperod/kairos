//! Pruebas de las vistas cuando una fecha toca en otro día que el de la regla.
//!
//! El 15 de mayo de 2027 es sábado: una mensual del 15 con `siguiente` toca el lunes 17. El 1 de
//! mayo (sábado) es festivo: la del 1 toca el lunes 3.

use super::a_cargo::ACargo;
use super::alcance::Alcance;
use super::calendario::armar_calendario;
use super::cuerpo_ocurrencia::{Accion, PedidoOcurrencia};
use super::decision::decidir;
use super::detalle::{CargaDetalle, Detalle, FilaHistorial, Lector, armar_detalle};
use super::edicion::{pedido_corte, planear_corte};
use super::estadisticas::{PersonaPeriodos, estadisticas};
use super::filas::{FilaOcurrencia, FilaPausa, FilaSerie, llenar_resueltas, toca_de};
use super::filtros::{FiltroCategoria, Filtros};
use super::pertenencia::{Periodo, recortar};
use super::pruebas_vista::{
    ZONA, ana, ausencia_de_laura, cargado, completada, con_ausencias, cubre_ana, de_laura, f, fila,
    laura, ocurrencia,
};
use super::seguimiento::filtros_del_encabezado;
use super::vista::{Cargado, Item, SituacionItem, armar_hoy, item_de};
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::ausencias::resumen;
use crate::error::ErrorApi;
use crate::permisos::Actor;
use crate::recurrencia::{Festivo, Festivos};
use chrono::NaiveDate;
use serde_json::json;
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

/// Las series como salen de la carga: con lo que ya se resolvió en `filas`.
fn con_resueltas(
    series: &[FilaSerie],
    filas: &[FilaOcurrencia],
    festivos: &Festivos,
) -> Vec<FilaSerie> {
    let mut series = series.to_vec();
    llenar_resueltas(&mut series, filas, festivos);
    series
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
    let series = con_resueltas(&series, &filas, &festivos());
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
    detalle_en(15, filas, ausencias, tramos, actor, QUINCE, LUNES)
}

/// El de una mensual del día `dia`, en `fecha` y visto en `hoy`.
fn detalle_en(
    dia: i64,
    filas: &[FilaOcurrencia],
    ausencias: &[Ausencia],
    tramos: &[Tramo],
    actor: &Actor,
    fecha: &str,
    hoy: &str,
) -> Detalle {
    let serie = mensual(dia, de_laura(1));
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
    armar_detalle(&carga, actor, Lector::Persona, Some(f(fecha)), f(hoy), ZONA).unwrap()
}

#[test]
fn proximas_dicen_su_fecha_original() {
    let ausencias = [ausencia_de_laura(LUNES, "2027-05-21")];
    let tramos = [cubre_ana(1, LUNES, "2027-05-21")];
    let hoy = "2027-05-10";
    let d = detalle_en(15, &[], &ausencias, &tramos, &ana(), QUINCE, hoy);
    let valor = serde_json::to_value(&d).unwrap();
    // El 15 de agosto de 2027 es domingo.
    let proximas = json!([
        LUNES,
        "2027-06-15",
        "2027-07-15",
        "2027-08-16",
        "2027-09-15"
    ]);
    assert_eq!(valor["proximas"], proximas);
    assert_eq!(
        valor["proximas_detalle"],
        json!([
            { "fecha": LUNES, "original": QUINCE, "movida_por": "sábado" },
            { "fecha": "2027-06-15", "original": "2027-06-15", "movida_por": null },
            { "fecha": "2027-07-15", "original": "2027-07-15", "movida_por": null },
            { "fecha": "2027-08-16", "original": "2027-08-15", "movida_por": "domingo" },
            { "fecha": "2027-09-15", "original": "2027-09-15", "movida_por": null },
        ])
    );
    assert_eq!(
        valor["proximas_cubiertas"],
        json!([{
            "fecha": LUNES, "original": QUINCE, "movida_por": "sábado", "cubre_a": "Laura",
            "cubierta_por_nombre": "Ana", "cubierta_por_mi": true,
        }])
    );
    // Cada original, pedida como `fecha`, da la ocurrencia de ese día.
    for proxima in valor["proximas_detalle"].as_array().unwrap() {
        let original = proxima["original"].as_str().unwrap();
        let d = detalle_en(15, &[], &ausencias, &tramos, &ana(), original, hoy);
        let item = serde_json::to_value(d.ocurrencia.expect(original)).unwrap();
        assert_eq!(item["fecha_efectiva"], proxima["fecha"]);
        assert_eq!(item["movida_por"], proxima["movida_por"]);
    }
    // Por un festivo, su nombre.
    let d = detalle_en(1, &[], &[], &[], &laura(), "2027-05-01", "2027-04-20");
    let valor = serde_json::to_value(&d).unwrap();
    assert_eq!(
        valor["proximas_detalle"][0],
        json!({ "fecha": "2027-05-03", "original": "2027-05-01", "movida_por": "Día del Trabajo" })
    );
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
    let mut series = con_resueltas(&[del_equipo_4(mensual(15, fila(1)))], filas, &festivos());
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

#[test]
fn la_categoria_del_encabezado_es_de_una_serie_que_ve() {
    let con_categoria = |serie| FilaSerie {
        categoria_id: Some(7),
        categoria_nombre: Some("Nómina".to_string()),
        ..serie
    };
    let encabezado = |c: &Cargado, desde: &str, hasta: &str| {
        let filtros = Filtros {
            desde: f(desde),
            hasta: f(hasta),
            texto: None,
            categoria: Some(FiltroCategoria::Una(7)),
            estado: None,
        };
        filtros_del_encabezado(&filtros, None, c, f(LUNES), ZONA).remove(0)
    };
    let (nombre, numero) = ("Categoría: Nómina", "Categoría: n.º 7");

    // Ana cubrió a Laura del 13 al 16 de mayo; la del 15 toca el 17, pospuesta a septiembre.
    let series = [con_categoria(mensual(15, de_laura(1)))];
    let filas = [pospuesta_a("2027-09-20")];
    let ausencias = [ausencia_de_laura("2027-05-13", "2027-05-16")];
    let tramos = [cubre_ana(1, "2027-05-13", "2027-05-16")];
    let de = |alcance| de_laura_con(&series, &filas, &ausencias, &tramos, alcance);
    let ana = de(Alcance::Persona(7));
    assert_eq!(encabezado(&ana, "2027-09-01", "2027-09-30"), numero);
    // En los días que cubrió, sí, aunque no haya filas.
    assert_eq!(encabezado(&ana, "2027-05-16", "2027-05-31"), nombre);
    // Quien la lleva y su equipo ven el nombre, también en un periodo sin filas.
    for alcance in [Alcance::Persona(8), Alcance::Equipo(4)] {
        for (desde, hasta) in [("2027-09-01", "2027-09-30"), ("2027-06-01", "2027-06-02")] {
            assert_eq!(
                encabezado(&de(alcance), desde, hasta),
                nombre,
                "{alcance:?}"
            );
        }
    }
    // Si la pospuesta sí la cubría, la ve en septiembre.
    let ausencias = [ausencia_de_laura("2027-05-13", LUNES)];
    let tramos = [cubre_ana(1, "2027-05-13", LUNES)];
    let ana = de_laura_con(&series, &filas, &ausencias, &tramos, Alcance::Persona(7));
    assert_eq!(encabezado(&ana, "2027-09-01", "2027-09-30"), nombre);

    // Quien salió del equipo el 16 de mayo no ve sus series en junio.
    let mut series = vec![con_categoria(del_equipo_4(mensual(15, fila(1))))];
    let mut pausas = vec![];
    recortar(
        &mut series,
        &mut pausas,
        &mut vec![],
        &mut vec![],
        &mut vec![],
        &HashMap::from([(
            4,
            vec![Periodo {
                desde: f("2027-01-01"),
                hasta: Some(f("2027-05-16")),
            }],
        )]),
        &festivos(),
    );
    let c = Cargado {
        alcance: Some(Alcance::Persona(7)),
        ..cargado(&series, &pausas, &[])
    };
    assert_eq!(encabezado(&c, "2027-06-01", "2027-06-30"), numero);
    assert_eq!(encabezado(&c, "2027-05-16", "2027-06-30"), nombre);
}

const JUEVES: &str = "2027-09-16";
const VIERNES: &str = "2027-09-17";
/// El primer día hábil después de los dos.
const LUNES_20: &str = "2027-09-20";

/// El jueves 16 y el viernes 17 de septiembre de 2027.
fn puente() -> Arc<Festivos> {
    Arc::new(Festivos::de(
        [JUEVES, VIERNES]
            .into_iter()
            .map(|dia| Festivo {
                fecha: f(dia),
                nombre: "Puente".to_string(),
                agregado_el: f("2027-09-14"),
            })
            .collect(),
    ))
}

/// Laura la lleva cada jueves y viernes; si no es hábil, pasa al siguiente.
fn jueves_y_viernes() -> FilaSerie {
    FilaSerie {
        regla_tipo: "semanal".to_string(),
        regla_intervalo: Some(1),
        regla_dias_semana: Some(8 + 16),
        fecha_inicio: "2027-09-01".to_string(),
        si_no_habil: "siguiente".to_string(),
        ..de_laura(1)
    }
}

/// El viernes, hecho por adelantado el martes 14, cuando todavía tocaba en su día.
fn viernes_hecho() -> FilaOcurrencia {
    FilaOcurrencia {
        fecha_tocaba: Some(VIERNES.to_string()),
        ..completada(1, VIERNES, "2027-09-14T18:00:00Z")
    }
}

#[test]
fn la_pendiente_sale_igual_en_todas_partes_si_la_que_ganaba_ya_se_hizo() {
    let festivos = puente();
    let omitida = FilaOcurrencia {
        fecha_tocaba: Some(VIERNES.to_string()),
        ..ocurrencia(1, VIERNES, "omitida")
    };
    let reabierta = ocurrencia(1, VIERNES, "pendiente");
    for (fila_viernes, toca) in [
        (viernes_hecho(), Some(LUNES_20)),
        (omitida, Some(LUNES_20)),
        // Reabierta, vuelve a competir por el lunes y gana.
        (reabierta, None),
    ] {
        let filas = [fila_viernes];
        let caso = &filas[0].estado;
        let series = con_resueltas(&[jueves_y_viernes()], &filas, &festivos);
        let c = Cargado {
            festivos: &festivos,
            ..cargado(&series, &[], &filas)
        };
        let del_jueves = |items: &[Item]| {
            items
                .iter()
                .find(|i| i.fecha_original == f(JUEVES))
                .map(|i| i.fecha_efectiva)
        };
        let toca = toca.map(f);
        // Calendario y Hoy.
        let calendario = armar_calendario(&c, &laura(), f(JUEVES), f(LUNES_20), f(JUEVES), ZONA);
        assert_eq!(del_jueves(&calendario.items), toca, "{caso}");
        let hoy = armar_hoy(&c, &laura(), f(LUNES_20), ZONA);
        assert_eq!(del_jueves(&hoy.del_dia), toca, "{caso}");
        // Resolver.
        let motor = series[0].serie(&[], &festivos).unwrap();
        let completar = PedidoOcurrencia {
            accion: Accion::Completar,
            comentario: super::decision::Campo::Conservar,
            version: 0,
        };
        let vale = decidir(&completar, &motor, f(JUEVES), None, f(LUNES_20)).is_ok();
        assert_eq!(vale, toca.is_some(), "{caso}");
        if let Some(dia) = toca {
            assert_eq!(toca_de(&motor, f(JUEVES), None).unwrap(), dia);
            let item = item_de(&c, &laura(), 1, f(JUEVES), f(LUNES_20), ZONA).unwrap();
            assert_eq!(item.fecha_efectiva, dia);
            assert_eq!(item.movida_por.as_deref(), Some("Puente"));
        }
        // La ausencia del lunes 20: siempre hay una, la del jueves o la del viernes.
        let (actividades, _) = resumen::actividades(
            &ausencia_de_laura(LUNES_20, LUNES_20),
            &series,
            &[],
            &festivos,
            &[],
            &[],
            f(JUEVES),
        );
        assert_eq!(actividades.con_fechas[0].fechas, 1, "{caso}");
        // Y la del viernes 17: solo si se quedó en su día.
        let (actividades, _) = resumen::actividades(
            &ausencia_de_laura(VIERNES, VIERNES),
            &series,
            &[],
            &festivos,
            &[],
            &[],
            f(JUEVES),
        );
        assert_eq!(
            actividades.con_fechas.len(),
            usize::from(toca.is_some()),
            "{caso}"
        );
    }
}

#[test]
fn el_corte_usa_el_dia_en_que_tocaba_lo_resuelto() {
    let festivos = puente();
    let plan = |filas: &[FilaOcurrencia], ultima: &str, cuerpo: serde_json::Value| {
        let serie = &con_resueltas(&[jueves_y_viernes()], filas, &festivos)[0];
        let pedido = pedido_corte(&cuerpo).unwrap();
        planear_corte(serie, &[], &festivos, &pedido, Some(f(ultima)))
    };
    let hora = json!({ "desde": "2027-09-21", "hora": "08:00" });
    let desde_el_lunes = json!({ "desde": LUNES_20, "hora": "08:00" });
    // El viernes se hizo en su día: el jueves, que toca el lunes 20, es de la nueva. No se puede
    // separar del viernes, así que se queda con la anterior, que ya no se bloquea.
    let corte = plan(&[viernes_hecho()], VIERNES, desde_el_lunes.clone()).unwrap();
    assert_eq!(corte.fin_anterior, Some(f(VIERNES)));
    // Con otra regla, la nueva empieza después de esa retenida.
    let diaria = json!({ "desde": LUNES_20, "regla_tipo": "diaria", "regla_intervalo": 1 });
    let corte = plan(&[viernes_hecho()], VIERNES, diaria).unwrap();
    assert_eq!(corte.serie.fecha_inicio, f("2027-09-21"));
    assert!(corte.serie.resueltas.eq(&Arc::default()));
    // Hecho el lunes, cuando ya tocaba ese día: el corte del lunes le quitaría algo a la serie.
    let el_lunes = FilaOcurrencia {
        fecha_tocaba: Some(LUNES_20.to_string()),
        ..completada(1, VIERNES, "2027-09-20T18:00:00Z")
    };
    let error = plan(std::slice::from_ref(&el_lunes), VIERNES, desde_el_lunes).unwrap_err();
    let ErrorApi::Validacion { mensaje, .. } = error else {
        panic!("{error:?}");
    };
    assert!(mensaje.ends_with("es el 2027-09-21"), "{mensaje}");
    assert!(plan(&[el_lunes], VIERNES, hora).is_ok());
}

#[test]
fn llenar_resueltas_guarda_solo_las_que_importan() {
    let movida = FilaOcurrencia {
        fecha_tocaba: Some(LUNES_20.to_string()),
        ..completada(1, VIERNES, "2027-09-20T18:00:00Z")
    };
    let ilegible = FilaOcurrencia {
        fecha_tocaba: Some("lunes".to_string()),
        ..completada(1, JUEVES, "2027-09-16T18:00:00Z")
    };
    let dias = |serie: FilaSerie, filas: &[FilaOcurrencia], festivos: &Festivos| {
        con_resueltas(&[serie], filas, festivos)[0]
            .resueltas
            .clone()
    };
    let nada = Arc::<crate::recurrencia::Resueltas>::default();
    let una = |original, dia| Arc::new(crate::recurrencia::Resueltas::de([(f(original), f(dia))]));
    let sin = Festivos::default();
    // Sin festivos nada se mueve: solo importa la que ya se había movido.
    assert_eq!(dias(jueves_y_viernes(), &[viernes_hecho()], &sin), nada);
    assert_eq!(
        dias(jueves_y_viernes(), &[movida.clone()], &sin),
        una(VIERNES, LUNES_20)
    );
    assert_eq!(
        dias(jueves_y_viernes(), &[viernes_hecho()], &puente()),
        una(VIERNES, VIERNES)
    );
    // Una mensual se mueve en fin de semana aunque no haya festivos; con `igual`, nunca.
    let hecha = [hecha_en_su_dia()];
    assert_eq!(
        dias(mensual(15, fila(1)), &hecha, &sin),
        una(QUINCE, QUINCE)
    );
    assert_eq!(dias(fila(1), &hecha, &puente()), nada);
    // Las de otra serie, las que no están resueltas y las ilegibles no cuentan.
    let ajena = FilaOcurrencia {
        serie_id: 2,
        ..movida
    };
    let pendiente = ocurrencia(1, VIERNES, "pendiente");
    assert_eq!(
        dias(jueves_y_viernes(), &[ajena, pendiente, ilegible], &puente()),
        nada
    );
}
