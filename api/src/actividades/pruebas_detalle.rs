//! Pruebas del JSON de una serie en la lista y el detalle, del historial y del detalle.

use super::a_cargo::ACargo;
use super::detalle::*;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaSerie, FilaSubtarea};
use super::pruebas_vista::{
    ZONA, a_cargo_de_una, ana, ausencia_de_laura, completada, cubre_ana, de_laura, f, fila, hoy,
    laura, ocurrencia,
};
use super::vista::SituacionItem;
use crate::ausencias::filas::{Ausencia, Tramo};
use crate::error::ErrorApi;
use crate::permisos::{ACargoPermiso, Actor, DatosSerie, Persona, Rol};
use crate::recurrencia::Festivos;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

/// Jefa 5 del equipo 4 (el de Ana).
fn jefa() -> Actor {
    Actor {
        id: 5,
        rol: Rol::Jefe,
        equipo_id: Some(4),
    }
}

fn admin() -> Actor {
    Actor {
        id: 1,
        rol: Rol::Admin,
        equipo_id: None,
    }
}

/// Serie diaria desde el 1 de noviembre que la jefa 5 le asignó a Ana (7), con categoría y
/// cortada de la serie 3.
fn asignada(id: i64) -> FilaSerie {
    FilaSerie {
        creador_id: 5,
        creador_nombre: "Jefa".to_string(),
        categoria_id: Some(2),
        categoria_nombre: Some("Ventas".to_string()),
        categoria_color: Some("#336699".to_string()),
        serie_origen_id: Some(3),
        para_equipo: 0,
        ..fila(id)
    }
}

fn eliminada(fila: FilaSerie) -> FilaSerie {
    FilaSerie {
        eliminada_en: Some("2026-11-10T18:00:00Z".to_string()),
        fecha_fin: Some("2026-11-10".to_string()),
        ..fila
    }
}

fn registro(serie_id: i64, fecha: &str, estado: &str) -> FilaHistorial {
    FilaHistorial {
        serie_id,
        fecha_original: fecha.to_string(),
        estado: estado.to_string(),
        fecha_nueva: None,
        fecha_tocaba: None,
        motivo: None,
        comentario: None,
        completada_en: None,
        completada_por_nombre: None,
    }
}

fn hecha(serie_id: i64, fecha: &str, en: &str, por: &str) -> FilaHistorial {
    FilaHistorial {
        completada_en: Some(en.to_string()),
        completada_por_nombre: Some(por.to_string()),
        comentario: Some("Listo".to_string()),
        ..registro(serie_id, fecha, "completada")
    }
}

/// Historial de la serie 9 (`fila`: diaria sin arrastre) con estas filas, visto por `actor`.
/// Historial con estas filas visto por `actor`, sin la racha de ninguna serie (lo pasado sin
/// resolver sale sin resolver). Las series 3 y 9 son de Ana (7, hoy en el equipo 4), creadas
/// por la jefa 5.
fn historial_de(filas: &[FilaHistorial], actor: &Actor) -> Result<Vec<EntradaHistorial>, ErrorApi> {
    let de_ana = datos_de(7, Some(4));
    historial_con(
        filas,
        &HashMap::from([(3, de_ana.clone()), (9, de_ana)]),
        actor,
    )
}

/// Como [`historial_de`], con los datos de permiso de cada serie.
fn historial_con(
    filas: &[FilaHistorial],
    por_serie: &HashMap<i64, DatosSerie>,
    actor: &Actor,
) -> Result<Vec<EntradaHistorial>, ErrorApi> {
    armar_historial(
        filas,
        por_serie,
        &HashMap::new(),
        &HashMap::new(),
        &Cubiertas::de(&[], &[], &[], &[], actor, hoy()),
        actor,
        Lector::Persona,
        hoy(),
        ZONA,
    )
}

/// Serie creada por la jefa 5 a cargo de la persona `id` (con su equipo ACTUAL).
fn datos_de(id: i64, equipo_id: Option<i64>) -> DatosSerie {
    DatosSerie {
        creador_id: 5,
        a_cargo: ACargoPermiso::Personas(vec![Persona { id, equipo_id }]),
    }
}

fn claves(valor: &Value) -> Vec<String> {
    let mut claves: Vec<String> = valor
        .as_object()
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    claves.sort();
    claves
}

#[test]
fn json_de_lista_y_de_detalle_agregan_claves_a_las_de_la_fase_1() {
    let serie = asignada(9);
    let fase_1 = serie.json().unwrap();
    let lista = serie.json_lista().unwrap();
    let mut esperadas = claves(&fase_1);
    esperadas.extend(["asignada", "categoria", "creador_nombre"].map(String::from));
    esperadas.sort();
    assert_eq!(claves(&lista), esperadas);
    for (clave, valor) in fase_1.as_object().into_iter().flatten() {
        assert_eq!(&lista[clave], valor, "{clave}");
    }
    assert_eq!(
        lista["categoria"],
        json!({ "id": 2, "nombre": "Ventas", "color": "#336699" })
    );
    assert_eq!(
        lista["a_cargo"],
        json!({ "tipo": "personas", "personas": [{ "id": 7, "nombre": "Ana" }] })
    );
    assert!(lista.get("responsable_id").is_none());
    assert!(lista.get("responsable_nombre").is_none());
    assert_eq!(lista["creador_nombre"], "Jefa");
    assert_eq!(lista["asignada"], true);

    let detalle = serie.json_detalle().unwrap();
    esperadas.extend(["eliminada", "equipo_nombre", "serie_origen_id"].map(String::from));
    esperadas.sort();
    assert_eq!(claves(&detalle), esperadas);
    assert_eq!(detalle["eliminada"], false);
    assert_eq!(detalle["serie_origen_id"], 3);
    // Sin el nombre cargado, `null`; con él, el nombre tal cual (las pantallas le anteponen
    // "Equipo" si hace falta).
    assert_eq!(detalle["equipo_nombre"], Value::Null);
    let con_equipo = FilaSerie {
        equipo_nombre: Some("Soporte".to_string()),
        ..asignada(9)
    };
    assert_eq!(
        con_equipo.json_detalle().unwrap()["equipo_nombre"],
        "Soporte"
    );

    // Lo propio: sin categoría, no asignada y con el nombre de quien la creó.
    let propia = fila(1).json_detalle().unwrap();
    assert_eq!(propia["categoria"], Value::Null);
    assert_eq!(propia["asignada"], false);
    assert_eq!(propia["creador_nombre"], "Ana");
    assert_eq!(propia["serie_origen_id"], Value::Null);
    assert_eq!(
        eliminada(fila(1)).json_detalle().unwrap()["eliminada"],
        true
    );
}

