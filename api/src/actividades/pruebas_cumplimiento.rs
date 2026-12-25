//! Pruebas del cumplimiento del equipo para el MCP: periodo, elección del equipo y armado de
//! la respuesta solo con cifras.

use super::cumplimiento::{
    Eleccion, EquipoBreve, ErrorCumplimiento, PeriodoInvalido, armar, elegir_equipo, periodo,
};
use super::estadisticas::{Estadisticas, Grupo, GrupoPersona, Racha, Resumen, Tramo};
use crate::permisos::Rol;
use chrono::NaiveDate;

fn f(texto: &str) -> NaiveDate {
    NaiveDate::parse_from_str(texto, "%Y-%m-%d").unwrap()
}

fn equipo(id: i64, nombre: &str) -> EquipoBreve {
    EquipoBreve {
        id,
        nombre: nombre.to_string(),
    }
}

/// Como los lista `datos::equipos::listar`: por nombre sin distinguir mayúsculas.
fn equipos() -> Vec<EquipoBreve> {
    vec![
        equipo(3, "Almacén"),
        equipo(1, "Equipo Soporte"),
        equipo(2, "Ventas"),
    ]
}

fn invalido(
    mensaje: &'static str,
    campo: &'static str,
) -> Result<(NaiveDate, NaiveDate), PeriodoInvalido> {
    Err(PeriodoInvalido { mensaje, campo })
}

fn elegido(r: Result<Eleccion, ErrorCumplimiento>) -> EquipoBreve {
    match r {
        Ok(Eleccion::Equipo(e)) => e,
        otro => panic!("se esperaba un equipo: {otro:?}"),
    }
}

#[test]
fn periodo_por_omision_es_lunes_a_hoy() {
    // Miércoles.
    assert_eq!(
        periodo(None, None, f("2026-12-23")),
        Ok((f("2026-12-21"), f("2026-12-23")))
    );
    // Lunes: solo hoy.
    assert_eq!(
        periodo(None, None, f("2026-12-21")),
        Ok((f("2026-12-21"), f("2026-12-21")))
    );
    // Domingo: el lunes de esa semana (ISO).
    assert_eq!(
        periodo(None, None, f("2026-12-27")),
        Ok((f("2026-12-21"), f("2026-12-27")))
    );
}

#[test]
fn periodo_con_solo_desde_llega_a_hoy() {
    let hoy = f("2026-12-23");
    assert_eq!(
        periodo(Some(f("2026-12-01")), None, hoy),
        Ok((f("2026-12-01"), hoy))
    );
    // Hoy mismo: un solo día.
    assert_eq!(periodo(Some(hoy), None, hoy), Ok((hoy, hoy)));
}

#[test]
fn periodo_con_solo_desde_futura_es_422_en_desde() {
    assert_eq!(
        periodo(Some(f("2026-12-24")), None, f("2026-12-23")),
        invalido("La fecha desde no puede ser posterior a hoy.", "desde")
    );
}

#[test]
fn periodo_con_solo_hasta_es_422() {
    assert_eq!(
        periodo(None, Some(f("2026-12-20")), f("2026-12-23")),
        invalido("Indica también desde.", "desde")
    );
}

#[test]
fn periodo_invertido_o_largo() {
    let hoy = f("2026-12-23");
    assert_eq!(
        periodo(Some(f("2026-12-10")), Some(f("2026-12-09")), hoy),
        invalido("La fecha desde es posterior a hasta.", "hasta")
    );
    // 366 días contando ambos extremos: vale.
    assert_eq!(
        periodo(Some(f("2025-12-23")), Some(f("2026-12-23")), hoy),
        Ok((f("2025-12-23"), f("2026-12-23")))
    );
    // 367: no.
    assert_eq!(
        periodo(Some(f("2025-12-22")), Some(f("2026-12-23")), hoy),
        invalido("El periodo puede ser de 366 días como máximo.", "hasta")
    );
    // Solo `desde`, demasiado atrás.
    assert_eq!(
        periodo(Some(f("2025-12-22")), None, hoy),
        invalido("El periodo puede ser de 366 días como máximo.", "desde")
    );
}

#[test]
fn jefe_sin_pedido_ve_su_equipo() {
    let e = elegido(elegir_equipo(Rol::Jefe, Some(1), None, &equipos()));
    assert_eq!(e, equipo(1, "Equipo Soporte"));
    // Un pedido vacío es como no pedir.
    let e = elegido(elegir_equipo(Rol::Jefe, Some(1), Some("  "), &equipos()));
    assert_eq!(e.id, 1);
}

#[test]
fn elegir_equipo_por_nombre_sin_mayusculas() {
    let e = elegido(elegir_equipo(
        Rol::Jefe,
        Some(1),
        Some("equipo soporte"),
        &equipos(),
    ));
    assert_eq!(e, equipo(1, "Equipo Soporte"));
    let e = elegido(elegir_equipo(Rol::Jefe, Some(1), Some("1"), &equipos()));
    assert_eq!(e.id, 1);
}

