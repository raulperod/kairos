//! Pertenencia a un equipo en el tiempo: una tarea del equipo entero solo cuenta para quien
//! estaba en el equipo en cada fecha. Puro y probado en nativo; la carga de D1 (Tarea 4) lo
//! llama sobre lo que leyó.
//!
//! Los periodos vienen de la tabla `pertenencias` (`desde`, `hasta` incluidos; `hasta` vacío =
//! sigue en el equipo). Un periodo con `hasta < desde` (dos cambios de equipo el mismo día) está
//! vacío y se ignora.
//!
//! `recortar` recibe los vectores de la carga y no `CargaAlcance`: esa vive en `datos`, que solo
//! compila en wasm32, y esto se prueba en nativo.

use super::alcance::Alcance;
use super::cuerpo::fecha_estricta;
use super::filas::{FilaHecha, FilaOcurrencia, FilaPausa, FilaPertenencia, FilaSerie};
use crate::permisos::{self, Accion, Actor};
use crate::recurrencia::{Festivos, Serie};
use chrono::{Days, NaiveDate};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Un tramo en que alguien estuvo en un equipo; `hasta: None` = sigue.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Periodo {
    pub desde: NaiveDate,
    pub hasta: Option<NaiveDate>,
}

impl Periodo {
    /// El periodo desde fechas de texto de D1; `None` si alguna es inválida (el llamador debe
    /// descartarlo: un periodo ilegible no da pertenencia, que es el lado seguro).
    pub fn de_texto(desde: &str, hasta: Option<&str>) -> Option<Periodo> {
        Some(Periodo {
            desde: fecha_estricta(desde)?,
            hasta: match hasta {
                Some(t) => Some(fecha_estricta(t)?),
                None => None,
            },
        })
    }

    /// Un periodo con `hasta < desde` no contiene ninguna fecha.
    fn vacio(&self) -> bool {
        self.hasta.is_some_and(|h| h < self.desde)
    }
}

/// Los periodos de `usuario_id` en cada equipo, para [`recortar`]. Un periodo ilegible se
/// descarta (no da pertenencia).
pub fn periodos_de(
    pertenencias: &[FilaPertenencia],
    usuario_id: i64,
) -> HashMap<i64, Vec<Periodo>> {
    let mut mapa: HashMap<i64, Vec<Periodo>> = HashMap::new();
    for fila in pertenencias.iter().filter(|f| f.usuario_id == usuario_id) {
        if let Some(periodo) = Periodo::de_texto(&fila.desde, fila.hasta.as_deref()) {
            mapa.entry(fila.equipo_id).or_default().push(periodo);
        }
    }
    mapa
}

/// Solo los equipos donde la persona sigue (algún periodo sin `hasta`), con todos sus
/// periodos: lo que usan las vistas del presente (Hoy, el resumen y el aviso previo). Una serie
/// del equipo entero de un equipo que dejó ya no sale ahí (ni arrastra su última fecha, que
/// no puede resolver); el calendario, las estadísticas y el resto conservan el recorte
/// histórico de [`periodos_de`].
pub fn solo_equipos_actuales(
    mut periodos: HashMap<i64, Vec<Periodo>>,
) -> HashMap<i64, Vec<Periodo>> {
    periodos.retain(|_, suyos| suyos.iter().any(|p| p.hasta.is_none()));
    periodos
}

/// Primer día de las pausas "antes de pertenecer".
fn inicio_de_los_tiempos() -> NaiveDate {
    NaiveDate::from_ymd_opt(1, 1, 1).expect("fecha válida")
}

/// `fecha` cae dentro de algún periodo (extremos incluidos). Los vacíos no cuentan.
pub fn contiene(periodos: &[Periodo], fecha: NaiveDate) -> bool {
    periodos
        .iter()
        .filter(|p| !p.vacio())
        .any(|p| p.desde <= fecha && p.hasta.is_none_or(|h| fecha <= h))
}