#[test]
fn historial_por_fecha_efectiva_y_luego_original_descendentes_con_el_motor() {
    let filas = [
        registro(3, "2026-11-04", "pendiente"),
        FilaHistorial {
            motivo: Some("Feriado".to_string()),
            ..registro(3, "2026-11-06", "omitida")
        },
        // Completada a las 20:00 del 9 (hora local) de lo que tocaba el 8: tarde.
        hecha(9, "2026-11-08", "2026-11-10T03:00:00Z", "Jefa"),
        FilaHistorial {
            fecha_nueva: Some("2026-11-12".to_string()),
            motivo: Some("Viaje".to_string()),
            ..registro(3, "2026-11-05", "pospuesta")
        },
        hecha(9, "2026-11-09", "2026-11-09T20:30:00Z", "Ana"),
        FilaHistorial {
            fecha_nueva: Some("2026-11-08".to_string()),
            motivo: Some("Espera".to_string()),
            ..registro(3, "2026-11-07", "pospuesta")
        },
    ];
    let historial = historial_de(&filas, &admin()).expect("historial");
    let resumen: Vec<_> = historial
        .iter()
        .map(|e| {
            (
                e.fecha_original.to_string(),
                e.fecha_efectiva.to_string(),
                e.situacion,
                e.a_tiempo,
                e.pospuesta,
            )
        })
        .collect();
    let s = |t: &str| t.to_string();
    assert_eq!(
        resumen,
        vec![
            (
                s("2026-11-05"),
                s("2026-11-12"),
                SituacionItem::Pendiente,
                None,
                true
            ),
            (
                s("2026-11-09"),
                s("2026-11-09"),
                SituacionItem::Completada,
                Some(true),
                false
            ),
            (
                s("2026-11-08"),
                s("2026-11-08"),
                SituacionItem::Completada,
                Some(false),
                false
            ),
            // Lo pasado sin resolver de la antecesora (3) no está en ninguna racha que se
            // conozca aquí: sin resolver.
            (
                s("2026-11-07"),
                s("2026-11-08"),
                SituacionItem::SinResolver,
                None,
                true
            ),
            (
                s("2026-11-06"),
                s("2026-11-06"),
                SituacionItem::Omitida,
                None,
                false
            ),
            (
                s("2026-11-04"),
                s("2026-11-04"),
                SituacionItem::SinResolver,
                None,
                false
            ),
        ]
    );
    assert_eq!(
        serde_json::to_value(&historial[1]).expect("JSON"),
        json!({
            "fecha_original": "2026-11-09", "fecha_efectiva": "2026-11-09",
            "vence": "2026-11-09", "plazo_dias": 1, "situacion": "completada", "a_tiempo": true, "pospuesta": false, "movida_por": null, "motivo": null,
            "comentario": "Listo", "completada_hora": "13:30", "completada_el": "2026-11-09",
            "completada_por_nombre": "Ana", "cubre_a": null, "cubierta_por_nombre": null,
            "cubierta_por_mi": false,
        })
    );
    assert_eq!(historial[2].completada_el, Some(f("2026-11-09")));
    assert_eq!(historial[2].completada_hora.as_deref(), Some("20:00"));
    assert_eq!(historial[0].motivo.as_deref(), Some("Viaje"));
    assert_eq!(historial[0].completada_el, None);
    assert_eq!(historial[0].completada_por_nombre, None);
}

#[test]
fn historial_y_ocurrencia_del_detalle_miden_a_tiempo_contra_vence() {
    // Lunes con 3 días: la del 2 se completó el martes 3 (antes de vencer el 4) y la del 9 sigue
    // pendiente hoy (vence el 11).
    let mut datos = Datos::de(FilaSerie {
        regla_tipo: "semanal".to_string(),
        regla_dias_semana: Some(1),
        fecha_inicio: "2026-10-05".to_string(),
        plazo_dias: 3,
        ..fila(9)
    });
    datos.historial = vec![
        hecha(9, "2026-11-02", "2026-11-03T18:00:00Z", "Ana"),
        registro(9, "2026-11-09", "pendiente"),
    ];
    let detalle = datos.detalle(&admin(), None).expect("detalle");
    let resumen: Vec<_> = detalle
        .historial
        .iter()
        .map(|e| {
            (
                e.fecha_original,
                e.vence,
                e.plazo_dias,
                e.situacion,
                e.a_tiempo,
            )
        })
        .collect();
    assert_eq!(
        resumen,
        vec![
            (
                f("2026-11-09"),
                f("2026-11-11"),
                3,
                SituacionItem::Pendiente,
                None
            ),
            (
                f("2026-11-02"),
                f("2026-11-04"),
                3,
                SituacionItem::Completada,
                Some(true)
            ),
        ]
    );
    // La ocurrencia de `?fecha=` también.
    datos.ocurrencias = vec![completada(9, "2026-11-02", "2026-11-03T18:00:00Z")];
    let con_fecha = datos
        .detalle(&admin(), Some("2026-11-02"))
        .expect("detalle");
    let item = con_fecha.ocurrencia.expect("ocurrencia");
    assert_eq!(
        (item.vence, item.plazo_dias, item.a_tiempo),
        (f("2026-11-04"), 3, Some(true))
    );
}

#[test]
fn historial_de_50_como_maximo_los_mas_recientes() {
    let inicio = f("2026-08-01");
    let filas: Vec<FilaHistorial> = (0..60)
        .map(|i| {
            let fecha = inicio + chrono::Days::new(i);
            registro(9, &fecha.to_string(), "omitida")
        })
        .collect();
    let historial = historial_de(&filas, &admin()).expect("historial");
    assert_eq!(historial.len(), HISTORIAL_MAXIMO);
    assert_eq!(HISTORIAL_MAXIMO, 50);
    assert_eq!(historial[0].fecha_original, inicio + chrono::Days::new(59));
    assert_eq!(historial[49].fecha_original, inicio + chrono::Days::new(10));
}