#[test]
fn elegir_equipo_por_nombre_sin_acentos_ni_espacios_repetidos() {
    for pedido in ["almacen", "ALMACÉN", " Almacén "] {
        let e = elegido(elegir_equipo(Rol::Admin, None, Some(pedido), &equipos()));
        assert_eq!(e.id, 3, "{pedido}");
    }
    let e = elegido(elegir_equipo(
        Rol::Admin,
        None,
        Some("equipo   soporte"),
        &equipos(),
    ));
    assert_eq!(e.id, 1);
}

#[test]
fn jefe_con_otro_equipo_no_existe() {
    for pedido in ["Ventas", "2", "Inexistente", "99"] {
        assert_eq!(
            elegir_equipo(Rol::Jefe, Some(1), Some(pedido), &equipos()).unwrap_err(),
            ErrorCumplimiento::NoExiste,
            "{pedido}"
        );
    }
    // Un jefe sin equipo no tiene qué ver.
    assert_eq!(
        elegir_equipo(Rol::Jefe, None, None, &equipos()).unwrap_err(),
        ErrorCumplimiento::NoExiste
    );
}

#[test]
fn admin_elige_cualquier_equipo_o_recibe_la_lista() {
    let e = elegido(elegir_equipo(Rol::Admin, None, Some("2"), &equipos()));
    assert_eq!(e, equipo(2, "Ventas"));
    let e = elegido(elegir_equipo(Rol::Admin, None, Some("Almacén"), &equipos()));
    assert_eq!(e, equipo(3, "Almacén"));
    let e = elegido(elegir_equipo(Rol::Admin, None, Some("ventas"), &equipos()));
    assert_eq!(e.id, 2);
    // Sin pedido, la lista por nombre, aunque la administración tenga equipo propio.
    match elegir_equipo(Rol::Admin, Some(2), None, &equipos()) {
        Ok(Eleccion::Lista(lista)) => {
            let nombres: Vec<&str> = lista.iter().map(|e| e.nombre.as_str()).collect();
            assert_eq!(nombres, ["Almacén", "Equipo Soporte", "Ventas"]);
        }
        otro => panic!("se esperaba la lista: {otro:?}"),
    }
    for pedido in ["Nadie", "99"] {
        assert_eq!(
            elegir_equipo(Rol::Admin, None, Some(pedido), &equipos()).unwrap_err(),
            ErrorCumplimiento::NoExiste
        );
    }
}

/// Nombres repetidos (`equipos.nombre` no es único) y un nombre que es el id de otro equipo.
fn equipos_ambiguos() -> Vec<EquipoBreve> {
    vec![
        equipo(5, "7"),
        equipo(4, "Soporte"),
        equipo(6, "soporte"),
        equipo(7, "Ventas"),
    ]
}

#[test]
fn admin_con_nombre_repetido_recibe_solo_los_que_coinciden() {
    match elegir_equipo(Rol::Admin, None, Some("SOPORTE"), &equipos_ambiguos()) {
        Ok(Eleccion::Lista(lista)) => {
            assert_eq!(lista, vec![equipo(4, "Soporte"), equipo(6, "soporte")]);
        }
        otro => panic!("se esperaba la lista de los que coinciden: {otro:?}"),
    }
    // Por id, el que es, aunque su nombre se repita.
    let e = elegido(elegir_equipo(
        Rol::Admin,
        None,
        Some("6"),
        &equipos_ambiguos(),
    ));
    assert_eq!(e, equipo(6, "soporte"));
}

#[test]
fn el_id_gana_a_un_nombre_numerico() {
    // «7» es el id de Ventas y el nombre del equipo 5: gana el id.
    let e = elegido(elegir_equipo(
        Rol::Admin,
        None,
        Some("7"),
        &equipos_ambiguos(),
    ));
    assert_eq!(e, equipo(7, "Ventas"));
    // Un número que no es id de ninguno se busca como nombre.
    let lista = vec![equipo(5, "42"), equipo(7, "Ventas")];
    let e = elegido(elegir_equipo(Rol::Admin, None, Some("42"), &lista));
    assert_eq!(e, equipo(5, "42"));
    // El jefe del equipo 5 («7») que pide «7» pide el id 7, que no es suyo.
    assert_eq!(
        elegir_equipo(Rol::Jefe, Some(5), Some("7"), &equipos_ambiguos()).unwrap_err(),
        ErrorCumplimiento::NoExiste
    );
    // Y por su id o por un nombre que coincide con el suyo, solo el suyo.
    let e = elegido(elegir_equipo(
        Rol::Jefe,
        Some(5),
        Some("5"),
        &equipos_ambiguos(),
    ));
    assert_eq!(e.id, 5);
    let e = elegido(elegir_equipo(
        Rol::Jefe,
        Some(4),
        Some("soporte"),
        &equipos_ambiguos(),
    ));
    assert_eq!(e, equipo(4, "Soporte"));
}

#[test]
fn miembro_solo_jefes() {
    for pedido in [None, Some("Equipo Soporte"), Some("1")] {
        assert_eq!(
            elegir_equipo(Rol::Miembro, Some(1), pedido, &equipos()).unwrap_err(),
            ErrorCumplimiento::SoloJefes
        );
    }
}