/// El complemento de los periodos como pausas de la serie `serie_id`: antes del primer
/// `desde`, los huecos entre periodos y, si el último termina, desde el día siguiente sin fin.
/// Sin periodos, una sola pausa sin fin desde `0001-01-01`.
pub fn pausas_fuera(periodos: &[Periodo], serie_id: i64) -> Vec<FilaPausa> {
    let mut validos: Vec<&Periodo> = periodos.iter().filter(|p| !p.vacio()).collect();
    validos.sort_by_key(|p| (p.desde, p.hasta));
    let pausa = |desde: NaiveDate, hasta: Option<NaiveDate>| FilaPausa {
        id: 0,
        serie_id,
        desde: desde.to_string(),
        hasta: hasta.map(|h| h.to_string()),
    };
    let mut fuera = Vec::new();
    // Primer día aún sin cubrir; `None` cuando un periodo sin fin cubre todo lo que sigue.
    let mut libre = Some(inicio_de_los_tiempos());
    for p in validos {
        let Some(desde_libre) = libre else { break };
        if desde_libre < p.desde {
            fuera.push(pausa(desde_libre, p.desde.pred_opt()));
        }
        libre = match p.hasta {
            // Al día siguiente; si no existe (fin del calendario) no queda nada libre.
            Some(h) => h.checked_add_days(Days::new(1)).map(|d| d.max(desde_libre)),
            None => None,
        };
    }
    if let Some(desde_libre) = libre {
        fuera.push(pausa(desde_libre, None));
    }
    fuera
}

/// Quita de `series` las que `actor` no puede ver (`VerSerie`) al mirar a otra persona: las del
/// equipo entero de un equipo que esa persona ya dejó y las que cubrió como suplente en otro
/// equipo. Lo propio, lo de un equipo completo y lo que mira la administración no cambian. Las
/// demás filas cargadas (pausas, ocurrencias) pueden quedarse: las vistas parten de la serie.
pub fn solo_las_que_ve(series: &mut Vec<FilaSerie>, actor: &Actor, alcance: Alcance) {
    match alcance {
        Alcance::Persona(id) if id != actor.id => series.retain(|serie| {
            serie
                .datos_permiso()
                .is_ok_and(|datos| permisos::puede(actor, &Accion::VerSerie(&datos)))
        }),
        _ => {}
    }
}

/// Recorta lo cargado según la pertenencia de cada equipo. A cada serie con `para_equipo == 1`
/// le agrega las pausas de [`pausas_fuera`] de su `equipo_id` y le quita de `ocurrencias` y
/// `ventana` las filas que tocan fuera (por [`FilaOcurrencia::toca`]); las `hechas` se van con su
/// ocurrencia. Una quitada que ya se resolvió no se le pide otra vez a quien llegó después: la serie
/// la conserva en `FilaSerie::resueltas`, en su día, que es de fuera. Si el equipo no está en `periodos_por_equipo` (o la serie no tiene equipo), la
/// serie se quita entera con todas sus filas. Una `fecha_original` ilegible cuenta como fuera.
/// Las series personales no se tocan.
pub fn recortar(
    series: &mut Vec<FilaSerie>,
    pausas: &mut Vec<FilaPausa>,
    ocurrencias: &mut Vec<FilaOcurrencia>,
    hechas: &mut Vec<FilaHecha>,
    ventana: &mut Vec<FilaOcurrencia>,
    periodos_por_equipo: &HashMap<i64, Vec<Periodo>>,
    festivos: &Arc<Festivos>,
) {
    let mut quitadas: HashSet<i64> = HashSet::new();
    let mut nuevas: Vec<FilaPausa> = Vec::new();
    // Los periodos y la serie del motor (`None` si no se puede convertir: la vista la descarta).
    let mut recortadas: HashMap<i64, (&Vec<Periodo>, Option<Serie>)> = HashMap::new();
    for s in series.iter().filter(|s| s.para_equipo == 1) {
        match s.equipo_id.and_then(|e| periodos_por_equipo.get(&e)) {
            Some(periodos) => {
                nuevas.extend(pausas_fuera(periodos, s.id));
                recortadas.insert(s.id, (periodos, s.serie(&[], festivos).ok()));
            }
            None => {
                quitadas.insert(s.id);
            }
        }
    }

    // Las ids de las ocurrencias quitadas alimentan el recorte de `hechas`.
    let mut ids_quitados: HashSet<i64> = HashSet::new();
    let mut conservar = |filas: &mut Vec<FilaOcurrencia>| {
        filas.retain(|o| {
            let queda = if quitadas.contains(&o.serie_id) {
                false
            } else if let Some((periodos, serie)) = recortadas.get(&o.serie_id) {
                let original = fecha_estricta(&o.fecha_original);
                // Con otro dato ilegible decide la original: la vista descarta la serie y lo anota.
                let toca = serie.as_ref().and_then(|s| o.toca(s).ok()).or(original);
                toca.is_some_and(|dia| contiene(periodos, dia))
            } else {
                true
            };
            if !queda {
                ids_quitados.insert(o.id);
            }
            queda
        });
    };
    conservar(ocurrencias);
    conservar(ventana);

    series.retain(|s| !quitadas.contains(&s.id));
    pausas.retain(|p| !quitadas.contains(&p.serie_id));
    pausas.extend(nuevas);
    hechas.retain(|h| !ids_quitados.contains(&h.ocurrencia_id));
}