#[test]
fn historial_con_datos_invalidos_es_interno() {
    let mala = registro(9, "2026-11-31", "omitida");
    assert!(matches!(
        historial_de(&[mala], &admin()),
        Err(ErrorApi::Interno(_))
    ));
}

/// Lo cargado del detalle de `serie`, con una pausa del 11 al 12 y subtareas desordenadas.
struct Datos {
    serie: FilaSerie,
    pausas: Vec<FilaPausa>,
    subtareas: Vec<FilaSubtarea>,
    ocurrencias: Vec<FilaOcurrencia>,
    hechas: Vec<FilaHecha>,
    historial: Vec<FilaHistorial>,
    antecesoras: Vec<FilaSerie>,
    pausas_antecesoras: Vec<FilaPausa>,
    personas_del_equipo: Option<i64>,
    ausencias: Vec<Ausencia>,
    tramos: Vec<Tramo>,
    suplentes: Vec<(i64, String)>,
    festivos: Arc<Festivos>,
}

impl Datos {
    fn de(serie: FilaSerie) -> Datos {
        let id = serie.id;
        Datos {
            serie,
            pausas: vec![
                FilaPausa {
                    id: 12,
                    serie_id: id,
                    desde: "2026-12-20".to_string(),
                    hasta: None,
                },
                FilaPausa {
                    id: 11,
                    serie_id: id,
                    desde: "2026-11-11".to_string(),
                    hasta: Some("2026-11-12".to_string()),
                },
            ],
            subtareas: vec![
                FilaSubtarea {
                    id: 22,
                    serie_id: id,
                    titulo: "Segunda".to_string(),
                    orden: 2,
                },
                FilaSubtarea {
                    id: 21,
                    serie_id: id,
                    titulo: "Primera".to_string(),
                    orden: 1,
                },
            ],
            ocurrencias: Vec::new(),
            hechas: Vec::new(),
            historial: vec![hecha(id, "2026-11-09", "2026-11-09T20:30:00Z", "Ana")],
            antecesoras: Vec::new(),
            pausas_antecesoras: Vec::new(),
            personas_del_equipo: None,
            ausencias: Vec::new(),
            tramos: Vec::new(),
            suplentes: vec![(7, "Ana".to_string())],
            festivos: Arc::default(),
        }
    }

    fn carga(&self) -> CargaDetalle<'_> {
        CargaDetalle {
            serie: &self.serie,
            pausas: &self.pausas,
            subtareas: &self.subtareas,
            ocurrencias: &self.ocurrencias,
            hechas: &self.hechas,
            historial: &self.historial,
            antecesoras: &self.antecesoras,
            pausas_antecesoras: &self.pausas_antecesoras,
            personas_del_equipo: self.personas_del_equipo,
            ausencias: &self.ausencias,
            tramos: &self.tramos,
            suplentes: &self.suplentes,
            festivos: &self.festivos,
        }
    }

    fn detalle(&self, actor: &Actor, fecha: Option<&str>) -> Result<Detalle, ErrorApi> {
        self.detalle_para(actor, Lector::Persona, fecha)
    }

    fn detalle_para(
        &self,
        actor: &Actor,
        lector: Lector,
        fecha: Option<&str>,
    ) -> Result<Detalle, ErrorApi> {
        armar_detalle(&self.carga(), actor, lector, fecha.map(f), hoy(), ZONA)
    }
}

#[test]
fn detalle_sin_fecha_con_subtareas_pausas_proximas_e_historial() {
    let datos = Datos::de(asignada(9));
    let detalle = datos.detalle(&ana(), None).expect("detalle");
    let valor = serde_json::to_value(&detalle).expect("JSON");
    assert_eq!(
        claves(&valor),
        [
            "historial",
            "ocurrencia",
            "pausas",
            "permisos",
            "personas_del_equipo",
            "proximas",
            "proximas_cubiertas",
            "proximas_detalle",
            "serie",
            "subtareas"
        ]
        .map(String::from)
    );
    assert_eq!(valor["serie"], datos.serie.json_detalle().unwrap());
    assert_eq!(
        valor["subtareas"],
        json!([
            { "id": 21, "titulo": "Primera", "orden": 1 },
            { "id": 22, "titulo": "Segunda", "orden": 2 },
        ])
    );
    assert_eq!(
        valor["pausas"],
        json!([
            { "id": 11, "desde": "2026-11-11", "hasta": "2026-11-12" },
            { "id": 12, "desde": "2026-12-20", "hasta": null },
        ])
    );
    // Desde hoy, saltando la pausa.
    assert_eq!(
        valor["proximas"],
        json!([
            "2026-11-10",
            "2026-11-13",
            "2026-11-14",
            "2026-11-15",
            "2026-11-16"
        ])
    );
    // Sin ausencias, ninguna próxima está cubierta.
    assert_eq!(valor["proximas_cubiertas"], json!([]));
    assert_eq!(valor["ocurrencia"], Value::Null);
    assert_eq!(valor["historial"].as_array().map(Vec::len), Some(1));
    assert_eq!(valor["historial"][0]["completada_por_nombre"], "Ana");
}

#[test]
fn permisos_del_detalle_segun_quien_mira() {
    let datos = Datos::de(asignada(9));
    let permisos = |actor: &Actor| datos.detalle(actor, None).expect("detalle").permisos;
    // La responsable resuelve pero no edita; la jefa que la asignó, al revés.
    assert_eq!(
        permisos(&ana()),
        PermisosDetalle {
            editar: false,
            resolver: true,
            borrar_definitivo: false
        }
    );
    assert_eq!(
        permisos(&jefa()),
        PermisosDetalle {
            editar: true,
            resolver: false,
            borrar_definitivo: false
        }
    );
    assert_eq!(
        permisos(&admin()),
        PermisosDetalle {
            editar: true,
            resolver: true,
            borrar_definitivo: true
        }
    );
}