fn resumen(esperadas: u32, completadas: u32) -> Resumen {
    Resumen {
        esperadas,
        completadas,
        a_tiempo: completadas,
        tarde: 0,
        omitidas: 0,
        sin_resolver: esperadas - completadas,
        porcentaje: Some(f64::from(completadas) / f64::from(esperadas)),
    }
}

fn estadisticas_con_textos() -> Estadisticas {
    Estadisticas {
        desde: f("2026-12-14"),
        hasta: f("2026-12-23"),
        hoy: f("2026-12-23"),
        total: resumen(10, 7),
        por_semana: vec![
            Tramo {
                desde: f("2026-12-14"),
                hasta: f("2026-12-20"),
                resumen: resumen(7, 5),
            },
            Tramo {
                desde: f("2026-12-21"),
                hasta: f("2026-12-23"),
                resumen: resumen(3, 2),
            },
        ],
        por_mes: vec![Tramo {
            desde: f("2026-12-14"),
            hasta: f("2026-12-23"),
            resumen: resumen(10, 7),
        }],
        por_persona: vec![
            GrupoPersona {
                id: Some(5),
                nombre: "Ana Jefa".to_string(),
                color: None,
                resumen: resumen(6, 4),
                como_suplente: None,
            },
            GrupoPersona {
                id: Some(6),
                nombre: "Beto Miembro".to_string(),
                color: None,
                resumen: resumen(4, 3),
                como_suplente: Some(resumen(2, 2)),
            },
        ],
        por_categoria: vec![Grupo {
            id: Some(9),
            nombre: "Categoría Secreta".to_string(),
            color: Some("#336699".to_string()),
            resumen: resumen(10, 7),
        }],
        rachas: vec![Racha {
            serie_id: 44,
            titulo: "Ronda Confidencial".to_string(),
            responsable_nombre: "Ana Jefa".to_string(),
            dias: 12,
            tope: false,
        }],
        descartadas: vec![(45, "Motivo Interno".to_string())],
    }
}

#[test]
fn armar_solo_cifras() {
    let e = estadisticas_con_textos();
    let c = armar(&e, equipo(1, "Equipo Soporte"));
    let json = serde_json::to_value(&c).unwrap();
    let texto = json.to_string();
    for prohibido in [
        "Ronda Confidencial",
        "Categoría Secreta",
        "Motivo Interno",
        "#336699",
        "rachas",
        "por_categoria",
        "por_mes",
        "serie_id",
    ] {
        assert!(!texto.contains(prohibido), "{prohibido} en {texto}");
    }
    let mut llaves: Vec<&str> = json
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    llaves.sort_unstable();
    assert_eq!(
        llaves,
        [
            "desde",
            "equipo",
            "hasta",
            "por_persona",
            "por_semana",
            "total"
        ]
    );
    assert_eq!(
        json["equipo"],
        serde_json::json!({"id": 1, "nombre": "Equipo Soporte"})
    );
    assert_eq!(json["desde"], "2026-12-14");
    assert_eq!(json["hasta"], "2026-12-23");
    assert_eq!(c.total, e.total);
    // `lunes` es el `desde` de cada semana de las estadísticas.
    assert_eq!(c.por_semana.len(), 2);
    for (semana, tramo) in c.por_semana.iter().zip(&e.por_semana) {
        assert_eq!(semana.lunes, tramo.desde);
        assert_eq!(semana.resumen, tramo.resumen);
    }
    assert_eq!(json["por_semana"][1]["lunes"], "2026-12-21");
    let llaves_semana: Vec<&String> = json["por_semana"][0].as_object().unwrap().keys().collect();
    assert_eq!(llaves_semana.len(), 2);
    // Por persona: solo nombre y cifras, sin id ni color.
    let mut llaves_persona: Vec<&str> = json["por_persona"][0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    llaves_persona.sort_unstable();
    assert_eq!(llaves_persona, ["como_suplente", "nombre", "resumen"]);
    assert_eq!(
        json["por_persona"][0]["como_suplente"],
        serde_json::Value::Null
    );
    assert_eq!(c.por_persona[1].nombre, "Beto Miembro");
    assert_eq!(c.por_persona[1].como_suplente, Some(resumen(2, 2)));
    assert_eq!(c.por_persona[1].resumen, resumen(4, 3));
}

#[test]
fn la_primera_semana_recortada_lleva_su_lunes() {
    // El periodo empieza en miércoles: el tramo de las estadísticas empieza ese día, pero la
    // semana se nombra por su lunes.
    let mut e = estadisticas_con_textos();
    e.desde = f("2026-12-16");
    e.por_semana[0].desde = f("2026-12-16");
    let c = armar(&e, equipo(1, "Equipo Soporte"));
    assert_eq!(c.desde, f("2026-12-16"));
    assert_eq!(c.por_semana[0].lunes, f("2026-12-14"));
    assert_eq!(c.por_semana[1].lunes, f("2026-12-21"));
}