#[cfg(test)]
mod pruebas {
    use super::*;
    use crate::actividades::pruebas_vista::fila;

    fn f(texto: &str) -> NaiveDate {
        NaiveDate::parse_from_str(texto, "%Y-%m-%d").unwrap()
    }

    fn p(desde: &str, hasta: Option<&str>) -> Periodo {
        Periodo {
            desde: f(desde),
            hasta: hasta.map(f),
        }
    }

    fn pausa(desde: &str, hasta: Option<&str>) -> FilaPausa {
        FilaPausa {
            id: 0,
            serie_id: 5,
            desde: desde.to_string(),
            hasta: hasta.map(str::to_string),
        }
    }

    #[test]
    fn al_mirar_a_otra_persona_solo_queda_lo_que_el_actor_puede_ver() {
        use crate::actividades::a_cargo::ACargo;
        use crate::actividades::pruebas_vista::{a_cargo_de_una, de_laura};
        use crate::permisos::Rol;
        // Ana (7) está hoy en el equipo 4; antes, en el 3, cubrió a Laura.
        let del_equipo = |id, equipo| FilaSerie {
            para_equipo: 1,
            equipo_id: Some(equipo),
            creador_id: 50,
            a_cargo: Some(ACargo::Equipo {
                id: equipo,
                nombre: "Equipo".to_string(),
            }),
            ..fila(id)
        };
        let de_laura_en_el_3 = FilaSerie {
            a_cargo: a_cargo_de_una(8, "Laura", Some(3)),
            ..de_laura(20)
        };
        let ids = |rol, actor, equipo_id, alcance| {
            let mut series = vec![
                fila(1),
                de_laura_en_el_3.clone(),
                del_equipo(30, 3),
                del_equipo(40, 4),
            ];
            let actor = Actor {
                id: actor,
                rol,
                equipo_id,
            };
            solo_las_que_ve(&mut series, &actor, alcance);
            series.iter().map(|s| s.id).collect::<Vec<_>>()
        };
        let todas = vec![1, 20, 30, 40];
        let de_ana = Alcance::Persona(7);
        assert_eq!(ids(Rol::Jefe, 5, Some(4), de_ana), vec![1, 40]);
        assert_eq!(ids(Rol::Admin, 1, None, de_ana), todas);
        assert_eq!(ids(Rol::Miembro, 7, Some(4), de_ana), todas);
        assert_eq!(ids(Rol::Jefe, 5, Some(4), Alcance::Equipo(4)), todas);
    }

    #[test]
    fn contiene_con_extremos_y_sin_fin() {
        let periodos = [p("2026-11-01", Some("2026-11-05")), p("2026-11-10", None)];
        assert!(contiene(&periodos, f("2026-11-01")));
        assert!(contiene(&periodos, f("2026-11-05")));
        assert!(!contiene(&periodos, f("2026-10-31")));
        assert!(!contiene(&periodos, f("2026-11-06")));
        assert!(!contiene(&periodos, f("2026-11-09")));
        assert!(contiene(&periodos, f("2026-11-10")));
        assert!(contiene(&periodos, f("2099-01-01")));
    }