#[test]
fn una_serie_eliminada_no_se_edita_ni_resuelve_y_no_tiene_proximas() {
    let datos = Datos::de(eliminada(asignada(9)));
    let de_admin = datos.detalle(&admin(), None).expect("detalle");
    assert_eq!(
        de_admin.permisos,
        PermisosDetalle {
            editar: false,
            resolver: false,
            borrar_definitivo: true
        }
    );
    assert!(de_admin.proximas.is_empty());
    assert_eq!(de_admin.historial.len(), 1);
    let de_ana = datos.detalle(&ana(), None).expect("detalle");
    assert!(!de_ana.permisos.resolver);
}

#[test]
fn ocurrencia_de_una_fecha_generada_o_con_fila() {
    let mut datos = Datos::de(asignada(9));
    // Generada y sin fila: pendiente, con las subtareas en orden y sin hacer.
    let pendiente = datos
        .detalle(&ana(), Some("2026-11-13"))
        .expect("detalle")
        .ocurrencia
        .expect("ocurrencia");
    assert_eq!(pendiente.fecha_original, f("2026-11-13"));
    assert_eq!(pendiente.situacion, SituacionItem::Pendiente);
    assert!(pendiente.asignada);
    assert_eq!(
        pendiente
            .subtareas
            .iter()
            .map(|s| (s.id, s.hecha))
            .collect::<Vec<_>>(),
        vec![(21, false), (22, false)]
    );
    // Con fila completada y una subtarea hecha.
    datos.ocurrencias = vec![completada(9, "2026-11-09", "2026-11-09T20:30:00Z")];
    datos.hechas = vec![FilaHecha {
        ocurrencia_id: 1,
        subtarea_id: 22,
    }];
    let hecha = datos
        .detalle(&ana(), Some("2026-11-09"))
        .expect("detalle")
        .ocurrencia
        .expect("ocurrencia");
    assert_eq!(hecha.situacion, SituacionItem::Completada);
    assert_eq!(hecha.a_tiempo, Some(true));
    assert_eq!(hecha.version, 2);
    assert_eq!(
        hecha
            .subtareas
            .iter()
            .map(|s| (s.id, s.hecha))
            .collect::<Vec<_>>(),
        vec![(21, false), (22, true)]
    );
    // Una fila dentro de la pausa sí se muestra (la fecha tiene fila).
    datos.ocurrencias = vec![ocurrencia(9, "2026-11-11", "omitida")];
    datos.hechas.clear();
    let en_pausa = datos
        .detalle(&ana(), Some("2026-11-11"))
        .expect("detalle")
        .ocurrencia
        .expect("ocurrencia");
    assert_eq!(en_pausa.situacion, SituacionItem::Omitida);
}

#[test]
fn una_fecha_sin_generar_ni_fila_da_el_detalle_sin_ocurrencia() {
    let datos = Datos::de(asignada(9));
    let sin_fecha = datos.detalle(&ana(), None).expect("detalle");
    // En la pausa y antes del inicio: el detalle completo, con `ocurrencia: None`.
    for fecha in ["2026-11-11", "2026-10-31"] {
        let detalle = datos.detalle(&ana(), Some(fecha)).expect("detalle");
        assert_eq!(detalle.ocurrencia, None, "{fecha}");
        assert_eq!(detalle, sin_fecha, "{fecha}");
    }
}

#[test]
fn en_una_serie_eliminada_solo_se_ve_lo_resuelto() {
    let mut datos = Datos::de(eliminada(asignada(9)));
    datos.ocurrencias = vec![completada(9, "2026-11-09", "2026-11-09T20:30:00Z")];
    let resuelta = datos
        .detalle(&ana(), Some("2026-11-09"))
        .expect("detalle")
        .ocurrencia
        .expect("ocurrencia");
    assert_eq!(resuelta.situacion, SituacionItem::Completada);
    assert!(!resuelta.puede_resolver);
    // Atrasada (sin fila) y pendiente de hoy: el detalle, sin ocurrencia.
    datos.ocurrencias.clear();
    for fecha in ["2026-11-08", "2026-11-10"] {
        let detalle = datos.detalle(&ana(), Some(fecha)).expect("detalle");
        assert_eq!(detalle.ocurrencia, None, "{fecha}");
        assert!(!detalle.permisos.resolver, "{fecha}");
    }
}

#[test]
fn historial_solo_con_filas_de_series_que_el_actor_ve() {
    // Antecesora (3) de Ciro (8), hoy en el equipo 9; la serie pedida (9) es de Ana (7, equipo 4).
    let por_serie = HashMap::from([(3, datos_de(8, Some(9))), (9, datos_de(7, Some(4)))]);
    let filas = [
        hecha(9, "2026-11-09", "2026-11-09T20:30:00Z", "Ana"),
        hecha(3, "2026-11-05", "2026-11-05T20:30:00Z", "Ciro"),
        registro(3, "2026-11-04", "omitida"),
    ];
    let fechas = |actor: &Actor, por_serie: &HashMap<i64, DatosSerie>| -> Vec<String> {
        historial_con(&filas, por_serie, actor)
            .expect("historial")
            .iter()
            .map(|e| e.fecha_original.to_string())
            .collect()
    };
    // La jefa del equipo 4 no ve lo del equipo 9; el administrador ve todo.
    assert_eq!(fechas(&jefa(), &por_serie), vec!["2026-11-09"]);
    assert_eq!(
        fechas(&admin(), &por_serie),
        vec!["2026-11-09", "2026-11-05", "2026-11-04"]
    );
    // La antecesora compartida con alguien del equipo 4: la jefa ya la ve.
    let compartida = HashMap::from([
        (
            3,
            DatosSerie {
                creador_id: 5,
                a_cargo: ACargoPermiso::Personas(vec![
                    Persona {
                        id: 8,
                        equipo_id: Some(9),
                    },
                    Persona {
                        id: 7,
                        equipo_id: Some(4),
                    },
                ]),
            },
        ),
        (9, datos_de(7, Some(4))),
    ]);
    assert_eq!(fechas(&jefa(), &compartida).len(), 3);
    // Del equipo entero 9: la jefa del 4 no la ve.
    let de_equipo = HashMap::from([
        (
            3,
            DatosSerie {
                creador_id: 5,
                a_cargo: ACargoPermiso::Equipo(9),
            },
        ),
        (9, datos_de(7, Some(4))),
    ]);
    assert_eq!(fechas(&jefa(), &de_equipo), vec!["2026-11-09"]);
    // Lo propio se ve aunque la antecesora sea de cuando estaba en otro equipo.
    let propias = [
        hecha(9, "2026-11-09", "2026-11-09T20:30:00Z", "Ana"),
        registro(3, "2026-11-04", "omitida"),
    ];
    let historial = historial_de(&propias, &ana()).expect("historial");
    assert_eq!(historial.len(), 2);
    // Una fila de una serie sin cargar es `Interno`.
    assert!(matches!(
        historial_con(&propias, &HashMap::new(), &ana()),
        Err(ErrorApi::Interno(_))
    ));
}

#[test]
fn el_detalle_autoriza_el_historial_con_los_responsables_de_cada_serie() {
    // La antecesora 3 es de Ciro (8, equipo 9): la jefa 5 del equipo 4 solo ve lo de la 9.
    let mut datos = cortada_de_una_que_arrastra(FilaSerie {
        a_cargo: a_cargo_de_una(8, "Ciro", Some(9)),
        ..antecesora_que_arrastra()
    });
    datos
        .historial
        .push(hecha(9, "2026-11-10", "2026-11-10T20:30:00Z", "Ana"));
    let fechas = |actor: &Actor| -> Vec<String> {
        datos
            .detalle(actor, None)
            .expect("detalle")
            .historial
            .iter()
            .map(|e| e.fecha_original.to_string())
            .collect()
    };
    assert_eq!(fechas(&jefa()), vec!["2026-11-10"]);
    assert_eq!(fechas(&admin()).len(), 4);
    // Una antecesora sin `a_cargo` cargado es `Interno`.
    datos.antecesoras[0].a_cargo = None;
    assert!(matches!(
        datos.detalle(&admin(), None),
        Err(ErrorApi::Interno(_))
    ));
}

#[test]
fn el_tope_de_50_se_aplica_despues_de_filtrar() {
    // 60 filas ajenas más recientes y 5 propias: la jefa ve las 5.
    let inicio = f("2026-08-01");
    let mut filas: Vec<FilaHistorial> = (0..60)
        .map(|i| {
            registro(
                3,
                &(inicio + chrono::Days::new(10 + i)).to_string(),
                "omitida",
            )
        })
        .collect();
    filas.extend(
        (0..5).map(|i| registro(9, &(inicio + chrono::Days::new(i)).to_string(), "omitida")),
    );
    // La 3 es de Ciro (8, equipo 9).
    let por_serie = HashMap::from([(3, datos_de(8, Some(9))), (9, datos_de(7, Some(4)))]);
    assert_eq!(
        historial_con(&filas, &por_serie, &jefa())
            .expect("historial")
            .len(),
        5
    );
}

#[test]
fn el_detalle_distingue_atrasada_y_sin_resolver_con_la_racha_de_la_serie() {
    // Diaria que arrastra desde el 1 de noviembre con el 5 completado: la racha va del 6 a hoy.
    // El 3 y el 7 tienen fila pendiente (con comentario); el detalle carga solo la fila de la
    // fecha pedida, pero la racha sale de todas las de la serie (las del historial).
    let mut datos = Datos::de(FilaSerie {
        arrastrar: 1,
        ..asignada(9)
    });
    let pendiente = |fecha: &str| FilaHistorial {
        comentario: Some("Falta material".to_string()),
        ..registro(9, fecha, "pendiente")
    };
    datos.historial = vec![
        hecha(9, "2026-11-05", "2026-11-05T20:30:00Z", "Ana"),
        pendiente("2026-11-07"),
        pendiente("2026-11-03"),
    ];
    let detalle = datos.detalle(&ana(), None).expect("detalle");
    let historial: Vec<_> = detalle
        .historial
        .iter()
        .map(|e| (e.fecha_original, e.situacion))
        .collect();
    assert_eq!(
        historial,
        vec![
            (f("2026-11-07"), SituacionItem::Atrasada),
            (f("2026-11-05"), SituacionItem::Completada),
            (f("2026-11-03"), SituacionItem::SinResolver),
        ]
    );
    let valor = serde_json::to_value(&detalle).expect("JSON");
    assert_eq!(valor["historial"][2]["situacion"], json!("sin_resolver"));
    // La ocurrencia de `?fecha=`: con fila o sin ella, la misma racha.
    datos.ocurrencias = vec![ocurrencia(9, "2026-11-03", "pendiente")];
    let situacion = |datos: &Datos, fecha: &str| {
        datos
            .detalle(&ana(), Some(fecha))
            .expect("detalle")
            .ocurrencia
            .expect("ocurrencia")
            .situacion
    };
    assert_eq!(situacion(&datos, "2026-11-03"), SituacionItem::SinResolver);
    datos.ocurrencias.clear();
    assert_eq!(situacion(&datos, "2026-11-02"), SituacionItem::SinResolver);
    assert_eq!(situacion(&datos, "2026-11-06"), SituacionItem::Atrasada);
    assert_eq!(situacion(&datos, "2026-11-10"), SituacionItem::Pendiente);
}

/// Datos de la serie 9 (diaria desde hoy, sin arrastre) cortada de la 3: lunes que arrastra
/// desde el 5 de octubre y terminó hoy, con el 19 de octubre completado y filas pendientes (con
/// comentario) el 12 de octubre y el 2 de noviembre.
fn cortada_de_una_que_arrastra(antecesora: FilaSerie) -> Datos {
    let mut datos = Datos::de(FilaSerie {
        fecha_inicio: "2026-11-10".to_string(),
        ..asignada(9)
    });
    let pendiente = |fecha: &str| FilaHistorial {
        comentario: Some("Falta material".to_string()),
        ..registro(3, fecha, "pendiente")
    };
    datos.historial = vec![
        hecha(3, "2026-10-19", "2026-10-19T20:30:00Z", "Ana"),
        pendiente("2026-10-12"),
        pendiente("2026-11-02"),
    ];
    datos.antecesoras = vec![antecesora];
    // Una pausa de la antecesora que no toca la racha.
    datos.pausas_antecesoras = vec![FilaPausa {
        id: 30,
        serie_id: 3,
        desde: "2026-09-01".to_string(),
        hasta: Some("2026-09-30".to_string()),
    }];
    datos
}