    #[test]
    fn periodo_vacio_se_ignora() {
        let vacio = [p("2026-11-10", Some("2026-11-09"))];
        assert!(!contiene(&vacio, f("2026-11-09")));
        assert!(!contiene(&vacio, f("2026-11-10")));
        // No parte el complemento: sigue siendo una sola pausa sin fin.
        assert_eq!(pausas_fuera(&vacio, 5), vec![pausa("0001-01-01", None)]);
        // Junto a un periodo válido, no afecta.
        let mezcla = [p("2026-11-10", Some("2026-11-09")), p("2026-11-01", None)];
        assert!(contiene(&mezcla, f("2026-11-10")));
        assert_eq!(
            pausas_fuera(&mezcla, 5),
            vec![pausa("0001-01-01", Some("2026-10-31"))]
        );
    }

    #[test]
    fn pausas_fuera_cubre_antes_huecos_y_despues() {
        let periodos = [p("2026-11-10", None), p("2026-11-01", Some("2026-11-05"))];
        assert_eq!(
            pausas_fuera(&periodos, 5),
            vec![
                pausa("0001-01-01", Some("2026-10-31")),
                pausa("2026-11-06", Some("2026-11-09")),
            ]
        );
        // Si el último termina, queda una pausa sin fin desde el día siguiente.
        let termina = [p("2026-11-01", Some("2026-11-05"))];
        assert_eq!(
            pausas_fuera(&termina, 5),
            vec![
                pausa("0001-01-01", Some("2026-10-31")),
                pausa("2026-11-06", None),
            ]
        );
        // Periodos que se tocan o se solapan no dejan hueco.
        let pegados = [
            p("2026-11-01", Some("2026-11-05")),
            p("2026-11-06", Some("2026-11-08")),
            p("2026-11-02", Some("2026-11-03")),
        ];
        assert_eq!(
            pausas_fuera(&pegados, 5),
            vec![
                pausa("0001-01-01", Some("2026-10-31")),
                pausa("2026-11-09", None),
            ]
        );
    }

    #[test]
    fn sin_periodos_es_una_pausa_sin_fin() {
        assert_eq!(pausas_fuera(&[], 5), vec![pausa("0001-01-01", None)]);
        // El texto se lee como fecha de BD.
        assert!(fecha_estricta(&pausas_fuera(&[], 5)[0].desde).is_some());
    }

    fn oc(id: i64, serie_id: i64, fecha: &str) -> FilaOcurrencia {
        FilaOcurrencia {
            id,
            serie_id,
            fecha_original: fecha.to_string(),
            estado: "completada".to_string(),
            fecha_nueva: None,
            fecha_tocaba: None,
            motivo: None,
            comentario: None,
            completada_en: None,
            version: 1,
            completada_por_nombre: None,
            completada_por: None,
        }
    }

    fn hecha(ocurrencia_id: i64) -> FilaHecha {
        FilaHecha {
            ocurrencia_id,
            subtarea_id: 1,
        }
    }

    fn de_equipo(id: i64, equipo: i64) -> FilaSerie {
        FilaSerie {
            para_equipo: 1,
            equipo_id: Some(equipo),
            ..fila(id)
        }
    }

    fn ids(v: &[FilaOcurrencia]) -> Vec<i64> {
        v.iter().map(|o| o.id).collect()
    }

    #[test]
    fn recortar_quita_filas_fuera_y_deja_las_personales() {
        let mut series = vec![de_equipo(1, 3), fila(2)];
        let mut pausas = vec![];
        let mut ocurrencias = vec![
            oc(10, 1, "2026-10-31"),
            oc(11, 1, "2026-11-02"),
            oc(12, 1, "2026-11-07"),
            oc(20, 2, "2026-10-31"),
        ];
        let mut ventana = vec![oc(13, 1, "2026-11-03"), oc(14, 1, "2026-11-09")];
        let mut hechas = vec![hecha(10), hecha(11), hecha(14), hecha(20)];
        let mapa = HashMap::from([(3, vec![p("2026-11-01", Some("2026-11-05"))])]);
        recortar(
            &mut series,
            &mut pausas,
            &mut ocurrencias,
            &mut hechas,
            &mut ventana,
            &mapa,
            &Arc::default(),
        );

        assert_eq!(series.len(), 2);
        assert_eq!(ids(&ocurrencias), vec![11, 20]);
        assert_eq!(ids(&ventana), vec![13]);
        let hechas_de: Vec<i64> = hechas.iter().map(|h| h.ocurrencia_id).collect();
        assert_eq!(hechas_de, vec![11, 20]);
        // Solo la serie del equipo recibe pausas; la personal no.
        assert_eq!(
            pausas,
            vec![
                FilaPausa {
                    serie_id: 1,
                    ..pausa("0001-01-01", Some("2026-10-31"))
                },
                FilaPausa {
                    serie_id: 1,
                    ..pausa("2026-11-06", None)
                },
            ]
        );
    }