/// La serie 3: lunes que arrastra desde el 5 de octubre, terminada hoy por el corte.
fn antecesora_que_arrastra() -> FilaSerie {
    FilaSerie {
        regla_tipo: "semanal".to_string(),
        regla_dias_semana: Some(1),
        fecha_inicio: "2026-10-05".to_string(),
        fecha_fin: Some("2026-11-10".to_string()),
        arrastrar: 1,
        ..fila(3)
    }
}

fn situaciones_del_historial(datos: &Datos) -> Vec<(chrono::NaiveDate, SituacionItem)> {
    datos
        .detalle(&ana(), None)
        .expect("detalle")
        .historial
        .iter()
        .map(|e| (e.fecha_original, e.situacion))
        .collect()
}

#[test]
fn el_historial_usa_la_racha_de_cada_antecesora() {
    // La racha de la 3 (la que "Hoy" y el calendario le siguen mostrando) va del 26 de octubre
    // al 9 de noviembre: el 2 de noviembre sale atrasada y el 12 de octubre sin resolver.
    let datos = cortada_de_una_que_arrastra(antecesora_que_arrastra());
    assert_eq!(
        situaciones_del_historial(&datos),
        vec![
            (f("2026-11-02"), SituacionItem::Atrasada),
            (f("2026-10-19"), SituacionItem::Completada),
            (f("2026-10-12"), SituacionItem::SinResolver),
        ]
    );
}

#[test]
fn una_antecesora_eliminada_o_corrupta_no_tiene_racha() {
    // Eliminada: "Hoy" no la muestra, así que nada suyo está atrasado.
    let eliminada = cortada_de_una_que_arrastra(eliminada(antecesora_que_arrastra()));
    assert_eq!(
        situaciones_del_historial(&eliminada)[0],
        (f("2026-11-02"), SituacionItem::SinResolver)
    );
    // Con datos que no se pueden convertir: sin racha, sin tumbar el detalle.
    let corrupta = cortada_de_una_que_arrastra(FilaSerie {
        regla_tipo: "quincenal".to_string(),
        ..antecesora_que_arrastra()
    });
    assert_eq!(
        situaciones_del_historial(&corrupta)[0],
        (f("2026-11-02"), SituacionItem::SinResolver)
    );
}

#[test]
fn en_una_serie_eliminada_nada_queda_atrasado() {
    // Diaria que arrastra, eliminada hoy, con el 7 pendiente (con comentario): sin racha.
    let mut datos = Datos::de(eliminada(FilaSerie {
        arrastrar: 1,
        ..asignada(9)
    }));
    datos.historial = vec![FilaHistorial {
        comentario: Some("Falta material".to_string()),
        ..registro(9, "2026-11-07", "pendiente")
    }];
    assert_eq!(
        situaciones_del_historial(&datos),
        vec![(f("2026-11-07"), SituacionItem::SinResolver)]
    );
}

#[test]
fn detalle_dice_cuantas_personas_tiene_hoy_el_equipo_solo_en_una_del_equipo_entero() {
    // Del equipo entero (3): la cifra de la carga pasa tal cual.
    let mut del_equipo = Datos::de(FilaSerie {
        para_equipo: 1,
        equipo_id: Some(3),
        equipo_nombre: Some("Soporte".to_string()),
        a_cargo: Some(ACargo::Equipo {
            id: 3,
            nombre: "Soporte".to_string(),
        }),
        ..asignada(9)
    });
    del_equipo.personas_del_equipo = Some(5);
    let detalle = del_equipo.detalle(&admin(), None).expect("detalle");
    assert_eq!(detalle.personas_del_equipo, Some(5));
    let valor = serde_json::to_value(&detalle).expect("JSON");
    assert_eq!(valor["personas_del_equipo"], 5);
    assert_eq!(valor["serie"]["equipo_nombre"], "Soporte");

    // De personas: aunque la carga traiga una cifra, no se dice (no es "quien esté").
    let mut de_personas = Datos::de(asignada(9));
    de_personas.personas_del_equipo = Some(5);
    let valor =
        serde_json::to_value(de_personas.detalle(&admin(), None).expect("detalle")).unwrap();
    assert_eq!(valor["personas_del_equipo"], Value::Null);
}

#[test]
fn detalle_marca_fechas_cubiertas() {
    // Pausas reales del 11 al 12 y desde el 20 de diciembre (las de `Datos::de`). Laura se
    // ausenta del 9 al 14 y Ana la cubre el 9 y el 10: el 13 y el 14 quedan en pausa.
    let mut datos = Datos::de(de_laura(20));
    datos.historial = vec![
        hecha(20, "2026-11-08", "2026-11-08T20:30:00Z", "Laura"),
        hecha(20, "2026-11-09", "2026-11-09T20:30:00Z", "Ana"),
    ];
    datos.ausencias = vec![ausencia_de_laura("2026-11-09", "2026-11-14")];
    datos.tramos = vec![cubre_ana(20, "2026-11-09", "2026-11-10")];
    let detalle = datos.detalle(&ana(), Some("2026-11-10")).expect("detalle");
    let ocurrencia = detalle.ocurrencia.clone().expect("ocurrencia");
    assert_eq!(ocurrencia.cubre_a.as_deref(), Some("Laura"));
    assert!(ocurrencia.puede_resolver);
    // Mirando una fecha cubierta, la suplente resuelve desde el detalle; las demás, no.
    assert!(detalle.permisos.resolver);
    assert!(!detalle.permisos.editar);
    for fecha in [None, Some("2026-11-08"), Some("2026-11-15")] {
        let otra = datos.detalle(&ana(), fecha).expect("detalle");
        assert!(!otra.permisos.resolver, "{fecha:?}");
    }
    // La jefa no resuelve por su gente, ni en una fecha cubierta.
    let de_jefa = datos.detalle(&jefa(), Some("2026-11-10")).expect("detalle");
    assert!(!de_jefa.permisos.resolver);
    let valor = serde_json::to_value(&detalle).expect("JSON");
    assert_eq!(valor["ocurrencia"]["cubre_a"], json!("Laura"));
    // La suplente ve el historial mientras la cubre; la fecha cubierta lleva a quién cubrió.
    assert_eq!(valor["historial"].as_array().map(Vec::len), Some(2));
    assert_eq!(valor["historial"][0]["fecha_original"], json!("2026-11-09"));
    assert_eq!(valor["historial"][0]["cubre_a"], json!("Laura"));
    assert!(valor["historial"][1]["cubre_a"].is_null());
    // Lo pausado por la ausencia no es una pausa de la serie, pero no se genera.
    assert_eq!(
        valor["pausas"],
        json!([
            { "id": 11, "desde": "2026-11-11", "hasta": "2026-11-12" },
            { "id": 12, "desde": "2026-12-20", "hasta": null },
        ])
    );
    assert_eq!(
        valor["proximas"],
        json!([
            "2026-11-10",
            "2026-11-15",
            "2026-11-16",
            "2026-11-17",
            "2026-11-18"
        ])
    );
    // La titular la ve marcada, pero no la resuelve.
    let de_laura = datos
        .detalle(&laura(), Some("2026-11-10"))
        .expect("detalle");
    // Su permiso de la serie no cambia; lo que la frena es el `puede_resolver` de la fecha.
    assert!(de_laura.permisos.resolver);
    let ocurrencia = de_laura.ocurrencia.expect("ocurrencia");
    assert_eq!(ocurrencia.cubre_a.as_deref(), Some("Laura"));
    assert!(!ocurrencia.puede_resolver);
    let otra = datos
        .detalle(&laura(), Some("2026-11-08"))
        .expect("detalle");
    assert_eq!(otra.ocurrencia.expect("ocurrencia").cubre_a, None);
}

#[test]
fn detalle_dice_quien_cubre_la_fecha() {
    // Laura se ausenta del 9 al 14 y Ana la cubre el 9 y el 10.
    let mut datos = Datos::de(de_laura(20));
    datos.historial = vec![
        hecha(20, "2026-11-08", "2026-11-08T20:30:00Z", "Laura"),
        hecha(20, "2026-11-09", "2026-11-09T20:30:00Z", "Ana"),
    ];
    datos.ausencias = vec![ausencia_de_laura("2026-11-09", "2026-11-14")];
    datos.tramos = vec![cubre_ana(20, "2026-11-09", "2026-11-10")];
    // La titular y la jefa leen "La cubre Ana": la ocurrencia y el historial llevan su nombre.
    for actor in [laura(), jefa()] {
        let detalle = datos.detalle(&actor, Some("2026-11-10")).expect("detalle");
        let valor = serde_json::to_value(&detalle).expect("JSON");
        assert_eq!(
            valor["ocurrencia"]["cubierta_por_nombre"],
            json!("Ana"),
            "{actor:?}"
        );
        assert_eq!(valor["ocurrencia"]["cubre_a"], json!("Laura"), "{actor:?}");
        assert_eq!(valor["historial"][0]["fecha_original"], json!("2026-11-09"));
        assert_eq!(
            valor["historial"][0]["cubierta_por_nombre"],
            json!("Ana"),
            "{actor:?}"
        );
        assert!(
            valor["historial"][1]["cubierta_por_nombre"].is_null(),
            "{actor:?}"
        );
    }
    // Una fecha que nadie cubre no lleva nombre.
    let otra = datos
        .detalle(&laura(), Some("2026-11-08"))
        .expect("detalle");
    assert_eq!(
        otra.ocurrencia.expect("ocurrencia").cubierta_por_nombre,
        None
    );
    // Si la cuenta de la suplente ya no existe, sin nombre (y sigue cubierta).
    datos.suplentes = Vec::new();
    let sin_nombre = datos
        .detalle(&laura(), Some("2026-11-10"))
        .expect("detalle");
    let ocurrencia = sin_nombre.ocurrencia.expect("ocurrencia");
    assert_eq!(ocurrencia.cubre_a.as_deref(), Some("Laura"));
    assert_eq!(ocurrencia.cubierta_por_nombre, None);
}

#[test]
fn cubierta_por_mi_sale_de_la_identidad_no_del_permiso() {
    // Ana (7) cubre a Laura el 9 y el 10. La administración también puede resolver la fecha
    // cubierta, pero no es la suplente: `cubierta_por_mi` es solo de Ana.
    let mut datos = Datos::de(de_laura(20));
    datos.historial = vec![hecha(20, "2026-11-09", "2026-11-09T20:30:00Z", "Ana")];
    datos.ausencias = vec![ausencia_de_laura("2026-11-09", "2026-11-14")];
    datos.tramos = vec![cubre_ana(20, "2026-11-09", "2026-11-10")];
    let de_admin = datos
        .detalle(&admin(), Some("2026-11-10"))
        .expect("detalle");
    assert!(de_admin.permisos.resolver);
    let valor = serde_json::to_value(&de_admin).expect("JSON");
    assert_eq!(valor["ocurrencia"]["puede_resolver"], json!(true));
    assert_eq!(valor["ocurrencia"]["cubierta_por_mi"], json!(false));
    assert_eq!(valor["historial"][0]["cubierta_por_mi"], json!(false));
    let de_ana = serde_json::to_value(datos.detalle(&ana(), Some("2026-11-10")).expect("detalle"))
        .expect("JSON");
    assert_eq!(de_ana["ocurrencia"]["cubierta_por_mi"], json!(true));
    assert_eq!(de_ana["historial"][0]["cubierta_por_mi"], json!(true));
    // La titular tampoco la cubre.
    let de_laura = datos
        .detalle(&laura(), Some("2026-11-10"))
        .expect("detalle");
    assert!(!de_laura.ocurrencia.expect("ocurrencia").cubierta_por_mi);
}