    /// Hoy (10) de quien pertenece al equipo 4 desde `desde`, con una diaria del equipo desde
    /// el 1 que arrastra y nada resuelto: el atraso de su fila de hoy y las atrasadas.
    fn hoy_desde(desde: &str) -> crate::actividades::vista::Hoy {
        hoy_con(&HashMap::from([(4, vec![p(desde, None)])]))
    }

    /// Como [`hoy_desde`], con los periodos dados.
    fn hoy_con(mapa: &HashMap<i64, Vec<Periodo>>) -> crate::actividades::vista::Hoy {
        use crate::actividades::a_cargo::ACargo;
        use crate::actividades::pruebas_vista::{ZONA, ana, cargado, hoy};
        use crate::actividades::vista::armar_hoy;
        let mut series = vec![FilaSerie {
            arrastrar: 1,
            a_cargo: Some(ACargo::Equipo {
                id: 4,
                nombre: "Soporte".to_string(),
            }),
            ..de_equipo(1, 4)
        }];
        let (mut pausas, mut ocurrencias, mut hechas, mut ventana) =
            (vec![], vec![], vec![], vec![]);
        recortar(
            &mut series,
            &mut pausas,
            &mut ocurrencias,
            &mut hechas,
            &mut ventana,
            mapa,
            &Arc::default(),
        );
        armar_hoy(
            &cargado(&series, &pausas, &ocurrencias),
            &ana(),
            hoy(),
            ZONA,
        )
    }

    #[test]
    fn quien_llega_despues_arrastra_solo_desde_su_llegada() {
        use crate::actividades::vista::AtrasoItem;
        let nueva = hoy_desde("2026-11-08");
        assert!(nueva.descartadas.is_empty(), "{:?}", nueva.descartadas);
        assert!(nueva.atrasadas.is_empty());
        assert_eq!(nueva.del_dia.len(), 1);
        assert_eq!(
            nueva.del_dia[0].atraso,
            Some(AtrasoItem {
                desde: f("2026-11-08"),
                fechas: 2,
            })
        );
        // Quien ya estaba arrastra desde el inicio de la serie.
        let antigua = hoy_desde("2026-01-01");
        assert_eq!(
            antigua.del_dia[0].atraso,
            Some(AtrasoItem {
                desde: f("2026-11-01"),
                fechas: 9,
            })
        );
    }

    #[test]
    fn quien_salio_no_arrastra_en_hoy_lo_del_equipo_anterior() {
        // Estuvo en el 4 hasta el 9 y pasó al 5: con el recorte histórico, el 9 (su última
        // fecha) arrastra a su Hoy aunque ya no pueda resolverlo.
        let mapa = HashMap::from([
            (4, vec![p("2026-01-01", Some("2026-11-09"))]),
            (5, vec![p("2026-11-10", None)]),
        ]);
        let historico = hoy_con(&mapa);
        assert_eq!(historico.atrasadas.len(), 1);
        // Las vistas del presente solo llevan los equipos con pertenencia abierta.
        let presente = hoy_con(&solo_equipos_actuales(mapa));
        assert!(
            presente.descartadas.is_empty(),
            "{:?}",
            presente.descartadas
        );
        assert!(presente.atrasadas.is_empty());
        assert!(presente.del_dia.is_empty());
    }