#[test]
fn proximas_cubiertas_dicen_quien_cubre_cada_fecha() {
    // Laura se ausenta del 9 al 14; Ana la cubre del 9 al 10 y el 13 y 14 quedan en pausa (no
    // salen en `proximas`). Hoy es el 10: de las próximas, solo el 10 está cubierto.
    let mut datos = Datos::de(de_laura(20));
    datos.ausencias = vec![ausencia_de_laura("2026-11-09", "2026-11-14")];
    datos.tramos = vec![cubre_ana(20, "2026-11-09", "2026-11-10")];
    for (actor, mia) in [
        (laura(), false),
        (jefa(), false),
        (admin(), false),
        (ana(), true),
    ] {
        let valor =
            serde_json::to_value(datos.detalle(&actor, None).expect("detalle")).expect("JSON");
        assert_eq!(
            valor["proximas"],
            json!([
                "2026-11-10",
                "2026-11-15",
                "2026-11-16",
                "2026-11-17",
                "2026-11-18"
            ]),
            "{actor:?}"
        );
        assert_eq!(
            valor["proximas_cubiertas"],
            json!([{ "fecha": "2026-11-10", "original": "2026-11-10", "movida_por": null, "cubre_a": "Laura", "cubierta_por_nombre": "Ana", "cubierta_por_mi": mia }]),
            "{actor:?}"
        );
    }
    // Si la cuenta de la suplente ya no existe, sigue cubierta pero sin nombre.
    datos.suplentes = Vec::new();
    let sin_nombre = datos.detalle(&laura(), None).expect("detalle");
    assert_eq!(
        serde_json::to_value(&sin_nombre.proximas_cubiertas).expect("JSON"),
        json!([{ "fecha": "2026-11-10", "original": "2026-11-10", "movida_por": null, "cubre_a": "Laura", "cubierta_por_nombre": null, "cubierta_por_mi": false }])
    );
    // Una serie eliminada no tiene próximas, ni cubiertas.
    datos.serie = eliminada(datos.serie.clone());
    assert!(
        datos
            .detalle(&admin(), None)
            .expect("detalle")
            .proximas_cubiertas
            .is_empty()
    );
}

/// La serie 20 de Laura (8), que Ana (7) cubrió el 5 y hasta `hasta`; hoy es el 10. Trae la fila de
/// `fecha` y un historial del 4, el 5 y el 9.
fn cubierta_por_ana(fecha: &str, hasta: &str) -> Datos {
    let mut datos = Datos::de(de_laura(20));
    datos.pausas.clear();
    datos.ausencias = vec![ausencia_de_laura("2026-11-05", hasta)];
    datos.tramos = vec![cubre_ana(20, "2026-11-05", hasta)];
    datos.historial = ["2026-11-04", "2026-11-05", "2026-11-09"]
        .iter()
        .map(|dia| hecha(20, dia, &format!("{dia}T20:30:00Z"), "Laura"))
        .collect();
    datos.ocurrencias = vec![FilaOcurrencia {
        comentario: Some("Nota".to_string()),
        completada_en: Some(format!("{fecha}T20:30:00Z")),
        ..ocurrencia(20, fecha, "completada")
    }];
    datos
}

#[test]
fn quien_fue_suplente_solo_lee_la_ocurrencia_de_las_fechas_que_cubrio() {
    let ve = |actor: &Actor, fecha: &str, hasta: &str| {
        cubierta_por_ana(fecha, hasta)
            .detalle(actor, Some(fecha))
            .expect("detalle")
            .ocurrencia
            .is_some()
    };
    let fin = "2026-11-06";
    assert!(ve(&ana(), "2026-11-05", fin));
    assert!(!ve(&ana(), "2026-11-04", fin));
    assert!(!ve(&ana(), "2026-11-09", fin));
    // Con la suplencia vigente ve toda la serie, igual que la titular y su jefa.
    assert!(ve(&ana(), "2026-11-04", "2026-11-12"));
    assert!(ve(&laura(), "2026-11-09", fin));
    assert!(ve(&admin(), "2026-11-09", fin));
}

#[test]
fn la_ia_de_un_jefe_o_admin_solo_recibe_lo_que_tiene_a_cargo() {
    let fechas = |detalle: &Detalle| -> Vec<String> {
        detalle
            .historial
            .iter()
            .map(|e| e.fecha_original.to_string())
            .collect()
    };
    // La serie 9 es suya; su antecesora 3 era de Laura.
    for actor in [jefa(), admin()] {
        let mut datos = Datos::de(FilaSerie {
            a_cargo: a_cargo_de_una(actor.id, "Actual", actor.equipo_id),
            fecha_inicio: "2026-11-08".to_string(),
            ..asignada(9)
        });
        datos.pausas.clear();
        datos.antecesoras = vec![de_laura(3)];
        datos.historial = vec![
            hecha(9, "2026-11-08", "2026-11-08T20:30:00Z", "Actual"),
            hecha(3, "2026-11-05", "2026-11-05T20:30:00Z", "Laura"),
        ];
        let por_ia = datos
            .detalle_para(&actor, Lector::Ia, None)
            .expect("detalle");
        assert_eq!(fechas(&por_ia), ["2026-11-08"]);
    }
    // En la app, la administración sigue viendo todo el historial.
    let de_la_app = cubierta_por_ana("2026-11-09", "2026-11-06")
        .detalle(&admin(), None)
        .expect("detalle");
    assert_eq!(
        fechas(&de_la_app),
        ["2026-11-09", "2026-11-05", "2026-11-04"]
    );

    // Jefe o admin que fue suplente: solo la fecha que cubrió, también con `?fecha=`.
    for rol in [Rol::Jefe, Rol::Admin] {
        let actor = Actor { rol, ..ana() };
        let pedir = |fecha: &str| {
            cubierta_por_ana(fecha, "2026-11-06")
                .detalle_para(&actor, Lector::Ia, Some(fecha))
                .expect("detalle")
        };
        assert_eq!(fechas(&pedir("2026-11-05")), ["2026-11-05"]);
        assert!(pedir("2026-11-05").ocurrencia.is_some());
        assert!(pedir("2026-11-09").ocurrencia.is_none());
    }
}