    #[test]
    fn solo_equipos_actuales_deja_los_de_pertenencia_abierta() {
        let mapa = HashMap::from([
            (4, vec![p("2026-01-01", Some("2026-11-09"))]),
            // Volvió al 3: conserva también su periodo anterior.
            (
                3,
                vec![p("2025-01-01", Some("2025-06-30")), p("2026-11-10", None)],
            ),
        ]);
        let actuales = solo_equipos_actuales(mapa);
        assert_eq!(actuales.keys().copied().collect::<Vec<_>>(), vec![3]);
        assert_eq!(actuales[&3].len(), 2);
    }

    #[test]
    fn recortar_quita_la_serie_de_un_equipo_ajeno() {
        let mut series = vec![de_equipo(1, 9), de_equipo(3, 3), fila(2)];
        let mut pausas = vec![FilaPausa {
            serie_id: 1,
            ..pausa("2026-11-01", None)
        }];
        let mut ocurrencias = vec![
            oc(10, 1, "2026-11-02"),
            oc(30, 3, "2026-11-02"),
            oc(20, 2, "2026-11-02"),
        ];
        let mut ventana = vec![oc(11, 1, "2026-11-01")];
        let mut hechas = vec![hecha(10), hecha(11), hecha(30)];
        let mapa = HashMap::from([(3, vec![p("2026-01-01", None)])]);
        recortar(
            &mut series,
            &mut pausas,
            &mut ocurrencias,
            &mut hechas,
            &mut ventana,
            &mapa,
            &Arc::default(),
        );

        assert_eq!(series.iter().map(|s| s.id).collect::<Vec<_>>(), vec![3, 2]);
        assert_eq!(ids(&ocurrencias), vec![30, 20]);
        assert!(ventana.is_empty());
        assert_eq!(hechas.len(), 1);
        assert_eq!(hechas[0].ocurrencia_id, 30);
        // Las pausas de la serie quitada se van; la serie 3 recibe las suyas.
        assert!(pausas.iter().all(|x| x.serie_id != 1));
        assert_eq!(
            pausas,
            vec![FilaPausa {
                serie_id: 3,
                ..pausa("0001-01-01", Some("2025-12-31"))
            }]
        );
    }

    #[test]
    fn fecha_ilegible_cuenta_como_fuera() {
        let mut series = vec![de_equipo(1, 3)];
        let mut ocurrencias = vec![oc(10, 1, "mañana"), oc(11, 1, "2026-11-02")];
        let (mut pausas, mut hechas, mut ventana) = (vec![], vec![], vec![]);
        let mapa = HashMap::from([(3, vec![p("2026-01-01", None)])]);
        recortar(
            &mut series,
            &mut pausas,
            &mut ocurrencias,
            &mut hechas,
            &mut ventana,
            &mapa,
            &Arc::default(),
        );
        assert_eq!(ids(&ocurrencias), vec![11]);
        assert_eq!(Periodo::de_texto("2026-13-01", None), None);
        assert_eq!(
            Periodo::de_texto("2026-11-01", Some("2026-11-05")),
            Some(p("2026-11-01", Some("2026-11-05")))
        );
    }

    #[test]
    fn periodos_de_una_persona_por_equipo() {
        let fila = |usuario_id, equipo_id, desde: &str, hasta: Option<&str>| FilaPertenencia {
            usuario_id,
            nombre: "Ana".to_string(),
            equipo_id,
            desde: desde.to_string(),
            hasta: hasta.map(str::to_string),
            activo: 1,
            equipo_actual: Some(4),
        };
        let filas = [
            fila(7, 3, "2026-01-01", Some("2026-06-30")),
            fila(7, 4, "2026-07-01", None),
            fila(7, 3, "2026-09-01", Some("2026-09-30")),
            // De otra persona y una ilegible: no cuentan.
            fila(8, 3, "2026-01-01", None),
            fila(7, 5, "ayer", None),
        ];
        let mapa = periodos_de(&filas, 7);
        assert_eq!(
            mapa,
            HashMap::from([
                (
                    3,
                    vec![
                        p("2026-01-01", Some("2026-06-30")),
                        p("2026-09-01", Some("2026-09-30"))
                    ]
                ),
                (4, vec![p("2026-07-01", None)]),
            ])
        );
    }
}
